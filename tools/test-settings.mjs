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
const ctx = {
  logger: { warn: (...args) => console.warn('[warn]', ...args) },
  effect: (fn) => fn(),
  webServer: {
    register: (route) => { routes.push(route); return () => {}; },
    getOrigin: () => 'http://127.0.0.1:3080',
  },
  on: () => {},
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
