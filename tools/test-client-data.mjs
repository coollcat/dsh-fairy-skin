// Data-path regressions: real settings/map helpers with controlled I/O and clocks.
// No browser session, personal data or external services are needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const shell = readFileSync(new URL('../src/client/parts/10-shell.js', import.meta.url), 'utf8');
const map = readFileSync(new URL('../src/client/parts/30-map.js', import.meta.url), 'utf8');
const section = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `missing source boundaries: ${start}`);
  return source.slice(from, to);
};
const settle = async () => { for (let i = 0; i < 16; i += 1) await Promise.resolve(); };

function settingsHarness() {
  const requests = [], timers = new Map(), events = [], writes = [];
  let timerId = 0, applies = 0;
  const state = { eye: true, motion: 'auto', hiddenPlugins: [] };
  const context = vm.createContext({
    fairySettings: state, SETTINGS_KEY: 'settings',
    sanitizeHidden: (rows) => rows, applyFairySettings: () => { applies += 1; },
    Event: class { constructor(type) { this.type = type; } },
    window: {
      dispatchEvent: (event) => events.push(event.type),
      localStorage: { setItem: (...args) => writes.push(args) },
      setTimeout(fn) { const id = ++timerId; timers.set(id, fn); return id; },
      clearTimeout: (id) => timers.delete(id),
      fetch(url, options = {}) {
        return new Promise((resolve, reject) => requests.push({
          url, options, fail: reject,
          succeed: (settings = {}) => resolve({ ok: true, json: async () => ({ settings }) }),
        }));
      },
    },
  });
  vm.runInContext(section(shell, '    const SETTINGS_ENDPOINT', '    const setAttrIf') + `
    globalThis.api = {
      queue: (patch) => { fairySettings = { ...fairySettings, ...patch }; queueHostPatch(patch); },
      flush: flushHostPatch, hydrate: hydrateSettingsFromHost, merge: mergeHostSettings,
      install: installSettingsSync,
      state: () => fairySettings, dirty: () => [...dirtyKeys], status: () => hostSyncState,
    };`, context);
  return {
    api: context.api, requests, events, writes, get applies() { return applies; },
    async tick() { const entries = [...timers.values()]; timers.clear(); for (const fn of entries) fn(); await settle(); },
  };
}

test('settings writes serialize and never acknowledge a newer local edit early', async () => {
  const h = settingsHarness();
  h.api.queue({ eye: false }); await h.tick();
  h.api.queue({ eye: true, motion: 'low' }); await h.tick();
  assert.equal(h.requests.length, 1, 'a slow write must not overlap the next write');
  h.requests[0].succeed({ eye: false }); await settle();
  assert.ok(h.api.dirty().includes('eye'), 'the first response cannot acknowledge a later eye value');
  h.api.merge({ eye: false, motion: 'auto' });
  assert.equal(h.api.state().eye, true, 'hydration must preserve the unsent latest eye value');
  await h.tick();
  assert.equal(h.requests.length, 2);
  assert.deepEqual(JSON.parse(h.requests[1].options.body), { eye: true, motion: 'low' });
  h.requests[1].succeed({ eye: true, motion: 'low' }); await settle();
  assert.deepEqual(Array.from(h.api.dirty()), []);
  assert.equal(h.api.status(), 'synced');
});

test('a failed settings batch is retained and retried with the next edit', async () => {
  const h = settingsHarness();
  h.api.queue({ eye: false }); await h.tick();
  h.requests[0].fail(new Error('offline')); await settle();
  assert.equal(h.api.status(), 'local');
  h.api.queue({ motion: 'low' }); await h.tick();
  assert.deepEqual(JSON.parse(h.requests[1].options.body), { eye: false, motion: 'low' });
  h.requests[1].succeed(); await settle();
  assert.deepEqual(Array.from(h.api.dirty()), []);
});

test('unchanged host settings produce no storage write or UI publication', () => {
  const h = settingsHarness();
  h.api.merge({ eye: true, motion: 'auto', hiddenPlugins: [] });
  assert.equal(h.writes.length, 0);
  assert.equal(h.applies, 0);
  assert.equal(h.events.length, 0);
});

test('concurrent hydration is shared and its stale response cannot revert a completed write', async () => {
  const h = settingsHarness();
  const first = h.api.hydrate();
  const second = h.api.hydrate();
  assert.equal(first, second, 'mounts must share their outstanding settings GET');
  await settle();
  h.api.queue({ eye: false }); await h.tick();
  h.requests[1].succeed({ eye: false }); await settle();
  assert.deepEqual(Array.from(h.api.dirty()), []);
  h.requests[0].succeed({ eye: true }); await first;
  assert.equal(h.api.state().eye, false, 'an older GET must not undo the saved choice');
});

test('an explicit flush waits for all queued writes before allowing reload', async () => {
  const h = settingsHarness();
  h.api.queue({ eye: false }); await h.tick();
  h.api.queue({ motion: 'low' });
  let finished = false;
  const flush = h.api.flush().then((ok) => { finished = true; return ok; });
  h.requests[0].succeed(); await settle();
  assert.equal(finished, false);
  assert.equal(h.requests.length, 2);
  h.requests[1].succeed();
  assert.equal(await flush, true);
  assert.equal(h.api.status(), 'synced');
});

test('settings disposal drains accepted edits and ignores late hydration', async () => {
  const h = settingsHarness(), cleanups = [];
  h.api.install({ effect: (start) => cleanups.push(start()) });
  const hydration = h.api.hydrate(); await settle();
  h.api.queue({ eye: false });
  cleanups.forEach((dispose) => dispose());
  await h.tick();
  assert.equal(h.requests.length, 2, 'the accepted edit must flush once on disposal');
  const eventsBefore = h.events.length, writesBefore = h.writes.length;
  h.requests[0].succeed({ eye: true }); await hydration;
  h.requests[1].succeed(); await settle();
  assert.equal(h.api.state().eye, false);
  assert.equal(h.events.length, eventsBefore);
  assert.equal(h.writes.length, writesBefore);
});

function mapHarness() {
  const timers = new Map(), listeners = new Map();
  let id = 0, scans = 0;
  const context = vm.createContext({
    document: {
      querySelectorAll: () => { scans += 1; return []; },
      addEventListener: (name, fn) => listeners.set(name, fn),
      removeEventListener: (name) => listeners.delete(name),
    },
    window: {
      setTimeout(fn, ms) { const key = ++id; timers.set(key, { fn, ms }); return key; },
      clearTimeout: (key) => timers.delete(key),
      requestAnimationFrame(fn) { const key = ++id; timers.set(key, { fn, ms: 0 }); return key; },
      cancelAnimationFrame: (key) => timers.delete(key),
    },
  });
  vm.runInContext(section(map, '    const FAIRY_MAP_COORD', '    // ── GenUI basemap tiles')
    + '\nglobalThis.install = installMapNavLinks;', context);
  const dispose = context.install();
  return {
    dispose, timers,
    emit: () => listeners.get('genui:fence-mounted')?.(),
    get scans() { return scans; },
    drain() {
      for (let pass = 0; timers.size; pass += 1) {
        assert.ok(pass < 10, 'map decoration must stop after bounded retries');
        const work = [...timers.values()]; timers.clear();
        for (const { fn } of work) fn();
      }
    },
  };
}

test('a burst of 100 fence mounts shares three bounded map decoration passes', () => {
  const h = mapHarness();
  for (let i = 0; i < 100; i += 1) h.emit();
  assert.ok(h.timers.size <= 3, `pending decoration callbacks: ${h.timers.size}`);
  h.drain();
  assert.ok(h.scans <= 3, `full map queries: ${h.scans}`);
  h.dispose();
});

test('disposing map controls cancels every delayed pass', () => {
  const h = mapHarness();
  h.emit(); h.dispose();
  const scans = h.scans;
  h.drain();
  assert.equal(h.scans, scans);
  assert.equal(h.timers.size, 0);
});
