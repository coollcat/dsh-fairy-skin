// Feishu personal-calendar reconciliation: pure conflict predicate + a real
// route run against a disposable DSH_HOME and a mocked Feishu API.
// Run: node tools/test-feishu-calendar.mjs
//
// Field-name evidence for the timestamp assertions:
// - GET /calendar/v4/calendars/:id/events/:event_id response body lists only
//   `create_time` (seconds); there is no `update_time`/`updated_time`.
//   https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event/get
// - larksuite/oapi-sdk-go calendar/v4 CalendarEvent has `CreateTime *string`
//   and no UpdateTime.
//   https://github.com/larksuite/oapi-sdk-go/blob/v3_main/service/calendar/v4/model.go
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CALENDAR_SKEW_MS,
  calendarFingerprint,
  calendarRemoteFields,
  eventCreatedAt,
  eventUpdatedAt,
  installFeishuCalendar,
  isMissingEventError,
  repairImportedFlags,
  resolveCalendarConflict,
} from '../lib/feishu-calendar.js';
import { callRoute, createHostCtx, withTempHome } from './support/host-test.mjs';
import { readHomeStore, updateHomeStore } from '../lib/home.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(path.join(root, 'lib/feishu-calendar.js'), 'utf8');

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed += 1;
    console.log(`ok ${passed} - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    throw error;
  }
};

// ---------------------------------------------------------------- pure predicate
const T = 1_796_000_000_000;
const item = (extra = {}) => ({ id: 'todo-1', text: '预约牙医', due: '2026-12-03', done: false, updatedAt: T, ...extra });
const baseline = calendarFingerprint({ id: 'todo-1', text: '预约牙医', due: '2026-12-03' }, '个人');
const map = (extra = {}) => ({ eventId: 'evt-1', fingerprint: baseline, pushedAt: T, generation: 0, ...extra });
const evt = (extra = {}) => ({
  event_id: 'evt-1',
  summary: '预约牙医',
  start_time: { date: '2026-12-03' },
  end_time: { date: '2026-12-03' },
  status: 'confirmed',
  ...extra,
});

test('no mapping → create exactly one event', () => {
  const verdict = resolveCalendarConflict({ local: item(), mapping: null, remote: null });
  assert.equal(verdict.action, 'create');
  assert.equal(verdict.reason, 'unmapped');
});

test('mapping without eventId (failed create) → pending create', () => {
  const verdict = resolveCalendarConflict({ local: item(), mapping: { pendingKey: 'k', generation: 0 }, remote: null });
  assert.equal(verdict.action, 'create');
  assert.equal(verdict.reason, 'pending-create');
});

test('local edit is newer and remote already matches baseline → push', () => {
  const verdict = resolveCalendarConflict({
    local: item({ text: '预约牙医（改）', updatedAt: T + 60_000 }),
    mapping: map(),
    remote: evt(),
  });
  assert.equal(verdict.action, 'push');
  assert.equal(verdict.reason, 'local-changed-since-push');
});

test('both sides changed after push, no remote timestamp → local wins (documented limit)', () => {
  const verdict = resolveCalendarConflict({
    local: item({ updatedAt: T + 60_000 }),
    mapping: map(),
    remote: evt({ summary: '飞书改过的标题', start_time: { date: '2026-12-05' } }),
  });
  assert.equal(verdict.action, 'push');
  assert.equal(verdict.reason, 'both-changed-local-wins');
});

test('calendar change with no local edit → pull title/date', () => {
  const verdict = resolveCalendarConflict({
    local: item({ updatedAt: T }),
    mapping: map(),
    remote: evt({ summary: '飞书改过的标题', start_time: { date: '2026-12-05' } }),
  });
  assert.equal(verdict.action, 'pull');
  assert.equal(verdict.reason, 'event-changed-since-push');
  assert.equal(verdict.text, '飞书改过的标题');
  assert.equal(verdict.due, '2026-12-05');
});

test('explicit updates timestamp (milliseconds) wins over an unchanged local row', () => {
  const verdict = resolveCalendarConflict({
    local: item({ updatedAt: T }),
    mapping: map(),
    remote: evt({ update_time: String(T + 60_000), summary: '飞书改过的标题', start_time: { date: '2026-12-09' } }),
  });
  assert.equal(verdict.action, 'pull');
  assert.equal(verdict.reason, 'event-timestamp-newer');
  assert.equal(verdict.due, '2026-12-09');
});

test('explicit seconds-resolution updates timestamp is normalized to ms', () => {
  assert.equal(eventUpdatedAt({ update_time: '1796000060' }), T + 60_000);
  assert.equal(eventUpdatedAt({ updated_time: '1796000060000' }), T + 60_000);
  const verdict = resolveCalendarConflict({
    local: item({ updatedAt: T + 120_000 }),
    mapping: map(),
    remote: evt({ update_time: '1796000060', summary: '飞书标题', start_time: { date: '2026-12-09' } }),
  });
  assert.equal(verdict.action, 'push');
  assert.equal(verdict.reason, 'local-timestamp-newer');
});

test('timestamps within 3s are equal → noop', () => {
  const verdict = resolveCalendarConflict({
    local: item({ updatedAt: T + 1_000 }),
    mapping: map(),
    remote: evt({ update_time: T + 2_000, summary: '飞书标题', start_time: { date: '2026-12-09' } }),
  });
  assert.equal(verdict.action, 'noop');
  assert.equal(verdict.reason, 'timestamps-within-skew');
  assert.equal(CALENDAR_SKEW_MS, 3000);
});

test('identical content → noop (no PATCH)', () => {
  const verdict = resolveCalendarConflict({ local: item(), mapping: map(), remote: evt() });
  assert.equal(verdict.action, 'noop');
  assert.equal(verdict.reason, 'same-content');
});

test('event deleted and local unchanged since push → delete local', () => {
  const verdict = resolveCalendarConflict({ local: item(), mapping: map(), remote: null });
  assert.equal(verdict.action, 'delete-local');
  assert.equal(verdict.reason, 'event-removed');
});

test('cancelled event is treated as deleted', () => {
  const verdict = resolveCalendarConflict({ local: item(), mapping: map(), remote: evt({ status: 'cancelled' }) });
  assert.equal(verdict.action, 'delete-local');
});

test('event deleted but local edit is newer → rebuild exactly once', () => {
  const first = resolveCalendarConflict({
    local: item({ updatedAt: T + 60_000 }),
    mapping: map({ generation: 2 }),
    remote: null,
  });
  assert.equal(first.action, 'rebuild');
  assert.equal(first.generation, 3, 'rebuild uses a fresh generation for the idempotency key');

  // After the rebuild, pushedAt is later than the local edit. A second
  // deletion must delete the local row, not recreate it forever.
  const second = resolveCalendarConflict({
    local: item({ updatedAt: T + 60_000 }),
    mapping: map({ eventId: 'evt-new', generation: 3, pushedAt: T + 120_000 }),
    remote: null,
  });
  assert.equal(second.action, 'delete-local');
});

test('imported mapping is never written back, even when the event is gone', () => {
  const changed = resolveCalendarConflict({
    local: item({ updatedAt: T + 60_000 }),
    mapping: map({ imported: true }),
    remote: evt({ summary: '课程改名', start_time: { timestamp: '1796000060' } }),
  });
  assert.equal(changed.action, 'skip-imported');
  const gone = resolveCalendarConflict({ local: item(), mapping: map({ imported: true }), remote: null });
  assert.equal(gone.action, 'skip-imported');
});

test('stale imported flag on Fairy-owned mappings is repaired once', () => {
  const events = {
    'uuid-owned': { eventId: 'evt-a', imported: true, pushedAt: T },
    'cal:evt-b': { eventId: 'evt-b', imported: true },
    'uuid-owned-no-flag': { eventId: 'evt-c' },
  };
  assert.equal(repairImportedFlags(events), 1);
  assert.equal(events['uuid-owned'].imported, undefined);
  assert.equal(events['cal:evt-b'].imported, true, 'calendar-owned rows stay imported');
  assert.equal(repairImportedFlags(events), 0, 'repair is idempotent');
});

test('timed event keeps its format: never PATCH an all-day event over it', () => {
  const verdict = resolveCalendarConflict({
    local: item({ updatedAt: T + 60_000 }),
    mapping: map(),
    remote: evt({ start_time: { timestamp: '1796000060', timezone: 'Asia/Shanghai' } }),
  });
  assert.equal(verdict.action, 'noop');
  assert.equal(verdict.reason, 'remote-not-allday');
});

test('local todo gone → delete mirrored event', () => {
  const verdict = resolveCalendarConflict({ local: null, mapping: map(), remote: null });
  assert.equal(verdict.action, 'delete-event');
});

test('create_time is creation, not an update clock', () => {
  assert.equal(eventUpdatedAt({ create_time: '1796000060' }), 0);
  assert.equal(eventCreatedAt({ create_time: '1796000060' }), T + 60_000);
});

test('Feishu not-found codes are a reconciliation input, not a sync failure', () => {
  assert.equal(isMissingEventError({ code: 193001 }), true);
  assert.equal(isMissingEventError({ code: 193003 }), true);
  assert.equal(isMissingEventError({ code: 195000 }), true);
  assert.equal(isMissingEventError({ code: 190002 }), false);
  assert.equal(isMissingEventError(null), false);
});

test('calendarRemoteFields strips the project prefix and rejects timed events', () => {
  assert.deepEqual(calendarRemoteFields({ summary: '[repo] 标题', start_time: { date: '2026-12-09' } }, 'repo'), {
    text: '标题', due: '2026-12-09',
  });
  assert.deepEqual(calendarRemoteFields({ summary: '标题', start_time: { timestamp: '1796000060' } }, '个人'), {
    text: '标题', due: '',
  });
});

// ------------------------------------------------------------ explicit-sync audit
test('no timer/automatic push exists in the calendar module', () => {
  assert.doesNotMatch(source, /setInterval|setTimeout/, 'calendar module must not schedule itself');
  // The only sync entry points are the POST route and the OAuth callback.
  assert.match(source, /reply\(200, await syncCalendar\(ctx\)\)/);
  assert.match(source, /const synced = await syncCalendar\(ctx\)/);
  assert.equal((source.match(/await syncCalendar\(ctx\)/g) || []).length, 2);
});

test('syncCalendarNow actually branches on resolveCalendarConflict', () => {
  assert.match(source, /resolveCalendarConflict\(\{ local: item, mapping: existing \|\| null, remote: liveRemote, scope \}\)/);
  for (const action of ['noop', 'pull', 'rebuild', 'delete-local', 'create']) {
    assert.match(source, new RegExp(`verdict\\.action === '${action}'`));
  }
  assert.match(source, /resolveCalendarConflict\(\{ local: null, mapping: existing, remote: null \}\)/);
  assert.match(source, /isMissingEventError\(error\)/);
});

test('imported rows are only minted by the pull path, never by sync', () => {
  // One site: the pull mapping. A second `imported: true` would mean sync can
  // flip a Fairy-owned mapping (the bug that froze "预约牙医").
  assert.equal((source.match(/imported: true/g) || []).length, 1);
  assert.match(source, /const imported = !previous \|\| Boolean\(previous\.imported\)/);
});

// --------------------------------------------------------------- route-level run
function feishuMock(seed = []) {
  const state = new Map(seed.map((event) => [event.event_id, event]));
  const calls = [];
  let created = 0;
  let hook = null;
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    if (hook) hook(method, href);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, href, body });
    if (href.includes('/oauth/v3/token')) {
      return { json: async () => ({ code: 0, access_token: 'token', refresh_token: 'refresh', expires_in: 7200 }) };
    }
    if (!href.includes('/open-apis/calendar/v4/')) throw new Error(`unexpected fetch ${method} ${href}`);
    if (method === 'GET' && href.includes('/calendar/v4/calendars?')) {
      return { json: async () => ({ code: 0, data: { calendar_list: [{ calendar_id: 'cal-1' }] } }) };
    }
    if (method === 'GET' && /\/calendars\/[^/]+\/events\?/.test(href)) {
      return { json: async () => ({ code: 0, data: { items: [...state.values()] } }) };
    }
    const eventPath = href.match(/\/events\/([^/?]+)$/);
    if (method === 'GET' && eventPath) {
      const id = decodeURIComponent(eventPath[1]);
      const event = state.get(id);
      if (!event) return { json: async () => ({ code: 193001, msg: 'event not found' }) };
      return { json: async () => ({ code: 0, data: { event } }) };
    }
    if (method === 'POST') {
      created += 1;
      const id = `evt-${created}`;
      const event = {
        event_id: id,
        status: 'confirmed',
        summary: body.summary,
        start_time: body.start_time,
        end_time: body.end_time,
      };
      state.set(id, event);
      return { json: async () => ({ code: 0, data: { event } }) };
    }
    if (method === 'PATCH' && eventPath) {
      const id = decodeURIComponent(eventPath[1]);
      const event = { ...state.get(id), ...body };
      state.set(id, event);
      return { json: async () => ({ code: 0, data: { event } }) };
    }
    if (method === 'DELETE' && eventPath) {
      state.delete(decodeURIComponent(eventPath[1]));
      return { json: async () => ({ code: 0, data: {} }) };
    }
    throw new Error(`unexpected calendar call ${method} ${href}`);
  };
  return { state, calls, created: () => created, setHook: (fn) => { hook = fn; } };
}

const credentials = (grant) => {
  let record = { kind: 'grant', payload: grant };
  return {
    readRecord: async (key) => (key === 'fairy-skin/feishu-calendar' ? record : null),
    modifyRecord: async (key, mutate) => { record = mutate(record); },
    resolve: async () => ({ value: 'app-secret' }),
  };
};

async function runRouteTest() {
  await withTempHome('fairy-calendar-', async (tempHome) => {
    const dir = path.join(tempHome, 'storages', 'fairy-skin');
    mkdirSync(dir, { recursive: true });
    const homeFile = path.join(dir, 'home.json');
    const configFile = path.join(dir, 'feishu.json');
    const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

    const t0 = Date.now() - 120_000;
    write(homeFile, {
      personal: [
        { id: 'todo-1', text: '预约牙医', done: false, due: '2026-12-03', createdAt: t0, updatedAt: t0 },
        { id: 'todo-2', text: '交周报', done: false, due: '2026-12-04', createdAt: t0, updatedAt: t0 },
        { id: 'cal:evt-imported', text: '建工2504C 综合实训', done: false, due: '2026-12-01', createdAt: t0, updatedAt: t0 },
      ],
    });
    write(configFile, {
      calendarId: 'cal-1',
      calendarEvents: {
        'cal:evt-imported': { eventId: 'evt-imported', fingerprint: 'old', due: '2026-12-01', pushedAt: t0, generation: 0, imported: true },
      },
    });

    const mock = feishuMock([{
      event_id: 'evt-imported',
      status: 'confirmed',
      summary: '建工2504C 综合实训',
      start_time: { date: '2026-12-01' },
      end_time: { date: '2026-12-01' },
    }]);
    const routes = [];
    const ctx = createHostCtx({
      services: {
        credentials: credentials({
          appId: 'cli-test',
          domain: 'feishu',
          accessToken: 'access-token',
          refreshToken: 'refresh-token',
          expiresAt: Date.now() + 3600_000,
          refreshExpiresAt: Date.now() + 86400_000,
          scope: 'calendar',
        }),
      },
    });
    installFeishuCalendar(ctx, (current, route) => routes.push(route));
    const route = routes.find((entry) => entry.path === '/fairy-skin/feishu-calendar');
    assert.ok(route, 'calendar route registered');
    const sync = async () => {
      const res = await callRoute(route, { method: 'POST' });
      return JSON.parse(res.payload);
    };
    const callsSince = (at) => mock.calls.slice(at);
    const count = (calls, method, match = '') => calls.filter((call) => call.method === method && call.href.includes(match)).length;

    // 1. First explicit sync: two unmapped todos → exactly two creations.
    let mark = mock.calls.length;
    let result = await sync();
    assert.equal(result.ok, true);
    assert.equal(result.created, 2);
    assert.equal(result.skipped, 1, 'imported row skipped');
    assert.equal(result.total, 3);
    assert.equal(count(callsSince(mark), 'POST'), 2);
    assert.equal(count(callsSince(mark), 'GET', '/events/evt-'), 0, 'no detail GET before first create');
    assert.equal(result.imported, 0, 'the seed event is already imported');
    const mapping1 = read(configFile).calendarEvents;
    assert.equal(mapping1['todo-1'].imported, undefined, 'sync-created mapping stays Fairy-owned');
    assert.equal(mapping1['cal:evt-imported'].imported, true);

    // 2. Second sync with no changes: no POST, no PATCH, no duplicate.
    mark = mock.calls.length;
    result = await sync();
    assert.equal(result.created, 0);
    assert.equal(result.updated, 0);
    assert.equal(count(callsSince(mark), 'POST'), 0, 'dedup: never create when a mapping exists');
    assert.equal(count(callsSince(mark), 'PATCH'), 0, 'unchanged rows are not rewritten');
    assert.equal(count(callsSince(mark), 'GET', '/events/evt-'), 2, 'one read per mapped Fairy event');

    // 3. Local edit → a single PATCH with the new title.
    let home = read(homeFile);
    let config = read(configFile);
    const p1 = home.personal.find((entry) => entry.id === 'todo-1');
    p1.text = '预约牙医（改）';
    p1.updatedAt = Date.now() - 30_000;
    config.calendarEvents['todo-1'].pushedAt = Date.now() - 60_000;
    write(homeFile, home);
    write(configFile, config);
    mark = mock.calls.length;
    result = await sync();
    assert.equal(result.updated, 1);
    assert.equal(count(callsSince(mark), 'PATCH'), 1);
    const patched = callsSince(mark).find((call) => call.method === 'PATCH');
    assert.equal(patched.body.summary, '预约牙医（改）');

    // 4. Calendar edit with no local edit → local title/date are pulled.
    home = read(homeFile);
    config = read(configFile);
    const p2 = home.personal.find((entry) => entry.id === 'todo-2');
    p2.updatedAt = Date.now() - 120_000;
    config.calendarEvents['todo-2'].pushedAt = Date.now() - 60_000;
    write(homeFile, home);
    write(configFile, config);
    const p2Event = mock.state.get(config.calendarEvents['todo-2'].eventId);
    mock.state.set(p2Event.event_id, { ...p2Event, summary: '飞书改的标题', start_time: { date: '2026-12-09' } });
    mark = mock.calls.length;
    result = await sync();
    assert.equal(result.pulled, 1);
    assert.equal(count(callsSince(mark), 'PATCH'), 0, 'a calendar edit must not be overwritten');
    home = read(homeFile);
    const pulled = home.personal.find((entry) => entry.id === 'todo-2');
    assert.equal(pulled.text, '飞书改的标题');
    assert.equal(pulled.due, '2026-12-09');

    // 5. Event deleted, local untouched → delete the local todo.
    home = read(homeFile);
    config = read(configFile);
    home.personal.find((entry) => entry.id === 'todo-1').updatedAt = Date.now() - 5_000;
    config.calendarEvents['todo-1'].pushedAt = Date.now() - 4_000;
    write(homeFile, home);
    write(configFile, config);
    mock.state.delete(config.calendarEvents['todo-1'].eventId);
    result = await sync();
    assert.equal(result.removed, 1);
    home = read(homeFile);
    assert.equal(home.personal.some((entry) => entry.id === 'todo-1'), false, 'deleted event removes the local row');

    // 6. Event deleted, local edit newer → rebuild once; a second deletion then
    //    removes the local row instead of recreating forever.
    home = read(homeFile);
    config = read(configFile);
    home.personal.find((entry) => entry.id === 'todo-2').updatedAt = Date.now() - 30_000;
    config.calendarEvents['todo-2'].pushedAt = Date.now() - 60_000;
    write(homeFile, home);
    write(configFile, config);
    mock.state.delete(config.calendarEvents['todo-2'].eventId);
    result = await sync();
    assert.equal(result.recreated, 1);
    assert.equal(result.created, 1);
    config = read(configFile);
    const rebuiltId = config.calendarEvents['todo-2'].eventId;
    assert.ok(mock.state.has(rebuiltId), 'event was rebuilt once');
    mock.state.delete(rebuiltId);
    result = await sync();
    assert.equal(result.removed, 1, 'second deletion deletes the local row');
    assert.equal(result.recreated, 0);
    home = read(homeFile);
    assert.equal(home.personal.some((entry) => entry.id === 'todo-2'), false);

    // 7. Imported row is skipped without even reading it.
    mark = mock.calls.length;
    result = await sync();
    assert.equal(result.skipped >= 1, true);
    assert.equal(callsSince(mark).some((call) => call.href.includes('evt-imported')), false);

    // 8. A concurrent owner write during a sync must survive: the sync used to
    // write the whole store snapshot back at the end and silently dropped it.
    let injected = false;
    mock.setHook((method) => {
      if (injected || method !== 'POST') return;
      injected = true;
      updateHomeStore((current) => {
        current.personal.push({
          id: 'race-todo', text: '同步期间新增', done: false, due: '2026-12-06',
          createdAt: Date.now(), updatedAt: Date.now(),
        });
        return true;
      });
    });
    updateHomeStore((current) => {
      current.personal.push({
        id: 'todo-3', text: '同步期间的第二条', done: false, due: '2026-12-07',
        createdAt: Date.now(), updatedAt: Date.now(),
      });
      return true;
    });
    await sync();
    mock.setHook(null);
    const merged = readHomeStore();
    assert.ok(injected, 'the mock observed a create during the sync');
    assert.ok(merged.personal.some((item) => item.id === 'race-todo'), 'concurrent write survives the sync');
    assert.ok(merged.personal.some((item) => item.id === 'todo-3'), 'local write that triggered the sync survives');

    // 9. A calendar-only event added in Feishu is imported by the same sync.
    mock.state.set('evt-new', {
      event_id: 'evt-new', status: 'confirmed', summary: '飞书新增日程',
      start_time: { date: '2026-12-15' }, end_time: { date: '2026-12-15' },
    });
    result = await sync();
    assert.equal(result.imported, 1, 'new calendar event is imported');
    assert.ok(readHomeStore().personal.some((item) => item.id === 'cal:evt-new'), 'imported event becomes a todo');
    assert.equal(read(configFile).calendarEvents['cal:evt-new'].imported, true);

  });
}

await runRouteTest();
passed += 1;

console.log(`ok ${passed} - route: explicit sync creates once, dedups, pulls, deletes and rebuilds once`);
console.log(`\n${passed} checks passed`);
