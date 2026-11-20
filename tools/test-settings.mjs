// Route-level test for the host half: real handlers, real files, no DSH boot.
// Run: DSH_HOME=/tmp/fairy-settings-test node tools/test-settings.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const home = mkdtempSync(join(tmpdir(), 'fairy-home-'));
process.env.DSH_HOME = home;

const skin = await import('../lib/index.js');

const routes = [];
const listeners = new Map();
const ctx = {
  logger: { warn: (...args) => console.warn('[warn]', ...args) },
  effect: (fn) => fn(),
  webServer: {
    register: (route) => { routes.push(route); return () => {}; },
    getOrigin: () => 'http://127.0.0.1:3080',
  },
  on: (name, fn) => { listeners.set(name, fn); },
};
skin.apply(ctx);
assert.equal(skin.name, 'fairy-skin');

const route = (path, kind) => routes.find((r) => r.path === path && r.kind === kind);
const settingsRoute = route('/fairy-skin/settings', 'exact');
assert.ok(settingsRoute, 'settings route registered');
assert.ok(route('/fairy-skin/early.css', 'prefix'), 'early.css route registered');

function makeReq(method, body, headers = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
  req.method = method;
  req.headers = headers;
  return req;
}
function makeRes() {
  const res = {
    status: 0, headers: {}, payload: '', ended: false,
    writeHead(status, headers = {}) { this.status = status; this.headers = headers; return this; },
    end(chunk) { this.payload = chunk === undefined ? '' : String(chunk); this.ended = true; },
    destroy() {},
  };
  return res;
}
async function call(method, body, headers) {
  const res = makeRes();
  await settingsRoute.handler(makeReq(method, body, headers), res);
  return res;
}

// empty read
let res = await call('GET');
assert.equal(res.status, 200);
assert.deepEqual(JSON.parse(res.payload), { settings: {}, rev: '' });

// write + read back
res = await call('POST', JSON.stringify({ motion: 'low', eye: false, chatWidthPx: 1000, hiddenPlugins: ['插件A'] }));
assert.equal(res.status, 200);
let view = JSON.parse(res.payload);
assert.equal(view.settings.motion, 'low');
assert.equal(view.settings.eye, false);
assert.equal(view.settings.chatWidthPx, 1000);
assert.deepEqual(view.settings.hiddenPlugins, ['插件A']);
const revAfterWrite = view.rev;

const file = join(home, 'storages/fairy-skin/settings.json');
assert.equal(statSync(file).mode & 0o777, 0o600, 'settings file is 0600');
assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).motion, 'low');

// dirty input is dropped, not stored
res = await call('POST', JSON.stringify({
  motion: 'ultra', chatWidth: 'huge', chatWidthPx: 99999, eye: 'yes',
  evil: 'drop table', brandSubText: 'x'.repeat(500), hiddenPlugins: [1, 'ok', 'y'.repeat(500)],
}));
assert.equal(res.status, 200);
view = JSON.parse(res.payload);
assert.equal(view.settings.motion, 'low', 'invalid enum keeps previous value');
assert.equal(view.settings.chatWidth, undefined, 'invalid enum from empty store is not stored');
assert.equal(view.settings.chatWidthPx, 1000, 'out-of-range int not stored');
assert.equal(view.settings.eye, false, 'non-boolean not stored');
assert.equal(view.settings.evil, undefined, 'unknown key not stored');
assert.equal(view.settings.brandSubText, undefined, 'over-long text not stored');
assert.deepEqual(view.settings.hiddenPlugins, ['ok'], 'bad array members filtered');
assert.notEqual(view.rev, revAfterWrite, 'rev changes with content');

// unicode round-trip
res = await call('POST', JSON.stringify({ heroTitleA: '世界全剧终，', footerLabel: '会话与工作区' }));
view = JSON.parse(res.payload);
assert.equal(view.settings.heroTitleA, '世界全剧终，');
assert.equal(view.settings.footerLabel, '会话与工作区');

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

rmSync(home, { recursive: true, force: true });
console.log('settings route: all assertions passed');

// ── workspace view across devices ──────────────────────────────────────────
// The native sidebar store persists only in localStorage; the host mirrors it
// and seeds it from an inline <head> script before the store hydrates.
const viewRoute = route('/fairy-skin/workspace-view', 'exact');
assert.ok(viewRoute, 'workspace-view route registered');
async function callView(method, body, headers) {
  const res = makeRes();
  await viewRoute.handler(makeReq(method, body, headers), res);
  return res;
}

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
assert.deepEqual(storedView.view.sessionOrderByAccount, { ws1: ['s1', 's2'] });
assert.equal(storedView.view.archiveFlag, undefined);

assert.equal(statSync(join(home, 'storages/fairy-skin/workspace-view.json')).mode & 0o777, 0o600);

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
const earlyOn = table2.filter((i) => i.kind === 'script').map((i) => i.text).find((t) => t.includes('data-fairy-enabled'));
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

console.log(JSON.stringify({ ok: true, settings: true, workspaceView: true, masterSwitch: true }));
