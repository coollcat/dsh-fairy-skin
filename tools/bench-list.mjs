// Benchmark the host Session list: mount the real JSONL persistence service
// against a session root, time `list()` before and after the header memo, and
// report the memo's hit/miss counters.
// Run: node tools/bench-list.mjs [--sessions <dir>]
import { performance } from 'node:perf_hooks';
import { importDshModule } from './support/dsh.mjs';

const root = process.argv.includes('--sessions')
  ? process.argv[process.argv.indexOf('--sessions') + 1]
  : `${process.env.HOME}/.dsh/sessions`;

const { Context } = await importDshModule('@deepseek-ai/cordis');
const persistence = await importDshModule('@deepseek-ai/dsh-session-persistence-jsonl');
const { installListAccel } = await import('../lib/list-accel.js');

const ctx = new Context();
await ctx.plugin(persistence, { root, compression: 'zstd', listConcurrency: 24 });
const service = ctx.get('sessionPersistence');
if (service === undefined) throw new Error('sessionPersistence did not register');

const time = async (label, target = service) => {
  const started = performance.now();
  const rows = await target.list();
  const ms = Math.round(performance.now() - started);
  console.log(`${label}: ${ms}ms rows=${rows.length}`);
  return ms;
};

console.log(`sessions root: ${root}`);
await time('baseline list 1');
await time('baseline list 2');
await time('baseline list 3');

class BenchListState {
  constructor(ctx) { this.ctx = ctx; }
  async list(signal) { return service.list(signal); }
  summaryFor(session) { return { sessionId: session.id, updatedAt: session.updatedAt || 0, running: true }; }
}
const benchCtx = {
  get: (name) => (name === 'sessionPersistence' ? service : name === 'sessionController' ? controller : undefined),
  logger: { info() {}, warn() {}, error() {} },
  on: () => () => {},
  effect: () => () => {},
};
const listState = new BenchListState(benchCtx);
const controller = { listState };
benchCtx.sessions = { list: () => [] };

const installed = installListAccel(benchCtx);
console.log('installed', JSON.stringify(installed));

await time('memo list 1');
await time('memo list 2');
await time('memo list 3');
await time('cold list 1', listState);
await time('cold list 2', listState);
await time('cold list 3', listState);

const headerMark = Object.getPrototypeOf(service)[Symbol.for('fairy-skin.list-accel.header')];
const listMark = Object.getPrototypeOf(listState)[Symbol.for('fairy-skin.list-accel.v2')];
console.log('header memo', JSON.stringify(headerMark?.stats?.() ?? null));
console.log('cold cache', JSON.stringify(listMark?.stats?.() ?? null));
// The persisted index flushes on a 4s debounce; wait for it so a second run
// measures the restart path instead of an empty cache file.
await new Promise((resolve) => setTimeout(resolve, 4500));
process.exit(0);
