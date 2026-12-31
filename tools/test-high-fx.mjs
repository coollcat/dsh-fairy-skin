// Regression checks for the on-demand high-effects pack.
// Run: node tools/test-high-fx.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { callRoute, createHostCtx, withTempHome } from './support/host-test.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const between = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, 'missing boundaries: ' + start);
  return source.slice(from, to);
};

const apply = read('src/client/parts/40-apply.js');
const shell = read('src/client/parts/10-shell.js');
const host = read('lib/index.js');
const build = read('tools/build.mjs');
const fxJs = read('lib/fx.js');
const fxCss = read('lib/early-fx.css');
const baseCss = read('lib/early.css');
const built = read('lib/client.js');

// ── pack is a separate, bounded payload ─────────────────────────────────
assert.ok(fxJs.length > 10000, 'fx.js is the real runtime, not a stub');
const gzKb = (gzipSync(fxJs).length + gzipSync(fxCss).length) / 1024;
assert.ok(gzKb < 18, 'high-effects pack stays under 18 KB gzip (got ' + gzKb.toFixed(1) + ')');

// ── high-only selectors never enter the low-tier base sheet ─────────────
for (const token of ['.fairy-fx-spot', '.fairy-fx-dust', '.fairy-fx-scan', '.fairy-fx-aurora-c', '#fairy-fx-border', '#fairy-fx-layer', 'fairy-fx-ripple']) {
  assert.ok(fxCss.includes(token), 'early-fx.css carries ' + token);
  assert.ok(!baseCss.includes(token), 'early.css must not carry ' + token);
}
assert.match(fxCss, /@keyframes fairy-fx-orbit-a/);
assert.match(fxCss, /@keyframes fairy-fx-blob-a/);
assert.match(fxCss, /corner-shape:\s*round/);
// circles must opt out of the host's global superellipse corners
const roundRule = fxCss.slice(fxCss.indexOf('.fairy-eye::before'), fxCss.indexOf('@keyframes fairy-fx-orbit-a'));
assert.match(roundRule, /corner-shape:\s*round/);

// ── runtime contract ─────────────────────────────────────────────────────
assert.match(fxJs, /window\.__fairyHighFx = \{/);
assert.match(fxJs, /activate: activate/);
assert.match(fxJs, /deactivate: deactivate/);
assert.match(fxJs, /preview: preview/);
assert.match(fxJs, /prefers-reduced-motion/);
assert.match(fxJs, /function onClick/);
assert.match(fxJs, /function applyPointer/);
assert.match(fxJs, /data-fairy-fx-typing/);
assert.match(fxJs, /data-fairy-fx-sending/);
assert.match(fxJs, /data-fairy-fx-preview/);
assert.match(fxJs, /removeNode\(fxLayer\)/);
assert.match(fxJs, /removeNode\(dust\)/);
// No idle loop: no setInterval, and rAF is only armed from pointer events.
assert.doesNotMatch(fxJs, /setInterval\(/);
const rafCalls = fxJs.match(/requestAnimationFrame\(/g) || [];
assert.ok(rafCalls.length <= 2, 'rAF is reserved for pointer batching');
assert.match(between(fxJs, 'function onPointerMove', 'function applyPointer'), /requestAnimationFrame\(applyPointer\)/);

// ── client state machine ─────────────────────────────────────────────────
const syncBody = between(apply, 'const syncFxSheet = (level) => {', 'const retryFx = () => {');
const lowAt = syncBody.indexOf("if (level !== 'full') {");
const activeAt = syncBody.indexOf('if (fxActive) return;');
const bootAt = syncBody.indexOf("ROOT.getAttribute('data-fairy-perf') !== 'ready'");
const ensureScriptAt = syncBody.indexOf('ensureFxScript()');
assert.ok(lowAt >= 0 && lowAt < activeAt && activeAt < bootAt && bootAt < ensureScriptAt,
  'low tier returns before any effect request; full waits for the boot mark');
const lowBranch = syncBody.slice(lowAt, activeAt);
assert.match(lowBranch, /sheet\.remove\(\)/);
assert.match(lowBranch, /script\.remove\(\)/);
assert.match(lowBranch, /deactivateFx\(\)/);
const ensureScriptBody = between(apply, 'const ensureFxScript = () => {', 'const syncFxSheet = (level) => {');
assert.match(ensureScriptBody, /if \(fxJsState === 'error'\) return;/);
assert.match(apply, /fxJsHref = '\/fairy-skin\/fx\.js\?v=' \+ fxJsRev/);
assert.match(apply, /ROOT\.setAttribute\('data-fairy-fx-pkg', state\)/);
assert.match(apply, /window\.__fairyRetryFx = retryFx/);
assert.match(apply, /data-fairy-fx-runtime/);

// ── settings UI exposes the pack and its live status ────────────────────
assert.match(shell, /const FAIRY_FX_GZ_KB = '__FAIRY_FX_GZ_KB__'/);
assert.match(shell, /高特效包 · 按需下载/);
assert.match(shell, /fairy-fx-pack/);
assert.match(shell, /fairy-fx-status/);
assert.match(shell, /fairy-fx-pack-state/);
assert.match(shell, /__fairyHighFx\?\.preview/);
assert.match(shell, /__fairyRetryFx/);

// ── build output and placeholders ────────────────────────────────────────
assert.match(build, /src\/client\/fx\/high-fx\.css/);
assert.match(build, /src\/client\/fx\/high-fx\.js/);
assert.match(build, /fs\.writeFileSync\(path\.join\(root, 'lib\/fx\.js'\), fxPackJs\)/);
assert.match(build, /body = body\.replace\(\/__FAIRY_FX_JS_REV__\/g, fxJsRev\)/);
assert.match(build, /body = body\.replace\(\/__FAIRY_FX_GZ_KB__\/g, fxGzKb\)/);
assert.match(built, /\/fairy-skin\/fx\.js\?v=/);
assert.ok(!built.includes('__FAIRY_FX_JS_REV__'));
assert.ok(!built.includes('__FAIRY_FX_GZ_KB__'));

// ── host: script route + head stays free of the pack ─────────────────────
assert.match(host, /const readFxScript = \(\) => readCssAsset\('fx\.js'\)/);
assert.match(host, /path: '\/fairy-skin\/fx\.js'/);
assert.match(host, /application\/javascript; charset=utf-8/);
const earlyScript = between(host, 'function earlyScript', 'function installEarly');
assert.doesNotMatch(earlyScript, /fx\.js/);
assert.doesNotMatch(earlyScript, /fairy-high-fx/);
assert.doesNotMatch(earlyScript, /early-fx\.css/);

await withTempHome('fairy-high-fx-', async () => {
  const skin = await import('../lib/index.js');
  const ctx = createHostCtx();
  skin.apply(ctx);
  const route = ctx.routes.find((entry) => entry.path === '/fairy-skin/fx.js' && entry.kind === 'prefix');
  assert.ok(route, 'fx.js route is registered');
  const res = await callRoute(route, { method: 'GET' });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /application\/javascript/);
  assert.match(res.headers['cache-control'], /immutable/);
  assert.match(res.payload, /__fairyHighFx/);
});

console.log('[fairy-skin] high effects pack ok (css ' + (fxCss.length / 1024).toFixed(1) + 'KB, js ' + (fxJs.length / 1024).toFixed(1) + 'KB, gzip ' + gzKb.toFixed(1) + 'KB)');
