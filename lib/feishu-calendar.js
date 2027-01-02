/**
 * Feishu user-calendar bridge.
 *
 * The IM plugin already owns the app identity. Fairy asks the user to grant
 * only the calendar scopes it needs, keeps the resulting grant in DSH's
 * credential store, and mirrors open dated todos into the user's primary
 * calendar as private all-day events.
 *
 * No access token, refresh token or app secret is sent to the browser.
 */
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { feishuConfigFile, readJson, updateFeishuConfig } from './feishu.js';
import { dshHome } from './shared/dsh-home.js';
import { service } from './shared/ctx.js';
import { readHomeStore, setTaskToggleWriter, updateHomeStore } from './home.js';

const OAUTH_SCOPES = [
  'calendar:calendar.event:create',
  'calendar:calendar.event:update',
  'calendar:calendar.event:delete',
  'calendar:calendar:read',
  // Feishu Tasks are the real todo system; the calendar grant carries both so
  // one authorization covers schedule and task sync.
  'task:task:read',
  'task:task:write',
  'offline_access',
].join(' ');
const STATE_TTL_MS = 10 * 60 * 1000;
/** Two clocks are "the same edit" when they differ by less than this. */
export const CALENDAR_SKEW_MS = 3000;
const CREDENTIAL_KEY = 'fairy-skin/feishu-calendar';
const pendingStates = new Map();
let refreshInflight = null;
let calendarSyncInflight = null;
let pullInflight = null;
/** Sync and pull both rewrite home.json + feishu.json; never interleave them. */
let calendarQueue = Promise.resolve();
const MISSING_EVENT_CODES = new Set([193001, 193003, 195000, 404]);
const REQUEST_TIMEOUT_MS = 15_000;
/** Feishu codes that mean the bearer token is missing/invalid/expired. */
const AUTH_ERROR_CODES = new Set([99991661, 99991663, 99991668, 99991671, 99991677]);

function brandBase(domain) {
  return domain === 'lark'
    ? { api: 'https://open.larksuite.com/open-apis', accounts: 'https://accounts.larksuite.com' }
    : { api: 'https://open.feishu.cn/open-apis', accounts: 'https://accounts.feishu.cn' };
}

async function appIdentity(ctx) {
  const config = readJson(join(dshHome(), 'integrations', 'dsh-feishu', 'config.json'), null);
  const bot = config && Array.isArray(config.bots) ? config.bots.find((item) => item && item.activated) : null;
  if (!bot || !bot.appId || !bot.secretRef) throw new Error('IM 里还没有可用的飞书机器人');
  const credentials = service(ctx, 'credentials');
  if (!credentials || typeof credentials.resolve !== 'function') throw new Error('宿主凭证服务不可用');
  const hit = await credentials.resolve(bot.secretRef);
  const secret = hit && typeof hit.value === 'string' ? hit.value : '';
  if (!secret) throw new Error('飞书应用密钥未配置');
  return { appId: bot.appId, secret, name: bot.botName || '', domain: bot.domain === 'lark' ? 'lark' : 'feishu' };
}

async function readGrant(ctx) {
  const credentials = service(ctx, 'credentials');
  if (!credentials || typeof credentials.readRecord !== 'function') return null;
  const record = await credentials.readRecord(CREDENTIAL_KEY);
  return record && record.kind === 'grant' && record.payload && typeof record.payload === 'object' ? record.payload : null;
}

async function writeGrant(ctx, payload) {
  const credentials = service(ctx, 'credentials');
  if (!credentials || typeof credentials.modifyRecord !== 'function') throw new Error('宿主凭证服务不可用');
  await credentials.modifyRecord(CREDENTIAL_KEY, () => ({ kind: 'grant', payload }));
}

async function tokenRequest(identity, payload) {
  const base = brandBase(identity.domain);
  const response = await fetch(`${base.accounts}/oauth/v3/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ client_id: identity.appId, client_secret: identity.secret, ...payload }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = await response.json().catch(() => ({}));
  if (json.code !== 0 || !json.access_token) {
    const error = new Error(`飞书授权失败：${json.code || response.status} ${json.error_description || json.message || json.msg || json.error || ''}`);
    error.code = json.code;
    throw error;
  }
  return json;
}

function grantFromToken(identity, json, previous = {}) {
  const now = Date.now();
  return {
    appId: identity.appId,
    domain: identity.domain,
    accessToken: json.access_token,
    refreshToken: json.refresh_token || previous.refreshToken || '',
    expiresAt: now + Math.max(60, Number(json.expires_in) || 7200) * 1000,
    refreshExpiresAt: now + Math.max(60, Number(json.refresh_token_expires_in) || 604800) * 1000,
    scope: json.scope || previous.scope || OAUTH_SCOPES,
    authorizedAt: previous.authorizedAt || now,
  };
}

async function userToken(ctx, { force = false } = {}) {
  const grant = await readGrant(ctx);
  if (!grant) return null;
  if (!force && grant.accessToken && Number(grant.expiresAt) > Date.now() + 60_000) return grant.accessToken;
  if (!grant.refreshToken) throw new Error('飞书授权已过期，请重新授权');
  // Checking the refresh window first avoids a doomed token request after the
  // refresh token has expired (the status route already reports re-auth).
  const refreshUntil = Number(grant.refreshExpiresAt) || 0;
  if (refreshUntil && refreshUntil <= Date.now() + 60_000) throw new Error('飞书授权已过期，请重新授权');
  if (refreshInflight) return refreshInflight;
  refreshInflight = (async () => {
    const identity = await appIdentity(ctx);
    const json = await tokenRequest(identity, { grant_type: 'refresh_token', refresh_token: grant.refreshToken });
    const next = grantFromToken(identity, json, grant);
    const credentials = service(ctx, 'credentials');
    await credentials.modifyRecord(CREDENTIAL_KEY, (current) => {
      const payload = current && current.kind === 'grant' ? current.payload : null;
      // Another request may already have rotated this one-time refresh token.
      if (!payload || payload.refreshToken !== grant.refreshToken) return current;
      return { kind: 'grant', payload: next };
    });
    return next.accessToken;
  })().finally(() => { refreshInflight = null; });
  return refreshInflight;
}

class FeishuError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

async function calendarCall(ctx, token, method, path, body) {
  const grant = await readGrant(ctx);
  const base = brandBase(grant && grant.domain === 'lark' ? 'lark' : 'feishu');
  const request = (bearer) => fetch(`${base.api}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${bearer}`,
      'content-type': 'application/json; charset=utf-8',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  let response = await request(token);
  let json = await response.json().catch(() => ({}));
  if (json.code !== 0 && AUTH_ERROR_CODES.has(Number(json.code))) {
    // The local expiry estimate can lag a revoked or early-expired token:
    // refresh once and replay the request instead of failing the whole sync.
    let fresh = null;
    let refreshError = null;
    try {
      fresh = await userToken(ctx, { force: true });
    } catch (error) {
      refreshError = error;
    }
    if (fresh && fresh !== token) {
      response = await request(fresh);
      json = await response.json().catch(() => ({}));
    } else if (refreshError) {
      throw refreshError;
    }
  }
  if (json.code !== 0) throw new FeishuError(`${path} failed: ${json.code} ${json.msg || ''}`, json.code);
  return json.data || {};
}

function eventBody(item, scope) {
  return {
    summary: scope === '个人' ? item.text : `[${scope}] ${item.text}`,
    description: `来源：Fairy 待办\n节点ID：${item.id}\n项目：${scope}\n截止：${item.due}`,
    start_time: { date: item.due },
    end_time: { date: item.due },
    vchat: { vc_type: 'no_meeting' },
    visibility: 'private',
    // A due date is a deadline marker, not an all-day busy appointment.
    free_busy_status: 'free',
  };
}

function fingerprint(item, scope) {
  return createHash('sha256').update(JSON.stringify(eventBody(item, scope))).digest('hex');
}

/** The clock of the local content a mapping was last written from. */
function contentClock(item) {
  return Number(item && item.updatedAt) || Number(item && item.createdAt) || Date.now();
}

/** Content hash of the fields Fairy owns; exported for the reconciliation tests. */
export const calendarFingerprint = fingerprint;

function idempotencyKey(grant, calendarId, item, scope, generation = 0) {
  return createHash('sha256')
    .update(`fairy:${grant.appId}:${calendarId}:${item.id}:${fingerprint(item, scope)}:${generation}`)
    .digest('hex');
}

/** Pull only fields Fairy owns; unrelated calendar edits remain untouched. */
export function calendarRemoteFields(event, scope) {
  const summary = typeof event?.summary === 'string' ? event.summary : '';
  const prefix = scope === '个人' ? '' : `[${scope}] `;
  const text = summary.startsWith(prefix) ? summary.slice(prefix.length) : summary;
  const due = typeof event?.start_time?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(event.start_time.date)
    ? event.start_time.date : '';
  return { text: text.slice(0, 200), due };
}

/** A deleted/cancelled event is a normal reconciliation input, not a sync failure. */
export function isMissingEventError(error) {
  return Boolean(error) && MISSING_EVENT_CODES.has(Number(error.code));
}

/**
 * Older pull runs stamped `imported` onto every pulled row, including events
 * Fairy itself created. Those rows were frozen: local edits never synced and a
 * deleted event never came back. Repair once: pull mints `cal:<eventId>` ids
 * for calendar-owned rows, so a non-`cal:` id with the stale flag is a
 * Fairy-owned mapping and regains mirror ownership.
 */
export function repairImportedFlags(events) {
  let repaired = 0;
  for (const [id, mapping] of Object.entries(events || {})) {
    if (!mapping || typeof mapping !== 'object' || mapping.imported !== true) continue;
    if (id.startsWith('cal:')) continue;
    delete mapping.imported;
    repaired += 1;
  }
  return repaired;
}

/** Feishu timestamps are strings; accept seconds and milliseconds. */
function timeToMillis(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0;
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return timeToMillis(Number(value.trim()));
  return 0;
}

/**
 * Explicit "last modified" of a calendar event.
 *
 * Field-name check (2026-12-01), not memory:
 * - 飞书「获取日程」响应体只列出 `create_time`（秒级时间戳），没有
 *   `update_time` / `updated_time`。
 *   https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event/get
 * - 官方 Go SDK `calendar/v4` 的 `CalendarEvent` 结构同样只有
 *   `CreateTime *string \`json:"create_time,omitempty"\``，无 UpdateTime。
 *   https://github.com/larksuite/oapi-sdk-go/blob/v3_main/service/calendar/v4/model.go
 * - 「获取日程列表」「更新日程」「创建日程」三个接口的响应字段也一致。
 *
 * Creation time cannot order later edits, so this returns 0 for real Feishu
 * events and callers fall back to the mapping baseline (`pushedAt` + content
 * hash). The helper still understands an explicit `update_time`/`updated_time`
 * in seconds or milliseconds, so the rule works unchanged if Feishu starts
 * returning one.
 *
 * Limitation to state plainly: without a remote edit timestamp, "newest wins"
 * is only decidable when one side has been untouched since Fairy's last push.
 * When both sides changed after that baseline, Fairy keeps the local edit and
 * pushes it (see `resolveCalendarConflict`); it never silently drops it.
 */
export function eventUpdatedAt(event) {
  if (!event || typeof event !== 'object') return 0;
  return timeToMillis(event.update_time ?? event.updated_time ?? 0);
}

/** The user's timezone is Asia/Shanghai; Feishu returns UTC epoch seconds. */
export const BEIJING_OFFSET_MS = 8 * 3600 * 1000;

/**
 * Wall clock of an event's start. `at` is the "HH:mm" a timed event starts at,
 * empty for all-day events — the pull used to keep the date and drop the time,
 * so moving 08:10 → 10:00 in Feishu never reached the local todo.
 */
export function calendarEventClock(start) {
  const source = start && typeof start === 'object' ? start : {};
  if (typeof source.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(source.date)) return { due: source.date, at: '' };
  const ms = timeToMillis(source.timestamp);
  if (!ms) return { due: '', at: '' };
  const iso = new Date(ms + BEIJING_OFFSET_MS).toISOString();
  return { due: iso.slice(0, 10), at: iso.slice(11, 16) };
}

/**
 * A recurring event is listed once, as its series master; the occurrences only
 * come from the instances endpoint. Exceptions (single edited occurrences) are
 * concrete events and stay importable as they are.
 */
export function isRecurringEvent(event) {
  if (!event || typeof event !== 'object' || event.is_exception === true) return false;
  const rule = event.recurrence;
  if (typeof rule === 'string') return rule.trim().length > 0;
  return Array.isArray(rule) && rule.some((entry) => typeof entry === 'string' && entry.trim());
}

/**
 * Decide what one local todo + its mapping + the current remote event means.
 * Pure: no I/O, no clock reads, so it is exercised directly by the tests.
 *
 * Returns `action`:
 * - `create`        no usable mapping → create exactly one event
 * - `push`          local edit is newer → PATCH (or recreate after a 193001)
 * - `pull`          calendar edit is newer → adopt text/due from `remote`
 * - `noop`          nothing to do (same content, within skew, unsafe format…)
 * - `delete-local`  event is gone/cancelled and local did not change since push
 * - `rebuild`       event is gone but the local edit is newer → recreate once
 * - `delete-event`  local todo is gone → remove the mirrored event
 * - `skip-imported` calendar-owned mirror row → never write back
 */
export function resolveCalendarConflict({ local = null, mapping = null, remote = null, scope = '个人', skewMs = CALENDAR_SKEW_MS } = {}) {
  const localAt = Number(local && local.updatedAt) || 0;
  const baselineAt = Number(mapping && mapping.pushedAt) || 0;
  const remoteAt = eventUpdatedAt(remote);
  const generation = Number(mapping && mapping.generation) || 0;
  const base = { localAt, baselineAt, remoteAt, generation };

  // Imported rows are an explicit one-way copy; Fairy never rewrites them.
  if (local && mapping && mapping.imported) return { action: 'skip-imported', reason: 'imported-event', ...base };

  if (!local) {
    if (mapping && mapping.eventId) return { action: 'delete-event', reason: 'local-removed', ...base };
    return { action: 'noop', reason: 'nothing-to-do', ...base };
  }

  const gone = !remote || remote.status === 'cancelled';
  if (gone) {
    // No event to compare against: a mapping without an event id is still the
    // "create" path (a previous attempt failed before Feishu returned an id).
    if (!mapping || !mapping.eventId) {
      return { action: 'create', reason: mapping ? 'pending-create' : 'unmapped', ...base };
    }
    // Deletion time is not exposed by Feishu either. The event existed at
    // `pushedAt`, so the deletion is newer than that baseline. If the local
    // todo was edited later, its owner changed their mind: rebuild exactly
    // once. The rebuilt mapping gets a fresh `pushedAt`, so a second deletion
    // (with no newer local edit) falls into `delete-local` instead of looping.
    if (localAt > baselineAt + skewMs) {
      return { action: 'rebuild', reason: 'local-newer-than-deletion', ...base, generation: generation + 1 };
    }
    return { action: 'delete-local', reason: 'event-removed', ...base };
  }

  if (!mapping || !mapping.eventId) {
    return { action: 'create', reason: mapping ? 'pending-create' : 'unmapped', ...base };
  }

  const fields = calendarRemoteFields(remote, scope);
  // Timed events (classes, meetings) must keep their own shape. Fairy only
  // owns all-day rows, so never PATCH a timed event into an all-day one.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.due)) {
    return { action: 'noop', reason: 'remote-not-allday', ...base };
  }
  if (!fields.text) return { action: 'noop', reason: 'remote-empty-title', ...base };

  const same = fields.text === local.text && fields.due === local.due;
  if (same) return { action: 'noop', reason: 'same-content', remoteChanged: false, ...base };

  const known = typeof mapping.fingerprint === 'string' && mapping.fingerprint ? mapping.fingerprint : '';
  const remoteHash = fingerprint({ id: local.id, text: fields.text, due: fields.due }, scope);
  const remoteChanged = known ? remoteHash !== known : true;
  const localChanged = localAt > baselineAt + skewMs;

  // An explicit remote timestamp, when available, is authoritative.
  if (remoteAt > 0) {
    if (localAt > remoteAt + skewMs) return { action: 'push', reason: 'local-timestamp-newer', ...base, remoteChanged };
    if (remoteAt > localAt + skewMs) {
      return { action: 'pull', reason: 'event-timestamp-newer', text: fields.text, due: fields.due, ...base, remoteChanged };
    }
    return { action: 'noop', reason: 'timestamps-within-skew', ...base, remoteChanged };
  }

  // Real Feishu path: no event update timestamp. `pushedAt` is the logical
  // clock of the last known-identical state.
  if (!remoteChanged) {
    return localChanged
      ? { action: 'push', reason: 'local-changed-since-push', ...base, remoteChanged }
      : { action: 'noop', reason: 'remote-matches-base', ...base, remoteChanged };
  }
  if (!localChanged) {
    return { action: 'pull', reason: 'event-changed-since-push', text: fields.text, due: fields.due, ...base, remoteChanged };
  }
  // Both sides changed after the last push and the calendar exposes no
  // ordering. Keep the local edit (the user sees their Feishu edit before the
  // next push) rather than silently discarding it.
  return { action: 'push', reason: 'both-changed-local-wins', ...base, remoteChanged };
}

async function primaryCalendar(ctx, token, config) {
  if (typeof config.calendarId === 'string' && config.calendarId) return config.calendarId;
  const data = await calendarCall(ctx, token, 'POST', '/calendar/v4/calendars/primary');
  const calendars = Array.isArray(data.calendars) ? data.calendars : [];
  const id = calendars[0] && calendars[0].calendar && calendars[0].calendar.calendar_id;
  if (!id) throw new Error('飞书没有返回主日历');
  return id;
}

const calendarIdOf = (entry) => {
  const value = entry && (entry.calendar || entry);
  return value && typeof value.calendar_id === 'string' ? value.calendar_id : '';
};

/** Feishu rejects an instances range wider than 2 years (400 / 190014). */
const INSTANCE_WINDOW_SECONDS = 700 * 86400;
/** Hard ceiling so one runaway series cannot flood the board. */
const MAX_REMOTE_EVENTS = 2000;

/**
 * Expand one recurring series into its occurrences.
 * https://open.feishu.cn/document/calendar-v4/calendar-event/instances
 * start_time/end_time are required and must stay under 2 years, so the pull
 * window is read in segments. Each occurrence carries its own event_id
 * (`{uuid}_{original time}`), which is what makes one todo per occurrence
 * possible.
 */
async function expandRecurringEvent(ctx, token, calendarId, event, from, to) {
  const items = [];
  for (let start = from; start < to; start += INSTANCE_WINDOW_SECONDS) {
    const end = Math.min(to, start + INSTANCE_WINDOW_SECONDS);
    let pageToken = '';
    do {
      const params = new URLSearchParams({
        start_time: String(start),
        end_time: String(end),
        page_size: '100',
      });
      if (pageToken) params.set('page_token', pageToken);
      const data = await calendarCall(ctx, token, 'GET',
        `/calendar/v4/calendars/${calendarId}/events/${event.event_id}/instances?${params}`);
      for (const instance of (Array.isArray(data.items) ? data.items : [])) {
        if (!instance || !instance.event_id) continue;
        // An edited occurrence is already listed as its own event; importing it
        // twice would create a duplicate row for the same date.
        if (instance.is_exception === true) continue;
        items.push(instance);
      }
      pageToken = data.has_more ? String(data.page_token || '') : '';
    } while (pageToken && items.length < MAX_REMOTE_EVENTS);
    if (items.length >= MAX_REMOTE_EVENTS) break;
  }
  return items;
}

/**
 * Calendars worth importing. The primary alone missed events the user keeps in
 * a course or shared calendar, so the list endpoint is consulted when the app
 * scope allows it; any failure simply falls back to the primary calendar.
 */
async function readableCalendars(ctx, token, primary) {
  const ids = [];
  const add = (id) => { if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id); };
  add(primary);
  let pageToken = '';
  try {
    do {
      const query = new URLSearchParams({ page_size: '100' });
      if (pageToken) query.set('page_token', pageToken);
      const data = await calendarCall(ctx, token, 'GET', `/calendar/v4/calendars?${query}`);
      const list = Array.isArray(data.calendar_list) ? data.calendar_list
        : Array.isArray(data.calendars) ? data.calendars : [];
      for (const entry of list) add(calendarIdOf(entry));
      pageToken = data.has_more ? String(data.page_token || '') : '';
    } while (pageToken && ids.length < 100);
  } catch (error) { /* optional: needs calendar:calendar:read */ }
  return ids;
}

/** Mirror open dated todos; update changed events and remove retired ones. */
async function syncCalendarNow(ctx) {
  const grant = await readGrant(ctx);
  if (!grant) return { ok: false, authorized: false, reauthRequired: true, error: '尚未授权飞书日历' };
  const config = readJson(feishuConfigFile(), {});
  const token = await userToken(ctx);
  const calendarId = await primaryCalendar(ctx, token, config);
  const store = readHomeStore();
  // Personal calendar only. Project nodes belong to the Bitable project
  // mirror and must not leak into the user's personal calendar.
  const wanted = (store.personal || [])
    // Schedule and task rows are owned by Feishu, never pushed back as events.
    .filter((item) => item.kind !== 'schedule' && item.kind !== 'task')
    .filter((item) => !item.done && /^\d{4}-\d{2}-\d{2}$/.test(item.due || ''))
    .map((item) => ({ item, scope: '个人' }));
  const wantedIds = new Set(wanted.map(({ item }) => item.id));
  const events = config.calendarEvents && typeof config.calendarEvents === 'object' ? config.calendarEvents : {};
  // One-time data repair for mappings frozen by the old pull (see the helper).
  repairImportedFlags(events);
  let created = 0;
  let updated = 0;
  let removed = 0;
  let skipped = 0;
  let pulled = 0;
  let recreated = 0;
  // Mappings this pass actually wrote (`null` = removed). The import below
  // rewrites calendarEvents after this loop snapshotted `events`, so the final
  // merge must replay these writes instead of overwriting the whole object —
  // otherwise a row the import just deleted comes straight back.
  const touched = new Map();
  const setMapping = (id, value) => { events[id] = value; touched.set(id, value); };
  const persist = () => updateFeishuConfig((current) => ({
    ...current, calendarId, calendarEvents: events,
    lastCalendarSyncAt: Date.now(),
    lastCalendarResult: { created, updated, removed, skipped, pulled, total: wanted.length, recreated },
  }));
  const fail = (error) => {
    error.partial = { created, updated, removed, skipped, pulled, total: wanted.length, recreated };
    throw error;
  };

  // One local todo per iteration; every branch below is an action returned by
  // the pure `resolveCalendarConflict` predicate. Create stays here because it
  // needs the idempotency key and the Feishu POST.
  const createEvent = async (item, scope, generation, pendingKey) => {
    const key = pendingKey || idempotencyKey(grant, calendarId, item, scope, generation);
    setMapping(item.id, { ...(events[item.id] || {}), pendingKey: key, generation, eventId: '' });
    await persist();
    let data;
    try {
      data = await calendarCall(ctx, token, 'POST',
        `/calendar/v4/calendars/${calendarId}/events?idempotency_key=${encodeURIComponent(key)}`,
        eventBody(item, scope));
    } catch (error) { fail(error); }
    const eventId = data && data.event && data.event.event_id;
    if (!eventId) fail(new Error('飞书没有返回日程 ID'));
    setMapping(item.id, {
      eventId, fingerprint: fingerprint(item, scope), due: item.due, generation, pushedAt: contentClock(item),
    });
    created += 1;
    await persist();
    return eventId;
  };

  for (const { item, scope } of wanted) {
    const existing = events[item.id];
    const nextHash = fingerprint(item, scope);

    // Imported events are owned by the calendar; never rewrite their time,
    // visibility or description back into Fairy's all-day format. Skip before
    // the GET so 20 imported course rows do not cost 20 requests per sync.
    if (existing && existing.imported) {
      skipped += 1;
      continue;
    }

    // A mapping is only a hint: the user may delete an event in Feishu. Read
    // the remote event before skipping, otherwise cancelled/deleted events
    // stay missing forever while the board reports success.
    let remote = null;
    if (existing && existing.eventId) {
      try {
        const data = await calendarCall(ctx, token, 'GET', `/calendar/v4/calendars/${calendarId}/events/${existing.eventId}`);
        remote = data.event || null;
      } catch (error) {
        if (!isMissingEventError(error)) fail(error);
        remote = null;
      }
    }

    // Feishu reports a deleted instance as `status: cancelled`; treat both the
    // same as "no event" for reconciliation.
    const liveRemote = remote && remote.status !== 'cancelled' ? remote : null;
    let verdict = resolveCalendarConflict({ local: item, mapping: existing || null, remote: liveRemote, scope });

    // A deleted event during PATCH is the same conflict as a deleted event at
    // GET time: re-evaluate with `remote = null` instead of failing the sync.
    if (verdict.action === 'push') {
      // Only this branch sends the body; fingerprint() already built one
      // internally, and every skipped/pulled row would otherwise rebuild it.
      const body = eventBody(item, scope);
      let patched = true;
      try {
        await calendarCall(ctx, token, 'PATCH', `/calendar/v4/calendars/${calendarId}/events/${existing.eventId}`, body);
      } catch (error) {
        if (!isMissingEventError(error)) fail(error);
        patched = false;
      }
      if (patched) {
        // Baseline clock is the pushed content's clock, not the response time:
        // an owner edit that landed while PATCH was in flight must still look
        // newer on the next sync.
        setMapping(item.id, { ...existing, fingerprint: nextHash, due: item.due, pushedAt: contentClock(item) });
        updated += 1;
        await persist();
        continue;
      }
      verdict = resolveCalendarConflict({ local: item, mapping: existing, remote: null, scope });
    }

    if (verdict.action === 'noop') {
      // Heal a mapping written by an older version (missing hash/pushedAt)
      // without touching Feishu: content already matches.
      if ((verdict.reason === 'same-content' || verdict.reason === 'remote-matches-base')
        && (existing.fingerprint !== nextHash || !existing.pushedAt)) {
        setMapping(item.id, {
          ...existing,
          fingerprint: nextHash,
          due: item.due,
          pushedAt: Number(existing.pushedAt) || Date.now(),
        });
        await persist();
      }
      skipped += 1;
      continue;
    }

    if (verdict.action === 'pull') {
      const pulledAt = Date.now();
      const applied = updateHomeStore((current) => {
        const target = (current.personal || []).find((entry) => entry.id === item.id);
        // A local edit made while this sync was awaiting the network is newer
        // than the snapshot this verdict was computed from; keep it.
        if (!target || Number(target.updatedAt) > Number(item.updatedAt)) return false;
        target.text = verdict.text;
        target.due = verdict.due;
        target.updatedAt = pulledAt;
        return true;
      });
      if (!applied) { skipped += 1; continue; }
      item.text = verdict.text;
      item.due = verdict.due;
      item.updatedAt = pulledAt;
      setMapping(item.id, {
        eventId: existing.eventId,
        fingerprint: fingerprint(item, scope),
        due: item.due,
        generation: Number(existing.generation) || 0,
        pushedAt: pulledAt,
      });
      pulled += 1;
      await persist();
      continue;
    }

    if (verdict.action === 'rebuild') {
      // The event was deleted, but the local todo was edited after Fairy last
      // pushed it. Recreate once with a fresh generation so Feishu's
      // idempotency cache cannot return the old cancelled event; the new
      // pushedAt means a second deletion will delete the local row instead of
      // rebuilding it again.
      await createEvent(item, scope, Number(verdict.generation) || 0, '');
      recreated += 1;
      continue;
    }

    if (verdict.action === 'delete-local') {
      const applied = updateHomeStore((current) => {
        const index = Array.isArray(current.personal)
          ? current.personal.findIndex((entry) => entry.id === item.id) : -1;
        if (index < 0) return false;
        // The owner edited this row after the sync snapshot; a deletion based
        // on the old version must not discard that edit.
        if (Number(current.personal[index].updatedAt) > Number(item.updatedAt)) return false;
        current.personal.splice(index, 1);
        return true;
      });
      if (!applied) { skipped += 1; continue; }
      delete events[item.id];
      touched.set(item.id, null);
      removed += 1;
      await persist();
      continue;
    }

    if (verdict.action === 'create') {
      const generation = Number(existing && existing.generation) || 0;
      const pendingKey = existing && existing.pendingKey;
      await createEvent(item, scope, generation, pendingKey);
      continue;
    }

    fail(new Error(`未知的日历冲突结果：${verdict.action}`));
  }

  for (const [id, existing] of Object.entries(events)) {
    // Calendar-owned events survive a local "done" check: the calendar, not
    // Fairy, decides when a class or imported event goes away.
    if (existing && existing.imported) continue;
    if (wantedIds.has(id) || !existing || !existing.eventId) continue;
    // Same predicate as the loop above: a mapping whose local todo is gone is
    // a `delete-event` decision. Imported mappings never reach this point.
    const verdict = resolveCalendarConflict({ local: null, mapping: existing, remote: null });
    if (verdict.action !== 'delete-event') continue;
    try {
      await calendarCall(ctx, token, 'DELETE', `/calendar/v4/calendars/${calendarId}/events/${existing.eventId}`);
    } catch (error) {
      if (!isMissingEventError(error)) fail(error);
    }
    delete events[id];
    touched.set(id, null);
    removed += 1;
    await persist();
  }

  // Push first, then import: a local edit is on Feishu before the pull reads
  // the calendar back, so the import cannot overwrite unsynced work. New and
  // modified remote events become todos; imported rows stay calendar-owned.
  let imported = 0;
  let importRemoved = 0;
  let importError = '';
  let inboundTasks = null;
  try {
    const inbound = await pullCalendarNow(ctx);
    if (inbound && inbound.ok) {
      imported = (inbound.created || 0) + (inbound.updated || 0);
      // Stale imported rows are deleted by the import, not by this loop.
      importRemoved = Number(inbound.removed) || 0;
      inboundTasks = inbound.tasks || null;
    }
  } catch (error) {
    importError = String((error && error.message) || error).slice(0, 160);
  }
  const result = {
    created, updated, removed, skipped, pulled, total: wanted.length, recreated, imported, importRemoved, at: Date.now(),
    tasks: inboundTasks,
    ...(importError ? { importError } : {}),
  };
  // configFile is shared with Bitable sync; preserve its other keys.
  await updateFeishuConfig((current) => ({
    ...current,
    calendarId,
    // Replay only this pass's writes. The import above rewrote calendarEvents
    // after this loop snapshotted `events`: a blind merge of the snapshot would
    // drop the rows it created and resurrect the ones it removed.
    calendarEvents: (() => {
      const merged = { ...(current.calendarEvents || {}) };
      for (const [id, value] of touched) {
        if (value === null) delete merged[id];
        else merged[id] = value;
      }
      return merged;
    })(),
    lastCalendarSyncAt: result.at,
    lastCalendarResult: result,
  }));
  return { ok: true, authorized: true, ...result };
}

/** Pull primary-calendar events into personal todos; the calendar is authoritative. */
async function pullCalendarNow(ctx) {
  const grant = await readGrant(ctx);
  if (!grant) return { ok: false, authorized: false, reauthRequired: true, error: '尚未授权飞书日历' };
  const config = readJson(feishuConfigFile(), {});
  const token = await userToken(ctx);
  const calendarId = await primaryCalendar(ctx, token, config);
  const from = Math.floor((Date.now() - 365 * 86400000) / 1000);
  const to = Math.floor((Date.now() + 730 * 86400000) / 1000);
  // Read every readable calendar, primary first; a subscribed duplicate is
  // imported once because the event id is the key.
  const calendarIds = await readableCalendars(ctx, token, calendarId);
  const listed = [];
  const seenEvents = new Set();
  // Deleting local rows is only safe when this round actually saw the whole
  // calendar: a truncated listing must never be read as "event is gone".
  let complete = true;
  for (const sourceId of calendarIds) {
    let pageToken = '';
    let more = false;
    do {
      const params = new URLSearchParams({ start_time: String(from), end_time: String(to), page_size: '500' });
      if (pageToken) params.set('page_token', pageToken);
      const data = await calendarCall(ctx, token, 'GET', `/calendar/v4/calendars/${sourceId}/events?${params}`);
      for (const event of (Array.isArray(data.items) ? data.items : [])) {
        if (!event || !event.event_id || seenEvents.has(event.event_id)) continue;
        seenEvents.add(event.event_id);
        listed.push({ ...event, sourceCalendarId: sourceId });
      }
      more = data.has_more === true;
      pageToken = more ? String(data.page_token || '') : '';
      // "has more" without a cursor means the listing was cut off.
      if (more && !pageToken) complete = false;
    } while (pageToken && listed.length < MAX_REMOTE_EVENTS);
    if (listed.length >= MAX_REMOTE_EVENTS) { complete = false; break; }
  }

  // A recurring event is listed once (its series master); its occurrences only
  // come from the instances endpoint. The master itself is never a todo.
  const remote = [];
  let expanded = 0;
  let expandErrors = 0;
  for (const event of listed) {
    if (!isRecurringEvent(event)) { remote.push(event); continue; }
    expanded += 1;
    if (event.status === 'cancelled') continue;
    let instances = [];
    try {
      instances = await expandRecurringEvent(ctx, token, event.sourceCalendarId || calendarId, event, from, to);
    } catch (error) {
      // Unreadable series: rows it owns may still exist, so keep them this
      // round instead of deleting what could not be verified.
      expandErrors += 1;
      complete = false;
      continue;
    }
    for (const instance of instances) {
      if (seenEvents.has(instance.event_id)) continue;
      seenEvents.add(instance.event_id);
      remote.push({ ...instance, sourceCalendarId: event.sourceCalendarId || calendarId });
      if (remote.length >= MAX_REMOTE_EVENTS) { complete = false; break; }
    }
    if (remote.length >= MAX_REMOTE_EVENTS) break;
  }

  const events = config.calendarEvents && typeof config.calendarEvents === 'object' ? config.calendarEvents : {};
  repairImportedFlags(events);
  const eventToTodo = new Map();
  for (const [id, entry] of Object.entries(events)) {
    if (entry && typeof entry.eventId === 'string' && entry.eventId) eventToTodo.set(entry.eventId, id);
  }
  const store = readHomeStore();
  const byId = new Map((store.personal || []).map((item) => [item.id, item]));
  const now = Date.now();
  let created = 0;
  let updated = 0;
  let skipped = 0;
  // Every event id that is live in this round; the delete pass below treats an
  // imported row whose id is absent as stale.
  const liveIds = new Set();
  for (const event of remote) {
    if (event.status === 'cancelled' || !event.event_id) continue;
    liveIds.add(event.event_id);
    const { due, at } = calendarEventClock(event.start_time);
    const text = typeof event.summary === 'string' && event.summary.trim() ? event.summary.trim().slice(0, 200) : '(无标题日程)';
    const id = eventToTodo.get(event.event_id) || `cal:${event.event_id}`;
    const item = byId.get(id);
    const previous = events[id] && typeof events[id] === 'object' ? events[id] : null;
    // Ownership does not transfer on import: an event Fairy created stays
    // Fairy-owned. Only calendar rows without a Fairy mapping are `imported`.
    // The old code stamped the imported flag onto every pulled row, which
    // silently froze Fairy-created events (their local updates never synced).
    const imported = !previous || Boolean(previous.imported);
    const mapping = {
      eventId: event.event_id,
      ...(imported ? { calendarId: event.sourceCalendarId || calendarId } : {}),
      fingerprint: fingerprint({ id, text, due }, '个人'),
      due,
      pushedAt: now,
      generation: Number(previous && previous.generation) || 0,
      // Calendar is authoritative for imported events: sync must not reshape
      // timed class schedules into Fairy's private all-day format.
      ...(imported ? { imported: true } : {}),
    };
    if (item) {
      const same = item.text === text && item.due === due && (typeof item.at === 'string' ? item.at : '') === at;
      if (same) {
        skipped += 1;
        events[id] = { ...(previous || {}), ...mapping };
        continue;
      }
      // A Fairy-owned row still belongs to the user: when its content differs
      // from the last pushed baseline, the difference is an unpushed local edit
      // (e.g. the owner edited while a sync was awaiting the network). The
      // calendar exposes no event update timestamp, so pull must not discard
      // it; the mapping stays put and the next sync's push phase reconciles it.
      // Imported rows stay calendar-authoritative.
      const baselineHash = typeof previous?.fingerprint === 'string' ? previous.fingerprint : '';
      const baselineAt = Number(previous?.pushedAt) || 0;
      const localHash = fingerprint({ id, text: item.text, due: item.due }, '个人');
      const localChanged = baselineHash
        ? localHash !== baselineHash
        : Number(item.updatedAt) > baselineAt + CALENDAR_SKEW_MS;
      if (!imported && localChanged) {
        skipped += 1;
        continue;
      }
      const applied = updateHomeStore((current) => {
        const target = (current.personal || []).find((entry) => entry.id === id);
        if (!target || Number(target.updatedAt) > Number(item.updatedAt)) return false;
        target.text = text;
        target.due = due;
        if (imported) target.kind = 'schedule';
        // Timed events keep their clock; an all-day event clears it.
        if (at) target.at = at;
        else delete target.at;
        target.updatedAt = now;
        return true;
      });
      if (applied) {
        item.text = text;
        item.due = due;
        if (at) item.at = at;
        else delete item.at;
        item.updatedAt = now;
        updated += 1;
        events[id] = { ...(previous || {}), ...mapping };
      } else {
        // A local row changed mid-pull: keep the old baseline so the change is
        // not mistaken for already-synced content.
        skipped += 1;
      }
    } else {
      // A pulled calendar event is a schedule entry, not a todo someone owes.
      const next = {
        id, text, done: false, due, ...(at ? { at } : {}),
        kind: 'schedule', createdAt: now, updatedAt: now,
      };
      const applied = updateHomeStore((current) => {
        if (Array.isArray(current.personal) && current.personal.some((entry) => entry.id === id)) return false;
        current.personal.push(next);
        return true;
      });
      if (applied) { byId.set(id, next); created += 1; events[id] = mapping; }
      else skipped += 1;
    }
  }

  // Imported rows are owned by the calendar: an event deleted or rescheduled in
  // Feishu used to leave its todo behind forever (the old date and title
  // stared back at the user). Anything imported whose event is not live in
  // this round is stale, but only inside the pull window — a row kept outside
  // it may still be perfectly alive in a range we no longer read.
  const windowFrom = new Date(Date.now() - 365 * 86400000 + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
  const windowTo = new Date(Date.now() + 730 * 86400000 + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
  let removed = 0;
  let cleaned = 0;
  if (complete) {
    for (const [id, entry] of Object.entries(events)) {
      if (!entry || entry.imported !== true || !entry.eventId) continue;
      if (liveIds.has(entry.eventId)) continue;
      // A mapping from a calendar this round did not list is unverified.
      if (entry.calendarId && !calendarIds.includes(entry.calendarId)) continue;
      const due = typeof entry.due === 'string' ? entry.due : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < windowFrom || due > windowTo) continue;
      const applied = updateHomeStore((current) => {
        const list = Array.isArray(current.personal) ? current.personal : null;
        const index = list ? list.findIndex((row) => row.id === id) : -1;
        if (index < 0) return false;
        list.splice(index, 1);
        return true;
      });
      delete events[id];
      byId.delete(id);
      cleaned += 1;
      if (applied) removed += 1;
    }
  }
  const result = {
    created, updated, removed, cleaned, skipped, total: remote.length,
    calendars: calendarIds.length, recurring: expanded, at: now,
    ...(expandErrors ? { expandErrors } : {}),
    ...(complete ? {} : { incomplete: true }),
  };
  // The same explicit import covers real todos: Feishu Tasks are the todo
  // system the schedule rows were mistaken for. A task failure is reported
  // beside the result and never rolls back the schedule import.
  let tasks = null;
  try {
    tasks = await pullTasksNow(ctx);
  } catch (error) {
    tasks = { ok: false, error: String((error && error.message) || error).slice(0, 160) };
  }
  result.tasks = tasks && tasks.ok
    ? {
      created: tasks.created || 0, updated: tasks.updated || 0, removed: tasks.removed || 0,
      skipped: tasks.skipped || 0, total: tasks.total || 0,
      ...(tasks.incomplete ? { incomplete: true } : {}),
    }
    : {
      ok: false,
      ...(tasks && tasks.taskScope === false ? { taskScope: false } : {}),
      error: (tasks && tasks.error) || '飞书任务导入失败',
    };
  await updateFeishuConfig((current) => ({
    ...current, calendarId, calendarEvents: events, lastCalendarPullAt: now, lastCalendarPullResult: result,
  }));
  return { ok: true, authorized: true, ...result };
}

// ── Feishu Tasks: the real todo system ────────────────────────────────────
// The calendar import is a schedule (classes, meetings); Feishu Tasks are the
// user's actual todos. They share the OAuth grant and the personal row list,
// but a row says which one it is via `kind`, and a task is completed in Feishu
// rather than only on this disk.
const TASK_PREFIX = 'task:';
/** Hard ceiling so a runaway task list cannot flood the board. */
const MAX_REMOTE_TASKS = 500;

const isTaskRowId = (id) => typeof id === 'string' && id.startsWith(TASK_PREFIX);

function grantHasScope(grant, scope) {
  const granted = grant && typeof grant.scope === 'string' ? grant.scope.split(/\s+/) : [];
  return granted.includes(scope);
}

/** A task is done when Feishu says so; `completed_at` is ms, "0" is open. */
export function taskDone(task) {
  if (!task || typeof task !== 'object') return false;
  if (task.status === 'done') return true;
  const completed = Number(task.completed_at);
  return Number.isFinite(completed) && completed > 0;
}

/**
 * One Feishu task → the personal row it becomes. Pure so the mapping is
 * testable without a network: `task:<guid>` ids make the remote owner
 * recoverable from the row itself, and a due timestamp keeps its wall clock.
 */
export function taskRow(task) {
  const guid = task && typeof task.guid === 'string' ? task.guid : '';
  if (!guid) return null;
  const due = task.due && typeof task.due === 'object' ? task.due : null;
  const clock = due ? calendarEventClock({ timestamp: due.timestamp }) : { due: '', at: '' };
  // An all-day task is a date, never a clock; a timed task keeps HH:mm.
  const at = due && due.is_all_day === true ? '' : clock.at;
  const text = typeof task.summary === 'string' && task.summary.trim()
    ? task.summary.trim().slice(0, 200) : '(无标题任务)';
  return { id: TASK_PREFIX + guid, text, due: clock.due, at, done: taskDone(task) };
}

/** Every incomplete task assigned to me; paginated, capped, honest about cuts. */
async function listMyTasks(ctx, token) {
  const items = [];
  let complete = true;
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      page_size: '100', completed: 'false', type: 'my_tasks', user_id_type: 'open_id',
    });
    if (pageToken) params.set('page_token', pageToken);
    const data = await calendarCall(ctx, token, 'GET', `/task/v2/tasks?${params}`);
    for (const task of (Array.isArray(data.items) ? data.items : [])) {
      if (task && typeof task.guid === 'string' && task.guid) items.push(task);
    }
    pageToken = data.has_more === true ? String(data.page_token || '') : '';
    // "has more" without a cursor, or hitting the cap, means the list is cut:
    // a delete pass must never read that as "everything else is gone".
    if (data.has_more === true && !pageToken) { complete = false; break; }
    if (items.length >= MAX_REMOTE_TASKS) { complete = false; break; }
  } while (pageToken);
  return { items: items.slice(0, MAX_REMOTE_TASKS), complete };
}

/**
 * Pull Feishu Tasks into personal rows. The remote list is authoritative for
 * incomplete tasks: a task completed or deleted in Feishu disappears here too.
 * A missing task scope is a soft result, so a calendar-only grant still
 * imports the schedule instead of failing the whole pull.
 */
async function pullTasksNow(ctx) {
  const grant = await readGrant(ctx);
  if (!grant) return { ok: false, authorized: false, error: '尚未授权飞书' };
  if (!grantHasScope(grant, 'task:task:read')) {
    return { ok: false, authorized: false, taskScope: false, skipped: true, error: '飞书任务未授权（缺少 task:task:read）' };
  }
  const token = await userToken(ctx);
  const { items, complete } = await listMyTasks(ctx, token);
  // Without the write scope a local tick cannot be pushed back to Feishu, so
  // the pull must keep it instead of reverting a checkbox the owner just
  // changed (docs/REQUIREMENTS.md: missing task:task:write keeps the tick).
  const canWriteDone = grantHasScope(grant, 'task:task:write');
  const byId = new Map((readHomeStore().personal || []).map((item) => [item.id, item]));
  const now = Date.now();
  let created = 0;
  let updated = 0;
  let skipped = 0;
  const live = new Set();
  for (const task of items) {
    const row = taskRow(task);
    if (!row) continue;
    live.add(row.id);
    const item = byId.get(row.id);
    if (!item) {
      const next = {
        id: row.id, text: row.text, done: false, due: row.due,
        ...(row.at ? { at: row.at } : {}),
        kind: 'task', imported: true, createdAt: now, updatedAt: now,
      };
      const applied = updateHomeStore((current) => {
        if (!Array.isArray(current.personal) || current.personal.some((entry) => entry.id === row.id)) return false;
        current.personal.push(next);
        return true;
      });
      if (applied) { byId.set(row.id, next); created += 1; } else skipped += 1;
      continue;
    }
    const same = item.text === row.text && item.due === row.due
      && (typeof item.at === 'string' ? item.at : '') === row.at
      && (canWriteDone ? item.done === false : true);
    if (same) { skipped += 1; continue; }
    const applied = updateHomeStore((current) => {
      const target = (current.personal || []).find((entry) => entry.id === row.id);
      if (!target) return false;
      target.text = row.text;
      target.due = row.due;
      if (row.at) target.at = row.at;
      else delete target.at;
      // When the grant can write tasks, an incomplete remote task is
      // authoritative and clears a stale local tick. Without task:task:write
      // the local tick is the only copy, so it survives the pull.
      if (canWriteDone) target.done = false;
      target.kind = 'task';
      target.imported = true;
      target.updatedAt = now;
      return true;
    });
    if (applied) {
      item.text = row.text;
      item.due = row.due;
      if (row.at) item.at = row.at;
      else delete item.at;
      if (canWriteDone) item.done = false;
      updated += 1;
    } else skipped += 1;
  }
  let removed = 0;
  if (complete) {
    const stale = (readHomeStore().personal || [])
      .filter((entry) => (entry.kind === 'task' || isTaskRowId(entry.id)) && !live.has(entry.id));
    if (stale.length) {
      const applied = updateHomeStore((current) => {
        const before = (current.personal || []).length;
        current.personal = (current.personal || []).filter(
          (entry) => !((entry.kind === 'task' || isTaskRowId(entry.id)) && !live.has(entry.id)),
        );
        return current.personal.length !== before;
      });
      if (applied) removed = stale.length;
    }
  }
  const result = {
    created, updated, removed, skipped, total: live.size, at: now,
    ...(complete ? {} : { incomplete: true }),
  };
  await updateFeishuConfig((current) => ({ ...current, lastTaskPullAt: now, lastTaskPullResult: result }));
  return { ok: true, authorized: true, ...result };
}

/**
 * Write one checkbox back to Feishu Tasks. `completed_at` is the completion
 * clock; "0" is the documented reopen value (larksuite/cli task +reopen).
 * https://open.feishu.cn/document/task-v2/task/patch
 */
export async function completeFeishuTask(ctx, id, done) {
  const guid = isTaskRowId(id) ? id.slice(TASK_PREFIX.length) : '';
  if (!guid) throw new Error('无效的飞书任务 id');
  const grant = await readGrant(ctx);
  if (!grantHasScope(grant, 'task:task:write')) throw new Error('飞书任务未授权写回，请重新授权');
  const token = await userToken(ctx);
  await calendarCall(ctx, token, 'PATCH',
    `/task/v2/tasks/${encodeURIComponent(guid)}?user_id_type=open_id`,
    { task: { completed_at: done ? String(Date.now()) : '0' }, update_fields: ['completed_at'] });
}

/** Serialize sync/pull: both rewrite home.json and feishu.json. */
function enqueueCalendar(task) {
  const run = calendarQueue.then(() => task(), () => task());
  calendarQueue = run.then(() => {}, () => {});
  return run;
}

/** One pull per host; concurrent pulls share the run, sync waits its turn. */
export function pullCalendar(ctx) {
  if (pullInflight) return pullInflight;
  pullInflight = enqueueCalendar(() => pullCalendarNow(ctx)).finally(() => { pullInflight = null; });
  return pullInflight;
}

/** One calendar mirror per host; concurrent syncs share the run. */
export function syncCalendar(ctx) {
  if (calendarSyncInflight) return calendarSyncInflight;
  calendarSyncInflight = enqueueCalendar(() => syncCalendarNow(ctx)).finally(() => { calendarSyncInflight = null; });
  return calendarSyncInflight;
}

export async function calendarStatus(ctx) {
  const grant = await readGrant(ctx);
  const config = readJson(feishuConfigFile(), {});
  const scope = grant ? grant.scope || '' : '';
  const alive = Boolean(grant && ((grant.accessToken && Number(grant.expiresAt) > Date.now()) || (grant.refreshToken && Number(grant.refreshExpiresAt) > Date.now())));
  return {
    ok: true,
    authorized: alive,
    reauthRequired: Boolean(grant && !alive),
    expiresAt: grant ? Number(grant.expiresAt) || 0 : 0,
    refreshExpiresAt: grant ? Number(grant.refreshExpiresAt) || 0 : 0,
    scope,
    // The same grant covers schedule and tasks, but the app decides which
    // scopes it actually hands out: the UI must say when tasks are missing
    // instead of silently showing an empty todo list.
    taskScope: grantHasScope(grant, 'task:task:read'),
    taskWriteScope: grantHasScope(grant, 'task:task:write'),
    calendarId: typeof config.calendarId === 'string' ? config.calendarId : '',
    lastSyncAt: Number(config.lastCalendarSyncAt) || 0,
    lastResult: config.lastCalendarResult || null,
    lastPullAt: Number(config.lastCalendarPullAt) || 0,
    lastPullResult: config.lastCalendarPullResult || null,
    lastTaskPullAt: Number(config.lastTaskPullAt) || 0,
    lastTaskPullResult: config.lastTaskPullResult || null,
    redirectUri: process.env.FAIRY_FEISHU_REDIRECT_URI || config.oauthRedirectUri || '',
  };
}

export async function beginCalendarOAuth(ctx) {
  const identity = await appIdentity(ctx);
  const config = readJson(feishuConfigFile(), {});
  const redirectUri = process.env.FAIRY_FEISHU_REDIRECT_URI || config.oauthRedirectUri || '';
  if (!redirectUri) {
    throw new Error('Feishu OAuth redirect URI is not configured. Set FAIRY_FEISHU_REDIRECT_URI or oauthRedirectUri in the Feishu config.');
  }
  const state = randomBytes(32).toString('base64url');
  pendingStates.set(state, { at: Date.now(), redirectUri });
  const base = brandBase(identity.domain);
  const url = new URL(`${base.accounts}/open-apis/authen/v1/authorize`);
  url.searchParams.set('client_id', identity.appId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', OAUTH_SCOPES);
  url.searchParams.set('state', state);
  return { ok: true, url: url.toString(), redirectUri };
}

export async function finishCalendarOAuth(ctx, code, state) {
  const pending = pendingStates.get(state);
  if (!pending || Date.now() - pending.at > STATE_TTL_MS) {
    pendingStates.delete(state);
    throw new Error('授权状态已失效，请重新发起');
  }
  pendingStates.delete(state);
  if (!code) throw new Error('飞书未返回授权码');
  const identity = await appIdentity(ctx);
  const json = await tokenRequest(identity, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: pending.redirectUri,
  });
  await writeGrant(ctx, grantFromToken(identity, json));
  return { ok: true };
}

async function handleCalendarCallback(ctx, req, res) {
  const url = new URL(req.url || '/', 'http://localhost');
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  const denied = url.searchParams.get('error');
  let location = '/ds/?feishu=calendar-authorized';
  try {
    if (url.searchParams.getAll('state').length !== 1 || !state
      || url.searchParams.getAll('code').length > 1
      || url.searchParams.getAll('error').length > 1
      || Boolean(code) === Boolean(denied)) {
      throw new Error('授权回调参数无效');
    }
    if (denied) throw new Error(denied === 'access_denied' ? '用户取消了授权' : '飞书授权失败');
    await finishCalendarOAuth(ctx, code, state);
    const synced = await syncCalendar(ctx);
    if (!synced.ok) throw new Error(synced.error || '授权成功，但日历同步失败');
  } catch (error) {
    location = `/ds/?feishu=calendar-error&reason=${encodeURIComponent(String((error && error.message) || error).slice(0, 120))}`;
  }
  res.writeHead(303, { location, 'cache-control': 'no-store' });
  res.end();
}

export function installFeishuCalendar(ctx, registerJsonRoute) {
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/feishu-calendar',
    allow: 'GET, POST',
    bodyMethods: [],
    failureLabel: 'feishu calendar route',
    handler: async (req, res) => {
      const reply = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(payload));
      };
      try {
        if (req.method === 'GET') reply(200, await calendarStatus(ctx));
        else reply(200, await syncCalendar(ctx));
      } catch (error) {
        const message = String((error && error.message) || error);
        const reauthRequired = /授权|refresh|token|invalid_grant/i.test(message);
        reply(200, {
          ok: false,
          error: message,
          reauthRequired,
          ...(error && error.partial ? { partial: error.partial } : {}),
        });
      }
    },
  });

  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/feishu-calendar/pull',
    allow: 'POST',
    bodyMethods: [],
    failureLabel: 'feishu calendar pull route',
    handler: async (req, res) => {
      const reply = (payload) => {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(payload));
      };
      try {
        reply(await pullCalendar(ctx));
      } catch (error) {
        const message = String((error && error.message) || error);
        reply({ ok: false, error: message, reauthRequired: /授权|refresh|token|invalid_grant/i.test(message) });
      }
    },
  });

  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/feishu-oauth/start',
    allow: 'GET, HEAD',
    failureLabel: 'feishu oauth start route',
    handler: async (req, res) => {
      try {
        const result = await beginCalendarOAuth(ctx);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(req.method === 'HEAD' ? '' : JSON.stringify(result));
      } catch (error) {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: String((error && error.message) || error) }));
      }
    },
  });

  // Feishu redirects the browser here with Sec-Fetch-Site: cross-site. DSH's
  // route admission deliberately rejects that before an `anonymous` route can
  // run, so answer this one exact OAuth path in the pre-admission request hook.
  // The one-time state remains the authority; no DSH cookie is accepted or
  // required. This mirrors DSH's own MCP and account OAuth callback pattern.
  const callbackPath = '/fairy-skin/feishu-oauth/callback';
  const removeCallback = ctx.on('webserver/request', async (req, res, next) => {
    let received;
    try {
      received = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);
    } catch {
      await next();
      return;
    }
    if (received.pathname !== callbackPath) {
      await next();
      return;
    }
    const redirectUri = process.env.FAIRY_FEISHU_REDIRECT_URI
      || readJson(feishuConfigFile(), {}).oauthRedirectUri
      || `https://${req.headers.host || 'localhost'}/fairy-skin/feishu-oauth/callback`;
    const redirect = new URL(redirectUri);
    const loopback = received.hostname === 'localhost' || received.hostname === '127.0.0.1' || received.hostname === '[::1]';
    if (received.host !== redirect.host && !loopback) {
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end('forbidden');
      return;
    }
    if (req.method !== 'GET') {
      res.writeHead(405, { allow: 'GET', 'cache-control': 'no-store' });
      res.end();
      return;
    }
    await handleCalendarCallback(ctx, req, res);
  });
  ctx.effect(() => removeCallback);

  // The home store owns the checkbox; this bridge owns the remote task. Claim
  // the write-back only when the grant can actually write tasks, so a
  // calendar-only grant keeps a local tick instead of turning it into an error.
  setTaskToggleWriter(async (currentCtx, id, done) => {
    const grant = await readGrant(currentCtx);
    if (!grantHasScope(grant, 'task:task:write')) return;
    await completeFeishuTask(currentCtx, id, done);
  });
  ctx.effect(() => () => setTaskToggleWriter(null));
}
