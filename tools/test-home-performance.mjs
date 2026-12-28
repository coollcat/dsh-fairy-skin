// In-memory host and client regressions: no browser, network or owner files.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const hostSource = readFileSync(path.join(root, 'lib/home.js'), 'utf8');
const clientSource = readFileSync(path.join(root, 'src/client/parts/20-home.js'), 'utf8');
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const flush = async () => { for (let n = 0; n < 20; n++) await Promise.resolve(); };
const homeView = (updatedAt, done) => ({
  ok: true, updatedAt, sessions: [], prefs: {}, todos: { personal: [], projects: {}, done },
});

function host() {
  const file = '/memory/storages/fairy-skin/home.json';
  const files = new Map([[file, JSON.stringify({ schema: 2, personal: [], projects: {}, read: {}, prefs: {} })]]);
  const counts = { reads: 0, writes: 0, snapshots: 0, queryLists: 0, persistenceLists: 0, stats: 0 };
  const services = { workspaceRegistry: { list: () => [] } };
  const routes = [];
  const context = vm.createContext({
    console, process: { env: { DSH_HOME: '/memory' }, pid: 1, stdout: { write() {} } },
    readFileSync(name) { if (name === file) counts.reads++; if (!files.has(name)) throw new Error('missing'); return files.get(name); },
    writeFileSync(name, text) { if (name.startsWith(file + '.')) counts.writes++; files.set(name, text); },
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); }, mkdirSync() {},
    // The fixture is a POSIX in-memory tree; use posix path semantics on every
    // platform so '/memory/...' keys match what the Host computes.
    homedir: () => '/memory', ...path.posix, randomUUID, logVersionOf: () => undefined,
    LIST_ACCEL_MARK: Symbol.for('fairy-skin.list-accel.v2'),
    Date, Map, Set, Math, Number, String, Object, Array, JSON, Promise, AbortController,
    setTimeout(fn, ms) { if (ms === 1200) queueMicrotask(fn); return { unref() {} }; },
    clearTimeout() {}, setImmediate: (fn) => queueMicrotask(fn),
  });
  // The Host imports its cursor, storage and logging rules from shared
  // modules; this VM strips imports, so inline the same sources instead of
  // second copies.
  const sharedCode = ['read-cursor.js', 'dsh-home.js', 'log.js', 'ctx.js']
    .map((name) => readFileSync(path.join(root, 'lib/shared', name), 'utf8')
      .replace(/^import .*;\n/gm, '').replace(/^export /gm, ''))
    .join('');
  const code = sharedCode + hostSource.replace(/^import .*;\n/gm, '').replace(/^export \{[\s\S]*?^\};\n/gm, '').replace(/^export /gm, '');
  vm.runInContext(code + `
    globalThis.api = { snapshot, mutate, readStore, writeStore, collectSessions, overlayLiveSessions,
      listScanReady,
      prime(rows = []) { scanCache = { at: Date.now(), rows, workspaces: [] }; },
      install(ctx) { installHome(ctx, (_ctx, route) => routes.push(route)); },
    };`, context);
  context.routes = routes;
  const ctx = { get: (name) => services[name], logger: { warn() {} } };
  const snapshot = context.api.snapshot;
  context.api.snapshot = async (...args) => { counts.snapshots++; return snapshot(...args); };
  // Count route snapshots as well, using its lexical binding.
  vm.runInContext('const originalSnapshot = snapshot; snapshot = (...args) => { countSnapshot(); return originalSnapshot(...args); };',
    Object.assign(context, { countSnapshot: () => { counts.snapshots++; } }));
  const reset = () => { for (const key of Object.keys(counts)) counts[key] = 0; };
  const call = async (body) => {
    const route = routes.find((item) => item.path === '/fairy-skin/home');
    const res = { headersSent: false, writeHead(code) { this.status = code; this.headersSent = true; }, end(text) { this.payload = text; } };
    await route.handler({ method: body ? 'POST' : 'GET' }, res, body);
    return { status: res.status, body: JSON.parse(res.payload) };
  };
  return { ...context.api, ctx, context, services, files, file, counts, reset, call };
}

test('warm GET reads owner store once; seen ack skips every snapshot', async () => {
  const h = host();
  h.prime(); h.install(h.ctx); h.reset();
  await h.call();
  assert.equal(h.counts.reads, 1);
  assert.equal(h.counts.snapshots, 1);
  assert.equal(h.counts.writes, 0);
  h.reset();
  const reply = await h.call({ op: 'seen', sessionId: 's1', version: { ms: 100, size: 10 }, reply: 'ack' });
  assert.deepEqual(reply, { status: 200, body: { ok: true } });
  assert.equal(h.counts.reads, 1);
  assert.equal(h.counts.writes, 1);
  assert.equal(h.counts.snapshots, 0);
  h.reset();
  await h.call({ op: 'seen', sessionId: 's1', version: { ms: 100, size: 10 }, reply: 'ack' });
  assert.equal(h.counts.writes, 0, 'identical ack is a no-op');
});

test('36-row markAll performs one write and snapshot, and preserves newer output', async () => {
  const h = host();
  const rows = Array.from({ length: 36 }, (_, index) => ({
    id: `s${index}`, cwd: '/work/repo', log: { ms: 200, size: index === 0 ? 20 : 10 }, running: false,
  }));
  h.prime(rows); h.install(h.ctx); h.reset();
  const items = rows.map((row) => ({ sessionId: row.id, version: { ms: 100, size: 10 } }));
  const result = await h.call({ op: 'markAll', items });
  assert.equal(h.counts.writes, 1);
  assert.equal(h.counts.reads, 2);
  assert.equal(h.counts.snapshots, 1);
  assert.deepEqual(result.body.sessions.map((row) => row.id), ['s0'], 'new bytes after rendered version stay unread');
  h.reset();
  await h.call({ op: 'markAll', items: [], reply: 'ack' });
  assert.equal(h.counts.writes, 0);
  assert.equal(h.counts.snapshots, 0);
  console.log('home markAll 36: requests 37→1, snapshots 37→1, store reads 110→2, writes 36→1');
});

test('owner state is read after asynchronous live overlay completes', async () => {
  const h = host();
  h.prime();
  const wait = deferred();
  h.services.agents = { list: () => [{ id: 'live', session: { header: { id: 'live', cwd: '/work/repo', createdAt: Date.now() } } }], get: () => ({ status: 'running' }) };
  h.services.sessionPersistence = { stat: () => wait.promise };
  const pending = h.snapshot(h.ctx);
  await flush();
  h.mutate({ op: 'add', text: 'added while GET awaited stat', scope: 'personal' });
  wait.resolve({ sizeBytes: 100 });
  const result = await pending;
  assert.equal(result.todos.personal[0].text, 'added while GET awaited stat');
});

test('corpus scan lists once and stats only the selected missing-size rows', async () => {
  const h = host();
  const now = Date.now();
  h.services.sessionQuery = { listSessions: async () => {
    h.counts.queryLists++;
    return Array.from({ length: 300 }, (_, index) => ({ header: { id: `s${index}`, cwd: '/work/repo', createdAt: now } }));
  } };
  h.services.sessionProjectionCache = { cachedSnapshot: () => ({ values: { title: 'x', sessionListMetadata: { blank: false, lastPromptAt: now } } }) };
  h.services.sessionPersistence = {
    list: async () => { h.counts.persistenceLists++; return []; },
    stat: async () => { h.counts.stats++; return { sizeBytes: 42 }; },
  };
  const result = await h.collectSessions(h.ctx, {});
  assert.equal(h.counts.queryLists, 1);
  assert.equal(h.counts.persistenceLists, 0);
  assert.equal(h.counts.stats, 36, 'at most one board of rows needs an individual size');
  assert.ok(result.slice(0, 36).every((row) => row.log.size === 42));
  assert.ok(result.slice(36).every((row) => row.log.size === undefined),
    'older rows keep the listing timestamp instead of paying a stat each');
});

test('scan narrows the corpus with the sidebar list, skips old logs and reuses unchanged rows', async () => {
  const h = host();
  const now = Date.now();
  const DAY = 24 * 3600 * 1000;
  const versions = new Map([
    ['recent', { ms: now, size: 10 }],
    ['running', { ms: now - 30 * DAY, size: 10 }],
    ['old', { ms: now - 30 * DAY, size: 10 }],
    ['sub', { ms: now, size: 10 }],
  ]);
  h.context.logVersionOf = (id) => versions.get(id);
  h.services.sessionController = {
    listState: {
      list: async () => [
        { sessionId: 'recent', updatedAt: now },
        { sessionId: 'old', updatedAt: now - 30 * DAY },
        { sessionId: 'sub', updatedAt: now, origin: 'subagent' },
        { sessionId: 'running', updatedAt: now - 30 * DAY, running: true },
      ],
    },
  };
  let listedIds = null;
  h.services.sessionQuery = {
    listSessions: async (_signal, ids) => {
      listedIds = ids;
      return (ids || []).map((id) => ({ header: { id, cwd: '/work/repo', createdAt: now } }));
    },
  };
  let snapshots = 0;
  h.services.sessionProjectionCache = {
    cachedSnapshot: () => {
      snapshots += 1;
      return { values: { title: 'measured', sessionListMetadata: { blank: false, lastPromptAt: now } } };
    },
  };
  h.services.agents = { get: (id) => (id === 'running' ? { status: 'running' } : undefined) };
  const previous = [{
    id: 'recent', title: 'cached', log: { ms: now, size: 10 }, running: false,
    updatedAt: now, project: 'repo', cwd: '/work/repo', hasTree: false, phase: 'finished',
  }];
  const rows = await h.collectSessions(h.ctx, {}, undefined, previous);
  assert.deepEqual(Array.from(listedIds), ['recent', 'running'],
    'only recent/running non-subagent ids are stat-read, not the whole corpus');
  assert.equal(snapshots, 1, 'the unchanged row is reused; only the running row is re-measured');
  assert.equal(rows.find((row) => row.id === 'recent').title, 'cached');
  assert.equal(rows.find((row) => row.id === 'running').title, 'measured');
});

test('existing live rows refresh log, title and tree with bounded stat concurrency', async () => {
  const h = host();
  let active = 0;
  let peak = 0;
  h.services.agents = {
    list: () => Array.from({ length: 40 }, (_, index) => ({ id: `s${index}`, session: { header: { id: `s${index}`, cwd: '/work/repo' } } })),
    get: () => ({ status: 'running' }),
  };
  h.services.sessionProjections = { snapshot: () => ({ values: { title: 'new title', timeline: { trees: [{ id: 't', title: 'tree', tasks: [{ id: 'leaf', parent: null, title: 'done', status: 'done' }] }] } } }) };
  h.services.sessionPersistence = { stat: async () => { active++; peak = Math.max(peak, active); await Promise.resolve(); active--; return { sizeBytes: 99 }; } };
  const scan = { rows: Array.from({ length: 40 }, (_, index) => ({ id: `s${index}`, log: { ms: 1, size: 1 }, title: 'old' })) };
  await h.overlayLiveSessions(h.ctx, scan);
  assert.ok(peak <= 8);
  assert.equal(scan.rows.length, 40);
  assert.equal(scan.rows[0].title, 'new title');
  assert.equal(scan.rows[0].baseProgress, 100);
  assert.equal(scan.rows[0].log.size, 99);
  h.services.sessionProjections.snapshot = () => ({ values: { title: 'temporary metadata only' } });
  await h.overlayLiveSessions(h.ctx, scan);
  assert.equal(scan.rows[0].hasTree, true, 'a temporarily absent timeline key must not erase a measured tree');
});

test('finished live rows reuse their cached log size instead of re-statting', async () => {
  const h = host();
  let stats = 0;
  h.services.agents = {
    list: () => [{ id: 's1', session: { header: { id: 's1', cwd: '/work/repo' } } }],
    get: () => ({ status: 'idle' }),
  };
  h.services.sessionProjections = { snapshot: () => ({ values: { title: 't' } }) };
  h.services.sessionPersistence = { stat: async () => { stats += 1; return { sizeBytes: 999 }; } };
  const scan = { rows: [{ id: 's1', log: { ms: 1, size: 7 }, title: 'old', running: false }] };
  await h.overlayLiveSessions(h.ctx, scan);
  assert.equal(stats, 0, 'a finished row cannot grow, so its cached size is authoritative');
  assert.equal(scan.rows[0].log.size, 7);
  assert.equal(scan.rows[0].running, false);
});

test('cold scan explicitly reports pending so the client retries promptly', async () => {
  const h = host();
  const result = await h.snapshot(h.ctx);
  assert.equal(result.pending, true);
  assert.equal(result.scanAt, 0);
});

test('cold scan starts when the sidebar list has rows instead of after a fixed delay', () => {
  const h = host();
  const mark = Symbol.for('fairy-skin.list-accel.v2');
  let coldAgeMs = null;
  const proto = { [mark]: { stats: () => ({ coldAgeMs }) } };
  h.services.sessionController = { listState: Object.create(proto) };
  assert.equal(h.listScanReady(h.ctx), false, 'no rows yet: keep waiting');
  coldAgeMs = 25;
  assert.equal(h.listScanReady(h.ctx), true, 'the shell finished its first scan');
  delete h.services.sessionController;
  assert.equal(h.listScanReady(h.ctx), false, 'hosts without list acceleration use the bounded delay');
});

test('cold-scan gate opens at the first ready poll and never exceeds six seconds', async () => {
  const source = readFileSync(path.join(root, 'lib/home.js'), 'utf8');
  const constantsStart = source.indexOf('const COLD_SCAN_DELAY_MS');
  const constantsEnd = source.indexOf('/** Bumped whenever the cached row shape changes');
  const gateStart = source.indexOf('function listScanReady');
  const gateEnd = source.indexOf('/**\n * The session scan is the only expensive part');
  assert.ok(constantsStart >= 0 && constantsEnd > constantsStart, 'cold-scan constant boundaries');
  assert.ok(gateStart >= 0 && gateEnd > gateStart, 'cold-scan gate source boundaries');
  const gateSource = source.slice(constantsStart, constantsEnd) + source.slice(gateStart, gateEnd);
  const run = async (readyAt) => {
    let now = 0;
    const timers = [];
    const context = vm.createContext({
      Date: { now: () => now },
      Symbol,
      LIST_ACCEL_MARK: Symbol.for('fairy-skin.list-accel.v2'),
      setTimeout(fn, ms) { const timer = { at: now + ms, fn }; timers.push(timer); return { unref() {} }; },
      service: (ctx, name) => ctx.get(name),
    });
    vm.runInContext(gateSource + '\nglobalThis.wait = waitForListScan;', context);
    const mark = Symbol.for('fairy-skin.list-accel.v2');
    const ctx = { get: () => ({ listState: Object.create({ [mark]: { stats: () => ({ coldAgeMs: now >= readyAt ? 1 : null }) } }) }) };
    let resolvedAt = -1;
    const pending = context.wait(ctx).then(() => { resolvedAt = now; });
    while (resolvedAt < 0) {
      timers.sort((a, b) => a.at - b.at);
      const timer = timers.shift();
      assert.ok(timer, 'the gate must schedule another poll');
      now = timer.at;
      timer.fn();
      await Promise.resolve();
    }
    await pending;
    return resolvedAt;
  };
  assert.equal(await run(500), 500, 'ready sidebar rows start the scan at the next poll');
  assert.equal(await run(Number.POSITIVE_INFINITY), 6000, 'hosts without a ready signal keep the six-second ceiling');
});

test('home normalization preserves durable Feishu outbox ids and calendar ownership', () => {
  const h = host();
  h.files.set(h.file, JSON.stringify({
    personal: [{ id: 'legacy-imported', text: 'calendar', imported: true }],
    feishuIds: ['known'], feishuPending: ['edited-during-push'],
  }));
  const result = h.readStore();
  assert.deepEqual(Array.from(result.feishuIds), ['known']);
  assert.deepEqual(Array.from(result.feishuPending), ['edited-during-push']);
  assert.equal(result.personal[0].imported, true);
});

function client() {
  const calls = [];
  const effects = [];
  const states = [];
  let cursor = 0;
  const document = { hidden: false, addEventListener() {}, removeEventListener() {} };
  const window = {
    fetch(url, init) { const task = deferred(); calls.push({ url, body: init?.body ? JSON.parse(init.body) : null, ...task }); return task.promise; },
    setTimeout: () => 1, clearTimeout() {}, addEventListener() {}, removeEventListener() {},
  };
  const React = {
    useState(value) { const slot = cursor++; if (!(slot in states)) states[slot] = typeof value === 'function' ? value() : value; return [states[slot], (next) => { states[slot] = typeof next === 'function' ? next(states[slot]) : next; }]; },
    useRef(value) { const slot = cursor++; return states[slot] ||= { current: value }; },
    useCallback: (fn) => fn,
    useEffect: (fn) => { effects.push(fn); },
  };
  const context = vm.createContext({ window, document, React, Promise, Map, Set, Date, console });
  const requests = clientSource.slice(clientSource.indexOf('    const HOME_ENDPOINT'), clientSource.indexOf('    /** The Conversation currently retained'));
  const hook = clientSource.slice(clientSource.indexOf('    function useFairyHomeData'), clientSource.indexOf('    function FairyHome()'));
  vm.runInContext(requests + '\nfunction fairyMarkVisibleSessionSeen() {}\n' + hook + '\nglobalThis.api={fairyHomeFetch,useFairyHomeData};', context);
  const respond = (index, value) => calls[index].resolve({ ok: true, json: async () => value });
  return { ...context.api, calls, respond, effects, states, render() { cursor = 0; return context.api.useFairyHomeData(); } };
}

test('all home readers share one request and stale reads follow writes', async () => {
  const c = client();
  const first = c.fairyHomeFetch();
  const second = c.fairyHomeFetch();
  assert.equal(first, second);
  await flush();
  assert.equal(c.calls.length, 1);
  const write = c.fairyHomeFetch({ op: 'toggle', id: 'x', done: true });
  await flush();
  c.respond(1, { ok: true, updatedAt: 2, todos: { done: true } });
  await write;
  c.respond(0, { ok: true, updatedAt: 1, todos: { done: false } });
  await flush();
  assert.equal(c.calls.length, 3, 'one fresh shared read follows invalidated old GET');
  c.respond(2, { ok: true, updatedAt: 3, todos: { done: true } });
  assert.equal((await first).todos.done, true);
  assert.equal((await second).todos.done, true);
});

test('hook ignores read replies superseded by a write and every post-unmount response', async () => {
  const c = client();
  const view = c.render();
  const cleanup = c.effects[0]();
  await flush();
  view.accept(homeView(20, true));
  c.respond(0, homeView(10, false));
  await flush();
  assert.equal(c.states[0].todos.done, true);
  cleanup();
  assert.equal(view.accept(homeView(30, false)), false);
  assert.equal(c.states[0].todos.done, true);
});

test('acknowledgements and malformed snapshots never replace dashboard data', () => {
  const c = client();
  const view = c.render();
  assert.equal(view.accept({ ok: true }), false);
  assert.equal(c.states[0], null, 'an ack cannot hydrate the dashboard');
  const snapshot = homeView(20, true);
  assert.equal(view.accept(snapshot), true);
  assert.equal(view.accept({ ok: true }), false);
  assert.equal(view.accept({ ...snapshot, updatedAt: 30, todos: {} }), false);
  assert.equal(view.accept({ ...snapshot, updatedAt: 30, sessions: null }), false);
  assert.equal(c.states[0], snapshot, 'the existing complete snapshot survives invalid replies');
});

test('a poll with an unchanged content rev keeps the dashboard object', () => {
  const c = client();
  const view = c.render();
  const first = { ...homeView(20, true), rev: 'abc' };
  assert.equal(view.accept(first), true);
  assert.equal(c.states[0], first);
  assert.equal(view.accept({ ...homeView(30, false), rev: 'abc' }), true, 'same content is accepted without replacing data');
  assert.equal(c.states[0], first, 'unchanged content must not re-render the board');
  const changed = { ...homeView(40, true), rev: 'def' };
  assert.equal(view.accept(changed), true);
  assert.equal(c.states[0], changed, 'changed content replaces the snapshot');
});

test('client marks all read with one exact-version POST and folds expensive content lazily', () => {
  const mark = clientSource.slice(clientSource.indexOf('      const markRead ='), clientSource.indexOf('      const markAllSeenAll'));
  assert.match(mark, /op: 'markAll', items/);
  assert.doesNotMatch(mark, /reply:\s*'ack'/, 'markAll still requests a complete snapshot');
  assert.doesNotMatch(mark, /Promise\.all|fairyHomeFetch\(\)/);
  assert.match(clientSource, /yearOpen \? h\('section'/);
  assert.match(clientSource, /historyOpen \? h\('div'/);
  assert.match(clientSource, /if \(!result\) notifyFairy\('待办状态更新失败/);
  const open = clientSource.slice(clientSource.indexOf('      const openRow ='), clientSource.indexOf('      const rowEl ='));
  assert.match(open, /op: 'seen', sessionId: row\.id, version/);
  assert.doesNotMatch(open, /reply:\s*'ack'/, 'opening a board row still requests a complete snapshot');
  // Navigation owns the row: a failed open keeps it (and its unread marker)
  // instead of looking like a successful read.
  assert.match(open, /if \(!fairyOpenSession\(row\.id\)\)/, 'a row is consumed only after navigation succeeds');
  assert.ok(open.indexOf('fairyOpenSession(row.id)') < open.indexOf("op: 'seen'"), 'read acknowledgement follows navigation');
  assert.ok(open.indexOf('fairyOpenSession(row.id)') < open.indexOf('seenFloor.current.set'), 'the unread floor follows navigation');
});

test('visible read acknowledgement compares full cursors and ignores an older failed request', async () => {
  const calls = [];
  const pending = [];
  const shellSource = readFileSync(path.join(root, 'src/client/parts/10-shell.js'), 'utf8');
  const mainView = shellSource.slice(shellSource.indexOf('    const fairyMainViewSessionId'), shellSource.indexOf('    const readCurrentModel'));
  const code = mainView + clientSource.slice(clientSource.indexOf('    // A Session opened from the Workspace/sidebar never passes'), clientSource.indexOf('    /** Push the board'));
  // Same module the Host imports: the client gets it inlined by the build.
  const version = readFileSync(path.join(root, 'lib/shared/read-cursor.js'), 'utf8').replace(/^export /gm, '');
  const context = vm.createContext({
    fairyCtx: { get: () => ({ list: { getSnapshot: () => ({ byId: { visible: { id: 'visible', retainedBy: { mainView: 1 } } } }) } }) },
    fairyHomeAct(body) { calls.push(body); const task = deferred(); pending.push(task); return task.promise; },
    Map, Number, Promise, Date: { now: () => 1000 },
  });
  // The board is already open: only output older than this counts as read.
  vm.runInContext(code + version + '\nglobalThis.mark = fairyMarkVisibleSessionSeen; homeOpenedAt = 1000;', context);
  const board = (ms, size) => ({ ok: true, sessions: [{ id: 'visible', log: { ms, size } }] });
  context.mark(board(100, 10));
  context.mark(board(100, 20));
  assert.equal(calls.length, 2, 'same timestamp with more bytes is a new cursor');
  assert.equal(calls[0].version.ms, 1000, 'the sent cursor advances past legacy later timestamps');
  assert.equal(calls[0].version.size, 10, 'advancing the clock never acknowledges unseen bytes');
  pending[0].resolve(null);
  await flush();
  context.mark(board(100, 20));
  assert.equal(calls.length, 2, 'an older failure must not clear a newer in-flight cursor');
  context.mark(board(90, 30));
  assert.equal(calls.length, 3, 'known size remains authoritative when clocks move backward');
  context.mark(board(200, 30));
  assert.equal(calls.length, 3, 'touching the same number of bytes is not new output');
});

test('year strip count and day buckets include only the displayed year', () => {
  const code = clientSource.slice(clientSource.indexOf('      const yearOf ='), clientSource.indexOf('      const yearStrip ='));
  const result = Function('today', 'personalAll', 'personalVisible', 'projectAll', code + '\nreturn { yearOf, yearTotal, perDate };')('2026-12-05', [
    { due: '2025-12-31' }, { due: '2026-01-01' }, { due: '' },
  ], [
    { due: '2026-01-01' },
  ], [
    { due: '2026-01-01' }, { due: '2026-12-31' }, { due: '2027-01-01' },
  ]);
  assert.equal(result.yearOf, 2026);
  assert.equal(result.yearTotal, 3);
  assert.deepEqual([...result.perDate], [['2026-01-01', 2], ['2026-12-31', 1]]);
});

test('Bitable configuration is read on mount and never claims an unverified connection', async () => {
  const calls = [];
  const effects = [];
  const states = [];
  let cursor = 0;
  const context = vm.createContext({
    React: {
      useState(value) { const slot = cursor++; if (!(slot in states)) states[slot] = value; return [states[slot], (next) => { states[slot] = next; }]; },
      useRef(value) { const slot = cursor++; return states[slot] ||= { current: value }; },
      useEffect(fn) { effects.push(fn); },
    },
    window: { fetch(url, options) { const task = deferred(); calls.push({ url, options, ...task }); return task.promise; } },
  });
  const code = clientSource.slice(clientSource.indexOf('    function useFairyBitableStatus'), clientSource.indexOf('    function FairyTodoPage'));
  vm.runInContext(code + '\nglobalThis.useStatus = useFairyBitableStatus;', context);
  const render = () => { cursor = 0; return context.useStatus(); };
  render();
  const close = effects.pop()();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/fairy-skin/feishu-sync');
  assert.equal(calls[0].options.method, 'GET', 'reading configuration must never start synchronization');
  assert.equal(states[0].label, '读取表格配置…');
  calls[0].resolve({ ok: true, json: async () => ({ ok: true, configured: false }) });
  await flush();
  assert.equal(states[0].label, '多维表格未配置');
  close();

  render();
  const dispose = effects.pop()();
  calls[1].resolve({ ok: false });
  await flush();
  assert.equal(states[0].label, '表格配置读取失败');
  assert.equal(states[0].failed, true);
  dispose();

  const [, confirmed] = render();
  const cleanup = effects.pop()();
  confirmed();
  calls[2].resolve({ ok: true, json: async () => ({ ok: true, configured: false }) });
  await flush();
  assert.equal(states[0].label, '多维表格已配置', 'a stale status read cannot contradict a successful explicit sync');
  cleanup();
  assert.doesNotMatch(clientSource, /多维表格已连接/);
});

test('an unread calendar status never implies an authorization result', () => {
  const start = clientSource.indexOf('      const calendarLabel =');
  const code = clientSource.slice(start, clientSource.indexOf('      const syncButton', start));
  const label = Function('calendar', 'calendarState', code + '\nreturn calendarLabel;');
  assert.equal(label(null, ''), '日历状态待确认');
  assert.equal(label({ authorized: false }, ''), '日历未授权');
  assert.equal(label({ authorized: true }, ''), '日历已授权');
  assert.equal(label(null, '日历状态读取失败'), '日历状态读取失败');
});
