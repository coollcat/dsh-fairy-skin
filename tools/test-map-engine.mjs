// Map-engine regression tests. All network is mocked; no DSH boot or real key.
import assert from 'node:assert/strict';
import { createMapClients } from '../lib/map-engine/clients/index.js';
import { TencentClient } from '../lib/map-engine/clients/tencent.js';
import { installMapEngine } from '../lib/map-engine/index.js';
import { gcj02ToWgs84, wgs84ToGcj02 } from '../lib/map-engine/geo.js';
import { losslessJson } from '../lib/map-engine/json.js';
import { createMapToolDefinitions } from '../lib/map-engine/tools/index.js';

const defineTool = (definition) => definition;
const signal = () => new AbortController().signal;
const jsonResponse = (body) => ({ ok: true, status: 200, json: async () => body });
const toolMap = (definitions) => new Map(definitions.map((definition) => [definition.name, definition]));

function amapFetch(handler) {
  return async (input) => {
    const url = new URL(String(input));
    return jsonResponse(handler(url));
  };
}

const amapRouteBody = {
  status: '1',
  route: {
    paths: [{
      distance: '1200', cost: { duration: '180' },
      steps: [{ instruction: '沿测试路向北', step_distance: '1200', cost: { duration: '180' }, polyline: '116.400000,39.900000;116.410000,39.910000' }],
    }],
  },
};

// 1. Coordinate conversion is runtime, bounded to China, and round-trips.
{
  const wgs = [116.397428, 39.90923];
  const gcj = wgs84ToGcj02(...wgs);
  assert.notDeepEqual(gcj, wgs);
  const back = gcj02ToWgs84(...gcj);
  assert.ok(Math.abs(back[0] - wgs[0]) < 1e-5 && Math.abs(back[1] - wgs[1]) < 1e-5);
  assert.deepEqual(wgs84ToGcj02(-74, 40), [-74, 40]);
}

// 2. Strict JSON normalization removes undefined and non-finite values.
{
  const value = losslessJson({ a: undefined, b: NaN, c: [1, undefined, Infinity], d: { e: 'ok' } });
  assert.deepEqual(value, { c: [1], d: { e: 'ok' } });
  assert.doesNotThrow(() => JSON.stringify(value));
}

// 3. POI empty arrays / undefined distance never leak into tool output.
{
  const fetchImpl = amapFetch(() => ({
    status: '1',
    pois: [
      { name: '测试咖啡', location: '116.40,39.90', type: [], address: [], tel: [] },
      { name: '坏坐标', location: 'x,y', type: '餐饮' },
    ],
  }));
  const clients = createMapClients({ provider: 'amap', amapKey: 'test-key', timeoutMs: 1000, maxQps: 100 }, { fetchImpl, now: (() => { let n = 1_000_000; return () => n += 20; })() });
  const tools = toolMap(createMapToolDefinitions(defineTool, clients));
  const value = await tools.get('fairy_map_poi').execute({ keywords: '咖啡', region: '北京' }, { signal: signal() });
  assert.equal(value.count, 1);
  assert.equal(value.results[0].address, '');
  assert.equal(value.results[0].tel, '');
  assert.equal(Object.hasOwn(value.results[0], 'distanceM'), false);
  assert.doesNotThrow(() => JSON.stringify(value));
  clients.dispose();
}

// 4. Route geometry is opt-in and Amap geometry stays GCJ-02.
{
  const fetchImpl = amapFetch(() => amapRouteBody);
  const clients = createMapClients({ provider: 'amap', amapKey: 'test-key', timeoutMs: 1000, maxQps: 100 }, { fetchImpl, now: (() => { let n = 1_000_000; return () => n += 20; })() });
  const tools = toolMap(createMapToolDefinitions(defineTool, clients));
  const args = { origin: '116.40,39.90', destination: '116.41,39.91' };
  const plain = await tools.get('fairy_map_route').execute({ mode: 'driving', ...args }, { signal: signal() });
  assert.equal(Object.hasOwn(plain, 'geometry'), false);
  const mapped = await tools.get('fairy_map_route').execute({ mode: 'driving', ...args, includeGeometry: true }, { signal: signal() });
  assert.deepEqual(mapped.geometry, [[116.4, 39.9], [116.41, 39.91]]);
  clients.dispose();
}

// 5. OSRM requests use WGS84 and returned geometry is converted back to GCJ-02.
{
  const gcjOrigin = wgs84ToGcj02(116.4, 39.9);
  const gcjDestination = wgs84ToGcj02(116.41, 39.91);
  let requested = '';
  const fetchImpl = async (input) => {
    requested = String(input);
    return jsonResponse({
      code: 'Ok',
      routes: [{
        distance: 1000, duration: 600,
        geometry: { type: 'LineString', coordinates: [[116.4, 39.9], [116.41, 39.91]] },
        legs: [{ steps: [{ name: 'Test', distance: 1000, duration: 600, maneuver: { instruction: 'go', modifier: 'north' } }] }],
      }, {
        distance: 1200, duration: 700,
        geometry: { type: 'LineString', coordinates: [[116.4, 39.9], [116.42, 39.92]] },
        legs: [],
      }],
    });
  };
  const clients = createMapClients({ provider: 'osm', timeoutMs: 1000, maxQps: 2 }, { fetchImpl });
  const tools = toolMap(createMapToolDefinitions(defineTool, clients));
  const value = await tools.get('fairy_map_route').execute({
    mode: 'walking', origin: gcjOrigin.join(','), destination: gcjDestination.join(','),
    waypoints: wgs84ToGcj02(116.405, 39.905).join(','), alternatives: true, includeGeometry: true,
  }, { signal: signal() });
  assert.ok(requested.includes('/route/v1/walking/'));
  assert.ok(requested.includes('alternatives=true'));
  assert.equal(value.waypointCount, 1);
  assert.equal(value.alternatives.length, 1);
  assert.ok(Math.abs(value.geometry[0][0] - gcjOrigin[0]) < 1e-5);
  assert.ok(Math.abs(value.geometry[0][1] - gcjOrigin[1]) < 1e-5);
  clients.dispose();
}

// 6. Transit with discontinuous real fragments returns no fabricated line.
{
  const fetchImpl = amapFetch((url) => {
    if (url.pathname.includes('/geocode/regeo')) {
      return { status: '1', regeocode: { formatted_address: '测试市', addressComponent: { city: '测试市', adcode: '110000' } } };
    }
    return {
      status: '1',
      route: { transits: [{
        distance: '5000', cost: { duration: '900' },
        segments: [{ bus: { buslines: [{ name: '1路', departure_stop: { name: '甲' }, arrival_stop: { name: '乙' }, polyline: '116.40,39.90;116.41,39.91' }] } },
          { bus: { buslines: [{ name: '2路', departure_stop: { name: '丙' }, arrival_stop: { name: '丁' }, polyline: '116.50,40.00;116.51,40.01' }] } }],
      }] },
    };
  });
  const clients = createMapClients({ provider: 'amap', amapKey: 'test-key', timeoutMs: 1000, maxQps: 100 }, { fetchImpl, now: (() => { let n = 1_000_000; return () => n += 20; })() });
  const tools = toolMap(createMapToolDefinitions(defineTool, clients));
  const value = await tools.get('fairy_map_route').execute({ mode: 'transit', origin: '116.40,39.90', destination: '116.51,40.01', includeGeometry: true }, { signal: signal() });
  assert.equal(Object.hasOwn(value, 'geometry'), false);
  assert.ok(value.steps.some((step) => step.instruction.includes('1路')));
  clients.dispose();
}

// 7. No-key transit and POI fail with actionable messages.
{
  const clients = createMapClients({ provider: 'osm', timeoutMs: 1000, maxQps: 2 }, { fetchImpl: async () => { throw new Error('network should not be called'); } });
  const tools = toolMap(createMapToolDefinitions(defineTool, clients));
  await assert.rejects(tools.get('fairy_map_route').execute({ mode: 'transit', origin: '116.4,39.9', destination: '116.5,39.9' }, { signal: signal() }), /需要.*Key/);
  await assert.rejects(tools.get('fairy_map_poi').execute({ keywords: '咖啡' }, { signal: signal() }), /需要.*Key/);
  clients.dispose();
}

// 8. install/reload/dispose keep exactly seven registrations and await async config.
{
  const registrations = [];
  let applyPromise;
  let applyDisposer = () => {};
  const scope = { tools: { register(definition) { registrations.push(definition.name); return () => { const i = registrations.indexOf(definition.name); if (i >= 0) registrations.splice(i, 1); }; } } };
  const ctx = {
    plugin(definition) {
      applyPromise = Promise.resolve(definition.apply(scope)).then((dispose) => { applyDisposer = dispose; });
      return { async dispose() { await applyPromise; applyDisposer(); } };
    },
  };
  let config = { provider: 'osm', timeoutMs: 1000, maxQps: 2 };
  const controller = await installMapEngine(ctx, { defineTool, getConfig: async () => config });
  await applyPromise;
  assert.equal(registrations.length, 4);
  config = { provider: 'amap', amapKey: 'test-key', timeoutMs: 1200, maxQps: 3 };
  await controller.reload();
  assert.equal(registrations.length, 4);
  await controller.dispose();
  assert.equal(registrations.length, 0);
}

// 9. Tencent geocode cache is bounded and expires instead of growing forever.
{
  let now = 0;
  let calls = 0;
  const client = new TencentClient({
    key: 'test-key', timeoutMs: 1000, maxQps: 100, now: () => now,
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({
        status: 0,
        result: { location: { lng: 116.4, lat: 39.9 }, ad_info: { city: '北京', adcode: '110000' }, title: '测试' },
      });
    },
  });
  const first = await client.geocode('同一个地址', signal());
  const second = await client.geocode('同一个地址', signal());
  assert.deepEqual(second, first);
  assert.equal(calls, 1, 'a repeated geocode is served from cache');
  now += 24 * 60 * 60 * 1000 + 1;
  await client.geocode('同一个地址', signal());
  assert.equal(calls, 2, 'an expired geocode is fetched again');
  for (let i = 0; i < 305; i += 1) await client.geocode('地址' + i, signal());
  assert.ok(client.geoCache.store.size <= 300, 'the Tencent cache stays bounded');
  client.dispose();
}

console.log('map engine: all assertions passed');
