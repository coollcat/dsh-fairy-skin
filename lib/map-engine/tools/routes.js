// Route tools adapted from dsh-map-tools@0.7.3. See ../NOTICE.md.
import { AmapQuotaError } from '../clients/amap.js';
import { TencentQuotaError } from '../clients/tencent.js';

/** Any paid provider running out of allowance must degrade to OSRM, never
 *  surface as "your key is broken". */
const isQuotaError = (error) => error instanceof AmapQuotaError || error instanceof TencentQuotaError;
import { simplifyGeometry } from '../geo.js';
import { losslessJson, nonNegativeNumber, stringValue } from '../json.js';
import { parseLngLat, parseWaypointList } from '../types.js';
import { renderRoute } from './render.js';
import { routeOutputSchema, routeParameters } from './schema.js';

const MODE_LABELS = { driving: '驾车', transit: '公交/地铁', walking: '步行', bicycling: '骑行' };
const OSRM_PROFILES = { driving: 'driving', walking: 'walking', bicycling: 'cycling' };
const AMAP_KEY_HINT = '请在 Fairy 地图配置中设置 AMAP_API_KEY（高德 Web 服务 key）：https://console.amap.com/dev/key/app';

function normalizeSteps(steps) {
  return (Array.isArray(steps) ? steps : []).map((step) => ({
    instruction: stringValue(step?.instruction),
    distanceM: nonNegativeNumber(step?.distanceM),
    durationS: nonNegativeNumber(step?.durationS),
  }));
}

function normalizeAlternatives(alternatives) {
  return (Array.isArray(alternatives) ? alternatives : []).map((alternative) => ({
    provider: stringValue(alternative?.provider),
    distanceM: nonNegativeNumber(alternative?.distanceM),
    durationS: nonNegativeNumber(alternative?.durationS),
  }));
}

export function routeToolValue(result, args) {
  const geometry = args.includeGeometry === true
    ? simplifyGeometry(Array.isArray(result.geometry) ? result.geometry : [])
    : [];
  const fromName = parseLngLat(args.origin) ? undefined : args.origin;
  const toName = parseLngLat(args.destination) ? undefined : args.destination;
  return losslessJson({
    provider: stringValue(result.provider),
    distanceM: nonNegativeNumber(result.distanceM),
    durationS: nonNegativeNumber(result.durationS),
    ...(fromName ? { fromName } : {}),
    ...(toName ? { toName } : {}),
    waypointCount: nonNegativeNumber(result.waypointCount),
    ...(args.includeGeometry === true && geometry.length >= 2 ? { geometry } : {}),
    steps: normalizeSteps(result.steps),
    alternatives: normalizeAlternatives(result.alternatives),
  });
}

function routeTool(defineTool, clients, mode) {
  const name = `fairy_map_${mode}_route`;
  return defineTool({
    name,
    description: `规划${MODE_LABELS[mode]}路线，返回距离、预计耗时、完整分段指引和实际备选方案摘要。输出为自由式 GenUI 提供数据，不绑定固定地图卡。`,
    parameters: routeParameters(mode),
    output: {
      schema: routeOutputSchema,
      render: (args, value) => renderRoute({ ...args, mode }, value),
    },
    async execute(args, exec) {
      if (mode === 'transit' && !clients.routing) {
        throw new Error(`公交/地铁路线需要高德或腾讯数据源。${AMAP_KEY_HINT}`);
      }
      const waypoints = mode === 'transit' ? [] : parseWaypointList(args.waypoints);
      let origin;
      let destination;
      try {
        origin = parseLngLat(args.origin) ?? await clients.resolve(args.origin, exec.signal);
        destination = parseLngLat(args.destination) ?? await clients.resolve(args.destination, exec.signal);
      } catch (error) {
        if (isQuotaError(error)) {
          throw new Error(`起点/终点解析暂时不可用（${error.message}）。请稍后重试或直接提供 "lng,lat" 坐标。`);
        }
        throw error;
      }

      let result;
      if (clients.routing) {
        try {
          let city1;
          let city2;
          if (mode === 'transit') {
            try {
              [city1, city2] = await Promise.all([
                clients.resolveCity(args.origin, exec.signal),
                clients.resolveCity(args.destination, exec.signal),
              ]);
            } catch (error) {
              if (isQuotaError(error)) {
                throw new Error(`公交路线需要城市解析，但高德暂不可用（${error.message}）。请稍后重试，或改用驾车/步行/骑行。`);
              }
              throw error;
            }
          }
          result = await clients.routing.route(origin, destination, mode, {
            city1, city2, waypoints, alternatives: args.alternatives === true,
          }, exec.signal);
        } catch (error) {
          if (!(isQuotaError(error))) throw error;
          if (mode === 'transit') {
            throw new Error(`付费数据源的公交路线暂不可用（${error.message}）。免费 OSRM 不提供公交数据；请稍后重试或改用驾车/步行/骑行。`);
          }
          result = await clients.osrm.route(origin, destination, OSRM_PROFILES[mode], { waypoints, alternatives: args.alternatives === true }, exec.signal);
        }
      } else {
        result = await clients.osrm.route(origin, destination, OSRM_PROFILES[mode], { waypoints, alternatives: args.alternatives === true }, exec.signal);
      }
      return routeToolValue(result, args);
    },
  });
}

export function createRouteToolDefinitions(defineTool, clients) {
  return ['driving', 'transit', 'walking', 'bicycling'].map((mode) => routeTool(defineTool, clients, mode));
}
