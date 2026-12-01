// Geocode tools adapted from dsh-map-tools@0.7.3. See ../NOTICE.md.
import { AmapQuotaError } from '../clients/amap.js';
import { TencentQuotaError } from '../clients/tencent.js';
const isQuotaError = (error) => error instanceof AmapQuotaError || error instanceof TencentQuotaError;
import { losslessJson, stringValue } from '../json.js';
import { isValidLngLat, parseLngLat } from '../types.js';
import { renderGeocode } from './render.js';
import { geocodeOutputSchema } from './schema.js';

const HAS_CJK = /[\u3400-\u9fff]/u;
const KEY_HINT = '请直接提供 "lng,lat" 坐标，或在 Fairy 地图配置中设置 AMAP_API_KEY：https://console.amap.com/dev/key/app';

function geocodeValue(result, fallbackFormatted) {
  const location = Array.isArray(result?.location) ? result.location : undefined;
  if (!isValidLngLat(location)) throw new Error('地理编码服务返回了无效坐标');
  return losslessJson({
    provider: stringValue(result.provider),
    formatted: stringValue(result.formatted) || fallbackFormatted,
    location,
    city: stringValue(result.city),
    district: stringValue(result.district),
  });
}

async function freeGeocode(clients, address, signal) {
  if (HAS_CJK.test(address)) throw new Error(`免费 OSM 数据源无法可靠解析中文地址："${address}"。${KEY_HINT}`);
  let lastError;
  for (const client of [clients.photon, clients.nominatim]) {
    if (signal?.aborted) throw signal.reason ?? lastError;
    try { return await client.geocode(address, signal); } catch (error) { lastError = error; }
  }
  throw new Error(`免费地理编码未找到地址："${address}"（${lastError instanceof Error ? lastError.message : String(lastError)}）。${KEY_HINT}`);
}

async function freeReverse(clients, location, signal) {
  let lastError;
  for (const client of [clients.photon, clients.nominatim]) {
    if (signal?.aborted) throw signal.reason ?? lastError;
    try { return await client.reverseGeocode(location, signal); } catch (error) { lastError = error; }
  }
  throw new Error(`免费逆地理编码服务不可用（${lastError instanceof Error ? lastError.message : String(lastError)}）。${KEY_HINT}`);
}

export function createGeocodeToolDefinitions(defineTool, clients) {
  return [
    defineTool({
      name: 'fairy_map_geocode',
      description: '把地址文本转换为 GCJ-02 经纬度。支持坐标直通；无高德 key 时，中文地址会返回可操作提示。',
      parameters: { address: { type: 'string', required: true, description: '地址文本，或 "lng,lat" 坐标。' } },
      output: { schema: geocodeOutputSchema, render: renderGeocode },
      async execute(args, exec) {
        const coordinate = parseLngLat(args.address);
        if (coordinate) return geocodeValue({ provider: 'inline', formatted: args.address, location: coordinate, city: '', district: '' }, args.address);
        if (clients.routing) {
          try { return geocodeValue(await clients.routing.geocode(args.address, exec.signal), args.address); } catch (error) {
            if (!(isQuotaError(error))) throw error;
          }
        }
        return geocodeValue(await freeGeocode(clients, args.address, exec.signal), args.address);
      },
    }),
    defineTool({
      name: 'fairy_map_reverse_geocode',
      description: '把 GCJ-02 经纬度转换为结构化地址。无高德 key 时使用 Photon/Nominatim，失败时给出配置提示。',
      parameters: { location: { type: 'string', required: true, description: 'GCJ-02 坐标，格式 "lng,lat"。' } },
      output: { schema: geocodeOutputSchema, render: renderGeocode },
      async execute(args, exec) {
        const coordinate = parseLngLat(args.location);
        if (!coordinate) throw new Error(`无效经纬度：${args.location}（应为 "lng,lat"）`);
        if (clients.routing) {
          try { return geocodeValue(await clients.routing.reverseGeocode(coordinate, exec.signal), args.location); } catch (error) {
            if (!(isQuotaError(error))) throw error;
          }
        }
        return geocodeValue(await freeReverse(clients, coordinate, exec.signal), args.location);
      },
    }),
  ];
}
