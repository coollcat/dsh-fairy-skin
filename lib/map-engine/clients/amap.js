// Amap REST v5/v3 client adapted from dsh-map-tools@0.7.3
// (MIT License, Copyright (c) 2026 HorusJiang). See ../NOTICE.md.
import { decodeAmapPolyline, dedupeGeometry } from '../geo.js';
import { finiteNumber, nonNegativeNumber, optionalNonNegativeNumber, stringValue } from '../json.js';
import { formatLngLat, isValidLngLat } from '../types.js';
import { fetchJson } from './http.js';

const REST = 'https://restapi.amap.com/';
const CACHE_TTL = Object.freeze({ geo: 24 * 60 * 60 * 1000, route: 60 * 60 * 1000, poi: 60 * 60 * 1000 });

export class AmapQuotaError extends Error {
  constructor(infocode, message, retryable) {
    super(message);
    this.name = 'AmapQuotaError';
    this.infocode = infocode;
    this.retryable = retryable;
  }
}

export class AmapKeyError extends Error {
  constructor(infocode, message) {
    super(message);
    this.name = 'AmapKeyError';
    this.infocode = infocode;
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(signal?.reason ?? new DOMException('The operation was aborted', 'AbortError'));
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => { cleanup(); resolve(); }, ms);
  });
}

export class RateLimiter {
  constructor(intervalMs, now = Date.now) {
    this.intervalMs = intervalMs;
    this.now = now;
    this.tail = Promise.resolve();
    this.lastSend = 0;
  }

  acquire(signal) {
    const run = this.tail.then(async () => {
      const wait = Math.max(0, this.lastSend + this.intervalMs - this.now());
      if (wait > 0) await sleep(wait, signal);
      this.lastSend = this.now();
    });
    this.tail = run.catch(() => undefined);
    return run;
  }
}

export class TtlCache {
  constructor(ttlMs, maxEntries = 300, now = Date.now) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.now = now;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key, value) {
    if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  clear() { this.store.clear(); }
}

function parseAmapLocation(value) {
  if (typeof value !== 'string') return undefined;
  const parts = value.split(',');
  if (parts.length !== 2) return undefined;
  const point = [Number(parts[0]), Number(parts[1])];
  return isValidLngLat(point) ? point : undefined;
}

function readDuration(node) {
  return nonNegativeNumber(node?.cost?.duration ?? node?.duration);
}

function normalizeCity(city, province) {
  return stringValue(city) || stringValue(province);
}

function parsePath(path) {
  const rawSteps = Array.isArray(path?.steps) ? path.steps : [];
  const steps = rawSteps.map((step) => ({
    instruction: stringValue(step?.instruction),
    distanceM: nonNegativeNumber(step?.step_distance ?? step?.distance),
    durationS: readDuration(step),
  }));
  const geometry = dedupeGeometry(rawSteps.flatMap((step) => decodeAmapPolyline(step?.polyline)));
  return {
    provider: 'amap',
    distanceM: nonNegativeNumber(path?.distance),
    durationS: readDuration(path),
    geometry,
    steps,
    alternatives: [],
    waypointCount: 0,
  };
}

/** Only a continuous chain of real provider polylines is returned. Missing transit pieces never become straight lines. */
function transitGeometry(segments) {
  const fragments = [];
  const push = (points) => {
    const clean = decodeAmapPolyline(points);
    if (clean.length >= 2) fragments.push(clean);
  };
  for (const segment of Array.isArray(segments) ? segments : []) {
    for (const step of Array.isArray(segment?.walking?.steps) ? segment.walking.steps : []) push(step?.polyline);
    push(segment?.bus?.buslines?.[0]?.polyline);
    push(segment?.railway?.polyline);
    for (const step of Array.isArray(segment?.taxi?.steps) ? segment.taxi.steps : []) push(step?.polyline);
  }
  if (!fragments.length) return [];
  const line = [...fragments[0]];
  for (const fragment of fragments.slice(1)) {
    const last = line[line.length - 1];
    const first = fragment[0];
    if (Math.abs(last[0] - first[0]) > 1e-5 || Math.abs(last[1] - first[1]) > 1e-5) return [];
    line.push(...fragment.slice(1));
  }
  return dedupeGeometry(line);
}

function transitSteps(segments) {
  const steps = [];
  for (const segment of Array.isArray(segments) ? segments : []) {
    const walkingSteps = Array.isArray(segment?.walking?.steps) ? segment.walking.steps : [];
    if (walkingSteps.length) {
      for (const step of walkingSteps) {
        steps.push({
          instruction: stringValue(step?.instruction) || '步行换乘',
          distanceM: nonNegativeNumber(step?.step_distance ?? step?.distance),
          durationS: readDuration(step),
        });
      }
    } else if (segment?.walking) {
      steps.push({
        instruction: '步行换乘',
        distanceM: nonNegativeNumber(segment.walking.distance),
        durationS: readDuration(segment.walking),
      });
    }
    const bus = segment?.bus?.buslines?.[0];
    if (bus) {
      const from = stringValue(bus.departure_stop?.name);
      const to = stringValue(bus.arrival_stop?.name);
      steps.push({
        instruction: `乘坐 ${stringValue(bus.name) || '公交'}${from || to ? `（${from || '?'} → ${to || '?'}）` : ''}`,
        distanceM: nonNegativeNumber(bus.distance),
        durationS: readDuration(bus),
      });
    }
    const railway = segment?.railway;
    if (railway) {
      const from = stringValue(railway.departure_stop?.name);
      const to = stringValue(railway.arrival_stop?.name);
      steps.push({
        instruction: `乘坐 ${stringValue(railway.name) || '铁路'}${from || to ? `（${from || '?'} → ${to || '?'}）` : ''}`,
        distanceM: nonNegativeNumber(railway.distance),
        durationS: readDuration(railway),
      });
    }
    if (segment?.taxi) {
      steps.push({
        instruction: '出租车换乘',
        distanceM: nonNegativeNumber(segment.taxi.distance),
        durationS: readDuration(segment.taxi),
      });
    }
    if (!segment?.walking && !bus && !railway && !segment?.taxi) steps.push({ instruction: '换乘', distanceM: 0, durationS: 0 });
  }
  return steps;
}

export class AmapClient {
  constructor(options) {
    this.opts = options;
    const qps = Math.max(0.2, Math.min(100, options.maxQps ?? 2));
    this.limiter = new RateLimiter(1000 / qps, options.now);
    this.geoCache = new TtlCache(CACHE_TTL.geo, 300, options.now);
    this.routeCache = new TtlCache(CACHE_TTL.route, 300, options.now);
    this.poiCache = new TtlCache(CACHE_TTL.poi, 300, options.now);
  }

  async request(path, params, signal, options = {}) {
    const cacheKey = options.cacheKey;
    if (options.cache && cacheKey !== undefined) {
      const hit = options.cache.get(cacheKey);
      if (hit !== undefined) return hit;
    }
    const retries = options.retries ?? 0;
    for (let attempt = 0; ; attempt += 1) {
      await this.limiter.acquire(signal);
      try {
        const body = await this.rawGet(path, params, signal);
        if (options.cache && cacheKey !== undefined) options.cache.set(cacheKey, body);
        return body;
      } catch (error) {
        if (error instanceof AmapQuotaError && error.retryable && attempt < retries) {
          await sleep(250 * (attempt + 1), signal);
          continue;
        }
        throw error;
      }
    }
  }

  async rawGet(path, params, signal) {
    const url = new URL(`${REST}${path}`);
    url.searchParams.set('key', this.opts.key);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
    }
    const body = await fetchJson(url, {
      signal,
      timeoutMs: this.opts.timeoutMs,
      provider: '高德地图',
      fetchImpl: this.opts.fetchImpl,
      networkHint: '请检查 AMAP_API_KEY 是否有效：https://console.amap.com/dev/key/app',
    });
    if (body?.status === '1') return body;
    this.throwAmapError(String(body?.infocode ?? '?'), stringValue(body?.info) || 'unknown');
  }

  throwAmapError(infocode, info) {
    if (infocode === '10001' || infocode === '10003' || /INVALID_USER_KEY|USER_KEY_PLAT_NOMATCH/i.test(info)) {
      throw new AmapKeyError(infocode, `高德 AMAP_API_KEY 无效或未生效（${infocode}: ${info}）。请检查 Web 服务 key：https://console.amap.com/dev/key/app`);
    }
    if (infocode === '10020' || infocode === '10021' || /QPS_HAS_EXCEEDED/i.test(info)) {
      throw new AmapQuotaError(infocode, `高德 QPS 配额超限（${infocode}: ${info}）。已自动限速并退避重试；请调低 maxQps 或稍后重试。`, true);
    }
    if (infocode === '10022' || infocode === '10023' || /QUOTA_HAS_EXCEEDED/i.test(info)) {
      throw new AmapQuotaError(infocode, `高德今日配额已用尽（${infocode}: ${info}）。请明天再试，或前往 https://console.amap.com/dev/key/app 查看配额。`, false);
    }
    throw new Error(`高德 API 错误 ${infocode}: ${info}`);
  }

  async route(origin, destination, mode, options = {}, signal) {
    if (mode === 'transit') return this.transitRoute(origin, destination, options, signal);
    const waypoints = Array.isArray(options.waypoints) ? options.waypoints : [];
    if (waypoints.length && mode !== 'driving') return this.routeViaSegments(origin, destination, mode, waypoints, signal);
    return this.routeSegment(origin, destination, mode, options, signal);
  }

  async routeViaSegments(origin, destination, mode, waypoints, signal) {
    const points = [origin, ...waypoints, destination];
    const geometry = [];
    const steps = [];
    let distanceM = 0;
    let durationS = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
      const result = await this.routeSegment(points[i], points[i + 1], mode, {}, signal);
      distanceM += result.distanceM;
      durationS += result.durationS;
      geometry.push(...result.geometry);
      steps.push(...result.steps);
    }
    return { provider: 'amap', distanceM, durationS, geometry: dedupeGeometry(geometry), steps, alternatives: [], waypointCount: waypoints.length };
  }

  async routeSegment(origin, destination, mode, options, signal) {
    const waypoints = Array.isArray(options.waypoints) ? options.waypoints : [];
    const alternatives = options.alternatives === true;
    const cacheKey = `route:${mode}:${formatLngLat(origin)}:${formatLngLat(destination)}:${waypoints.map(formatLngLat).join(';')}:${alternatives ? 1 : 0}`;
    const params = {
      origin: formatLngLat(origin),
      destination: formatLngLat(destination),
      show_fields: 'polyline,cost',
      ...(waypoints.length ? { waypoints: waypoints.map(formatLngLat).join(';') } : {}),
      ...(mode === 'driving' && alternatives ? { strategy: '32' } : {}),
    };
    const body = await this.request(`v5/direction/${mode}`, params, signal, { cache: this.routeCache, cacheKey, retries: 1 });
    const paths = Array.isArray(body?.route?.paths) ? body.route.paths : [];
    const first = parsePath(paths[0]);
    if (!paths[0]) throw new Error('高德未返回可用路线');
    first.waypointCount = waypoints.length;
    if (alternatives) {
      first.alternatives = paths.slice(1).map((path) => {
        const route = parsePath(path);
        return { provider: route.provider, distanceM: route.distanceM, durationS: route.durationS };
      });
    }
    return first;
  }

  async transitRoute(origin, destination, options, signal) {
    if (!options.city1 || !options.city2) {
      throw new Error('公交路线需要起点和终点城市，但城市解析失败。请使用更具体的地址，或直接提供 "lng,lat" 坐标。');
    }
    const cacheKey = `route:transit:${formatLngLat(origin)}:${formatLngLat(destination)}:${options.city1}:${options.city2}`;
    const body = await this.request('v5/direction/transit/integrated', {
      origin: formatLngLat(origin),
      destination: formatLngLat(destination),
      city1: options.city1,
      city2: options.city2,
      show_fields: 'polyline,cost',
    }, signal, { cache: this.routeCache, cacheKey, retries: 1 });
    const transit = body?.route?.transits?.[0];
    if (!transit) throw new Error('高德未返回可用公交方案');
    const segments = Array.isArray(transit.segments) ? transit.segments : [];
    return {
      provider: 'amap',
      distanceM: nonNegativeNumber(transit.distance),
      durationS: readDuration(transit),
      geometry: transitGeometry(segments),
      steps: transitSteps(segments),
      alternatives: [],
      waypointCount: 0,
    };
  }

  async geocode(address, signal) {
    const body = await this.request('v3/geocode/geo', { address }, signal, { cache: this.geoCache, cacheKey: `geo:${address}` });
    const geocodes = Array.isArray(body?.geocodes) ? body.geocodes : [];
    const first = geocodes.find((entry) => parseAmapLocation(entry?.location));
    const location = first && parseAmapLocation(first.location);
    if (!location) throw new Error(`高德无法解析地址：${address}`);
    return {
      provider: 'amap',
      formatted: stringValue(first.formatted_address) || address,
      location,
      city: normalizeCity(first.city, first.province),
      district: stringValue(first.district),
      province: stringValue(first.province),
      adcode: stringValue(first.adcode),
    };
  }

  async reverseGeocode(location, signal) {
    const body = await this.request('v3/geocode/regeo', { location: formatLngLat(location) }, signal, { cache: this.geoCache, cacheKey: `regeo:${formatLngLat(location)}` });
    const regeocode = body?.regeocode;
    if (!regeocode) throw new Error('高德逆地理编码未返回结果');
    const component = regeocode.addressComponent ?? {};
    return {
      provider: 'amap',
      formatted: stringValue(regeocode.formatted_address) || formatLngLat(location),
      location,
      city: normalizeCity(component.city, component.province),
      district: stringValue(component.district),
      province: stringValue(component.province),
      township: stringValue(component.township),
      adcode: stringValue(component.adcode),
    };
  }

  poiResult(poi) {
    const location = parseAmapLocation(poi?.location);
    if (!location) return undefined;
    const distanceM = optionalNonNegativeNumber(poi?.distance);
    return {
      name: stringValue(poi?.name),
      location,
      type: stringValue(poi?.type),
      address: stringValue(poi?.address),
      tel: stringValue(poi?.tel),
      ...(distanceM !== undefined ? { distanceM } : {}),
    };
  }

  async poiSearch(keywords, options = {}, signal) {
    const region = stringValue(options.region);
    const cityLimit = options.cityLimit === true;
    const cacheKey = `poi:text:${keywords}:${region}:${cityLimit ? 1 : 0}`;
    const body = await this.request('v5/place/text', { keywords, region, city_limit: cityLimit ? 'true' : 'false' }, signal, { cache: this.poiCache, cacheKey });
    const pois = Array.isArray(body?.pois) ? body.pois : [];
    return pois.map((poi) => this.poiResult(poi)).filter(Boolean);
  }

  async poiAround(location, keywords, options = {}, signal) {
    const radius = options.radiusM === undefined ? '' : String(options.radiusM);
    const types = stringValue(options.types);
    const cacheKey = `poi:around:${formatLngLat(location)}:${keywords}:${radius}:${types}`;
    const body = await this.request('v5/place/around', { location: formatLngLat(location), keywords, radius, types }, signal, { cache: this.poiCache, cacheKey });
    const pois = Array.isArray(body?.pois) ? body.pois : [];
    return pois.map((poi) => this.poiResult(poi)).filter(Boolean);
  }


  // ── 扩展能力（按需移植：行政区划 / 距离测量 / 交通态势）─────────────────
  async district(keywords, options = {}, signal) {
    const body = await this.request('v3/config/district', {
      keywords,
      subdistrict: options.subdistrict ?? 1,
      extensions: options.boundary === true ? 'all' : 'base',
      showbiz: 'false',
    }, signal, { cache: this.geoCache, cacheKey: `district:${keywords}:${options.subdistrict ?? 1}:${options.boundary === true}` });
    const list = Array.isArray(body?.districts) ? body.districts : [];
    return list.map((item) => ({
      name: stringValue(item?.name),
      adcode: stringValue(item?.adcode),
      level: stringValue(item?.level),
      center: stringValue(item?.center) ? stringValue(item.center).split(',').map(Number) : undefined,
      children: (Array.isArray(item?.districts) ? item.districts : []).map((child) => stringValue(child?.name)),
      boundary: typeof item?.polyline === 'string' && item.polyline ? item.polyline.split('|').length : undefined,
      polyline: typeof item?.polyline === 'string' ? item.polyline : undefined,
    }));
  }

  async distance(origins, destination, signal) {
    const body = await this.request('v3/distance', {
      origins: origins.map(([lng, lat]) => `${lng},${lat}`).join('|'),
      destination: `${destination[0]},${destination[1]}`,
      type: 0,
    }, signal, { cache: this.routeCache, cacheKey: `distance:${origins.join(';')}:${destination.join(',')}` });
    const results = Array.isArray(body?.results) ? body.results : [];
    return results.map((item) => ({
      originId: Number(item?.origin_id) || 0,
      distanceM: Number(item?.distance) || 0,
      durationS: Number(item?.duration) || 0,
    }));
  }

  async trafficStatus(rectangle, signal) {
    const body = await this.request('v3/traffic/status/rectangle', {
      rectangle: rectangle,
      extensions: 'all',
      level: 5,
    }, signal, { cache: this.routeCache, cacheKey: `traffic:${rectangle}` });
    const info = body?.trafficinfo ?? {};
    return {
      description: stringValue(info?.description),
      evaluation: stringValue(info?.evaluation?.status) || stringValue(info?.evaluation),
      expedite: stringValue(info?.evaluation?.expedite),
      congested: stringValue(info?.evaluation?.congested),
      blocked: stringValue(info?.evaluation?.blocked),
      unknown: stringValue(info?.evaluation?.unknown),
      roads: (Array.isArray(info?.roads) ? info.roads : []).map((road) => ({
        name: stringValue(road?.name),
        status: stringValue(road?.status),
        direction: stringValue(road?.direction),
        speed: Number(road?.speed) || 0,
        angle: Number(road?.angle) || 0,
      })),
    };
  }

  dispose() {
    this.geoCache.clear();
    this.routeCache.clear();
    this.poiCache.clear();
  }
}
