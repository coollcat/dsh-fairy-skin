// OSRM client adapted from dsh-map-tools@0.7.3
// (MIT License, Copyright (c) 2026 HorusJiang). See ../NOTICE.md.
import { convertWgsGeometry, gcj02ToWgs84, isValidGeometryPoint } from '../geo.js';
import { nonNegativeNumber, stringValue } from '../json.js';
import { formatLngLat } from '../types.js';
import { fetchJson } from './http.js';

const PUBLIC_OSRM = 'https://router.project-osrm.org';

function parseRoute(route) {
  const steps = [];
  for (const leg of Array.isArray(route?.legs) ? route.legs : []) {
    for (const step of Array.isArray(leg?.steps) ? leg.steps : []) {
      const maneuver = step?.maneuver ?? {};
      const modifier = stringValue(maneuver.modifier);
      const instruction = `${stringValue(maneuver.instruction) || '继续前行'} ${stringValue(step?.name)}${modifier ? ` (${modifier})` : ''}`.trim();
      steps.push({ instruction, distanceM: nonNegativeNumber(step?.distance), durationS: nonNegativeNumber(step?.duration) });
    }
  }
  const coordinates = route?.geometry?.type === 'LineString' && Array.isArray(route.geometry.coordinates)
    ? route.geometry.coordinates
    : [];
  return {
    provider: 'osrm',
    distanceM: nonNegativeNumber(route?.distance),
    durationS: nonNegativeNumber(route?.duration),
    geometry: convertWgsGeometry(coordinates),
    steps,
    alternatives: [],
    waypointCount: 0,
  };
}

export class OsrmClient {
  constructor(options) { this.opts = options; }

  async route(origin, destination, profile, options = {}, signal) {
    if (!['driving', 'walking', 'cycling'].includes(profile)) throw new Error(`OSRM 不支持 ${profile} 路线`);
    const waypoints = Array.isArray(options.waypoints) ? options.waypoints : [];
    const points = [origin, ...waypoints, destination];
    const wgsPoints = points.map(([lng, lat]) => gcj02ToWgs84(lng, lat));
    const url = new URL(`${this.opts.baseUrl ?? PUBLIC_OSRM}/route/v1/${profile}/${wgsPoints.map(formatLngLat).join(';')}`);
    url.searchParams.set('overview', 'full');
    url.searchParams.set('geometries', 'geojson');
    url.searchParams.set('steps', 'true');
    url.searchParams.set('alternatives', options.alternatives === true ? 'true' : 'false');
    const body = await fetchJson(url, {
      signal,
      timeoutMs: this.opts.timeoutMs,
      provider: 'OSRM',
      fetchImpl: this.opts.fetchImpl,
      networkHint: '免费路线服务可能不可达；请直接提供坐标，或配置高德 AMAP_API_KEY。',
    });
    const routes = Array.isArray(body?.routes) ? body.routes : [];
    if (body?.code !== 'Ok' || !routes.length) {
      throw new Error(`OSRM 未找到路线（${stringValue(body?.code) || 'unknown'}）。请检查坐标，或配置高德 AMAP_API_KEY。`);
    }
    const first = parseRoute(routes[0]);
    first.waypointCount = waypoints.length;
    if (options.alternatives === true) {
      first.alternatives = routes.slice(1).map((route) => {
        const parsed = parseRoute(route);
        return { provider: parsed.provider, distanceM: parsed.distanceM, durationS: parsed.durationS };
      });
    }
    return first;
  }

  dispose() {}
}
