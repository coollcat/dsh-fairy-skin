/** Host half: early Fairy presentation plus a lazily mounted session/workspace manager. */
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { installListAccel } from './list-accel.js';

export const name = 'fairy-skin';
// The manager host is imported on the first manager open, but its services
// must be declared at boot so the loader gives us the ctx they need.
export const inject = [
  'webServer',
  'workspaceRegistry',
  'sessions',
  'agents',
  'sessionPersistence',
  'agentPresets',
  'connection',
];

// ── early presentation ───────────────────────────────────────────────────
// The palette ships as its own stylesheet instead of being inlined in the
// client bundle: the kernel boot page then paints in Fairy colours from the
// first frame, so there is no "Fairy splash → stock boot → Fairy again" hand
// off. The client bundle keeps the same sheet for late (re)injection.
// Read on every request, memoized on mtime+size: the host keeps this module
// loaded for days, so a build-time capture would pin the first stylesheet the
// process ever saw and every later build would ship new CSS bytes under an old
// ?v= hash to nobody (immutable cache) while the page kept painting the stale
// sheet. Revalidation costs one stat() per page load.
let earlyCache = { key: '', text: '', rev: '' };
function readEarly() {
  try {
    const file = fileURLToPath(new URL('./early.css', import.meta.url));
    const stats = statSync(file);
    const key = `${stats.mtimeMs}:${stats.size}`;
    if (earlyCache.key !== key) {
      const text = readFileSync(file, 'utf8');
      earlyCache = { key, text, rev: createHash('sha256').update(text).digest('hex').slice(0, 12) };
    }
    return { text: earlyCache.text, rev: earlyCache.rev };
  } catch (error) {
    return { text: '', rev: '' };
  }
}

// Runs in <head> before first paint: decide the skin mode once, publish the
// attributes every Fairy rule is gated on. The master switch is the host-
// persisted `enabled` setting, so turning it off makes EVERY device paint the
// stock DSH on the first frame — not just the browser that flipped it. The
// old per-browser localStorage switch is retired; only the temporary
// `?fairy=off|on` URL override remains, for troubleshooting a single tab.
function earlyScript(enabled) {
  return `(function(){try{
var d=document.documentElement;
var q=new URLSearchParams(location.search),h=new URLSearchParams(location.hash.replace(/^#/,""));
var enabled=${enabled ? 'true' : 'false'};
var override=q.get("fairy")||h.get("fairy");
if(override==="on")enabled=true;else if(override==="off")enabled=false;
d.setAttribute("data-fairy-enabled",enabled?"1":"0");
if(!enabled){d.setAttribute("data-fairy-skin","off");d.setAttribute("data-fairy-disabled","1");var l=document.getElementById("fairy-early-css");if(l&&l.parentNode)l.parentNode.removeChild(l);return}
var light=false;try{light=window.matchMedia("(prefers-color-scheme: light)").matches}catch(e){}
d.setAttribute("data-fairy-skin","on");
d.setAttribute("data-fairy-theme",light?"light":"dark");
d.setAttribute("data-fairy-boot","early");
}catch(e){}})();`;
}

function installEarly(ctx) {
  try {
    ctx.on('webserver/index-inject', (table) => {
      // One master switch (`enabled`, default true) gates every host-side
      // contribution. When it is off: no stylesheet, no view seed — the page
      // paints stock DSH from the first frame on every device. Only the tiny
      // marker script ships, so the client can synchronously see the switch
      // even on a device whose localStorage mirror is stale or empty.
      const enabled = readSettings().settings.enabled !== false;
      if (enabled) {
        const early = readEarly();
        if (early.text) {
          table.push({
            kind: 'html',
            placement: 'head',
            html: `<link id="fairy-early-css" rel="stylesheet" href="/fairy-skin/early.css?v=${early.rev}">`,
          });
        }
      }
      table.push({ kind: 'script', placement: 'head', text: earlyScript(enabled) });
      // Seed the native sidebar view before its store hydrates. Skipped when
      // the skin is off (view sync is part of the skin) or never stored.
      const workspaceView = enabled ? readWorkspaceView().view : null;
      if (workspaceView) {
        table.push({ kind: 'script', placement: 'head', text: workspaceViewScript(workspaceView) });
      }
    });
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] early presentation injection failed', error);
  }
  if (ctx.webServer && typeof ctx.webServer.register === 'function') {
    try {
      ctx.effect(() => ctx.webServer.register({
        kind: 'prefix',
        path: '/fairy-skin/early.css',
        handler: (req, res) => {
          const early = readEarly();
          if (!early.text) {
            res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
            res.end('fairy early stylesheet unavailable');
            return;
          }
          res.writeHead(200, {
            'content-type': 'text/css; charset=utf-8',
            'cache-control': 'public, max-age=31536000, immutable',
            'content-length': String(Buffer.byteLength(early.text)),
          });
          res.end(early.text);
        },
      }));
    } catch (error) {
      ctx.logger?.warn?.('[fairy-skin] early stylesheet route failed', error);
    }
  }
}

// ── persisted settings ────────────────────────────────────────────────────
// Skin settings used to live only in localStorage: every browser, every
// device and every cleared site-data started over from the defaults, and the
// phone never saw what the desktop had chosen. They now persist as one JSON
// object beside the other DSH state. The browser keeps its localStorage copy
// purely as a first-paint cache so the shell never flashes stock colours
// while the fetch is in flight.
const SETTINGS_SPEC = Object.freeze({
  // Master switch, default ON so existing installs are unaffected. When false
  // the host injects no head assets at all and the client mounts only a tiny
  // settings card to flip it back on. Persisted here = every device follows.
  enabled: { kind: 'bool' },
  motion: { kind: 'oneOf', values: ['auto', 'full', 'low'], fallback: 'auto' },
  eye: { kind: 'bool' },
  wave: { kind: 'bool' },
  grain: { kind: 'bool' },
  brandSub: { kind: 'bool' },
  heroCopy: { kind: 'bool' },
  grid: { kind: 'bool' },
  footerEntry: { kind: 'bool' },
  actionBar: { kind: 'bool' },
  hiddenPlugins: { kind: 'strings', item: 120, count: 200 },
  chatWidth: { kind: 'oneOf', values: ['standard', 'wide', 'full', 'custom'], fallback: 'standard' },
  chatWidthPx: { kind: 'int', min: 480, max: 2400 },
  brandSubText: { kind: 'text', max: 200 },
  heroTitleA: { kind: 'text', max: 100 },
  heroTitleB: { kind: 'text', max: 100 },
  heroTitleC: { kind: 'text', max: 100 },
  heroSub: { kind: 'text', max: 200 },
  placeholder: { kind: 'text', max: 200 },
  footerLabel: { kind: 'text', max: 100 },
});

function settingsFile() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(home, 'storages', 'fairy-skin', 'settings.json');
}

/** One accepted value, or `undefined` when the field has no valid shape. */
function coerceSetting(field, value) {
  switch (field.kind) {
    case 'bool':
      return typeof value === 'boolean' ? value : undefined;
    case 'oneOf':
      return typeof value === 'string' && field.values.includes(value) ? value : undefined;
    case 'int':
      return Number.isFinite(value) && value >= field.min && value <= field.max
        ? Math.round(value)
        : undefined;
    case 'text':
      return typeof value === 'string' && value.length <= field.max ? value : undefined;
    case 'strings':
      return Array.isArray(value)
        ? value
          .filter((item) => typeof item === 'string' && item.length > 0 && item.length <= field.item)
          .slice(0, field.count)
        : undefined;
    default:
      return undefined;
  }
}

/** Reject unknown fields and out-of-range values instead of storing them. */
function normalizeSettings(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, field] of Object.entries(SETTINGS_SPEC)) {
    if (!Object.hasOwn(raw, key)) continue;
    const value = coerceSetting(field, raw[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

let settingsCache = { key: '', settings: {}, rev: '' };

/** Read the persisted object, memoized on mtime+size so edits land without a restart. */
function readSettings() {
  const file = settingsFile();
  let key = '';
  try {
    const stats = statSync(file);
    key = `${stats.mtimeMs}:${stats.size}`;
  } catch {
    return { settings: {}, rev: '' };
  }
  if (settingsCache.key !== key) {
    let settings = {};
    try {
      settings = normalizeSettings(JSON.parse(readFileSync(file, 'utf8')));
    } catch {
      // A truncated or hand-edited file must not take the route down.
      settings = {};
    }
    settingsCache = {
      key,
      settings,
      rev: createHash('sha256').update(JSON.stringify(settings)).digest('hex').slice(0, 12),
    };
  }
  return settingsCache;
}

/** Persist a patch atomically; returns the merged object that is now on disk. */
function writeSettings(patch) {
  const current = readSettings().settings;
  const next = { ...current, ...normalizeSettings(patch) };
  const file = settingsFile();
  const text = `${JSON.stringify(next, null, 2)}\n`;
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
  const stats = statSync(file);
  settingsCache = {
    key: `${stats.mtimeMs}:${stats.size}`,
    settings: next,
    rev: createHash('sha256').update(JSON.stringify(next)).digest('hex').slice(0, 12),
  };
  return settingsCache;
}


// ── workspace view across devices ────────────────────────────────────────
// The native workspaces plugin persists its sidebar view (Group by: WorkSpace
// / Workspace Tree / In one list, order, archived filter, folded groups) in a
// localStorage-only client store (`dsh.workspace.view.v5`). Every browser and
// every device therefore started from the defaults: choosing "Workspace Tree"
// on the desktop was gone on the phone.
//
// The host keeps the same object beside the skin settings and seeds
// localStorage from an inline <head> script, so the native store hydrates with
// the stored choice on first paint. The client half posts every later change
// back here. The host copy is authoritative: a page load always mirrors it, so
// a failed background POST can only delay a change until the next interaction.
const WORKSPACE_VIEW_KEY = 'dsh.workspace.view.v5';
const WORKSPACE_VIEW_REL = join('storages', 'fairy-skin', 'workspace-view.json');
const MAX_WORKSPACE_VIEW_BODY = 128 * 1024;

function workspaceViewFile() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(home, WORKSPACE_VIEW_REL);
}

function boundedKeys(value, maxKeys, normalizeValue) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out = {};
  let count = 0;
  for (const [key, item] of Object.entries(value)) {
    if (count >= maxKeys) break;
    if (typeof key !== 'string' || key.length === 0 || key.length > 180) continue;
    const normalized = normalizeValue(item);
    if (normalized !== undefined) { out[key] = normalized; count += 1; }
  }
  return out;
}

/** Keep only the shape the native store can consume, drop anything large. */
function normalizeWorkspaceView(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const view = {};
  if (['workspace', 'workspace-tree', 'flat'].includes(raw.groupBy)) view.groupBy = raw.groupBy;
  if (['manual', 'updated'].includes(raw.orderBy)) view.orderBy = raw.orderBy;
  if (['default', 'show', 'only'].includes(raw.archivedFilter)) view.archivedFilter = raw.archivedFilter;
  const expansion = boundedKeys(raw.groupExpansion, 400, (item) => (typeof item === 'boolean' ? item : undefined));
  if (expansion && Object.keys(expansion).length) view.groupExpansion = expansion;
  const orders = boundedKeys(raw.sessionOrderByAccount, 100, (item) => {
    if (!Array.isArray(item)) return undefined;
    const ids = item.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 180).slice(0, 400);
    return ids.length ? ids : undefined;
  });
  if (orders && Object.keys(orders).length) view.sessionOrderByAccount = orders;
  return Object.keys(view).length ? view : null;
}

// The native store rehydrates by REPLACING its state with the parsed object
// (`setState(JSON.parse(...))`), not by merging its init() defaults. A partial
// object therefore leaves `sessionOrderByAccount` undefined and the sidebar's
// `retainAccountKeys` throws on Object.entries(undefined) — the whole
// `sidebar.workspaces` slot crashed and the workspace tree disappeared.
// Always hand the store a complete shape.
const WORKSPACE_VIEW_DEFAULTS = Object.freeze({
  groupBy: 'workspace',
  orderBy: 'updated',
  groupExpansion: Object.freeze({}),
  sessionOrderByAccount: Object.freeze({}),
  archivedFilter: 'default',
});

function completeWorkspaceView(view) {
  const source = view && typeof view === 'object' ? view : {};
  return {
    groupBy: source.groupBy || WORKSPACE_VIEW_DEFAULTS.groupBy,
    orderBy: source.orderBy || WORKSPACE_VIEW_DEFAULTS.orderBy,
    groupExpansion: { ...(source.groupExpansion || {}) },
    sessionOrderByAccount: { ...(source.sessionOrderByAccount || {}) },
    archivedFilter: source.archivedFilter || WORKSPACE_VIEW_DEFAULTS.archivedFilter,
  };
}

let workspaceViewCache = { key: '', view: null };

function readWorkspaceView() {
  const file = workspaceViewFile();
  let key = '';
  try {
    const stats = statSync(file);
    key = `${stats.mtimeMs}:${stats.size}`;
  } catch {
    return { view: null, rev: '' };
  }
  if (workspaceViewCache.key !== key) {
    let view = null;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      view = normalizeWorkspaceView(parsed && (parsed.view ?? parsed));
      if (view) view = completeWorkspaceView(view);
    } catch {
      view = null; // a torn/hand-edited file must not take the route down
    }
    workspaceViewCache = { key, view };
  }
  const rev = workspaceViewCache.view
    ? createHash('sha256').update(JSON.stringify(workspaceViewCache.view)).digest('hex').slice(0, 12)
    : '';
  return { view: workspaceViewCache.view, rev };
}

function writeWorkspaceView(raw) {
  const view = normalizeWorkspaceView(raw);
  if (!view) return null;
  const complete = completeWorkspaceView(view);
  const file = workspaceViewFile();
  const text = `${JSON.stringify({ view: complete, updatedAt: Date.now() }, null, 2)}\n`;
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
  const stats = statSync(file);
  workspaceViewCache = {
    key: `${stats.mtimeMs}:${stats.size}`,
    view: complete,
  };
  return complete;
}

/**
 * Runs in <head> before the app bundle: the native workspace store hydrates
 * from localStorage at module init, so this is the only moment a server-held
 * view can win without a visible second render.
 */
function workspaceViewScript(view) {
  const complete = completeWorkspaceView(view);
  const keyLiteral = JSON.stringify(WORKSPACE_VIEW_KEY);
  // Double-encoded: the payload is a JSON string literal holding the JSON
  // text. Escape `<` plus the two JS line separators so a key containing
  // "</script>" or U+2028 can never terminate the inline tag early.
  const valueLiteral = JSON.stringify(JSON.stringify(complete))
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `(function(){try{localStorage.setItem(${keyLiteral}, ${valueLiteral});}catch(e){}})();`;
}

function installWorkspaceView(ctx) {
  if (!ctx.webServer || typeof ctx.webServer.register !== 'function') return;
  try {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: '/fairy-skin/workspace-view',
      handler: async (req, res) => {
        if (req.method === 'GET' || req.method === 'HEAD') {
          const view = readWorkspaceView();
          replyJson(res, 200, { view: view.view, rev: view.rev });
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'GET, HEAD, POST', 'cache-control': 'no-store' });
          res.end();
          return;
        }
        if (!sameOrigin(req, ctx)) {
          replyJson(res, 403, { error: 'cross-origin workspace-view write' });
          return;
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_WORKSPACE_VIEW_BODY) {
            replyJson(res, 413, { error: 'workspace-view body too large' });
            req.destroy();
            return;
          }
          chunks.push(chunk);
        }
        let body;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          replyJson(res, 400, { error: 'workspace-view body is not JSON' });
          return;
        }
        const view = writeWorkspaceView(body && (body.view ?? body));
        if (!view) {
          replyJson(res, 400, { error: 'workspace-view shape rejected' });
          return;
        }
        replyJson(res, 200, { view });
      },
    }));
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] workspace-view route failed', error);
  }
}

const MAX_SETTINGS_BODY = 64 * 1024;

function replyJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(text)),
  });
  res.end(text);
}

/**
 * Reject cross-site writes: the route carries no auth of its own.
 *
 * The GUI is reached through many front doors — 127.0.0.1, localhost, phone
 * tunnels, extra ports. Comparing Origin to one published string marked all
 * of those as "cross-origin", so hiddenPlugins never reached the host and
 * every device just kept its own localStorage copy. Browsers attach
 * Sec-Fetch-Site to every fetch: same-origin/same-site for our own UI,
 * cross-site for a foreign page. That follows the page through any front
 * door; the Origin comparison stays only as a legacy fallback.
 */
function sameOrigin(req, ctx) {
  const headers = req.headers || {};
  const site = headers['sec-fetch-site'];
  if (site === 'same-origin' || site === 'same-site') return true;
  if (site === 'cross-site') return false;
  const origin = headers.origin;
  if (!origin) return true;
  try {
    const host = new URL(origin).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    // Loopback in any spelling/port is still the same machine.
    if (host === 'localhost' || host === '::1' || host.startsWith('127.')) return true;
  } catch { /* fall through to the published-origin comparison */ }
  let published = '';
  try { published = ctx.webServer.getOrigin(); } catch { published = ''; }
  return published ? origin === published : true;
}

function installSettings(ctx) {
  if (!ctx.webServer || typeof ctx.webServer.register !== 'function') return;
  try {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: '/fairy-skin/settings',
      handler: async (req, res) => {
        if (req.method === 'GET' || req.method === 'HEAD') {
          const view = readSettings();
          replyJson(res, 200, { settings: view.settings, rev: view.rev });
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'GET, HEAD, POST', 'cache-control': 'no-store' });
          res.end();
          return;
        }
        if (!sameOrigin(req, ctx)) {
          replyJson(res, 403, { error: 'cross-origin settings write' });
          return;
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_SETTINGS_BODY) {
            replyJson(res, 413, { error: 'settings body too large' });
            req.destroy();
            return;
          }
          chunks.push(chunk);
        }
        let patch;
        try {
          patch = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          replyJson(res, 400, { error: 'settings body is not JSON' });
          return;
        }
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          replyJson(res, 400, { error: 'settings patch must be an object' });
          return;
        }
        const view = writeSettings(patch);
        replyJson(res, 200, { settings: view.settings, rev: view.rev });
      },
    }));
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] settings route failed', error);
  }
}

// ── optional session/workspace manager ───────────────────────────────────
// The manager stays lazy: its 430 KB client is fetched only when the manager is
// opened or warmed from an idle callback. The host half is applied before the
// asset is served so the client's first API call has a live host.
export function apply(ctx) {
  installEarly(ctx);
  installSettings(ctx);
  installWorkspaceView(ctx);
  try {
    installListAccel(ctx);
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] list accel install failed', error);
  }

  let hostReady = null;
  const ensureHost = () => {
    if (!hostReady) {
      // HMR replaces this entry module but keeps dynamic imports cached by URL;
      // pin a revision so an updated vendor reader is actually reloaded. Derive
      // it from UPSTREAM.json (the single source of truth shared with the
      // client asset ?v=) instead of a stale hardcoded version string.
      let smVersion = '0.7.5';
      try {
        const up = JSON.parse(readFileSync(fileURLToPath(new URL('../vendor/session-manager/UPSTREAM.json', import.meta.url)), 'utf8'));
        if (up && up.version) smVersion = String(up.version);
      } catch { /* fall back to the known vendored version */ }
      hostReady = import(`../vendor/session-manager/lib/index.js?rev=${smVersion}-zstd-header`)
        .then((manager) => { manager.apply(ctx); })
        .catch((error) => {
          // A rejected promise must not be cached forever: the next open has to
          // be able to retry instead of 503-ing until the host restarts.
          hostReady = null;
          ctx.logger?.warn?.('[fairy-skin] session manager host failed', error);
          throw error;
        });
    }
    return hostReady;
  };

  try {
    const clientFile = fileURLToPath(new URL('./session-manager-client.js', import.meta.url));
    if (ctx.webServer && typeof ctx.webServer.register === 'function') {
      // This asset is ~430 KB and never changes while the process lives, so
      // read it once and keep the buffer: the old handler re-read it
      // synchronously on every request, blocking the event loop for the whole
      // file. mtime+size revalidation keeps a rebuilt asset reachable.
      let clientAsset = { key: '', body: null };
      const readClientAsset = () => {
        try {
          const stats = statSync(clientFile);
          const key = `${stats.mtimeMs}:${stats.size}`;
          if (clientAsset.key !== key) clientAsset = { key, body: readFileSync(clientFile) };
        } catch {
          clientAsset = { key: '', body: null };
        }
        return clientAsset.body;
      };
      ctx.effect(() => ctx.webServer.register({
        kind: 'prefix',
        path: '/fairy-skin/session-manager-client.js',
        handler: (req, res) => {
          // Apply the host half in the background: serving the static asset
          // must not be the trigger that mounts a whole manager. The client
          // waits on /fairy-skin/session-manager/ready before its first call.
          void ensureHost().catch(() => {});
          const body = readClientAsset();
          if (!body) {
            res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
            res.end('fairy session manager unavailable');
            return;
          }
          res.writeHead(200, {
            'content-type': 'application/javascript; charset=utf-8',
            'cache-control': 'public, max-age=31536000, immutable',
            'content-length': String(body.length),
          });
          res.end(body);
        },
      }));
      ctx.effect(() => ctx.webServer.register({
        kind: 'prefix',
        path: '/fairy-skin/session-manager/ready',
        handler: async (req, res) => {
          try {
            await ensureHost();
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
            res.end('{"ready":true}');
          } catch (error) {
            res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
            res.end('{"ready":false}');
          }
        },
      }));
    }
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] session manager client route failed', error);
  }
}
