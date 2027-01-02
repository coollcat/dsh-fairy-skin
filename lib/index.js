/** Host half: early Fairy presentation plus a lazily mounted session/workspace manager. */
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { installListAccel } from './list-accel.js';
import { installSessionOpenAccel } from './session-open-accel.js';
import { resolveFromDsh } from './install-root.js';
// Host-side performance hooks are isolated from the visual skin bundle.
import { installGenuiHostBridge } from './genui-bridge.js';
import { installMapEngine } from './map-engine/index.js';
import { MAP_DEFAULTS, SETTING_ENUMS } from './shared/settings.js';
import { fairyStorageDir } from './shared/dsh-home.js';
import { createMapClients } from './map-engine/clients/index.js';
import { installHome, installFairyTodoTool } from './home.js';
import { installFeishuSync } from './feishu.js';
import { installFeishuCalendar } from './feishu-calendar.js';

export const name = 'fairy-skin';
// GenUI, map tools and settings must not wait for the optional session manager.
// Only the web server is required by the always-on host routes. The manager's
// own service dependencies are declared on its lazily-created child plugin.
export const inject = ['webServer'];

// ── subscription balance (host-only credential resolution) ────────────────
// The browser never sees an API key. `GET /fairy-skin/balance` with no query
// lists which providers have a credential configured (presence check only, no
// upstream request); `?provider=<id>` resolves the matching credential and
// returns only derived numbers. opencodego exposes a quota-usage endpoint (no
// money balance); DeepSeek official exposes /user/balance. Both need a
// browser-like UA — opencode.ai's edge rejects the default Node fetch
// signature with a Cloudflare 1010.
const BALANCE_PROVIDERS = Object.freeze({
  opencodego: Object.freeze({
    // DSH 与 opencode 官方使用 OPENCODE_GO_API_KEY；兼容旧的无下划线写法。
    ref: ['OPENCODE_GO_API_KEY', 'OPENCODEGO_API_KEY'],
    url: 'https://opencode.ai/zen/go/v1/usage',
    kind: 'quota',
    browserUa: true,
  }),
  deepseek: Object.freeze({
    ref: 'DEEPSEEK_API_KEY',
    url: 'https://api.deepseek.com/user/balance',
    kind: 'money',
    browserUa: false,
  }),
});
const BALANCE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BALANCE_TTL = 30_000;
const balanceCache = new Map();
const balanceInflight = new Map();

function numberOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function parseMoneyBalance(json) {
  const infos = Array.isArray(json && json.balance_infos) ? json.balance_infos : [];
  const balances = [];
  for (const info of infos) {
    if (!info || typeof info !== 'object' || typeof info.currency !== 'string' || !info.currency) continue;
    const granted = numberOrZero(info.granted_balance);
    const toppedUp = numberOrZero(info.topped_up_balance);
    balances.push({ currency: info.currency, total: granted + toppedUp, granted, toppedUp });
  }
  if (!balances.length) return null;
  return { kind: 'money', available: json.is_available === true, balances };
}

function parseQuotaUsage(json) {
  const usage = json && json.usage;
  if (!usage || typeof usage !== 'object') return null;
  const windows = [];
  for (const kind of ['rolling', 'weekly', 'monthly']) {
    const entry = usage[kind];
    if (!entry || typeof entry !== 'object') continue;
    let used = Number(entry.percent);
    if (!Number.isFinite(used)) {
      if (String(entry.status || '') === 'rate-limited') used = 100;
      else continue;
    }
    windows.push({
      kind,
      used: Math.max(0, Math.min(100, used)),
      resetsAt: typeof entry.resetsAt === 'string' ? entry.resetsAt : '',
    });
  }
  // A Go account always has a weekly window; a payload without one is a shape
  // change, not a balance. Report nothing rather than a half-populated card.
  if (!windows.some((window) => window.kind === 'weekly')) return null;
  return { kind: 'quota', windows };
}

async function resolveBalanceKey(ctx, ref) {
  let service = null;
  try { service = typeof ctx.get === 'function' ? ctx.get('credentials') : ctx.credentials; } catch { service = ctx.credentials; }
  if (!service || typeof service.resolve !== 'function') return '';
  const refs = Array.isArray(ref) ? ref : [ref];
  for (const name of refs) {
    try {
      const resolved = await service.resolve(name);
      if (typeof resolved?.value === 'string' && resolved.value) return resolved.value;
    } catch { /* try the next alias */ }
  }
  return '';
}

/**
 * Which providers the browser may offer. This is a credential-presence check:
 * no upstream request, no cache and above all no key material — the reply is
 * only `{id, available}`. A provider listed unavailable would also fail the
 * detail route, because both use the same credential resolution.
 */
async function listBalanceProviders(ctx) {
  const entries = Object.entries(BALANCE_PROVIDERS);
  const keys = await Promise.all(entries.map(([, spec]) => resolveBalanceKey(ctx, spec.ref)));
  return entries.map(([id], index) => ({ id, available: keys[index] !== '' }));
}

async function getBalance(ctx, provider) {
  const spec = BALANCE_PROVIDERS[provider];
  if (!spec) return { ok: false, error: 'unknown-provider' };
  const hit = balanceCache.get(provider);
  if (hit && Date.now() - hit.at < BALANCE_TTL) return { ok: true, value: hit.value };
  if (balanceInflight.has(provider)) {
    const value = await balanceInflight.get(provider);
    return value ? { ok: true, value } : { ok: false, error: 'fetch-failed' };
  }
  const task = (async () => {
    const key = await resolveBalanceKey(ctx, spec.ref);
    if (!key) return null;
    const headers = { accept: 'application/json', authorization: `Bearer ${key}` };
    if (spec.browserUa) headers['user-agent'] = BALANCE_UA;
    const response = await fetch(spec.url, { headers, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const json = await response.json();
    return spec.kind === 'money' ? parseMoneyBalance(json) : parseQuotaUsage(json);
  })()
    .catch(() => null)
    .finally(() => balanceInflight.delete(provider));
  balanceInflight.set(provider, task);
  const value = await task;
  if (value) balanceCache.set(provider, { at: Date.now(), value });
  return value ? { ok: true, value } : { ok: false, error: 'fetch-failed' };
}

function installBalance(ctx) {
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/balance',
    allow: 'GET, HEAD',
    failureLabel: 'balance route',
    handler: async (req, res) => {
      // No `provider` parameter is the client-facing availability list. Any
      // `provider` (including an empty or unknown one) keeps the legacy
      // detail contract so an older cached client keeps working unchanged.
      let provider = null;
      try {
        const params = new URL(req.url || '/', 'http://localhost').searchParams;
        if (params.has('provider')) provider = params.get('provider') || '';
      } catch { /* malformed URL: answer like an empty legacy provider */ provider = ''; }
      if (provider === null) {
        replyJson(res, 200, { ok: true, providers: await listBalanceProviders(ctx) });
        return;
      }
      replyJson(res, 200, await getBalance(ctx, provider));
    },
  });
}

// ── prompt optimization (host-only LLM call) ──────────────────────────────
// The composer button never talks to a model provider. It hands the draft and
// the session's currently selected model to this route; the host resolves the
// model (Fairy setting > live selection > global default) and calls DSH's own
// LLM service, so no key or provider detail reaches the browser.
const OPTIMIZE_MAX_CHARS = 12000;
const OPTIMIZE_BODY_LIMIT = 64 * 1024;
const OPTIMIZE_TIMEOUT_MS = 45_000;
const OPTIMIZE_SYSTEM = [
  'You are a prompt editor, not an answerer. Rewrite the user\'s draft in the SAME language as the draft.',
  'Preserve the original intent, tone, technical terms, code, file paths and explicit constraints.',
  'Organize the result into clear, readable structure (short sections or lists only where they help).',
  'Turn imprecise or hedged descriptions into deterministic ones: replace guessing, approximation and uncertainty ("maybe", "probably", "roughly", "as appropriate", "if needed", "try to") with definite requirements, explicit conditions and concrete acceptance criteria. Never fabricate facts to sound certain; when a claim cannot be verified from the draft, rewrite it as an explicit instruction to check, verify or decide.',
  'Expand vague or underspecified content into detailed, specific descriptions: spell out the exact scope, inputs, outputs, steps, formats, edge cases and success criteria the draft only hints at. Prefer concrete numbers, examples and constraints over generalities. The result may be longer than the draft when detail is missing; do not pad content that is already precise.',
  'Do not answer the prompt, ask questions, or add requirements the draft did not imply.',
  'Output ONLY the rewritten prompt: no commentary about the changes, no wrapping markdown fence, no preamble or title line.',
].join(' ');
let llmHelpersPromise = null;

// The plugin lives outside the DSH install tree, so a bare import of
// @deepseek-ai/dsh-llm cannot resolve from its own directory. Resolve the
// running installation (CLI or Desktop) and dynamically import the entry.
function loadLlmHelpers() {
  if (!llmHelpersPromise) {
    llmHelpersPromise = (async () => {
      const entry = resolveFromDsh('@deepseek-ai/dsh-llm');
      return await import(pathToFileURL(entry).href);
    })().catch((error) => { llmHelpersPromise = null; throw error; });
  }
  return llmHelpersPromise;
}

// Identifiers coming from the browser are only used to pick a model on this
// side; reject whitespace/control characters so a malformed payload can never
// become a provider/model id in an LLM call.
function cleanModelId(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && !/[\s\u0000-\u001f]/.test(value) ? value : '';
}

async function optimizePrompt(ctx, text, sessionId, requested) {
  const llm = typeof ctx.get === 'function' ? ctx.get('llm') : ctx.llm;
  if (!llm || typeof llm.prepareCall !== 'function') throw new Error('llm service unavailable');
  let selection = null;
  // Resolution order: an explicit Fairy setting wins; otherwise use the model
  // the composer currently has selected (sent by the client, never a secret);
  // the global default is only the last resort.
  try {
    const settings = readSettings().settings;
    if (settings.optimizeProvider && settings.optimizeModel) {
      selection = { provider: settings.optimizeProvider, model: settings.optimizeModel };
    }
  } catch { /* unreadable settings: fall through to the live selection */ }
  if (!selection && requested && requested.provider && requested.model) selection = requested;
  if (!selection) {
    try {
      const defaults = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : null;
      if (defaults && typeof defaults.currentSelection === 'function') selection = defaults.currentSelection();
    } catch { /* no default-model service: report below */ }
  }
  if (!selection || !selection.provider || !selection.model) throw new Error('no model configured for optimization');

  const helpers = await loadLlmHelpers();
  const signal = AbortSignal.timeout(OPTIMIZE_TIMEOUT_MS);
  const message = helpers.createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'dsh-fairy-skin' },
  });
  const call = await llm.prepareCall(
    { provider: selection.provider, model: selection.model, maxTokens: 2048 },
    signal,
  );
  const options = { ...call.config, messages: [message], system: OPTIMIZE_SYSTEM, signal };
  // opencodego routes auxiliary calls by session id (x-opencode-session);
  // piggyback the visible conversation so the rewrite uses the same route.
  if (sessionId) options.sessionId = sessionId;
  const assembler = new helpers.BlockAssembler();
  for await (const chunk of call.stream(options)) {
    assembler.push(chunk);
  }
  const result = assembler.blocks()
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
  if (!result) throw new Error('empty optimization result: ' + JSON.stringify(assembler.finish));
  return result.length > OPTIMIZE_MAX_CHARS ? result.slice(0, OPTIMIZE_MAX_CHARS) : result;
}

function installPromptOptimize(ctx) {
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/optimize-prompt',
    allow: 'POST',
    bodyLimit: OPTIMIZE_BODY_LIMIT,
    envelope: true,
    failureLabel: 'optimize-prompt route',
    handler: async (req, res, body) => {
        const text = body && typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) {
          replyJson(res, 400, { ok: false, error: 'empty text' });
          return;
        }
        if (text.length > OPTIMIZE_MAX_CHARS) {
          replyJson(res, 413, { ok: false, error: 'text too long' });
          return;
        }
        const sessionId = body && typeof body.sessionId === 'string'
          && /^[A-Za-z0-9_-]{1,128}$/.test(body.sessionId) ? body.sessionId : '';
        // The browser tells us which model it has selected for this session;
        // it never supplies a key or a connection detail. A Fairy setting can
        // override this on the host side.
        const model = body && body.model && typeof body.model === 'object' ? body.model : body;
        const requested = model ? {
          provider: cleanModelId(model.provider, 120),
          model: cleanModelId(model.model, 200),
        } : null;
        try {
          const optimized = await optimizePrompt(ctx, text, sessionId, requested);
          replyJson(res, 200, { ok: true, text: optimized });
        } catch (error) {
          ctx.logger?.warn?.('[fairy-skin] prompt optimization failed', error);
          replyJson(res, 502, { ok: false, error: (error && error.message) || 'optimization failed' });
        }
    },
  });
}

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
const earlyCaches = new Map();
function readCssAsset(name) {
  try {
    const file = fileURLToPath(new URL('./' + name, import.meta.url));
    const stats = statSync(file);
    const key = `${stats.mtimeMs}:${stats.size}`;
    const cached = earlyCaches.get(name);
    if (!cached || cached.key !== key) {
      const text = readFileSync(file, 'utf8');
      earlyCaches.set(name, { key, text, rev: createHash('sha256').update(text).digest('hex').slice(0, 12) });
    }
    return earlyCaches.get(name);
  } catch (error) {
    return { text: '', rev: '' };
  }
}
const readEarly = () => readCssAsset('early.css');
// Effect rules ride a second sheet that only the full-effects tier fetches.
const readEarlyFx = () => readCssAsset('early-fx.css');
// Interactive high-effects runtime; fetched only after the full tier has the
// effect sheet, never by low power.
const readFxScript = () => readCssAsset('fx.js');

// Runs in <head> before first paint: decide the skin mode once, publish the
// attributes every Fairy rule is gated on. The master switch is the host-
// persisted `enabled` setting, so turning it off makes EVERY device paint the
// stock DSH on the first frame — not just the browser that flipped it. The
// old per-browser localStorage switch is retired; only the temporary
// `?fairy=off|on` URL override remains, for troubleshooting a single tab.
function earlyScript(enabled, settingsSeed) {
  const seedJson = settingsSeed && typeof settingsSeed === 'object'
    ? JSON.stringify(settingsSeed).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
    : 'null';
  return `(function(){try{
var d=document.documentElement;
var seed=${seedJson};
if(seed){try{window.__fairySettingsSeed=seed}catch(e){}}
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
// Effects tier, decided before the first paint from the same inputs the
// client re-derives later. Low power never requests the effect sheet.
var low=false;try{
var ls={};try{ls=JSON.parse(localStorage.getItem("dsh-fairy-settings")||"{}")}catch(e){}
var motion=(seed&&seed.motion)||ls.motion||"auto",reduce=false,save=false,weak=false;
try{reduce=window.matchMedia("(prefers-reduced-motion: reduce)").matches}catch(e){}
try{save=!!(navigator.connection&&navigator.connection.saveData)}catch(e){}
try{weak=(navigator.hardwareConcurrency||8)<=4||(navigator.deviceMemory||8)<=4}catch(e){}
low=motion==="low"?true:motion==="full"?false:!!(reduce||save||weak||navigator.webdriver===true);
}catch(e){}
d.setAttribute("data-fairy-fx",low?"low":"full");
// The effect sheet is fetched by the client only after the boot mark is
// released; keeping it out of <head> removes its rules from first-paint
// style recalculation. Older clients still load it themselves.
// Phone composition is keyed on this attribute alone, so it must exist before
// the first paint. The client later re-derives it from the *column* width.
var compact=false;try{compact=window.matchMedia("(max-width: 600px)").matches}catch(e){}
if(compact)d.setAttribute("data-fairy-compact","");
}catch(e){}})();`;
}

function installEarly(ctx) {
  try {
    ctx.on('webserver/index-inject', (table) => {
      // The skin switch gates presentation and list acceleration only. GenUI,
      // Fairy map tools and their context remain available when skin decoration
      // is off. Only the tiny marker script tells the client to skip the skin.
      const current = readSettings().settings;
      const enabled = current.enabled !== false;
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
      table.push({ kind: 'script', placement: 'head', text: earlyScript(enabled, enabled ? current : null) });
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
      const registerCssRoute = ({ path, unavailable, read, contentType = 'text/css; charset=utf-8' }) => ctx.effect(() => ctx.webServer.register({
        kind: 'prefix',
        path,
        handler: (req, res) => {
          const asset = read();
          if (!asset.text) {
            res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
            res.end(unavailable);
            return;
          }
          res.writeHead(200, {
            'content-type': contentType,
            'cache-control': 'public, max-age=31536000, immutable',
            'content-length': String(Buffer.byteLength(asset.text)),
          });
          res.end(asset.text);
        },
      }));
      registerCssRoute({ path: '/fairy-skin/early.css', unavailable: 'fairy early stylesheet unavailable', read: readEarly });
      registerCssRoute({ path: '/fairy-skin/early-fx.css', unavailable: 'fairy effect stylesheet unavailable', read: readEarlyFx });
      registerCssRoute({
        path: '/fairy-skin/fx.js',
        unavailable: 'fairy high-effects runtime unavailable',
        read: readFxScript,
        contentType: 'application/javascript; charset=utf-8',
      });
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
  // Reload restores the remembered Conversation while more than one exists;
  // false keeps the home board instead, true restores the stock behaviour.
  restoreManySessions: { kind: 'bool' },
  // Opening a Conversation reads history without activating a durable Host
  // Agent. Commands still activate on demand. Set false to restore stock
  // auto-activation for every follow (useful for pending-inbox auto-resume).
  passiveSessionOpen: { kind: 'bool' },
  motion: { kind: 'oneOf', values: SETTING_ENUMS.motion, fallback: SETTING_ENUMS.motion[0] },
  eye: { kind: 'bool' },
  wave: { kind: 'bool' },
  grain: { kind: 'bool' },
  // Legacy copy / action-bar switches are gone: copy is a code constant now
  // and the composer action bar follows the installed plugins. Their old keys
  // (brandSub, heroCopy, footerEntry, actionBar) are unknown to this spec and
  // are dropped silently by normalizeSettings on read and write.
  grid: { kind: 'bool' },
  // Optional fixed model for the composer prompt optimizer. Both fields must
  // be set; empty means "follow the model currently selected in the composer".
  optimizeProvider: { kind: 'text', max: 120 },
  optimizeModel: { kind: 'text', max: 200 },
  // Fairy-owned map engine. The Amap key never enters this JSON; it lives in
  // the DSH credentials service under AMAP_API_KEY.
  mapProvider: { kind: 'oneOf', values: SETTING_ENUMS.mapProvider, fallback: MAP_DEFAULTS.provider },
  mapTimeoutMs: { kind: 'int', min: 1000, max: 60000 },
  mapMaxQps: { kind: 'int', min: 1, max: 20 },
  hiddenPlugins: { kind: 'strings', item: 120, count: 200 },
  chatWidth: { kind: 'oneOf', values: SETTING_ENUMS.chatWidth, fallback: SETTING_ENUMS.chatWidth[0] },
  chatWidthPx: { kind: 'int', min: 320, max: 2400 },
  composerWidth: { kind: 'oneOf', values: SETTING_ENUMS.composerWidth, fallback: SETTING_ENUMS.composerWidth[0] },
  // R3: brand subtitle, hero A/B/C, hero subtitle, composer placeholder and
  // footer entry label are code constants now, not settings. The old keys are
  // absent from this spec, so they are ignored on read and dropped on the next
  // write while every supported key is preserved.
  // There is deliberately no `balanceProvider`: the host reports which
  // providers have a credential and the client cycles between those.
});

function settingsFile() {
  return join(fairyStorageDir(), 'settings.json');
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

function jsonRevision(value) {
  return value == null ? '' : createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);
}

function writeAtomicJson(file, value) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

/** One mtime+size cache and one atomic writer for both persisted JSON stores. */
function createJsonStore(getFile, options) {
  const empty = options.empty;
  let cache = { file: '', key: '', value: empty, rev: '' };
  const read = () => {
    const file = getFile();
    let key = '';
    try {
      const stats = statSync(file);
      key = `${stats.mtimeMs}:${stats.size}`;
    } catch {
      cache = { file, key: '', value: empty, rev: '' };
      return { value: empty, rev: '' };
    }
    if (cache.file !== file || cache.key !== key) {
      let value = empty;
      try {
        value = options.normalizeRead(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        value = empty; // torn or hand-edited JSON must not take the route down
      }
      cache = { file, key, value, rev: jsonRevision(value) };
    }
    return { value: cache.value, rev: cache.rev };
  };
  const write = (raw) => {
    const value = options.normalizeWrite(raw);
    if (!options.accept(value)) return null;
    const file = getFile();
    writeAtomicJson(file, options.serialize(value));
    const stats = statSync(file);
    const rev = jsonRevision(value);
    cache = {
      file,
      key: `${stats.mtimeMs}:${stats.size}`,
      value,
      rev,
    };
    return { value, rev };
  };
  return { read, write };
}

const settingsStore = createJsonStore(settingsFile, {
  empty: {},
  normalizeRead: normalizeSettings,
  normalizeWrite: normalizeSettings,
  accept: () => true,
  serialize: (value) => value,
});

/** Read the persisted object, memoized on mtime+size so edits land without a restart. */
function readSettings() {
  const { value, rev } = settingsStore.read();
  return { settings: value, rev };
}

/** Persist a patch atomically; returns the merged object that is now on disk. */
function writeSettings(patch) {
  const current = readSettings().settings;
  const written = settingsStore.write({ ...current, ...normalizeSettings(patch) });
  return { settings: written.value, rev: written.rev };
}

// ── Fairy-owned map engine ────────────────────────────────────────────────
// The engine is independent of the visual skin switch, just like GenUI. Its
// non-secret tuning lives in settings.json; the Amap key lives only in DSH's
// credential service and is never returned to the browser.
const MAP_KEY_REF = 'AMAP_API_KEY';
const TENCENT_KEY_REF = 'TENCENT_MAP_KEY';
const MAP_SETTING_KEYS = Object.freeze(['mapProvider', 'mapTimeoutMs', 'mapMaxQps']);
let reloadFairyMapEngine = () => {};

function credentialsOf(ctx) {
  try { return typeof ctx.get === 'function' ? ctx.get('credentials') : ctx.credentials; }
  catch { return ctx.credentials; }
}

async function readMapConfig(ctx) {
  const settings = readSettings().settings;
  let amapKey = '';
  let tencentKey = '';
  const credentials = credentialsOf(ctx);
  if (credentials && typeof credentials.resolve === 'function') {
    try {
      const resolved = await credentials.resolve(MAP_KEY_REF);
      amapKey = typeof resolved?.value === 'string' ? resolved.value : '';
    } catch { /* unconfigured or unavailable: OSM fallback stays usable */ }
    try {
      const resolved = await credentials.resolve(TENCENT_KEY_REF);
      tencentKey = typeof resolved?.value === 'string' ? resolved.value : '';
    } catch { /* unconfigured */ }
  }
  return {
    provider: settings.mapProvider || MAP_DEFAULTS.provider,
    amapKey,
    tencentKey,
    timeoutMs: settings.mapTimeoutMs || MAP_DEFAULTS.timeoutMs,
    maxQps: settings.mapMaxQps || MAP_DEFAULTS.maxQps,
  };
}

async function describeMapKey(ctx, ref = MAP_KEY_REF) {
  const credentials = credentialsOf(ctx);
  if (!credentials || typeof credentials.describe !== 'function') {
    return { credentials: false, configured: false, writable: false };
  }
  try {
    const info = await credentials.describe(ref);
    return {
      credentials: true,
      configured: info?.configured === true,
      writable: info?.writable === true,
      ...(typeof info?.source === 'string' ? { source: info.source } : {}),
    };
  } catch {
    return { credentials: true, configured: false, writable: false };
  }
}

function mapConfigView(key, tencentKey) {
  const settings = readSettings().settings;
  return {
    provider: settings.mapProvider || MAP_DEFAULTS.provider,
    timeoutMs: settings.mapTimeoutMs || MAP_DEFAULTS.timeoutMs,
    maxQps: settings.mapMaxQps || MAP_DEFAULTS.maxQps,
    key,
    tencent: tencentKey,
  };
}

function installMapConfig(ctx) {
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/map-config',
    bodyLimit: MAX_SETTINGS_BODY,
    bodyLabel: 'map-config',
    crossOriginError: 'cross-origin map-config write',
    failureLabel: 'map-config route',
    handler: async (req, res, body) => {
      const key = await describeMapKey(ctx);
      const tencentKey = await describeMapKey(ctx, TENCENT_KEY_REF);
      if (req.method === 'GET' || req.method === 'HEAD') {
        replyJson(res, 200, mapConfigView(key, tencentKey));
        return;
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        replyJson(res, 400, { error: 'map-config patch must be an object' });
        return;
      }
      const patch = {};
      for (const [input, setting] of [['provider', 'mapProvider'], ['timeoutMs', 'mapTimeoutMs'], ['maxQps', 'mapMaxQps']]) {
        if (body[input] === undefined) continue;
        const value = coerceSetting(SETTINGS_SPEC[setting], body[input]);
        if (value === undefined) {
          replyJson(res, 400, { error: `invalid ${input}` });
          return;
        }
        patch[setting] = value;
      }
      const writes = [
        { value: body.amapKey, clear: body.clearAmapKey === true, ref: MAP_KEY_REF, field: 'amapKey' },
        { value: body.tencentKey, clear: body.clearTencentKey === true, ref: TENCENT_KEY_REF, field: 'tencentKey' },
      ];
      for (const write of writes) {
        const setKey = write.value !== undefined;
        if (setKey && (typeof write.value !== 'string' || write.value.length < 8 || write.value.length > 200)) {
          replyJson(res, 400, { error: `${write.field} must be 8–200 characters` });
          return;
        }
        if (setKey && write.clear) {
          replyJson(res, 400, { error: `${write.field} and clear${write.field[0].toUpperCase()}${write.field.slice(1)} are mutually exclusive` });
          return;
        }
        if (setKey || write.clear) {
          const credentials = credentialsOf(ctx);
          if (!credentials || typeof credentials.set !== 'function' || typeof credentials.unset !== 'function') {
            replyJson(res, 503, { error: 'credential service unavailable' });
            return;
          }
          try {
            if (setKey) await credentials.set(write.ref, write.value);
            else await credentials.unset(write.ref);
          } catch (error) {
            ctx.logger?.warn?.('[fairy-skin] map credential write failed', error);
            replyJson(res, 502, { error: 'credential write failed' });
            return;
          }
        }
      }
      if (Object.keys(patch).length) writeSettings(patch);
      closeMapLookupClients();
      await reloadFairyMapEngine();
      const nextKey = await describeMapKey(ctx);
      const nextTencent = await describeMapKey(ctx, TENCENT_KEY_REF);
      replyJson(res, 200, mapConfigView(nextKey, nextTencent));
    },
  });
}

// Export link builder: the browser never holds a key, so Tencent route links
// (which need the key as `referer`) are minted here and handed back as a URL.
function installMapExport(ctx) {
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/map-export',
    allow: 'GET, HEAD',
    failureLabel: 'map-export route',
    handler: async (req, res) => {
      const params = new URL(req.url || '/', 'http://localhost').searchParams;
      const num = (value) => {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
      };
      const from = { lng: num(params.get('flng')), lat: num(params.get('flat')), name: params.get('fname') || '' };
      const to = { lng: num(params.get('tlng')), lat: num(params.get('tlat')), name: params.get('tname') || '' };
      if ([from.lng, from.lat, to.lng, to.lat].some((value) => value === undefined)) {
        replyJson(res, 400, { error: 'from/to coordinates are required' });
        return;
      }
      const mode = ['car', 'walk', 'bus', 'ride'].includes(params.get('mode')) ? params.get('mode') : 'car';
      const provider = params.get('provider') === 'tencent' ? 'tencent' : 'amap';
      const enc = encodeURIComponent;
      if (provider === 'amap') {
        replyJson(res, 200, {
          provider,
          url: `https://uri.amap.com/navigation?from=${from.lng},${from.lat},${enc(from.name)}`
            + `&to=${to.lng},${to.lat},${enc(to.name)}&mode=${mode}&policy=1&src=fairy-skin&coordinate=gaode&callnative=1`,
        });
        return;
      }
      const credentials = credentialsOf(ctx);
      let key = '';
      try {
        const resolved = await credentials?.resolve?.(TENCENT_KEY_REF);
        key = typeof resolved?.value === 'string' ? resolved.value : '';
      } catch { /* unconfigured */ }
      if (!key) {
        replyJson(res, 503, { error: '未配置腾讯位置服务 Key，无法生成腾讯路线链接' });
        return;
      }
      const type = mode === 'walk' ? 'walk' : mode === 'bus' ? 'bus' : mode === 'ride' ? 'bike' : 'drive';
      replyJson(res, 200, {
        provider,
        url: `https://apis.map.qq.com/uri/v1/routeplan?type=${type}&from=${enc(from.name)}`
          + `&fromcoord=${from.lat},${from.lng}&to=${enc(to.name)}&tocoord=${to.lat},${to.lng}`
          + `&referer=${enc(key)}&policy=0`,
      });
    },
  });
}

// 静态图代理：高德 staticmap 的 URL 必须带 key，直接把 URL 交给浏览器等于泄露 key。
// 这里在服务端取图并转成二进制，前端只拿得到一个同源相对路径。
function installMapStatic(ctx) {
  if (!ctx.webServer || typeof ctx.webServer.register !== 'function') return;
  try {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: '/fairy-skin/map-static',
      handler: async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { allow: 'GET, HEAD' });
          res.end();
          return;
        }
        const params = new URL(req.url || '/', 'http://localhost').searchParams;
        const [lng, lat] = String(params.get('center') || '').split(',').map(Number);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          res.writeHead(400, { 'cache-control': 'no-store' });
          res.end('center=lng,lat required');
          return;
        }
        const zoom = Math.min(17, Math.max(3, Number(params.get('zoom')) || 15));
        const provider = params.get('provider') === 'tencent' ? 'tencent' : 'amap';
        const credentials = credentialsOf(ctx);
        const keyRef = provider === 'tencent' ? TENCENT_KEY_REF : MAP_KEY_REF;
        let key = '';
        try {
          const resolved = await credentials?.resolve?.(keyRef);
          key = typeof resolved?.value === 'string' ? resolved.value : '';
        } catch { /* fall through to 503 */ }
        if (!key) {
          res.writeHead(503, { 'cache-control': 'no-store' });
          res.end(`${keyRef} not configured`);
          return;
        }
        // 腾讯静态图的 center 是 lat,lng（和高德相反），尺寸写法 750*400 两家一致。
        const upstream = provider === 'tencent'
          ? `https://apis.map.qq.com/ws/staticmap/v2/?center=${lat},${lng}&zoom=${zoom}&size=750*400&scale=2&key=${encodeURIComponent(key)}`
          : `https://restapi.amap.com/v3/staticmap?location=${lng},${lat}&zoom=${zoom}`
            + `&size=750*400&scale=2&markers=mid,,A:${lng},${lat}&key=${encodeURIComponent(key)}`;
        try {
          const response = await fetch(upstream);
          if (!response.ok) {
            res.writeHead(502, { 'cache-control': 'no-store' });
            res.end(`static map upstream ${response.status}`);
            return;
          }
          const body = Buffer.from(await response.arrayBuffer());
          res.writeHead(200, {
            'content-type': response.headers.get('content-type') || 'image/png',
            'cache-control': 'private, max-age=300',
          });
          res.end(body);
        } catch (error) {
          ctx.logger?.warn?.('[fairy-skin] static map fetch failed', error);
          res.writeHead(502, { 'cache-control': 'no-store' });
          res.end('static map fetch failed');
        }
      },
    }));
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] map-static route failed', error);
  }
}

// ── browser map lookups for the sidebar map page ─────────────────────────
// The page can search and plan routes, but the map keys live only in DSH
// credentials. These read-only routes run the same engine the fairy_map_*
// tools use and return derived results; a key never reaches the browser.
const MAP_LOOKUP_LIMIT = 10;
const MAP_MODES = Object.freeze(['driving', 'transit', 'walking', 'bicycling', 'ebicycling']);
const MAP_OSRM_PROFILES = Object.freeze({ driving: 'driving', walking: 'walking', bicycling: 'bicycling', ebicycling: 'driving' });

const mapErrorMessage = (error) => (error instanceof Error ? error.message : String(error));

function mapQueryText(params, name, limit = 120) {
  const value = params.get(name);
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function replyMapFailure(ctx, res, error, label) {
  ctx.logger?.warn?.(`[fairy-skin] ${label} failed`, error);
  replyJson(res, 502, { error: mapErrorMessage(error) });
}

// One leg of a route, shared by the legacy from/to call and the stop list.
// Transit needs the two cities, which are resolved from names when the caller
// has them and from the coordinates otherwise.
async function planMapLeg(clients, origin, destination, mode, hints = {}) {
  if (mode === 'ebicycling') {
    if (!clients.tencent) throw new Error('电动车路线只有腾讯位置服务支持');
    return clients.tencent.route(origin, destination, 'ebicycling', {});
  }
  if (mode === 'transit') {
    if (!clients.routing) throw new Error('公交路线需要高德或腾讯 Key');
    const [city1, city2] = await Promise.all([
      clients.resolveCity(hints.from || origin.join(',')),
      clients.resolveCity(hints.to || destination.join(',')),
    ]);
    return clients.routing.route(origin, destination, mode, { city1, city2 });
  }
  if (!clients.routing) {
    return clients.osrm.route(origin, destination, MAP_OSRM_PROFILES[mode] || 'driving', {});
  }
  try {
    return await clients.routing.route(origin, destination, mode, {});
  } catch (error) {
    try {
      return await clients.osrm.route(origin, destination, MAP_OSRM_PROFILES[mode] || 'driving', {});
    } catch {
      throw error;
    }
  }
}

function mapLegGeometry(value) {
  return Array.isArray(value.geometry)
    ? value.geometry
      .filter((point) => Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]))
      .slice(0, 600)
    : [];
}

function mapLegSteps(value) {
  return Array.isArray(value.steps) ? value.steps.slice(0, 40).map((step) => ({
    instruction: typeof step?.instruction === 'string' ? step.instruction : '',
    distanceM: Number(step?.distanceM) || 0,
    durationS: Number(step?.durationS) || 0,
  })) : [];
}

function mapLegView(value) {
  return {
    provider: typeof value.provider === 'string' ? value.provider : '',
    distanceM: Number(value.distanceM) || 0,
    durationS: Number(value.durationS) || 0,
    geometry: mapLegGeometry(value),
    steps: mapLegSteps(value),
  };
}

// Sidebar lookups share one client set so the providers' TTL caches and QPS
// limiters survive across requests. The config snapshot (settings plus the
// presence/value of credentials) is the cache identity; changing it rebuilds.
let mapLookupClients = null;
let mapLookupClientsKey = '';
function closeMapLookupClients() {
  const clients = mapLookupClients;
  mapLookupClients = null;
  mapLookupClientsKey = '';
  try { clients?.dispose(); } catch { /* best effort */ }
}
async function mapLookupClientsFor(ctx) {
  const config = await readMapConfig(ctx);
  const key = JSON.stringify([config.provider, config.timeoutMs, config.maxQps, config.amapKey, config.tencentKey]);
  if (mapLookupClients && mapLookupClientsKey === key) return mapLookupClients;
  closeMapLookupClients();
  mapLookupClients = createMapClients(config);
  mapLookupClientsKey = key;
  return mapLookupClients;
}

function installMapLookup(ctx) {
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/map-search',
    allow: 'GET, HEAD',
    failureLabel: 'map-search route',
    handler: async (req, res) => {
      const params = new URL(req.url || '/', 'http://localhost').searchParams;
      const query = mapQueryText(params, 'q');
      if (!query) {
        replyJson(res, 400, { error: 'q is required' });
        return;
      }
      const around = String(params.get('around') || '').split(',').map(Number);
      const limit = Math.min(MAP_LOOKUP_LIMIT, Math.max(1, Number(params.get('limit')) || 8));
      try {
        const clients = await mapLookupClientsFor(ctx);
        const found = [];
        if (clients.amap) {
          const pois = Number.isFinite(around[0]) && Number.isFinite(around[1])
            ? await clients.amap.poiAround(around, query, { radiusM: 5000 })
            : await clients.amap.poiSearch(query, {});
          for (const poi of pois) {
            if (!poi || !Array.isArray(poi.location)) continue;
            found.push({
              label: poi.name || query,
              address: poi.address || '',
              type: poi.type || '',
              location: poi.location,
              ...(typeof poi.distanceM === 'number' ? { distanceM: poi.distanceM } : {}),
            });
          }
        }
        if (!found.length) {
          const location = await clients.resolve(query);
          found.push({ label: query, address: '', type: '', location });
        }
        replyJson(res, 200, {
          ok: true,
          provider: clients.amap ? 'amap' : 'osm',
          results: found.slice(0, limit).map((item, index) => ({ id: `place-${index}`, ...item })),
        });
      } catch (error) {
        replyMapFailure(ctx, res, error, 'map search');
      }
    },
  });

  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/map-route',
    allow: 'GET, HEAD',
    failureLabel: 'map-route route',
    handler: async (req, res) => {
      const params = new URL(req.url || '/', 'http://localhost').searchParams;
      const stopsParam = mapQueryText(params, 'stops', 600);
      const requested = mapQueryText(params, 'mode', 20);
      try {
        const clients = await mapLookupClientsFor(ctx);
        // Multi-stop plan: one ordered stop list, one mode per gap. The
        // browser sends coordinates it already has from search results.
        if (stopsParam) {
          const stops = stopsParam.split(';')
            .map((part) => part.split(',').map(Number))
            .filter((point) => point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]));
          if (stops.length < 2 || stops.length > 9) {
            replyJson(res, 400, { error: 'stops must contain 2–9 "lng,lat" points' });
            return;
          }
          const modes = String(params.get('modes') || '').split(',')
            .map((mode) => (MAP_MODES.includes(mode) ? mode : 'driving'));
          const legs = [];
          for (let index = 0; index < stops.length - 1; index += 1) {
            const mode = modes[index] || 'driving';
            const value = await planMapLeg(clients, stops[index], stops[index + 1], mode);
            legs.push({
              mode,
              from: stops[index],
              to: stops[index + 1],
              ...mapLegView(value),
            });
          }
          replyJson(res, 200, {
            ok: true,
            stops,
            legs,
            distanceM: legs.reduce((sum, leg) => sum + leg.distanceM, 0),
            durationS: legs.reduce((sum, leg) => sum + leg.durationS, 0),
          });
          return;
        }
        const from = mapQueryText(params, 'from');
        const to = mapQueryText(params, 'to');
        if (!from || !to) {
          replyJson(res, 400, { error: 'from and to are required' });
          return;
        }
        const mode = MAP_MODES.includes(requested) ? requested : 'driving';
        const origin = await clients.resolve(from);
        const destination = await clients.resolve(to);
        const value = await planMapLeg(clients, origin, destination, mode, { from, to });
        replyJson(res, 200, {
          ok: true,
          mode,
          from: { name: from, location: origin },
          to: { name: to, location: destination },
          ...mapLegView(value),
        });
      } catch (error) {
        replyMapFailure(ctx, res, error, 'map route');
      }
    },
  });
  if (typeof ctx.effect === 'function') ctx.effect(() => () => closeMapLookupClients());
}

// PC 地图交互资产：构建产物 lib/maplibre.js 是打过补丁的 MapLibre（滚轮缩放 +
// 比例尺）。浏览器只从同源读取；ETag 让整页重载后仍可命中 304。
let mapAssetCache = { key: '', etag: '', body: null };
function readMapAsset() {
  const file = fileURLToPath(new URL('./maplibre.js', import.meta.url));
  const stat = statSync(file);
  const key = `${stat.mtimeMs}:${stat.size}`;
  if (mapAssetCache.key !== key) {
    const body = readFileSync(file);
    mapAssetCache = { key, body, etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"` };
  }
  return mapAssetCache;
}

function installMapAsset(ctx) {
  if (!ctx.webServer || typeof ctx.webServer.register !== 'function') return;
  try {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: '/fairy-skin/maplibre.js',
      handler: async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { allow: 'GET, HEAD' });
          res.end();
          return;
        }
        try {
          const asset = readMapAsset();
          if (req.headers?.['if-none-match'] === asset.etag) {
            res.writeHead(304, { etag: asset.etag, 'cache-control': 'no-cache' });
            res.end();
            return;
          }
          res.writeHead(200, {
            'content-type': 'text/javascript; charset=utf-8',
            'cache-control': 'no-cache',
            etag: asset.etag,
            'content-length': asset.body.length,
          });
          res.end(req.method === 'HEAD' ? undefined : asset.body);
        } catch (error) {
          ctx.logger?.warn?.('[fairy-skin] map asset read failed', error);
          res.writeHead(404, { 'cache-control': 'no-store' });
          res.end('map asset unavailable');
        }
      },
    }));
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] map asset route failed', error);
  }
}

function installFairyMapEngine(ctx) {
  try {
    const installed = installMapEngine(ctx, { getConfig: () => readMapConfig(ctx) });
    Promise.resolve(installed).then((controller) => {
      if (controller && typeof controller.reload === 'function') {
        reloadFairyMapEngine = () => Promise.resolve().then(() => controller.reload()).catch((error) => ctx.logger?.warn?.('[fairy-skin] map engine reload failed', error));
      }
    }).catch((error) => ctx.logger?.warn?.('[fairy-skin] map engine install failed', error));
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] map engine install failed', error);
  }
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
const MAX_WORKSPACE_VIEW_BODY = 128 * 1024;

function workspaceViewFile() {
  return join(fairyStorageDir(), 'workspace-view.json');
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

const workspaceViewStore = createJsonStore(workspaceViewFile, {
  empty: null,
  normalizeRead: (raw) => {
    const view = normalizeWorkspaceView(raw && (raw.view ?? raw));
    return view ? completeWorkspaceView(view) : null;
  },
  normalizeWrite: (raw) => {
    const view = normalizeWorkspaceView(raw);
    return view ? completeWorkspaceView(view) : null;
  },
  accept: (value) => value !== null,
  serialize: (view) => ({ view, updatedAt: Date.now() }),
});

function readWorkspaceView() {
  const { value, rev } = workspaceViewStore.read();
  return { view: value, rev };
}

function writeWorkspaceView(raw) {
  const written = workspaceViewStore.write(raw);
  return written ? written.value : null;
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
  return `(function(){try{var v=${valueLiteral};localStorage.setItem(${keyLiteral}, v);if(typeof window!=="undefined")window.__fairyWorkspaceViewSeed=v;}catch(e){}})();`;
}

function sameWorkspaceView(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => Object.hasOwn(right, key) && sameWorkspaceView(left[key], right[key]));
}

function installWorkspaceView(ctx) {
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/workspace-view',
    bodyLimit: MAX_WORKSPACE_VIEW_BODY,
    bodyLabel: 'workspace-view',
    crossOriginError: 'cross-origin workspace-view write',
    failureLabel: 'workspace-view route',
    handler: async (req, res, body) => {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const view = readWorkspaceView();
        replyJson(res, 200, { view: view.view, rev: view.rev });
        return;
      }
      const next = normalizeWorkspaceView(body && (body.view ?? body));
      if (!next) {
        replyJson(res, 400, { error: 'workspace-view shape rejected' });
        return;
      }
      const complete = completeWorkspaceView(next);
      const current = readWorkspaceView().view;
      if (current && sameWorkspaceView(current, complete)) {
        // Hydration and repeated native writes often resend the seeded view;
        // acknowledge without rewriting the file.
        replyJson(res, 200, { view: current });
        return;
      }
      const view = writeWorkspaceView(complete);
      replyJson(res, 200, { view });
    },
  });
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
    const parsed = new URL(origin);
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    // Loopback in any spelling/port is still the same machine.
    if (host === 'localhost' || host === '::1' || host.startsWith('127.')) return true;
    // Behind a reverse proxy the Host header is the public authority while
    // getOrigin() reports the internal listener. Older browsers/WebViews that
    // do not send Sec-Fetch-Site still send an Origin matching that Host.
    const requestHost = typeof headers.host === 'string' ? headers.host.trim().toLowerCase() : '';
    if (requestHost && parsed.host.toLowerCase() === requestHost) return true;
  } catch { /* fall through to the published-origin comparison */ }
  let published = '';
  try { published = ctx.webServer.getOrigin(); } catch { published = ''; }
  return published ? origin === published : true;
}

function routeError(res, status, error, envelope = false) {
  replyJson(res, status, envelope ? { ok: false, error } : { error });
}

/** Read one bounded JSON body, or write the route's existing error shape. */
async function readJsonBody(req, res, options = {}) {
  const limit = options.limit || MAX_SETTINGS_BODY;
  const label = options.label || '';
  const envelope = options.envelope === true;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      routeError(res, 413, `${label ? label + ' ' : ''}body too large`, envelope);
      req.destroy();
      return null;
    }
    chunks.push(chunk);
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    routeError(res, 400, `${label ? label + ' ' : ''}body is not JSON`, envelope);
    return null;
  }
}

/**
 * Shared method/CSRF/body scaffold for the small JSON routes. Route-specific
 * validation and response shapes stay in each handler.
 */
function registerJsonRoute(ctx, route) {
  if (!ctx.webServer || typeof ctx.webServer.register !== 'function') return;
  const allow = route.allow || 'GET, HEAD, POST';
  const allowed = new Set(allow.split(',').map((method) => method.trim()).filter(Boolean));
  const writeMethods = route.writeMethods || ['POST', 'PUT', 'PATCH'];
  const bodyMethods = route.bodyMethods || writeMethods;
  const envelope = route.envelope === true;
  try {
    ctx.effect(() => ctx.webServer.register({
      kind: route.kind,
      path: route.path,
      ...(route.auth ? { auth: route.auth } : {}),
      handler: async (req, res) => {
        if (!allowed.has(req.method)) {
          res.writeHead(405, { allow, 'cache-control': 'no-store' });
          res.end();
          return;
        }
        if (writeMethods.includes(req.method) && !sameOrigin(req, ctx)) {
          routeError(res, 403, route.crossOriginError || 'cross-origin request', envelope);
          return;
        }
        let body;
        if (bodyMethods.includes(req.method)) {
          const parsed = await readJsonBody(req, res, {
            limit: route.bodyLimit,
            label: route.bodyLabel,
            envelope,
          });
          if (!parsed) return;
          body = parsed.value;
        }
        await route.handler(req, res, body);
      },
    }));
  } catch (error) {
    ctx.logger?.warn?.(`[fairy-skin] ${route.failureLabel || route.path} failed`, error);
  }
}

/**
 * Register the todos skill so every agent in this profile knows how to read
 * and write ~/.dsh/storages/fairy-skin/home.json (project key = workspace).
 */
function installTodosSkill(ctx) {
  if (typeof ctx.inject !== 'function') return;
  try {
    ctx.inject(['skills'], (scope) => {
      try {
        const file = fileURLToPath(new URL('../skills/fairy-todos/SKILL.md', import.meta.url));
        const raw = readFileSync(file, 'utf8').replace(/^---[\s\S]*?---\s*/, '');
        scope.effect(() => scope.skills.register({
          name: 'fairy-todos',
          description: '读写 Fairy 首页待办：个人待办与按工作区（项目）归类的项目待办，含完成与新增。',
          whenToUse: '用户提到待办、todo、记到项目里、看看还剩什么时。',
          path: file,
          content: raw,
        }), 'fairy-todos skill');
      } catch (error) {
        scope.logger?.warn?.('[fairy-skin] todo skill register failed', error);
      }
    });
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] todo skill inject failed', error);
  }
}

export { registerJsonRoute };

function installSettings(ctx, onChanged) {
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/settings',
    bodyLimit: MAX_SETTINGS_BODY,
    bodyLabel: 'settings',
    crossOriginError: 'cross-origin settings write',
    failureLabel: 'settings route',
    handler: async (req, res, patch) => {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const view = readSettings();
        replyJson(res, 200, { settings: view.settings, rev: view.rev });
        return;
      }
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        replyJson(res, 400, { error: 'settings patch must be an object' });
        return;
      }
      const view = writeSettings(patch);
      if (MAP_SETTING_KEYS.some((key) => Object.hasOwn(patch, key))) {
        closeMapLookupClients();
        await reloadFairyMapEngine();
      }
      if (typeof onChanged === 'function') {
        try { await onChanged(patch); } catch (error) { ctx.logger?.warn?.('[fairy-skin] settings change hook failed', error); }
      }
      replyJson(res, 200, { settings: view.settings, rev: view.rev });
    },
  });
}

// ── optional session/workspace manager ───────────────────────────────────
// The manager stays lazy: its 430 KB client is fetched only when the manager is
// opened or warmed from an idle callback. The host half is applied before the
// asset is served so the client's first API call has a live host.
export function apply(ctx) {
  let reconcileAccel = () => {};
  // GenUI's host half now lives under this skin: genui is removed from profile
  // bundles, so re-register its tools / sections / skill / asset route here.
  // Registered as a child plugin because it needs the `systemPrompt` service.
  try {
    installGenuiHostBridge(ctx);
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] genui host bridge install failed', error);
  }
  installEarly(ctx);
  installSettings(ctx, (patch) => {
    if (Object.hasOwn(patch, 'enabled') || Object.hasOwn(patch, 'passiveSessionOpen')) reconcileAccel();
  });
  installMapConfig(ctx);
  installMapExport(ctx);
  installMapStatic(ctx);
  installMapLookup(ctx);
  installMapAsset(ctx);
  installFairyMapEngine(ctx);
  installWorkspaceView(ctx);
  installBalance(ctx);
  installPromptOptimize(ctx);
  try {
    // The todo tool is independent of the HTTP route: register it first so a
    // failing route install cannot take the Agent's ability to write todos.
    installFairyTodoTool(ctx);
    installHome(ctx, registerJsonRoute);
    installFeishuSync(ctx, registerJsonRoute);
    installFeishuCalendar(ctx, registerJsonRoute);
    installTodosSkill(ctx);
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] home install failed', error);
  }
  // Host acceleration is a skin behaviour, not an always-on plugin: it must be
  // created and disposed with `enabled` / `passiveSessionOpen`, including when
  // the owner flips them while the Host keeps running.
  let accelChild = null;
  let accelPassive = null;
  const disposeAccel = () => {
    if (!accelChild) return;
    try { accelChild.dispose?.(); } catch (error) { ctx.logger?.warn?.('[fairy-skin] list accel dispose failed', error); }
    accelChild = null;
    accelPassive = null;
  };
  reconcileAccel = () => {
    const settings = readSettings().settings;
    const wantEnabled = settings.enabled !== false;
    const wantPassive = settings.passiveSessionOpen !== false
      && process.env.FAIRY_SKIN_PASSIVE_SESSION_OPEN !== 'off';
    if (!wantEnabled) { disposeAccel(); return; }
    if (accelChild && accelPassive === wantPassive) return;
    disposeAccel();
    accelPassive = wantPassive;
    try {
      // Keep early CSS/settings routes independent of Host service startup,
      // but do not race the Session controller: a child fiber waits for the
      // exact service whose listState we patch.
      accelChild = ctx.plugin({
        name: 'fairy-skin-list-accel',
        inject: ['sessionController'],
        apply(scope) {
          try {
            installListAccel(scope);
          } catch (error) {
            scope.logger?.warn?.('[fairy-skin] list accel install failed', error);
          }
          // Reading a Conversation must not pin a durable Host Agent. Without
          // this, every cold Session the user merely opens stays resident until
          // Host restart, making later Session creation slower and slower.
          if (wantPassive) {
            try {
              const installed = installSessionOpenAccel(scope, scope.get('sessionController'));
              if (!installed) scope.logger?.warn?.('[fairy-skin] passive Session open hook unavailable');
            } catch (error) {
              scope.logger?.warn?.('[fairy-skin] passive Session open hook failed', error);
            }
          }
        },
      });
    } catch (error) {
      accelChild = null;
      accelPassive = null;
      ctx.logger?.warn?.('[fairy-skin] list accel child failed', error);
    }
  };
  reconcileAccel();
  try { ctx.effect(() => () => disposeAccel()); } catch { /* plugin teardown already disposes children */ }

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
        .then((manager) => new Promise((resolve, reject) => {
          // Keep the manager lazy without making its service graph a boot gate
          // for GenUI, map tools, settings or the early skin. Cordis owns the
          // child and disposes it with this plugin.
          try {
            const child = ctx.plugin({
              name: 'fairy-session-manager-host',
              inject: ['workspaceRegistry', 'sessions', 'agents', 'sessionPersistence', 'agentPresets', 'connection', 'connection.authentication'],
              apply(scope) {
                try {
                  manager.apply(scope);
                  resolve();
                } catch (error) {
                  reject(error);
                  throw error;
                }
              },
            });
            if (!child || typeof child.dispose !== 'function') reject(new Error('session manager child was not created'));
          } catch (error) {
            reject(error);
          }
        }))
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

  // Mount the host at plugin load / HMR reload, not only when the client asset
  // is fetched. The asset is served with `immutable, max-age=31536000`, so a
  // normal page reload uses the browser cache and never triggers ensureHost().
  // The manager's `/session-manager/api` routes would then be missing after a
  // restart or an HMR reload, and the client's first call got a 404 with an
  // empty body -- surfaced as "Unexpected end of JSON input" for both session
  // marks and workspaces. Kick it off in the background: this is not a boot
  // gate for GenUI, map tools, settings or the early skin.
  void ensureHost().catch(() => {});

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
          // Keep the host mounted even if apply() has not run yet (e.g. a
          // hot-reloaded client fetching a fresh asset). ensureHost() caches
          // the promise, so this is a no-op once the eager kick above landed.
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
