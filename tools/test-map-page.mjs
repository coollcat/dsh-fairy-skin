// Route-level test for the browser map page: the patched MapLibre asset route
// and the key-safe place search / route lookup routes. Real handlers, a
// disposable DSH_HOME and a fake Amap upstream; no DSH boot, no network.
// Run: node tools/test-map-page.mjs
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { callRoute, createHostCtx, withTempHome } from './support/host-test.mjs';

await withTempHome('fairy-map-page-', async (home) => {
  // Keep the Amap rate limiter out of the test's wall clock.
  mkdirSync(join(home, 'storages/fairy-skin'), { recursive: true });
  writeFileSync(join(home, 'storages/fairy-skin/settings.json'), JSON.stringify({ mapMaxQps: 100 }));

  const credentials = {
    async resolve(ref) { return ref === 'AMAP_API_KEY' ? { value: 'test-map-key' } : undefined; },
    async describe(ref) { return { configured: ref === 'AMAP_API_KEY', writable: true }; },
  };
  const skin = await import('../lib/index.js');
  const ctx = createHostCtx({ services: { credentials } });
  skin.apply(ctx);
  const route = (path) => ctx.routes.find((entry) => entry.path === path && entry.kind === 'exact');

  // ── patched asset route ────────────────────────────────────────────────
  const assetRoute = route('/fairy-skin/maplibre.js');
  assert.ok(assetRoute, 'maplibre asset route registered');
  let res = await callRoute(assetRoute, { method: 'GET' });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/javascript/);
  assert.ok(res.headers.etag, 'asset carries an ETag');
  assert.ok(res.payload.includes('fairy-map-scale'), 'asset ships the scale bar');
  assert.ok(res.payload.includes('scrollZoom:!0'), 'asset enables PC wheel zoom');
  const etag = res.headers.etag;

  res = await callRoute(assetRoute, { method: 'GET', headers: { 'if-none-match': etag } });
  assert.equal(res.status, 304, 'unchanged asset revalidates without a body');
  assert.equal(res.payload, '');

  res = await callRoute(assetRoute, { method: 'HEAD' });
  assert.equal(res.status, 200);
  assert.equal(res.payload, '', 'HEAD sends no body');

  res = await callRoute(assetRoute, { method: 'POST' });
  assert.equal(res.status, 405);

  // ── fake Amap upstream ────────────────────────────────────────────────
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const href = String(url);
    calls.push(href);
    const json = (body) => ({
      ok: true, status: 200, statusText: 'OK',
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => body,
    });
    if (href.includes('/v5/place/text')) {
      return json({
        status: '1',
        pois: [
          { name: '测试咖啡', location: '121.4737,31.2304', address: '测试路 1 号', type: '餐饮服务' },
          { name: '测试书店', location: '121.4800,31.2350', address: '测试路 2 号', type: '购物服务' },
        ],
      });
    }
    if (href.includes('/v3/geocode/geo')) {
      return json({
        status: '1',
        geocodes: [{
          formatted_address: '上海市黄浦区测试路',
          location: '121.4737,31.2304',
          city: '上海市', province: '上海市', district: '黄浦区', adcode: '310101',
        }],
      });
    }
    if (href.includes('/v5/direction/')) {
      return json({
        status: '1',
        route: {
          paths: [{
            distance: '1200',
            cost: { duration: '300' },
            steps: [
              { instruction: '沿测试路向东行驶', step_distance: '700', cost: { duration: '180' }, polyline: '121.4737,31.2304;121.4780,31.2310' },
              { instruction: '右转进入测试大道', step_distance: '500', cost: { duration: '120' }, polyline: '121.4780,31.2310;121.4830,31.2330' },
            ],
          }],
        },
      });
    }
    throw new Error(`unexpected upstream ${href}`);
  };

  try {
    // ── place search ─────────────────────────────────────────────────────
    const searchRoute = route('/fairy-skin/map-search');
    assert.ok(searchRoute, 'map search route registered');

    res = await callRoute(searchRoute, { method: 'GET', url: '/fairy-skin/map-search' });
    assert.equal(res.status, 400, 'missing q is rejected');
    assert.match(JSON.parse(res.payload).error, /q is required/);

    res = await callRoute(searchRoute, { method: 'GET', url: '/fairy-skin/map-search?q=' + encodeURIComponent('咖啡') });
    assert.equal(res.status, 200);
    let data = JSON.parse(res.payload);
    assert.equal(data.ok, true);
    assert.equal(data.provider, 'amap');
    assert.equal(data.results.length, 2);
    assert.equal(data.results[0].label, '测试咖啡');
    assert.deepEqual(data.results[0].location, [121.4737, 31.2304]);
    assert.equal(data.results[0].id, 'place-0');
    assert.ok(!res.payload.includes('test-map-key'), 'search never returns the key');

    // ── route planning ──────────────────────────────────────────────────
    const routeRoute = route('/fairy-skin/map-route');
    assert.ok(routeRoute, 'map route route registered');

    res = await callRoute(routeRoute, { method: 'GET', url: '/fairy-skin/map-route?from=甲&to=乙&mode=driving' });
    assert.equal(res.status, 200);
    data = JSON.parse(res.payload);
    assert.equal(data.ok, true);
    assert.equal(data.mode, 'driving');
    assert.equal(data.distanceM, 1200);
    assert.equal(data.durationS, 300);
    assert.equal(data.geometry.length, 3, 'both step polylines are merged and the shared vertex deduped');
    assert.equal(data.steps.length, 2);
    assert.equal(data.steps[0].instruction, '沿测试路向东行驶');
    assert.ok(!res.payload.includes('test-map-key'), 'route never returns the key');

    res = await callRoute(routeRoute, { method: 'GET', url: '/fairy-skin/map-route?from=甲' });
    assert.equal(res.status, 400, 'missing endpoint is rejected');
    assert.match(JSON.parse(res.payload).error, /from and to are required/);

    // Ordered stop list with one travel mode per gap.
    res = await callRoute(routeRoute, {
      method: 'GET',
      url: '/fairy-skin/map-route?stops=121.47,31.23;121.48,31.235;121.49,31.24&modes=driving,walking',
    });
    assert.equal(res.status, 200);
    data = JSON.parse(res.payload);
    assert.equal(data.ok, true);
    assert.equal(data.stops.length, 3);
    assert.equal(data.legs.length, 2);
    assert.equal(data.legs[0].mode, 'driving');
    assert.equal(data.legs[1].mode, 'walking');
    assert.equal(data.legs[0].distanceM, 1200);
    assert.equal(data.distanceM, 2400, 'totals are the sum of the legs');
    assert.equal(data.durationS, 600);
    assert.ok(!res.payload.includes('test-map-key'), 'multi-leg route never returns the key');

    res = await callRoute(routeRoute, { method: 'GET', url: '/fairy-skin/map-route?stops=121.47,31.23' });
    assert.equal(res.status, 400, 'a stop list needs two points');

    assert.ok(calls.length >= 3, 'the routes really called the map engine');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

console.log('[fairy-skin] map page: asset route + key-safe search/route lookups ok');
