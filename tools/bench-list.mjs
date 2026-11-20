// Benchmark the host Session list: mount the real JSONL persistence service
// against a session root, time `list()` before and after the header memo, and
// report the memo's hit/miss counters.
// Run: node tools/bench-list.mjs [--sessions <dir>]
import { performance } from 'node:perf_hooks';

const root = process.argv.includes('--sessions')
  ? process.argv[process.argv.indexOf('--sessions') + 1]
  : `${process.env.HOME}/.dsh/sessions`;

const dshModules = '/home/ubuntu/.npm-global/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai';
const { Context } = await import(`${dshModules}/cordis/lib/index.js`);
const persistence = await import(`${dshModules}/dsh-session-persistence-jsonl/lib/index.js`);
const { installListAccel } = await import('../lib/list-accel.js');

const ctx = new Context();
await ctx.plugin(persistence, { root, compression: 'zstd', listConcurrency: 24 });
const service = ctx.get('sessionPersistence');
if (service === undefined) throw new Error('sessionPersistence did not register');

const time = async (label) => {
  const started = performance.now();
  const rows = await service.list();
  const ms = Math.round(performance.now() - started);
  console.log(`${label}: ${ms}ms rows=${rows.length}`);
  return ms;
};

console.log(`sessions root: ${root}`);
await time('baseline list 1');
await time('baseline list 2');
await time('baseline list 3');

const installed = installListAccel({
  get: (name) => (name === 'sessionPersistence' ? service : undefined),
  logger: { info() {}, warn() {}, error() {} },
  on: () => () => {},
  effect: () => () => {},
});
console.log('installed', JSON.stringify(installed));

await time('memo list 1');
await time('memo list 2');
await time('memo list 3');

const mark = Object.getPrototypeOf(service)[Symbol.for('fairy-skin.list-accel.header')];
console.log('header memo', JSON.stringify(mark?.stats?.() ?? null));
process.exit(0);
