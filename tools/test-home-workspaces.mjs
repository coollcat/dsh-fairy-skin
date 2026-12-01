// Host-only regression tests for workspace-backed Fairy home projects.
// Run: node --test tools/test-home-workspaces.mjs
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  collectSessions,
  composeSnapshot,
  installHome,
  migrateReadCursors,
  mutateHome,
  normalizeWorkspaces,
  projectOf,
  readHomeStore,
  workspaceFor,
} from '../lib/home.js';
import { withTempHome } from './support/host-test.mjs';

const prefs = {
  showSessions: true,
  showPersonal: true,
  showProject: true,
  showProgress: true,
  sort: 'due',
  defaultProject: '',
};

// `schema: 2` = read-cursor store, so fixture rows are "unread output" unless a
// test opts into a legacy store (schema 1) to exercise the migration.
function store(overrides = {}) {
  return {
    personal: [], projects: {}, seen: {}, deleted: {}, finished: {},
    read: {}, schema: 2,
    prefs: { ...prefs },
    ...overrides,
  };
}

function ctxWith(workspaces) {
  return {
    get(name) {
      if (name === 'workspaceRegistry') return { list: () => workspaces };
      return undefined;
    },
  };
}

function row(id, cwd, overrides = {}) {
  return {
    id, cwd, project: 'stale-cache-project', workspaceId: 'stale-workspace',
    title: id, tree: 'tree', updatedAt: Date.now(), baseStatus: 'active',
    baseProgress: 25, baseParts: { done: 25, active: 25, pending: 50 },
    baseLeaves: { done: 0, total: 4, work: 1 },
    ...overrides,
  };
}

test('registry order supplies every project, including empty workspaces', () => {
  const workspaces = [
    { id: 'w-repo', title: '自定义仓库名', path: '/work/repo' },
    { id: 'w-empty', title: '空工作区', path: '/work/empty' },
  ];
  const legacy = store({
    projects: {
      '旧项目': [{ id: 'old', text: '保留旧待办', done: false, createdAt: 1 }],
      '中文工作区': [{ id: 'zh', text: '中文键', done: true, createdAt: 2 }],
    },
  });
  const view = composeSnapshot(ctxWith(workspaces), {
    at: Date.now(),
    rows: [row('s-repo', '/work/repo/src')],
    workspaces: [{ id: 'stale', title: '旧缓存', path: '/work/stale' }],
  }, legacy);

  assert.deepEqual(view.workspaces, [
    { id: 'w-repo', title: '自定义仓库名', path: '/work/repo', project: 'repo' },
    { id: 'w-empty', title: '空工作区', path: '/work/empty', project: 'empty' },
  ]);
  assert.deepEqual(view.projects, ['repo', 'empty', '旧项目', '中文工作区']);
  assert.deepEqual(view.projectsInfo.map((item) => item.project), view.projects);
  assert.equal(view.prefs.defaultProject, 'repo');
  assert.equal(view.progress.project, 'repo');
  assert.equal(view.sessions[0].project, 'repo', 'workspace subdirectory must not create a src project');
  assert.equal(view.sessions[0].workspaceId, 'w-repo');
  assert.equal(view.projectsInfo.find((item) => item.project === 'empty').sessions, 0);
  assert.equal(view.projectsInfo.find((item) => item.project === 'empty').todosTotal, 0);
  assert.equal(view.todos.projects['旧项目'][0].text, '保留旧待办');
});

test('default project prefers a live preference, otherwise registry order', () => {
  const workspaces = [
    { id: 'w-z', title: 'Z', path: '/work/zeta' },
    { id: 'w-a', title: 'A', path: '/work/alpha' },
  ];
  const scan = { at: Date.now(), rows: [], workspaces: [] };
  assert.equal(composeSnapshot(ctxWith(workspaces), scan, store({
    prefs: { ...prefs, defaultProject: 'deleted-workspace' },
  })).prefs.defaultProject, 'zeta');
  assert.equal(composeSnapshot(ctxWith(workspaces), scan, store({
    prefs: { ...prefs, defaultProject: 'alpha' },
  })).prefs.defaultProject, 'alpha');
});

test('old scan cache is normalized and used only when the registry is unavailable', () => {
  const cached = [
    { id: 'w-old', title: '旧标题', path: '/work/repo/' },
    { id: 'w-bad', title: '坏记录', path: '' },
  ];
  assert.deepEqual(normalizeWorkspaces(cached), [
    { id: 'w-old', title: '旧标题', path: '/work/repo/', project: 'repo' },
  ]);
  const scan = {
    at: Date.now(), rows: [row('s-old', '/work/repo/src')], workspaces: cached,
  };
  const unavailable = { get: () => { throw new Error('not injected'); } };
  const fallback = composeSnapshot(unavailable, scan, store());
  assert.deepEqual(fallback.workspaces, normalizeWorkspaces(cached));
  assert.equal(fallback.sessions[0].project, 'repo');
  assert.equal(fallback.sessions[0].workspaceId, 'w-old');

  const emptyRegistry = composeSnapshot(ctxWith([]), scan, store());
  assert.deepEqual(emptyRegistry.workspaces, [], 'an authoritative empty registry must not revive cached workspaces');
  assert.equal(emptyRegistry.sessions[0].project, 'src', 'unmatched cwd falls back to basename(cwd)');
  assert.equal(emptyRegistry.sessions[0].workspaceId, '');
});

test('workspace matching uses path boundaries and the deepest registered root', () => {
  const workspaces = normalizeWorkspaces([
    { id: 'repo', title: 'repo', path: '/work/repo' },
    { id: 'nested', title: 'nested', path: '/work/repo/packages/app' },
  ]);
  assert.equal(workspaceFor(workspaces, '/work/repo/src')?.id, 'repo');
  assert.equal(workspaceFor(workspaces, '/work/repo/packages/app/src')?.id, 'nested');
  assert.equal(workspaceFor(workspaces, '/work/repository/src'), null);
  assert.equal(projectOf({ cwd: '/work/repo/src/' }), 'src');
  assert.equal(projectOf({}), '未分组');
});

test('empty prototype-named workspaces remain selectable without inheriting todo lists', () => {
  const view = composeSnapshot(ctxWith([
    { id: 'w-proto', title: '__proto__', path: '/work/__proto__' },
    { id: 'w-constructor', title: 'constructor', path: '/work/constructor' },
    { id: 'w-string', title: 'toString', path: '/work/toString' },
  ]), { at: Date.now(), rows: [], workspaces: [] }, store());
  assert.deepEqual(view.projects, ['__proto__', 'constructor', 'toString']);
  assert.equal(view.prefs.defaultProject, '__proto__');
  assert.equal(view.progress.todosTotal, 0);
  for (const info of view.projectsInfo) {
    assert.equal(info.todosTotal, 0);
    assert.equal(info.percent, 0);
  }
});

test('mutate accepts real empty workspaces, rejects phantom projects, and keeps legacy todos', () => {
  const workspaces = normalizeWorkspaces([
    { id: 'w-empty', title: '空工作区', path: '/work/empty' },
    { id: 'w-zh', title: '中文标题', path: '/work/中文工作区' },
  ]);
  const legacy = store({
    projects: {
      '旧项目': [{ id: 'legacy', text: '旧待办', done: false, createdAt: 1, updatedAt: 1 }],
    },
  });
  return withTempHome('fairy-home-workspaces-', async () => {
    const { writeHomeStore } = await import('../lib/home.js');
    writeHomeStore(legacy);

    assert.equal(mutateHome({ op: 'add', scope: 'project', text: '空项目首条' }, workspaces), '');
    assert.equal(mutateHome({ op: 'batch', scope: 'project', project: '中文工作区', items: [{ text: '中文待办' }] }, workspaces), '');
    assert.equal(mutateHome({ op: 'toggle', scope: 'project', project: '旧项目', id: 'legacy', done: true }, workspaces), '');
    assert.equal(mutateHome({ op: 'add', scope: 'project', project: 'ghost', text: '不应写入' }, workspaces), 'unknown project');

    const saved = readHomeStore();
    assert.equal(saved.projects.empty[0].text, '空项目首条');
    assert.equal(saved.projects['中文工作区'][0].text, '中文待办');
    assert.equal(saved.projects['旧项目'][0].done, true);
    assert.equal(saved.projects.ghost, undefined);
  });
});

test('legacy nested todo storage and Unicode project names survive read/write', () => {
  return withTempHome('fairy-home-legacy-', async (home) => {
    const dir = join(home, 'storages', 'fairy-skin');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'home.json'), JSON.stringify({
      todos: { projects: {
        '中文项目': [{ id: 'zh', text: '旧格式', done: false, createdAt: 1 }],
        ['__proto__']: [{ id: 'proto', text: '合法目录名', done: false, createdAt: 2 }],
      } },
      prefs,
    }));
    const saved = readHomeStore();
    assert.equal(saved.projects['中文项目'][0].text, '旧格式');
    assert.equal(saved.projects['__proto__'][0].text, '合法目录名');
    assert.equal(Object.getPrototypeOf(saved.projects), Object.prototype);
    assert.equal(Object.hasOwn(saved.projects, '__proto__'), true);
  });
});

test('POST route passes the live registry so an empty workspace can receive todos', async () => {
  await withTempHome('fairy-home-route-', async (home) => {
    const dir = join(home, 'storages', 'fairy-skin');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'home-scan.json'), JSON.stringify({
      v: 2, at: Date.now(), rows: [], workspaces: [],
    }));
    let route;
    installHome(ctxWith([{ id: 'w-empty', title: '空工作区', path: '/work/empty' }]), (_ctx, value) => { route = value; });
    const res = {
      status: 0, headers: {}, payload: '',
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(payload = '') { this.payload = payload; },
    };
    assert.equal(route.bodyLimit, 256 * 1024);
    const maxChineseBatch = {
      op: 'batch', scope: 'project', project: 'empty',
      items: Array.from({ length: 200 }, () => ({ text: '中'.repeat(200) })),
    };
    const batchBytes = Buffer.byteLength(JSON.stringify(maxChineseBatch));
    assert.ok(batchBytes > 64 * 1024, 'fixture must exceed the former body limit');
    assert.ok(batchBytes < route.bodyLimit, '200 x 200-character Chinese batch must fit the route limit');
    await route.handler({ method: 'POST' }, res, maxChineseBatch);
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(res.payload).todos.projects.empty.length, 200);

    await route.handler({ method: 'POST' }, res, {
      op: 'add', scope: 'project', project: 'empty', text: '路由写入空工作区',
    });
    assert.equal(res.status, 200);
    const body = JSON.parse(res.payload);
    assert.equal(body.todos.projects.empty.length, 201);
    assert.equal(body.todos.projects.empty[200].text, '路由写入空工作区');
    assert.equal(body.workspaces[0].project, 'empty');
  });
});

test('read cursors keep the furthest log version the owner has seen', () => {
  return withTempHome('fairy-home-seen-', async () => {
    const { writeHomeStore } = await import('../lib/home.js');
    writeHomeStore(store());

    // The board row carries the exact log version it rendered.
    assert.equal(mutateHome({ op: 'seen', sessionId: 's1', version: { ms: 100, size: 1000 } }), '');
    assert.deepEqual(readHomeStore().read.s1, { ms: 100, size: 1000 });

    // A stale tab acknowledging an older version must not regress the cursor.
    assert.equal(mutateHome({ op: 'seen', sessionId: 's1', version: { ms: 60, size: 900 } }), '');
    assert.deepEqual(readHomeStore().read.s1, { ms: 100, size: 1000 });

    // Output that landed after the read moves it forward.
    assert.equal(mutateHome({ op: 'seen', sessionId: 's1', version: { ms: 250, size: 1200 } }), '');
    assert.deepEqual(readHomeStore().read.s1, { ms: 250, size: 1200 });

    // Marking a row read from the board and finishing it are the same write.
    assert.equal(mutateHome({ op: 'finish', sessionId: 's2', version: { ms: 40, size: 400 } }), '');
    assert.deepEqual(readHomeStore().read.s2, { ms: 40, size: 400 });

    // A legacy millisecond ack still records a cursor.
    assert.equal(mutateHome({ op: 'seen', sessionId: 's3', updatedAt: 50 }), '');
    assert.equal(readHomeStore().read.s3.ms, 50);

    assert.equal(mutateHome({ op: 'seen', sessionId: 's4' }), 'missing version');
    assert.equal(mutateHome({ op: 'seen' }), 'missing session');
  });
});

// ── read-cursor migration ────────────────────────────────────────────────
test('the first snapshot after the upgrade stamps existing rows as read', () => {
  return withTempHome('fairy-home-migrate-', async () => {
  const workspaces = [{ id: 'w-repo', title: 'repo', path: '/work/repo' }];
  const legacyStore = store({ schema: 1, read: {}, seen: { 's-repo': Date.now() } });
  const scan = () => ({ at: Date.now(), rows: [row('s-repo', '/work/repo')], workspaces: [] });

  assert.equal(migrateReadCursors(legacyStore, scan().rows), true, 'the request path migrates once');
  const first = composeSnapshot(ctxWith(workspaces), scan(), legacyStore);
  assert.equal(first.sessions.length, 0, 'everything visible before the upgrade starts read');
  assert.equal(legacyStore.schema, 2);
  assert.deepEqual(Object.keys(legacyStore.seen), [], 'legacy timestamp state is dropped');
  assert.ok(legacyStore.read['s-repo'].ms > 0);

  // New output after the migration brings the Conversation back.
  const newer = row('s-repo', '/work/repo', { log: { ms: legacyStore.read['s-repo'].ms + 1000, size: 99 } });
  const after = composeSnapshot(ctxWith(workspaces), { at: Date.now(), rows: [newer], workspaces: [] }, legacyStore);
  assert.equal(after.sessions.length, 1);
  assert.equal(after.sessions[0].unread, true);

  // A rewrite that shrank the log without appending is not output.
  const compacted = row('s-repo', '/work/repo', { log: { ms: legacyStore.read['s-repo'].ms + 2000, size: 1 } });
  legacyStore.read['s-repo'] = { ms: legacyStore.read['s-repo'].ms + 1500, size: 10 };
  const quiet = composeSnapshot(ctxWith(workspaces), { at: Date.now(), rows: [compacted], workspaces: [] }, legacyStore);
  assert.equal(quiet.sessions.length, 0, 'compaction moves mtime without producing output');
  });
});

// ── session board: which conversations reach 会话任务 ─────────────────────
// A Timeline tree is optional. Before this fix the scan asked the projection
// face for `timeline` and `title` only, so `values.sessionListMetadata` was
// always undefined and every conversation without a task tree was dropped —
// the board showed one workspace's timelined chats and never moved.
function boardCtx({ workspaces = [], records = [], values = {}, live = {} } = {}) {
  const keyCalls = [];
  return {
    keyCalls,
    ctx: {
      get(name) {
        if (name === 'workspaceRegistry') return { list: () => workspaces };
        if (name === 'sessionQuery') return { listSessions: async () => records };
        if (name === 'sessions') return { get: (id) => live[id] };
        if (name === 'sessionProjections') return { snapshot: () => undefined };
        if (name === 'sessionProjectionCache') {
          return {
            cachedSnapshot(header, keys) {
              keyCalls.push(keys);
              return values[header.id] ? { values: values[header.id] } : undefined;
            },
          };
        }
        return undefined;
      },
    },
  };
}

const HOUR = 3600 * 1000;

function chatRecord(id, cwd, age = 2 * HOUR) {
  return { header: { id, cwd, createdAt: Date.now() - age, origin: 'user' } };
}

function chatValues(title, lastPromptAt) {
  return { title, sessionListMetadata: { blank: false, lastPromptAt } };
}

test('a conversation without a Timeline tree still reaches the board', async () => {
  const now = Date.now();
  const { ctx, keyCalls } = boardCtx({
    workspaces: [{ id: 'w-alpha', title: 'Alpha', path: '/work/alpha' }],
    records: [chatRecord('s1', '/work/alpha')],
    values: { s1: chatValues('没有任务树的对话', now - HOUR) },
  });
  const rows = await collectSessions(ctx, {});
  assert.deepEqual(keyCalls[0], ['timeline', 'title', 'sessionListMetadata'],
    'the snapshot must ask for the activity projection, not only timeline/title');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].project, 'alpha');
  assert.equal(rows[0].tree, '');
  assert.equal(rows[0].baseStatus, 'active');
  assert.equal(rows[0].baseProgress, null, 'no tree means no progress bar');
  assert.equal(rows[0].updatedAt, now - HOUR);
  assert.equal(rows[0].workspaceId, 'w-alpha');
});

test('one busy workspace cannot crowd every other workspace off the board', async () => {
  const now = Date.now();
  const records = [];
  const values = {};
  for (let index = 0; index < 9; index += 1) {
    const id = 'alpha-' + index;
    records.push(chatRecord(id, '/work/alpha'));
    values[id] = chatValues('Alpha ' + index, now - index * 60_000);
  }
  records.push(chatRecord('beta-1', '/work/beta'));
  values['beta-1'] = chatValues('Beta', now - 30 * 60_000);
  const { ctx } = boardCtx({
    workspaces: [
      { id: 'w-alpha', title: 'Alpha', path: '/work/alpha' },
      { id: 'w-beta', title: 'Beta', path: '/work/beta' },
    ],
    records,
    values,
  });
  const rows = await collectSessions(ctx, {});
  const alpha = rows.filter((row) => row.project === 'alpha');
  const beta = rows.filter((row) => row.project === 'beta');
  assert.equal(alpha.length, 4, 'a busy workspace is capped per group');
  assert.equal(beta.length, 1, 'the quiet workspace still shows up');
});

test('stale or blank conversations stay off the board', async () => {
  const now = Date.now();
  const { ctx } = boardCtx({
    workspaces: [{ id: 'w-alpha', title: 'Alpha', path: '/work/alpha' }],
    records: [chatRecord('old', '/work/alpha'), chatRecord('blank', '/work/alpha')],
    values: {
      old: chatValues('上周的对话', now - 8 * 24 * HOUR),
      blank: { title: '空', sessionListMetadata: { blank: true, lastPromptAt: now - HOUR } },
    },
  });
  const rows = await collectSessions(ctx, {});
  assert.equal(rows.length, 0);
});

test('a timelined session keeps its measured progress', async () => {
  const now = Date.now();
  const tree = {
    id: 't1',
    title: '树',
    createdAt: now - 3 * HOUR,
    tasks: [
      { id: 'a', title: '已完成', status: 'done', parent: null, updatedAt: now - HOUR, timeShare: 1, done: [1, 1] },
      { id: 'b', title: '进行中', status: 'active', parent: null, updatedAt: now - HOUR, timeShare: 1, done: [1, 2] },
    ],
  };
  const { ctx } = boardCtx({
    workspaces: [{ id: 'w-alpha', title: 'Alpha', path: '/work/alpha' }],
    records: [chatRecord('s1', '/work/alpha')],
    values: {
      s1: {
        title: '有任务树',
        sessionListMetadata: { blank: false, lastPromptAt: now - HOUR },
        timeline: { trees: [tree], activeTreeId: 't1' },
      },
    },
  });
  const rows = await collectSessions(ctx, {});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tree, '树');
  assert.equal(rows[0].baseStatus, 'active');
  assert.ok(rows[0].baseProgress > 0 && rows[0].baseProgress < 100);
  assert.ok(Array.isArray(rows[0].tasks) && rows[0].tasks.length > 0);
});
