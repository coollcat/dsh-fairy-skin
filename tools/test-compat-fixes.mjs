// Compatibility fixes: enabled gate, embedded-chat isolation, queue and recall
// safety, and host cache cancellation. Real modules or source slices; no browser.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { hostSelector } from '../lib/shared/host-classes.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const { readFileSync } = await import('node:fs');
const source = readFileSync(join(root, 'src/client/parts/40-apply.js'), 'utf8');
// Client slices call the host-class helper; every VM context must expose it.
const sendSelector = `${hostSelector('GRgSLq_primary')}, .fairy-send`;
const hostContext = (globals = {}) => vm.createContext({ hostSelector, ...globals });
const slice = (start, end) => {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `source boundaries: ${start}`);
  return source.slice(a, b);
};

test('startup restore is installed only after the enabled gate', () => {
  const gate = source.indexOf('if (!enabled) {');
  const install = source.indexOf('installRestorePolicy(ctx)');
  assert.ok(gate > 0 && install > gate, 'restore must not patch native behaviour while the skin is off');
});

test('dispose restores the native surface even when the host preloaded the sheet', () => {
  const cleanup = slice('      // disposal', '      if (typeof ctx !== \'undefined\'');
  assert.match(cleanup, /ROOT\.removeAttribute\('data-fairy-skin'\)/);
  assert.doesNotMatch(cleanup, /fairy-early-css/);
});

function contextmenuHarness() {
  const calls = [];
  const targets = {
    side: { closest: (selector) => selector === '[data-sidebar-chat]' ? {} : null },
    card: null,
  };
  const card = { id: 'main' };
  targets.card = card;
  const anchor = {
    closest: (selector) => {
      if (selector === '[data-sidebar-chat]') return null;
      if (selector === sendSelector) return anchor;
      if (selector === '[data-composer-card]') return card;
      return null;
    },
  };
  const c = hostContext({
    composerCard: card,
    openSendMenu: (node) => calls.push(['menu', node]),
    event: { target: anchor, clientX: 1, clientY: 2, preventDefault() { calls.push('prevent'); }, stopPropagation() {} },
  });
  vm.runInContext(slice('      const onSendContextMenu =', '      document.addEventListener(\'contextmenu\''), c);
  return { c, calls, targets, anchor };
}

test('send context menu ignores embedded Sidebar chats and undecorated cards', () => {
  const h = contextmenuHarness();
  // The handler reads event.target; drive it through the captured function.
  const run = h.c.event.target;
  const fire = (target) => {
    h.c.event = { target, clientX: 1, clientY: 2, preventDefault() { h.calls.push('prevent'); }, stopPropagation() {} };
    h.c.event.target = target;
    vm.runInContext('onSendContextMenu(event)', h.c);
  };
  fire(h.targets.side);
  assert.equal(h.calls.length, 0, 'sidebar chat keeps its native menu');
  fire(h.anchor);
  assert.equal(h.calls.filter((entry) => entry === 'prevent').length, 1, 'main composer opens the Fairy menu');
  const foreign = { closest: (selector) => {
    if (selector === '[data-sidebar-chat]') return null;
    if (selector === sendSelector) return foreign;
    if (selector === '[data-composer-card]') return { id: 'other' };
    return null;
  } };
  fire(foreign);
  assert.equal(h.calls.filter((entry) => entry === 'prevent').length, 1, 'another composer card is not hijacked');
});

function queueHarness({ attachments = false, session = true } = {}) {
  const notices = [];
  const prompts = [];
  const slot = { childElementCount: attachments ? 1 : 0 };
  const card = {
    querySelector: (selector) => selector === '[data-slot="conversation.input.attachments"]' ? slot : null,
  };
  const binding = {
    session: session ? { prompt: async (content, mode) => { prompts.push([content, mode]); return { ok: true }; } } : null,
  };
  const c = hostContext({
    menuCard: card,
    menuSessionId: 's1',
    composerCardNode: () => card,
    activeSessionId: () => 's1',
    visibleSessionId: () => 's1',
    readComposerText: () => 'hello',
    writeComposerText: () => true,
    suppressFocusAfterSend() {},
    ensureDraftCleared() {},
    showFairyToast: (text) => notices.push(text),
    ctx: { get: () => ({ binding: () => binding }) },
    menu: { remove() {} },
  });
  vm.runInContext("const queue = { addEventListener: (type, fn) => { if (type === 'click') globalThis.fire = fn; } };\n"
    + slice("      queue.addEventListener('click'", '        const head = make('), c);
  return { notices, prompts, run: async () => { await c.fire({ preventDefault() {}, stopPropagation() {} }); } };
}

test('queue send refuses attachments and never falls back to an immediate send', async () => {
  const h = queueHarness({ attachments: true });
  await h.run();
  assert.equal(h.prompts.length, 0);
  assert.ok(h.notices.some((text) => text.includes('仅支持文字')), h.notices.join('|'));
  const noSession = queueHarness({ session: false });
  await noSession.run();
  assert.ok(noSession.notices.some((text) => text.includes('不可用')), noSession.notices.join('|'));
});

test('queue send submits text only when the native attachment slot is empty', async () => {
  const h = queueHarness();
  await h.run();
  assert.deepEqual(h.prompts[0][1], 'queue');
});

test('recall payload refuses durable attachments', () => {
  const c = hostContext({});
  vm.runInContext(slice('      const recallPayloadOf =', '      const recallText =')
    + '\nglobalThis.payload = recallPayloadOf;', c);
  assert.equal(c.payload({ content: [{ type: 'text', text: ' hi ' }] }).hasAttachment, false);
  assert.equal(c.payload({ content: [{ type: 'text', text: 'hi' }, { type: 'image', attachment: {} }] }).hasAttachment, true);
});

function recallMatchHarness() {
  const c = hostContext({});
  vm.runInContext(slice('      const recallPayloadOf =', '      const recallBubbleText =')
    + '\nglobalThis.match = recallMatch;', c);
  return c.match;
}

test('recall matches a pending row by normalized text and skips attachment rows', () => {
  const match = recallMatchHarness();
  const rows = [
    { id: 'a', content: [{ type: 'text', text: 'hello\n  world' }] },
    { id: 'b', content: [{ type: 'text', text: 'with image' }, { type: 'image', attachment: {} }] },
  ];
  assert.equal(match(rows, 'hello world').id, 'a');
  assert.equal(match(rows, 'with image'), null, 'a row holding an attachment is never offered');
  assert.equal(match(rows, ''), null);
});

test('recall falls back to a stable prefix for paged long prompts', () => {
  const match = recallMatchHarness();
  const long = 'please refactor the session manager so the sidebar keeps one scroll surface';
  const rows = [{ id: 'a', content: [{ type: 'text', text: long + ' and update every test' }] }];
  assert.equal(match(rows, long).id, 'a');
  assert.equal(match(rows, 'unrelated short text'), null);
});

function recallReconcileHarness(rows) {
  const state = { rows, button: null, appended: 0, last: null };
  const actions = {
    querySelector: (selector) => selector === ':scope > .fairy-recall' ? state.button : null,
    appendChild: (node) => {
      state.button = node;
      node.parentElement = actions;
      state.appended += 1;
    },
  };
  const body = { textContent: 'hello world' };
  const bubble = {
    querySelector: (selector) => selector === '[data-message-bubble]' ? body
      : selector === '[data-clock="start"]' ? actions : null,
  };
  const flow = {
    querySelectorAll: (selector) => selector === '[data-pending-steering], [data-submission-echo]'
      ? [bubble] : [],
  };
  const session = {
    getSnapshot: () => ({ subagent: null }),
    projections: { faceOf: () => ({ getSnapshot: () => ({ 'next-turn': state.rows, 'next-step': [] }) }) },
  };
  const element = (tag, cls, attrs) => {
    const node = {
      tag, cls, attrs, textContent: '', disabled: false, parentElement: null,
      addEventListener: () => {},
      remove: () => { if (state.button === node) state.button = null; },
    };
    state.last = node;
    return node;
  };
  const c = hostContext({
    activeSessionId: () => 's1',
    ctx: { get: () => ({ binding: () => ({ session }) }) },
    composerCardNode: () => ({ closest: () => ({ querySelector: () => flow }) }),
    document: { querySelector: () => flow },
    make: element,
    showFairyToast: () => {},
    readComposerText: () => '',
    writeComposerTextVerified: async () => true,
  });
  vm.runInContext(slice('      const recallFlow =', '      const queueRecallProbe =')
    + '\nglobalThis.reconcile = reconcileRecall;', c);
  return { state, reconcile: c.reconcile };
}

test('recall action sits in the message action row while the occurrence is pending', () => {
  const h = recallReconcileHarness([{ id: 'a', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello world' }] }]);
  h.reconcile();
  assert.equal(h.state.appended, 1);
  assert.equal(h.state.last.cls, 'fairy-recall');
  h.reconcile();
  assert.equal(h.state.appended, 1, 'a second pass reuses the button');
});

test('recall action disappears once the Agent claims the row', () => {
  const h = recallReconcileHarness([{ id: 'a', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello world' }] }]);
  h.reconcile();
  assert.ok(h.state.button);
  h.state.rows = [];
  h.reconcile();
  assert.equal(h.state.button, null);
});

test('hero surface ignores hidden retained and Sidebar-embedded heroes', () => {
  const make = (visible, embedded) => ({
    closest: (selector) => selector === '[data-sidebar-chat]' && embedded ? {} : null,
    getBoundingClientRect: () => ({ width: visible ? 100 : 0, height: visible ? 20 : 0 }),
  });
  const run = (nodes) => {
    const attrs = new Map();
    const c = hostContext({
      document: { querySelectorAll: () => nodes },
      ROOT: {
        setAttribute: (key, value) => attrs.set(key, value),
        getAttribute: (key) => attrs.get(key) ?? null,
      },
      surfaceDirty: true,
      q: () => null,
      setAttrIf: (node, key, value) => node && node.setAttribute(key, value),
    });
    vm.runInContext(slice('      const syncSurfaceFlags =', '      // eye motion')
      + '\nglobalThis.surface = syncSurfaceFlags;', c);
    c.surface();
    return attrs.get('data-fairy-surface');
  };
  assert.equal(run([make(false, false)]), 'active', 'hidden retained hero is not the surface');
  assert.equal(run([make(true, true)]), 'active', 'Sidebar hero does not flip the page');
  assert.equal(run([make(false, false), make(true, false)]), 'hero');
});

test('host acceleration is created and disposed with the settings', () => {
  const host = readFileSync(join(root, 'lib/index.js'), 'utf8');
  assert.match(host, /installSettings\(ctx, \(patch\) => \{/);
  assert.match(host, /Object\.hasOwn\(patch, 'enabled'\) \|\| Object\.hasOwn\(patch, 'passiveSessionOpen'\)/);
  assert.match(host, /const wantEnabled = settings\.enabled !== false;/);
  assert.match(host, /if \(!wantEnabled\) \{ disposeAccel\(\); return; \}/);
  assert.match(host, /if \(accelChild && accelPassive === wantPassive\) return;/);
  assert.match(host, /ctx\.effect\(\(\) => \(\) => disposeAccel\(\)\)/);
});

test('list cache shares a scan without sharing one caller\'s cancellation', async () => {
  process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'fairy-compat-home-'));
  const { installListAccel } = await import('../lib/list-accel.js');
  let release;
  const scan = new Promise((resolve) => { release = resolve; });
  class FakeList {
    constructor() { this.scans = 0; }
    summaryFor(session) { return { sessionId: session.id, updatedAt: 1 }; }
    list() { this.scans += 1; return scan.then(() => [{ sessionId: 'cold', updatedAt: 1 }]); }
  }
  const listState = new FakeList();
  const controller = { listState };
  const ctx = {
    logger: { warn() {} },
    effect: (fn) => { fn(); return () => {}; },
    on: () => () => {},
    get: (name) => ({ sessionController: controller })[name],
  };
  installListAccel(ctx);
  const first = new AbortController();
  const second = new AbortController();
  const a = listState.list(first.signal);
  const b = listState.list(second.signal);
  await Promise.resolve();
  first.abort(new Error('first caller cancelled'));
  release();
  await assert.rejects(a, /first caller cancelled/);
  const rows = await b;
  assert.deepEqual(rows.map((row) => row.sessionId), ['cold']);
  assert.equal(listState.scans, 1);
  rmSync(process.env.DSH_HOME, { recursive: true, force: true });
});

test('disposed list cache never writes a late scan', async () => {
  process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'fairy-compat-home-'));
  const { installListAccel } = await import('../lib/list-accel.js');
  let release;
  const scan = new Promise((resolve) => { release = resolve; });
  const cleanups = [];
  class FakeList {
    summaryFor(session) { return { sessionId: session.id, updatedAt: 1 }; }
    list() { return scan.then(() => [{ sessionId: 'late', updatedAt: 1 }]); }
  }
  const listState = new FakeList();
  const ctx = {
    logger: { warn() {} },
    effect: (fn) => { cleanups.push(fn()); },
    on: () => () => {},
    get: (name) => ({ sessionController: { listState } })[name],
  };
  installListAccel(ctx);
  const pending = listState.list();
  await Promise.resolve();
  cleanups.forEach((dispose) => dispose());
  release();
  await pending.catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(existsSync(join(process.env.DSH_HOME, 'storages', 'fairy-skin', 'list-cold-rows.json')), false);
  rmSync(process.env.DSH_HOME, { recursive: true, force: true });
});
