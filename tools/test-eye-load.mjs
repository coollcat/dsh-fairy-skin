// Regression checks for the homepage eye (stable position, no idle SVG repaint)
// and the startup chain (head-seeded settings, boot-deferred effect sheet,
// workspace-view dedupe and early home snapshot prefetch).
// Run: node tools/test-eye-load.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const shell = read('src/client/parts/10-shell.js');
const home = read('src/client/parts/20-home.js');
const map = read('src/client/parts/30-map.js');
const apply = read('src/client/parts/40-apply.js');
const css = read('src/client/skin.css');
const earlyCss = read('lib/early.css');
const fxCss = read('lib/early-fx.css');
const host = read('lib/index.js');
const built = read('lib/client.js');
const between = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `missing source boundaries: ${start} -> ${end}`);
  return source.slice(from, to);
};

// ── eye: motion is isolated on an inner layer; idle SVG loops stay off ──
assert.match(shell, /className: 'fairy-eye-motion'/);
assert.match(css, /\.fairy-eye-motion \{ position: relative; width: 100%; height: 100%; \}/);
assert.match(css, /\.fairy-hero-eye \.fairy-eye-motion \{ animation: fairy-float 7\.5s/);
assert.doesNotMatch(css, /\.fairy-hero-eye \{[^}]*animation: fairy-float/);
assert.match(fxCss, /\.fairy-hero-eye \.fairy-eye-motion\{animation: fairy-float/);
assert.match(fxCss, /transition: transform \.28s cubic-bezier\(\.22, 1, \.36, 1\)/);
for (const name of ['fairy-breathe', 'fairy-low-breathe', 'fairy-corners', 'fairy-sclera-breathe', 'fairy-iris-outer-breathe', 'fairy-iris-blue-breathe', 'fairy-pupil-breathe']) {
  assert.ok(!css.includes(name), `skin.css still names idle loop ${name}`);
  assert.ok(!earlyCss.includes(name), `early.css still names idle loop ${name}`);
  assert.ok(!fxCss.includes(name), `early-fx.css still names idle loop ${name}`);
}
for (const deadId of ['#corners', '#sclera', '#highlight']) {
  assert.ok(!css.includes(deadId), `skin.css still selects ${deadId}`);
  assert.ok(!earlyCss.includes(deadId) && !fxCss.includes(deadId), `built CSS still selects ${deadId}`);
}
assert.match(fxCss, /\.fairy-eye\[data-lid="blink"\]/);
assert.match(fxCss, /\.fairy-eye\[data-glance="l"\]/);
assert.match(apply, /const gapCenter = \(leftRect\.right \+ rightRect\.left\) \/ 2;/);
assert.match(apply, /gapCenter - \(heroRect\.left \+ heroRect\.width \/ 2\)/);
assert.doesNotMatch(apply, /eyeRect\.left \+ eyeRect\.width \/ 2/);
assert.match(apply, /const sideBySide = rightRect\.left >= leftRect\.right - 1/);
assert.match(apply, /heroObserver = new ResizeObserver\(\(\) => markHeroEyeDirty\(\)\)/);
assert.match(apply, /target\.closest\('\.fairy-home, \.fairy-hero'\)/);
assert.match(apply, /DOMMatrixReadOnly/);
assert.match(apply, /eye\.removeAttribute\('data-glance'\)/);

// ── head settings seed: no settings GET, stale local motion cannot win ──
assert.match(host, /function earlyScript\(enabled, settingsSeed\)/);
assert.match(host, /window\.__fairySettingsSeed=seed/);
assert.match(host, /earlyScript\(enabled, enabled \? current : null\)/);
assert.doesNotMatch(host, /fs\.id="fairy-early-fx"/);
const earlyScriptSrc = between(host, 'function earlyScript(enabled, settingsSeed)', 'function installEarly');
const earlyFn = vm.runInNewContext(earlyScriptSrc + '\nearlyScript', { URLSearchParams, JSON, Object, Array, Math, String, Number, Boolean });
assert.equal(typeof earlyFn, 'function');
const script = earlyFn(true, { enabled: true, motion: 'full', eye: false, hiddenPlugins: ['<script>'] });
assert.match(script, /var seed=\{"enabled":true,"motion":"full"/);
assert.ok(!script.includes('</script>'));
assert.doesNotMatch(script, /fairy-early-fx/);
const attrs = new Map();
const storage = new Map([['dsh-fairy-settings', JSON.stringify({ motion: 'low' })]]);
const env = {
  window: { matchMedia: () => ({ matches: false }) },
  document: {
    documentElement: { setAttribute: (key, value) => attrs.set(key, value), getAttribute: (key) => attrs.get(key) ?? null },
    getElementById: () => null,
    head: { appendChild() {} },
  },
  location: { search: '', hash: '' },
  URLSearchParams,
  localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  navigator: { hardwareConcurrency: 8, deviceMemory: 8 },
};
vm.runInNewContext(script, env);
assert.equal(env.window.__fairySettingsSeed.motion, 'full');
assert.equal(env.window.__fairySettingsSeed.eye, false);
assert.equal(env.window.__fairySettingsSeed.hiddenPlugins[0], '<script>');
assert.equal(attrs.get('data-fairy-skin'), 'on');
assert.equal(attrs.get('data-fairy-fx'), 'full', 'host seed motion beats stale localStorage');
assert.equal(attrs.has('data-fairy-fx'), true);

// Client seed merge: host keys win, unknown keys are dropped, mirror is rewritten.
const seedBlock = between(shell, '    const readHostSettingsSeed = () => {', '    // Host-side persistence');
const readFairySeed = between(shell, '    const readFairySettings = () => {', '    // The head script carries');
const mergeCode = [
  "const SETTINGS_KEY = 'dsh-fairy-settings';",
  "const WIDTH_DEFAULT_MIGRATION_KEY = 'dsh-fairy-width-default-v2';",
  "const DEFAULT_SETTINGS = { enabled: true, motion: 'auto', eye: true, hiddenPlugins: [], chatWidth: 'full' };",
  "const sanitizeHidden = (rows) => (Array.isArray(rows) ? rows.filter((row) => typeof row === 'string') : []);",
  readFairySeed,
  seedBlock,
  'globalThis.result = { settings: fairySettings };',
].join('\n');
const seedMemory = new Map([['dsh-fairy-settings', JSON.stringify({ motion: 'low', eye: false, legacy: true })]]);
const seedWindow = {
  __fairySettingsSeed: { motion: 'full', eye: false, hiddenPlugins: ['a', 7], chatWidth: 'custom', chatWidthPx: 1060, passiveSessionOpen: false, unknown: 'drop' },
  localStorage: { getItem: (key) => seedMemory.get(key) ?? null, setItem: (key, value) => seedMemory.set(key, String(value)) },
};
const seedContext = vm.createContext({ window: seedWindow, JSON, Object, Array });
vm.runInContext(mergeCode, seedContext);
assert.equal(seedContext.result.settings.motion, 'full');
assert.equal(seedContext.result.settings.eye, false);
assert.deepEqual([...seedContext.result.settings.hiddenPlugins], ['a']);
assert.equal(seedContext.result.settings.chatWidth, 'custom');
assert.equal(seedContext.result.settings.chatWidthPx, 1060, 'custom pixel width survives the head seed');
assert.equal(seedContext.result.settings.passiveSessionOpen, false, 'host-only passive setting survives the head seed');
assert.ok(!Object.hasOwn(seedContext.result.settings, 'unknown'));
assert.equal(JSON.parse(seedMemory.get('dsh-fairy-settings')).motion, 'full');
assert.equal(Object.hasOwn(seedWindow, '__fairySettingsSeed'), false);
// The old first-paint default (`standard`) is upgraded once in the browser
// mirror; an explicit later standard or a local custom width is preserved.
function mergeCachedSettings(entries) {
  const memory = new Map(entries);
  const win = {
    localStorage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, String(value)) },
  };
  const context = vm.createContext({ window: win, JSON, Object, Array });
  vm.runInContext(mergeCode, context);
  return { settings: context.result.settings, memory };
}
const migratedDefault = mergeCachedSettings([['dsh-fairy-settings', JSON.stringify({ chatWidth: 'standard', motion: 'low' })]]);
assert.equal(migratedDefault.settings.chatWidth, 'full', 'old cached standard default upgrades to full');
assert.equal(migratedDefault.settings.motion, 'low');
assert.equal(migratedDefault.memory.get('dsh-fairy-width-default-v2'), '1');
assert.equal(JSON.parse(migratedDefault.memory.get('dsh-fairy-settings')).chatWidth, 'full');
const explicitStandard = mergeCachedSettings([
  ['dsh-fairy-settings', JSON.stringify({ chatWidth: 'standard' })],
  ['dsh-fairy-width-default-v2', '1'],
]);
assert.equal(explicitStandard.settings.chatWidth, 'standard', 'a later explicit standard choice is kept');
const cachedCustom = mergeCachedSettings([['dsh-fairy-settings', JSON.stringify({ chatWidth: 'custom', chatWidthPx: 1060 })]]);
assert.equal(cachedCustom.settings.chatWidth, 'custom', 'a cached custom width is never overwritten');
assert.equal(cachedCustom.settings.chatWidthPx, 1060);

// ── workspace view: seeded value and hydration echo do not rewrite the host ──
const wsCode = between(map, '    const WORKSPACE_VIEW_KEY', '    /* __FAIRY_SESSION_MANAGER__ */');
const wsKey = 'dsh.workspace.view.v5';
const flushAsync = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
function workspaceHarness(seed, initial) {
  const memory = new Map();
  if (initial != null) memory.set(wsKey, initial);
  const pending = [], posts = [];
  class Storage {
    getItem(key) { return memory.has(key) ? memory.get(key) : null; }
    setItem(key, value) { memory.set(key, String(value)); }
  }
  const win = {
    __fairyWorkspaceViewSeed: seed,
    Storage,
    localStorage: new Storage(),
    setTimeout: (fn) => { pending.push(fn); return pending.length; },
    clearTimeout: () => {},
    fetch: (url, options) => { posts.push({ url, body: JSON.parse(options.body) }); return Promise.resolve({ ok: true, status: 200 }); },
  };
  const context = vm.createContext({ window: win, JSON, Object, Array, String, console });
  vm.runInContext(wsCode + '\nglobalThis.installWorkspaceViewSync = installWorkspaceViewSync;', context);
  const cleanups = [];
  context.installWorkspaceViewSync((fn) => cleanups.push(fn));
  return { win, pending, posts, memory, dispose: () => cleanups.splice(0).forEach((fn) => fn()) };
}
const seeded = JSON.stringify({ groupBy: 'workspace-tree', orderBy: 'updated', groupExpansion: { a: true, b: false } });
const reordered = JSON.stringify({ orderBy: 'updated', groupBy: 'workspace-tree', groupExpansion: { b: false, a: true } });
const ws = workspaceHarness(seeded, reordered);
assert.equal(ws.pending.length, 0, 'a seeded view posts nothing on boot');
assert.equal(ws.posts.length, 0);
assert.equal(Object.hasOwn(ws.win, '__fairyWorkspaceViewSeed'), false);
ws.win.localStorage.setItem(wsKey, reordered);
assert.equal(ws.pending.length, 0, 'hydration echo with reordered keys is ignored');
const changed = JSON.stringify({ groupBy: 'flat', orderBy: 'updated' });
ws.win.localStorage.setItem(wsKey, changed);
assert.equal(ws.pending.length, 1, 'a real change schedules one debounced write');
ws.pending.shift()();
await flushAsync();
assert.equal(ws.posts.length, 1);
assert.deepEqual(ws.posts[0].body, { view: { groupBy: 'flat', orderBy: 'updated' } });
ws.win.localStorage.setItem(wsKey, changed);
assert.equal(ws.pending.length, 0, 'echo of the written value is not sent again');
ws.dispose();
assert.doesNotMatch(String(ws.win.Storage.prototype.setItem), /fairyWorkspaceViewSync|workspace-view/);
const migrated = workspaceHarness('', JSON.stringify({ groupBy: 'workspace' }));
assert.equal(migrated.pending.length, 1, 'a legacy browser value still seeds the host once');
migrated.pending.shift()();
await flushAsync();
assert.equal(migrated.posts.length, 1);
migrated.dispose();

// ── client startup chain wiring ──
assert.match(home, /function prefetchFairyHome\(\)/);
assert.match(home, /function takeFairyHomePrefetch\(\)/);
assert.match(home, /typeof takeFairyHomePrefetch === 'function' \? takeFairyHomePrefetch\(\) : null/);
assert.match(apply, /prefetchFairyHome\(\)/);
assert.match(apply, /if \(hostSettingsSeed\) hostSyncState = 'synced';/);
assert.match(apply, /else hydrateSettingsFromHost\(\);/);
assert.doesNotMatch(apply, /requestIdleCallback\(warm/);
assert.match(apply, /if \(ROOT\.getAttribute\('data-fairy-perf'\) !== 'ready'\) return;/);
assert.match(built, /fairy-eye-motion/);
assert.match(built, /prefetchFairyHome\(\)/);
assert.match(built, /hostSettingsSeed/);

console.log('[fairy-skin] eye stability, repaint and startup chain ok');
