import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'src/client/index.js'), 'utf8');
const hostSource = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8');
const genuiBridgeSource = fs.readFileSync(path.join(root, 'lib/genui-bridge.js'), 'utf8');
const genuiBuildSource = fs.readFileSync(path.join(root, 'tools/build.mjs'), 'utf8');
const builtClientSource = fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8');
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
    suppressFocusAfterSend: () => {},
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
await test('Startup restoration keeps the home board while several conversations exist', () => {
  const code = between('const fairyShouldRestoreSession =', '/**\n     * Wrap the one-shot startup restore');
  const context = vm.createContext({ Set });
  vm.runInContext(code + '\nglobalThis.shouldRestore = fairyShouldRestoreSession;', context);
  const row = (id, extra = {}) => [id, { id, blank: false, ...extra }];
  const state = (rows, archived = []) => ({
    workspaces: { archivedSessionIds: archived },
    sessions: { ids: rows.map(([id]) => id), byId: Object.fromEntries(rows) },
  });
  assert.equal(context.shouldRestore(undefined, undefined), true);
  assert.equal(context.shouldRestore(...Object.values(state([]))), true);
  assert.equal(context.shouldRestore(...Object.values(state([row('a')]))), true);
  assert.equal(context.shouldRestore(...Object.values(state([row('a'), row('b')]))), false);
  assert.equal(context.shouldRestore(...Object.values(state([row('a'), row('blank', { blank: true })]))), true);
  assert.equal(context.shouldRestore(...Object.values(state([row('a'), row('c', { origin: 'subagent' })]))), true);
  assert.equal(context.shouldRestore(...Object.values(state([row('a'), row('b')], ['b']))), true);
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
  assert.match(row, /openAttachmentPicker\(card\)/);
  const picker = between('      const openAttachmentPicker = (card) => {', '      const LABELS = {');
  assert.match(picker, /input\[type="file"\]/);
  assert.equal((source.match(/openAttachmentPicker\(card\)/g) || []).length, 2, 'desktop and phone share one picker');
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
      coarsePointer: () => false,
      beginCommandFocus: () => {},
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
await test('Settings stay slim: switches merged into the field they controlled', () => {
  const host = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8');
  const home = fs.readFileSync(path.join(root, 'lib/home.js'), 'utf8');
  // Four "switch + field" pairs became one field each. The switches must not
  // come back as rows, and the host must stop accepting them.
  for (const key of ['brandSub', 'heroCopy', 'footerEntry', 'actionBar']) {
    assert.doesNotMatch(source, new RegExp(`row\\('${key}'`), `${key} has no settings row`);
    assert.doesNotMatch(host, new RegExp(`^  ${key}: \\{ kind:`, 'm'), `${key} left the settings spec`);
  }
  assert.match(source, /const LEGACY_TOGGLES = \['brandSub', 'heroCopy', 'footerEntry', 'actionBar'\]/);
  // Empty copy is the switch from now on.
  assert.match(source, /data-fairy-brandsub', hasText\(settings\.brandSubText\)/);
  assert.match(source, /data-fairy-herot',/);
  assert.match(source, /data-fairy-heros', hasText\(settings\.heroSub\)/);
  assert.match(source, /data-fairy-footer', hasText\(settings\.footerLabel\)/);
  assert.doesNotMatch(source, /data-fairy-actions/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8'), /data-fairy-actions/);
  // Grid + grain are one four-way control, not two switches.
  assert.match(source, /const setBackdrop = \(value\) => update\(\{/);
  // The three home panels are one row of chips, and the switch that used to be
  // dead now actually gates the session column.
  assert.match(source, /moduleChip\('showSessions', '会话任务'\)/);
  assert.match(source, /const showSessions = prefs\.showSessions !== false/);
  assert.match(source, /showSessions \? h\('div', \{ className: 'fairy-home-col fairy-home-col-left' \}/);
  // Dead preference removed everywhere.
  assert.doesNotMatch(home, /showProgress\s*:/, 'retired pref leaves DEFAULT_PREFS');
  assert.doesNotMatch(source, /showProgress/, 'client never reads the retired pref');
  assert.match(home, /prefs: normalizePrefs\(prefs\)/, 'unknown prefs are dropped on read');
});
await test('Workspace view sync: host normalizes shape, head script seeds localStorage', () => {
  const host = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8');
  assert.match(host, /dsh\.workspace\.view\.v5/);
  assert.match(host, /path: '\/fairy-skin\/workspace-view'/);
  assert.match(host, /webserver\/index-inject/);
  const c = vm.createContext({});
  vm.runInContext(
    "const WORKSPACE_VIEW_KEY = 'dsh.workspace.view.v5';"
    + host.slice(host.indexOf('function boundedKeys'), host.indexOf('const workspaceViewStore'))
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
  const block = between('      const updateRunningFlag =', '      const syncComposerStructure =');
  assert.match(block, /const compact = ROOT\.hasAttribute\('data-fairy-compact'\)/);
  assert.match(block, /const tabletTouch = !compact && window\.innerWidth > 720/);
  assert.match(block, /setAttrIf\(card, 'data-fairy-send-mode', mode\)/);
  assert.doesNotMatch(block, /sendDisplayCard|sendDisplayMode/);
  assert.doesNotMatch(block, /\.style\.setProperty\('display'/);
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \[data-fairy-composer\]\[data-fairy-send-mode="native"\] \.fairy-send \{ display: none !important; \}/);
  assert.match(css, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \[data-fairy-composer\]\[data-fairy-send-mode="native"\] \.uV2eYG_primary \{ display: inline-flex !important; \}/);
  assert.match(css, /\[data-fairy-send-mode="fairy"\] \.uV2eYG_primary \{ display: none !important; \}/);
  const compactSync = between('      const syncCompact =', '      // The sidebar and the composer seat');
  assert.match(compactSync, /if \(was !== compact\) \{\s*if \(composerCard\) updateRunningFlag\(composerCard\);/);
});
await test('Left wing rows share theme-aware fill and hover tokens', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /--fairy-wing-fill: rgba\(90, 208, 255, \.07\); --fairy-wing-hover: rgba\(90, 208, 255, \.14\)/);
  assert.match(css, /--fairy-wing-fill: rgba\(10, 114, 171, \.035\); --fairy-wing-hover: rgba\(10, 114, 171, \.07\)/);
  assert.match(css, /\.fairy-wrow-project \{[^}]*background: var\(--fairy-wing-fill\)/);
  assert.match(css, /\.fairy-wing-l \.fairy-wrow-perm \.fairy-chip,\s*html\[data-fairy-skin="on"\] \.fairy-wing-l \.fairy-wrow-tools\.fairy-tools-split \.fairy-chip \{[^}]*background: var\(--fairy-wing-fill\)/);
});
await test('Host-owned composer placeholder is never rewritten (React slot anchor)', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  // The placeholder div is React output whose only child is
  // span[data-slot="conversation.input.placeholder"]. Overwriting textContent
  // removed that span, and the next composer commit threw removeChild
  // NotFoundError, freezing the slot error boundary and unmounting the whole
  // composer (input + STOP) until reload. Copy goes through an attribute and CSS.
  const write = source.slice(source.indexOf("card.querySelector('[data-composer-placeholder]')"),
    source.indexOf("card.querySelector('[data-composer-placeholder]')") + 900);
  assert.doesNotMatch(write, /placeholder\.(textContent|innerHTML|append|appendChild|replaceChildren)/);
  assert.match(write, /placeholder\.setAttribute\('data-fairy-ph', placeholderText\)/);
  assert.match(css, /\[data-composer-placeholder\] > \* \{\s*visibility: hidden !important;/);
  assert.match(css, /\[data-composer-placeholder\]::before \{\s*content: attr\(data-fairy-ph\)/);
  // The host writes its native copy as a bare text node when no slot injector
  // exists (new-chat hero / plain composer). `> *` cannot reach a text node,
  // so the container itself must paint inherited text transparent, while
  // ::before keeps its own explicit colour. Without this the two strings
  // overlap pixel-for-pixel.
  assert.match(css, /\[data-composer-placeholder\] \{[^}]*color: transparent !important;/);
  assert.match(css, /\[data-composer-placeholder\]::before \{[^}]*color: var\(--fairy-text-3\);/);
});
await test('Session-manager page retries inside its own fiber, never freezes the host slot', () => {
  // The host SlotErrorBoundary locks {failed:true} on the first thrown render
  // and never resets. A bad manager render used to erase the "会话与工作区"
  // entry for good; our own boundary must catch it and offer a retry.
  assert.match(source, /class FairyManagerRetry extends React\.Component/);
  assert.match(source, /static getDerivedStateFromError\(\) \{ return \{ failed: true \}; \}/);
  assert.match(source, /return h\(FairyManagerRetry, null, h\(Page\)\);/);
  assert.match(source, /this\.setState\(\{ failed: false \}\)/);
});
await test('Composer skin scoped to the decorated card; embedded card falls back to stock', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  // Every composer layout rule must key on the marker JS adds only to the ONE
  // card it decorates. An agent-team / subagent sidebar composer has no wings,
  // so wing-width columns there clipped the placeholder to "发…".
  const globalCard = [...css.matchAll(/html\[data-fairy-skin="on"\][^{]*\[data-composer-card\]/g)]
    .map(m => m[0]).filter(s => !s.includes(':not([data-fairy-ready])'));
  assert.equal(globalCard.length, 0, 'no global composer-card layout rule: ' + globalCard.slice(0, 3));
  assert.match(css, /html\[data-fairy-skin="on"\] \[data-fairy-composer\] \{[\s\S]{0,200}grid-template-columns: var\(--fairy-wing-l\)/);
  // The boot gate stays global so no undecorated card flashes before ready,
  // but it must expire on its own: the skin attribute is set by an early head
  // script while the client bundle is still downloading, so an unbounded gate
  // hides the composer (and its STOP button) for as long as the bundle takes —
  // forever if it never finishes. The CSS failsafe makes that impossible.
  assert.match(css, /html\[data-fairy-skin="on"\]:not\(\[data-fairy-ready\]\) \[data-composer-card\] \{\s*visibility: hidden;\s*animation: fairy-boot-gate/);
  assert.match(css, /@keyframes fairy-boot-gate \{ to \{ visibility: visible; \} \}/);
  assert.doesNotMatch(css, /:not\(\[data-fairy-ready\]\) \[data-composer-card\] \{\s*visibility: hidden !important/);
  // JS sets the marker only on the visible primary card it decorates.
  assert.match(source, /const COMPOSER_ATTR = 'data-fairy-composer'/);
  assert.match(source, /const findComposerCard = \(\) =>/);
  assert.match(source, /const composerCardNode = findComposerCard;/);
  assert.match(source, /const card = composerCardNode\(\);/);
  assert.doesNotMatch(source, /const card = q\('\[data-composer-card\]'\);/);
});
await test('Composer width defaults to the conversation column; full mode is gapless', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(source, /composerWidth: 'match'/);
  assert.match(source, /setAttrIf\(ROOT, 'data-fairy-composer-width', settings\.composerWidth === 'full' \? 'full' : 'match'\)/);
  assert.match(css, /:not\(\[data-fairy-composer-width="full"\]\) \[data-fairy-composer\] \{[\s\S]{0,120}max-width: var\(--dsh-chat-content-width\)/);
  assert.match(css, /\[data-fairy-composer-width="full"\] \[data-fairy-composer\] \{[\s\S]{0,180}max-width: none/);
  // Third-party hero injections land in the row, so the row shares the
  // composer's width axis; otherwise the git chip sits at the window edge.
  assert.match(css, /\.wSkVaW_heroWorkspaceRow \{[\s\S]{0,160}width: var\(--dsh-chat-content-width\)/);
  assert.match(hostSource, /composerWidth: \{ kind: 'oneOf', values: \['match', 'full'\], fallback: 'match' \}/);
});
await test('Visible primary composer wins over hidden and embedded cards', () => {
  const code = between('    const findComposerCard =', '    const readCurrentModel')
    + '\nglobalThis.fn = findComposerCard; globalThis.visibleId = findVisibleConversationId;';
  const rect = { width: 320, height: 80, top: 20, bottom: 100, left: 10, right: 330 };
  const zero = { width: 0, height: 0, top: 0, bottom: 0, left: 0, right: 0 };
  const card = (name, opts = {}) => ({
    name,
    isConnected: opts.connected !== false,
    visibility: opts.visibility || 'visible',
    getClientRects: () => opts.visible === false ? [] : [rect],
    getBoundingClientRect: () => opts.visible === false ? zero : rect,
    closest: (selector) => {
      if (selector === '[hidden]') return opts.hidden ? {} : null;
      if (selector === '[data-sidebar-chat]') return opts.sidebar ? {} : null;
      if (selector === '[data-conversation-session]') return opts.session ? { getAttribute: () => opts.session } : null;
      if (selector === '.pI_x6G_mainPanel, [data-composer-seat]') return opts.primary === false ? null : {};
      return null;
    },
  });
  let cards = [];
  let sessions = [];
  const c = vm.createContext({
    document: { querySelectorAll: (selector) => selector === '[data-composer-card]' ? cards : sessions },
    getComputedStyle: (node) => ({ display: 'block', visibility: node.visibility }),
    window: { innerWidth: 1000, innerHeight: 800 },
  });
  vm.runInContext(code, c);
  const hidden = card('hidden', { visible: false });
  const concealed = card('concealed', { visibility: 'hidden' });
  const embedded = card('embedded', { sidebar: true, primary: false });
  const main = card('main', { session: 'A' });
  cards = [hidden, concealed, embedded, main];
  assert.equal(c.fn(), main, 'hidden settling/retained cards cannot steal decoration');
  cards = [hidden, concealed];
  assert.equal(c.fn(), null, 'no rendered card means no decoration target');
  const other = card('other', { session: 'B' });
  cards = [other, main];
  sessions = [{
    isConnected: true,
    visibility: 'visible',
    getClientRects: () => [rect],
    getBoundingClientRect: () => rect,
    closest: () => null,
    getAttribute: () => 'A',
  }];
  assert.equal(c.fn(), main, 'active session wins when multiple conversations are rendered');
  assert.equal(c.visibleId(), 'A', 'selected active card owns the visible session id');
  const hero = card('hero', { primary: true });
  const embeddedChild = card('embedded-child', { sidebar: true, primary: false, session: 'child' });
  cards = [embeddedChild, hero];
  sessions = [{
    isConnected: true,
    visibility: 'visible',
    getClientRects: () => [rect],
    getBoundingClientRect: () => rect,
    closest: () => null,
    getAttribute: () => 'child',
  }];
  assert.equal(c.fn(), hero, 'main hero beats an embedded child session with a real id');
  assert.equal(c.visibleId(), '', 'sessionless hero never borrows the embedded child id');
  assert.match(source, /const optimizeSessionId = \(\) => \{\s*const fromDom = findVisibleConversationId\(\);/);
  assert.doesNotMatch(source, /const fromDom = document\.querySelector\('\[data-conversation-session\]'\)/);
  assert.match(source, /revealGate\(\);\s*syncSurfaceFlags\(\);/);
  const structure = between('      const syncComposerStructure =', '      // Values are written only');
  assert.ok(structure.indexOf('revealGate()') < structure.indexOf('ensureWings(card)'), 'gate releases before decoration');
  assert.match(structure, /try \{\s*ensureWings\(card\);\s*\} catch \(error\) \{[\s\S]{0,180}return;/);
  assert.match(source, /if \(composerCardNode\(\) !== composerCard\) \{[\s\S]{0,320}syncComposerStructure\(\);/);
  assert.match(source, /composerCardNode\(\) !== composerCard\s*\n\s*\|\| !composerCard/);
  const cleanup = source.slice(source.indexOf('      // disposal'));
  assert.match(cleanup, /if \(!document\.getElementById\('fairy-early-css'\)\) \{[\s\S]{0,220}ROOT\.removeAttribute\('data-fairy-ready'\)/);
});
await test('Composer boot gate is idempotent: no one-shot deadline can leave it shut', () => {
  // A single setTimeout(delay) that only fires once cannot express "reveal the
  // composer whenever it eventually mounts". The card can appear well after
  // any fixed deadline (slow phone load, restored session, route change), and
  // when it did the gate never opened: invisible composer, no STOP button.
  assert.match(source, /const revealGate = \(\) => \{\s*if \(ROOT\.hasAttribute\('data-fairy-ready'\)\) return true;/);
  assert.match(source, /const gatePolls = \[[^\]]+\]\.map\(\(delay\) => window\.setTimeout\(revealGate, delay\)\)/);
  assert.match(source, /new MutationObserver\(\(\) => \{ if \(revealGate\(\)\) dropGateObserver\(\); \}\)/);
  assert.match(source, /if \(left\.isConnected && right\.isConnected\) revealGate\(\);/);
  assert.doesNotMatch(source, /const gateFallback = window\.setTimeout\(revealGate, /);
});
await test('Conversation phase changes re-select the composer without waiting for heartbeat', () => {
  const observerStart = source.indexOf('      const observer = new MutationObserver((records) => {\n        let structural');
  const observerEnd = source.indexOf('      observer.observe(document.body', observerStart);
  const observer = source.slice(observerStart, observerEnd);
  assert.match(observer, /record\.attributeName === 'data-phase' \|\| record\.attributeName === 'data-content-phase'/);
  assert.ok(observer.includes("target.matches?.('.pI_x6G_mainPanel, [data-composer-seat]')"));
  assert.ok(observer.includes("target.closest?.('.pI_x6G_mainPanel, [data-composer-seat]')) structural = true;"));
  assert.match(observer, /if \(structural\) queueStructure\(\);/);
});
await test('IME lift measures the signed composer gap to the visual viewport bottom', () => {
  const code = between('      const syncViewport =', '      syncViewport();')
    + '\nglobalThis.fn = syncViewport;';
  const run = ({ baseBottom, previous = 0, offsetTop = 0, card = true, innerHeight = 844, visibleHeight = 500 }) => {
    const values = new Map([['--fairy-keyboard-inset', previous + 'px']]);
    const attrs = new Set();
    const cardNode = card ? { getBoundingClientRect: () => ({ bottom: baseBottom - previous }) } : null;
    const root = {
      hasAttribute: (name) => attrs.has(name),
      style: {
        getPropertyValue: (key) => values.has(key) ? values.get(key) : '',
        setProperty: (key, value) => values.set(key, value),
      },
    };
    const c = vm.createContext({
      window: {
        visualViewport: { height: visibleHeight, offsetTop, scale: 1 },
        innerHeight,
        matchMedia: () => ({ matches: true }),
      },
      document: { documentElement: { clientHeight: innerHeight } },
      ROOT: root,
      toggleAttrIf: (node, name, on) => { if (on) attrs.add(name); else attrs.delete(name); },
      findComposerCard: () => cardNode,
      viewportSyncHook: null,
    });
    vm.runInContext(code, c);
    c.fn();
    return { inset: values.get('--fairy-keyboard-inset'), keyboard: attrs.has('data-fairy-keyboard') };
  };
  assert.deepEqual(run({ baseBottom: 844, previous: 344 }), { inset: '344px', keyboard: true }, 'unmoved composer still gets the full lift');
  assert.deepEqual(run({ baseBottom: 500 }), { inset: '0px', keyboard: true }, 'host-scrolled composer gets no second lift');
  assert.deepEqual(run({ baseBottom: 500, previous: 344 }), { inset: '0px', keyboard: true }, 'previous transform is removed when the host catches up');
  assert.deepEqual(run({ baseBottom: 520 }), { inset: '20px', keyboard: true }, 'only the hidden remainder is lifted');
  assert.deepEqual(run({ baseBottom: 2088, previous: 788, innerHeight: 2608, visibleHeight: 1820 }), { inset: '268px', keyboard: true }, 'card bottom, not a taller seat bottom, determines the IME gap');
  assert.deepEqual(run({ baseBottom: 844, offsetTop: 344 }), { inset: '0px', keyboard: true }, 'a panned visual viewport still counts as an IME');
  assert.deepEqual(run({ baseBottom: 869, offsetTop: 394, innerHeight: 869, visibleHeight: 537 }), { inset: '-62px', keyboard: true }, 'a card panned above the keyboard is moved down to close the gap');
  assert.deepEqual(run({ baseBottom: 844, card: false }), { inset: '344px', keyboard: true }, 'no measured card falls back to the covered bottom');
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /\[data-fairy-keyboard\] \.wSkVaW_composerStack \{ padding-bottom: 0 !important; \}/);
  assert.match(css, /\[data-fairy-keyboard\] \[data-fairy-composer-root\] \[data-composer-dock\] \{[\s\S]{0,120}display: none !important;/);
  assert.match(source, /const scheduleViewportSync = \(\) =>/);
  assert.match(source, /document\.addEventListener\('scroll', onViewportScroll, \{ capture: true, passive: true \}\)/);
  assert.match(source, /if \(ROOT\.hasAttribute\('data-fairy-keyboard'\)\) scheduleViewportSync\(\);/);
  assert.match(source, /if \(keyboard && !wasKeyboard\) viewportSettlePasses = 3;/);
  assert.match(source, /viewportSettlePasses-- > 0\) scheduleViewportSync\(\);/);
  const heartbeat = between('      const heartbeat =', '      const heartbeatTimer');
  assert.match(heartbeat, /if \(ROOT\.hasAttribute\('data-fairy-keyboard'\)\) syncViewport\(\);/);
});
await test('Composer outer gutters are zero on every side and responsive state', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /@media \(min-width: 601px\) \{[\s\S]{0,260}\[data-fairy-composer-root\] \{[\s\S]{0,220}padding-left: 0 !important; padding-right: 0 !important;/);
  assert.match(css, /@media \(max-width: 600px\) \{[\s\S]{0,260}\.wSkVaW_composerSeat \{[\s\S]{0,180}padding-left: 0 !important;\s*padding-right: 0 !important;/);
  assert.match(css, /html\[data-fairy-surface="hero"\] \.wSkVaW_composerStack \{ padding: 0 !important; \}/);
  assert.match(css, /html\[data-fairy-surface="hero"\] \.wSkVaW_composerSeat \{ padding: 0 !important; \}/);
  assert.match(css, /canonical bottom rule[\s\S]{0,420}\[data-fairy-composer\] \{\s*padding-bottom: 0 !important;\s*margin-bottom: 0 !important;/);
  assert.doesNotMatch(css, /\.wSkVaW_composerStack \{ padding: 0 12px/);
  assert.doesNotMatch(css, /\.wSkVaW_composerSeat \{ padding: 0 12px/);
  assert.doesNotMatch(css, /\[data-fairy-composer\] \{ margin-bottom: [1-9]/);
  assert.doesNotMatch(css, /\.wSkVaW_composerSeat \{\s*padding-bottom: max\(/);
});
await test('No-anchor WebView: native menu portal repositioned onto the tapped chip', () => {
  // The anchor-supported path must stay byte-intact (one path for all 3 menus).
  assert.match(source, /const nativeAnchorObserver = anchorSupported && typeof MutationObserver === 'function'/);
  assert.match(source, /claimNativePortal\(portal, applyNativeAnchor\)/);
  const anchorBlock = between('      // Native menu anchoring', '      // WebView fallback for hosts without CSS anchor positioning');
  assert.match(anchorBlock, /pendingNativeMenu = anchor && trigger/);
  assert.match(anchorBlock, /portalName === triggerName/);
  assert.match(anchorBlock, /readTriggerAnchor\(pending\.trigger\)/);
  assert.match(anchorBlock, /return name === 'none' \? '' : name/);
  assert.match(anchorBlock, /return name === 'none' \|\| name === 'normal' \? '' : name/);
  assert.match(anchorBlock, /expiresAt: Date\.now\(\) \+ 1200/);
  // Fallback only when anchor unsupported; matches newly added native portals
  // (role=menu + _portal_), reuses placeFloating, and disposes its observer.
  const block = between('      // WebView fallback for hosts without CSS anchor positioning', '      // composer wings');
  assert.match(block, /if \(!anchorSupported && typeof MutationObserver === 'function'\)/);
  assert.match(block, /const fallbackPortalIn = portalInNodes;/);
  assert.match(block, /fallbackPortalIn\(record\.addedNodes\)/);
  assert.match(block, /placeFloating\(portal, chip\)/);
  assert.match(block, /claimNativePortal\(portal, trackNativePortal\)/);
  assert.match(block, /new ResizeObserver\(schedulePortalPlacement\)/);
  assert.match(block, /portalResizeObserver\.observe\(portal\)/);
  assert.match(block, /clearPortalTracking\(\)/);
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
await test('Host JSON storage and route scaffolds have one implementation', () => {
  const host = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8');
  assert.match(host, /function createJsonStore\(/);
  assert.match(host, /function writeAtomicJson\(/);
  assert.match(host, /async function readJsonBody\(/);
  assert.match(host, /function registerJsonRoute\(/);
  assert.equal((host.match(/for await \(const chunk of req\)/g) || []).length, 1, 'one bounded JSON body reader');
  assert.match(host, /const settingsStore = createJsonStore\(/);
  assert.match(host, /const workspaceViewStore = createJsonStore\(/);
});
await test('Client repeated readers and controls share helpers', () => {
  assert.match(source, /const findVisibleConversationId = \(\) =>/);
  assert.match(source, /const readCurrentModel = \(dirs, sessionId\) =>/);
  assert.match(source, /const openAttachmentPicker = \(card\) =>/);
  assert.match(source, /const nextTimeAt = \(value\) =>/);
  assert.match(source, /const makeTimerActions = \(/);
  assert.match(source, /const toggleExpanded = \(\) =>/);
  assert.equal((source.match(/const setAttrIf = \(node, name, value\)/g) || []).length, 1, 'one change-guarded attribute writer');
  assert.doesNotMatch(source, /clickNative\(/);
});
await test('Width grips belong only to the active visible conversation column', () => {
  const block = between('      const ensureChatResizer =', '      const ensureWings =');
  assert.match(block, /const allColumns = \[\.\.\.document\.querySelectorAll\('\.EvIC1a_column'\)\];/);
  assert.match(block, /const columns = allColumns\.filter\(visible\);/);
  assert.match(block, /rect\.right > 0 && rect\.left < window\.innerWidth/);
  assert.match(block, /rect\.bottom > 0 && rect\.top < window\.innerHeight/);
  assert.match(block, /node\.closest\('\[data-conversation-session\]'\)\?\.getAttribute\('data-conversation-session'\) === sessionId/);
  assert.match(block, /setAttrIf\(col, 'data-fairy-chat-column', ''\)/);
  assert.match(block, /other\.querySelectorAll\('\.fairy-chat-resizer'\)\.forEach\(\(node\) => node\.remove\(\)\)/);
  assert.match(block, /chatWidthBody = col\.closest\('\[data-conversation-content\]'\);/);
  assert.match(block, /columnRoot !== chatWidthDomRoot/);
  assert.match(block, /chatWidthDomObserver = new MutationObserver/);
  assert.match(block, /node\.matches\('\.EvIC1a_column'\)/);
  assert.match(source, /if \(chatWidthColumn && \(!chatWidthColumn\.isConnected \|\| !chatWidthBody\?\.isConnected\)\) ensureChatResizer\(\);/);
  assert.match(source, /const onInput = queueComposerInput;/);
  assert.match(source, /if \(structural \|\| relevant\) pendingValues = true;/);
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.equal((css.match(/\.fairy-chat-resizer \{\s*position: absolute/g) || []).length, 1, 'one canonical grip rule');
  assert.match(css, /\.fairy-chat-resizer-left \{ left: -18px !important; right: auto !important; \}/);
  assert.match(css, /\.fairy-chat-resizer-right \{ right: -18px !important; left: auto !important; \}/);
  assert.match(css, /\.fairy-chat-resizer-left::after \{ left: auto !important; right: 15px !important; \}/);
  assert.doesNotMatch(css, /left: -38px !important/);
});
await test('Touch focus permission is scoped to editor intent and revoked after send', () => {
  const listeners = new Map();
  const timers = new Map();
  const cleanups = [];
  let nextTimer = 0;
  const body = { name: 'body', closest: () => null, blur() {} };
  const makeElement = (name, selectors, text = '') => {
    const element = {
      name, tagName: 'DIV', textContent: text, value: '', isConnected: true, blurCount: 0,
      attrs: {}, sending: false,
      getAttribute(key) { return this.attrs[key] ?? null; },
      closest(selector) {
        return selector.split(',').map((part) => part.trim()).some((part) => selectors.includes(part)) ? element : null;
      },
      blur() { this.blurCount += 1; document.activeElement = body; },
    };
    return element;
  };
  const card = makeElement('card', ['[data-composer-card]']);
  const input = makeElement('input', ['[data-composer-input]']);
  const button = makeElement('send', ['button', '.uV2eYG_primary', '.fairy-send', '[data-composer-card]']);
  const option = makeElement('option', ['button', '[role="listbox"]', '[role="option"]']);
  let commandMenuVisible = false;
  const menuNode = { isConnected: true, getClientRects: () => [{}] };
  input.closest = (selector) => {
    if (selector.split(',').map((part) => part.trim()).includes('[data-composer-card]')) return card;
    return selector.split(',').map((part) => part.trim()).includes('[data-composer-input]') ? input : null;
  };
  card.querySelector = (selector) => {
    if (selector.includes('[data-composer-input]')) return input;
    if (selector.includes('data-sending') && input.sending) return input;
    return null;
  };
  const document = {
    activeElement: body,
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter((entry) => entry !== fn)); },
    querySelectorAll(selector) { return selector === '[role="listbox"]' && commandMenuVisible ? [menuNode] : []; },
  };
  const window = {
    matchMedia: () => ({ matches: true }),
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  const context = vm.createContext({ document, window, track: (fn) => cleanups.push(fn), getComputedStyle: () => ({ display: 'flex', visibility: 'visible' }) });
  const block = between('      // Touch must not open the IME', '      // Decorated rows');
  vm.runInContext(block + '\nglobalThis.api = { markInteraction, composerFocusGuard, releaseComposerFocus, suppressFocusAfterSend, afterSendClick, afterSendKey, closeIdleComposerFocus, beginCommandFocus, hasFreshInputGesture, cancelPendingEnter, get granted() { return userInteracted; } };', context);
  const api = context.api;
  const fire = (type, target, extra = {}) => { for (const fn of listeners.get(type) || []) fn({ type, target, ...extra }); };
  const flushNext = () => {
    const entry = timers.entries().next().value;
    if (!entry) return false;
    timers.delete(entry[0]); entry[1]();
    return true;
  };

  document.activeElement = input;
  fire('focusin', input); flushNext();
  assert.equal(input.blurCount, 1, 'automatic editor focus is blurred');
  fire('pointerdown', input);
  document.activeElement = input;
  assert.equal(api.granted, true, 'direct editor tap grants focus');
  assert.equal(api.hasFreshInputGesture(card), true, 'fresh gesture is tied to the current input node');
  fire('focusin', input);
  assert.equal(input.blurCount, 1, 'real editor focus is preserved');
  fire('focusout', input);
  assert.equal(api.granted, false, 'leaving the editor revokes the grant');

  fire('pointerdown', input); fire('pointerdown', button);
  assert.equal(api.granted, false, 'toolbar/send pointer is not typing intent');
  assert.equal(api.hasFreshInputGesture(card), false, 'old input gesture cannot authorize a replacement card');
  document.activeElement = input; fire('focusin', input); flushNext();
  assert.equal(input.blurCount, 2, 'later programmatic editor focus is blurred');

  fire('pointerdown', input); document.activeElement = input;
  fire('click', button);
  assert.equal(api.granted, false, 'send click revokes focus');
  assert.equal(input.blurCount, 3, 'send click dismisses the editor immediately');

  fire('pointerdown', input); input.textContent = 'line one';
  api.afterSendKey({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13, target: input });
  flushNext();
  assert.equal(api.granted, true, 'Enter that keeps the draft is treated as newline');
  api.cancelPendingEnter();
  fire('pointerdown', input); input.textContent = 'send me'; input.sending = false;
  api.afterSendKey({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13, target: input });
  flushNext();
  assert.equal(api.granted, true, 'async submit is not mistaken for newline before the host responds');
  input.sending = true; document.activeElement = input; flushNext();
  assert.equal(api.granted, false, 'native sending state confirms submit and revokes focus');
  input.sending = false;

  button.attrs['aria-expanded'] = 'false'; commandMenuVisible = true;
  api.beginCommandFocus(button);
  document.activeElement = input; fire('focusin', input); flushNext();
  assert.equal(api.granted, false, 'command focus is scoped, not a general input grant');
  assert.equal(document.activeElement, input, 'command launcher can focus the editor for its combobox');
  fire('pointerdown', option);
  assert.equal(document.activeElement, input, 'option pointerdown does not steal editor focus before pick');
  commandMenuVisible = false; flushNext();
  assert.equal(api.granted, true, 'pointer pick transfers to normal input permission for command arguments');
  assert.equal(document.activeElement, input, 'pointer pick keeps the editor ready for command arguments');

  commandMenuVisible = true;
  api.beginCommandFocus(button);
  document.activeElement = input; fire('keydown', input, { key: 'Enter' });
  commandMenuVisible = false; flushNext();
  assert.equal(api.granted, true, 'keyboard pick also preserves command argument input');

  commandMenuVisible = true;
  api.beginCommandFocus(button);
  document.activeElement = input; fire('keydown', input, { key: 'Escape' });
  assert.equal(document.activeElement, body, 'Escape still dismisses command focus immediately');

  commandMenuVisible = true;
  api.beginCommandFocus(button);
  fire('pointerdown', input);
  assert.equal(api.granted, true, 'a direct editor tap exits command mode and restores normal typing');
  document.activeElement = input; fire('focusin', input);
  assert.equal(document.activeElement, input, 'direct input focus is not blurred by the old command watcher');

  document.activeElement = card; const cardBlurs = card.blurCount;
  api.closeIdleComposerFocus();
  assert.equal(card.blurCount, cardBlurs, 'non-editable card focus is preserved');
  assert.match(source, /displayedSessionId !== sessionId \|\| displayedVisibleSessionId !== visibleId/);
  assert.match(source, /if \(!hasFreshInputGesture\(card\)\) \{[\s\S]{0,220}cancelPendingEnter\(\);/);
  const scheduled = between('      const scheduleComposerSendAt =', '      const restoreSchedules =');
  assert.match(scheduled, /writeComposerText\(''\);\s*suppressFocusAfterSend\(\);/);
  const queue = between("        queue.addEventListener('click'", "        const head = make('div', 'fairy-send-menu-head'");
  assert.match(queue, /activeSessionId\(\) === sessionId && visibleSessionId\(\) === sessionId && readComposerText\(\) === text/);
  assert.match(queue, /writeComposerText\(''\);\s*suppressFocusAfterSend\(\);/);
  for (const fn of cleanups) fn();
});
await test('Optimizer writes through host setDraft: no focus, works before any editor tap', async () => {
  // The optimizer must write into Lexical via the slot's inputActions.setDraft,
  // not via input.focus() + execCommand. The DOM path pops the IME and is
  // blurred by the §17 guard in a fresh conversation, so the rewrite never
  // lands. These guards lock both the slot wiring and the writer selection.
  assert.match(source, /function FairyOptimizeButton\(props\) \{\s*const write = hostDraftWriter\(props\);/);
  assert.match(source, /const hostDraftWriter = \(props\) => \{[\s\S]{0,260}props && props\.inputActions[\s\S]{0,200}typeof actions\.setDraft === 'function'/);
  assert.match(source, /const writeComposerTextVerified = async \(value, write = writeComposerText\) => \{/);
  assert.match(source, /if \(!write\(value\)\) return false;[\s\S]{0,320}if \(!write\(value\)\) return false;/);
  const verified = between('      const hostDraftWriter =', '      // Cheap character-multiset Dice distance');
  assert.doesNotMatch(verified, /writeComposerText\(value\)/, 'verified path never hardcodes the DOM writer');

  // Execute the exact helpers with a host-like props: setDraft updates the
  // draft synchronously; the DOM writer would focus and must never be used.
  let draft = 'old';
  const calls = [];
  let focusCount = 0;
  const window = { setTimeout: (fn) => { fn(); return 1; } };
  const readComposerText = () => draft;
  const writeComposerText = (value) => { focusCount += 1; draft = value; return true; };
  const context = vm.createContext({
    window, readComposerText, writeComposerText,
    Promise, String, Error,
  });
  vm.runInContext(verified + '\nglobalThis.api = { hostDraftWriter, writeComposerTextVerified };', context);
  const { hostDraftWriter, writeComposerTextVerified } = context.api;
  const props = { inputActions: { setDraft: (value) => { calls.push(value); draft = value; } } };
  const write = hostDraftWriter(props);
  assert.equal(await writeComposerTextVerified('new text', write), true);
  assert.deepEqual(calls, ['new text']);
  assert.equal(focusCount, 0, 'host path never calls the focusing DOM writer');
  assert.equal(draft, 'new text');
  // A host without inputActions falls back to the DOM writer (old behaviour).
  const fallback = hostDraftWriter({});
  assert.equal(fallback, writeComposerText, 'missing inputActions keeps the DOM fallback');
});
await test('Fairy map engine stays host-owned, credential-safe and free-form', () => {
  assert.match(hostSource, /installMapEngine/);
  assert.match(hostSource, /path: '\/fairy-skin\/map-config'/);
  assert.match(hostSource, /MAP_KEY_REF = 'AMAP_API_KEY'/);
  assert.match(hostSource, /mapProvider: \{ kind: 'oneOf', values: \['amap', 'tencent', 'osm'\]/);
  assert.doesNotMatch(hostSource, /settings\.installSection/);
  assert.doesNotMatch(hostSource, /dsh-map-tools\/staticmap/);
  assert.match(source, /function FairyMapConfig\(/);
  // One connection card: the selected provider owns the single Key field, and
  // clearing sends that provider's flag instead of always clearAmapKey.
  assert.match(source, /type: 'password', value,/);
  assert.match(source, /keyRow\('高德 Web 服务 Key', amapKey/);
  assert.match(source, /keyRow\('腾讯位置服务 Key', tencentKey/);
  assert.match(source, /body\[provider === 'tencent' \? 'clearTencentKey' : 'clearAmapKey'\] = true/);
  assert.doesNotMatch(source, /localStorage\.setItem\(SETTINGS_KEY, JSON\.stringify\(\{[^}]*amapKey/);
  const skill = fs.readFileSync(path.join(root, 'lib/fairy-map-skill.md'), 'utf8');
  assert.match(skill, /fairy_map_route/);
  assert.match(skill, /includeGeometry:true/);
  assert.match(skill, /不生成\s+dsh-map-tools 的固定 RouteCard/);
  // Detail docs are separate skills: the core file must stay small enough to load
  // on every map task, and must route to them instead of inlining their content.
  assert.ok(skill.length < 8000, `core map skill stays slim (${skill.length} chars)`);
  for (const detail of ['amap', 'tencent', 'export']) {
    const file = path.join(root, 'lib', `fairy-map-${detail}.md`);
    assert.ok(fs.existsSync(file), `detail skill ${detail} ships`);
    assert.match(skill, new RegExp(`fairy-map-${detail}`), `core skill routes to ${detail}`);
  }
  assert.match(genuiBridgeSource, /FAIRY_MAP_DETAIL_SKILLS/);
});
await test('GenUI client disposer and optional service gates are correct', () => {
  assert.match(source, /disposeGenui = genuiModule\.apply\(ctx\)/);
  assert.match(source, /ctx\.effect\(\(\) => \(\) => \{[\s\S]{0,240}dispose\(\)/);
  assert.match(source, /exports\.inject = \['slots', 'sessions'\]/);
  assert.doesNotMatch(source, /exports\.inject = \[[^\]]*remote\.agentTeams/);
});
await test('GenUI host is vendored and panel contract is inline-only', () => {
  assert.doesNotMatch(genuiBridgeSource, /GENUI_PACKAGE|loadGenuiModule|require\.resolve/);
  assert.match(genuiBridgeSource, /from '\.\/genui-host\.js'/);
  assert.match(genuiBuildSource, /panelRenderOld/);
  assert.match(genuiBuildSource, /sidechatPanelSkipOld/);
  assert.match(builtClientSource, /function dS\(e,t,n\)\{let r=lS\(e,n\);return r===null\?null:uS\(t,n,r\)\}/);
  assert.doesNotMatch(builtClientSource, /if\(l===null\|\|l\.panel===!0\)continue;/);
  const skill = fs.readFileSync(path.join(root, 'vendor/genui/SKILL.md'), 'utf8');
  assert.match(skill, /通道有两条/);
  assert.match(skill, /不要设置 `panel` 或 `append`/);
  assert.match(skill, /render_ui/);
});
await test('Composer card is opaque and typed text is capped inside its scroll box', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /background: linear-gradient\(160deg, #0c1c2e, #060e18\) !important;/);
  assert.match(css, /background: linear-gradient\(160deg, #ffffff, #eef6fb\) !important;/);
  assert.doesNotMatch(css, /linear-gradient\(160deg, rgba\(12, 28, 46|linear-gradient\(160deg, rgba\(255, 255, 255, \.94/);
  const start = css.indexOf('/* Keep the editor inside its scroll box');
  const editor = css.slice(start, css.indexOf('}', start) + 1);
  assert.match(editor, /max-height: 100% !important; overflow-y: auto !important;/);
  assert.doesNotMatch(editor, /max-height: none !important; overflow-y: visible/);
});
await test('Todo projects come from real workspaces before legacy stored names', () => {
  const code = between('function fairyPathBasename', '/**\n     * One composer');
  const context = vm.createContext({ Date });
  vm.runInContext(code + '\nglobalThis.fns = { fairyTodoProjects, fairyProjectTodos, fairyBoardProjects, fairyValidDate };', context);
  const data = {
    workspaces: [
      { id: 'w-a', title: '自定义标题', path: '/work/alpha', project: 'alpha' },
      { id: 'w-b', title: 'Beta', path: '/work/beta', project: 'beta' },
    ],
    projectsInfo: [{ project: 'beta' }, { project: 'old-session' }],
    projects: ['legacy'],
    todos: { projects: { 'old-todo': [] } },
  };
  assert.deepEqual(Array.from(context.fns.fairyTodoProjects(data), (item) => item.project), ['alpha', 'beta', 'old-session', 'legacy', 'old-todo']);
  assert.equal(context.fns.fairyTodoProjects(data)[0].title, '自定义标题');
  assert.equal(context.fns.fairyTodoProjects(data)[0].path, '/work/alpha');
  assert.equal(context.fns.fairyProjectTodos({ todos: { projects: {} } }, 'constructor').length, 0);
  assert.equal(context.fns.fairyProjectTodos({ todos: { projects: { alpha: [{ id: 'a' }] } } }, 'alpha').length, 1);
  assert.equal(context.fns.fairyValidDate('2026-02-28'), true);
  assert.equal(context.fns.fairyValidDate('2026-02-30'), false);
});

await test('Home project board keeps real projects; 0%/100% follow the todo list', () => {
  const code = between('function fairyPathBasename', '/**\n     * One composer');
  const context = vm.createContext({ Date });
  vm.runInContext(code + '\nglobalThis.fns = { fairyTodoProjects, fairyBoardProjects };', context);
  const data = {
    workspaces: [
      { id: 'zero', project: 'zero', path: '/work/zero' },
      { id: 'active', project: 'active', path: '/work/active' },
      { id: 'done', project: 'done', path: '/work/done' },
    ],
    projectsInfo: [
      { project: 'zero', percent: 0 },
      { project: 'active', percent: 42 },
      { project: 'done', percent: 100 },
      { project: 'invalid', percent: 'NaN' },
    ],
  };
  // The helper no longer filters by percentage: a 0% or 100% project still has
  // a todo list, and the panel draws that list's own 0/100%.
  assert.deepEqual(Array.from(context.fns.fairyBoardProjects(data), (item) => item.project), ['zero', 'active', 'done', 'invalid']);
  assert.deepEqual(Array.from(context.fns.fairyTodoProjects(data), (item) => item.project), ['zero', 'active', 'done', 'invalid']);
  assert.match(source, /fairyBoardProjects\(data\)\s*\n\s*\.filter\(\(info\) => Number\(info\.todosTotal\) > 0/);
  assert.match(source, /const pane = ongoingProjects\.find/);
  // No todo row means no task bar — never a borrowed session percentage.
  assert.match(source, /无任务条/);
});

await test('Every todo add entry point shares one accessible portal composer', () => {
  const dialog = between('function FairyTodoDialog', 'function FairyHome()');
  assert.match(source, /const ReactDOM = require\('react-dom'\)/);
  assert.match(dialog, /ReactDOM\.createPortal\(overlay, document\.body\)/);
  assert.match(dialog, /'aria-modal': 'true'/);
  assert.match(dialog, /document\.addEventListener\('keydown', onKeyDown\)/);
  assert.match(dialog, /event\.key === 'Escape'/);
  assert.match(dialog, /h\('fieldset', \{ className: 'fairy-todo-fields', disabled: busy \}/);
  assert.match(dialog, /tabIndex: -1/);
  assert.match(dialog, /!dialogRef\.current\?\.contains\(active\)/);
  assert.match(dialog, /op: 'batch'/);
  assert.match(dialog, /草稿已保留/);
  assert.equal((source.match(/h\(FairyTodoDialog/g) || []).length, 2, 'home and todo page share the same component');
  assert.equal((source.match(/className: 'fairy-home-addentry'/g) || []).length, 3, 'home personal, project and empty-state entries open the composer');
  assert.match(source, /const showPersonal = prefs\.showPersonal !== false && personal\.length > 0/);
  assert.match(source, /\.filter\(\(name\) => fairyProjectTodos\(data, name\)\.length > 0\)/);
  assert.match(source, /personalAll\.length > 0 \? section\('', personalAll, null\) : null/);
  assert.match(source, /className: 'fairy-home-addtodo'/);
  assert.match(source, /className: 'fairy-todos-new'/);
  assert.match(source, /className: 'fairy-todos-groupadd'/);
  assert.match(source, /const workspaceOf = \(name\) => projects\.find\(\(item\) => item\.project === name\)/);
  assert.doesNotMatch(source, /fairy-todos-add|fairy-todos-batchbtn/);
});

await test('Todo page and composer keep touch actions inside the phone gutter', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  const start = css.indexOf('/* Todo page:');
  const mobile = css.slice(start, css.indexOf('@media (max-width: 380px)', start));
  assert.ok(start >= 0 && mobile.length > 0, 'mobile todo recipe exists');
  assert.match(mobile, /safe-area-inset-bottom/);
  assert.match(mobile, /\.fairy-todos-new \{[^}]*min-height: 46px/);
  assert.match(mobile, /\.fairy-todo-dialog \{[^}]*max-height: 92dvh/);
  assert.match(mobile, /\.fairy-todo-field > select,[\s\S]{0,180}min-height: 44px/);
  assert.match(mobile, /\.fairy-todo-cancel,\s*html\[data-fairy-skin="on"\] \.fairy-todo-submit \{[^}]*min-height: 46px/);
  assert.match(mobile, /\.fairy-todos-filters \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(mobile, /\.fairy-todos-filters button \{[^}]*min-height: 44px/);
  assert.match(mobile, /\.fairy-todos-groupadd \{[^}]*min-height: 44px/);
  assert.match(mobile, /\.fairy-todos-open \{[^}]*min-height: 44px/);
  assert.match(mobile, /\.fairy-todos-del \{[^}]*width: 44px; height: 44px;[^}]*opacity: 1;/);
  const narrow = css.slice(css.indexOf('@media (max-width: 380px)', start), css.indexOf('html[data-fairy-skin="on"] .fairy-home-readall', start));
  assert.match(narrow, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \.fairy-todos-page/);
  assert.match(source, /'aria-label': '待办内容'/);
  assert.match(source, /'aria-label': '截止日期'/);
  assert.match(source, /'aria-label': '待办归属工作区'/);
  assert.match(source, /'aria-pressed': filter === key/);
  assert.match(source, /授权并同步/);
  assert.match(source, /同步项目表格/);
  assert.match(source, /const hasMatches = \[personalAll/);
  assert.match(source, /filter !== 'all' && !hasMatches/);
  assert.match(source, /待办状态更新失败，请重试/);
  assert.match(source, /待办删除失败，请重试/);
});
await test('Home new-chat actions use the native startSession entry point', () => {
  const code = between('    function fairyOpenWorkspaceNew', '    const FAIRY_WEEKDAYS')
    + '\nglobalThis.fn = fairyOpenWorkspaceNew;';
  const calls = [];
  const notices = [];
  const workspace = {
    startSession: (id) => calls.push(['start', id]),
    openWorkspace: (...args) => { calls.push(['open', ...args]); return Promise.resolve(); },
  };
  const context = vm.createContext({
    fairyCtx: { get: () => workspace },
    notifyFairy: (text) => notices.push(text),
    Promise,
  });
  vm.runInContext(code, context);
  context.fn('workspace-a');
  assert.deepEqual(calls, [['start', 'workspace-a']], 'current host must use startSession');
  assert.deepEqual(notices, []);
  context.fn('');
  assert.deepEqual(notices, ['该项目未关联工作区，无法新建对话'], 'unmatched legacy projects must explain why no session opens');
  assert.match(source, /disabled: !workspaceIdOf\(group\.info\.project\)/);
  assert.match(source, /disabled: !workspaceIdOf\(pane\.project\)/);
  assert.doesNotMatch(source, /openWorkspace\(workspaceId,\s*true\)/);

  const fallbackCalls = [];
  const fallback = vm.createContext({
    fairyCtx: { get: () => ({ openWorkspace: (...args) => { fallbackCalls.push(args); return Promise.resolve(); } }) },
    notifyFairy: (text) => notices.push(text),
    Promise,
  });
  vm.runInContext(code, fallback);
  fallback.fn('workspace-b');
  assert.deepEqual(fallbackCalls, [['workspace-b']], 'older hosts receive no boolean callback');
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /\.fairy-home-newchat \{[^}]*min-height: 28px/);
  assert.match(css, /@media \(pointer: coarse\) \{\s*\/\* Keep the 44px touch target[^}]*\.fairy-home-newchat \{ min-height: 44px; margin-block: -8px; \}/);
});

await test('Home session task body owns vertical scrolling', () => {
  const panel = between('      const sessionPanel =', '      // ── right:');
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(panel, /h\('div', \{ className: 'fairy-home-sessions', role: 'region', 'aria-label': '会话任务列表' \}/);
  assert.match(css, /\.fairy-home-sessions \{[^}]*max-height: 30vh;[^}]*overflow-y: auto;/);
  assert.match(css, /\.fairy-home-sessions \{[^}]*touch-action: pan-y;/);
  assert.match(css, /\.fairy-home-sessions \{[^}]*overscroll-behavior: contain;/);
  assert.match(css, /\.fairy-home-sessions \{[^}]*-webkit-overflow-scrolling: touch;/);
});

await test('Workspace-opened sessions acknowledge the log version they rendered', async () => {
  const code = between('    /** The Conversation currently retained', '    /** Push the board')
    + '\nglobalThis.mark = fairyMarkVisibleSessionSeen;';
  const calls = [];
  const list = { byId: {
    viewed: { id: 'viewed', blank: false, retainedBy: { mainView: 1 } },
    other: { id: 'other', blank: false, retainedBy: {} },
    blank: { id: 'blank', blank: true, retainedBy: { mainView: 1 } },
  } };
  const board = { ok: true, sessions: [
    { id: 'viewed', log: { ms: 100, size: 1000 } },
    { id: 'other', log: { ms: 50, size: 500 } },
    { id: 'blank', log: { ms: 40, size: 40 } },
  ] };
  const context = vm.createContext({
    fairyCtx: { get: (name) => name === 'sessions' ? { list: { getSnapshot: () => list } } : null },
    fairyHomeAct: (body) => { calls.push(body); return Promise.resolve({ ok: true }); },
    Map,
    Promise,
  });
  vm.runInContext(code, context);
  context.mark(board);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    { op: 'seen', sessionId: 'viewed', version: { ms: 100, size: 1000 } },
  ], 'opening from the sidebar acknowledges the rendered log version');
  context.mark(board);
  assert.equal(calls.length, 1, 'the same version is acknowledged once');

  list.byId.viewed.retainedBy.mainView = 0;
  list.byId.other.retainedBy.mainView = 1;
  context.mark(board);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), { op: 'seen', sessionId: 'other', version: { ms: 50, size: 500 } });

  context.mark({ ok: true, sessions: [{ id: 'other', log: { ms: 75, size: 800 } }] });
  assert.equal(calls.length, 3, 'output appended while the Conversation is open is acknowledged again');
  context.mark({ ok: true, sessions: [{ id: 'other', log: { ms: 60, size: 700 } }] });
  assert.equal(calls.length, 3, 'a stale row never rewinds the cursor');

  // A row missing from the board is already read: no request, no retry.
  context.mark({ ok: true, sessions: [] });
  assert.equal(calls.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[2])), { op: 'seen', sessionId: 'other', version: { ms: 75, size: 800 } });

  // A cold board carries no version: it writes nothing and waits for one.
  const coldCalls = [];
  const cold = vm.createContext({
    fairyCtx: { get: () => ({ list: { getSnapshot: () => ({ byId: { viewed: { id: 'viewed', blank: false, retainedBy: { mainView: 1 } } } }) } }) },
    fairyHomeAct: (body) => { coldCalls.push(body); return Promise.resolve({ ok: true }); },
    Map,
    Promise,
  });
  vm.runInContext(code, cold);
  cold.mark();
  cold.mark({ ok: true, sessions: [] });
  assert.equal(coldCalls.length, 0, 'a cold or empty board is not an authoritative read');
  cold.mark({ ok: true, sessions: [{ id: 'viewed', log: { ms: 9, size: 90 } }] });
  assert.deepEqual(JSON.parse(JSON.stringify(coldCalls)), [
    { op: 'seen', sessionId: 'viewed', version: { ms: 9, size: 90 } },
  ]);

  assert.match(source, /sessions\.list\.subscribe\(\(\) => fairyMarkVisibleSessionSeen\(\)\)/);
  assert.doesNotMatch(source, /updatedAt: row\.updatedAt/);
});

await test('Sidebar toggle stays at the brand right edge; header controls stay in one row', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  const start = css.indexOf('/* ── header toggle line');
  const block = css.slice(start, css.indexOf('/* the hero workspace strip', start));
  assert.ok(start >= 0 && block.length > 0, 'header toggle recipe exists');
  assert.match(block, /html\[data-fairy-skin="on"\] \[data-sidebar-opener\] \{/);
  assert.match(block, /:has\(\.hHd-Xa_root\[role="dialog"\]\[aria-modal="true"\]\) \[data-sidebar-opener\] \{ display: none !important; \}/, 'drawer must hide the overlapping frame opener');
  assert.doesNotMatch(block, /\.hHd-Xa_root \.hHd-Xa_toggle/, 'in-column toggle must remain in native logoRow flow');
  assert.match(block, /html\[data-fairy-skin="on"\]\[data-fairy-surface="hero"\] \[data-dsh-bottom-toggle\]/);
  assert.match(block, /html\[data-fairy-skin="on"\]\[data-fairy-surface="hero"\] \[data-sidebar-right-expand\]/);
  assert.doesNotMatch(block, /html\[data-fairy-skin="on"\] \[data-dsh-bottom-toggle\],\s*\nhtml\[data-fairy-skin="on"\] \[data-sidebar-right-expand\]/);
  assert.match(block, /data-fairy-surface="active"\] \.wSkVaW_titleRow,[\s\S]{0,160}flex-wrap: nowrap !important/);
  assert.match(block, /data-fairy-surface="active"\] \.wSkVaW_headerUtilities \{[^}]*gap: 6px !important/);
  assert.match(block, /data-fairy-surface="active"\] \.wSkVaW_headerUtilities button \{[^}]*flex: 0 0 28px !important/);
});

await test('Feishu calendar OAuth keeps secrets host-side and uses idempotent all-day events', async () => {
  const calendar = fs.readFileSync(path.join(root, 'lib/feishu-calendar.js'), 'utf8');
  const bitable = fs.readFileSync(path.join(root, 'lib/feishu.js'), 'utf8');
  assert.match(calendar, /calendar:calendar\.event:create/);
  assert.match(calendar, /calendar:calendar\.event:update/);
  assert.match(calendar, /calendar:calendar\.event:delete/);
  assert.match(calendar, /offline_access/);
  assert.match(calendar, /webserver\/request/);
  assert.match(calendar, /callbackPath = '\/fairy-skin\/feishu-oauth\/callback'/);
  assert.match(calendar, /pendingStates\.get\(state\)/);
  assert.match(calendar, /modifyRecord\(CREDENTIAL_KEY/);
  assert.match(calendar, /idempotencyKey\(grant, calendarId, item, scope, generation\)/);
  assert.match(calendar, /start_time: \{ date: item\.due \}/);
  assert.match(calendar, /end_time: \{ date: item\.due \}/);
  assert.match(calendar, /remote\.status !== 'cancelled'/);
  // A deleted / cancelled Feishu event deletes the local todo; the old code
  // bumped the generation and recreated the event on the next pass.
  assert.match(calendar, /const index = Array\.isArray\(list\) \? list\.findIndex/);
  assert.match(calendar, /list\.splice\(index, 1\)/);
  assert.match(calendar, /delete events\[item\.id\]/);
  assert.match(calendar, /calendarRemoteFields\(remote, scope\)/);
  assert.match(calendar, /writeHomeStore\(store\)/);
  assert.match(calendar, /pulled, total: wanted\.length/);
  assert.match(calendar, /const wanted = \(store\.personal \|\| \[\]\)/);
  assert.doesNotMatch(calendar, /flatten\(store\)/);
  const { calendarRemoteFields } = await import('../lib/feishu-calendar.js');
  assert.deepEqual(calendarRemoteFields({ summary: '[repo] 飞书修改后的标题', start_time: { date: '2026-12-09' } }, 'repo'), {
    text: '飞书修改后的标题', due: '2026-12-09',
  });
  assert.deepEqual(calendarRemoteFields({ summary: '个人事项', start_time: { date: '2026-12-10' } }, '个人'), {
    text: '个人事项', due: '2026-12-10',
  });
  assert.match(bitable, /FIELD = Object\.freeze\(\{ text: '待办', id: '节点ID', scope: '项目', done: '已完成', due: '截止日期' \}\)/);
  assert.match(bitable, /filter\(\(row\) => row\.scope !== '个人'\)/);
  // A row deleted in the table must delete the local node, not push it back.
  assert.match(bitable, /store\.feishuIds/);
  assert.match(bitable, /delete store\.deleted\[item\.id\]/);
  assert.match(bitable, /for \(const item of store\.personal \|\| \[\]\)/);
  assert.match(bitable, /if \(remoteScope === '个人'\)/);
  assert.match(source, /同步项目表格/);
  assert.doesNotMatch(source, /client_secret|refresh_token|access_token/);
});
console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
