// 合并后的四个地图工具。
// 上下文成本主要来自工具列表本身：每个工具的名字、描述、参数都会进每一轮请求。
// 原先把「驾车/公交/步行/骑行」拆成 4 个工具、又给每个扩展能力单开工具，12 个工具的
// 描述常驻上下文；这里按「用户意图」而不是「供应商接口」封装成 4 个，低频能力收进
// fairy_map_util 的 action 分支，只在调用时才出现在参数里。
import { AmapQuotaError } from '../clients/amap.js';
import { TencentQuotaError } from '../clients/tencent.js';
import { convertCoordinate, COORD_SYSTEMS } from '../coord.js';
import { losslessJson, nonNegativeNumber, optionalNonNegativeNumber, stringValue } from '../json.js';
import { isValidLngLat, parseLngLat, parseWaypointList } from '../types.js';
import { renderGeocode, renderPoi, renderRoute, renderRouteCard } from './render.js';
import { geocodeOutputSchema, poiOutputSchema, routeOutputSchema } from './schema.js';

const isQuotaError = (error) => error instanceof AmapQuotaError || error instanceof TencentQuotaError;
const KEY_HINT = '需要在地图设置里配置高德或腾讯 Key。';
const OSRM_PROFILES = { driving: 'driving', walking: 'walking', bicycling: 'cycling' };

function parsePoint(input, label) {
  const coordinate = parseLngLat(input);
  if (!isValidLngLat(coordinate)) throw new Error(`${label} 需要 "lng,lat"（经度在前）：${input}`);
  return coordinate;
}

function parsePoints(input, label) {
  const points = (Array.isArray(input) ? input : String(input ?? '').split('|')).map((item) => parsePoint(item, label));
  if (points.length === 0) throw new Error(`${label} 至少 1 个坐标`);
  return points;
}

function normalizeSteps(steps) {
  return (Array.isArray(steps) ? steps : []).map((step) => ({
    instruction: stringValue(step?.instruction),
    distanceM: nonNegativeNumber(step?.distanceM),
    durationS: nonNegativeNumber(step?.durationS),
  }));
}

const utilSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    action: { type: 'string', required: true },
    provider: { type: 'string' },
    // The Host compiles tool schemas at definition time and rejects an object
    // without an explicit `additionalProperties`; vendor payloads vary, so this
    // stays open. Dropping it silently unregisters all four fairy_map_* tools.
    data: { type: 'object', additionalProperties: true },
  },
};

export function createConsolidatedToolDefinitions(defineTool, clients) {
  return [
    // ① 路线：一个工具覆盖五种方式
    defineTool({
      name: 'fairy_map_route',
      description: '规划路线：驾车/公交/步行/骑行/电动车，返回距离、耗时、分段与可选真实折线。',
      parameters: {
        mode: { type: 'string', required: true, description: 'driving | transit | walking | bicycling | ebicycling' },
        origin: { type: 'string', required: true, description: '起点 "lng,lat" 或地名。' },
        destination: { type: 'string', required: true, description: '终点 "lng,lat" 或地名。' },
        waypoints: { type: 'string', description: '途经点，"lng,lat|lng,lat"（公交不支持）。' },
        alternatives: { type: 'boolean', description: '是否要备选方案。' },
        includeGeometry: { type: 'boolean', description: '要画线才设 true，返回 GCJ-02 折线。' },
        card: { type: 'boolean', description: '设 true = 工具块直接输出成品行程摘要（结论+分段+折线提示），模型不用复述。' },
      },
      output: {
        schema: routeOutputSchema,
        render: (args, value) => (args.card === true
          ? renderRouteCard({ ...args, mode: args.mode }, value)
          : renderRoute({ ...args, mode: args.mode }, value)),
      },
      async execute(args, exec) {
        const mode = ['driving', 'transit', 'walking', 'bicycling', 'ebicycling'].includes(String(args.mode)) ? String(args.mode) : 'driving';
        if (mode === 'ebicycling' && !clients.tencent) throw new Error('电动车路线只有腾讯提供。');
        if (mode === 'transit' && !clients.routing) throw new Error(`公交路线需要高德或腾讯 Key。${KEY_HINT}`);
        const waypoints = mode === 'transit' ? [] : parseWaypointList(args.waypoints);
        const origin = parseLngLat(args.origin) ?? await clients.resolve(args.origin, exec.signal);
        const destination = parseLngLat(args.destination) ?? await clients.resolve(args.destination, exec.signal);
        let result;
        if (mode === 'ebicycling') {
          result = await clients.tencent.route(origin, destination, 'ebicycling', { waypoints, alternatives: args.alternatives === true }, exec.signal);
        } else if (!clients.routing) {
          // Degrade like the stock tools: no paid key still routes on OSRM.
          result = await clients.osrm.route(origin, destination, OSRM_PROFILES[mode] ?? 'driving', { waypoints, alternatives: args.alternatives === true }, exec.signal);
        } else {
          try {
            let city1;
            let city2;
            if (mode === 'transit') {
              [city1, city2] = await Promise.all([
                clients.resolveCity(args.origin, exec.signal),
                clients.resolveCity(args.destination, exec.signal),
              ]);
            }
            result = await clients.routing.route(origin, destination, mode, { city1, city2, waypoints, alternatives: args.alternatives === true }, exec.signal);
          } catch (error) {
            if (!isQuotaError(error) || mode === 'transit') throw error;
            result = await clients.osrm.route(origin, destination, OSRM_PROFILES[mode] ?? 'driving', { waypoints, alternatives: args.alternatives === true }, exec.signal);
          }
        }
        const geometry = args.includeGeometry === true
          ? (Array.isArray(result.geometry) ? result.geometry : []).slice(0, 500)
          : [];
        return losslessJson({
          provider: stringValue(result.provider),
          distanceM: nonNegativeNumber(result.distanceM),
          durationS: nonNegativeNumber(result.durationS),
          ...(parseLngLat(args.origin) ? {} : { fromName: String(args.origin) }),
          ...(parseLngLat(args.destination) ? {} : { toName: String(args.destination) }),
          waypointCount: waypoints.length,
          ...(geometry.length >= 2 ? { geometry } : {}),
          steps: normalizeSteps(result.steps),
          alternatives: (Array.isArray(result.alternatives) ? result.alternatives : []).map((item) => ({
            provider: stringValue(item?.provider),
            distanceM: nonNegativeNumber(item?.distanceM),
            durationS: nonNegativeNumber(item?.durationS),
          })),
        });
      },
    }),

    // ② 地址 ⇄ 坐标：一个工具两个方向
    defineTool({
      name: 'fairy_map_geocode',
      description: '地址转坐标，或坐标转地址（给 location 就是后者）。',
      parameters: {
        address: { type: 'string', description: '地址文本，如「上海黄浦区人民广场」。' },
        location: { type: 'string', description: '坐标 "lng,lat"，填了就做逆地理。' },
      },
      output: { schema: geocodeOutputSchema, render: renderGeocode },
      async execute(args, exec) {
        const hasLocation = typeof args.location === 'string' && args.location.trim() !== '';
        const hasAddress = typeof args.address === 'string' && args.address.trim() !== '';
        if (hasLocation === hasAddress) throw new Error('address 与 location 二选一');
        if (!clients.routing) throw new Error(`地理编码需要高德或腾讯 Key。${KEY_HINT}`);
        let result;
        let formatted;
        if (hasLocation) {
          const point = parsePoint(args.location, 'location');
          result = await clients.routing.reverseGeocode(point, exec.signal);
          formatted = args.location;
        } else {
          const asPoint = parseLngLat(args.address);
          if (asPoint) {
            result = { location: asPoint, city: '', district: '', formatted: args.address, provider: 'passthrough' };
          } else {
            result = await clients.routing.geocode(args.address, exec.signal);
          }
          formatted = args.address;
        }
        if (!isValidLngLat(result?.location)) throw new Error('地理编码返回了无效坐标');
        return losslessJson({
          provider: stringValue(result.provider),
          formatted: stringValue(result.formatted) || formatted,
          location: result.location,
          city: stringValue(result.city),
          district: stringValue(result.district),
        });
      },
    }),

    // ③ POI：关键词 / 周边
    defineTool({
      name: 'fairy_map_poi',
      description: '搜地点（餐厅、加油、停车、医院等）：给 location 就搜周边，否则按关键词搜。',
      parameters: {
        keywords: { type: 'string', required: true, description: '关键词，如「停车场」「咖啡」。' },
        location: { type: 'string', description: '中心点 "lng,lat" 或地名，给了就做周边搜索。' },
        radiusM: { type: 'number', description: '周边半径（米），默认 1000。' },
        region: { type: 'string', description: '限定城市，如「上海」。' },
        types: { type: 'string', description: '高德 POI 类型码，如 060000。' },
      },
      output: { schema: poiOutputSchema, render: renderPoi },
      async execute(args, exec) {
        if (!clients.amap) throw new Error(`POI 搜索需要高德 Key（腾讯个人额度仅 200 次/日）。${KEY_HINT}`);
        const radiusM = Number(args.radiusM ?? 1000);
        if (!Number.isFinite(radiusM) || radiusM < 1 || radiusM > 50_000) throw new Error('radiusM 必须在 1–50000 米之间');
        const results = args.location
          ? await clients.amap.poiAround(
            parseLngLat(args.location) ?? await clients.resolve(args.location, exec.signal),
            args.keywords,
            { radiusM, types: args.types },
            exec.signal,
          )
          : await clients.amap.poiSearch(args.keywords, { region: args.region, cityLimit: Boolean(args.region) }, exec.signal);
        const normalized = (Array.isArray(results) ? results : []).flatMap((result) => {
          if (!isValidLngLat(result?.location)) return [];
          return [losslessJson({
            name: stringValue(result.name),
            location: result.location,
            type: stringValue(result.type),
            address: stringValue(result.address),
            tel: stringValue(result.tel),
            distanceM: optionalNonNegativeNumber(result.distanceM),
          })];
        });
        return losslessJson({ count: normalized.length, results: normalized });
      },
    }),

    // ④ 低频能力收进一个 action 分支
    defineTool({
      name: 'fairy_map_util',
      description: '低频地图能力：matrix 批量距离、range 等时圈、district 行政区划、traffic 路况、convert 坐标转换、static 静态图。',
      parameters: {
        action: { type: 'string', required: true, description: 'matrix | range | district | traffic | convert | static' },
        points: { type: 'string', description: 'matrix 用 "lng,lat|..."；convert 用坐标对；static 用中心点。' },
        targets: { type: 'string', description: 'matrix 的终点，"lng,lat|..."。' },
        mode: { type: 'string', description: 'driving / walking / bicycling / straight；range 支持 transit。' },
        keywords: { type: 'string', description: 'district 的行政区名。' },
        subdistrict: { type: 'number', description: 'district 下级层数 0–3。' },
        durationMin: { type: 'number', description: 'range 的分钟数 10–60。' },
        distanceM: { type: 'number', description: 'range 的米数 50–30000。' },
        rectangle: { type: 'string', description: 'traffic 的 "lng,lat;lng,lat"。' },
        zoom: { type: 'number', description: 'static 的缩放级别 3–17，默认 15。' },
        provider: { type: 'string', description: 'static 用：amap（默认，带点位标记）或 tencent。' },
        from: { type: 'string', description: 'convert 源坐标系。' },
        to: { type: 'string', description: 'convert 目标坐标系。' },
      },
      output: { schema: utilSchema },
      async execute(args, exec) {
        const action = String(args.action ?? '').trim();
        switch (action) {
          case 'matrix': {
            const origins = parsePoints(args.points, 'points');
            const destinations = parsePoints(args.targets, 'targets');
            const mode = ['driving', 'walking', 'bicycling', 'straight'].includes(String(args.mode)) ? String(args.mode) : 'driving';
            if (origins.length * destinations.length > 625) throw new Error('一次最多 625 对，请分批。');
            if (clients.tencent) {
              return losslessJson({ action, provider: 'tencent', mode, data: { rows: await clients.tencent.matrix(origins, destinations, mode, exec.signal) } });
            }
            if (clients.amap && origins.length === 1 && mode !== 'straight') {
              const results = await clients.amap.distance(origins, destinations[0], exec.signal);
              return losslessJson({ action, provider: 'amap', mode, data: { rows: [{ from: origins[0], cells: results.map((item, index) => ({
                to: destinations[index] ?? destinations[0],
                distanceM: nonNegativeNumber(item.distanceM),
                durationS: nonNegativeNumber(item.durationS),
                straightLine: false,
              })) }] } });
            }
            throw new Error(`多对多或直线距离需要腾讯 Key。${KEY_HINT}`);
          }
          case 'range': {
            if (!clients.tencent) throw new Error(`等时圈只有腾讯提供。${KEY_HINT}`);
            const center = parsePoint(args.points, 'points');
            const durationMin = Number(args.durationMin);
            const distanceM = Number(args.distanceM);
            if (!Number.isFinite(durationMin) && !Number.isFinite(distanceM)) throw new Error('durationMin 或 distanceM 必须给一个');
            const value = await clients.tencent.travelRange(center, {
              mode: ['driving', 'walking', 'bicycling', 'transit'].includes(String(args.mode)) ? String(args.mode) : 'driving',
              ...(Number.isFinite(durationMin)
                ? { durationMin: Math.min(60, Math.max(10, durationMin)) }
                : { distanceM: Math.min(30_000, Math.max(50, distanceM)) }),
            }, exec.signal);
            return losslessJson({ action, provider: 'tencent', data: value });
          }
          case 'district': {
            const keywords = String(args.keywords ?? '').trim();
            if (!keywords) throw new Error('keywords 不能为空');
            const subdistrict = Math.min(3, Math.max(0, Number(args.subdistrict ?? 1) || 0));
            try {
              if (clients.amap) {
                return losslessJson({ action, provider: 'amap', data: { items: await clients.amap.district(keywords, { subdistrict }, exec.signal) } });
              }
              if (clients.tencent) {
                // Tencent's district client takes (keywords, signal); subdistrict
                // is an Amap-only option, so it must not be passed as the signal.
                return losslessJson({ action, provider: 'tencent', data: { items: await clients.tencent.district(keywords, exec.signal) } });
              }
            } catch (error) {
              if (!isQuotaError(error)) throw error;
            }
            throw new Error(`行政区划需要高德或腾讯 Key。${KEY_HINT}`);
          }
          case 'traffic': {
            if (!clients.amap) throw new Error(`交通态势走高德数据源。${KEY_HINT}`);
            const rectangle = String(args.rectangle ?? '').trim();
            const parts = rectangle.split(';');
            if (parts.length !== 2 || !isValidLngLat(parseLngLat(parts[0])) || !isValidLngLat(parseLngLat(parts[1]))) {
              throw new Error('rectangle 必须是 "lng,lat;lng,lat"');
            }
            const value = await clients.amap.trafficStatus(rectangle, exec.signal);
            return losslessJson({ action, provider: 'amap', data: { ...value, roads: value.roads.slice(0, 20) } });
          }
          case 'convert': {
            const from = String(args.from ?? '').toLowerCase();
            const to = String(args.to ?? '').toLowerCase();
            if (!COORD_SYSTEMS.includes(from) || !COORD_SYSTEMS.includes(to)) throw new Error(`坐标系必须是 ${COORD_SYSTEMS.join(' / ')}`);
            const results = parsePoints(args.points, 'points').map((input) => ({
              input,
              output: convertCoordinate(input, from, to).map((value) => Math.round(value * 1e7) / 1e7),
            }));
            return losslessJson({ action, provider: 'local', data: { from, to, results } });
          }
          case 'static': {
            const center = parsePoint(args.points, 'points');
            return losslessJson({
              action,
              provider: 'proxy',
              data: {
                url: `/fairy-skin/map-static?provider=${args.provider === 'tencent' ? 'tencent' : 'amap'}`
                  + `&center=${center.join(',')}&zoom=${Math.min(17, Math.max(3, Number(args.zoom) || 15))}`,
              },
            });
          }
          default:
            throw new Error('action 必须是 matrix / range / district / traffic / convert / static');
        }
      },
    }),
  ];
}
