// Unit test for the host list acceleration: real modules, fake services, no DSH boot.
// Run: node tools/test-list-accel.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { installListAccel, listAccelStats } = await import('../lib/list-accel.js');

const dir = mkdtempSync(join(tmpdir(), 'fairy-accel-'));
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
    return { sessionId: session.id, updatedAt: session.updatedAt, running: true, cold: false };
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

// A disposed Session is published into the cold half before it disappears.
for (const listener of listeners.get('session/disposed') ?? []) {
  listener({ id: 'cold-2', updatedAt: 500 });
}
const afterDispose = await listState.list();
const restored = afterDispose.find(row => row.sessionId === 'cold-2');
assert.ok(restored, 'disposed Session stays listed');
assert.equal(restored.updatedAt, 500, 'disposed row carries its last summary');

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

rmSync(dir, { recursive: true, force: true });
console.log('test-list-accel: ok');
