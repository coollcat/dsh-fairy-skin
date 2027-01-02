// Unit test for the host list acceleration: real modules, fake services, no DSH boot.
// Run: node tools/test-list-accel.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { installListAccel, listAccelStats } = await import('../lib/list-accel.js');

const dir = mkdtempSync(join(tmpdir(), 'fairy-accel-'));
// Keep the persisted header index out of the real profile: the memo resolves
// its file from DSH_HOME on every write.
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'fairy-accel-home-'));
const files = [];
for (let index = 0; index < 4; index += 1) {
  const path = join(dir, `session-${index}.jsonl.zstd`);
  writeFileSync(path, `header-${index}`);
  files.push(path);
}

// ── fake persistence: header parse counted through the prototype method ──
class FakePersistence {
  constructor() {
    this.parses = 0;
  }

  async readGenerationHeader(selected, expectedId) {
    assert.equal(expectedId, undefined);
    this.parses += 1;
    return { header: { id: selected.sourcePath }, from: selected.sourcePath };
  }

  async list() {
    return files.map(path => this.readGenerationHeader({ sourcePath: path }, undefined));
  }
}
const persistence = new FakePersistence();

// ── fake controller list state: cold rows are expensive, live rows are fresh ──
class FakeListState {
  constructor(ctx) {
    this.ctx = ctx;
    this.scans = 0;
    this.live = [];
  }

  summaryFor(session) {
    return {
      sessionId: session.id, updatedAt: session.updatedAt, running: true, cold: false,
      ...(session.origin ? { origin: session.origin } : {}),
    };
  }

  async list() {
    this.scans += 1;
    const cold = files.map((path, index) => ({
      sessionId: `cold-${index}`, updatedAt: index, running: false, cold: true, source: path,
    }));
    const live = this.live.map(session => this.summaryFor(session));
    return [...live, ...cold].sort((left, right) => right.updatedAt - left.updatedAt);
  }
}

const listeners = new Map();
const effects = [];
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
  effect: (fn) => { effects.push(fn()); return () => {}; },
  on: (name, fn) => {
    const list = listeners.get(name) ?? [];
    list.push(fn);
    listeners.set(name, list);
    return () => {};
  },
  get: (name) => ({ sessionPersistence: persistence, sessionController: controller })[name],
};
const listState = new FakeListState(ctx);
const controller = { listState };
// The accel summarizes live Sessions from the registry service on the list state's own ctx.
ctx.sessions = { list: () => listState.live };

const installed = installListAccel(ctx);
assert.deepEqual({ headers: installed.headers, list: installed.list }, { headers: true, list: true });

// ── header memo: one parse per file, revalidated by stat ──
await persistence.list();
const firstParses = persistence.parses;
assert.equal(firstParses, files.length, 'one parse per generation');
await persistence.list();
assert.equal(persistence.parses, firstParses, 'second listing reuses parsed headers');
const stats = listAccelStats(ctx);
assert.equal(stats.headers.misses, files.length);
assert.equal(stats.headers.hits, files.length, 'second listing hit every cached header');

// Appending to a generation invalidates only that file.
const appended = `${files[0]}.appended`;
writeFileSync(files[0], 'header-0-plus-batch');
assert.ok(statSync(files[0]).size > 0);
await persistence.list();
assert.equal(persistence.parses, firstParses + 1, 'a changed file is parsed again');

// A replacement at the same path also invalidates (different inode or size).
rmSync(files[1]);
writeFileSync(files[1], 'header-1-replaced');
await persistence.list();
assert.equal(persistence.parses, firstParses + 2, 'a replaced file is parsed again');

// ── cold list cache: one expensive scan, then cold rows served from memory ──
const warm = await listState.list();
assert.equal(listState.scans, 1, 'first call scans');
assert.equal(warm.length, files.length);

const again = await listState.list();
assert.equal(listState.scans, 1, 'second call does not rescan');
assert.equal(again.length, warm.length);

// Live rows are never cached: a running Session is summarized on every call.
listState.live = [{ id: 'live-1', updatedAt: 999 }];
const withLive = await listState.list();
assert.equal(withLive[0].sessionId, 'live-1', 'live row leads by updatedAt');
assert.equal(withLive[0].running, true);
listState.live[0].updatedAt = 1000;
const moved = await listState.list();
assert.equal(moved[0].updatedAt, 1000, 'live updates are visible immediately');
assert.equal(listState.scans, 1, 'live updates never force a scan');
assert.equal(listeners.get('session/created'), undefined, 'creating a live Session never scans the cold corpus');
await new Promise((resolve) => setTimeout(resolve, 3100));
assert.equal(listState.scans, 1, 'boot warm is skipped after the first request populated the cache');

// A disposed Session is published into the cold half before it disappears.
for (const listener of listeners.get('session/disposed') ?? []) {
  listener({ id: 'cold-2', updatedAt: 500 });
}
const afterDispose = await listState.list();
const restored = afterDispose.find(row => row.sessionId === 'cold-2');
assert.ok(restored, 'disposed Session stays listed');
assert.equal(restored.updatedAt, 500, 'disposed row carries its last summary');
await new Promise((resolve) => setTimeout(resolve, 1500));
const scansAfterNormalDispose = listState.scans;

// A subagent teardown is also published, but it must not trigger a full
// corpus rescan: dozens of children dispose during normal team work.
for (const listener of listeners.get('session/disposed') ?? []) {
  listener({ id: 'sub-1', updatedAt: 501, origin: 'subagent' });
}
const afterSubagent = await listState.list();
assert.ok(afterSubagent.find(row => row.sessionId === 'sub-1'), 'subagent row stays listed');
await new Promise((resolve) => setTimeout(resolve, 1400));
assert.equal(listState.scans, scansAfterNormalDispose, 'subagent teardown does not force a cold scan');

// ── shape guards: a missing controller leaves stock behavior alone ──
const bare = {
  logger: { info() {}, warn() {}, error() {} },
  effect: () => () => {},
  on: () => () => {},
  get: (name) => (name === 'sessionPersistence' ? persistence : undefined),
};
const partial = installListAccel(bare);
assert.equal(partial.list, false, 'no controller means no list hook');
assert.ok(partial.reasons.includes('no-controller'));

/** Each isolated harness starts with no restored cold half from a previous case. */
function clearPersistedColdRows() {
  rmSync(join(process.env.DSH_HOME, 'storages', 'fairy-skin', 'list-cold-rows.json'), { force: true });
}

function listHarness(ListState, { keepColdRows = false } = {}) {
  if (!keepColdRows) clearPersistedColdRows();
  const listeners = new Map();
  const cleanups = [];
  const emitted = [];
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    effect: (install) => { const cleanup = install(); if (typeof cleanup === 'function') cleanups.push(cleanup); },
    on: (name, fn) => {
      const list = listeners.get(name) || [];
      list.push(fn);
      listeners.set(name, list);
      return () => {
        const next = listeners.get(name) || [];
        listeners.set(name, next.filter((entry) => entry !== fn));
      };
    },
    emit: (name, ...args) => { emitted.push([name, ...args]); },
    get: (name) => (name === 'sessionController' ? controller : undefined),
  };
  const state = new ListState(ctx);
  state.ctx = ctx;
  const controller = { listState: state };
  ctx.sessions = { list: () => state.live || [] };
  const installed = installListAccel(ctx);
  return { ctx, state, controller, listeners, cleanups, installed, emitted };
}

// A failed first scan must keep the original error contract, not return [].
class FailingListState {
  constructor() { this.scans = 0; this.live = []; }
  async list(signal) {
    this.scans += 1;
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (this.scans === 1) throw new Error('scan failed');
    return [{ sessionId: 'cold', updatedAt: 1 }];
  }
  summaryFor(session) { return { sessionId: session.id, updatedAt: session.updatedAt }; }
}
clearPersistedColdRows();
const failing = listHarness(FailingListState);
await assert.rejects(failing.state.list(), /scan failed/);
assert.deepEqual((await failing.state.list()).map((row) => row.sessionId), ['cold']);
const aborted = new AbortController();
aborted.abort();
await assert.rejects(failing.state.list(aborted.signal), { name: 'AbortError' });
failing.cleanups.forEach((cleanup) => cleanup());

// A live summary failure falls back to the stock list instead of dropping a row.
class SummaryFailureListState {
  constructor() { this.scans = 0; this.live = []; }
  async list() {
    this.scans += 1;
    return [{ sessionId: 'cold', updatedAt: 1 }, ...this.live.map((session) => ({ sessionId: session.id, updatedAt: session.updatedAt }))]
      .sort((left, right) => right.updatedAt - left.updatedAt);
  }
  summaryFor() { throw new Error('summary failed'); }
}
const summaryFailure = listHarness(SummaryFailureListState);
await summaryFailure.state.list();
summaryFailure.state.live = [{ id: 'live', updatedAt: 2 }];
const fallbackRows = await summaryFailure.state.list();
assert.deepEqual(fallbackRows.map((row) => row.sessionId), ['live', 'cold']);
assert.equal(summaryFailure.state.scans, 2, 'summary failure performs one stock fallback scan');
summaryFailure.cleanups.forEach((cleanup) => cleanup());

// An event arriving during a scan dirties the cache and forces one follow-up scan.
let releaseFirstScan;
const firstScanGate = new Promise((resolve) => { releaseFirstScan = resolve; });
class DirtyListState {
  constructor() { this.scans = 0; this.live = []; }
  async list() {
    const scan = ++this.scans;
    if (scan === 1) await firstScanGate;
    return [{ sessionId: scan === 1 ? 'stale' : 'fresh', updatedAt: scan }];
  }
  summaryFor(session) { return { sessionId: session.id, updatedAt: session.updatedAt }; }
}
const dirty = listHarness(DirtyListState);
const pending = dirty.state.list();
await Promise.resolve();
for (const listener of dirty.listeners.get('session/disposed') || []) listener({ id: 'gone', updatedAt: 0 });
releaseFirstScan();
assert.deepEqual((await pending).map((row) => row.sessionId), ['fresh']);
assert.equal(dirty.state.scans, 2, 'a lifecycle event during refresh is not lost');
dirty.cleanups.forEach((cleanup) => cleanup());

// A later process serves the persisted cold half before scanning again.
{
  // A fresh base class: the marker lives on each patched prototype, and an
  // inherited one would route this harness through an earlier closure.
  class ColdOnly {
    constructor(ctx) { this.ctx = ctx; this.scans = 0; this.live = []; this.extra = []; this.drop = new Set(); }
    summaryFor(session) { return { sessionId: session.id, updatedAt: session.updatedAt }; }
    async list() {
      this.scans += 1;
      return [{ sessionId: 'a', updatedAt: 1 }, { sessionId: 'b', updatedAt: 2 }, ...this.extra]
        .filter((row) => !this.drop.has(row.sessionId));
    }
  }
  const first = listHarness(ColdOnly);
  const warmRows = await first.state.list();
  assert.ok(warmRows.length > 0, 'first process scans once');
  const coldFile = join(process.env.DSH_HOME, 'storages', 'fairy-skin', 'list-cold-rows.json');
  assert.ok(statSync(coldFile).size > 0, 'cold rows are persisted');
  first.cleanups.forEach((cleanup) => cleanup());

  const scansBefore = first.state.scans;
  const second = listHarness(ColdOnly, { keepColdRows: true });
  second.state.extra = [{ sessionId: 'c', updatedAt: 3 }];
  second.state.drop = new Set(['b']);
  const restored = await second.state.list();
  assert.equal(second.state.scans, 0, 'restored rows answer before any scan starts');
  assert.deepEqual(restored.map((row) => row.sessionId), warmRows.map((row) => row.sessionId));
  assert.equal(second.emitted.length, 0, 'restored cache announces nothing before the scan');
  await new Promise((resolve) => setTimeout(resolve, 4300));
  assert.equal(second.state.scans, 1, 'one deferred scan revalidates the restored rows');
  assert.deepEqual(
    second.emitted.filter(([name]) => name === 'api-session/added').map(([, row]) => row.sessionId),
    ['c'],
    'a Session missing from the restored cache is announced after the scan',
  );
  assert.deepEqual(
    second.emitted.filter(([name]) => name === 'api-session/removed').map(([, id]) => id),
    ['b'],
    'a Session deleted from the restored cache is removed after the scan',
  );
  assert.deepEqual((await second.state.list()).map((row) => row.sessionId), ['a', 'c']);
  assert.ok(scansBefore >= 1);
  second.cleanups.forEach((cleanup) => cleanup());
}

// Disposal restores the live prototype and removes lifecycle listeners.
const originalList = DirtyListState.prototype.list;
// The previous cleanup already restored it; install a fresh instance to verify.
const lifecycle = listHarness(DirtyListState);
const patchedList = DirtyListState.prototype.list;
assert.notEqual(patchedList, originalList);
lifecycle.cleanups.forEach((cleanup) => cleanup());
assert.equal(DirtyListState.prototype.list, originalList);
assert.equal(Object.getPrototypeOf(lifecycle.state)[Symbol.for('fairy-skin.list-accel.v2')], undefined);
assert.equal(lifecycle.listeners.get('session/disposed')?.length || 0, 0);

for (const cleanup of effects) cleanup();
rmSync(dir, { recursive: true, force: true });
console.log('test-list-accel: ok');
