import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'src/client/index.js'), 'utf8');
// Exercise the exact scheduler and reasoning calculations without a browser,
// model request, running Host, or real clock. Rendering is outside this test.
const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
function scheduler(storage = new Map()) {
  let active = 'A', draft = '', attached = false, nextTimer = 0;
  const timers = new Map(), calls = [], notices = [], cleanups = [];
  let fail = false, hold = null, released = 0, writes = 0;
  const sessions = { retain(id) {
    let releasedOnce = false;
    return { ready: Promise.resolve({ sessionId: id, session: { async prompt(content, mode, signal, requestId) {
      calls.push({ id, content, mode, requestId });
      if (hold) await hold;
      return fail ? { ok: false, error: { message: 'offline' } } : { ok: true, value: { accepted: true } };
    } } }), release() { if (!releasedOnce) released++; releasedOnce = true; } };
  } };
  const context = vm.createContext({
    Date, JSON, Number, String, AbortController, crypto: { randomUUID },
    window: { sessionStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
      setTimeout: (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; }, clearTimeout: (id) => timers.delete(id) },
    ctx: { get: () => sessions }, activeSessionId: () => active, visibleSessionId: () => active,
    readComposerText: () => draft, writeComposerText: (value) => { draft = value; writes++; return true; },
    composerCardNode: () => ({ querySelector: () => attached ? { childElementCount: 1 } : null }),
    renderTimerBar: () => {}, renderTimerPop: () => {}, timerPop: null, timerBar: null, removeTimerPop: () => {},
    track: (fn) => cleanups.push(fn), showFairyToast: (text) => notices.push(text),
    fmtClock: () => '12:00', fmtScheduledTime: () => '今天 12:00',
  });
  const code = between("      const TIMER_STORAGE_KEY", "      let timerBar")
    + between("      const removeScheduled =", "      const openSendMenu =")
    + '\nglobalThis.api = { scheduleComposerSendAt, sessionSchedules, fireScheduled, cancelScheduled, clearAllSchedules, withdrawScheduled, restoreSchedules, scheduledSends };';
  vm.runInContext(code, context);
  return { api: context.api, storage, calls, notices, timers, set active(v) { active = v; }, set draft(v) { draft = v; }, get draft() { return draft; },
    set attached(v) { attached = v; }, set fail(v) { fail = v; }, set hold(v) { hold = v; }, get released() { return released; }, get writes() { return writes; },
    dispose() { cleanups.forEach((fn) => fn()); } };
}
const checks = [];
const test = async (name, fn) => { await fn(); checks.push(name); };
await test('Five schedules per Session; cancel-all affects only the current Session', () => {
  const s = scheduler();
  for (const id of ['A', 'B']) { s.active = id; for (let i = 0; i < 6; i++) { s.draft = id + i; s.api.scheduleComposerSendAt(Date.now() + 60000); } }
  assert.equal(s.api.sessionSchedules('A').length, 5); assert.equal(s.api.sessionSchedules('B').length, 5);
  s.api.clearAllSchedules(); assert.equal(s.api.sessionSchedules('B').length, 0); assert.equal(s.api.sessionSchedules('A').length, 5);
});
await test('Unknown Session and attached drafts are rejected without consuming text', () => {
  const s = scheduler(); s.active = undefined; s.draft = 'keep'; s.api.scheduleComposerSendAt(Date.now() + 60000);
  assert.equal(s.api.scheduledSends.length, 0); assert.equal(s.draft, 'keep');
  s.active = 'A'; s.attached = true; s.api.scheduleComposerSendAt(Date.now() + 60000);
  assert.equal(s.api.scheduledSends.length, 0); assert.equal(s.draft, 'keep');
});
await test('Background deadline posts to the original Session without touching a different draft', async () => {
  const s = scheduler(); s.draft = 'for A'; s.api.scheduleComposerSendAt(Date.now() + 60000);
  const item = s.api.scheduledSends[0]; s.active = 'B'; s.draft = 'B draft'; const writes = s.writes;
  await s.api.fireScheduled(item.id, false);
  assert.equal(s.calls[0].id, 'A'); assert.equal(s.calls[0].mode, 'queue'); assert.equal(s.calls[0].content[0].text, 'for A');
  assert.equal(s.draft, 'B draft'); assert.equal(s.writes, writes); assert.equal(s.api.scheduledSends.length, 0); assert.equal(s.released, 1);
});
await test('Failure retains the item; retry reuses request identity and consumes only on acceptance', async () => {
  const s = scheduler(); s.draft = 'retry me'; s.api.scheduleComposerSendAt(Date.now() + 60000);
  const item = s.api.scheduledSends[0]; s.fail = true; await s.api.fireScheduled(item.id, false);
  assert.equal(s.api.scheduledSends[0].state, 'failed'); s.fail = false; await s.api.fireScheduled(item.id, true);
  assert.equal(s.calls[0].requestId, s.calls[1].requestId); assert.equal(s.calls[0].requestId, item.requestId);
  assert.equal(s.api.scheduledSends.length, 0); assert.equal(s.released, 2);
});
await test('An in-flight item cannot be submitted or cancelled twice', async () => {
  const s = scheduler(); s.draft = 'once'; s.api.scheduleComposerSendAt(Date.now() + 60000); const item = s.api.scheduledSends[0];
  let finish; s.hold = new Promise((resolve) => { finish = resolve; }); const inFlight = s.api.fireScheduled(item.id, false);
  await Promise.resolve(); await s.api.fireScheduled(item.id, false); s.api.cancelScheduled(item.id);
  assert.equal(s.api.scheduledSends.length, 1); assert.equal(s.calls.length, 1); finish(); await inFlight; assert.equal(s.api.scheduledSends.length, 0);
});
await test('Withdraw refuses to replace a nonempty draft and keeps the scheduled content', () => {
  const s = scheduler(); s.draft = 'scheduled'; s.api.scheduleComposerSendAt(Date.now() + 60000); const item = s.api.scheduledSends[0];
  s.draft = 'keep'; s.api.withdrawScheduled(item.id); assert.equal(s.draft, 'keep'); assert.equal(s.api.scheduledSends.length, 1);
  s.draft = ''; s.api.withdrawScheduled(item.id); assert.equal(s.draft, 'scheduled'); assert.equal(s.api.scheduledSends.length, 0);
});
await test('Refresh preserves Session ownership/requestId and does not replay uncertain submissions', () => {
  const s = scheduler(); s.draft = 'persist'; s.api.scheduleComposerSendAt(Date.now() + 60000); const item = s.api.scheduledSends[0]; s.dispose();
  const next = scheduler(s.storage); next.api.restoreSchedules(); assert.equal(next.api.scheduledSends[0].requestId, item.requestId); assert.equal(next.api.scheduledSends[0].sessionId, 'A');
  const saved = JSON.parse(s.storage.get('dsh-fairy-scheduled-sends-v2')); saved[0].state = 'sending'; s.storage.set('dsh-fairy-scheduled-sends-v2', JSON.stringify(saved));
  const uncertain = scheduler(s.storage); uncertain.api.restoreSchedules(); assert.equal(uncertain.api.scheduledSends[0].state, 'failed'); assert.equal(uncertain.timers.size, 0);
});
await test('Disposing during submission blocks late writes into the next plugin generation', async () => {
  const s = scheduler(); s.draft = 'in flight'; s.api.scheduleComposerSendAt(Date.now() + 60000); const item = s.api.scheduledSends[0];
  let finish; s.hold = new Promise((resolve) => { finish = resolve; }); const inFlight = s.api.fireScheduled(item.id, false);
  await Promise.resolve(); s.dispose(); const saved = s.storage.get('dsh-fairy-scheduled-sends-v2');
  s.storage.set('dsh-fairy-scheduled-sends-v2', 'new generation'); finish(); await inFlight;
  assert.equal(s.storage.get('dsh-fairy-scheduled-sends-v2'), 'new generation'); assert.equal(JSON.parse(saved)[0].state, 'sending'); assert.equal(s.released, 1);
});
await test('Long deadlines rearm instead of firing before their actual due time', () => {
  const s = scheduler(); s.draft = 'later'; s.api.scheduleComposerSendAt(Date.now() + 3e9);
  const timer = [...s.timers.values()][0]; assert.equal(timer.ms, 2147483000); timer.fn(); assert.equal(s.calls.length, 0);
});
await test('Native STOP detection: rect icon / stop label wins; send arrow never mistaken for STOP', () => {
  const code = between('      const nativePrimaries =', '      const ensureFairySend =')
    + '\nglobalThis.fns = { isStopButton, stopTarget, sendTarget };';
  const btn = (svg, label) => ({
    querySelector: (sel) => sel === 'svg rect' ? svg : null,
    getAttribute: (n) => n === 'aria-label' ? label : null,
  });
  const stop = btn(true, '停止生成');
  const stopByLabel = btn(false, 'Stop generating');
  const send = btn(false, '发送消息');
  const ctx = vm.createContext({});
  vm.runInContext(code + '\nglobalThis.card = { querySelectorAll: () => [stop, send] }; globalThis.card2 = { querySelectorAll: () => [stopByLabel, send] }; globalThis.card3 = { querySelectorAll: () => [send] };', Object.assign(ctx, { stop, send, stopByLabel }));
  ctx.card = { querySelectorAll: () => [stop, send] };
  ctx.card2 = { querySelectorAll: () => [stopByLabel, send] };
  ctx.card3 = { querySelectorAll: () => [send] };
  assert.equal(ctx.fns.isStopButton(stop), true);
  assert.equal(ctx.fns.isStopButton(stopByLabel), true);
  assert.equal(ctx.fns.isStopButton(send), false);
  assert.equal(ctx.fns.stopTarget(ctx.card), stop);
  assert.equal(ctx.fns.sendTarget(ctx.card), send);
  assert.equal(ctx.fns.stopTarget(ctx.card2), stopByLabel);
  assert.equal(ctx.fns.stopTarget(ctx.card3), null);
  assert.equal(ctx.fns.sendTarget(ctx.card3), send);
});
await test('Panel fixed labels: both zh and en fixed entries classified correctly', () => {
  const code = between('    const PANEL_ROWS =', '    const applyFairySettings =')
    + '\nglobalThis.fns = { panelLabel, isFixedLabel };';
  const c = vm.createContext({ document: { querySelectorAll: () => [] } });
  vm.runInContext(code, c);
  for (const label of ['插件', 'Plugins', 'Plugin', '更多', 'More']) {
    assert.equal(c.fns.isFixedLabel(label), true, label);
  }
  for (const label of ['Big Fish Armory', 'Superagent', '定时任务', '灵枢', '学习', '', 'Settings']) {
    assert.equal(c.fns.isFixedLabel(label), false, label);
  }
  assert.equal(c.fns.panelLabel({ getAttribute: () => 'Plugins', textContent: '插件' }), 'Plugins');
  assert.equal(c.fns.panelLabel({ getAttribute: () => null, textContent: '  灵枢  ' }), '灵枢');
});
await test('Configured reasoning IDs map one-to-one, including off and xhigh', () => {
  const code = between('        const pctForLevel =', '        const pctFromThinkEvent =');
  for (const levels of [[], ['high'], ['off', 'low', 'high', 'xhigh', 'max'], ['minimal', 'medium', 'high']]) {
    const c = vm.createContext({ reasoning: { levels } }); vm.runInContext(code + '\nglobalThis.fns = {pctForLevel,levelIndexAt};', c);
    for (let i = 0; i < levels.length; i++) { const pct = c.fns.pctForLevel(i); assert(Number.isFinite(pct)); assert.equal(c.fns.levelIndexAt(pct), i); }
    assert(Number.isFinite(c.fns.pctForLevel(0)));
  }
});
await test('Tools row is two chips (附件 / 命令) and never rewrites the draft', () => {
  const row = between("        // Two separate buttons:", "        left.append(project, perm, tools);");
  assert.match(row, /fairy-wrow-tools fairy-tools-split/);
  assert.match(row, /attachName\.textContent = '附件'/);
  assert.match(row, /cmdName\.textContent = '命令'/);
  assert.match(row, /input\[type="file"\]/);
  // The command chip opens the native menu (which anchors at the caret);
  // it must NOT call writeComposerText('/') — that replaced the whole draft.
  assert.match(row, /openCommandMenuOrToast\(card\)/);
  assert.doesNotMatch(row, /writeComposerText\('\/'\)/);
  assert.doesNotMatch(source, /附件 \/ 命令/);
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /\.fairy-wing-l \.fairy-wrow-tools\.fairy-tools-split \{[^}]*gap: 6px/);
});
await test('Command menu helper keeps a non-empty draft and only falls back on empty', () => {
  const code = between('      const openCommandMenu = (card) => {', '      const openCommandMenuOrToast =');
  const run = (add, draft) => {
    let wrote = null;
    const c = vm.createContext({
      composerCardNode: () => ({ querySelector: () => null }),
      readComposerText: () => draft,
      writeComposerText: (value) => { wrote = value; return true; },
    });
    vm.runInContext(code + '\nglobalThis.fn = openCommandMenu;', c);
    const clicked = { n: 0 };
    const card = { querySelector: () => (add ? { disabled: false, click: () => { clicked.n += 1; } } : null) };
    const result = c.fn(card);
    return { result, wrote, clicked: clicked.n };
  };
  assert.deepEqual(run(true, 'hello world'), { result: true, wrote: null, clicked: 1 });
  assert.deepEqual(run(false, ''), { result: true, wrote: '/', clicked: 0 });
  assert.deepEqual(run(false, 'keep me'), { result: false, wrote: null, clicked: 0 });
});
await test('Plugin visibility popover page removed; settings toggles kept', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.doesNotMatch(source, /openPluginPop|fairy-plugin-pop|onPluginHeadingClick/);
  assert.doesNotMatch(css, /\.fairy-plugin-pop/);
  // The Settings card is still the one place to show/hide a sidebar entry.
  assert.match(source, /function FairyPluginVisibility/);
  assert.match(source, /const applyPluginVisibility = \(\) =>/);
});
await test('Workspace view sync: host normalizes shape, head script seeds localStorage', () => {
  const host = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8');
  assert.match(host, /dsh\.workspace\.view\.v5/);
  assert.match(host, /path: '\/fairy-skin\/workspace-view'/);
  assert.match(host, /webserver\/index-inject/);
  const c = vm.createContext({});
  vm.runInContext(
    "const WORKSPACE_VIEW_KEY = 'dsh.workspace.view.v5';"
    + host.slice(host.indexOf('function boundedKeys'), host.indexOf('let workspaceViewCache'))
    + host.slice(host.indexOf('function workspaceViewScript'), host.indexOf('function installWorkspaceView'))
    + '\nglobalThis.api = { normalizeWorkspaceView, workspaceViewScript };',
    c,
  );
  assert.equal(c.api.normalizeWorkspaceView({ groupBy: 'nope', orderBy: 'updated' }).orderBy, 'updated');
  assert.equal(c.api.normalizeWorkspaceView({ groupBy: 'nope' }), null);
  assert.deepEqual(
    Object.keys(c.api.normalizeWorkspaceView({ groupBy: 'workspace-tree', orderBy: 'manual', archivedFilter: 'show', groupExpansion: { a: true, b: 'no' } })),
    ['groupBy', 'orderBy', 'archivedFilter', 'groupExpansion'],
  );
  const script = c.api.workspaceViewScript({ groupBy: 'flat', groupExpansion: { '</script>': true } });
  assert.match(script, /dsh\.workspace\.view\.v5/);
  assert.doesNotMatch(script, /<\/script>/);
  assert.doesNotMatch(script, /\n/);
  // Rehydration REPLACES state, so the seed must carry every native field.
  let captured = null;
  const capture = vm.createContext({ localStorage: { setItem: (key, value) => { captured = { key, value: JSON.parse(value) }; } } });
  vm.runInContext(script, capture);
  assert.equal(captured.key, 'dsh.workspace.view.v5');
  assert.deepEqual(Object.keys(captured.value).sort(), ['archivedFilter', 'groupBy', 'groupExpansion', 'orderBy', 'sessionOrderByAccount']);
  assert.equal(captured.value.sessionOrderByAccount && typeof captured.value.sessionOrderByAccount, 'object');
  // Client half: mirror every native store write back to the host route.
  assert.match(source, /WORKSPACE_VIEW_KEY = 'dsh\.workspace\.view\.v5'/);
  assert.match(source, /WORKSPACE_VIEW_ENDPOINT = '\/fairy-skin\/workspace-view'/);
  assert.match(source, /Storage\.prototype\.setItem|proto\.setItem = function/);
});
await test('Workspace view client: wraps setItem, posts the native store writes, restores on dispose', () => {
  const code = between('    const WORKSPACE_VIEW_KEY', '    /* __FAIRY_SESSION_MANAGER__ */');
  const memory = new Map([['dsh.workspace.view.v5', '{"groupBy":"workspace"']]);
  memory.set('dsh.workspace.view.v5', JSON.stringify({ groupBy: 'workspace' }));
  const posts = [];
  function Storage() { this.value = null; }
  Storage.prototype.getItem = function (key) { return memory.has(key) ? memory.get(key) : null; };
  Storage.prototype.setItem = function (key, value) { memory.set(key, String(value)); };
  const pending = [];
  const win = {
    Storage,
    localStorage: new Storage(),
    setTimeout: (fn) => { pending.push(fn); return pending.length; },
    clearTimeout: () => {},
    fetch: (url, options) => { posts.push({ url, body: JSON.parse(options.body) }); return Promise.resolve({ ok: true }); },
  };
  const cleanups = [];
  const c = vm.createContext({ window: win, JSON, Object, Array, String, console });
  vm.runInContext(code + '\nglobalThis.fn = installWorkspaceViewSync;', c);
  c.fn((fn) => cleanups.push(fn));
  // The boot seed posts the current localStorage snapshot once.
  assert.equal(posts.length, 0, 'debounced, not posted synchronously');
  pending.shift()();
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].body, { view: { groupBy: 'workspace' } });
  // A native store write for the watched key is mirrored; other keys are not.
  win.localStorage.setItem('dsh.workspace.view.v5', JSON.stringify({ groupBy: 'workspace-tree', orderBy: 'updated' }));
  pending.shift()();
  assert.equal(posts.length, 2);
  assert.equal(posts[1].body.view.groupBy, 'workspace-tree');
  win.localStorage.setItem('unrelated', 'x');
  assert.equal(pending.length, 0, 'unrelated keys never queue a post');
  // Dispose restores the untouched prototype method.
  cleanups.forEach((fn) => fn());
  assert.doesNotMatch(String(Storage.prototype.setItem), /fairyWorkspaceViewSync|workspace-view/);
});
await test('Master switch: off mounts only the re-enable card, no skin or view sync', () => {
  assert.match(source, /enabled: true,/);
  assert.match(source, /function FairyDisabledCard\(\)/);
  assert.match(source, /if \(!enabled\) \{[\s\S]{0,600}FairyDisabledCard/);
  assert.match(source, /ROOT\.setAttribute\('data-fairy-disabled', '1'\)/);
  // All skin machinery must live AFTER the early return, not before it.
  const gate = source.indexOf("if (!enabled) {", source.indexOf('function apply(ctx)'));
  for (const needle of ['installWorkspaceViewSync(track)', 'ensureSessionManager', "register('sidebar.brand.mark'", 'const heartbeatTimer']) {
    assert.ok(gate > 0 && source.indexOf(needle, gate) > gate, needle + ' must be gated behind master switch');
  }
  // The main MutationObserver is the one inside apply (module scope has others).
  assert.ok(source.indexOf('const observer = new MutationObserver', gate) > gate, 'main observer gated');
  // The old per-browser switch is gone; only the URL override survives.
  assert.doesNotMatch(source, /localStorage\.getItem\('dsh-fairy-skin'\)/);
  assert.match(source, /const override = search\.get\('fairy'\) \|\| hash\.get\('fairy'\)/);
  // Turning off from the full settings card writes the host setting + reloads.
  const master = between("        section('master'", "        section('fx'");
  assert.match(master, /writeFairySettings\(\{ enabled: false \}\)/);
  assert.match(master, /window\.location\.reload\(\)/);
  const host = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8');
  assert.match(host, /enabled: \{ kind: 'bool' \}/);
  assert.match(host, /const enabled = readSettings\(\)\.settings\.enabled !== false/);
  assert.match(host, /if \(enabled\) \{\s*const early = readEarly\(\);/);
  assert.match(host, /const workspaceView = enabled \? readWorkspaceView\(\)\.view : null/);
});
await test('Compact tablet uses the native send, not the 232px wing proxy', () => {
  const block = between('        // A narrow chat column (both sidebars open on a tablet)', '      const syncComposerStructure =');
  assert.match(block, /const compact = ROOT\.hasAttribute\('data-fairy-compact'\)/);
  assert.match(block, /const tabletTouch = !compact && window\.innerWidth > 720/);
  assert.match(block, /else if \(compact\) native\.style\.setProperty\('display', 'inline-flex', 'important'\)/);
  assert.match(block, /fairySend\.style\.removeProperty\('display'\)/);
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \.fairy-send \{ display: none !important; \}/);
  assert.match(css, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \.uV2eYG_primary \{ display: inline-flex !important; \}/);
});
await test('No-anchor WebView: native menu portal repositioned onto the tapped chip', () => {
  // The anchor-supported path must stay byte-intact (one path for all 3 menus).
  assert.match(source, /const nativeAnchorObserver = anchorSupported && typeof MutationObserver === 'function'/);
  assert.match(source, /applyNativeAnchor\(portal\)/);
  // Fallback only when anchor unsupported; matches newly added native portals
  // (role=menu + _portal_), reuses placeFloating, and disposes its observer.
  const block = between('      // WebView fallback for hosts without CSS anchor positioning', '      // composer wings');
  assert.match(block, /if \(!anchorSupported && typeof MutationObserver === 'function'\)/);
  assert.match(block, /node\.matches\('\[role="menu"\]\[class\*="_portal_"\]'\)/);
  assert.match(block, /placeFloating\(portal, chip\)/);
  assert.match(block, /const chip = nativeAnchorChip/);
  assert.match(block, /nativeAnchorChip === chip/);
  assert.match(block, /fallbackObserver\.disconnect\(\)/);
  // Never reposition our own popovers (they carry no _portal_ class).
  assert.doesNotMatch(block, /querySelectorAll\('\.fairy-model-pop/);
});
await test('Timer bar uses theme tokens with lighter alpha, not the old hardcoded fills', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /--fairy-timer-bg: rgba\(90, 208, 255, \.028\)/);
  assert.match(css, /--fairy-timer-bg: rgba\(10, 114, 171, \.025\)/);
  assert.match(css, /\.fairy-timer-bar \{[\s\S]{0,300}border: 1px solid var\(--fairy-timer-edge\)/);
  assert.match(css, /\.fairy-timer-label \{ color: var\(--fairy-text-2\); font-weight: 400/);
  assert.doesNotMatch(css, /\.fairy-timer-label \{ color: var\(--fairy-text\); font-weight: 500/);
  assert.doesNotMatch(css, /background: rgba\(90, 208, 255, \.07\); color: var\(--fairy-text-2\)/);
  assert.doesNotMatch(css, /\.fairy-timer-bar \{ background: rgba\(10, 114, 171, \.06\)/);
});
console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
