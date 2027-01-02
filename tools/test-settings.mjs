// Route-level test for the host half: real handlers, real files, no DSH boot.
// Run: DSH_HOME=/tmp/fairy-settings-test node tools/test-settings.mjs
import assert from 'node:assert/strict';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { callRoute, createHostCtx, withTempHome } from './support/host-test.mjs';

await withTempHome('fairy-home-', async (home) => {
const skin = await import('../lib/index.js');

const ctx = createHostCtx({ logger: { warn: (...args) => console.warn('[warn]', ...args) } });
skin.apply(ctx);
assert.equal(skin.name, 'fairy-skin');

const { routes, listeners } = ctx;

const route = (path, kind) => routes.find((r) => r.path === path && r.kind === kind);
const settingsRoute = route('/fairy-skin/settings', 'exact');
assert.ok(settingsRoute, 'settings route registered');
assert.ok(route('/fairy-skin/early.css', 'prefix'), 'early.css route registered');

const call = (method, body, headers = {}) => callRoute(settingsRoute, { method, body, headers });

// empty read
let res = await call('GET');
assert.equal(res.status, 200);
assert.deepEqual(JSON.parse(res.payload), { settings: {}, rev: '' });

// write + read back
res = await call('POST', JSON.stringify({ motion: 'low', eye: false, chatWidthPx: 1000, composerWidth: 'full', hiddenPlugins: ['插件A'] }));
assert.equal(res.status, 200);
let view = JSON.parse(res.payload);
assert.equal(view.settings.motion, 'low');
assert.equal(view.settings.eye, false);
assert.equal(view.settings.chatWidthPx, 1000);
assert.equal(view.settings.composerWidth, 'full', 'composer width setting persists');
assert.deepEqual(view.settings.hiddenPlugins, ['插件A']);
const revAfterWrite = view.rev;

const file = join(home, 'storages/fairy-skin/settings.json');
// Windows has no POSIX permission bits: the mode is always 0666 there.
if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600, 'settings file is 0600');
assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).motion, 'low');

// dirty input is dropped, not stored
res = await call('POST', JSON.stringify({
  motion: 'ultra', chatWidth: 'huge', chatWidthPx: 99999, composerWidth: 'sideways', eye: 'yes',
  evil: 'drop table', brandSubText: 'x'.repeat(500), hiddenPlugins: [1, 'ok', 'y'.repeat(500)],
}));
assert.equal(res.status, 200);
view = JSON.parse(res.payload);
assert.equal(view.settings.motion, 'low', 'invalid enum keeps previous value');
assert.equal(view.settings.chatWidth, undefined, 'invalid enum from empty store is not stored');
assert.equal(view.settings.chatWidthPx, 1000, 'out-of-range int not stored');
assert.equal(view.settings.composerWidth, 'full', 'invalid composer width keeps previous value');
assert.equal(view.settings.eye, false, 'non-boolean not stored');
assert.equal(view.settings.evil, undefined, 'unknown key not stored');
assert.equal(view.settings.brandSubText, undefined, 'removed text key is dropped');
assert.deepEqual(view.settings.hiddenPlugins, ['ok'], 'bad array members filtered');
assert.notEqual(view.rev, revAfterWrite, 'rev changes with content');

// unicode round-trip on a surviving string array; removed text keys stay gone
res = await call('POST', JSON.stringify({
  heroTitleA: '世界全剧终，', footerLabel: '会话与工作区', hiddenPlugins: ['会话与工作区'],
}));
view = JSON.parse(res.payload);
assert.equal(view.settings.heroTitleA, undefined, 'removed hero copy key is dropped');
assert.equal(view.settings.footerLabel, undefined, 'removed footer label key is dropped');
assert.deepEqual(view.settings.hiddenPlugins, ['会话与工作区'], 'unicode array round-trips');

// method + origin guards
res = await call('PUT');
assert.equal(res.status, 405);
assert.equal(res.headers.allow, 'GET, HEAD, POST');

res = await call('POST', JSON.stringify({ eye: true }), { origin: 'http://evil.example' });
assert.equal(res.status, 403, 'foreign origin without fetch-site metadata rejected');

res = await call('POST', JSON.stringify({ eye: true }), { origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' });
assert.equal(res.status, 403, 'cross-site write still rejected (CSRF guard kept)');

res = await call('POST', JSON.stringify({ eye: true }), { origin: 'http://localhost:3080' });
assert.equal(res.status, 200, 'localhost origin accepted (legacy loopback fallback)');

// The real-user case: page served through a tunnel / non-published origin but
// the browser marks the fetch same-origin. This is what broke multi-device sync.
res = await call('POST', JSON.stringify({ eye: true }), { origin: 'https://gui.example-tunnel.net', 'sec-fetch-site': 'same-origin' });
assert.equal(res.status, 200, 'same-origin fetch from tunnel origin accepted');

res = await call('POST', JSON.stringify({ eye: true }), { origin: 'http://127.0.0.1:3080' });
assert.equal(res.status, 200, 'same-origin write accepted');

// Web behind a reverse proxy: Host is the public authority, while getOrigin()
// still reports the loopback listener. Older browsers may omit Sec-Fetch-Site.
res = await call('POST', JSON.stringify({ eye: true }), { origin: 'https://gui.example-tunnel.net', host: 'gui.example-tunnel.net' });
assert.equal(res.status, 200, 'public Host matching Origin is accepted without fetch metadata');
res = await call('POST', JSON.stringify({ eye: true }), { origin: 'https://evil.example', host: 'gui.example-tunnel.net' });
assert.equal(res.status, 403, 'foreign Origin with the public Host is still rejected');

// malformed body
res = await call('POST', '{not json');
assert.equal(res.status, 400);
res = await call('POST', '[]');
assert.equal(res.status, 400);

// HEAD answers like GET, no body
res = await call('HEAD');
assert.equal(res.status, 200);

// corrupt file does not take the route down
rmSync(file);
mkdirOrigin: {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  mkdirSync(join(home, 'storages/fairy-skin'), { recursive: true });
  writeFileSync(file, '{ broken');
}
res = await call('GET');
assert.equal(res.status, 200);
assert.deepEqual(JSON.parse(res.payload).settings, {});

// ── Fairy map engine config ───────────────────────────────────────────────
const mapRoute = route('/fairy-skin/map-config', 'exact');
assert.ok(mapRoute, 'map-config route registered');
const callMap = (method, body, headers = {}) => callRoute(mapRoute, { method, body, headers });
res = await callMap('GET');
let mapView = JSON.parse(res.payload);
assert.deepEqual(mapView, {
  provider: 'amap', timeoutMs: 15000, maxQps: 2,
  key: { credentials: false, configured: false, writable: false },
  tencent: { credentials: false, configured: false, writable: false },
});
res = await callMap('POST', JSON.stringify({ provider: 'nope' }));
assert.equal(res.status, 400);
res = await callMap('POST', JSON.stringify({ provider: 'osm', timeoutMs: 9000, maxQps: 3 }));
assert.equal(res.status, 200);
mapView = JSON.parse(res.payload);
assert.equal(mapView.provider, 'osm');
assert.equal(mapView.timeoutMs, 9000);
assert.equal(mapView.maxQps, 3);
res = await callMap('POST', JSON.stringify({ amapKey: 'not-a-real-key' }));
assert.equal(res.status, 503, 'key write needs the credential service');
res = await callMap('POST', JSON.stringify({ provider: 'flat' }), { origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' });
assert.equal(res.status, 403, 'map-config write keeps the CSRF guard');

let storedKey = '';
const credentials = {
  async resolve() { return storedKey ? { value: storedKey, source: 'test' } : undefined; },
  async describe() { return { configured: !!storedKey, writable: true, source: 'test' }; },
  async set(_ref, value) { storedKey = value; },
  async unset() { storedKey = ''; },
};
const mapCtx = createHostCtx({ services: { credentials } });
skin.apply(mapCtx);
const secureMapRoute = mapCtx.routes.find((r) => r.path === '/fairy-skin/map-config' && r.kind === 'exact');
const callSecureMap = (method, body) => callRoute(secureMapRoute, { method, body });
res = await callSecureMap('POST', JSON.stringify({ provider: 'amap', amapKey: 'secret-map-key' }));
assert.equal(res.status, 200);
mapView = JSON.parse(res.payload);
assert.equal(mapView.key.configured, true);
assert.ok(!res.payload.includes('secret-map-key'), 'map key never returns to the browser');
assert.ok(!readFileSync(join(home, 'storages/fairy-skin/settings.json'), 'utf8').includes('secret-map-key'), 'map key never enters settings.json');
res = await callSecureMap('POST', JSON.stringify({ clearAmapKey: true }));
assert.equal(res.status, 200);
assert.equal(JSON.parse(res.payload).key.configured, false);
assert.equal(storedKey, '');

rmSync(home, { recursive: true, force: true });
console.log('settings route: all assertions passed');

// ── workspace view across devices ──────────────────────────────────────────
// The native sidebar store persists only in localStorage; the host mirrors it
// and seeds it from an inline <head> script before the store hydrates.
const viewRoute = route('/fairy-skin/workspace-view', 'exact');
assert.ok(viewRoute, 'workspace-view route registered');
const callView = (method, body, headers = {}) => callRoute(viewRoute, { method, body, headers });

res = await callView('GET');
assert.equal(res.status, 200);
assert.deepEqual(JSON.parse(res.payload), { view: null, rev: '' });

res = await callView('POST', JSON.stringify({ view: {
  groupBy: 'workspace-tree', orderBy: 'manual', archivedFilter: 'show',
  groupExpansion: { ws1: true, ws2: false, ws3: 'nope' },
  sessionOrderByAccount: { ws1: ['s1', 's2'], ws2: 'nope' },
  evil: 'drop',
} }));
assert.equal(res.status, 200);
let storedView = JSON.parse(readFileSync(join(home, 'storages/fairy-skin/workspace-view.json'), 'utf8'));
assert.equal(storedView.view.groupBy, 'workspace-tree');
assert.equal(storedView.view.orderBy, 'manual');
assert.deepEqual(storedView.view.groupExpansion, { ws1: true, ws2: false });
assert.deepEqual(storedView.view.sessionOrderByAccount, { ws1: ['s1', 's2'] });
assert.equal(storedView.view.evil, undefined, 'unknown key dropped');
assert.equal(storedView.view.archiveFlag, undefined);

if (process.platform !== 'win32') assert.equal(statSync(join(home, 'storages/fairy-skin/workspace-view.json')).mode & 0o777, 0o600);

res = await callView('GET');
const gotView = JSON.parse(res.payload);
assert.deepEqual(gotView.view, storedView.view);
assert.ok(gotView.rev, 'rev present');

res = await callView('POST', JSON.stringify({ groupBy: 'flat', orderBy: 'updated' }));
assert.equal(res.status, 200, 'bare view object accepted');
assert.deepEqual(JSON.parse(res.payload).view.sessionOrderByAccount, {}, 'missing fields completed to native defaults');

res = await callView('POST', JSON.stringify({ view: { groupBy: 'nope' } }));
assert.equal(res.status, 400, 'a view with no valid field is rejected');

res = await callView('PUT');
assert.equal(res.status, 405);
res = await callView('POST', JSON.stringify({ view: { groupBy: 'flat' } }), { origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' });
assert.equal(res.status, 403, 'cross-site write rejected');
res = await callView('POST', '{bad json');
assert.equal(res.status, 400);

// head script is injected with the stored view and is safe to inline
const inject = listeners.get('webserver/index-inject');
assert.equal(typeof inject, 'function', 'index-inject listener registered');
const table = [];
inject(table);
const seed = table.filter((item) => item.kind === 'script').map((item) => item.text).find((text) => text.includes('dsh.workspace.view.v5'));
assert.ok(seed, 'workspace view seed script present');
assert.doesNotMatch(seed, /<\/script/i);
const memory = new Map();
vmRun(seed, memory);
const seeded = JSON.parse(memory.get('dsh.workspace.view.v5'));
assert.equal(seeded.groupBy, 'flat', 'seed carries the latest view');
// The native store REPLACES state on rehydrate; every field must be present or
// the sidebar's retainAccountKeys throws on undefined.
assert.deepEqual(Object.keys(seeded).sort(), ['archivedFilter', 'groupBy', 'groupExpansion', 'orderBy', 'sessionOrderByAccount']);
assert.deepEqual(seeded.sessionOrderByAccount, {});
assert.deepEqual(seeded.groupExpansion, {});

function vmRun(script, memory) {
  const localStorage = {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => { memory.set(key, String(value)); },
  };
  Function('localStorage', script)(localStorage);
}

// ── master switch: one toggle closes everything, across devices ────────────
// The switch lives in the same host-persisted settings object, so every device
// reads the same value on its next page load. Turning it off must strip every
// head contribution: no stylesheet, no view seed; only the marker script.
function runEarly(script, search = '', hash = '') {
  const attrs = {};
  const doc = {
    documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] },
    getElementById: () => null,
  };
  Function('document', 'location', 'URLSearchParams', script)(doc, { search, hash }, URLSearchParams);
  return attrs;
}
function injectTable() {
  const t = [];
  inject(t);
  return t;
}

// Start enabled (workspace-view test left the table in the enabled state).
let table2 = injectTable();
assert.ok(table2.some((i) => i.kind === 'html' && i.html.includes('fairy-early-css')), 'stylesheet present when enabled');
assert.ok(table2.some((i) => i.kind === 'script' && i.text.includes('dsh.workspace.view.v5')), 'view seed present when enabled');
assert.ok(table2.filter((i) => i.kind === 'script').some((i) => i.text.includes('__fairyWorkspaceViewSeed')), 'view seed marks its head copy');
const earlyOn = table2.filter((i) => i.kind === 'script').map((i) => i.text).find((t) => t.includes('data-fairy-enabled'));
assert.match(earlyOn, /window\.__fairySettingsSeed=seed/, 'host settings are seeded into the head');
assert.match(earlyOn, /var seed=\{/, 'seed is an object even when the reset store is empty');
assert.ok(!earlyOn.includes('fairy-early-fx'), 'effect sheet is not injected before first paint');
assert.equal(runEarly(earlyOn)['data-fairy-skin'], 'on', 'marker paints skinned when enabled');

// Flip the master switch off through the same settings route the client uses.
res = await call('POST', JSON.stringify({ enabled: false }));
assert.equal(res.status, 200);
assert.equal(JSON.parse(res.payload).settings.enabled, false);

table2 = injectTable();
assert.ok(!table2.some((i) => i.kind === 'html' && i.html.includes('fairy-early-css')), 'NO stylesheet when disabled');
assert.ok(!table2.some((i) => i.kind === 'script' && i.text.includes('dsh.workspace.view.v5')), 'NO view seed when disabled');
const earlyOff = table2.filter((i) => i.kind === 'script').map((i) => i.text).find((t) => t.includes('data-fairy-enabled'));
assert.ok(earlyOff, 'marker script still present so the client sees the switch');
assert.ok(earlyOff.includes('var seed=null;'), 'disabled host seeds no settings');
const offAttrs = runEarly(earlyOff);
assert.equal(offAttrs['data-fairy-enabled'], '0');
assert.equal(offAttrs['data-fairy-skin'], 'off');
assert.equal(offAttrs['data-fairy-disabled'], '1');
// URL override is the only per-tab escape hatch left, and does not persist.
const urlOn = runEarly(earlyOff, '?fairy=on');
assert.equal(urlOn['data-fairy-skin'], 'on', '?fairy=on is a temporary per-tab override');
assert.equal(JSON.parse(await (await call('GET')).payload).settings.enabled, false, 'override did not change the persisted switch');

// Turning it back on restores every head contribution.
res = await call('POST', JSON.stringify({ enabled: true }));
assert.equal(res.status, 200);
table2 = injectTable();
assert.ok(table2.some((i) => i.kind === 'html' && i.html.includes('fairy-early-css')), 'stylesheet restored when re-enabled');
assert.ok(table2.some((i) => i.kind === 'script' && i.text.includes('dsh.workspace.view.v5')), 'view seed restored when re-enabled');
const earlyAgain = table2.filter((i) => i.kind === 'script').map((i) => i.text).find((t) => t.includes('data-fairy-enabled'));
assert.match(earlyAgain, /var seed=\{[^}]*"enabled":true/, 'seed carries the latest persisted setting');

// A disabled boot must not patch host services or schedule list prewarming.
res = await call('POST', JSON.stringify({ enabled: false }));
class DisabledPersistence { async readGenerationHeader() { return {}; } }
class DisabledListState { async list() { return []; } summaryFor() { return {}; } }
const disabledPersistence = new DisabledPersistence();
const disabledController = { listState: new DisabledListState() };
const disabledCtx = createHostCtx({ services: { sessionPersistence: disabledPersistence, sessionController: disabledController } });
skin.apply(disabledCtx);
assert.equal(Object.getPrototypeOf(disabledPersistence)[Symbol.for('fairy-skin.list-accel.header')], undefined);
assert.equal(Object.getPrototypeOf(disabledController.listState)[Symbol.for('fairy-skin.list-accel.v2')], undefined);

console.log(JSON.stringify({ ok: true, settings: true, workspaceView: true, masterSwitch: true }));
});
