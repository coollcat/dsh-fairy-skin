// POI tool adapted from dsh-map-tools@0.7.3. See ../NOTICE.md.
import { losslessJson, optionalNonNegativeNumber, stringValue } from '../json.js';
import { isValidLngLat, parseLngLat } from '../types.js';
import { renderPoi } from './render.js';
import { poiOutputSchema } from './schema.js';

const KEY_HINT = 'POI 搜索需要高德数据源。请在 Fairy 地图配置中设置 AMAP_API_KEY（Web 服务 key）：https://console.amap.com/dev/key/app';

export function createPoiToolDefinition(defineTool, clients) {
  return defineTool({
    name: 'fairy_map_poi_search',
    description: '搜索餐厅、加油站、酒店、医院等 POI；可按关键词或中心点周边搜索。需要高德 AMAP_API_KEY。',
    parameters: {
      keywords: { type: 'string', required: true, description: '搜索关键词，如 "加油站"、"咖啡"、"北京南站"。' },
      location: { type: 'string', description: '中心点：GCJ-02 "lng,lat" 坐标或地址；提供后执行周边搜索。' },
      radiusM: { type: 'number', default: 1000, description: '周边搜索半径（米），1–50000；默认 1000。' },
      region: { type: 'string', description: '关键词搜索的城市限定，如 "北京"。' },
      types: { type: 'string', description: '高德 POI 类型编码，如 "060000"（餐饮）。' },
    },
    output: { schema: poiOutputSchema, render: renderPoi },
    async execute(args, exec) {
      if (!clients.amap) throw new Error(KEY_HINT);
      const radiusM = args.radiusM ?? 1000;
      if (!Number.isFinite(radiusM) || radiusM < 1 || radiusM > 50_000) throw new Error('radiusM 必须在 1–50000 米之间');
      let results;
      if (args.location) {
        const center = parseLngLat(args.location) ?? await clients.resolve(args.location, exec.signal);
        results = await clients.amap.poiAround(center, args.keywords, { radiusM, types: args.types }, exec.signal);
      } else {
        results = await clients.amap.poiSearch(args.keywords, { region: args.region, cityLimit: Boolean(args.region) }, exec.signal);
      }
      const normalized = (Array.isArray(results) ? results : []).flatMap((result) => {
        if (!isValidLngLat(result?.location)) return [];
        const distanceM = optionalNonNegativeNumber(result.distanceM);
        return [losslessJson({
          name: stringValue(result.name),
          location: result.location,
          type: stringValue(result.type),
          address: stringValue(result.address),
          tel: stringValue(result.tel),
          ...(distanceM !== undefined ? { distanceM } : {}),
        })];
      });
      return losslessJson({ count: normalized.length, results: normalized });
    },
  });
}
