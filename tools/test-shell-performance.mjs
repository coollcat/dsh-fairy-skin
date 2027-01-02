// Executes the real shell functions with deterministic DOM/event clocks.
// node tools/test-shell-performance.mjs
// node tools/test-shell-performance.mjs --baseline  (HEAD; expected to fail)
// No live Host, authentication, builds, network or decorative paints required.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hostSelector } from '../lib/shared/host-classes.js';

const repo = fileURLToPath(new URL('../', import.meta.url));
const baseline = process.argv.includes('--baseline');
const source = baseline
  ? execFileSync('git', ['show', 'HEAD:src/client/parts/40-apply.js'], { cwd: repo, encoding: 'utf8' })
  : fs.readFileSync(new URL('../src/client/parts/40-apply.js', import.meta.url), 'utf8');
const slice = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `source boundaries: ${start} -> ${end}`);
  return source.slice(a, b);
};
const compactForLine = source.split('\n').find((line) => line.trim().startsWith('const compactFor = '));
assert.ok(compactForLine, 'compactFor definition exists');
// The width block reads the shared pointer helpers from the core part.
const coreSource = fs.readFileSync(new URL('../src/client/parts/00-core.js', import.meta.url), 'utf8');
const shellSource = fs.readFileSync(new URL('../src/client/parts/10-shell.js', import.meta.url), 'utf8');
const pointerHelpers = coreSource.slice(coreSource.indexOf('    const coarsePointer'), coreSource.indexOf('    // `apply` receives'));
// Client slices call the host-class helper; every VM context must expose it.
const hostContext = (globals = {}) => vm.createContext({ hostSelector, ...globals });
const metrics = {}, passed = [], failed = [];
const flushAsync = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const test = async (name, run) => {
  try { await run(); passed.push(name); }
  catch (error) { failed.push({ name, error: error.message }); }
};
function clock() {
  let id = 0;
  const frames = new Map(), timers = new Map(), intervals = new Map();
  return {
    frames, timers, intervals,
    requestAnimationFrame(fn) { const n = ++id; frames.set(n, fn); return n; },
    cancelAnimationFrame(n) { frames.delete(n); },
    setTimeout(fn) { const n = ++id; timers.set(n, fn); return n; },
    clearTimeout(n) { timers.delete(n); },
    setInterval(fn) { const n = ++id; intervals.set(n, fn); return n; },
    clearInterval(n) { intervals.delete(n); },
    flush() { for (const [n, fn] of [...frames]) { frames.delete(n); fn(); } },
  };
}
class Node {
  constructor({ cls = '', attrs = {}, parent = null, text = '', tag = 'DIV' } = {}) {
    this.nodeType = 1; this.className = cls; this.attrs = new Map(Object.entries(attrs));
    this.parentElement = parent; this.children = []; this.isConnected = true;
    this.textContent = text; this.tagName = tag; this.value = text; this.dataset = {};
    this.listeners = new Map(); this.styles = new Map();
    this.style = { getPropertyValue: (k) => this.styles.get(k) || '', setProperty: (k, v) => this.styles.set(k, v), removeProperty: (k) => this.styles.delete(k) };
    this.classList = { contains: (s) => this.className.split(/\s+/).includes(s) };
    if (parent) parent.children.push(this);
  }
  matches(selector) {
    // The client composes host selectors as `:is(.old,.new)`: expand those
    // alternatives before matching the simple selector grammar below.
    const expand = (value) => {
      const found = /:is\(([^()]*)\)/.exec(value);
      if (!found) return [value];
      const head = value.slice(0, found.index);
      const tail = value.slice(found.index + found[0].length);
      return found[1].split(',').flatMap((part) => expand(head + part.trim() + tail));
    };
    return expand(selector).some((expanded) => expanded.split(',').some((part) => {
      const s = part.trim();
      if (s.startsWith('.')) return this.classList.contains(s.slice(1));
      if (s.startsWith('#')) return this.getAttribute('id') === s.slice(1);
      const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(s);
      return m ? this.hasAttribute(m[1]) && (m[2] === undefined || this.getAttribute(m[1]) === m[2]) : this.tagName.toLowerCase() === s;
    }));
  }
  closest(s) { this.closestCalls = (this.closestCalls || 0) + 1; for (let p = this; p; p = p.parentElement) if (p.matches(s)) return p; return null; }
  contains(n) { for (let p = n; p; p = p.parentElement) if (p === this) return true; return false; }
  querySelectorAll(s) { return this.children.flatMap((n) => [...(n.matches(s) ? [n] : []), ...n.querySelectorAll(s)]); }
  querySelector(s) { return this.querySelectorAll(s)[0] || null; }
  getAttribute(k) { return this.attrs.get(k) ?? null; }
  setAttribute(k, v) { this.attrs.set(k, v); }
  removeAttribute(k) { this.attrs.delete(k); }
  hasAttribute(k) { return this.attrs.has(k); }
  getClientRects() { return this.isConnected ? [this.getBoundingClientRect()] : []; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }; }
  get clientWidth() { return 1000; }
  addEventListener(k, fn) { if (!this.listeners.has(k)) this.listeners.set(k, new Set()); this.listeners.get(k).add(fn); }
  removeEventListener(k, fn) { this.listeners.get(k)?.delete(fn); }
  emit(k, event = { target: this }) { for (const fn of this.listeners.get(k) || []) fn(event); }
  remove() { this.isConnected = false; this.parentElement?.children.splice(this.parentElement.children.indexOf(this), 1); }
}
const textNode = (parentElement) => ({ nodeType: 3, parentElement });
const mutation = (target, addedNodes = [], removedNodes = []) => ({ type: 'childList', target, addedNodes, removedNodes });
function shellObserver() {
  const t = clock(), root = new Node(), body = new Node({ parent: root });
  const main = new Node({ cls: 'mP3x-q_mainPanel', parent: body });
  const seat = new Node({ attrs: { 'data-composer-seat': '' }, parent: main });
  const card = new Node({ attrs: { 'data-composer-card': '' }, parent: seat });
  const input = new Node({ attrs: { 'data-composer-input': '' }, parent: card });
  const send = new Node({ cls: 'fairy-send', parent: card });
  const left = new Node({ cls: 'fairy-wing', parent: card }), right = new Node({ cls: 'fairy-wing', parent: card });
  const label = new Node({ parent: left });
  const flow = new Node({ attrs: { 'data-chat-flow': '' }, parent: main });
  const message = new Node({ parent: flow });
  const counts = { structure: 0, values: 0, input: 0 };
  let observe;
  const c = hostContext({
    window: t, ROOT: root, document: { body }, composerCard: card, wings: { left, right }, timersDisposed: false, pendingValues: false,
    surfaceDirty: false, composerLookupDirty: false, invalidateComposerCard() {},
    inChrome: (n) => seat.contains(n),
    queueValues: () => counts.values++, queueComposerInput: () => counts.input++,
    syncComposerStructure: () => counts.structure++, closeFairyPopovers() {}, renderTimerBar() {},
    MutationObserver: class { constructor(fn) { observe = fn; } },
  });
  vm.runInContext(slice('      let structureFrame = 0;', '      observer.observe(document.body'), c);
  return { t, c, counts, body, main, seat, card, input, send, left, right, label, message, observe };
}
await test('100 editor commits do zero structural/value passes', () => {
  const s = shellObserver();
  for (let i = 0; i < 100; i++) { s.observe([mutation(s.input, [textNode(s.input)])]); s.t.flush(); }
  metrics.editorCommits = { ...s.counts };
  assert.equal(s.counts.structure, 0); assert.equal(s.counts.values, 0); assert.equal(s.counts.input, 100);
});
await test('1,000 streamed transcript mutations use one ancestor lookup each and queue no shell work', () => {
  const s = shellObserver();
  s.message.closestCalls = 0;
  const records = Array.from({ length: 1000 }, () => mutation(s.message, [textNode(s.message)]));
  s.observe(records);
  metrics.streamedMutations = { records: records.length, targetAncestorLookups: s.message.closestCalls, ...s.counts };
  assert.equal(s.message.closestCalls, 1000, 'chat-flow is checked before Fairy decoration ownership');
  assert.equal(s.counts.structure, 0);
  assert.equal(s.counts.values, 0);
  assert.equal(s.counts.input, 0);
});
function composerFitHarness(contentHeight) {
  const events = [];
  const attrs = new Map();
  let contentSize = contentHeight;
  const style = () => {
    const values = new Map();
    return {
      getPropertyValue: (key) => values.get(key) || '',
      setProperty(key, value) { events.push('write:style'); values.set(key, value); },
      removeProperty: (key) => values.delete(key),
    };
  };
  const editor = {
    get scrollHeight() { events.push('read:editorScroll'); return contentSize; },
    getBoundingClientRect() { events.push('read:editorRect'); return { height: contentSize }; },
  };
  const inputStyle = style();
  const input = {
    isConnected: true, style: inputStyle,
    getBoundingClientRect() {
      events.push('read:inputRect');
      return { height: Number.parseFloat(inputStyle.getPropertyValue('--fairy-input-h')) || 52 };
    },
    querySelector: () => editor,
    hasAttribute: (key) => attrs.has(key),
    getAttribute: (key) => attrs.get(key) ?? null,
    setAttribute(key, value) { events.push('write:attr'); attrs.set(key, value); },
    removeAttribute(key) { events.push('write:attr'); attrs.delete(key); },
    get scrollHeight() { events.push('read:inputScroll'); return contentSize + 12; },
    get clientHeight() { events.push('read:inputClient'); return this.getBoundingClientRect().height; },
  };
  const cardStyle = style();
  const card = {
    style: cardStyle,
    hasAttribute: (key) => attrs.has(key),
    getAttribute: (key) => attrs.get(key) ?? null,
    setAttribute(key, value) { events.push('write:attr'); attrs.set(key, value); },
    removeAttribute(key) { events.push('write:attr'); attrs.delete(key); },
  };
  const context = vm.createContext({
    coarsePointer: () => false,
    window: { innerWidth: 1000, innerHeight: 800 },
    inputScroll: input, card, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fitText: null, fitViewport: '', fitManual: null, fitExpanded: null, fitPad: -1,
    fitPadViewport: '', lastHeight: 0, expanded: false,
    getComputedStyle: () => ({ paddingTop: '6px', paddingBottom: '6px' }),
    toggleAttrIf(node, key, enabled) {
      if (node.hasAttribute(key) === Boolean(enabled)) return;
      enabled ? node.setAttribute(key, '') : node.removeAttribute(key);
    },
    setAttrIf(node, key, value) { if (node.getAttribute(key) !== value) node.setAttribute(key, value); },
  });
  const start = source.indexOf('          const coarseWide =');
  const end = source.indexOf('          const toggleExpanded =', start);
  assert.ok(start >= 0 && end > start, 'composer fit source boundaries');
  vm.runInContext(source.slice(start, end) + '\nglobalThis.fit = syncFit;', context);
  return { context, events, input, attrs, setContentSize(value) { contentSize = value; } };
}
await test('Composer auto-fit has no layout reads after a height write', () => {
  for (const [label, size] of [['short', 160], ['large', 12000]]) {
    const h = composerFitHarness(size);
    const text = 'x'.repeat(size);
    const changed = h.context.fit(text);
    const firstWrite = h.events.findIndex((event) => event.startsWith('write:'));
    const layoutRead = (event) => event.startsWith('read:');
    const reads = h.events.filter(layoutRead).length;
    metrics['composerFit_' + label] = { layoutReads: reads, height: h.input.style.getPropertyValue('--fairy-input-h') };
    assert.equal(changed, true);
    assert.ok(firstWrite >= 0);
    assert.equal(h.events.slice(firstWrite).some(layoutRead), false, 'fit completes every geometry read before writes');
    assert.equal(reads, 3, 'one container and two editor measurements determine the fit');
    if (label === 'short') assert.equal(h.attrs.get('data-fairy-overflow'), undefined);
    else assert.equal(h.attrs.get('data-fairy-overflow'), 'max', 'large content hits the cap and reports overflow');
  }
});
await test('Composer fit short-circuits unchanged text and still checks manual overflow before writes', () => {
  const h = composerFitHarness(120);
  assert.equal(h.context.fit('draft'), true);
  const before = h.events.length;
  assert.equal(h.context.fit('draft'), false);
  assert.equal(h.events.length, before, 'same text and viewport reuse the prior fit result');
  h.input.setAttribute('data-fairy-manual-h', '');
  h.setContentSize(300);
  h.events.length = 0;
  h.context.fit('manual draft');
  const firstWrite = h.events.findIndex((event) => event.startsWith('write:'));
  assert.equal(h.events.slice(firstWrite).some((event) => event.startsWith('read:')), false,
    'manual overflow measurements happen before attribute publication');
});
await test('One values pass resolves the visible composer once; a resolved card is reused until invalidated', () => {
  const root = new Node();
  const main = new Node({ cls: 'mP3x-q_mainPanel', parent: root });
  const seat = new Node({ attrs: { 'data-composer-seat': '' }, parent: main });
  const card = new Node({ attrs: { 'data-composer-card': '' }, parent: seat });
  card.getBoundingClientRect = () => ({ width: 800, height: 600, left: 0, top: 0, right: 800, bottom: 600 });
  let scans = 0;
  const document = {
    querySelectorAll(selector) {
      scans += 1;
      return selector === '[data-composer-card]' ? [card] : [];
    },
  };
  const c = hostContext({
    ROOT: new Node({ attrs: { 'data-fairy-ready': '' } }),
    document, window: { innerWidth: 1200, innerHeight: 900 },
    hostSelector: (name) => '.' + name,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  });
  const passStart = shellSource.indexOf('    let cardPassToken = 0;');
  const passEnd = shellSource.indexOf('    // The service-side answer to the same question', passStart);
  assert.ok(passStart >= 0 && passEnd > passStart, 'composer pass-cache source boundaries');
  vm.runInContext(shellSource.slice(passStart, passEnd)
    + '\nglobalThis.api = { pass: passComposerCard, begin: beginCardPass, end: endCardPass, visible: findVisibleConversationId, invalidate: invalidateComposerCard };', c);
  c.api.begin();
  const first = c.api.pass();
  const second = c.api.pass();
  c.api.visible();
  const inPass = scans;
  c.api.end();
  c.api.pass();
  const cached = scans - inPass;
  c.api.invalidate();
  c.api.pass();
  const refreshed = scans - inPass - cached;
  metrics.composerCardPass = { inPass, cached, refreshed };
  assert.equal(first, card);
  assert.equal(second, card);
  assert.equal(inPass, 2, 'one card scan and one session scan serve the whole pass');
  assert.equal(cached, 0, 'outside a pass the connected, marked card is reused');
  assert.equal(refreshed, 2, 'a structural invalidation forces a fresh card and session probe');
});
await test('100 Fairy label commits never feed their own decoration loop', () => {
  const s = shellObserver();
  for (let i = 0; i < 100; i++) { s.observe([mutation(s.label, [textNode(s.label)])]); s.t.flush(); }
  metrics.fairyLabelCommits = { ...s.counts };
  assert.equal(s.counts.structure, 0); assert.equal(s.counts.values, 0);
});
await test('100 unrelated commits on a page without a composer do no shell work', () => {
  const s = shellObserver(); s.c.composerCard = null;
  for (let i = 0; i < 100; i++) { s.observe([mutation(s.message, [new Node()])]); s.t.flush(); }
  metrics.noComposerCommits = { ...s.counts };
  assert.equal(s.counts.structure, 0); assert.equal(s.counts.values, 0);
});
await test('Message phases stay local; conversation host phases reselect immediately', () => {
  const s = shellObserver();
  for (let i = 0; i < 100; i++) { s.observe([{ type: 'attributes', target: s.message, attributeName: 'data-phase' }]); s.t.flush(); }
  metrics.messagePhases = { ...s.counts };
  assert.equal(s.counts.structure, 0);
  for (const target of [s.main, s.seat, new Node({ attrs: { 'data-conversation-session': 'A' }, parent: s.main })]) {
    s.observe([{ type: 'attributes', target, attributeName: 'data-phase' }]); s.t.flush();
  }
  assert.equal(s.counts.structure, 3);
});
await test('Native label/Send/STOP changes update values without rebuilding shell', () => {
  const s = shellObserver(), native = new Node({ parent: s.card });
  s.observe([mutation(native, [new Node({ parent: native })])]); s.t.flush();
  assert.equal(s.counts.structure, 0); assert.equal(s.counts.values, 1);
  s.observe([{ type: 'attributes', target: native, attributeName: 'aria-label' }]); s.t.flush();
  assert.equal(s.counts.values, 2);
});
await test('Nested composer mounts, removals, session switches and damaged wings still repair', () => {
  const s = shellObserver(), holder = new Node();
  new Node({ attrs: { 'data-composer-card': '' }, parent: holder });
  s.observe([mutation(s.main, [holder])]); s.t.flush();
  s.observe([mutation(s.main, [], [holder])]); s.t.flush();
  s.observe([{ type: 'attributes', target: s.main, attributeName: 'data-conversation-session' }]); s.t.flush();
  s.left.isConnected = false; s.observe([mutation(s.card, [], [s.left])]); s.t.flush();
  assert.equal(s.counts.structure, 4);
  s.c.timersDisposed = true;
  s.observe([mutation(s.main, [holder])]); s.t.flush();
  assert.equal(s.counts.structure, 4, 'disposed generation never queues new frames');
});
await test('100 unrelated clicks schedule no values or layout timers; layout fallback disposes', () => {
  const t = clock(), doc = new Node(), cleanups = []; let values = 0, compact = 0;
  const win = Object.assign(t, { addEventListener() {}, removeEventListener() {} });
  const c = hostContext({ document: doc, window: win, track: (fn) => cleanups.push(fn), timersDisposed: false,
    queueComposerInput() {}, queueValues: () => values++, syncCompact: () => compact++ });
  vm.runInContext(slice('      const onInput = queueComposerInput;', '      const ensureSettingsBack ='), c);
  for (let i = 0; i < 100; i++) doc.emit('click', { target: new Node() });
  metrics.unrelatedClicks = { values, layoutTimers: t.timers.size };
  assert.equal(values, 0); assert.equal(t.timers.size, 0);
  for (let i = 0; i < 10; i++) doc.emit('click', { target: new Node({ attrs: { 'data-sidebar-right-expand': '' } }) });
  assert.equal(t.timers.size, 1, 'burst of layout clicks shares one fallback');
  cleanups.forEach((fn) => fn()); assert.equal(t.timers.size, 0); assert.equal(compact, 0);
});
await test('100 equal mode paints update the chip once; a changed preset updates it once', () => {
  let writes = 0;
  const label = new Node({ cls: 'm2hUqa_seatLabel', text: 'Standard mode' });
  const seat = new Node(); label.parentElement = seat; seat.children.push(label);
  const c = hostContext({ document: { querySelectorAll: () => [seat], querySelector: () => null },
    text: (n) => n?.textContent || '', displayLabel: (s) => s, PRESET_NAMES: {}, ROOT: { getAttribute: () => 'active' },
    projectionValue: () => undefined, activeSessionId: () => undefined, card: { contains: () => true },
    lastValues: { mode: null }, inputs: {}, setTextIf() { writes++; } });
  const modeSlice = "        // DSH names the Session's preset in three places";
  const run = new vm.Script(`{ ${slice(modeSlice, '        const perm =')} }`);
  for (let i = 0; i < 100; i++) run.runInContext(c);
  metrics.modeChipWrites = writes; assert.equal(writes, 1);
  label.textContent = 'PTC mode'; vm.runInContext(`{ ${slice(modeSlice, '        const perm =')} }`, c);
  assert.equal(writes, 2);
});
await test('Restore hook installs once when ready and backs off while unavailable', () => {
  const run = (installed) => {
    const timers = new Map(); let id = 0; let calls = 0; const delays = [];
    const window = {
      setTimeout(fn, ms) { const n = ++id; timers.set(n, fn); delays.push(ms); return n; },
      clearTimeout(n) { timers.delete(n); },
    };
    vm.runInNewContext(slice('      let restoreTimer = 0;', '      const cleanups = [];'), {
      installRestorePolicy: () => installed(++calls), ctx: { effect() {} }, window,
      setTimeout: window.setTimeout, clearTimeout: window.clearTimeout,
    });
    while (timers.size) {
      const [n, fn] = timers.entries().next().value;
      timers.delete(n);
      fn();
    }
    return { calls, timers: timers.size, delays };
  };
  metrics.restoreImmediate = run(() => true);
  assert.deepEqual(metrics.restoreImmediate, { calls: 1, timers: 0, delays: [] });
  assert.deepEqual(run((n) => n > 2), { calls: 3, timers: 0, delays: [250, 500] });
  const never = run(() => false);
  assert.equal(never.calls, 12, 'bounded retry budget');
  assert.equal(never.delays.length, 11);
  assert.ok(never.delays.every((ms) => ms <= 2000), 'exponential backoff caps at 2 s');
  metrics.restoreTimerWakeups = { fixed: 80, backoff: 12 };
});
await test('100 width reconciliation passes share one ResizeObserver', () => {
  const root = new Node(), body = new Node({ attrs: { 'data-conversation-content': '' }, parent: root });
  const col = new Node({ cls: 'V4vHZW_column', parent: body });
  let created = 0, disconnected = 0;
  const ResizeObserver = class { constructor() { created++; } observe() {} disconnect() { disconnected++; } };
  const c = hostContext({ ROOT: root, window: { innerWidth: 500, innerHeight: 900, ResizeObserver, getComputedStyle: () => ({ display: 'block', visibility: 'visible' }) }, ResizeObserver,
    document: { body: root, querySelectorAll: (s) => s === hostSelector('V4vHZW_column') ? [col] : [] },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    activeSessionId: () => null, composerCardNode: () => null,
    fairySettings: { chatWidth: 'standard' }, writeFairySettings() {}, setAttrIf: (n, k, v) => n?.setAttribute(k, v),
  });
  vm.runInContext(pointerHelpers + compactForLine + '\n' + slice('      let chatWidthObserver =', '      const ensureWings =') + '\nglobalThis.ensure = ensureChatResizer;', c);
  for (let i = 0; i < 100; i++) c.ensure();
  metrics.widthObservers = { created, disconnected }; assert.equal(created, 1); assert.equal(disconnected, 0);
});
await test('The subagent page never owns the width column or its grips', () => {
  const root = new Node();
  const mainBody = new Node({ attrs: { 'data-conversation-content': '', 'data-conversation-variant': 'main' }, parent: root });
  const mainCol = new Node({ cls: 'V4vHZW_column', parent: mainBody });
  const sidebar = new Node({ attrs: { 'data-sidebar-chat': '' }, parent: root });
  const embeddedBody = new Node({ attrs: { 'data-conversation-content': '', 'data-conversation-variant': 'embedded' }, parent: sidebar });
  const embeddedCol = new Node({ cls: 'V4vHZW_column', parent: embeddedBody });
  for (const node of [mainBody, embeddedBody]) Object.defineProperty(node, 'clientWidth', { get: () => 1000 });
  for (const node of [mainCol, embeddedCol]) {
    node.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 });
    node.appendChild = (child) => { child.isConnected = true; node.children.push(child); };
  }
  const make = (tag, cls) => new Node({ tag, cls });
  const run = () => {
    const c = hostContext({
      ROOT: root, make,
      window: { innerWidth: 1400, innerHeight: 900, matchMedia: () => ({ matches: false }),
        getComputedStyle: () => ({ display: 'block', visibility: 'visible' }) },
      document: { body: root, querySelectorAll: (s) => (s === hostSelector('V4vHZW_column') ? [mainCol, embeddedCol] : []) },
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
      activeSessionId: () => null, composerCardNode: () => null,
      fairySettings: { chatWidth: 'standard' }, writeFairySettings() {}, setAttrIf: (n, k, v) => n?.setAttribute(k, v),
    });
    vm.runInContext(pointerHelpers + compactForLine + '\n' + slice('      let chatWidthObserver =', '      const ensureWings =') + '\nglobalThis.ensure = ensureChatResizer;', c);
    c.ensure();
  };
  run();
  assert.equal(mainCol.hasAttribute('data-fairy-chat-column'), true, 'the centre conversation owns the width column');
  assert.equal(embeddedCol.hasAttribute('data-fairy-chat-column'), false, 'the subagent page never owns it');
  assert.equal(embeddedCol.querySelectorAll('.fairy-chat-resizer').length, 0, 'no grips inside the sidebar chat');
  assert.equal(embeddedBody.hasAttribute('data-fairy-chat-width'), false, 'no width override inside the sidebar chat');
  // A centre page or hero leaves the embedded column as the only candidate.
  mainCol.isConnected = false;
  mainBody.isConnected = false;
  run();
  assert.equal(embeddedCol.hasAttribute('data-fairy-chat-column'), false, 'still not owned when it is the only column');
  assert.equal(embeddedCol.querySelectorAll('.fairy-chat-resizer').length, 0, 'no grips when it is the only column');
  assert.equal(embeddedBody.hasAttribute('data-fairy-chat-width'), false, 'still no width override');
});
await test('Width grips need the host edge budget around the dialog', () => {
  const root = new Node(), body = new Node({ attrs: { 'data-conversation-content': '' }, parent: root });
  const col = new Node({ cls: 'V4vHZW_column', parent: body });
  Object.defineProperty(body, 'clientWidth', { get: () => 1200 });
  let colWidth = 900;
  col.getBoundingClientRect = () => ({ left: 0, top: 0, right: colWidth, bottom: 600, width: colWidth, height: 600 });
  const c = hostContext({
    ROOT: root,
    window: { innerWidth: 1200, matchMedia: () => ({ matches: false }) },
    document: { querySelectorAll: () => [] },
  });
  vm.runInContext(pointerHelpers + slice('      let chatWidthColumn = null;', '      const dropChatGrips =')
    + '\nglobalThis.allowed = chatWidthGripsAllowed;'
    + '\nglobalThis.setNodes = (col, body) => { chatWidthColumn = col; chatWidthBody = body; };', c);
  c.setNodes(col, body);
  assert.equal(c.allowed(), true, 'roomy split keeps the grips');
  colWidth = 1050;
  assert.equal(c.allowed(), false, 'less than the host edge budget drops them');
  colWidth = 1024;
  assert.equal(c.allowed(), true, 'exactly the budget still counts');
  root.setAttribute('data-fairy-compact', '');
  assert.equal(c.allowed(), false, 'compact phone layout never gets grips');
});
await test('Full width measures the scrollport and keeps the dock reserve for a pinned panel', () => {
  const root = new Node();
  const body = new Node({ attrs: { 'data-conversation-content': '' }, parent: root });
  const scroll = new Node({ attrs: { 'data-conversation-scroll': '' }, parent: body });
  const col = new Node({ cls: 'V4vHZW_column', parent: scroll });
  Object.defineProperty(body, 'clientWidth', { get: () => 1400 });
  Object.defineProperty(scroll, 'clientWidth', { get: () => 1383 });
  scroll.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1383, bottom: 600, width: 1383, height: 600 });
  col.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600 });
  const ResizeObserver = class { observe() {} disconnect() {} };
  const c = hostContext({
    ROOT: root,
    window: { innerWidth: 500, innerHeight: 900, ResizeObserver, getComputedStyle: () => ({ display: 'block', visibility: 'visible' }) },
    ResizeObserver,
    document: { body: root, querySelectorAll: (s) => s === hostSelector('V4vHZW_column') ? [col] : [] },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    activeSessionId: () => null, composerCardNode: () => null,
    fairySettings: { chatWidth: 'full' }, writeFairySettings() {}, setAttrIf: (n, k, v) => n?.setAttribute(k, v),
  });
  vm.runInContext(pointerHelpers + compactForLine + '\n' + slice('      let chatWidthObserver =', '      const ensureWings =')
    + '\nglobalThis.ensure = ensureChatResizer;', c);
  c.ensure();
  assert.equal(body.style.getPropertyValue('--fairy-chat-width'), '1383px', 'full without a panel uses the scrollport width, not body.clientWidth');
  body.setAttribute('data-session-panel-reserve', '');
  c.ensure();
  assert.equal(body.style.getPropertyValue('--fairy-chat-width'), '1002px', 'a pinned panel keeps the host 380px reserve plus 1px rounding');
  body.removeAttribute('data-session-panel-reserve');
  c.ensure();
  assert.equal(body.style.getPropertyValue('--fairy-chat-width'), '1383px', 'unpinning restores full width');
});
await test('Lazy popovers and send proxy are removed when the composer is cleared', () => {
  const card = new Node(), left = new Node({ parent: card }), right = new Node({ parent: card });
  const send = new Node({ cls: 'fairy-send', parent: card });
  const c = hostContext({ card, left, right, ctxPop: null, modelPop: null, mobileThinkPop: null, inputGripFrame: 0,
    window: { cancelAnimationFrame() {} },
    document: { querySelectorAll: () => [] }, closeFairyPopovers() {}, reasoningUnsubscribe: null, reasoningDirectory: null,
    COMPOSER_ATTR: 'data-fairy-composer', inputs: {}, placeInputGrip: () => {}, placeHeightChip: () => {}, syncHeightAffordance: () => {},
  });
  const start = source.indexOf('        wings = { card, left, right,');
  vm.runInContext(source.slice(start, source.indexOf('\n', start)) + slice('      const clearWings =', '      // marker + value sync') + '\nglobalThis.clear = clearWings;', c);
  c.ctxPop = new Node(); c.modelPop = new Node(); c.clear();
  assert.equal(c.ctxPop.isConnected, false); assert.equal(c.modelPop.isConnected, false); assert.equal(send.isConnected, false);
});
await test('Undo watches its own editor without polling or a global input listener', () => {
  const t = clock(), doc = new Node(), card = new Node({ attrs: { 'data-composer-card': '' } }), input = new Node({ attrs: { 'data-composer-input': '' }, parent: card, text: 'aaaaaaaa' });
  const button = new Node({ parent: card }); let cleared = 0, cleanup, localObserver;
  const begin = source.indexOf('        React.useEffect(() => {', source.indexOf('      function FairyOptimizeButton'));
  const end = source.indexOf('        }, [undo]);', begin) + '        }, [undo]);'.length;
  const c = hostContext({ React: { useEffect: (fn) => { cleanup = fn(); } }, undo: { optimized: 'aaaaaaaa' },
    buttonRef: { current: button }, setUndo: () => cleared++, readComposerText: () => 'bbbbbbbb', optimizeDiverged: (a, b) => a !== b,
    document: doc, window: t, MutationObserver: class { constructor(fn) { localObserver = fn; } observe() {} disconnect() {} },
  });
  // The sliced effect reads the composer through the real helper.
  vm.runInContext(slice('      const composerInputText =', '      installSettingsSync(ctx);') + source.slice(begin, end), c);
  metrics.undo = { pollingTimers: t.intervals.size, globalInputListeners: doc.listeners.get('input')?.size || 0 };
  assert.equal(t.intervals.size, 0); assert.equal(doc.listeners.get('input')?.size || 0, 0);
  doc.emit('input'); t.flush(); assert.equal(cleared, 0, 'another editor cannot clear this Undo');
  input.textContent = 'bbbbbbbb'; card.emit('input', { target: input });
  localObserver([mutation(input, [textNode(input)])]); t.flush();
  assert.equal(cleared, 1, 'own real edit clears Undo once even with both signals');
  cleanup(); assert.equal(t.frames.size, 0); assert.equal(card.listeners.get('input').size, 0);
});
function liveReads() {
  let active = 'A', requests = 0, acks = [], failAck = false, fetchGate = null;
  let version = { ms: 1, size: 10 }; const cleanups = [];
  const c = hostContext({ Date, Number, AbortController, timersDisposed: false,
    document: { hidden: false }, ROOT: { getAttribute: () => 'active' },
    activeSessionId: () => active, visibleSessionId: () => active,
    window: { fetch: async () => { requests++; if (fetchGate) await fetchGate; return { ok: true, json: async () => ({ ok: true, version }) }; } },
    fairyHomeAct: async (body) => { acks.push(body); return failAck ? null : { ok: true }; },
    track: (fn) => cleanups.push(fn),
  });
  const sharedCursor = fs.readFileSync(new URL('../lib/shared/read-cursor.js', import.meta.url), 'utf8').replace(/^export /gm, '');
  vm.runInContext(sharedCursor + slice("      let liveReadKey = '';", '      const heartbeat =') + '\nglobalThis.ack = ackLiveRead;', c);
  return { c, acks, get requests() { return requests; }, set active(s) { active = s; }, set fail(v) { failAck = v; },
    set version(v) { version = v; }, set gate(v) { fetchGate = v; }, dispose() { c.timersDisposed = true; cleanups.forEach((fn) => fn()); } };
}
await test('Read acknowledgement is lightweight and caches only successfully acknowledged log sizes', async () => {
  const s = liveReads(); s.fail = true; await s.c.ack(true); await flushAsync(); s.fail = false; await s.c.ack(true); await flushAsync();
  metrics.readAckAfterRetry = s.acks.length; assert.equal(s.acks.length, 2, 'failed ACK must be retried');
  assert.equal(s.acks[0].reply, 'ack'); await s.c.ack(true); await flushAsync(); assert.equal(s.acks.length, 2);
  s.version = { ms: 2, size: 10 }; await s.c.ack(true); await flushAsync(); assert.equal(s.acks.length, 2, 'new observation time alone never rewrites the read file');
  s.version = { ms: 3, size: 11 }; await s.c.ack(true); await flushAsync(); assert.equal(s.acks.length, 3, 'new log bytes require another ACK');
});
await test('Read acknowledgement never overlaps, commits after navigation or survives disposal', async () => {
  const s = liveReads(); let release; s.gate = new Promise((r) => { release = r; });
  const first = s.c.ack(true); const second = s.c.ack(true); metrics.readConcurrentGets = s.requests;
  s.active = 'B'; release(); await first; await second; await flushAsync();
  assert.equal(s.requests, 1); assert.equal(s.acks.length, 0, 'late response cannot mark a session after navigation');
  const next = liveReads(); let finish; next.gate = new Promise((r) => { finish = r; });
  const pending = next.c.ack(true); next.dispose(); finish(); await pending; await flushAsync();
  assert.equal(next.acks.length, 0, 'disposed plugin generation cannot acknowledge late responses');
});
await test('Projection signals subscribe once, update values only and release the old Session', () => {
  const t = clock(), cleanups = [], keys = ['contextPressure', 'contextBreakdown', 'tokenUsage', 'sessionStats', 'agentTeam', 'inbox'];
  let active = 'A', values = 0, recall = 0, pending = 0;
  const face = () => { const listeners = new Set(); return { listeners, getSnapshot: () => undefined,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }, emit() { for (const fn of listeners) fn(); } }; };
  const session = () => { const base = face(), faces = Object.fromEntries(keys.map((key) => [key, face()]));
    return Object.assign(base, { faces, projections: { faceOf: (key) => faces[key] } }); };
  const A = session(), B = session();
  const c = hostContext({ ctx: { get: () => ({ binding: (id) => ({ session: id === 'A' ? A : B }) }) },
    visibleSessionId: () => active, timersDisposed: false,
    queueValues: () => { if (!pending) pending = t.requestAnimationFrame(() => { pending = 0; values++; }); },
    reconcileRecall: () => recall++, track: (fn) => cleanups.push(fn),
  });
  vm.runInContext(slice('      let signalSession = null;', '      const setWave =') + '\nglobalThis.sync = syncSessionSignals;', c);
  for (let i = 0; i < 100; i++) c.sync();
  const subscriptions = (s) => s.listeners.size + Object.values(s.faces).reduce((sum, f) => sum + f.listeners.size, 0);
  metrics.sessionSubscriptions = subscriptions(A); assert.equal(subscriptions(A), 7, 'one lifecycle + six exact-key faces, no duplicate subscriptions');
  for (const key of keys) A.faces[key].emit(); A.emit(); t.flush();
  assert.equal(values, 1, 'all projection notifications in one frame share one value pass'); assert.equal(recall, 1);
  active = 'B'; c.sync(); assert.equal(subscriptions(A), 0); assert.equal(subscriptions(B), 7);
  A.emit(); A.faces.contextPressure.emit(); t.flush(); assert.equal(values, 1, 'old Session cannot invalidate visible chrome');
  c.timersDisposed = true; cleanups.forEach((fn) => fn()); assert.equal(subscriptions(B), 0);
});
await test('Session-manager HMR remounts its child fiber and ignores late script callbacks', async () => {
  const win = {}, scripts = []; let mounts = 0, releases = 0;
  const makeLoader = () => {
    const cleanups = [];
    const c = hostContext({ window: win, require() {}, React: {}, console,
      document: { createElement: () => ({ remove() { this.removed = true; } }), head: { appendChild: (node) => scripts.push(node) } },
      ctx: { plugin: () => { mounts++; return { dispose: () => releases++ }; } }, track: (fn) => cleanups.push(fn),
    });
    vm.runInContext(slice('      let smLoading = null;', '      // No idle prefetch of the 417KB manager chunk') + '\nglobalThis.ensure = ensureSessionManager;', c);
    return { c, dispose: () => cleanups.splice(0).forEach((fn) => fn()) };
  };
  const old = makeLoader(), pending = old.c.ensure(), late = scripts[0].onload;
  let settled = false, settledValue;
  pending.then((result) => { settled = true; settledValue = result; });
  old.dispose(); await flushAsync();
  assert.equal(settled, true, 'dispose settles a loader that never completed'); assert.equal(settledValue, false);
  win.__fairySessionManagerFactory = () => ({ apply() {} }); late(); await flushAsync();
  assert.equal(mounts, 0); assert.equal(win.__fairySessionManagerLoaded, undefined);
  const current = makeLoader(); assert.equal(await current.c.ensure(), true); assert.equal(mounts, 1);
  assert.equal(await current.c.ensure(), true); assert.equal(mounts, 1, 'same generation only mounts once');
  current.dispose(); assert.equal(win.__fairySessionManager, undefined); assert.equal(win.__fairySessionManagerLoaded, undefined); assert.equal(releases, 1);
  const next = makeLoader(); assert.equal(await next.c.ensure(), true); assert.equal(mounts, 2, 'HMR reuses code but remounts the child fiber'); next.dispose();
});
console.log(JSON.stringify({ source: baseline ? 'HEAD baseline' : 'working source', metrics, passed: passed.length, failed }, null, 2));
if (failed.length) process.exitCode = 1;
