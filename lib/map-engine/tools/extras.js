// 扩展能力工具：距离矩阵、等时圈、行政区划、坐标转换、交通态势。
// 这些是从高德/腾讯 WebService 按需移植的能力，只在真正被调用时消耗配额。
import { AmapQuotaError } from '../clients/amap.js';
import { TencentQuotaError } from '../clients/tencent.js';
import { convertCoordinate, COORD_SYSTEMS } from '../coord.js';
import { losslessJson, nonNegativeNumber, stringValue } from '../json.js';
import { isValidLngLat, parseLngLat } from '../types.js';

const isQuotaError = (error) => error instanceof AmapQuotaError || error instanceof TencentQuotaError;
const KEY_HINT = '需要在 Fairy 地图配置中设置对应服务商的 Key。';

function parsePoint(input, label) {
  const coordinate = parseLngLat(input);
  if (!isValidLngLat(coordinate)) throw new Error(`${label} 必须是 "lng,lat"（经度在前）：${input}`);
  return coordinate;
}

function parsePointList(input, label) {
  const list = Array.isArray(input) ? input : String(input ?? '').split('|');
  const points = list.map((item) => parsePoint(item, label));
  if (points.length === 0) throw new Error(`${label} 至少需要 1 个坐标`);
  return points;
}

const matrixSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    provider: { type: 'string', required: true },
    mode: { type: 'string', required: true },
    rows: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          from: { type: 'array', items: { type: 'number' }, required: true },
          cells: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                to: { type: 'array', items: { type: 'number' }, required: true },
                distanceM: { type: 'number', required: true },
                durationS: { type: 'number', required: true },
                straightLine: { type: 'boolean', required: true },
              },
            },
          },
        },
      },
    },
  },
};

const travelRangeSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    provider: { type: 'string', required: true },
    mode: { type: 'string', required: true },
    center: { type: 'array', items: { type: 'number' }, required: true },
    durationMin: { type: 'number' },
    distanceM: { type: 'number' },
    polygon: { type: 'array', required: true, items: { type: 'array', items: { type: 'number' } } },
  },
};

const districtSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    provider: { type: 'string', required: true },
    count: { type: 'integer', required: true },
    items: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          adcode: { type: 'string', required: true },
          level: { type: 'string', required: true },
          center: { type: 'array', items: { type: 'number' } },
          children: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
};

const convertSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    from: { type: 'string', required: true },
    to: { type: 'string', required: true },
    results: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          input: { type: 'array', items: { type: 'number' }, required: true },
          output: { type: 'array', items: { type: 'number' }, required: true },
        },
      },
    },
  },
};

const trafficSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    provider: { type: 'string', required: true },
    description: { type: 'string', required: true },
    evaluation: { type: 'string', required: true },
    expedite: { type: 'string' },
    congested: { type: 'string' },
    blocked: { type: 'string' },
    roads: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          status: { type: 'string', required: true },
          direction: { type: 'string' },
          speed: { type: 'number' },
        },
      },
    },
  },
};

export function createExtraToolDefinitions(defineTool, clients) {
  return [
    defineTool({
      name: 'fairy_map_distance_matrix',
      description: '批量计算多起点到多终点的距离与耗时，用于给多个候选地点排序。腾讯支持 mode=straight 直线距离与 625 对；高德仅一对多路面距离。',
      parameters: {
        origins: { type: 'string', required: true, description: '起点坐标，多个用 | 分隔，格式 "lng,lat"。' },
        destinations: { type: 'string', required: true, description: '终点坐标，多个用 | 分隔。' },
        mode: { type: 'string', description: 'driving（默认）/ walking / bicycling / straight（直线距离，腾讯）。' },
      },
      output: { schema: matrixSchema },
      async execute(args, exec) {
        const origins = parsePointList(args.origins, 'origins');
        const destinations = parsePointList(args.destinations, 'destinations');
        const allowed = ['driving', 'walking', 'bicycling', 'straight'];
        const mode = allowed.includes(String(args.mode)) ? String(args.mode) : 'driving';
        if (clients.tencent) {
          if (origins.length * destinations.length > 625) throw new Error('腾讯矩阵一次最多 625 对，请分批调用。');
          const rows = await clients.tencent.matrix(origins, destinations, mode, exec.signal);
          return losslessJson({ provider: 'tencent', mode, rows });
        }
        if (clients.amap) {
          if (origins.length > 1 || mode === 'straight') {
            throw new Error('高德距离测量只支持一对多路面距离；多对多或直线距离请用腾讯 Key。');
          }
          const results = await clients.amap.distance(origins, destinations[0], exec.signal);
          return losslessJson({
            provider: 'amap',
            mode,
            rows: [{ from: origins[0], cells: results.map((item, index) => ({
              to: destinations[index] ?? destinations[0],
              distanceM: nonNegativeNumber(item.distanceM),
              durationS: nonNegativeNumber(item.durationS),
              straightLine: false,
            })) }],
          });
        }
        throw new Error(`距离矩阵需要腾讯或高德 Key。${KEY_HINT}`);
      },
    }),

    defineTool({
      name: 'fairy_map_travel_range',
      description: '等时/等距可达圈：给定中心点与时间或距离，返回可达范围的 GeoJSON 多边形。腾讯高级付费服务，需要单独开通。',
      parameters: {
        center: { type: 'string', required: true, description: '中心点 "lng,lat"。' },
        mode: { type: 'string', description: 'driving（默认）/ walking / bicycling / transit。' },
        durationMin: { type: 'number', description: '耗时（分钟，10–60），与 distanceM 二选一。' },
        distanceM: { type: 'number', description: '路面距离（米，50–30000），与 durationMin 二选一。' },
      },
      output: { schema: travelRangeSchema },
      async execute(args, exec) {
        if (!clients.tencent) throw new Error(`等时圈目前只有腾讯提供。${KEY_HINT}`);
        const center = parsePoint(args.center, 'center');
        const durationMin = Number(args.durationMin);
        const distanceM = Number(args.distanceM);
        if (!Number.isFinite(durationMin) && !Number.isFinite(distanceM)) {
          throw new Error('durationMin 与 distanceM 必须给一个');
        }
        const value = await clients.tencent.travelRange(center, {
          mode: ['driving', 'walking', 'bicycling', 'transit'].includes(String(args.mode)) ? String(args.mode) : 'driving',
          ...(Number.isFinite(durationMin) ? { durationMin: Math.min(60, Math.max(10, durationMin)) } : { distanceM: Math.min(30000, Math.max(50, distanceM)) }),
        }, exec.signal);
        return losslessJson({ provider: 'tencent', ...value });
      },
    }),

    defineTool({
      name: 'fairy_map_district',
      description: '行政区划查询：用城市/区县名拿 adcode、中心点、下级区划，用来消歧同名地或判断跨城。',
      parameters: {
        keywords: { type: 'string', required: true, description: '行政区名称，如「上海」「黄浦区」。' },
        subdistrict: { type: 'number', description: '下级层数 0–3，默认 1。' },
      },
      output: { schema: districtSchema },
      async execute(args, exec) {
        const keywords = String(args.keywords ?? '').trim();
        if (!keywords) throw new Error('keywords 不能为空');
        const subdistrict = Math.min(3, Math.max(0, Number(args.subdistrict ?? 1) || 0));
        try {
          if (clients.amap) {
            const items = await clients.amap.district(keywords, { subdistrict }, exec.signal);
            return losslessJson({ provider: 'amap', count: items.length, items });
          }
          if (clients.tencent) {
            const items = await clients.tencent.district(keywords, exec.signal);
            return losslessJson({ provider: 'tencent', count: items.length, items });
          }
        } catch (error) {
          if (!isQuotaError(error)) throw error;
        }
        throw new Error(`行政区划查询需要高德或腾讯 Key。${KEY_HINT}`);
      },
    }),

    defineTool({
      name: 'fairy_map_coord_convert',
      description: '坐标系转换：wgs84 / gcj02 / bd09 互转，纯本地计算不耗配额。外部 GPX、OSM 数据落到高德腾讯底图前必须转到 GCJ-02。',
      parameters: {
        locations: { type: 'string', required: true, description: '坐标对，多个用 | 分隔，格式 "lng,lat"。' },
        from: { type: 'string', required: true, description: `源坐标系：${COORD_SYSTEMS.join(' / ')}。` },
        to: { type: 'string', required: true, description: `目标坐标系：${COORD_SYSTEMS.join(' / ')}。` },
      },
      output: { schema: convertSchema },
      async execute(args) {
        const from = String(args.from ?? '').toLowerCase();
        const to = String(args.to ?? '').toLowerCase();
        if (!COORD_SYSTEMS.includes(from) || !COORD_SYSTEMS.includes(to)) {
          throw new Error(`坐标系必须是 ${COORD_SYSTEMS.join(' / ')}`);
        }
        const results = parsePointList(args.locations, 'locations').map((input) => ({
          input,
          output: convertCoordinate(input, from, to).map((value) => Math.round(value * 1e7) / 1e7),
        }));
        return losslessJson({ from, to, results });
      },
    }),

    defineTool({
      name: 'fairy_map_traffic',
      description: '实时交通态势：给一个矩形范围，返回整体拥堵评价与各道路速度等级。目前只有高德提供，腾讯需控制台开通。',
      parameters: {
        rectangle: { type: 'string', required: true, description: '矩形范围 "左下lng,左下lat;右上lng,右上lat"，两点跨度不超过 0.5 度。' },
      },
      output: { schema: trafficSchema },
      async execute(args, exec) {
        if (!clients.amap) throw new Error(`交通态势目前走髙德数据源。${KEY_HINT}`);
        const rectangle = String(args.rectangle ?? '').trim();
        const parts = rectangle.split(';');
        if (parts.length !== 2 || !isValidLngLat(parseLngLat(parts[0])) || !isValidLngLat(parseLngLat(parts[1]))) {
          throw new Error('rectangle 必须是 "lng,lat;lng,lat"');
        }
        const value = await clients.amap.trafficStatus(rectangle, exec.signal);
        return losslessJson({ provider: 'amap', ...value, roads: value.roads.slice(0, 20) });
      },
    }),
  ];
}
