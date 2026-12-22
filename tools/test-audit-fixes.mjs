// Regression checks for the performance/adaptation/slimming audit fixes:
// map lookup client reuse, single-serialization home snapshots, host-class
// memoization, early stylesheet routes and the touch/compact CSS contracts.
// Run: node tools/test-audit-fixes.mjs
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callRoute, createHostCtx, withTempHome } from './support/host-test.mjs';
import { hostSelector, hostClassNames, hostSelectorText } from '../lib/shared/host-classes.js';

const root = fileURLToPath(new URL('../', import.meta.url));

// ── host class memoization keeps the exact selector expansion ──────────────
assert.equal(hostSelector('GRgSLq_primary'), ':is(.GRgSLq_primary,.uV2eYG_primary)');
assert.strictEqual(hostSelector('GRgSLq_primary'), hostSelector('GRgSLq_primary'));
assert.strictEqual(hostClassNames('SVAs4q_label'), hostClassNames('SVAs4q_label'));
assert.equal(hostSelectorText('.GRgSLq_primary'), ':is(.GRgSLq_primary,.uV2eYG_primary)');

await withTempHome('fairy-audit-fixes-', async (home) => {
  mkdirSync(join(home, 'storages/fairy-skin'), { recursive: true });
  writeFileSync(join(home, 'storages/fairy-skin/settings.json'), JSON.stringify({ mapMaxQps: 100 }));
  let key = 'audit-map-key';
  const credentials = {
    async resolve(ref) { return ref === 'AMAP_API_KEY' ? { value: key } : undefined; },
    async describe(ref) { return { configured: ref === 'AMAP_API_KEY', writable: true }; },
  };
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const href = String(url);
    calls.push(href);
    const json = (body) => ({
      ok: true, status: 200, statusText: 'OK',
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => body,
    });
    if (href.includes('/v5/place/text')) {
      return json({ status: '1', pois: [{ name: '咖啡', location: '121.4737,31.2304', address: '测试路 1 号', type: '餐饮服务' }] });
    }
    if (href.includes('/v3/geocode/geo')) {
      return json({ status: '1', geocodes: [{ formatted_address: '上海测试路', location: '121.4737,31.2304', city: '上海市', province: '上海市', district: '黄浦区', adcode: '310101' }] });
    }
    if (href.includes('/v5/place/around')) return json({ status: '1', pois: [] });
    if (href.includes('/v5/direction/')) {
      return json({ status: '1', route: { paths: [{ distance: '1200', cost: { duration: '300' }, steps: [{ instruction: '向东', step_distance: '1200', cost: { duration: '300' }, polyline: '121.4737,31.2304;121.4780,31.2310' }] }] } });
    }
    throw new Error('unexpected upstream ' + href);
  };
  try {
    const skin = await import('../lib/index.js');
    const ctx = createHostCtx({ services: { credentials } });
    skin.apply(ctx);
    const route = (path, kind = 'exact') => ctx.routes.find((entry) => entry.path === path && entry.kind === kind);
    const search = route('/fairy-skin/map-search');
    const early = route('/fairy-skin/early.css', 'prefix');
    const earlyFx = route('/fairy-skin/early-fx.css', 'prefix');
    assert.ok(search && early && earlyFx, 'map lookup and early stylesheet routes registered');

    let res = await callRoute(early, { method: 'GET' });
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/css/);
    assert.ok(res.payload.includes('data-fairy-compact'));
    res = await callRoute(earlyFx, { method: 'GET' });
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/css/);

    // Repeated sidebar searches share the provider client and its TTL cache.
    res = await callRoute(search, { method: 'GET', url: '/fairy-skin/map-search?q=' + encodeURIComponent('咖啡') });
    assert.equal(res.status, 200);
    const afterFirst = calls.length;
    assert.ok(afterFirst >= 1);
    res = await callRoute(search, { method: 'GET', url: '/fairy-skin/map-search?q=' + encodeURIComponent('咖啡') });
    assert.equal(res.status, 200);
    assert.equal(calls.length, afterFirst, 'repeated search reuses the TTL cache');
    // Rotating the credential changes the cache identity and rebuilds the client.
    key = 'audit-map-key-rotated';
    res = await callRoute(search, { method: 'GET', url: '/fairy-skin/map-search?q=' + encodeURIComponent('咖啡') });
    assert.equal(res.status, 200);
    assert.ok(calls.length > afterFirst, 'credential change rebuilds the lookup clients');
    assert.ok(!res.payload.includes('audit-map-key-rotated'), 'key never leaves the host');

    // Same route points reuse the route cache as well.
    const routeRoute = route('/fairy-skin/map-route');
    const routeUrl = '/fairy-skin/map-route?stops=121.47,31.23;121.48,31.235&modes=driving';
    res = await callRoute(routeRoute, { method: 'GET', url: routeUrl });
    assert.equal(res.status, 200);
    const afterRoute = calls.length;
    res = await callRoute(routeRoute, { method: 'GET', url: routeUrl });
    assert.equal(res.status, 200);
    assert.equal(calls.length, afterRoute, 'repeated route reuses the route cache');
    const routeBody = JSON.parse(res.payload);
    assert.equal(routeBody.legs[0].distanceM, 1200);
    assert.equal(routeBody.distanceM, 1200);

    // /home route still ships every field with one serialization pass.
    const homeRes = await callRoute(route('/fairy-skin/home'), { method: 'GET' });
    assert.equal(homeRes.status, 200);
    const homeObj = JSON.parse(homeRes.payload);
    assert.equal(homeObj.ok, true);
    assert.equal(typeof homeObj.rev, 'string');
    assert.equal(typeof homeObj.updatedAt, 'number');
    assert.equal(typeof homeObj.pending, 'boolean');
    assert.equal(typeof homeObj.stale, 'boolean');
    assert.equal(typeof homeObj.scanAt, 'number');

    // workspace-view write still returns the normalized view directly.
    const wvRes = await callRoute(route('/fairy-skin/workspace-view'), {
      method: 'POST',
      body: JSON.stringify({ view: { groupBy: 'workspace', expanded: [], archivedFilter: 'all' } }),
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(wvRes.status, 200);
    const wvBody = JSON.parse(wvRes.payload);
    assert.ok(wvBody.view && wvBody.view.groupBy === 'workspace');
    const wvFile = join(home, 'storages/fairy-skin/workspace-view.json');
    const wvBefore = JSON.parse(readFileSync(wvFile, 'utf8')).updatedAt;
    await new Promise((resolve) => setTimeout(resolve, 12));
    const wvAgain = await callRoute(route('/fairy-skin/workspace-view'), {
      method: 'POST',
      body: JSON.stringify({ view: wvBody.view }),
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(wvAgain.status, 200);
    assert.equal(JSON.parse(readFileSync(wvFile, 'utf8')).updatedAt, wvBefore, 'identical workspace view skips disk rewrite');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ── source contracts for the remaining fixes ───────────────────────────────
const apply = readFileSync(join(root, 'src/client/parts/40-apply.js'), 'utf8');
assert.match(apply, /const stopMapNav = installMapNavLinks\(\);/);
assert.match(apply, /ctx\.effect\(\(\) => stopMapNav/);
const builtClient = readFileSync(join(root, 'lib/client.js'), 'utf8');
assert.match(builtClient, /installMapNavLinks\(\)/, 'built client wires map nav decoration');
const maplibre = readFileSync(join(root, 'lib/maplibre.js'), 'utf8');
assert.match(maplibre, /f\.on\(`move`, fairyScaleTick\)/);
assert.doesNotMatch(maplibre, /f\.on\(`zoom`, fairyScaleTick\)/);
const genuiHost = readFileSync(join(root, 'lib/genui-host.js'), 'utf8');
assert.match(genuiHost, /const renderUiSchemaVisible = schemas\.some/);

const css = readFileSync(join(root, 'src/client/skin.css'), 'utf8');
assert.match(css, /@media \(pointer: coarse\) \{[\s\S]{0,700}\.fairy-ag-del \{ opacity: 1; width: 44px; height: 44px/);
assert.match(css, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \.fairy-settings-back \{[\s\S]{0,400}display: inline-flex/);
assert.match(css, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \.sm-page \.sm-rowActions \{[\s\S]{0,250}flex-wrap: wrap/);
assert.match(css, /max-height: calc\(100vh - 40px\);\s*max-height: calc\(100dvh - 40px\)/);
assert.match(css, /max-height: calc\(100vh - 300px\);\s*max-height: calc\(100dvh - 300px\)/);
assert.match(css, /max-height: 92vh; max-height: 92dvh/);
assert.match(css, /bottom: calc\(180px \+ env\(safe-area-inset-bottom, 0px\)\)/);
assert.match(css, /-webkit-backdrop-filter: blur\(22px\)/);
assert.match(css, /@media \(pointer: coarse\) \{[\s\S]{0,1400}\.fairy-set-input/);

// The persisted header cache keeps one serialization per entry.
const listAccel = readFileSync(join(root, 'lib/list-accel.js'), 'utf8');
assert.match(listAccel, /valueText = JSON\.stringify\(entry\.value\)/);
assert.doesNotMatch(listAccel, /JSON\.parse\(JSON\.stringify\(entry\.value\)\)/);

console.log('[fairy-skin] audit fixes: map cache, snapshot, host classes and adaptation ok');
