// Bitable synchronization in an in-memory filesystem; fetch never leaves Node.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';

const strip = (text) => text.replace(/^import .*;\n/gm, '').replace(/^export \{.*;\n/gm, '').replace(/^export /gm, '');
// The Host resolves its storage through the shared DSH-home module; this VM
// strips imports, so inline the same source instead of a second copy.
const sharedHome = strip(readFileSync(new URL('../lib/shared/dsh-home.js', import.meta.url), 'utf8'));
const source = strip(readFileSync(new URL('../lib/feishu.js', import.meta.url), 'utf8'));
const copy = (value) => JSON.parse(JSON.stringify(value));

function mirror(initial) {
  let store = copy(initial);
  const files = new Map([
    ['/memory/integrations/dsh-feishu/config.json', JSON.stringify({ bots: [{ activated: true, appId: 'test-app', secretRef: 'TEST_SECRET' }] })],
    ['/memory/.credentials.yaml', 'refs:\n  TEST_SECRET: fake-secret\n'],
    ['/memory/storages/fairy-skin/feishu.json', JSON.stringify({ appToken: 'app', tableId: 'table' })],
  ]);
  const remote = new Map();
  const calls = [];
  let hook = null;
  let responder = null;
  let writes = 0;
  const context = vm.createContext({
    // POSIX path semantics keep the in-memory '/memory/...' files matching on
    // Windows too, where the native path module would join with backslashes.
    process: { env: { DSH_HOME: '/memory' } }, homedir: () => '/memory', ...path.posix,
    readFileSync(file) { if (!files.has(file)) throw new Error('missing'); return files.get(file); },
    mkdirSync() {}, writeFileSync(file, text) { files.set(file, text); },
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    readHomeStore: () => copy(store),
    updateHomeStore(fn) { const current = copy(store); if (fn(current) !== false) { store = current; writes++; } },
    fetch: async (url, init = {}) => {
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method, url, body });
      if (url.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'fake-token' }) };
      if (hook) await hook(method, url);
      if (responder) {
        const custom = await responder(method, url, body);
        if (custom) return { json: async () => custom };
      }
      if (method === 'GET') return { json: async () => ({ code: 0, data: { items: [...remote.values()] } }) };
      if (url.endsWith('batch_create')) for (const row of body.records) remote.set(row.fields['节点ID'], { record_id: row.fields['节点ID'], fields: row.fields, last_modified_time: Date.now() });
      if (url.endsWith('batch_update')) for (const row of body.records) remote.set(row.fields['节点ID'], {
        record_id: row.record_id, fields: { ...remote.get(row.fields['节点ID'])?.fields, ...row.fields }, last_modified_time: Date.now(),
      });
      if (url.endsWith('batch_delete')) for (const id of body.records) remote.delete(id);
      return { json: async () => ({ code: 0, data: {} }) };
    },
    Date, Map, Set, Promise, Object, Array, Number, String, JSON, AbortSignal, URLSearchParams,
  });
  vm.runInContext(sharedHome + source + '\nglobalThis.sync = syncTodos;', context);
  return {
    sync: context.sync, remote, calls, files,
    store: () => store, writes: () => writes,
    edit(fn) { fn(store); },
    hook(fn) { hook = fn; },
    respond(fn) { responder = typeof fn === 'function' ? fn : null; },
  };
}
const todo = (id, extra = {}) => ({ id, text: id, done: false, due: '', stream: '', order: 1, origin: 'user', createdAt: 1, updatedAt: 1, ...extra });
const fields = (item, scope = 'repo') => ({ '节点ID': item.id, '待办': item.text, '项目': scope, '已完成': item.done, '流水': item.stream, '排序': item.order });

test('Bitable merges remote edits without dropping local edits, removals, read cursors or calendar imports', async () => {
  const m = mirror({ personal: [], projects: { repo: [todo('edited'), todo('removed'), todo('remote')] }, read: {}, deleted: {} });
  for (const id of ['edited', 'removed', 'remote']) m.remote.set(id, { record_id: id, fields: fields(todo(id, { text: `remote-${id}` })), last_modified_time: 10000 });
  m.hook((method) => {
    if (method !== 'GET') return;
    m.hook(null);
    m.edit((store) => {
      store.projects.repo[0].text = 'new owner edit';
      store.projects.repo[0].updatedAt = 20000;
      store.projects.repo = store.projects.repo.filter((item) => item.id !== 'removed');
      store.projects.repo.push(todo('new-local'));
      store.personal.push(todo('cal:new'));
      store.deleted.removed = 20000;
      store.read.s1 = { ms: 20000, size: 100 };
    });
  });
  await m.sync();
  const result = m.store();
  assert.equal(result.projects.repo.find((row) => row.id === 'edited').text, 'new owner edit');
  assert.equal(result.projects.repo.some((row) => row.id === 'removed'), false);
  assert.equal(result.projects.repo.find((row) => row.id === 'remote').text, 'remote-remote');
  assert.ok(result.projects.repo.some((row) => row.id === 'new-local'));
  assert.ok(result.personal.some((row) => row.id === 'cal:new'));
  assert.deepEqual(result.read.s1, { ms: 20000, size: 100 });
  assert.equal(result.deleted.removed, 20000);
  assert.ok(!result.feishuIds.includes('new-local'), 'concurrent additions were not pushed yet');
});

test('persistent known ids stop recreating owner deletions on the next explicit sync', async () => {
  const m = mirror({ personal: [], projects: { repo: [todo('one')] }, read: {}, deleted: {} });
  await m.sync();
  assert.deepEqual(copy(m.store().feishuIds), ['one']);
  m.remote.delete('one');
  const result = await m.sync();
  assert.equal(result.remoteRemoved, 1);
  assert.equal(m.store().projects.repo, undefined);
});

test('concurrent sync clicks share one run and stream-only edits are pushed', async () => {
  const item = todo('one', { stream: 'new-lane', updatedAt: 10000 });
  const m = mirror({ personal: [], projects: { repo: [item] }, read: {}, deleted: {} });
  m.remote.set('one', { record_id: 'one', fields: fields({ ...item, stream: 'old-lane' }), last_modified_time: 1 });
  const first = m.sync();
  const second = m.sync();
  assert.equal(first, second);
  await Promise.all([first, second]);
  assert.equal(m.calls.filter((call) => call.url.endsWith('batch_update')).length, 1);
  assert.equal(m.remote.get('one').fields['流水'], 'new-lane');
  assert.equal(m.writes(), 1);
});

test('failed remote requests do not write stale local state', async () => {
  const m = mirror({ personal: [], projects: { repo: [todo('one')] }, read: {}, deleted: {} });
  m.hook(() => { throw new Error('network down'); });
  await assert.rejects(m.sync(), /network down/);
  assert.equal(m.writes(), 0);
  assert.equal(m.store().projects.repo[0].id, 'one');
});

test('an empty due date is sent as an explicit null cell value', async () => {
  const item = todo('one', { updatedAt: 10000 });
  const m = mirror({ personal: [], projects: { repo: [item] }, read: {}, deleted: {} });
  m.remote.set('one', { record_id: 'one', fields: { ...fields(item), '截止日期': 1796054400000 }, last_modified_time: 1 });
  await m.sync();
  const update = m.calls.find((call) => call.url.endsWith('batch_update'));
  assert.equal(update.body.records[0].fields['截止日期'], null);
  assert.equal(m.remote.get('one').fields['截止日期'], null);
});

for (const action of ['create', 'update']) {
  for (const change of ['edit', 'delete']) {
    test(`concurrent ${change} during batch_${action} survives the next explicit sync`, async () => {
      const item = todo('one', { text: 'before network', updatedAt: 10000 });
      const m = mirror({ personal: [], projects: { repo: [item] }, read: {}, deleted: {} });
      if (action === 'update') m.remote.set('one', { record_id: 'one', fields: fields(todo('one')), last_modified_time: 1 });
      m.hook((_method, url) => {
        if (!url.endsWith(`batch_${action}`)) return;
        m.hook(null);
        m.edit((current) => {
          if (change === 'edit') {
            current.projects.repo[0].text = 'owner edit during network';
            current.projects.repo[0].updatedAt = 20000;
          } else {
            current.projects.repo = [];
            current.deleted.one = 20000;
          }
        });
      });
      await m.sync();
      // The next sync is the real check: it must classify the concurrent owner
      // edit as local (edit) or honour the deletion (delete), not resurrect the
      // pre-network snapshot.
      await m.sync();
      if (change === 'edit') {
        assert.equal(m.store().projects.repo[0].text, 'owner edit during network');
        assert.equal(m.remote.get('one').fields['待办'], 'owner edit during network');
      } else {
        assert.equal((m.store().projects.repo || []).length, 0);
        assert.equal(m.remote.has('one'), false);
      }
      assert.deepEqual(copy(m.store().feishuPending || []), [], 'successful unchanged retry clears the pending id');
    });
  }
}

test('a later failed batch retains edits made during an earlier committed batch', async () => {
  const m = mirror({ personal: [], projects: { repo: [todo('created', { updatedAt: 10000 }), todo('updated', { text: 'push me', updatedAt: 10000 })] }, read: {}, deleted: {} });
  m.remote.set('updated', { record_id: 'updated', fields: fields(todo('updated')), last_modified_time: 1 });
  m.hook((_method, url) => {
    if (url.endsWith('batch_create')) m.edit((current) => {
      current.projects.repo[0].text = 'owner edit during partial success';
      current.projects.repo[0].updatedAt = 20000;
    });
    if (url.endsWith('batch_update')) throw new Error('second batch failed');
  });
  await assert.rejects(m.sync(), /second batch failed/);
  assert.ok(m.store().feishuPending.includes('created'));
  m.hook(null);
  await m.sync();
  assert.equal(m.remote.get('created').fields['待办'], 'owner edit during partial success');
  assert.equal(m.store().projects.repo.find((item) => item.id === 'created').text, 'owner edit during partial success');
});

test('a truncated Bitable listing never deletes or duplicates known local rows', async () => {
  const m = mirror({ personal: [], projects: { repo: [todo('one'), todo('two')] }, read: {}, deleted: {} });
  await m.sync();
  assert.equal(m.remote.size, 2);
  m.respond((method, url) => {
    if (method !== 'GET' || url.includes('tenant_access_token')) return null;
    return {
      code: 0,
      data: {
        items: [{ record_id: 'one', fields: fields(todo('one', { text: 'one' })), last_modified_time: 1 }],
        has_more: true,
        page_token: '',
      },
    };
  });
  const result = await m.sync();
  assert.equal(result.incomplete, true, 'the cut-off listing is reported');
  assert.equal(m.store().projects.repo.some((row) => row.id === 'two'), true, 'a known row missing from the cut-off listing survives');
  assert.equal(m.store().projects.repo.length, 2);
  assert.equal(m.calls.filter((call) => call.url.endsWith('batch_create')).length, 1, 'no duplicate create while the listing is incomplete');
  m.respond(null);
  const complete = await m.sync();
  assert.equal(complete.incomplete, undefined);
  assert.equal(m.store().projects.repo.length, 2);
});

test('an auth error invalidates the cached tenant token and retries the read once', async () => {
  const m = mirror({ personal: [], projects: { repo: [todo('one')] }, read: {}, deleted: {} });
  await m.sync();
  assert.equal(m.calls.filter((call) => call.url.includes('tenant_access_token')).length, 1);
  let failed = false;
  m.respond((method, url) => {
    if (method === 'GET' && !url.includes('tenant_access_token') && !failed) {
      failed = true;
      return { code: 99991663, msg: 'Invalid access token' };
    }
    return null;
  });
  const result = await m.sync();
  assert.equal(result.ok, true);
  assert.equal(m.calls.filter((call) => call.url.includes('tenant_access_token')).length, 2, 'a fresh token is minted after the auth error');
  assert.equal(m.store().projects.repo[0].id, 'one');
});
