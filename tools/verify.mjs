import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readClientBody } from './parts.mjs';
import { hostSelector, hasHostClass } from '../lib/shared/host-classes.js';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = readClientBody(root);
const hostSource = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8');
const homeSource = fs.readFileSync(path.join(root, 'lib/home.js'), 'utf8');
const genuiBridgeSource = fs.readFileSync(path.join(root, 'lib/genui-bridge.js'), 'utf8');
const genuiBuildSource = fs.readFileSync(path.join(root, 'tools/build.mjs'), 'utf8');
const builtClientSource = fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8');
// The GenUI client is a lazy package-local chunk in the same lib directory.
const builtGenuiSource = fs.readFileSync(path.join(root, 'lib/client.genui.js'), 'utf8');
// Exercise the exact scheduler and reasoning calculations without a browser,
// model request, running Host, or real clock. Rendering is outside this test.
// Client slices call the host-class helper; the VM contexts must expose it.
const hostContext = (globals = {}) => vm.createContext({ hostSelector, hasHostClass, ...globals });
const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
// Shared pointer helpers live in the core part. Every VM test that slices the
// client and exercises them must include the real definitions, not a stub.
const coreSource = fs.readFileSync(path.join(root, 'src/client/parts/00-core.js'), 'utf8');
const pointerHelpers = coreSource.slice(coreSource.indexOf('    const coarsePointer'), coreSource.indexOf('    // `apply` receives'));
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
  const context = hostContext({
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
    + between("      const ensureDraftCleared =", "      // ── recall")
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
  const context = hostContext({ Set });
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
  const ctx = hostContext({});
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
  const c = hostContext({ document: { querySelectorAll: () => [] } });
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
    const c = hostContext({ reasoning: { levels } }); vm.runInContext(code + '\nglobalThis.fns = {pctForLevel,levelIndexAt};', c);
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
  assert.match(row, /if \(!takeToolsFocus\(card\)\) \{ showFairyToast\('先点输入框，再使用命令'\); return; \}/);
  assert.doesNotMatch(row, /writeComposerText\('\/'\)/);
  assert.doesNotMatch(source, /附件 \/ 命令/);
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /\.fairy-wing-l \.fairy-wrow-tools\.fairy-tools-split \{[^}]*gap: 6px/);
});
await test('附件 / 命令 never steal focus: the IME is only reused, never summoned', () => {
  const picker = between('      const composerFocused = (card) => {', '      const LABELS = {');
  // The chip itself takes focus on mousedown, so the editor's focus is read on
  // pointerdown; the click then consumes that reading.
  assert.match(picker, /node\.addEventListener\('pointerdown'/);
  assert.ok(picker.indexOf('const focused = takeToolsFocus(card)') < picker.indexOf('add.click()'),
    'the focus reading must happen before the "+" fallback');
  assert.match(source, /mobileCmd\.addEventListener\('click', \(event\) => \{\s*event\.preventDefault\(\); event\.stopPropagation\(\);\s*if \(!takeToolsFocus\(card\)\)/);
  // Behavior, in a VM: a direct file input needs no focus; the "+" fallback is
  // refused while the composer is blurred, but a chip click that started in
  // the editor still counts even though the chip owns focus by click time.
  const code = picker;
  const harness = ({ withFile = false } = {}) => {
    const input = { clicks: 0, click() { this.clicks += 1; } };
    const add = { clicks: 0, click() { this.clicks += 1; } };
    const addSelector = hostSelector('GRgSLq_add');
    const card = {
      querySelector: (sel) => sel === 'input[type="file"]' ? (withFile ? input : null) : sel === addSelector ? add : null,
      contains: () => true,
    };
    const editor = { closest: () => ({}) };
    const body = { closest: () => null };
    const chip = { handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; } };
    let active = body;
    const toasts = [];
    const c = hostContext({
      document: { get activeElement() { return active; }, querySelectorAll: () => [], querySelector: () => null },
      window: { setTimeout: (fn) => { fn(); } },
      showFairyToast: (text) => toasts.push(text),
    });
    vm.runInContext(code + '\nglobalThis.api = { openAttachmentPicker, armToolsFocus };', c);
    c.api.armToolsFocus(chip, card);
    return {
      click({ pointerFocused = false, clickFocused = false }) {
        active = pointerFocused ? editor : body;
        chip.handlers.pointerdown();
        active = clickFocused ? editor : body;
        return { result: c.api.openAttachmentPicker(card), input: input.clicks, add: add.clicks, toasts: [...toasts] };
      },
    };
  };
  assert.deepEqual(harness({ withFile: true }).click({}), { result: true, input: 1, add: 0, toasts: [] });
  assert.deepEqual(harness().click({}), { result: false, input: 0, add: 0, toasts: ['先点输入框，再添加文件'] });
  const armed = harness();
  assert.deepEqual(armed.click({ pointerFocused: true }), { result: true, input: 0, add: 1, toasts: [] });
  // The pointerdown reading is consumed: the next bare click is refused.
  assert.deepEqual(armed.click({}), { result: false, input: 0, add: 1, toasts: ['先点输入框，再添加文件'] });
});
await test('Command menu helper keeps a non-empty draft and only falls back on empty', () => {
  const code = between('      const openCommandMenu = (card) => {', '      const openCommandMenuOrToast =');
  const run = (add, draft) => {
    let wrote = null;
    const c = hostContext({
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
await test('Settings stay slim: copy is code-only, no dead overrides', () => {
  const host = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8');
  const home = fs.readFileSync(path.join(root, 'lib/home.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  // R3: brand subtitle, hero A/B/C, hero subtitle, composer placeholder and
  // footer label are constants now. There is no settings row, runtime override,
  // data attribute or migration left for them, and the host spec rejects the
  // old switch/copy keys.
  for (const key of ['brandSub', 'heroCopy', 'footerEntry', 'actionBar']) {
    assert.doesNotMatch(source, new RegExp(`row\\('${key}'`), `${key} has no settings row`);
    assert.doesNotMatch(host, new RegExp(`^  ${key}: \\{ kind:`, 'm'), `${key} left the settings spec`);
  }
  assert.doesNotMatch(source, /LEGACY_TOGGLES|migrateFairySettings/);
  assert.doesNotMatch(source, /data-fairy-(brandsub|herot|heros|footer)/);
  assert.doesNotMatch(css, /data-fairy-(brandsub|herot|heros|footer)/);
  assert.doesNotMatch(source, /高级 · 文案|品牌副标题|heroTitleA|heroTitleB|heroTitleC|heroSub|footerLabel/);
  assert.doesNotMatch(source, /fairySettings\.placeholder/);
  // The copy itself is still rendered from the constants.
  assert.match(source, /const BRAND_SUB = 'Ⅲ型总序式集成泛用人工智能'/);
  assert.match(source, /HERO_COPY\.titleB/);
  assert.match(source, /HERO_COPY\.placeholder/);
  assert.doesNotMatch(source, /data-fairy-actions/);
  assert.doesNotMatch(css, /data-fairy-actions/);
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
  const c = hostContext({});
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
  const capture = hostContext({ localStorage: { setItem: (key, value) => { captured = { key, value: JSON.parse(value) }; } } });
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
  const c = hostContext({ window: win, JSON, Object, Array, String, console });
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
await test('Master switch: one component, off renders the same switch inline', () => {
  assert.match(source, /enabled: true,/);
  assert.match(source, /function FairyMasterSwitch\(/);
  // The old standalone "Fairy 皮肤 / 启用皮肤" card is gone; both states are
  // the same row, the off state only switches to inline styling.
  assert.doesNotMatch(source, /FairyDisabledCard|FairyDisabledSwitch|Fairy 皮肤|启用皮肤/);
  assert.match(source, /if \(!enabled\) \{[\s\S]{0,800}FairyMasterSwitch/);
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
  // One component flips both ways: one write, one 400ms reload.
  const master = between('    function FairyMasterSwitch(', '    // The host can keep retained');
  assert.match(master, /writeFairySettings\(\{ enabled: !enabled \}\)/);
  assert.match(master, /window\.location\.reload\(\)/);
  assert.match(master, /\}, 400\);/);
  assert.match(master, /关闭后所有设备回到原生界面/);
  assert.match(master, /enabled \? '开' : '关'/);
  assert.match(source, /h\(FairyMasterSwitch, \{ enabled: true \}\)/);
  assert.match(source, /id: 'fairy', order: 24, label: \(\) => 'Fairy' \},\s+FairyMasterSwitch\)\)\)/);
  const host = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8');
  assert.match(host, /enabled: \{ kind: 'bool' \}/);
  assert.match(host, /const current = readSettings\(\)\.settings;/);
  assert.match(host, /const enabled = current\.enabled !== false/);
  assert.match(host, /if \(enabled\) \{\s*const early = readEarly\(\);/);
  assert.match(host, /const workspaceView = enabled \? readWorkspaceView\(\)\.view : null/);
  // Settings are seeded in the head; the effect sheet waits for boot ready.
  assert.match(host, /const readEarlyFx = \(\) => readCssAsset\('early-fx\.css'\)/);
  assert.match(host, /window\.__fairySettingsSeed=seed/);
  assert.doesNotMatch(host, /fs\.id="fairy-early-fx"/);
  assert.match(host, /path: '\/fairy-skin\/early-fx\.css'/);
  assert.match(source, /const fxRev = '__FAIRY_FX_CSS_REV__'/);
  assert.match(source, /syncFxSheet\(nextFx\)/);
  assert.match(source, /if \(ROOT\.getAttribute\('data-fairy-perf'\) !== 'ready'\) return;/);
  const build = fs.readFileSync(path.join(root, 'tools/build.mjs'), 'utf8');
  assert.match(build, /fs\.writeFileSync\(path\.join\(root, 'lib\/early-fx\.css'\), fxCss\)/);
  assert.match(build, /body = body\.replace\(\/__FAIRY_FX_CSS_REV__\/g, fxCssRev\)/);
});
await test('Sidebar panel entries share one icon and one registrar', () => {
  assert.doesNotMatch(source, /FairySessionManagerNavIcon|FairyTodoNavIcon/);
  assert.match(source, /function FairyNavIcon\(\{ kind, size \} = \{\}\)/);
  assert.match(source, /const FAIRY_NAV_ICON_SHAPES = \{/);
  assert.match(source, /const registerPanelEntry = \(\{ id, label, order, icon, page \}\) => \{/);
  assert.match(source, /registerPanelEntry\(\{ id: 'session-manager', label: '会话与工作区', order: 24, icon: 'sessions'/);
  assert.match(source, /registerPanelEntry\(\{ id: 'fairy-todos', label: '待办', order: 26, icon: 'todos'/);
  // The map belongs to the right Sidebar, not to the left panel list.
  assert.doesNotMatch(source, /registerPanelEntry\(\{ id: 'fairy-map'/);
  // Both main pages keep their old keys.
  assert.match(source, /register\('main', page, \{ key: id \}\)/);
});
await test('Right-sidebar map tab mounts the shared engine; PC map keeps width and adds wheel zoom + scale', () => {
  assert.match(source, /function FairyMapSurface\(\{ params, panel, active = true \} = \{\}\)/);
  assert.match(source, /function FairyMapTabBody\(\{ useTabInfo \} = \{\}\)/);
  assert.match(source, /ctx\.inject\(\['sidebarRightTabs', 'sidebarRight'\]/);
  assert.match(source, /kind: FAIRY_MAP_TAB_KIND/);
  assert.match(source, /name: 'sidebar\.right\.pane\.tab'/);
  assert.match(source, /openTab\(FAIRY_MAP_TAB_KIND/);
  assert.match(source, /fairy:map-focus/);
  assert.match(source, /data-fairy-map-surface/);
  assert.match(source, /AbortController/);
  assert.match(source, /getView\?\.\(\)/);
  assert.match(source, /const FAIRY_MAP_ASSET = '\/fairy-skin\/maplibre\.js'/);
  assert.match(source, /asset\.mountMap\(canvas/);
  assert.match(source, /\/fairy-skin\/map-search\?/);
  assert.match(source, /\/fairy-skin\/map-route\?/);
  assert.match(source, /fairyApplyTileSet\(key\)/);
  // The sidebar page reuses the chat card's tile style and marker contract.
  assert.match(source, /config: \{ style: fairyMapStyle\(\) \}/);
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /\.fairy-map-scale \{/);
  assert.match(css, /\.fairy-map-page \{/);
  // Width is deliberately untouched: only wheel zoom and the scale bar change.
  assert.doesNotMatch(css, /\.zt28DW_canvas \{[^}]*width/);
  assert.doesNotMatch(css, /\.zt28DW_canvas \{[^}]*height/);
  assert.match(hostSource, /path: '\/fairy-skin\/maplibre\.js'/);
  assert.match(hostSource, /path: '\/fairy-skin\/map-search'/);
  assert.match(hostSource, /path: '\/fairy-skin\/map-route'/);
  // The patched asset is generated, asserted and shipped from lib/.
  assert.match(genuiBuildSource, /fairy-map-runtime\.js/);
  assert.match(genuiBuildSource, /scrollZoom:!1,dragRotate/);
  assert.match(genuiBuildSource, /fairy-skin\/maplibre\.js/);
});
await test('Conversation map card data feeds the sidebar map without coordinate noise', () => {
  const context = hostContext({});
  const coord = source.match(/const FAIRY_MAP_COORD = .*;/)[0];
  const code = between('    function fairyMapButtonData(button) {', '    function installMapNavLinks()');
  vm.runInContext(coord + '\n' + code + '\nglobalThis.parseCard = fairyMapCardData;', context);
  const span = (text) => ({ textContent: text });
  const button = (texts, pressed = false) => ({
    querySelectorAll: () => texts.map(span),
    getAttribute: (name) => (name === 'aria-pressed' && pressed ? 'true' : null),
  });
  const first = button(['外滩', '中山东一路', '121.490000,31.240000'], true);
  const second = button(['豫园', '121.492000,31.227000']);
  const section = {
    querySelectorAll: (selector) => (selector === 'ul button' ? [first, second] : []),
    querySelector: (selector) => (selector === 'ul button[aria-pressed="true"]' ? first : null),
  };
  const card = context.parseCard(section);
  assert.equal(card.locations.length, 2, 'every location button becomes a sidebar location');
  assert.deepEqual(Array.from(card.locations[0].coordinates), [121.49, 31.24]);
  assert.equal(card.locations[0].description, '中山东一路');
  assert.equal(card.locations[1].description, '', 'a two-span row has no description');
  assert.equal(card.selectedIndex, 0, 'the pressed card row stays selected');
});
await test('Balance lists available providers; no off slot, tooltip or persistence', () => {
  assert.doesNotMatch(source, /BALANCE_CYCLE|BALANCE_KEY|balanceProvider|balanceTitle|readBalanceProvider/);
  // Startup asks the host which credentials exist, with no provider argument.
  assert.match(source, /window\.fetch\('\/fairy-skin\/balance', \{ credentials: 'same-origin', cache: 'no-store' \}\)/);
  assert.match(source, /data\.ok === true && Array\.isArray\(data\.providers\)/);
  assert.match(source, /entry\.id === id && entry\.available === true/);
  // One provider is fixed; two providers only switch when clicked.
  assert.match(source, /const switchable = providers\.length > 1/);
  assert.match(source, /if \(!switchable\) return/);
  // Loading and failure are distinguishable; failure never paints dots.
  assert.match(source, /failed \? '—' : \(loading \|\| !value\) \? '···'/);
  // No hover title remains in the balance button, and its text no longer
  // depends on a footer-label setting.
  const balance = between('    function FairyBalanceAction()', '    function FairyFooterBalanceAction');
  assert.doesNotMatch(balance, /title:|footerLabel/);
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
  assert.match(css, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \[data-fairy-composer\]\[data-fairy-send-mode="native"\] \.GRgSLq_primary \{ display: inline-flex !important; \}/);
  assert.match(css, /\[data-fairy-send-mode="fairy"\] \.GRgSLq_primary \{ display: none !important; \}/);
  // The proxy must occupy the native send slot, not the old fixed 232px that
  // overlapped the right-slot button on every common wing width.
  assert.match(css, /\[data-fairy-send-mode="fairy"\] \.fairy-send \{[\s\S]{0,600}right: calc\(var\(--fairy-wing-r\) \+ 12px\) !important;/);
  assert.doesNotMatch(css, /\.fairy-send \{[^}]*right: 232px/);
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
await test('Sidebar scrolls as one list: the tree grows into the sidebar viewport', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  // The host stacks two scrollers and its scroll-state query hides the inner
  // one while the outer can still scroll, so a touch drag latched on the outer
  // and stopped once the plugin bar was gone. The tree must expand instead.
  assert.match(css, /\.wtg9ga_root:not\(\.wtg9ga_collapsed\) \.GAkraW_root \{\s*max-height: none !important; height: auto !important; flex: 0 0 auto !important;/);
  assert.match(css, /\.wtg9ga_root:not\(\.wtg9ga_collapsed\) \.GAkraW_listArea,[\s\S]{0,220}\.GAkraW_list \{\s*overflow: visible !important;/);
  // Only the tree may stop scrolling; the sidebar viewport must stay the scroller.
  assert.doesNotMatch(css, /\.wtg9ga_scrollArea \{[^}]*overflow: hidden !important/);
  assert.doesNotMatch(css, /\.GAkraW_listArea \{[^}]*overflow: hidden !important/);
});
await test('Sidebar overscroll never chains into a page refresh', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  // A fixed-height shell has no document scroll to chain into: past either end
  // the gesture must stop at the sidebar instead of reloading the page.
  assert.match(css, /html\[data-fairy-skin="on"\] \.wtg9ga_scrollArea,\s*html\[data-fairy-skin="on"\] \.GAkraW_listArea \{ overscroll-behavior-y: contain; \}/);
  assert.match(css, /html\[data-fairy-skin="on"\],\s*html\[data-fairy-skin="on"\] body \{ overscroll-behavior-y: none; \}/);
});
await test('Kernel boot page paints as Fairy before any client bundle runs', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  // The host serves this sheet from <head>: the boot card, the canvas behind it
  // and the wordmark must already be Fairy, otherwise the first two seconds are
  // "stock HARNESS, then the skin covers it".
  assert.match(css, /html\[data-fairy-skin="on"\] \{ background: #060d18; \}/);
  assert.match(css, /html\[data-fairy-skin="on"\]\[data-fairy-theme="light"\] \{ background: #eaf0f6; \}/);
  assert.match(css, /\[data-dsh-boot\] > \* > :first-child::after \{\s*content: 'FAIRY';/);
  assert.match(css, /\[data-dsh-boot\] \{[^}]*--dsw-alias-brand-primary: #5ad0ff;/);
  assert.match(css, /\[data-dsh-boot\] \{[^}]*--dsw-alias-brand-primary: #0a72ab;/);
  // The takeover must not hide boot failures behind the wordmark swap.
  assert.doesNotMatch(css, /\[data-dsh-boot\][^{]*\{[^}]*display: none/);
});
await test('Host-owned composer placeholder is never rewritten (React slot anchor)', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  // The placeholder div is React output whose only child is
  // span[data-slot="conversation.input.placeholder"]. Overwriting textContent
  // removed that span, and the next composer commit threw removeChild
  // NotFoundError, freezing the slot error boundary and unmounting the whole
  // composer (input + STOP) until reload. Copy goes through an attribute and CSS.
  const write = source.slice(source.indexOf("const placeholder = card.querySelector('[data-composer-placeholder], '"),
    source.indexOf("const placeholder = card.querySelector('[data-composer-placeholder], '") + 900);
  assert.doesNotMatch(write, /placeholder\.(textContent|innerHTML|append|appendChild|replaceChildren)/);
  assert.match(write, /setAttrIf\(placeholder, 'data-fairy-ph', placeholderText\)/);
  // The container hides every child (element span or bare text node) and
  // ::before opts itself back in. A universal `> *` rightmost selector would
  // be tested against every element on the page; visibility inherits, so the
  // parent carries it instead.
  assert.match(css, /:is\(\[data-composer-placeholder\], \.GRgSLq_placeholder\) \{\s*visibility: hidden !important;/);
  assert.match(css, /:is\(\[data-composer-placeholder\], \.GRgSLq_placeholder\)::before \{\s*visibility: visible;[^}]*content: attr\(data-fairy-ph\)/);
  // The host writes its native copy as a bare text node when no slot injector
  // exists (new-chat hero / plain composer). Hiding the container covers that
  // text node too, while ::before keeps its own explicit colour. Without this
  // the two strings overlap pixel-for-pixel.
  assert.match(css, /:is\(\[data-composer-placeholder\], \.GRgSLq_placeholder\) \{[^}]*color: transparent !important;/);
  assert.match(css, /:is\(\[data-composer-placeholder\], \.GRgSLq_placeholder\)::before \{[^}]*color: var\(--fairy-text-3\);/);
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
  assert.match(source, /const composerCardNode = passComposerCard;/);
  assert.match(source, /const passComposerCard = \(\) => \{/);
  assert.match(source, /beginCardPass\(\);/);
  assert.match(source, /endCardPass\(\);/);
  assert.match(source, /const card = composerCardNode\(\);/);
  assert.doesNotMatch(source, /const card = q\('\[data-composer-card\]'\);/);
});
await test('Composer width defaults to the conversation column; full mode is gapless', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(source, /composerWidth: Object\.freeze\(\['match', 'full'\]\)/);
  assert.match(source, /composerWidth: SETTING_ENUMS\.composerWidth\[0\]/);
  assert.match(source, /setAttrIf\(ROOT, 'data-fairy-composer-width', settings\.composerWidth === 'full' \? 'full' : 'match'\)/);
  assert.match(css, /:not\(\[data-fairy-composer-width="full"\]\) \[data-fairy-composer\] \{[\s\S]{0,120}max-width: var\(--dsh-chat-content-width\)/);
  assert.match(css, /\[data-fairy-composer-width="full"\] \[data-fairy-composer\] \{[\s\S]{0,180}max-width: none/);
  // Full means full up to the panel edge: the scrollport keeps its end reserve
  // for the transcript, so the composer stack itself must be widened by it.
  // A margin cannot do this: the stack carries an explicit width, and a
  // negative margin only shrinks its outer box, leaving the card narrow.
  assert.match(css, /--fairy-end-inset: var\(--dsh-chat-end-inset, 0px\)/);
  assert.match(css, /width: calc\(100% \+ var\(--fairy-end-inset, 0px\)\) !important/);
  // Third-party hero injections land in the row, so the row shares the
  // composer's width axis; otherwise the git chip sits at the window edge.
  assert.match(css, /\.an3WzG_heroWorkspaceRow \{[\s\S]{0,160}width: var\(--dsh-chat-content-width\)/);
  assert.match(hostSource, /composerWidth: \{ kind: 'oneOf', values: SETTING_ENUMS\.composerWidth, fallback: SETTING_ENUMS\.composerWidth\[0\] \}/);
});
await test('Settings and map defaults are declared once', () => {
  const shared = fs.readFileSync(path.join(root, 'lib/shared/settings.js'), 'utf8');
  const mapConfig = fs.readFileSync(path.join(root, 'lib/map-engine/config.js'), 'utf8');
  const shell = fs.readFileSync(path.join(root, 'src/client/parts/10-shell.js'), 'utf8');
  assert.match(shared, /export const SETTING_ENUMS/);
  assert.match(shared, /export const MAP_DEFAULTS/);
  assert.match(shared, /export const DEFAULT_SETTINGS/);
  assert.match(hostSource, /from '\.\/shared\/settings\.js'/);
  assert.match(mapConfig, /from '\.\.\/shared\/settings\.js'/);
  assert.doesNotMatch(shell, /const DEFAULT_SETTINGS = \{/, 'the client mirror lives in the shared module');
  assert.match(source, /mapTimeoutMs: MAP_DEFAULTS\.timeoutMs/, 'the inlined client sees the same map defaults');
  assert.match(source, /chatWidth: SETTING_ENUMS\.chatWidth\[0\]/);
});
await test('Visible primary composer wins over hidden and embedded cards', () => {
  const code = between('    let cardPassToken = 0;', '    const readCurrentModel')
    + '\nglobalThis.fn = findComposerCard; globalThis.visibleId = findVisibleConversationId;';
  const rect = { width: 320, height: 80, top: 20, bottom: 100, left: 10, right: 330 };
  const zero = { width: 0, height: 0, top: 0, bottom: 0, left: 0, right: 0 };
  const mainPanelSelector = `${hostSelector('mP3x-q_mainPanel')}, [data-composer-seat]`;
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
      if (selector === mainPanelSelector) return opts.primary === false ? null : {};
      return null;
    },
  });
  let cards = [];
  let sessions = [];
  const c = hostContext({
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
  const structure = between('      const syncComposerStructure =', '      // Values are written only');
  // The column layout is decided before decoration, and the gate opens only
  // after the card is marked, so the first visible frame is the final one.
  assert.ok(structure.indexOf('data-fairy-compact') < structure.indexOf('ensureWings(card)'), 'compact decided before decoration');
  assert.ok(structure.indexOf('revealGate()') > structure.indexOf('ensureWings(card)'), 'gate opens after decoration');
  assert.match(structure, /card\.setAttribute\(COMPOSER_ATTR, ''\);\s*\n\s*revealGate\(\);/);
  assert.match(structure, /try \{\s*ensureWings\(card\);\s*\} catch \(error\) \{[\s\S]{0,180}return;/);
  assert.match(source, /const currentCard = ensureComposerCard\(\);\s*\n\s*if \(currentCard !== composerCard\) \{[\s\S]{0,320}syncComposerStructure\(\);/);
  assert.match(source, /\(heartbeatTick % 5 === 0 && composerCardNode\(\) !== composerCard\)\s*\n\s*\|\| !composerCard/);
  const cleanup = source.slice(source.indexOf('      // disposal'));
  assert.match(cleanup, /ROOT\.removeAttribute\('data-fairy-skin'\)/);
  assert.match(cleanup, /ROOT\.removeAttribute\('data-fairy-ready'\)/);
});
await test('Composer boot gate is idempotent: no one-shot deadline can leave it shut', () => {
  // A single setTimeout(delay) that only fires once cannot express "reveal the
  // composer whenever it eventually mounts". The card can appear well after
  // any fixed deadline (slow phone load, restored session, route change), and
  // when it did the gate never opened: invisible composer, no STOP button.
  assert.match(source, /const revealGate = \(\) => \{\s*if \(ROOT\.hasAttribute\('data-fairy-ready'\)\) return true;/);
  assert.match(source, /      revealGate\(\);\n      \/\/ Safety net only[\s\S]{0,260}const gateWatchdog/);
  assert.match(source, /new MutationObserver\(\(\) => \{ if \(revealGate\(\)\) dropGateObserver\(\); \}\)/);
  assert.match(source, /if \(left\.isConnected && right\.isConnected\) revealGate\(\);/);
  assert.doesNotMatch(source, /const gateFallback = window\.setTimeout\(revealGate, /);
  // ...but a mounted card must never stay hidden if decoration keeps failing.
  assert.match(source, /const gateWatchdog = window\.setTimeout\(\(\) => \{/);
  // The probe must accept a card that is hidden only by this gate, or
  // decoration (and the marker that opens it) can never run.
  assert.match(source, /const bootGated = typeof node\.hasAttribute === 'function'/);
  assert.match(source, /node\.hasAttribute\('data-composer-card'\) && !ROOT\.hasAttribute\('data-fairy-ready'\)/);
});
await test('Conversation phase changes re-select the composer without waiting for heartbeat', () => {
  const observerStart = source.indexOf('      const observer = new MutationObserver((records) => {\n        let structural');
  const observerEnd = source.indexOf('      observer.observe(document.body', observerStart);
  const observer = source.slice(observerStart, observerEnd);
  assert.match(observer, /record\.attributeName === 'data-phase' \|\| record\.attributeName === 'data-content-phase'/);
  assert.match(observer, /target\.matches\(`\$\{hostSelector\('mP3x-q_mainPanel'\)\}, \[data-composer-seat\], \[data-conversation-session\]`\)/);
  assert.doesNotMatch(observer, /target\.closest\??\.\(/,
    'message phases inside a conversation must not rebuild its composer');
  assert.match(observer, /if \(structural\) queueStructure\(\);/);
});
await test('IME lift measures the signed composer gap to the visual viewport bottom', () => {
  const code = pointerHelpers + between('      const syncViewport =', '      syncViewport();')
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
    const c = hostContext({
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
  assert.match(css, /\[data-fairy-keyboard\] \.an3WzG_composerStack \{ padding-bottom: 0 !important; \}/);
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
  assert.match(css, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \.an3WzG_composerSeat \{[\s\S]{0,120}padding-left: 0 !important; padding-right: 0 !important;/);
  assert.match(css, /html\[data-fairy-surface="hero"\] \.an3WzG_composerStack \{ padding: 0 !important; \}/);
  assert.match(css, /html\[data-fairy-surface="hero"\] \.an3WzG_composerSeat \{ padding: 0 !important; \}/);
  assert.match(css, /canonical bottom rule[\s\S]{0,420}\[data-fairy-composer\] \{\s*padding-bottom: 0 !important;\s*margin-bottom: 0 !important;/);
  assert.doesNotMatch(css, /\.an3WzG_composerStack \{ padding: 0 12px/);
  assert.doesNotMatch(css, /\.an3WzG_composerSeat \{ padding: 0 12px/);
  assert.doesNotMatch(css, /\[data-fairy-composer\] \{ margin-bottom: [1-9]/);
  assert.doesNotMatch(css, /\.an3WzG_composerSeat \{\s*padding-bottom: max\(/);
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
await test('Mode chip follows DSH preset sources, not a stale cache', () => {
  const block = between("        // DSH names the Session's preset in three places", '        const perm =');
  assert.match(block, /const seatName = \(node\) =>/);
  assert.match(block, /hostSelector\('m2hUqa_seatLabel'\)/);
  assert.match(block, /hostSelector\('SVAs4q_label'\)/);
  assert.match(block, /projectionValue\(activeSessionId\(\), 'agentPreset'\)/);
  assert.match(block, /PRESET_NAMES\[presetId\] \|\| presetId/);
  assert.doesNotMatch(block, /localStorage/);
  assert.doesNotMatch(block, /cachedModeLabel/);
  assert.match(source, /const PRESET_NAMES = \{ standard: '标准模式', ptc: 'PTC 模式', chat: '聊天模式', cordis: '创造模式', minimal: '极简模式' \};/);
  assert.match(source, /'PTC mode': 'PTC 模式'/);
  assert.match(hostSelector('OD4Lwa_seat'), /\.OD4Lwa_seat/);
  assert.match(hostSelector('SVAs4q_label'), /\.SVAs4q_label/);
  // The composer's own seat wins; a clipped hero chip is still clickable.
  const open = between('      const openModeMenu = (anchor) => {', '      const openPermissionMenu');
  assert.match(open, /seats\.find\(\(node\) => node\.closest\('\[data-fairy-composer\]'\)\) \|\| seats\[0\]/);
  assert.match(block, /ROOT\.getAttribute\('data-fairy-surface'\) === 'hero' \? heroSeat : null/);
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
  assert.match(block, /const allColumns = \[\.\.\.document\.querySelectorAll\(hostSelector\('V4vHZW_column'\)\)\];/);
  assert.match(block, /const columns = allColumns\.filter\(\(node\) => visible\(node\) && !isEmbeddedConversation\(node\)\);/);
  assert.match(source, /const isEmbeddedConversation = \(node\) => \{/);
  assert.match(source, /node\.closest\('\[data-sidebar-chat\]'\)\) return true;/);
  assert.match(source, /body\?\.getAttribute\('data-conversation-variant'\) === 'embedded'/);
  assert.match(block, /isEmbeddedConversation\(col\)\) \{\s*clearWidthOverride\(body, col\);/);
  assert.match(source, /!node\.isConnected \|\| isEmbeddedConversation\(node\)\) continue;/);
  assert.match(block, /rect\.right > 0 && rect\.left < window\.innerWidth/);
  assert.match(block, /rect\.bottom > 0 && rect\.top < window\.innerHeight/);
  assert.match(block, /node\.closest\('\[data-conversation-session\]'\)\?\.getAttribute\('data-conversation-session'\) === sessionId/);
  assert.match(block, /setAttrIf\(col, 'data-fairy-chat-column', ''\)/);
  assert.match(block, /other\.querySelectorAll\('\.fairy-chat-resizer'\)\.forEach\(\(node\) => node\.remove\(\)\)/);
  assert.match(block, /chatWidthBody = col\.closest\('\[data-conversation-content\]'\);/);
  // The duplicate column observer was removed: the shell observer already
  // treats V4vHZW_column as a structural boundary.
  assert.doesNotMatch(block, /chatWidthDomObserver/);
  assert.match(source, /shellBoundaries = `\[data-composer-card\], \[data-composer-seat\], \$\{hostSelector\('mP3x-q_mainPanel'\)\}, \$\{hostSelector\('wtg9ga_root'\)\}, \[data-sidebar-right-panel\], \$\{hostSelector\('V4vHZW_column'\)\}/);
  assert.match(source, /if \(chatWidthColumn && \(!chatWidthColumn\.isConnected \|\| !chatWidthBody\?\.isConnected\)\) ensureChatResizer\(\);/);
  assert.match(source, /const onInput = queueComposerInput;/);
  assert.match(source, /if \(structural \|\| relevant\) \{ pendingValues = true; surfaceDirty = true; \}/);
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
  const button = makeElement('send', ['button', '.GRgSLq_primary', '.fairy-send', '[data-composer-card]']);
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
  const context = hostContext({ document, window, track: (fn) => cleanups.push(fn), getComputedStyle: () => ({ display: 'flex', visibility: 'visible' }) });
  const block = between('      // Touch must not open the IME', '      // Decorated rows');
  // afterSendKey reads the composer through the real helper; include it
  // instead of stubbing a second copy.
  const composerHelpers = between('      const composerInputText =', '      installSettingsSync(ctx);');
  vm.runInContext(composerHelpers + pointerHelpers + block + '\nglobalThis.api = { markInteraction, composerFocusGuard, releaseComposerFocus, suppressFocusAfterSend, afterSendClick, afterSendKey, closeIdleComposerFocus, beginCommandFocus, hasFreshInputGesture, cancelPendingEnter, get granted() { return userInteracted; } };', context);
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
await test('Recall offers remove only while the prompt is still a pending occurrence', () => {
  // The Host's inbox projection has two pending seats: next-turn (queued) and
  // next-step (steering). A recall that watches only next-turn misses every
  // steering prompt, which is the common case on this profile.
  assert.match(source, /value\['next-turn'\]/);
  assert.match(source, /value\['next-step'\]/);
  assert.match(source, /binding\.session\.updateQueue\(row\.id, \{ kind: 'remove' \}\)/);
  // The row disappearing is the only deadline: a steering prompt can wait
  // through a long tool call, so a fixed 6s timeout must not remove the offer.
  assert.doesNotMatch(source, /setTimeout\(hideRecall, 6000\)/);
  // The action rides the message action row next to Copy: the pending bubble
  // and its clock-start actions row are the anchor, not floating geometry.
  assert.match(source, /querySelectorAll\('\[data-pending-steering\], \[data-submission-echo\]'\)/);
  assert.match(source, /querySelector\('\[data-clock="start"\]'\)/);
  assert.match(source, /const recallMatch = \(rows, text\) =>/);
  // Visibility is derived from the Host inbox alone: no per-tab seen
  // baseline (which offered recall only on the device that sent the message)
  // and no viewport maths that each device would have to re-solve.
  const recall = between('      const recallFlow =', '      const queueRecallProbe =');
  assert.ok(recall.length > 0, 'recall block located');
  assert.doesNotMatch(recall, /recallSeen/);
  assert.doesNotMatch(recall, /getBoundingClientRect/);
  // Rows with image/file blocks are not offered: removing them would drop
  // durable attachments this affordance cannot restore.
  assert.match(source, /!payload\.hasAttachment/);
  // Sending while a turn runs puts the native primary into STOP; that click
  // must not arm a recall.
  assert.match(source, /!ROOT\.hasAttribute\('data-fairy-running'\)/);
  // A successful recall restores the text only into an empty composer.
  assert.match(source, /text && !readComposerText\(\)\.trim\(\)/);
  assert.match(fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8'), /\.fairy-recall\b/);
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
  const context = hostContext({
    window, readComposerText, writeComposerText,
    Promise, String, Error,
  });
  const flatTextHelper = between('      const flatText =', '      installSettingsSync(ctx);');
  vm.runInContext(flatTextHelper + verified + '\nglobalThis.api = { hostDraftWriter, writeComposerTextVerified };', context);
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
  assert.match(hostSource, /mapProvider: \{ kind: 'oneOf', values: SETTING_ENUMS\.mapProvider, fallback: MAP_DEFAULTS\.provider \}/);
  assert.doesNotMatch(hostSource, /settings\.installSection/);
  assert.doesNotMatch(hostSource, /dsh-map-tools\/staticmap/);
  assert.match(source, /function FairyMapConfig\(/);
  // One connection card: the selected provider owns the single Key field, and
  // clearing sends that provider's flag instead of always clearAmapKey.
  assert.match(source, /type: 'password', value,/);
  assert.match(source, /keyRow\('高德 Web 服务 Key', amapKey/);
  assert.match(source, /keyRow\('腾讯位置服务 Key', tencentKey/);
  // The Host compiles tool schemas at definition time and rejects any object
  // without an explicit additionalProperties, which would silently unregister
  // all four fairy_map_* tools instead of failing loudly.
  const mapTools = fs.readFileSync(path.join(root, 'lib/map-engine/tools/consolidated.js'), 'utf8');
  assert.match(mapTools, /data: \{ type: 'object', additionalProperties: true \}/);
  assert.match(source, /\[provider === 'tencent' \? 'clearTencentKey' : 'clearAmapKey'\]: true/);
  assert.doesNotMatch(source, /localStorage\.setItem\(SETTINGS_KEY, JSON\.stringify\(\{[^}]*amapKey/);
  const skill = fs.readFileSync(path.join(root, 'lib/fairy-map-skill.md'), 'utf8');
  assert.match(skill, /fairy_map_route/);
  assert.match(skill, /includeGeometry:true/);
  assert.match(skill, /不生成\s+dsh-map-tools 的固定 RouteCard/);
  // Detail docs are separate skills: the core file must stay small enough to load
  // on every map task, and must route to them instead of inlining their content.
  assert.ok(skill.length < 8000, `core map skill stays slim (${skill.length} chars)`);
  // Detail docs are plain reference markdown under fairy-map/, resolved from the
  // skill's resourceBase; travel planning routes to its own checklist document.
  for (const detail of ['amap', 'tencent', 'export', 'util', 'travel-plan']) {
    const file = path.join(root, 'lib', 'fairy-map', `${detail}.md`);
    assert.ok(fs.existsSync(file), `reference doc fairy-map/${detail}.md ships`);
    assert.match(skill, new RegExp(`fairy-map/${detail}`), `core skill routes to ${detail}`);
  }
  assert.match(skill, /13 项验收单/, 'travel planning routes through the acceptance checklist');
  assert.match(genuiBridgeSource, /travel-plan\.md/);
  // The diagram analysis skill ships with the plugin, stays model-invocable so a
  // subagent can load it without the user typing a command, and must keep the
  // validate-before-emitting rule that the dsh-ui fence protocol depends on.
  const diagramSkill = fs.readFileSync(path.join(root, 'skills/fairy-diagram/SKILL.md'), 'utf8');
  assert.match(diagramSkill, /^---\nname: fairy-diagram\n/mu);
  assert.match(diagramSkill, /validate_dsh_ui/);
  assert.match(diagramSkill, /≤ 12 个节点/);
  assert.match(genuiBridgeSource, /FAIRY_DIAGRAM_SKILL_FILE/);
  assert.match(genuiBridgeSource, /loadSkill\(FAIRY_DIAGRAM_SKILL_FILE, 'fairy-diagram'\)/);
});
await test('GenUI client disposer and optional service gates are correct', () => {
  assert.match(source, /applyGenui = \(module\) => \{[\s\S]{0,400}disposeGenui = module\.apply\(ctx\)/);
  assert.match(source, /ctx\.effect\(\(\) => dispose, 'fairy-skin: genui client'\)/);
  // The vendored GenUI module still declares its own slot/session injection.
  assert.match(builtGenuiSource, /n\.inject=\[`slots`,`sessions`\]/);
  assert.doesNotMatch(builtGenuiSource, /n\.inject=\[[^\]]*remote\.agentTeams/);
});
await test('GenUI host is vendored and panel contract is inline-only', () => {
  assert.doesNotMatch(genuiBridgeSource, /GENUI_PACKAGE|loadGenuiModule|require\.resolve/);
  assert.match(genuiBridgeSource, /from '\.\/genui-host\.js'/);
  assert.match(genuiBuildSource, /panelRenderOld/);
  assert.match(genuiBuildSource, /sidechatPanelSkipOld/);
  // GenUI uses the Host's ReactDOM instance; the unused vendored ReactDOM 18
  // module is pruned rather than shipped as unreachable bundle weight.
  assert.match(genuiBuildSource, /reactDomModuleStart/);
  assert.match(genuiBuildSource, /reactDomModuleEnd/);
  assert.match(builtGenuiSource, /ps=u\(\(t=>\{t\.exports=e\("react-dom"\);return\}\)\),ms=/);
  assert.doesNotMatch(builtGenuiSource, /@license React\s+\* react-dom\.production\.min\.js/);
  assert.match(builtGenuiSource, /function dS\(e,t,n\)\{let r=lS\(e,n\);return r===null\?null:uS\(t,n,r\)\}/);
  assert.doesNotMatch(builtGenuiSource, /if\(l===null\|\|l\.panel===!0\)continue;/);
  // The lazy chunk is loaded by the skin only when a conversation is visible;
  // the boot bundle no longer registers the GenUI module itself.
  assert.match(builtGenuiSource, /chunk: 'client\.genui\.js'/);
  assert.doesNotMatch(builtClientSource, /id:`@changfenhuang\/dsh-genui`/);
  assert.match(builtClientSource, /require\.async\('\.\/client\.genui\.js'\)/);
  const skill = fs.readFileSync(path.join(root, 'vendor/genui/SKILL.md'), 'utf8');
  assert.match(skill, /通道有两条/);
  assert.match(skill, /不要设置 `panel` 或 `append`/);
  assert.match(skill, /render_ui/);
  // `choices` must never render selectable rows without a send button: the
  // client falls back to a default label whenever `action` exists, and the
  // model-facing skill copy spells the pairing rule out.
  assert.match(genuiBuildSource, /choicesButtonOld/);
  assert.match(builtGenuiSource, /!c&&\(e\.submit!==void 0&&e\.submit!==``\|\|!l\)&&\(0,_\.jsx\)\(`button`/);
  assert.match(builtGenuiSource, /"block\.choices\.send":`发送`/);
  assert.match(builtGenuiSource, /"block\.choices\.send":`Send`/);
  // Action messages carry only the choice: no `[genui-action] id` prefix and no
  // instruction sentence. The button payload is exactly its label; forms fall
  // back to the payload JSON, and a payload-less action sends its id.
  assert.match(genuiBuildSource, /genuiActionSendOld/);
  assert.match(builtGenuiSource, /"action\.inline":`\{payload\}`/);
  assert.doesNotMatch(builtGenuiSource, /用户刚刚在界面中触发了动作/);
  assert.match(builtGenuiSource, /r\.type===`button`&&typeof r\.label==`string`/);
  // A submitted form replies with a readable summary, not the raw payload.
  assert.match(genuiBuildSource, /genuiSubmitPayloadOld/);
  assert.match(builtGenuiSource, /r\.type===`submit`&&typeof r\.summary===`string`/);
  assert.match(builtGenuiSource, /summary:p\.flatMap\(q=>\{/);
  // The stock fence stays visible until the replacement root has committed;
  // otherwise async React work leaves blank holes in long conversations.
  assert.match(genuiBuildSource, /genuiRevealHelper/);
  assert.match(builtGenuiSource, /function fairyRevealFence\(e,t\)\{/);
  assert.match(builtGenuiSource, /fairyRevealFence\(e,p\)/);
  assert.match(builtGenuiSource, /fairyRevealFence\(t,e\.container\)/);
  assert.doesNotMatch(builtGenuiSource, /e\.style\.display=`none`,e\.setAttribute\(TT,``\),r\.set\(e,/);
  const genuiSkillPatched = fs.readFileSync(path.join(root, 'lib/genui-SKILL.md'), 'utf8');
  assert.match(genuiSkillPatched, /`submit`（提交按钮文案）与 `action` 必须成对给出/);
  const genuiHostPatched = fs.readFileSync(path.join(root, 'lib/genui-host.js'), 'utf8');
  assert.match(genuiHostPatched, /resolve\(moduleDirectory, "genui-SKILL\.md"\)/);
});
await test('Left-slot plugin chips wear a Fairy shell without losing their state', () => {
  // 记忆开关 / 自动回复 register into `conversation.input.left`. Their state is
  // carried by their own colours (`data-state="on"` tint, inline dot colour), so
  // the Fairy chip shell is applied to the occupant wrapper and the inner button
  // is only normalised — never repainted, or the state disappears.
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.match(css, /\[data-slot="conversation\.input\.left"\] > \* \{[\s\S]{0,400}border-radius: 7px !important; border: 1px solid var\(--fairy-line-2\) !important;/);
  const buttonRules = [...css.matchAll(/\[data-slot="conversation\.input\.left"\] > \[data-slot-item\] > button[^{]*\{([^}]*)\}/g)]
    .map((m) => m[1])
    // Only the chip normalisation rule — phone blocks also mention this button
    // and must keep their own sizing declarations.
    .filter((body) => body.includes('border: 0 !important'));
  assert.ok(buttonRules.length > 0, 'left-slot inner button rules exist');
  for (const body of buttonRules) {
    assert.doesNotMatch(body, /background\s*:/, 'inner button background belongs to the plugin');
    assert.match(body, /color: inherit !important;/, 'inner button inherits the shell colour');
  }
  // alpha.2+ wraps every list entry in `[data-slot-item]`; a `> div` rule now
  // addresses that wrapper and silently strips the shell (border/fill) the
  // chip is supposed to wear. Keep the strip off the wrapper.
  assert.doesNotMatch(css, /data-slot="conversation\.input\.left"\] > div/);
  // Composite widgets (armory's quick menu = chip + trigger) keep their own
  // width; squashing the container to 28px stacked the two on top of each other.
  assert.match(css, /\.dsh-mcp-quick \{ width: auto !important; height: 28px !important; \}/);
  assert.doesNotMatch(css, /\.dsh-mcp-quick,\s*\nhtml\[data-fairy-skin="on"\] \.dsh-mcp-quick-trigger \{ width: 28px/);
  // The right cluster is Fairy's own action seat, so stripping its frame stays.
  assert.match(css, /\[data-slot="conversation\.input\.right"\] > \[data-slot-item\] > button \{\n  border: 0 !important; background: transparent !important;/);
});

await test('Host voice-input seat keeps both states and hides the tool row while recording', () => {
  // The mic lives in `conversation.input.activity`; Fairy only places the Host
  // seat. The Host hides the tool row and `standardControls` with `hidden`, and
  // `display: grid !important` would defeat that, so both need an explicit rule.
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  // Fixed arithmetic anchor: no post-paint measurement may move the seat.
  assert.doesNotMatch(source, /measureMicSeat|--fairy-actions-right/);
  // The seat's anchor must not assume the right cluster's width: armory's quick
  // invoke doubled that cluster (28 -> 62px) and the old `+ 84px` seat landed on
  // top of it. Rail order is [right cluster][mic][send], so the mic is pinned at
  // +50 and the cluster at +86; the cluster grows leftwards, away from the mic.
  assert.match(css, /\[data-slot="conversation\.input\.right"\] \{[\s\S]{0,200}right: calc\(var\(--fairy-wing-r\) \+ 86px\) !important;/);
  assert.match(css, /\.GRgSLq_activity \{[\s\S]{0,700}right: calc\(var\(--fairy-wing-r\) \+ 50px\) !important;/);
  // An empty plugin wrapper must not be painted as a chip (2px border-only bar).
  assert.match(css, /\[data-slot="conversation\.input\.left"\] > :empty,\nhtml\[data-fairy-skin="on"\] \[data-fairy-composer\] \[data-slot="conversation\.input\.right"\] > :empty \{\n  display: contents !important;/);
  // The compact seat must not transition its geometry (it trailed every resize).
  assert.match(css, /\.GRgSLq_activity \{\n  transition: opacity \.12s ease !important;/);
  assert.doesNotMatch(css, /\.GRgSLq_activity,\nhtml\[data-fairy-skin="on"\] \[data-fairy-composer\] \.GRgSLq_activityExpanded \{\n  transition: right/);
  assert.doesNotMatch(builtClientSource, /fairy-plugin-actions/);
  // The Host's own mic seat must stay visible in both states; hiding the
  // compact wrapper (`display:none`) is what removed voice input before.
  assert.match(css, /\[data-fairy-composer\] \.GRgSLq_activity \{[\s\S]{0,400}display: flex !important;/);
  assert.match(css, /\[data-fairy-composer\] \.GRgSLq_activityExpanded \{[\s\S]{0,400}left: calc\(var\(--fairy-wing-l\) \+ 12px\) !important;/);
  assert.match(css, /\[data-fairy-composer\] \.GRgSLq_tools\[hidden\]/);
  assert.match(css, /\[data-fairy-composer\] \.GRgSLq_standardControls\[hidden\] \{ display: none !important; \}/);
  assert.doesNotMatch(css, /\.GRgSLq_activity \{ display: none !important; \}/);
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
  const context = hostContext({ Date });
  vm.runInContext(code + '\nglobalThis.fns = { fairyTodoProjects, fairyProjectTodos, fairyValidDate };', context);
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

await test('Home project board renders only projects that own todo rows', () => {
  const code = between('function fairyPathBasename', '/**\n     * One composer');
  const context = hostContext({ Date });
  vm.runInContext(code + '\nglobalThis.fns = { fairyTodoProjects };', context);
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
  // The panel is driven by todo rows, not by percentage: 0%/100% both count.
  assert.deepEqual(Array.from(context.fns.fairyTodoProjects(data), (item) => item.project), ['zero', 'active', 'done', 'invalid']);
  // Only projects that own a todo line earn a panel; the session column then
  // spans the full row when no project panel exists.
  assert.match(source, /const ongoingProjects = projectsInfo/);
  assert.match(source, /info\.todosTotal > 0 && info\.todosDone < info\.todosTotal/);
  assert.match(source, /const pane = ongoingProjects\.find/);
  assert.match(source, /item\.origin === 'agent'/);
  assert.match(source, /className: 'fairy-home-agent'/);
});

await test('Home never drops a running/unread live Session behind the scan cache', () => {
  // A new conversation can be created and finish inside the 5-minute scan
  // window; the cached rows alone would omit it.
  assert.match(homeSource, /async function overlayLiveSessions/);
  assert.match(homeSource, /await overlayLiveSessions\(ctx, scan\)/);
  assert.match(homeSource, /if \(!existing && !running && !recent\) return/);
  // Appended bytes are the unread signal; a touched but unmodified log is not.
  // The rule lives in the shared module both realms execute.
  const sharedCursorSource = fs.readFileSync(path.join(root, 'lib/shared/read-cursor.js'), 'utf8');
  assert.match(sharedCursorSource, /return logSize > cursorSize/);
  assert.match(sharedCursorSource, /cursorSize <= 0/);
  assert.match(homeSource, /from '\.\/shared\/read-cursor\.js'/);
  // The client acknowledges the conversation it is watching, so it cannot
  // resurface as unread after the owner leaves Home.
  assert.match(source, /const ackLiveRead = async \(force = false\) =>/);
  assert.match(source, /session-version\?id=/);
  assert.match(source, /op: 'seen', sessionId, version/);
  assert.match(source, /ackLiveRead\(\)/);
  assert.match(source, /ackLiveRead\(true\)/);
});

await test('Home refreshes a stale scan automatically instead of showing an expired banner', () => {
  assert.match(homeSource, /function scanStale\(\)/);
  assert.match(homeSource, /lastScanFailedAt > scanCache\.at/);
  assert.match(homeSource, /data\.stale = scanStale\(\)/);
  assert.match(source, /scheduleStaleRetry\(next\.stale === true\)/);
  // The owner asked for the data, not a warning they cannot act on: no banner.
  assert.doesNotMatch(source, /fairy-home-stale/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8'), /\.fairy-home-stale/);
  // Execute the scheduler: stale backs off and asks again, fresh stops it,
  // a hidden page waits for the visibility refresh, and unmount clears it.
  const timers = new Map(); let nextTimer = 0; const calls = [];
  const refreshRef = { current: () => { calls.push(1); } };
  const staleRetry = { current: { timer: 0, delay: 3000 } };
  const window = {
    setTimeout: (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
  };
  const document = { hidden: false };
  const context = hostContext({
    window, document, refreshRef, staleRetry, HOME_REFRESH_MS: 30000, Math,
    React: { useCallback: (fn) => fn },
  });
  vm.runInContext(between('      const scheduleStaleRetry =', '      const accept =')
    + '\nglobalThis.schedule = scheduleStaleRetry;', context);
  const fireNext = () => {
    const [id, entry] = [...timers.entries()][0];
    timers.delete(id);
    entry.fn();
    return entry;
  };
  context.schedule(true);
  assert.equal(timers.size, 1);
  assert.equal(fireNext().ms, 3000, 'first stale retry waits one short beat');
  assert.equal(calls.length, 1, 'a stale answer triggers a refresh by itself');
  context.schedule(true);
  assert.equal(fireNext().ms, 6000, 'repeated staleness backs off');
  context.schedule(false);
  assert.equal(timers.size, 0, 'fresh data clears the retry');
  document.hidden = true;
  context.schedule(true);
  fireNext();
  assert.equal(calls.length, 2, 'a hidden page waits for the visibility refresh');
  assert.match(source, /window\.clearTimeout\(staleRetry\.current\.timer\)/);
});

await test('Home rows follow v2 rank, tree and no-tree progress rules', () => {
  const code = between('function fairyPathBasename', '/**\n     * One composer');
  const context = hostContext({ Date, Number, String, Math });
  vm.runInContext(code + '\nglobalThis.f = { fairyRowRunning, fairyRowHasTree, fairyRowPercent, fairyCompareRows };', context);
  const f = context.f;
  assert.equal(f.fairyRowRunning({ phase: 'running' }), true);
  assert.equal(f.fairyRowRunning({ running: true }), true);
  assert.equal(f.fairyRowRunning({ phase: 'finished', running: true }), false);
  assert.equal(f.fairyRowHasTree({ hasTree: true, parts: null }), true);
  assert.equal(f.fairyRowHasTree({ hasTree: false, progress: 42 }), false);
  assert.equal(f.fairyRowHasTree({ progress: null }), false);
  assert.equal(f.fairyRowHasTree({ parts: { done: 1 } }), true);
  assert.equal(f.fairyRowPercent({ hasTree: true, percent: 42, progress: 42.4 }), 42);
  assert.equal(f.fairyRowPercent({ hasTree: false, phase: 'running', percent: 0 }), 0);
  assert.equal(f.fairyRowPercent({ hasTree: false, phase: 'finished', percent: 100 }), 100);
  // Fallback order: finished-and-unread (newest finish first) → running →
  // everything else, each by newest log when no finishedAt is known.
  const rows = [
    { id: 'run', phase: 'running', log: { ms: 900 } },
    { id: 'old', phase: 'finished', unread: true, finishedAt: 100, log: { ms: 500 } },
    { id: 'new', phase: 'finished', unread: true, finishedAt: 300, log: { ms: 400 } },
    { id: 'rest', phase: 'finished', log: { ms: 50 } },
  ];
  assert.deepEqual(rows.slice().sort(f.fairyCompareRows).map((row) => row.id), ['new', 'old', 'run', 'rest']);
  const ranked = [{ id: 'b', rank: 1 }, { id: 'a', rank: 0 }];
  assert.deepEqual(ranked.slice().sort(f.fairyCompareRows).map((row) => row.id), ['a', 'b']);
  const style = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  assert.doesNotMatch(style, /fairy-home-finish/);
  // A conversation without a task tree keeps a flat 0/100 bar: it still has
  // a state, only the measurement is missing. The label says so.
  assert.match(style, /fairy-home-bar\.is-flat/);
  // No 「无任务树」 label anywhere: a row without a measured tree just shows
  // its state, the words were noise on every finished conversation.
  assert.doesNotMatch(source, /无任务树/);
  assert.match(source, /fairy-home-unread/);
  assert.match(style, /\.fairy-home-sgroup-head\.is-unread/);
});

await test('Home board polls by run state, acknowledges reads optimistically and hides empty boards', () => {
  assert.match(source, /const HOME_RUNNING_REFRESH_MS = 10000/);
  assert.match(source, /sort\(fairyCompareRows\)/);
  assert.match(source, /event\.key === 'Enter' \|\| event\.key === ' '/);
  assert.match(source, /tabIndex: 0/);
  assert.match(source, /anyRunning \? HOME_RUNNING_REFRESH_MS : HOME_REFRESH_MS/);
  assert.match(source, /seenFloor\.current\.set\(row\.id, version\)/);
  assert.match(source, /fairyHomeAct\(\{ op: 'seen', sessionId: row\.id, version \}\)/);
  assert.match(source, /标记已读失败，请重试/);
  assert.match(source, /sessions: \[\.\.\.\(current\.sessions \|\| \[\]\), row\]/);
  assert.match(source, /className: 'fairy-home-skel'/);
  assert.match(source, /加载失败，重试/);
  assert.match(source, /if \(!hasContent\) return null/);
  assert.match(source, /const personalBuckets = \[/);
  // Overdue personal rows are hidden, so they cannot drag the panel down.
  assert.match(source, /personalCount \+ ' 条 · 今天与明天'/);
  assert.match(source, /filter\(\(item\) => !item\.done && item\.due && item\.due >= today\)/);
  assert.doesNotMatch(source, /homeCache/);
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
  assert.equal((source.match(/className: 'fairy-home-addentry'/g) || []).length, 2, 'home personal and project entries open the composer');
  assert.match(source, /const showPersonal = prefs\.showPersonal !== false && personalCount > 0/);
  // R6: one form, no tabs, no leading-date parsing, batched validation.
  assert.doesNotMatch(dialog, /role: 'tablist'/);
  assert.doesNotMatch(dialog, /批量导入/);
  assert.doesNotMatch(dialog, /line\.match\(/);
  assert.match(dialog, /rows,/);
  assert.match(dialog, /const items = values\.map\(\(line\) => \(\{ text: line, due \}\)\)/);
  assert.match(dialog, /单个待办|一行一条/);
  assert.doesNotMatch(source, /initialMode/);
  assert.match(source, /\.filter\(\(name\) => fairyProjectTodos\(data, name\)\.length > 0\)/);
  assert.match(source, /const personalPanel = showPersonal/);
  assert.match(source, /className: 'fairy-home-addtodo'/);
  assert.match(source, /className: 'fairy-ag-new'/);
  assert.match(source, /className: 'fairy-ag-addstream'/);
  assert.doesNotMatch(source, /const workspaceOf =/, 'do not restore the unused workspace reader');
  assert.doesNotMatch(source, /fairy-todos-add|fairy-todos-batchbtn/);
});

await test('Todo page and composer keep touch actions inside the phone gutter', () => {
  const css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
  // The agenda owns scrolling and compact layout; the dialog owns the phone
  // safe-area gutter and touch-sized form controls.
  assert.match(css, /\.fairy-ag \{[^}]*height: 100%; overflow-y: auto/);
  assert.match(css, /\.fairy-todo-dialog \{[^}]*max-height: 92dvh/);
  assert.match(css, /\.fairy-todo-field > select,[\s\S]{0,420}min-height: 44px/);
  assert.match(css, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \.fairy-todo-cancel, html\[data-fairy-compact\]\[data-fairy-skin="on"\] \.fairy-todo-submit \{[^}]*min-height: 46px/);
  assert.match(css, /\.fairy-ag-filters \{ display: grid; grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.fairy-ag-filters button \{ height: 44px/);
  assert.match(css, /\.fairy-ag-row \{ min-height: 44px/);
  assert.match(css, /\.fairy-ag-del \{ opacity: 1; width: 44px; height: 44px/);
  assert.match(css, /html\[data-fairy-compact\]\[data-fairy-skin="on"\] \.fairy-ag \{ padding: 14px 14px 20px; gap: 12px; \}/);
  assert.match(source, /'aria-label': '待办内容'/);
  assert.match(source, /'aria-label': '截止日期'/);
  assert.match(source, /'aria-label': '待办归属工作区'/);
  assert.match(source, /'aria-pressed': filter === key/);
  assert.match(source, /授权并同步/);
  assert.match(source, /同步项目表格/);
  assert.match(source, /const foldPast = filter !== 'done'/);
  assert.match(source, /if \(foldPast && row\.due < today\)/);
  assert.match(source, /className: 'fairy-ag-history'/);
  assert.match(source, /className: 'fairy-ag-year-box'/);
  assert.match(source, /done: !!item\.done, owned: calendarOwned\(item\)/);
  assert.match(css, /\.fairy-ag-history > summary/);
  assert.match(css, /\.fairy-ag-owned \{/);
  const retiredSelectors = [
    'fairy-ag-bad', 'fairy-ag-cap', 'fairy-ag-chip', 'fairy-ag-pgroup',
    'fairy-ag-pipe', 'fairy-ag-pipes', 'fairy-ag-pname', 'fairy-ag-stream',
    'fairy-ag-yearhead', 'fairy-map-modes', 'fairy-home-notree',
    'fairy-todos-empty', 'fairy-todos-page',
  ];
  for (const selector of retiredSelectors) {
    assert.doesNotMatch(source, new RegExp(selector), `${selector} has no active renderer`);
    assert.doesNotMatch(css, new RegExp(`\\.${selector}(?:\\b|[^\\w-])`), `${selector} has no stylesheet rule`);
  }
  assert.match(css, /\.fairy-chat-resizer-left \{ left: -18px !important;/, 'dynamic left resizer class remains styled');
  assert.match(css, /\.fairy-map-scale \{/, 'build-injected map scale remains styled');
  assert.match(source, /if \(filter === 'nodate'\) return !row\.due;/);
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
  const context = hostContext({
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
  const fallback = hostContext({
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
  // The two dashboard header actions share the line instead of wrapping, and
  // keep the headline summary truncatable when the column gets narrow.
  assert.match(css, /\.fairy-home-head > span:not\(\.r\) \{[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/);
  assert.match(css, /\.fairy-home-head \.r \{[^}]*display: inline-flex;[^}]*white-space: nowrap;/);
  assert.match(css, /\.fairy-home-head \.r \.fairy-home-addtodo,[^}]*\.fairy-home-readall \{[^}]*min-height: 44px;[^}]*margin-block: -10px;/);
  assert.match(source, /'fairy-chip fairy-team-btn fairy-mobile-team'/);
  assert.match(css, /@container \(max-width: 760px\) \{[^}]*--fairy-wing-l: 148px; --fairy-wing-r: 168px;[^}]*\}/);
  assert.match(css, /html\[data-fairy-skin="on"\] \.sm-page \.sm-rowTitle > span:first-child \{ flex: 0 1 auto;/);
  assert.match(css, /@media \(max-width: 720px\) \{\s*html\[data-fairy-skin="on"\] \.sm-page \.sm-rowMain/);
  assert.match(css, /\.sm-page \.sm-rowActions \.sm-rowBtn \{ min-height: 44px;/);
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

await test('Workspace-opened sessions acknowledge only output that predates the board', async () => {
  // The cursor rule is shared with the Host now; inline the real module
  // instead of a copy that could drift.
  const sharedCursor = fs.readFileSync(path.join(root, 'lib/shared/read-cursor.js'), 'utf8').replace(/^export /gm, '');
  const shellSource = fs.readFileSync(path.join(root, 'src/client/parts/10-shell.js'), 'utf8');
  const mainView = shellSource.slice(shellSource.indexOf('    const fairyMainViewSessionId'), shellSource.indexOf('    const readCurrentModel'));
  const code = sharedCursor + mainView
    + between('    // A Session opened from the Workspace/sidebar never passes', '    /** Push the board')
    + '\nglobalThis.mark = fairyMarkVisibleSessionSeen; globalThis.opened = (ms) => { homeOpenedAt = ms; };';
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
  const context = hostContext({
    fairyCtx: { get: (name) => name === 'sessions' ? { list: { getSnapshot: () => list } } : null },
    fairyHomeAct: (body) => { calls.push(body); return Promise.resolve({ ok: true }); },
    Date: { now: () => 1000 },
    Map,
    Promise,
  });
  vm.runInContext(code, context);
  // Output written before the board was opened is what a conversation read
  // from the sidebar leaves behind: acknowledging it is correct.
  context.opened(1000);
  context.mark(board);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    { op: 'seen', sessionId: 'viewed', version: { ms: 1000, size: 1000 }, reply: 'ack' },
  ], 'opening from the sidebar acknowledges the rendered log version');
  context.mark(board);
  assert.equal(calls.length, 1, 'the same version is acknowledged once');

  list.byId.viewed.retainedBy.mainView = 0;
  list.byId.other.retainedBy.mainView = 1;
  context.mark(board);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), { op: 'seen', sessionId: 'other', version: { ms: 1000, size: 500 }, reply: 'ack' });

  // A background conversation that finishes while the board is open must stay
  // unread: that row is exactly what the owner came back to see.
  const finishedMeanwhile = { ok: true, sessions: [{ id: 'other', log: { ms: 2000, size: 900 } }] };
  context.mark(finishedMeanwhile);
  assert.equal(calls.length, 2, 'output newer than the board is left unread');
  // The next visit acknowledges it, because by then it predates the board.
  context.opened(3000);
  context.mark(finishedMeanwhile);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[2])), { op: 'seen', sessionId: 'other', version: { ms: 2000, size: 900 }, reply: 'ack' });

  context.opened(3000);
  context.mark({ ok: true, sessions: [{ id: 'other', log: { ms: 1500, size: 800 } }] });
  assert.equal(calls.length, 3, 'a stale row never rewinds the cursor');

  // A row missing from the board is already read: no request, no retry.
  context.mark({ ok: true, sessions: [] });
  assert.equal(calls.length, 3);

  // A board that never opened carries no reference point and writes nothing.
  const coldCalls = [];
  const cold = hostContext({
    fairyCtx: { get: () => ({ list: { getSnapshot: () => ({ byId: { viewed: { id: 'viewed', blank: false, retainedBy: { mainView: 1 } } } }) } }) },
    fairyHomeAct: (body) => { coldCalls.push(body); return Promise.resolve({ ok: true }); },
    Date: { now: () => 1000 },
    Map,
    Promise,
  });
  vm.runInContext(code, cold);
  cold.mark();
  cold.mark({ ok: true, sessions: [] });
  assert.equal(coldCalls.length, 0, 'a cold or empty board is not an authoritative read');
  cold.mark({ ok: true, sessions: [{ id: 'viewed', log: { ms: 9, size: 90 } }] });
  assert.equal(coldCalls.length, 0, 'nothing is acknowledged before the board opens');
  cold.opened(1000);
  cold.mark({ ok: true, sessions: [{ id: 'viewed', log: { ms: 9, size: 90 } }] });
  assert.deepEqual(JSON.parse(JSON.stringify(coldCalls)), [
    { op: 'seen', sessionId: 'viewed', version: { ms: 1000, size: 90 }, reply: 'ack' },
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
  assert.match(block, /:has\(\.wtg9ga_root\[role="dialog"\]\[aria-modal="true"\]\) \[data-sidebar-opener\] \{ display: none !important; \}/, 'drawer must hide the overlapping frame opener');
  assert.doesNotMatch(block, /\.wtg9ga_root \.wtg9ga_toggle/, 'in-column toggle must remain in native logoRow flow');
  assert.match(block, /html\[data-fairy-skin="on"\]\[data-fairy-surface="hero"\] \[data-dsh-bottom-toggle\]/);
  assert.match(block, /html\[data-fairy-skin="on"\]\[data-fairy-surface="hero"\] \[data-sidebar-right-expand\]/);
  assert.doesNotMatch(block, /html\[data-fairy-skin="on"\] \[data-dsh-bottom-toggle\],\s*\nhtml\[data-fairy-skin="on"\] \[data-sidebar-right-expand\]/);
  assert.match(block, /data-fairy-surface="active"\] \.an3WzG_titleRow,[\s\S]{0,160}flex-wrap: nowrap !important/);
  assert.match(block, /data-fairy-surface="active"\] \.an3WzG_headerUtilities \{[^}]*gap: 6px !important/);
  assert.match(block, /data-fairy-surface="active"\] \.an3WzG_headerUtilities button \{[^}]*flex: 0 0 28px !important/);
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
  assert.match(calendar, /current\.personal\.findIndex/);
  assert.match(calendar, /current\.personal\.splice\(index, 1\)/);
  assert.match(calendar, /delete events\[item\.id\]/);
  assert.match(calendar, /calendarRemoteFields\(remote, scope\)/);
  assert.match(calendar, /updateHomeStore\(/);
  assert.doesNotMatch(calendar, /writeHomeStore/);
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
  assert.match(bitable, /const FIELD = Object\.freeze\(\{\s*text: '待办', id: '节点ID', scope: '项目', stream: '流水', done: '已完成', due: '截止日期', order: '排序',/);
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
