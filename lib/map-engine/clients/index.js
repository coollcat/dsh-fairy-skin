// Provider construction adapted from dsh-map-tools@0.7.3. See ../NOTICE.md.
import { AmapClient, AmapQuotaError } from './amap.js';
import { NominatimClient } from './nominatim.js';
import { OsrmClient } from './osrm.js';
import { PhotonClient } from './photon.js';
import { TencentClient, TencentQuotaError } from './tencent.js';

/** A paid provider out of allowance must degrade to the free sources instead of
 *  failing the whole tool: geocoding quota is per-service on Tencent, so routes
 *  can still be planned while address resolution falls back. */
export function isQuotaError(error) {
  return error instanceof AmapQuotaError || error instanceof TencentQuotaError;
}
import { parseLngLat } from '../types.js';

const AMAP_KEY_HINT = '请在 Fairy 地图配置中设置 AMAP_API_KEY（高德 Web 服务 key）：https://console.amap.com/dev/key/app';
const HAS_CJK = /[\u3400-\u9fff]/u;

/** Ordered fallback facade: only a quota error moves to the next provider, so a
 *  bad key or an unsupported mode still fails loudly instead of silently
 *  returning another vendor's numbers. */
function chainRouting(chain) {
  const attempt = async (method, args) => {
    let quota;
    for (const client of chain) {
      try { return await client[method](...args); } catch (error) {
        if (!isQuotaError(error)) throw error;
        quota = error;
      }
    }
    throw quota ?? new Error('no map provider available');
  };
  return {
    name: chain.map((client) => client.constructor.name).join('>'),
    geocode: (text, signal) => attempt('geocode', [text, signal]),
    reverseGeocode: (coordinate, signal) => attempt('reverseGeocode', [coordinate, signal]),
    route: (origin, destination, mode, options, signal) => attempt('route', [origin, destination, mode, options, signal]),
    dispose() {},
  };
}

export function createMapClients(config, options = {}) {
  const common = { timeoutMs: config.timeoutMs, fetchImpl: options.fetchImpl, now: options.now };
  // Build every provider that has a key, not just the selected one: the chain
  // needs a fallback ready, and POI/transit stay usable on Amap even when the
  // user researches routes on Tencent.
  const amap = config.amapKey
    ? new AmapClient({ ...common, key: config.amapKey, maxQps: config.maxQps })
    : undefined;
  const tencent = config.tencentKey
    ? new TencentClient({ ...common, key: config.tencentKey, maxQps: config.maxQps })
    : undefined;
  // `routing` is the paid provider that plans routes and geocodes named places;
  // `amap` stays available for POI/transit even when the user researches on
  // Tencent, so a provider switch never silently drops a whole tool.
  // 高德优先：默认 provider=amap 时先走高德，额度用尽再依次退到腾讯、OSRM。
  // 显式选腾讯（provider=tencent）时顺序反过来，但高德仍作为二级兜底。
  const preferred = config.provider === 'osm'
    ? [] // explicit "free OSM only": never spend a paid key behind the user's back
    : config.provider === 'tencent' ? [tencent, amap] : [amap, tencent];
  const routingChain = preferred.filter(Boolean);
  const routing = routingChain.length > 1 ? chainRouting(routingChain) : routingChain[0];
  const osrm = new OsrmClient(common);
  const photon = new PhotonClient({ ...common, lang: 'zh' });
  const nominatim = new NominatimClient({
    ...common,
    userAgent: 'dsh-fairy-skin-map-engine/1.0 (DeepSeek Harness; https://github.com/HorusJiang/dsh-map-tools)',
  });

  async function freeGeocode(text, signal) {
    if (HAS_CJK.test(text)) {
      throw new Error(`免费 OSM 数据源无法可靠解析中文地址："${text}"。请直接提供 "lng,lat" 坐标，或${AMAP_KEY_HINT}`);
    }
    let lastError;
    try { return await photon.geocode(text, signal); } catch (error) { lastError = error; }
    try { return await nominatim.geocode(text, signal); } catch (error) { lastError = error; }
    throw new Error(`免费地理编码未找到地址："${text}"（${lastError instanceof Error ? lastError.message : String(lastError)}）。请直接提供 "lng,lat" 坐标，或${AMAP_KEY_HINT}`);
  }

  async function resolve(text, signal) {
    const coordinate = parseLngLat(text);
    if (coordinate) return coordinate;
    if (routing) {
      try { return (await routing.geocode(text, signal)).location; } catch (error) {
        if (isQuotaError(error)) {
          /* fall through to the free sources */
        } else {
          throw error;
        }
      }
    }
    return (await freeGeocode(text, signal)).location;
  }

  async function resolveCity(text, signal) {
    if (!routing) return '';
    const coordinate = parseLngLat(text);
    const result = coordinate ? await routing.reverseGeocode(coordinate, signal) : await routing.geocode(text, signal);
    return result.adcode || result.city.replace(/市$/, '');
  }

  return {
    amap, tencent, routing, osrm, photon, nominatim, resolve, resolveCity,
    dispose() {
      amap?.dispose();
      tencent?.dispose();
      osrm.dispose();
      photon.dispose();
      nominatim.dispose();
    },
  };
}
