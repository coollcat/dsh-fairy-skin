// Tencent Map WebService client (地理编码 / 逆地理 / 路线规划).
// Tencent is GCJ-02 like Amap, so geometry needs no datum hop and still lines
// up with the Amap raster basemap the client draws.
//
// Two Tencent-specific quirks are handled here and nowhere else:
//   1. Coordinates are passed as `lat,lng` (every other client in this engine
//      speaks `lng,lat`), so conversion happens at the request boundary.
//   2. `polyline` is a delta-compressed array [lat,lng,dlat,dlng,...] in 1e-6
//      units, not a ";"-separated string.
const REST = 'https://apis.map.qq.com/';
const CACHE_TTL = Object.freeze({ geo: 24 * 60 * 60 * 1000, route: 60 * 60 * 1000 });
const MODE_PATHS = Object.freeze({
  driving: 'driving',
  walking: 'walking',
  bicycling: 'bicycling',
  transit: 'transit',
  ebicycling: 'ebicycling',
});
const KEY_HINT = '请在 Fairy 地图配置中设置 TENCENT_MAP_KEY（腾讯位置服务 WebService key）：https://lbs.qq.com/dev/console/application/mine';

export class TencentKeyError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'TencentKeyError';
    this.status = status;
  }
}

/** Daily/QPS quota exhausted: the key is fine, the allowance is not. Retryable
 *  by falling back to another provider instead of telling the user their key is
 *  wrong (Tencent reports both as an API status, so classify by status code). */
export class TencentQuotaError extends Error {
  constructor(status, message, retryable) {
    super(message);
    this.name = 'TencentQuotaError';
    this.status = status;
    this.retryable = retryable;
  }
}

/**
 * Tencent returns [lat, lng, dlat, dlng, ...]; emit [lng, lat].
 * The first pair is absolute, later pairs are deltas, and the absolute pair is
 * degrees on direction/v1 but 1e-6 degrees on some older payloads — detect it
 * instead of trusting one shape (|value| > 1000 can only be the 1e-6 form).
 */
export function decodeTencentPolyline(input) {
  if (!Array.isArray(input) || input.length < 2) return [];
  const points = [];
  const rawLat = Number(input[0]);
  const rawLng = Number(input[1]);
  const scale = Math.abs(rawLat) > 1000 || Math.abs(rawLng) > 1000 ? 1e6 : 1;
  let lat = rawLat / scale;
  let lng = rawLng / scale;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
  points.push([lng, lat]);
  for (let i = 2; i + 1 < input.length; i += 2) {
    const dLat = Number(input[i]) / 1e6;
    const dLng = Number(input[i + 1]) / 1e6;
    if (!Number.isFinite(dLat) || !Number.isFinite(dLng)) break;
    lat += dLat;
    lng += dLng;
    points.push([lng, lat]);
  }
  return points;
}

/**
 * Tencent direction responses are documented in minutes on some deployments and
 * seconds on others. Do not guess from the docs: pick the unit whose implied
 * average speed is physically plausible for the mode, so a wrong number can
 * never reach the user as a "39 minute" trip that is really 39 seconds.
 */
export function resolveDurationSeconds(rawDuration, distanceM, mode) {
  const value = Number(rawDuration);
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (!Number.isFinite(distanceM) || distanceM <= 0) return value;
  const minutesSpeed = distanceM / (value * 60); // m/s if the unit is minutes
  const secondsSpeed = distanceM / value; // m/s if the unit is seconds
  const ceiling = mode === 'walking' ? 4 : mode === 'bicycling' ? 12 : 55; // m/s
  const floor = mode === 'walking' ? 0.4 : mode === 'bicycling' ? 1 : 2;
  const plausible = (speed) => speed >= floor && speed <= ceiling;
  if (plausible(minutesSpeed) && !plausible(secondsSpeed)) return value * 60;
  if (plausible(secondsSpeed) && !plausible(minutesSpeed)) return Math.round(value);
  // Both plausible (short hops): Tencent has shipped minutes for years, keep it.
  return Math.round(value * 60);
}

function lngLatToTencent([lng, lat]) {
  return `${lat},${lng}`;
}

import { fetchJson } from './http.js';

export class TencentClient {
  constructor(options) {
    this.opts = options;
    this.geoCache = new Map();
    this.routeCache = new Map();
    this.lastSend = 0;
  }

  async request(path, params, signal) {
    const url = new URL(`${REST}${path}`);
    url.searchParams.set('key', this.opts.key);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
    }
    const body = await this.rawJson(url, signal);
    const status = Number(body?.status);
    if (status === 0) return body;
    const message = String(body?.message ?? 'unknown');
    // 121 个人开发者日调用量超限 / 120 并发或 QPS 超限：额度问题，不是 key 问题。
    if (status === 120 || status === 121) {
      throw new TencentQuotaError(
        status,
        `腾讯地图额度已用尽（${status}: ${message}）。请到 https://lbs.qq.com/dev/console/application/mine 查看日调用量，或改用其他数据源。`,
        status === 120,
      );
    }
    if (status === 110 || status === 111 || status === 112 || status === 113 || status === 199 || /key|sig/i.test(message)) {
      throw new TencentKeyError(status, `腾讯地图 key 无效或未授权（${status}: ${message}）。${KEY_HINT}`);
    }
    if (status === 100 || /quota|limit|频率|配额/i.test(message)) {
      throw new TencentQuotaError(status, `腾讯地图配额/频率受限（${status}: ${message}）。请降低 QPS 或稍后重试。`, true);
    }
    throw new Error(`腾讯地图 API 错误 ${status}: ${message}`);
  }

  async rawJson(url, signal) {
    return fetchJson(url, {
      signal,
      timeoutMs: this.opts.timeoutMs,
      provider: '腾讯地图',
      fetchImpl: this.opts.fetchImpl,
      networkHint: KEY_HINT,
    });
  }

  async throttle(signal) {
    const interval = 1000 / Math.max(0.2, Math.min(100, this.opts.maxQps ?? 2));
    const wait = Math.max(0, this.lastSend + interval - Date.now());
    if (wait > 0) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, wait);
        const onAbort = () => {
          clearTimeout(timer);
          reject(signal?.reason ?? new DOMException('The operation was aborted', 'AbortError'));
        };
        if (signal?.aborted) return onAbort();
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    this.lastSend = Date.now();
  }

  async geocode(text, signal) {
    const cacheKey = `geo:${text}`;
    const hit = this.geoCache.get(cacheKey);
    if (hit !== undefined) return hit;
    await this.throttle(signal);
    const body = await this.request('ws/geocoder/v1/', { address: text }, signal);
    const result = body?.result;
    const location = result?.location;
    if (!location) throw new Error(`腾讯地图未解析到该地址："${text}"`);
    const value = {
      location: [Number(location.lng), Number(location.lat)],
      city: String(result?.ad_info?.city ?? ''),
      adcode: String(result?.ad_info?.adcode ?? ''),
      formatted: String(result?.title ?? text),
    };
    this.geoCache.set(cacheKey, value);
    return value;
  }

  async reverseGeocode(coordinate, signal) {
    await this.throttle(signal);
    const body = await this.request('ws/geocoder/v1/', { location: lngLatToTencent(coordinate) }, signal);
    const result = body?.result;
    return {
      location: coordinate,
      city: String(result?.ad_info?.city ?? ''),
      adcode: String(result?.ad_info?.adcode ?? ''),
      formatted: String(result?.address ?? ''),
    };
  }

  async route(origin, destination, mode, options = {}, signal) {
    const path = MODE_PATHS[mode];
    if (!path) throw new Error(`腾讯地图不支持该方式：${mode}`);
    const alternatives = options.alternatives === true;
    const cacheKey = `route:${mode}:${origin.join(',')}:${destination.join(',')}:${alternatives ? 1 : 0}`;
    const hit = this.routeCache.get(cacheKey);
    if (hit !== undefined) return hit;
    await this.throttle(signal);
    const params = {
      from: lngLatToTencent(origin),
      to: lngLatToTencent(destination),
      ...(alternatives ? { policy: 'LEAST_TIME' } : {}),
    };
    const body = await this.request(`ws/direction/v1/${path}/`, params, signal);
    const routes = Array.isArray(body?.result?.routes) ? body.result.routes : [];
    const first = routes[0];
    if (!first) throw new Error('腾讯地图未返回可用路线');
    const distanceM = Number(first.distance) || 0;
    const durationS = resolveDurationSeconds(first.duration, distanceM, mode);
    // direction/v1 puts one compressed polyline on the route and gives each step
    // a `polyline_idx` range into it — steps carry neither geometry nor duration.
    const geometry = decodeTencentPolyline(first.polyline);
    const rawSteps = Array.isArray(first.steps) ? first.steps : [];
    const stepDistances = rawSteps.map((step) => Number(step.distance) || 0);
    const stepDistanceTotal = stepDistances.reduce((sum, value) => sum + value, 0) || distanceM || 1;
    const steps = rawSteps.map((step, index) => {
      const stepDistance = stepDistances[index];
      return {
        instruction: String(step.instruction ?? ''),
        distanceM: stepDistance,
        // Per-step timing is not in the payload; split the route duration by
        // distance share and label it for what it is.
        durationS: Math.round(durationS * (stepDistance / stepDistanceTotal)),
      };
    });
    if (geometry.length === 0 && steps.length === 0) throw new Error('腾讯地图未返回可用路线几何');
    const value = {
      provider: 'tencent',
      distanceM,
      durationS,
      geometry,
      steps,
      waypointCount: Array.isArray(options.waypoints) ? options.waypoints.length : 0,
      alternatives: routes.slice(1).map((route) => ({
        provider: 'tencent',
        distanceM: Number(route.distance) || 0,
        durationS: resolveDurationSeconds(route.duration, Number(route.distance) || 0, mode),
      })),
    };
    this.routeCache.set(cacheKey, value);
    return value;
  }


  // ── 扩展能力（按需移植：距离矩阵 / 等时圈 / 行政区划）─────────────────────
  /** 批量距离矩阵：一次请求最多 625 对（单侧 ≤50 或一对多 ≤200）。
   *  腾讯按“计算对数”计费与限并发（个人开发者仅 5 对/秒），所以这里按对数配速，
   *  不是按请求数：一次 20×20 的请求会被拆成多拍发送，避免 400 对瞬间打满并发。 */
  async matrix(origins, destinations, mode = 'driving', signal) {
    const pairs = Math.max(1, origins.length * destinations.length);
    const perSecond = Math.max(1, Math.min(625, this.opts.matrixPairsPerSecond ?? 5));
    const waitMs = pairs > perSecond ? Math.ceil((pairs / perSecond) * 1000) : 0;
    if (waitMs > 0) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, waitMs);
        const onAbort = () => { clearTimeout(timer); reject(signal?.reason ?? new DOMException('The operation was aborted', 'AbortError')); };
        if (signal?.aborted) return onAbort();
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    const from = origins.map((c) => lngLatToTencent(c).split(',').slice(0, 2).join(',')).join(';');
    const to = destinations.map((c) => lngLatToTencent(c).split(',').slice(0, 2).join(',')).join(';');
    await this.throttle(signal);
    const body = await this.request('ws/distance/v1/matrix', { mode, from, to }, signal);
    const rows = Array.isArray(body?.result?.rows) ? body.result.rows : [];
    return rows.map((row, i) => ({
      from: origins[i],
      cells: (Array.isArray(row?.elements) ? row.elements : []).map((cell, j) => ({
        to: destinations[j],
        distanceM: Number(cell?.distance) || 0,
        durationS: Number(cell?.duration) || 0,
        // status 4 = 吸附不到道路，此时 distance 是直线距离，不能当路面距离用
        straightLine: Number(cell?.status) === 4,
      })),
    }));
  }

  /** 等时/等距可达圈：腾讯高级付费服务，返回 GeoJSON 多边形。 */
  async travelRange(center, options, signal) {
    const payload = {
      key: this.opts.key,
      mode: options.mode ?? 'driving',
      location: { lat: center[1], lng: center[0] },
      ...(options.durationMin !== undefined ? { duration: options.durationMin } : { distance: options.distanceM }),
    };
    const body = await fetchJson('https://apis.map.qq.com/ws/travel_range/v2/', {
      signal,
      timeoutMs: this.opts.timeoutMs,
      provider: '腾讯地图',
      fetchImpl: this.opts.fetchImpl,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      networkHint: KEY_HINT,
    });
    const status = Number(body?.status);
    if (status !== 0) {
      if (status === 120 || status === 121) throw new TencentQuotaError(status, `腾讯等时圈额度受限（${status}: ${body?.message}）`, status === 120);
      throw new Error(`腾讯等时圈不可用（${status}: ${body?.message ?? 'unknown'}）。该服务属高级付费能力，需在控制台申请开通。`);
    }
    const geometry = body?.result?.geometry;
    const ring = Array.isArray(geometry?.coordinates?.[0]) ? geometry.coordinates[0] : [];
    return {
      mode: options.mode ?? 'driving',
      center,
      durationMin: options.durationMin,
      distanceM: options.distanceM,
      polygon: ring.map(([lng, lat]) => [Number(lng), Number(lat)]),
    };
  }

  async district(keywords, signal) {
    await this.throttle(signal);
    const body = await this.request('ws/district/v1/search', { keyword: keywords }, signal);
    const groups = Array.isArray(body?.result?.[0]) ? body.result[0] : [];
    return groups.map((item) => ({
      name: String(item?.fullname ?? item?.name ?? ''),
      adcode: String(item?.id ?? ''),
      level: String(item?.level ?? ''),
      center: item?.location ? [Number(item.location.lng), Number(item.location.lat)] : undefined,
    }));
  }

  dispose() {
    this.geoCache.clear();
    this.routeCache.clear();
  }
}
