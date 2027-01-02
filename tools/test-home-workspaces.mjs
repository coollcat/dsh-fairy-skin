// Host-only regression tests for workspace-backed Fairy home projects.
// Run: node --test tools/test-home-workspaces.mjs
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  capBoardRows,
  collectSessions,
  composeSnapshot,
  createFairyTodoTool,
  installHome,
  migrateReadCursors,
  mutateHome,
  normalizeWorkspaces,
  observeHomeTurns,
  overlayHomeLiveSessions,
  projectOf,
  readHomeStore,
  shapeHomeRows,
  todoProjectFor,
  workspaceFor,
} from '../lib/home.js';
import { callRoute, createHostCtx, withTempHome } from './support/host-test.mjs';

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
    personal: [], projects: {}, seen: {}, deleted: {}, finished: {}, turns: {},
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
    { id: 'w-repo', title: '自定义仓库名', path: '/work/repo', project: 'repo', folders: ['/work/repo'], sessionIds: [] },
    { id: 'w-empty', title: '空工作区', path: '/work/empty', project: 'empty', folders: ['/work/empty'], sessionIds: [] },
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
    { id: 'w-old', title: '旧标题', path: '/work/repo/', project: 'repo', folders: ['/work/repo/'], sessionIds: [] },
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

test('multi-folder workspaces match by membership first and every folder second', () => {
  const workspaces = normalizeWorkspaces([
    { id: 'multi', title: '多目录', path: '/work/main', folders: ['/work/main', '/work/docs'], sessionIds: ['s1'] },
    { id: 'other', title: '其他', path: '/work/other' },
  ]);
  assert.deepEqual(workspaces[0].folders, ['/work/main', '/work/docs']);
  assert.equal(workspaceFor(workspaces, '/work/docs/sub', 's1')?.id, 'multi');
  assert.equal(workspaceFor(workspaces, '/work/elsewhere', 's1')?.id, 'multi', 'membership wins over cwd');
  assert.equal(workspaceFor(workspaces, '/work/docs/sub', 's-unknown')?.id, 'multi', 'secondary folder matches by path');
  assert.equal(workspaceFor(workspaces, '/work/other/sub', 's-unknown')?.id, 'other');
  assert.equal(todoProjectFor(workspaces, '/work/docs/sub', 's1'), 'main');
  assert.equal(normalizeWorkspaces([{ id: 'w-default', title: 'default-workspace', path: '/work/default-workspace' }])[0].title, '默认工作区');
});

test('registry environments supply all folders to the home snapshot', () => {
  const registry = {
    list: () => [{ id: 'w-multi', title: '多目录', defaultEnvironmentId: 'e1', sessionIds: ['s1'] }],
    environments: { get: (id) => id === 'e1' ? { resources: [{ kind: 'dir', path: '/work/main' }, { kind: 'dir', path: '/work/docs' }] } : undefined },
  };
  const ctx = { get: (name) => name === 'workspaceRegistry' ? registry : undefined };
  const view = composeSnapshot(ctx, { at: Date.now(), rows: [row('s1', '/work/docs/sub')], workspaces: [] }, store());
  assert.deepEqual(view.workspaces[0].folders, ['/work/main', '/work/docs']);
  assert.equal(view.workspaces[0].path, '/work/main');
  assert.equal(view.sessions[0].project, 'main');
  assert.equal(view.projectsInfo.find((item) => item.project === 'main').folders.length, 2);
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
    assert.deepEqual(saved.turns, {}, 'a store without turn observations reads as empty');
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
  // Pin the log version: two `Date.now()` calls can straddle a millisecond
  // under load, and the second scan would then look like new output.
  const at = Date.now();
  const scan = () => ({ at, rows: [row('s-repo', '/work/repo', { log: { ms: at, size: 12 } })], workspaces: [] });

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
  // The scan is the data source: it keeps every candidate so the board can
  // still see a conversation that finished after the previous scan.
  assert.equal(rows.length, 10, 'the scan collects every recent row');
  const view = composeSnapshot(ctx, { at: now, rows, workspaces: [] }, store());
  const alpha = view.sessions.filter((row) => row.project === 'alpha');
  const beta = view.sessions.filter((row) => row.project === 'beta');
  assert.equal(alpha.length, 4, 'the board caps a busy workspace per group');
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

// ── snapshot v2: rank / percent / phase ──────────────────────────────────
test('v2 rank puts finished-and-unread above running sessions', () => {
  const now = Date.now();
  const workspaces = [{ id: 'w-repo', title: 'repo', path: '/work/repo' }];
  const state = store({
    turns: {
      'done-old': { running: false, finishedAt: now - 10_000, at: now - 10_000 },
      'done-new': { running: false, finishedAt: now - 1_000, at: now - 1_000 },
    },
  });
  const scan = {
    at: now,
    rows: [
      row('done-old', '/work/repo', { hasTree: true, log: { ms: now - 20_000, size: 10 } }),
      row('running', '/work/repo', { hasTree: true, running: true, log: { ms: now - 500, size: 10 } }),
      row('done-new', '/work/repo', { hasTree: true, log: { ms: now - 30_000, size: 10 } }),
    ],
    workspaces: [],
  };
  const view = composeSnapshot(ctxWith(workspaces), scan, state);
  assert.deepEqual(view.sessions.map((item) => item.id), ['done-new', 'done-old', 'running'],
    'newest finished-unread first, then the live turn');
  assert.deepEqual(view.sessions.map((item) => item.rank), [0, 1, 2]);
  assert.deepEqual(view.sessions.map((item) => item.phase), ['finished', 'finished', 'running']);
  assert.equal(view.sessions[0].finishedAt, now - 1_000, 'rank uses the observed finish time');
  assert.equal(view.sessions[2].finishedAt, null, 'a live turn has no finish time yet');
});

test('a row without a task tree reports percent 0 running / 100 finished', () => {
  const now = Date.now();
  const workspaces = [{ id: 'w-repo', title: 'repo', path: '/work/repo' }];
  const scan = {
    at: now,
    rows: [
      row('no-tree-run', '/work/repo', {
        tree: '', hasTree: false, baseProgress: null, baseParts: null, baseLeaves: null,
        running: true, log: { ms: now, size: 10 },
      }),
      row('no-tree-done', '/work/repo', {
        tree: '', hasTree: false, baseProgress: null, baseParts: null, baseLeaves: null,
        running: false, log: { ms: now - 1_000, size: 10 },
      }),
      row('tree-run', '/work/repo', { baseProgress: 33.6, running: true, log: { ms: now - 2_000, size: 10 } }),
      // A schema-2 scan row has no `hasTree`; the fallback must still work.
      row('legacy-no-tree', '/work/repo', {
        tree: '', baseProgress: null, baseParts: null, baseLeaves: null, log: { ms: now - 3_000, size: 10 },
      }),
    ],
    workspaces: [],
  };
  const view = composeSnapshot(ctxWith(workspaces), scan, store());
  const byId = new Map(view.sessions.map((item) => [item.id, item]));
  assert.equal(byId.get('no-tree-run').hasTree, false);
  assert.equal(byId.get('no-tree-run').percent, 0);
  assert.equal(byId.get('no-tree-run').progress, null, 'old clients still see no bar');
  assert.equal(byId.get('no-tree-done').percent, 100);
  assert.equal(byId.get('legacy-no-tree').hasTree, false, 'old scan rows keep working');
  assert.equal(byId.get('legacy-no-tree').percent, 100);
  assert.equal(byId.get('tree-run').hasTree, true);
  assert.equal(byId.get('tree-run').percent, 34);
  assert.equal(byId.get('tree-run').progress, 33.6, 'measured progress keeps its decimal form');
});

test('todo origin defaults to user and only the Agent tool writes agent', () => {
  return withTempHome('fairy-home-origin-', async () => {
    const { writeHomeStore } = await import('../lib/home.js');
    writeHomeStore(store({
      projects: { repo: [{ id: 'legacy', text: '老条目', done: false, createdAt: 1, updatedAt: 1 }] },
    }));
    const workspaces = normalizeWorkspaces([{ id: 'w-repo', title: 'repo', path: '/work/repo' }]);

    assert.equal(readHomeStore().projects.repo[0].origin, 'user', 'a legacy item reads as user');
    assert.equal(mutateHome({ op: 'add', scope: 'project', project: 'repo', text: '人类加的' }, workspaces), '');
    assert.equal(mutateHome({ op: 'add', scope: 'project', project: 'repo', text: 'Agent 加的', origin: 'agent' }, workspaces), '');
    assert.equal(mutateHome({ op: 'add', scope: 'personal', text: '个人待办' }, workspaces), '');

    const saved = readHomeStore();
    assert.equal(saved.projects.repo[1].origin, 'user', 'the UI path stays user');
    assert.equal(saved.projects.repo[2].origin, 'agent', 'the tool path writes agent');
    assert.equal(saved.personal[0].origin, 'user');
  });
});

test('calendar-owned personal rows can be ticked locally but not reshaped', () => {
  return withTempHome('fairy-home-personal-', async () => {
    const { writeHomeStore } = await import('../lib/home.js');
    writeHomeStore(store({
      personal: [
        { id: 'cal:evt-1', text: '课程提醒', done: false, due: '2026-12-01', imported: true, createdAt: 1, updatedAt: 1 },
        { id: 'reminder-1', text: '自己加的提醒', done: false, due: '2026-12-02', createdAt: 2, updatedAt: 2 },
      ],
    }));
    const workspaces = normalizeWorkspaces([{ id: 'w-repo', title: 'repo', path: '/work/repo' }]);

    assert.equal(mutateHome({ op: 'toggle', scope: 'personal', id: 'cal:evt-1', done: true }, workspaces), '');
    assert.equal(readHomeStore().personal[0].done, true, 'a local tick is allowed on a calendar row');
    assert.equal(mutateHome({ op: 'remove', scope: 'personal', id: 'cal:evt-1' }, workspaces), 'calendar-owned todo');
    assert.equal(mutateHome({ op: 'edit', scope: 'personal', id: 'cal:evt-1', text: '改名' }, workspaces), 'calendar-owned todo');
    assert.equal(mutateHome({ op: 'due', scope: 'personal', id: 'cal:evt-1', due: '2026-12-09' }, workspaces), 'calendar-owned todo');
    assert.equal(readHomeStore().personal.length, 2, 'the calendar event must survive a rejected delete');

    assert.equal(mutateHome({ op: 'toggle', scope: 'personal', id: 'reminder-1', done: true }, workspaces), '');
    assert.equal(mutateHome({ op: 'remove', scope: 'personal', id: 'reminder-1' }, workspaces), '');
    assert.equal(readHomeStore().personal.find((row) => row.id === 'reminder-1'), undefined,
      'a reminder created in Fairy stays deletable');
  });
});

test('the HTTP route cannot forge origin=agent', async () => {
  await withTempHome('fairy-home-route-origin-', async () => {
    let route;
    installHome(ctxWith([{ id: 'w-repo', title: 'repo', path: '/work/repo' }]), (_ctx, value) => { route = value; });
    const res = {
      status: 0, headers: {}, payload: '',
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(payload = '') { this.payload = payload; },
    };
    await route.handler({ method: 'POST' }, res, {
      op: 'add', scope: 'project', project: 'repo', text: '伪造 Agent 行', origin: 'agent',
    });
    assert.equal(res.status, 200);
    assert.equal(readHomeStore().projects.repo[0].origin, 'user',
      'only the fairy_todo tool may stamp origin=agent');
  });
});

test('the Agent tool only touches the current workspace project', () => {
  return withTempHome('fairy-home-tool-', async () => {
    const workspaces = normalizeWorkspaces([{ id: 'w-repo', title: 'repo', path: '/work/repo' }]);
    assert.equal(todoProjectFor(workspaces, '/work/repo/packages/app'), 'repo');
    assert.equal(todoProjectFor(workspaces, '/work/elsewhere'), '');
    const tool = createFairyTodoTool(ctxWith([{ id: 'w-repo', title: 'repo', path: '/work/repo' }]));
    assert.equal(tool.name, 'fairy_todo');

    const outside = { agent: { session: { header: { cwd: '/work/elsewhere' } } } };
    const refused = await tool.execute({ action: 'add', text: '跑错项目' }, outside);
    assert.equal(refused.ok, false);
    assert.equal(refused.project, '');
    assert.deepEqual(refused.allowedProjects, ['repo'], 'a rejected call echoes the allowed projects');
    assert.equal(readHomeStore().projects.repo, undefined, 'a rejected call writes nothing');

    const inside = { agent: { session: { header: { cwd: '/work/repo/packages/app' } } } };
    const added = await tool.execute({ action: 'add', text: 'Agent 待办', due: '2026-12-02' }, inside);
    assert.equal(added.ok, true);
    assert.equal(added.project, 'repo');
    assert.equal(added.todo.origin, 'agent');
    assert.equal(readHomeStore().projects.repo[0].origin, 'agent');
    assert.equal(readHomeStore().projects.repo[0].due, '2026-12-02');

    const listed = await tool.execute({ action: 'list' }, inside);
    assert.equal(listed.ok, true);
    assert.equal(listed.count, 1);
    const id = listed.todos[0].id;
    const completed = await tool.execute({ action: 'complete', id }, inside);
    assert.equal(completed.ok, true);
    assert.equal(completed.todo.done, true);
    assert.equal((await tool.execute({ action: 'complete', id }, inside)).ok, true, 'complete is idempotent');
    assert.equal((await tool.execute({ action: 'complete', id: 'missing' }, inside)).ok, false);
    assert.equal((await tool.execute({ action: 'add', text: 'x'.repeat(201) }, inside)).ok, false);
    assert.equal((await tool.execute({ action: 'add', text: '日期非法', due: '明天' }, inside)).ok, false);
    assert.equal(tool.output.render({}, added)[0].type, 'text');
  });
});

test('a scan observes running→false without rescanning the corpus', () => {
  const now = Date.now();
  const state = store({ turns: { s1: { running: true, finishedAt: null, at: now - 1_000 } } });
  assert.equal(observeHomeTurns(state, [{ id: 's1', running: false }], now), true);
  assert.deepEqual(state.turns.s1, { running: false, finishedAt: now, at: now });
  assert.equal(observeHomeTurns(state, [{ id: 's1', running: false }], now + 1), false,
    'a stable scan does not rewrite the store');
  const fresh = store();
  assert.equal(observeHomeTurns(fresh, [{ id: 's2', running: true }], now), true);
  assert.equal(fresh.turns.s2.running, true);
  assert.equal(fresh.turns.s2.finishedAt, null);
});

test('a live Agent missing from the cached scan is overlaid, not dropped', async () => {
  const ctx = createHostCtx({
    services: {
      agents: {
        list: () => [{
          id: 'live-1',
          session: { header: { id: 'live-1', cwd: '/work/repo', createdAt: Date.now() } },
        }],
        get: () => ({ status: 'running' }),
      },
      sessionPersistence: { stat: async () => ({ sizeBytes: 4321 }) },
      workspaceRegistry: { list: () => [{ id: 'w1', project: 'repo', path: '/work/repo', title: 'repo' }] },
    },
  });
  const scan = { at: Date.now(), rows: [], workspaces: [] };
  await overlayHomeLiveSessions(ctx, scan);
  assert.equal(scan.rows.length, 1, 'missing running session is appended');
  assert.equal(scan.rows[0].id, 'live-1');
  assert.equal(scan.rows[0].running, true);
  assert.equal(scan.rows[0].project, 'repo');
  assert.deepEqual(scan.rows[0].log, { ms: scan.rows[0].log.ms, size: 4321 });
  // An existing cached row only has its volatile flag refreshed; no duplicate.
  scan.rows = [{ id: 'live-1', running: false, log: { ms: 1, size: 1 } }];
  await overlayHomeLiveSessions(ctx, scan);
  assert.equal(scan.rows.length, 1);
  assert.equal(scan.rows[0].running, true);
});

test('session-version route returns the exact log size for a live read ack', async () => {
  const ctx = createHostCtx({
    services: { sessionPersistence: { stat: async (id) => (id === 'live-1' ? { sizeBytes: 777 } : undefined) } },
  });
  installHome(ctx, (target, route) => target.routes.push(route));
  const route = ctx.routes.find((entry) => entry.path === '/fairy-skin/session-version');
  assert.ok(route, 'route registered');
  const res = await callRoute(route, { method: 'GET', url: '/fairy-skin/session-version?id=live-1' });
  assert.equal(res.status, 200);
  assert.equal(JSON.parse(res.payload).version.size, 777);
  const missing = await callRoute(route, { method: 'GET', url: '/fairy-skin/session-version?id=nope' });
  assert.equal(missing.status, 404);
});

test('a legacy size:0 cursor falls back to time instead of resurfacing forever', () => {
  const store = { read: { s1: { ms: 100, size: 0 } }, turns: {} };
  const base = { id: 's1', title: 'x', updatedAt: 100, running: false };
  assert.equal(shapeHomeRows([{ ...base, log: { ms: 100, size: 5000 } }], store)[0].unread, false,
    'equal timestamp with an unknown legacy size is read');
  assert.equal(shapeHomeRows([{ ...base, log: { ms: 101, size: 5001 } }], store)[0].unread, true,
    'a genuinely newer log is still unread');
  // A real size cursor keeps the strict append rule.
  const sized = { read: { s1: { ms: 100, size: 5000 } }, turns: {} };
  assert.equal(shapeHomeRows([{ ...base, log: { ms: 200, size: 5000 } }], sized)[0].unread, false,
    'a touched log with the same size is read');
});

test('concurrent overlays cannot duplicate one Session in the board response', () => {
  const workspaces = [{ id: 'w-repo', title: 'repo', project: 'repo', path: '/work/repo' }];
  const first = row('dup-session', '/work/repo', { log: { ms: 100, size: 1000 } });
  const fresher = row('dup-session', '/work/repo', { log: { ms: 200, size: 2000 } });
  const snap = composeSnapshot(ctxWith(workspaces), { at: Date.now(), rows: [first, fresher], workspaces: [] }, store({ read: {} }));
  assert.equal(snap.sessions.length, 1, 'one row per Session id');
  assert.equal(snap.sessions[0].log.size, 2000, 'the freshest copy wins');
});

test('workspace header only scores the sessions the board shows', () => {
  const now = Date.now();
  const workspaces = [{ id: 'w-repo', title: 'repo', path: '/work/repo' }];
  const scan = {
    at: now,
    rows: [
      // Unread: on the board, its tree is fully done.
      row('board', '/work/repo', {
        log: { ms: now, size: 10 }, baseParts: { done: 100, active: 0, pending: 0 },
        baseLeaves: { done: 2, total: 2, work: 2 }, baseProgress: 100,
      }),
      // Read and finished: history, and its leftover leaf used to hold the
      // header at 7/8 forever.
      row('old', '/work/repo', {
        log: { ms: now - 9e6, size: 10 }, baseParts: { done: 83, active: 0, pending: 17 },
        baseLeaves: { done: 5, total: 6, work: 5 }, baseProgress: 83,
      }),
    ],
    workspaces: [],
  };
  // A manual todo belongs to the project panel, not this percentage.
  const state = store({
    read: { old: { ms: now, size: 999 } },
    projects: { repo: [{ id: 't1', text: '手工待办', done: false, createdAt: 1, updatedAt: 1 }] },
  });
  const info = composeSnapshot(ctxWith(workspaces), scan, state).projectsInfo.find((item) => item.project === 'repo');
  assert.equal(info.boardSessions, 1, 'only the unread row is on the board');
  assert.equal(info.treeSessions, 1, 'it carries a measured tree');
  assert.equal(info.percent, 100, 'a read conversation cannot drag the header down');
  assert.equal(info.todosTotal, 1, 'todos still count on the project panel');
});

test('the board cap trims the ranked tail, never the row that just finished', () => {
  const now = Date.now();
  const workspaces = [{ id: 'w-repo', title: 'repo', path: '/work/repo' }];
  const scan = {
    at: now,
    rows: [
      // The conversation the owner is waiting to see: finished a minute ago.
      row('just-finished', '/work/repo', {
        log: { ms: now - 60_000, size: 900 }, baseStatus: 'done', baseProgress: 100,
      }),
      // Four older conversations of the same project that are not done yet.
      ...Array.from({ length: 4 }, (_, index) => row(`older-${index}`, '/work/repo', {
        log: { ms: now - 3_600_000 * (index + 1), size: 500 },
      })),
    ],
    workspaces: [],
  };
  const snap = composeSnapshot(ctxWith(workspaces), scan, store());
  assert.equal(snap.sessions.length, 4, 'per-project display cap still applies');
  assert.ok(snap.sessions.some((item) => item.id === 'just-finished'),
    'a finished conversation is not pushed off the board by older unfinished rows');
  assert.equal(snap.sessions[0].id, 'just-finished', 'finished-and-unread ranks first');
});

test('the scan keeps recent rows instead of dropping whatever finished last', async () => {
  const now = Date.now();
  const ids = ['just-finished', 'older-0', 'older-1', 'older-2', 'older-3'];
  const records = ids.map((id) => ({
    header: { id, cwd: '/work/repo', createdAt: now - 2 * 86_400_000 },
  }));
  const treeOf = (id, at) => ({
    trees: [{
      id: 'tree-1',
      title: 'tree',
      createdAt: at,
      tasks: [{
        id: 'leaf-1',
        parent: null,
        title: 'leaf',
        status: id === 'just-finished' ? 'done' : 'active',
        done: id === 'just-finished' ? [1, 1] : [1, 2],
        timeShare: 1,
        updatedAt: at,
      }],
    }],
  });
  const promptOf = (id) => (id === 'just-finished' ? now - 60_000 : now - 3 * 86_400_000);
  const ctx = {
    get(name) {
      if (name === 'sessionQuery') return { listSessions: async () => records };
      if (name === 'sessionProjectionCache') {
        return {
          cachedSnapshot: (header) => ({
            values: {
              timeline: treeOf(header.id, promptOf(header.id)),
              title: header.id,
              sessionListMetadata: { blank: false, lastPromptAt: promptOf(header.id) },
            },
          }),
        };
      }
      if (name === 'workspaceRegistry') return { list: () => [] };
      return undefined;
    },
  };
  const rows = await collectSessions(ctx, {}, undefined);
  assert.equal(rows.length, ids.length, 'no per-project cap inside the scan');
  assert.ok(rows.some((item) => item.id === 'just-finished'));
  const finished = rows.find((item) => item.id === 'just-finished');
  assert.equal(finished.baseStatus, 'done');
  assert.equal(rows[0].id, 'just-finished', 'scan rows are ordered by recency');
});

test('board caps stay per workspace and overall after ranking', () => {
  const rows = [];
  for (const project of ['a', 'b', 'c']) {
    for (let index = 0; index < 20; index += 1) rows.push({ id: `${project}${index}`, project });
  }
  const capped = capBoardRows(rows);
  assert.equal(capped.length, 12, 'four per workspace, in rank order');
  assert.deepEqual(capped.map((item) => item.id), [
    'a0', 'a1', 'a2', 'a3', 'b0', 'b1', 'b2', 'b3', 'c0', 'c1', 'c2', 'c3',
  ], 'the cap drops the tail of each workspace, not its head');
  // The overall cap only bites once many workspaces are represented.
  const wide = Array.from({ length: 12 }, (_, index) => (
    Array.from({ length: 4 }, (_, slot) => ({ id: `p${index}-${slot}`, project: `p${index}` }))
  )).flat();
  assert.equal(capBoardRows(wide).length, 36);
});
