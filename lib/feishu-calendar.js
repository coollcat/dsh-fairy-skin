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
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { feishuConfigFile, updateFeishuConfig } from './feishu.js';
import { readHomeStore, writeHomeStore } from './home.js';

const OAUTH_SCOPES = [
  'calendar:calendar.event:create',
  'calendar:calendar.event:update',
  'calendar:calendar.event:delete',
  'calendar:calendar:read',
  'offline_access',
].join(' ');
const STATE_TTL_MS = 10 * 60 * 1000;
const SKEW_MS = 3000;
const CREDENTIAL_KEY = 'fairy-skin/feishu-calendar';
const pendingStates = new Map();
let refreshInflight = null;
let calendarSyncInflight = null;

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function service(ctx, name) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(name) : ctx[name];
  } catch {
    return undefined;
  }
}

function brandBase(domain) {
  return domain === 'lark'
    ? { api: 'https://open.larksuite.com/open-apis', accounts: 'https://accounts.larksuite.com' }
    : { api: 'https://open.feishu.cn/open-apis', accounts: 'https://accounts.feishu.cn' };
}

async function appIdentity(ctx) {
  const home = process.env.DSH_HOME || join(process.env.HOME || '/home/ubuntu', '.dsh');
  const config = readJson(join(home, 'integrations', 'dsh-feishu', 'config.json'), null);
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
  });
  const json = await response.json().catch(() => ({}));
  if (json.code !== 0 || !json.access_token) {
    const error = new Error(`飞书授权失败：${json.code || response.status} ${json.message || json.msg || ''}`);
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

async function userToken(ctx) {
  const grant = await readGrant(ctx);
  if (!grant) return null;
  if (grant.accessToken && Number(grant.expiresAt) > Date.now() + 60_000) return grant.accessToken;
  if (!grant.refreshToken) throw new Error('飞书授权已过期，请重新授权');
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
  const response = await fetch(`${base.api}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await response.json().catch(() => ({}));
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

async function primaryCalendar(ctx, token, config) {
  if (typeof config.calendarId === 'string' && config.calendarId) return config.calendarId;
  const data = await calendarCall(ctx, token, 'POST', '/calendar/v4/calendars/primary');
  const calendars = Array.isArray(data.calendars) ? data.calendars : [];
  const id = calendars[0] && calendars[0].calendar && calendars[0].calendar.calendar_id;
  if (!id) throw new Error('飞书没有返回主日历');
  return id;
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
    .filter((item) => !item.done && /^\d{4}-\d{2}-\d{2}$/.test(item.due || ''))
    .map((item) => ({ item, scope: '个人' }));
  const wantedIds = new Set(wanted.map(({ item }) => item.id));
  const events = config.calendarEvents && typeof config.calendarEvents === 'object' ? config.calendarEvents : {};
  let created = 0;
  let updated = 0;
  let removed = 0;
  let skipped = 0;
  let pulled = 0;
  let storeDirty = false;
  const persist = () => updateFeishuConfig((current) => ({
    ...current, calendarId, calendarEvents: events,
    lastCalendarSyncAt: Date.now(), lastCalendarResult: { created, updated, removed, skipped, pulled, total: wanted.length },
  }));
  const fail = (error) => {
    error.partial = { created, updated, removed, skipped, pulled, total: wanted.length };
    throw error;
  };

  for (const { item, scope } of wanted) {
    const nextHash = fingerprint(item, scope);
    const body = eventBody(item, scope);
    let existing = events[item.id];

    // Imported events are owned by the calendar; never rewrite their time,
    // visibility or description back into Fairy's all-day format.
    if (existing && existing.imported) {
      skipped += 1;
      continue;
    }

    // A mapping is only a hint: the user may delete an event in Feishu. Read
    // the remote event before skipping, otherwise cancelled/deleted events
    // stay missing forever while the board reports success.
    if (existing && existing.eventId) {
      let remote = null;
      try {
        const data = await calendarCall(ctx, token, 'GET', `/calendar/v4/calendars/${calendarId}/events/${existing.eventId}`);
        remote = data.event || null;
      } catch (error) {
        if (![195000, 404].includes(Number(error.code))) fail(error);
      }
      if (remote && remote.status !== 'cancelled') {
        const sameSummary = remote.summary === body.summary;
        const sameDay = remote.start_time && remote.start_time.date === item.due;
        if (sameSummary && sameDay) {
          if (existing.fingerprint !== nextHash || !existing.pushedAt) {
            events[item.id] = { ...existing, fingerprint: nextHash, due: item.due, pushedAt: Number(existing.pushedAt) || Date.now() };
            await persist();
          }
          skipped += 1;
          continue;
        }
        // Calendar edits and local edits can race. The mapping records when
        // Fairy last pushed this event; if the local todo has not changed
        // since then, adopt the user's Feishu title/date instead of overwriting
        // it. A newer local edit wins and is pushed back.
        const remoteFields = calendarRemoteFields(remote, scope);
        const localChanged = Number(item.updatedAt) > Number(existing.pushedAt || 0) + SKEW_MS;
        if (!localChanged && remoteFields.text && remoteFields.due) {
          item.text = remoteFields.text;
          item.due = remoteFields.due;
          item.updatedAt = Date.now();
          const pulledHash = fingerprint(item, scope);
          events[item.id] = {
            eventId: existing.eventId,
            fingerprint: pulledHash,
            due: item.due,
            generation: Number(existing.generation) || 0,
            pushedAt: Date.now(),
          };
          pulled += 1;
          storeDirty = true;
          await persist();
          continue;
        }
        try {
          await calendarCall(ctx, token, 'PATCH', `/calendar/v4/calendars/${calendarId}/events/${existing.eventId}`, body);
        } catch (error) {
          if (![195000, 404].includes(Number(error.code))) fail(error);
          remote = null;
        }
        if (remote) {
          events[item.id] = { ...existing, fingerprint: nextHash, due: item.due, pushedAt: Date.now() };
          updated += 1;
          await persist();
          continue;
        }
      }
      // Missing or cancelled in Feishu: the owner deleted the event, which is
      // the newer edit. Delete the local todo instead of recreating it — the
      // old generation bump re-pushed a deleted event on the next sync, which
      // is exactly the "I deleted it but it keeps coming back" report.
      const list = store.personal;
      const index = Array.isArray(list) ? list.findIndex((entry) => entry.id === item.id) : -1;
      if (index >= 0) list.splice(index, 1);
      delete events[item.id];
      storeDirty = true;
      removed += 1;
      await persist();
      continue;
    }

    const generation = Number(existing && existing.generation) || 0;
    const key = existing && existing.pendingKey || idempotencyKey(grant, calendarId, item, scope, generation);
    if (!existing || !existing.pendingKey) {
      events[item.id] = { ...(existing || {}), pendingKey: key, generation };
      await persist();
    }
    let data;
    try {
      data = await calendarCall(ctx, token, 'POST', `/calendar/v4/calendars/${calendarId}/events?idempotency_key=${encodeURIComponent(key)}`, body);
    } catch (error) { fail(error); }
    const eventId = data.event && data.event.event_id;
    if (!eventId) fail(new Error('飞书没有返回日程 ID'));
    events[item.id] = { eventId, fingerprint: nextHash, due: item.due, generation, pushedAt: Date.now() };
    created += 1;
    await persist();
  }

  for (const [id, existing] of Object.entries(events)) {
    // Calendar-owned events survive a local "done" check: the calendar, not
    // Fairy, decides when a class or imported event goes away.
    if (existing && existing.imported) continue;
    if (wantedIds.has(id) || !existing || !existing.eventId) continue;
    try {
      await calendarCall(ctx, token, 'DELETE', `/calendar/v4/calendars/${calendarId}/events/${existing.eventId}`);
    } catch (error) {
      if (![195000, 404].includes(Number(error.code))) fail(error);
    }
    delete events[id];
    removed += 1;
    await persist();
  }

  if (storeDirty) writeHomeStore(store);
  const result = { created, updated, removed, skipped, pulled, total: wanted.length, at: Date.now() };
  // configFile is shared with Bitable sync; preserve its other keys.
  await updateFeishuConfig((current) => ({ ...current, calendarId, calendarEvents: events, lastCalendarSyncAt: result.at, lastCalendarResult: result }));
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
  const remote = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({ start_time: String(from), end_time: String(to), page_size: '100' });
    if (pageToken) params.set('page_token', pageToken);
    const data = await calendarCall(ctx, token, 'GET', `/calendar/v4/calendars/${calendarId}/events?${params}`);
    remote.push(...(Array.isArray(data.items) ? data.items : []));
    pageToken = data.has_more ? data.page_token || '' : '';
  } while (pageToken && remote.length < 2000);

  const events = config.calendarEvents && typeof config.calendarEvents === 'object' ? config.calendarEvents : {};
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
  for (const event of remote) {
    if (event.status === 'cancelled' || !event.event_id) continue;
    const start = event.start_time || {};
    let due = '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(start.date || '')) due = start.date;
    else if (Number(start.timestamp) > 0) due = new Date((Number(start.timestamp) + 8 * 3600) * 1000).toISOString().slice(0, 10);
    const text = typeof event.summary === 'string' && event.summary.trim() ? event.summary.trim().slice(0, 200) : '(无标题日程)';
    const id = eventToTodo.get(event.event_id) || `cal:${event.event_id}`;
    const item = byId.get(id);
    const mapping = {
      eventId: event.event_id,
      fingerprint: fingerprint({ id, text, due }, '个人'),
      due,
      pushedAt: now,
      // Calendar is authoritative for imported events: sync must not reshape
      // timed class schedules into Fairy's private all-day format.
      imported: true,
    };
    if (item) {
      if (item.text === text && item.due === due) skipped += 1;
      else { item.text = text; item.due = due; item.updatedAt = now; updated += 1; }
      events[id] = { ...(events[id] || {}), ...mapping };
    } else {
      const next = { id, text, done: false, due, createdAt: now, updatedAt: now };
      store.personal.push(next);
      byId.set(id, next);
      events[id] = mapping;
      created += 1;
    }
  }
  writeHomeStore(store);
  const result = { created, updated, skipped, total: remote.length, at: now };
  await updateFeishuConfig((current) => ({
    ...current, calendarId, calendarEvents: events, lastCalendarPullAt: now, lastCalendarPullResult: result,
  }));
  return { ok: true, authorized: true, ...result };
}

let pullInflight = null;
/** One pull per host; concurrent clicks share the same run. */
export function pullCalendar(ctx) {
  if (pullInflight) return pullInflight;
  pullInflight = pullCalendarNow(ctx).finally(() => { pullInflight = null; });
  return pullInflight;
}

/** One calendar mirror per host; concurrent clicks share the same run. */
export function syncCalendar(ctx) {
  if (calendarSyncInflight) return calendarSyncInflight;
  calendarSyncInflight = syncCalendarNow(ctx).finally(() => { calendarSyncInflight = null; });
  return calendarSyncInflight;
}

export async function calendarStatus(ctx) {
  const grant = await readGrant(ctx);
  const config = readJson(feishuConfigFile(), {});
  return {
    ok: true,
    authorized: Boolean(grant && ((grant.accessToken && Number(grant.expiresAt) > Date.now()) || (grant.refreshToken && Number(grant.refreshExpiresAt) > Date.now()))),
    reauthRequired: Boolean(grant && !((grant.accessToken && Number(grant.expiresAt) > Date.now()) || (grant.refreshToken && Number(grant.refreshExpiresAt) > Date.now()))),
    expiresAt: grant ? Number(grant.expiresAt) || 0 : 0,
    refreshExpiresAt: grant ? Number(grant.refreshExpiresAt) || 0 : 0,
    scope: grant ? grant.scope || '' : '',
    calendarId: typeof config.calendarId === 'string' ? config.calendarId : '',
    lastSyncAt: Number(config.lastCalendarSyncAt) || 0,
    lastResult: config.lastCalendarResult || null,
    lastPullAt: Number(config.lastCalendarPullAt) || 0,
    lastPullResult: config.lastCalendarPullResult || null,
    redirectUri: process.env.FAIRY_FEISHU_REDIRECT_URI || 'https://deeplab.icu/ds/fairy-skin/feishu-oauth/callback',
  };
}

export async function beginCalendarOAuth(ctx) {
  const identity = await appIdentity(ctx);
  const config = readJson(feishuConfigFile(), {});
  const redirectUri = process.env.FAIRY_FEISHU_REDIRECT_URI || config.oauthRedirectUri || 'https://deeplab.icu/ds/fairy-skin/feishu-oauth/callback';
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
      received = new URL(req.url || '/', `https://${req.headers.host || 'deeplab.icu'}`);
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
      || 'https://deeplab.icu/ds/fairy-skin/feishu-oauth/callback';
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
}
