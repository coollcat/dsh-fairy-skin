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
  BEIJING_OFFSET_MS,
  CALENDAR_SKEW_MS,
  calendarEventClock,
  calendarFingerprint,
  calendarRemoteFields,
  eventUpdatedAt,
  completeFeishuTask,
  installFeishuCalendar,
  isRecurringEvent,
  isMissingEventError,
  repairImportedFlags,
  resolveCalendarConflict,
  taskDone,
  taskRow,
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

test('calendarEventClock keeps the wall clock of a timed event', () => {
  assert.equal(BEIJING_OFFSET_MS, 8 * 3600 * 1000);
  // 2026-12-07 08:10 Asia/Shanghai == 2026-12-07T00:10Z
  const seconds = Math.floor(Date.UTC(2026, 11, 7, 0, 10) / 1000);
  assert.deepEqual(calendarEventClock({ timestamp: String(seconds), timezone: 'Asia/Shanghai' }), {
    due: '2026-12-07', at: '08:10',
  });
  // Millisecond timestamps are normalized, not read as a 1970 date.
  assert.deepEqual(calendarEventClock({ timestamp: String(seconds * 1000) }), { due: '2026-12-07', at: '08:10' });
  // An all-day event has no clock.
  assert.deepEqual(calendarEventClock({ date: '2026-12-07' }), { due: '2026-12-07', at: '' });
  assert.deepEqual(calendarEventClock({ timestamp: '0' }), { due: '', at: '' });
  assert.deepEqual(calendarEventClock(null), { due: '', at: '' });
});

test('isRecurringEvent only flags series masters', () => {
  assert.equal(isRecurringEvent({ recurrence: 'FREQ=WEEKLY;INTERVAL=1;COUNT=3' }), true);
  assert.equal(isRecurringEvent({ recurrence: ['FREQ=DAILY;INTERVAL=1'] }), true);
  assert.equal(isRecurringEvent({ recurrence: '' }), false);
  assert.equal(isRecurringEvent({ recurrence: [''] }), false);
  assert.equal(isRecurringEvent({}), false);
  assert.equal(isRecurringEvent(null), false);
  // An edited single occurrence is a concrete event, not a series.
  assert.equal(isRecurringEvent({ recurrence: 'FREQ=WEEKLY', is_exception: true }), false);
});

test('a Feishu task becomes a todo row with its due date and clock', () => {
  // 2026-12-07 08:10 Asia/Shanghai
  const timestamp = String(Date.UTC(2026, 11, 7, 0, 10));
  const row = taskRow({ guid: 'g-1', summary: '交周报', due: { timestamp, is_all_day: false } });
  assert.deepEqual(row, { id: 'task:g-1', text: '交周报', due: '2026-12-07', at: '08:10', done: false });
  // An all-day task is a date, never a clock.
  assert.deepEqual(taskRow({ guid: 'g-2', summary: '报销', due: { timestamp, is_all_day: true } }), {
    id: 'task:g-2', text: '报销', due: '2026-12-07', at: '', done: false,
  });
  // No due date, no title, no guid: an undated row, a placeholder title, or nothing.
  assert.deepEqual(taskRow({ guid: 'g-3' }), { id: 'task:g-3', text: '(无标题任务)', due: '', at: '', done: false });
  assert.equal(taskRow({ summary: '没有 guid' }), null);
  assert.equal(taskDone({ completed_at: '1796000000000' }), true);
  assert.equal(taskDone({ completed_at: '0', status: 'todo' }), false);
  assert.equal(taskDone({ status: 'done' }), true);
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

test('imported rows are only minted by the pull paths, never by sync', () => {
  // Two sites: the calendar pull mapping and the task pull row. Sync must never
  // flip a Fairy-owned mapping (the bug that froze "预约牙医").
  assert.equal((source.match(/imported: true/g) || []).length, 2);
  assert.match(source, /const imported = !previous \|\| Boolean\(previous\.imported\)/);
});

test('calendar token and API requests carry a 15s abort timeout', () => {
  assert.match(source, /const REQUEST_TIMEOUT_MS = 15_000/);
  assert.equal((source.match(/signal: AbortSignal\.timeout\(REQUEST_TIMEOUT_MS\)/g) || []).length, 2);
});

// --------------------------------------------------------------- route-level run
function feishuMock(seed = [], instances = {}, tasks = []) {
  const state = new Map(seed.map((event) => [event.event_id, event]));
  const taskState = new Map(tasks.map((task) => [task.guid, task]));
  const calls = [];
  let created = 0;
  let hook = null;
  let responder = null;
  let truncated = false;
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    if (hook) hook(method, href);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, href, body, signal: Boolean(init.signal), authorization: init.headers?.authorization || '' });
    if (responder) {
      const custom = await responder({ method, href, body, init });
      if (custom) return { json: async () => custom };
    }
    if (href.includes('/oauth/v3/token')) {
      return { json: async () => ({ code: 0, access_token: 'token', refresh_token: 'refresh', expires_in: 7200 }) };
    }
    if (href.includes('/task/v2/tasks')) {
      if (method === 'GET') {
        return { json: async () => ({ code: 0, data: { items: [...taskState.values()], has_more: false } }) };
      }
      if (method === 'PATCH') {
        const guid = decodeURIComponent(href.match(/\/task\/v2\/tasks\/([^/?]+)/)[1]);
        const task = { ...taskState.get(guid), ...body.task };
        taskState.set(guid, task);
        return { json: async () => ({ code: 0, data: { task } }) };
      }
    }
    if (!href.includes('/open-apis/calendar/v4/')) throw new Error(`unexpected fetch ${method} ${href}`);
    if (method === 'GET' && href.includes('/calendar/v4/calendars?')) {
      return { json: async () => ({ code: 0, data: { calendar_list: [{ calendar_id: 'cal-1' }] } }) };
    }
    if (method === 'GET' && /\/calendars\/[^/]+\/events\?/.test(href)) {
      // The start_time/end_time form cannot paginate: a cut-off listing comes
      // back as `has_more` with no cursor. It must never read as "all deleted".
      if (truncated) return { json: async () => ({ code: 0, data: { items: [], has_more: true } }) };
      return { json: async () => ({ code: 0, data: { items: [...state.values()] } }) };
    }
    // /events/:event_id/instances?start_time=…&end_time=…
    const instancePath = href.match(/\/events\/([^/?]+)\/instances\?/);
    if (method === 'GET' && instancePath) {
      const id = decodeURIComponent(instancePath[1]);
      const list = instances[id];
      if (!list) return { json: async () => ({ code: 193001, msg: 'event not found' }) };
      return { json: async () => ({ code: 0, data: { items: list } }) };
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
  // `instances` is live: a test can add a series after the mock was built.
  return {
    state, calls, instances, taskState, created: () => created,
    setHook: (fn) => { hook = fn; },
    setResponder: (fn) => { responder = typeof fn === 'function' ? fn : null; },
    setTruncated: (value) => { truncated = value === true; },
  };
}

const credentials = (grant) => {
  let record = { kind: 'grant', payload: grant };
  return {
    readRecord: async (key) => (key === 'fairy-skin/feishu-calendar' ? record : null),
    modifyRecord: async (key, mutate) => { record = mutate(record); },
    resolve: async () => ({ value: 'app-secret' }),
    current: () => record,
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
    // The imported schedule row is not a push candidate at all: it is not even
    // counted in `total`, so a calendar import can never be rewritten.
    assert.equal(result.skipped, 0, 'imported row skipped');
    assert.equal(result.total, 2);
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
    assert.equal(result.skipped, 0);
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

// ------------------------------------------------- pull: defects 1-3, real route
const beijingDate = (offsetDays) => new Date(Date.now() + offsetDays * 86400000 + BEIJING_OFFSET_MS)
  .toISOString().slice(0, 10);
const atSeconds = (offsetDays, hour, minute) => {
  const [year, month, day] = beijingDate(offsetDays).split('-').map(Number);
  return String(Math.floor(Date.UTC(year, month - 1, day, hour - 8, minute) / 1000));
};
const timedEvent = (id, offsetDays, hour, minute, extra = {}) => ({
  event_id: id,
  status: 'confirmed',
  summary: '授课 · 综合实训',
  start_time: { timestamp: atSeconds(offsetDays, hour, minute), timezone: 'Asia/Shanghai' },
  end_time: { timestamp: atSeconds(offsetDays, hour, minute + 40), timezone: 'Asia/Shanghai' },
  ...extra,
});
const allDayEvent = (id, due, summary, extra = {}) => ({
  event_id: id,
  status: 'confirmed',
  summary,
  start_time: { date: due },
  end_time: { date: due },
  ...extra,
});

async function runPullTest() {
  await withTempHome('fairy-calendar-pull-', async (tempHome) => {
    const dir = path.join(tempHome, 'storages', 'fairy-skin');
    mkdirSync(dir, { recursive: true });
    const homeFile = path.join(dir, 'home.json');
    const configFile = path.join(dir, 'feishu.json');
    const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
    const t0 = Date.now() - 120_000;

    const keptDue = beijingDate(3);
    const ghostDue = beijingDate(4);
    const staleButAlive = '2035-01-01';
    const masterDue = beijingDate(10);
    write(homeFile, {
      personal: [
        { id: 'cal:evt-a', text: '已导入的日程', done: false, due: keptDue, createdAt: t0, updatedAt: t0 },
        { id: 'cal:evt-ghost', text: '飞书已删的日程', done: false, due: ghostDue, createdAt: t0, updatedAt: t0 },
        { id: 'cal:evt-old', text: '窗口外的旧行', done: false, due: staleButAlive, createdAt: t0, updatedAt: t0 },
      ],
    });
    const importedMapping = (eventId, due) => ({
      eventId, calendarId: 'cal-1', fingerprint: 'old', due, pushedAt: t0, generation: 0, imported: true,
    });
    write(configFile, {
      calendarId: 'cal-1',
      calendarEvents: {
        'cal:evt-a': importedMapping('evt-a', keptDue),
        'cal:evt-ghost': importedMapping('evt-ghost', ghostDue),
        'cal:evt-old': importedMapping('evt-old', staleButAlive),
      },
    });

    const mock = feishuMock([allDayEvent('evt-a', keptDue, '已导入的日程')]);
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
    const pullRoute = routes.find((entry) => entry.path === '/fairy-skin/feishu-calendar/pull');
    const syncRoute = routes.find((entry) => entry.path === '/fairy-skin/feishu-calendar');
    assert.ok(pullRoute, 'pull route registered');
    const pull = async () => JSON.parse((await callRoute(pullRoute, { method: 'POST' })).payload);
    const sync = async () => JSON.parse((await callRoute(syncRoute, { method: 'POST' })).payload);
    const callsSince = (at) => mock.calls.slice(at);
    const count = (calls, method, match = '') => calls
      .filter((call) => call.method === method && call.href.includes(match)).length;
    const rows = () => read(homeFile).personal;
    const mappings = () => read(configFile).calendarEvents;

    // 1. An imported row whose event is gone from Feishu is removed; a row
    //    outside the pull window is not touched, and a second pull is a no-op.
    let mark = mock.calls.length;
    let result = await pull();
    assert.equal(result.ok, true);
    assert.equal(result.created, 0);
    assert.equal(result.updated, 0);
    assert.equal(result.removed, 1, 'deleted Feishu event removes its imported row');
    assert.equal(result.cleaned, 1, 'the stale mapping is dropped with the row');
    assert.equal(rows().some((row) => row.id === 'cal:evt-ghost'), false);
    assert.equal(mappings()['cal:evt-ghost'], undefined);
    assert.ok(rows().some((row) => row.id === 'cal:evt-a'), 'a live event keeps its row');
    assert.ok(rows().some((row) => row.id === 'cal:evt-old'), 'rows outside [-365d,+730d] are never cleaned');
    assert.ok(mappings()['cal:evt-old'], 'out-of-window mapping survives');
    assert.equal(count(callsSince(mark), 'GET', '/instances?'), 0, 'no series → no instances call');

    mark = mock.calls.length;
    result = await pull();
    assert.equal(result.created, 0);
    assert.equal(result.updated, 0);
    assert.equal(result.removed, 0, 'pull is idempotent');
    assert.equal(count(callsSince(mark), 'GET', '/calendars/cal-1/events?'), 1, 'one listing per calendar');

    // 2. `status: cancelled` is the same retirement, not a live event.
    const cancelledDue = beijingDate(2);
    mock.state.set('evt-cancelled', allDayEvent('evt-cancelled', cancelledDue, '被改期掉的旧实例', { status: 'cancelled' }));
    write(homeFile, {
      personal: [...rows(), { id: 'cal:evt-cancelled', text: '被改期掉的旧实例', done: false, due: cancelledDue, createdAt: t0, updatedAt: t0 }],
    });
    write(configFile, {
      calendarId: 'cal-1',
      calendarEvents: { ...mappings(), 'cal:evt-cancelled': importedMapping('evt-cancelled', cancelledDue) },
    });
    result = await pull();
    assert.equal(result.removed, 1, 'a cancelled instance is cleaned up too');
    assert.equal(rows().some((row) => row.id === 'cal:evt-cancelled'), false);
    assert.equal(mappings()['cal:evt-cancelled'], undefined);

    // 3. A recurring event is listed once but happens three times: only the
    //    instances become rows (one per occurrence), never the series master.
    const firstOccurrence = atSeconds(10, 8, 10);
    const secondOccurrence = atSeconds(17, 8, 10);
    const master = {
      event_id: 'evt-weekly',
      status: 'confirmed',
      summary: '授课 · 综合实训',
      recurrence: 'FREQ=WEEKLY;INTERVAL=1;COUNT=3',
      start_time: { timestamp: firstOccurrence, timezone: 'Asia/Shanghai' },
      end_time: { timestamp: atSeconds(10, 11, 50), timezone: 'Asia/Shanghai' },
    };
    mock.state.set('evt-weekly', master);
    mock.instances['evt-weekly'] = [
      timedEvent('evt-weekly_' + firstOccurrence, 10, 8, 10),
      timedEvent('evt-weekly_' + secondOccurrence, 17, 8, 10),
    ];
    // The old pull imported the master itself; that row must give way to the
    // real occurrences instead of duplicating the first one forever.
    write(homeFile, {
      personal: [...rows(), { id: 'cal:evt-weekly', text: '授课 · 综合实训', done: false, due: masterDue, createdAt: t0, updatedAt: t0 }],
    });
    write(configFile, {
      calendarId: 'cal-1',
      calendarEvents: { ...mappings(), 'cal:evt-weekly': importedMapping('evt-weekly', masterDue) },
    });
    mark = mock.calls.length;
    result = await pull();
    assert.equal(result.recurring, 1, 'one series was expanded');
    assert.equal(result.created, 2, 'each occurrence becomes its own row');
    assert.equal(result.removed, 1, 'the master row is retired');
    assert.equal(rows().some((row) => row.id === 'cal:evt-weekly'), false, 'master is never imported as a row');
    const firstRow = rows().find((row) => row.id === `cal:evt-weekly_${firstOccurrence}`);
    const secondRow = rows().find((row) => row.id === `cal:evt-weekly_${secondOccurrence}`);
    assert.ok(firstRow, 'first occurrence imported');
    assert.ok(secondRow, 'second occurrence imported');
    assert.equal(firstRow.due, beijingDate(10));
    assert.equal(secondRow.due, beijingDate(17));
    assert.equal(firstRow.at, '08:10');
    assert.equal(secondRow.at, '08:10');
    assert.equal(mappings()[`cal:evt-weekly_${firstOccurrence}`].imported, true);
    assert.equal(mappings()[`cal:evt-weekly_${firstOccurrence}`].calendarId, 'cal-1');
    const windows = callsSince(mark).filter((call) => call.href.includes('/instances?'))
      .map((call) => new URLSearchParams(call.href.split('?')[1]));
    assert.equal(windows.length, 2, 'the ±1/2-year window is read in ≤700-day segments');
    for (const window of windows) {
      const span = Number(window.get('end_time')) - Number(window.get('start_time'));
      assert.ok(span > 0 && span <= 700 * 86400, `instance range ${span}s stays under Feishu's 2-year cap`);
      const size = Number(window.get('page_size'));
      assert.ok(size >= 10 && size <= 500, 'instances page_size is inside 10…500');
    }
    assert.equal(windows[1].get('start_time'), windows[0].get('end_time'), 'segments are contiguous');
    assert.ok(Number(windows[0].get('start_time')) <= Math.floor((Date.now() - 360 * 86400000) / 1000));
    assert.ok(Number(windows[1].get('end_time')) >= Math.floor((Date.now() + 729 * 86400000) / 1000));

    // 4. A timed event keeps its clock; an all-day event has none.
    mock.state.set('evt-class', timedEvent('evt-class', 5, 8, 10));
    mock.state.set('evt-allday', allDayEvent('evt-allday', beijingDate(6), '全天日程'));
    result = await pull();
    assert.equal(result.created, 2);
    const classRow = rows().find((row) => row.id === 'cal:evt-class');
    const allDayRow = rows().find((row) => row.id === 'cal:evt-allday');
    assert.equal(classRow.at, '08:10', 'the start clock survives the import');
    assert.equal(classRow.due, beijingDate(5));
    assert.equal(allDayRow.due, beijingDate(6));
    assert.equal('at' in allDayRow, false, 'all-day events carry no clock');

    // 5. Moving 08:10 → 10:00 in Feishu reaches the local row.
    mark = mock.calls.length;
    mock.state.set('evt-class', timedEvent('evt-class', 5, 10, 0, { summary: '授课 · 综合实训' }));
    result = await pull();
    assert.equal(result.updated, 1, 'a clock-only change is a real update');
    assert.equal(result.created, 0);
    assert.equal(result.skipped, 4, 'the untouched rows stay untouched');
    const movedRow = rows().find((row) => row.id === 'cal:evt-class');
    assert.equal(movedRow.at, '10:00');
    assert.equal(movedRow.due, beijingDate(5));
    assert.equal(count(callsSince(mark), 'PATCH'), 0, 'pull never writes to Feishu');

    // 5b. The stored clock is stable: a repeat pull must change nothing, or
    //     every sync would keep reporting "更新 N" forever.
    result = await pull();
    assert.equal(result.updated, 0, 'the clock round-trips: a repeat pull is a no-op');
    assert.equal(result.created, 0);
    assert.equal(result.skipped, 5, 'every live row is unchanged');
    assert.equal(rows().find((row) => row.id === 'cal:evt-class').at, '10:00');

    // 6. The imported rows are calendar-owned: the sync push phase must leave
    //    them alone, and a pull inside sync must not rewrite them either.
    mark = mock.calls.length;
    const before = JSON.stringify(rows().filter((row) => row.id.startsWith('cal:')));
    result = await sync();
    assert.equal(count(callsSince(mark), 'POST'), 0, 'no event is created for an imported row');
    assert.equal(count(callsSince(mark), 'PATCH'), 0, 'no event is updated for an imported row');
    assert.equal(count(callsSince(mark), 'DELETE'), 0, 'no event is deleted for an imported row');
    assert.equal(result.importRemoved, 0);
    assert.equal(
      JSON.stringify(rows().filter((row) => row.id.startsWith('cal:'))),
      before,
      'imported text/due/at are untouched by the push phase',
    );

    // 7. A listing that was cut off must never be read as "everything was
    //    deleted": without a complete listing the delete pass does nothing.
    mark = mock.calls.length;
    mock.setTruncated(true);
    result = await pull();
    mock.setTruncated(false);
    assert.equal(result.incomplete, true, 'a truncated listing is reported');
    assert.equal(result.removed, 0, 'no row is deleted on an unverified listing');
    assert.ok(rows().some((row) => row.id === 'cal:evt-a'), 'imported rows survive an incomplete pull');
    assert.equal(count(callsSince(mark), 'GET', '/calendars/cal-1/events?'), 1);
  });
}

await runPullTest();
passed += 1;
console.log(`ok ${passed} - route: pull retires deleted events, expands series, keeps the clock, leaves imported rows alone`);

async function runPullLocalEditTest() {
  await withTempHome('fairy-calendar-edit-', async (tempHome) => {
    const dir = path.join(tempHome, 'storages', 'fairy-skin');
    mkdirSync(dir, { recursive: true });
    const homeFile = path.join(dir, 'home.json');
    const configFile = path.join(dir, 'feishu.json');
    const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
    const t0 = Date.now() - 120_000;
    const tEdit = Date.now() - 30_000;
    const due = beijingDate(5);
    const base = calendarFingerprint({ id: 'todo-local', text: '旧标题', due }, '个人');
    write(homeFile, {
      personal: [{ id: 'todo-local', text: '本地新标题', done: false, due, createdAt: t0, updatedAt: tEdit }],
    });
    write(configFile, {
      calendarId: 'cal-1',
      calendarEvents: {
        'todo-local': { eventId: 'evt-local', fingerprint: base, due, pushedAt: t0, generation: 0 },
      },
    });
    const mock = feishuMock([allDayEvent('evt-local', due, '旧标题')], {}, []);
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
          scope: 'calendar:calendar:read task:task:read',
        }),
      },
    });
    installFeishuCalendar(ctx, (current, route) => routes.push(route));
    const pullRoute = routes.find((entry) => entry.path === '/fairy-skin/feishu-calendar/pull');
    const syncRoute = routes.find((entry) => entry.path === '/fairy-skin/feishu-calendar');
    const pull = async () => JSON.parse((await callRoute(pullRoute, { method: 'POST' })).payload);
    const sync = async () => JSON.parse((await callRoute(syncRoute, { method: 'POST' })).payload);

    let result = await pull();
    assert.equal(result.ok, true);
    assert.equal(result.updated, 0, 'pull must not overwrite an unpushed local edit');
    let row = read(homeFile).personal.find((entry) => entry.id === 'todo-local');
    assert.equal(row.text, '本地新标题');
    assert.equal(row.updatedAt, tEdit);
    let mapping = read(configFile).calendarEvents['todo-local'];
    assert.equal(mapping.fingerprint, base, 'the unpushed edit keeps the old baseline');
    assert.equal(mapping.pushedAt, t0, 'pull must not advance the baseline past the edit');

    result = await sync();
    assert.equal(result.ok, true);
    assert.equal(result.updated, 1, 'the next sync pushes the preserved edit');
    assert.equal(mock.state.get('evt-local').summary, '本地新标题');
    row = read(homeFile).personal.find((entry) => entry.id === 'todo-local');
    assert.equal(row.text, '本地新标题');
    mapping = read(configFile).calendarEvents['todo-local'];
    assert.equal(mapping.fingerprint, calendarFingerprint({ id: 'todo-local', text: '本地新标题', due }, '个人'));
  });
}
await runPullLocalEditTest();
passed += 1;
console.log(`ok ${passed} - route: pull keeps an unpushed local edit and the next sync pushes it`);

async function runSyncLocalEditRaceTest() {
  await withTempHome('fairy-calendar-race-', async (tempHome) => {
    const dir = path.join(tempHome, 'storages', 'fairy-skin');
    mkdirSync(dir, { recursive: true });
    const homeFile = path.join(dir, 'home.json');
    const configFile = path.join(dir, 'feishu.json');
    const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
    const t0 = Date.now() - 120_000;
    const t1 = t0 + 1000;
    const due = beijingDate(2);
    const base = calendarFingerprint({ id: 'todo-race', text: 'A', due }, '个人');
    write(homeFile, {
      personal: [{ id: 'todo-race', text: 'A', done: false, due, createdAt: t0, updatedAt: t1 }],
    });
    write(configFile, {
      calendarId: 'cal-1',
      calendarEvents: {
        'todo-race': { eventId: 'evt-race', fingerprint: base, due, pushedAt: t1, generation: 0 },
      },
    });
    const mock = feishuMock([allDayEvent('evt-race', due, 'A')], {}, []);
    let edited = false;
    mock.setHook((method, href) => {
      if (edited || method !== 'GET' || !href.includes('/events/evt-race')) return;
      edited = true;
      updateHomeStore((current) => {
        const row = (current.personal || []).find((entry) => entry.id === 'todo-race');
        if (!row) return false;
        row.text = 'B';
        row.updatedAt = Date.now();
        return true;
      });
    });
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
          scope: 'calendar:calendar:read task:task:read',
        }),
      },
    });
    installFeishuCalendar(ctx, (current, route) => routes.push(route));
    const syncRoute = routes.find((entry) => entry.path === '/fairy-skin/feishu-calendar');
    const sync = async () => JSON.parse((await callRoute(syncRoute, { method: 'POST' })).payload);

    let result = await sync();
    assert.equal(edited, true, 'the owner edit landed during the sync');
    assert.equal(result.ok, true);
    assert.equal(result.updated, 0, 'the old push snapshot did not overwrite the edit');
    let row = read(homeFile).personal.find((entry) => entry.id === 'todo-race');
    assert.equal(row.text, 'B', 'the concurrent owner edit survives the pull phase');
    assert.equal(mock.state.get('evt-race').summary, 'A');

    result = await sync();
    assert.equal(result.ok, true);
    assert.equal(result.updated, 1, 'the next sync pushes the edit');
    assert.equal(mock.state.get('evt-race').summary, 'B');
    row = read(homeFile).personal.find((entry) => entry.id === 'todo-race');
    assert.equal(row.text, 'B');
  });
}
await runSyncLocalEditRaceTest();
passed += 1;
console.log(`ok ${passed} - route: a local edit made during a sync survives and is pushed next`);

async function runTaskTest() {
  await withTempHome('fairy-task-', async (tempHome) => {
    const dir = path.join(tempHome, 'storages', 'fairy-skin');
    mkdirSync(dir, { recursive: true });
    const homeFile = path.join(dir, 'home.json');
    const configFile = path.join(dir, 'feishu.json');
    const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
    const t0 = Date.now() - 120_000;
    write(homeFile, {
      personal: [
        { id: 'task:g-old', text: '飞书里已完成的任务', done: false, due: beijingDate(1), kind: 'task', imported: true, createdAt: t0, updatedAt: t0 },
        { id: 'todo-keep', text: 'Fairy 自己的待办', done: false, due: beijingDate(2), createdAt: t0, updatedAt: t0 },
      ],
    });
    write(configFile, { calendarId: 'cal-1' });
    const due = atSeconds(1, 9, 30) + '000';
    const mock = feishuMock([], {}, [
      { guid: 'g-1', summary: '交周报', due: { timestamp: due, is_all_day: false }, completed_at: '0', status: 'todo' },
      { guid: 'g-2', summary: '报销', completed_at: '0', status: 'todo' },
    ]);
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
          scope: 'calendar:calendar:read task:task:read task:task:write',
        }),
      },
    });
    installFeishuCalendar(ctx, (current, route) => routes.push(route));
    const pullRoute = routes.find((entry) => entry.path === '/fairy-skin/feishu-calendar/pull');
    const pull = async () => JSON.parse((await callRoute(pullRoute, { method: 'POST' })).payload);
    const rows = () => read(homeFile).personal;

    // 1. Incomplete tasks are imported (dated and undated), a task finished in
    //    Feishu leaves, and a Fairy todo is never touched by the task pass.
    let result = await pull();
    assert.equal(result.ok, true);
    assert.equal(result.tasks.ok !== false, true);
    assert.equal(result.tasks.created, 2);
    assert.equal(result.tasks.removed, 1);
    const first = rows().find((row) => row.id === 'task:g-1');
    assert.equal(first.kind, 'task');
    assert.equal(first.imported, true);
    assert.equal(first.due, beijingDate(1));
    assert.equal(first.at, '09:30');
    assert.ok(rows().some((row) => row.id === 'task:g-2' && row.due === ''), 'undated tasks still sync');
    assert.equal(rows().some((row) => row.id === 'task:g-old'), false, 'a task completed in Feishu leaves');
    assert.ok(rows().some((row) => row.id === 'todo-keep'), 'Fairy todos are untouched');

    // 2. The mapping is stable: a second pull changes nothing.
    result = await pull();
    assert.equal(result.tasks.created, 0);
    assert.equal(result.tasks.updated, 0);
    assert.equal(result.tasks.removed, 0);

    // 3. Completion is written back; reopen uses the documented "0".
    const mark = mock.calls.length;
    await completeFeishuTask(ctx, 'task:g-1', true);
    let patches = mock.calls.slice(mark).filter((call) => call.method === 'PATCH');
    assert.equal(patches.length, 1);
    assert.match(patches[0].body.task.completed_at, /^\d+$/);
    assert.deepEqual(patches[0].body.update_fields, ['completed_at']);
    await completeFeishuTask(ctx, 'task:g-1', false);
    patches = mock.calls.slice(mark).filter((call) => call.method === 'PATCH');
    assert.equal(patches[1].body.task.completed_at, '0');
  });
}
await runTaskTest();
passed += 1;
console.log(`ok ${passed} - route: Feishu tasks import, retire and write back completion`);

async function runTaskNoWriteScopeTest() {
  await withTempHome('fairy-task-ro-', async (tempHome) => {
    const dir = path.join(tempHome, 'storages', 'fairy-skin');
    mkdirSync(dir, { recursive: true });
    const homeFile = path.join(dir, 'home.json');
    const configFile = path.join(dir, 'feishu.json');
    const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
    const t0 = Date.now() - 120_000;
    const due = atSeconds(1, 9, 30);
    write(homeFile, {
      personal: [{
        id: 'task:g-keep', text: '保持本地勾选', done: true, due: beijingDate(1), at: '09:30',
        kind: 'task', imported: true, createdAt: t0, updatedAt: t0,
      }],
    });
    write(configFile, { calendarId: 'cal-1' });
    const mock = feishuMock([], {}, [{
      guid: 'g-keep', summary: '保持本地勾选',
      due: { timestamp: due + '000', is_all_day: false }, completed_at: '0', status: 'todo',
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
          scope: 'calendar:calendar:read task:task:read',
        }),
      },
    });
    installFeishuCalendar(ctx, (current, route) => routes.push(route));
    const pullRoute = routes.find((entry) => entry.path === '/fairy-skin/feishu-calendar/pull');
    const result = JSON.parse((await callRoute(pullRoute, { method: 'POST' })).payload);
    assert.equal(result.ok, true);
    assert.equal(result.tasks.ok !== false, true);
    const row = read(homeFile).personal.find((entry) => entry.id === 'task:g-keep');
    assert.equal(row.done, true, 'a local tick survives a pull when task:task:write is absent');
    assert.equal(result.tasks.updated, 0, 'the unchanged task row is skipped');
    assert.equal(mock.calls.filter((call) => call.method === 'PATCH').length, 0, 'no write is attempted without the scope');
  });
}
await runTaskNoWriteScopeTest();
passed += 1;
console.log(`ok ${passed} - route: missing task write scope preserves a local tick`);

async function runExpiredRefreshTest() {
  await withTempHome('fairy-calendar-expired-', async (tempHome) => {
    const dir = path.join(tempHome, 'storages', 'fairy-skin');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'feishu.json'), JSON.stringify({ calendarId: 'cal-1' }));
    const mock = feishuMock([], {}, []);
    const routes = [];
    const ctx = createHostCtx({
      services: {
        credentials: credentials({
          appId: 'cli-test',
          domain: 'feishu',
          accessToken: 'expired-access',
          refreshToken: 'expired-refresh',
          expiresAt: Date.now() - 60_000,
          refreshExpiresAt: Date.now() - 60_000,
          scope: 'calendar:calendar:read task:task:read',
        }),
      },
    });
    installFeishuCalendar(ctx, (current, route) => routes.push(route));
    const syncRoute = routes.find((entry) => entry.path === '/fairy-skin/feishu-calendar');
    const result = JSON.parse((await callRoute(syncRoute, { method: 'POST' })).payload);
    assert.equal(result.ok, false);
    assert.equal(result.reauthRequired, true);
    assert.match(result.error, /重新授权/);
    assert.equal(mock.calls.filter((call) => call.href.includes('/oauth/v3/token')).length, 0, 'no doomed refresh request');
  });
}
await runExpiredRefreshTest();
passed += 1;
console.log(`ok ${passed} - route: an expired refresh token asks for re-auth without a token call`);

async function runForcedRefreshTest() {
  await withTempHome('fairy-calendar-refresh-', async (tempHome) => {
    const dir = path.join(tempHome, 'storages', 'fairy-skin');
    mkdirSync(dir, { recursive: true });
    const configFile = path.join(dir, 'feishu.json');
    writeFileSync(configFile, JSON.stringify({ calendarId: 'cal-1' }));
    mkdirSync(path.join(tempHome, 'integrations', 'dsh-feishu'), { recursive: true });
    writeFileSync(path.join(tempHome, 'integrations', 'dsh-feishu', 'config.json'), JSON.stringify({
      bots: [{ activated: true, appId: 'cli-test', secretRef: 'REF', domain: 'feishu' }],
    }));
    const mock = feishuMock([], {}, []);
    let failed = false;
    mock.setResponder(({ method, href }) => {
      if (!failed && method === 'GET' && href.includes('/calendar/v4/calendars?') && !href.includes('/events')) {
        failed = true;
        return { code: 99991663, msg: 'Invalid access token for authorization.' };
      }
      return null;
    });
    const creds = credentials({
      appId: 'cli-test',
      domain: 'feishu',
      accessToken: 'stale-access-token',
      refreshToken: 'refresh-token',
      expiresAt: Date.now() + 3600_000,
      refreshExpiresAt: Date.now() + 86400_000,
      scope: 'calendar:calendar:read task:task:read',
    });
    const routes = [];
    const ctx = createHostCtx({ services: { credentials: creds } });
    installFeishuCalendar(ctx, (current, route) => routes.push(route));
    const pullRoute = routes.find((entry) => entry.path === '/fairy-skin/feishu-calendar/pull');
    const result = JSON.parse((await callRoute(pullRoute, { method: 'POST' })).payload);
    assert.equal(result.ok, true);
    const tokenCalls = mock.calls.filter((call) => call.href.includes('/oauth/v3/token'));
    assert.equal(tokenCalls.length, 1, 'one forced refresh after the auth error');
    assert.equal(tokenCalls[0].body.grant_type, 'refresh_token');
    const calendarCalls = mock.calls.filter((call) => call.href.includes('/calendar/v4/calendars?'));
    assert.equal(calendarCalls.length, 2, 'the failed request is replayed once');
    assert.equal(calendarCalls[1].authorization, 'Bearer token', 'the replay uses the refreshed token');
    const grant = creds.current().payload;
    assert.equal(grant.accessToken, 'token');
    assert.equal(grant.refreshToken, 'refresh');
  });
}
await runForcedRefreshTest();
passed += 1;
console.log(`ok ${passed} - route: an auth error forces one refresh and replays the request`);

console.log(`\n${passed} checks passed`);
