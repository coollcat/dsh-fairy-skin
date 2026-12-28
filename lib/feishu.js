/**
 * Two-way Fairy todo mirror for a Feishu (Lark) Bitable.
 *
 * The bot credentials already live in the IM integration
 * (`~/.dsh/integrations/dsh-feishu/config.json` + the credential refs), so this
 * module never asks the browser for a secret: it resolves the app id/secret on
 * the host, mints a tenant access token, and mirrors every todo by its stable
 * `id`. Last writer wins; deletions travel as tombstones.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readHomeStore, updateHomeStore } from './home.js';
import { dirname, join } from 'node:path';
import { dshHome, fairyStorageDir } from './shared/dsh-home.js';

const API = 'https://open.feishu.cn/open-apis';
const TOKEN_TTL_MS = 90 * 60 * 1000;
const MAX_RECORDS = 2000;
const REQUEST_TIMEOUT_MS = 15_000;
/** Feishu codes that mean a bearer token is missing/invalid/expired. */
const AUTH_ERROR_CODES = new Set([99991661, 99991663, 99991668, 99991671, 99991677]);
let syncInflight = null;
let configWriteQueue = Promise.resolve();
// Bitable columns after the 2026-11-30 cleanup.
const FIELD = Object.freeze({
  text: '待办', id: '节点ID', scope: '项目', stream: '流水', done: '已完成', due: '截止日期', order: '排序',
});

function configFile() {
  return join(fairyStorageDir(), 'feishu.json');
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 1));
  renameSync(temp, file);
}

/** The credential store is a flat `refs: KEY: value` block; parse just that. */
function credentialRef(refName) {
  let raw = '';
  try {
    raw = readFileSync(join(dshHome(), '.credentials.yaml'), 'utf8');
  } catch {
    return '';
  }
  const lines = raw.split(/\r?\n/);
  let inRefs = false;
  for (const line of lines) {
    if (/^refs:\s*$/.test(line)) { inRefs = true; continue; }
    if (!inRefs) continue;
    if (/^\S/.test(line)) break;
    const match = line.match(/^\s+([A-Za-z0-9_]+):\s*(.*)$/);
    if (match && match[1] === refName) return match[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return '';
}

function botIdentity() {
  const config = readJson(join(dshHome(), 'integrations', 'dsh-feishu', 'config.json'), null);
  const bot = config && Array.isArray(config.bots) ? config.bots.find((item) => item && item.activated) : null;
  if (!bot || !bot.appId || !bot.secretRef) return null;
  const secret = credentialRef(bot.secretRef);
  if (!secret) return null;
  return { appId: bot.appId, secret, name: bot.botName || '' };
}

let tokenCache = { value: '', at: 0, appId: '' };

function invalidateToken() {
  tokenCache = { value: '', at: 0, appId: '' };
}

async function tenantToken(identity) {
  if (tokenCache.value && tokenCache.appId === identity.appId && Date.now() - tokenCache.at < TOKEN_TTL_MS) {
    return tokenCache.value;
  }
  const response = await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ app_id: identity.appId, app_secret: identity.secret }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = await response.json();
  if (json.code !== 0 || !json.tenant_access_token) {
    throw new Error(`feishu auth failed: ${json.code} ${json.msg || ''}`);
  }
  tokenCache = { value: json.tenant_access_token, at: Date.now(), appId: identity.appId };
  return tokenCache.value;
}

async function call(token, method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = await response.json().catch(() => ({}));
  if (json.code !== 0) {
    if (AUTH_ERROR_CODES.has(Number(json.code))) invalidateToken();
    const error = new Error(`${path} failed: ${json.code} ${json.msg || ''}`);
    error.code = json.code;
    error.auth = AUTH_ERROR_CODES.has(Number(json.code));
    throw error;
  }
  return json.data || {};
}

/** Bitable text fields come back as strings, arrays of {text}, or null. */
function fieldText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((item) => (item && typeof item === 'object' ? item.text || '' : String(item))).join('');
  if (value && typeof value === 'object') return value.text || '';
  return '';
}

/** Tolerated clock difference between the host and Feishu before one wins. */
const SKEW_MS = 3000;

function sameFields(remote, next) {
  return fieldText(remote[FIELD.text]) === next[FIELD.text]
    && fieldText(remote[FIELD.id]) === next[FIELD.id]
    && fieldText(remote[FIELD.scope]) === next[FIELD.scope]
    && fieldText(remote[FIELD.stream]) === (next[FIELD.stream] || '')
    && (Number(remote[FIELD.order]) || 0) === (Number(next[FIELD.order]) || 0)
    && (remote[FIELD.done] === true) === next[FIELD.done]
    && (Number(remote[FIELD.due]) || 0) === (Number(next[FIELD.due]) || 0);
}

function flatten(store) {
  const rows = [];
  for (const item of store.personal || []) rows.push({ item, scope: '个人' });
  for (const [project, list] of Object.entries(store.projects || {})) {
    for (const item of Array.isArray(list) ? list : []) rows.push({ item, scope: project });
  }
  return rows;
}

function recordFields(item, scope) {
  const fields = {
    [FIELD.text]: item.text || '',
    [FIELD.id]: item.id,
    [FIELD.scope]: scope,
    [FIELD.done]: item.done === true,
    [FIELD.due]: null,
  };
  // 流水 only applies to project rows; the personal mirror lives in the calendar.
  if (scope !== '个人') fields[FIELD.stream] = item.stream || '';
  fields[FIELD.order] = Number.isFinite(item.order) ? item.order : 0;
  if (item.due) {
    const stamp = Date.parse(`${item.due}T00:00:00+08:00`);
    if (Number.isFinite(stamp)) fields[FIELD.due] = stamp;
  }
  return fields;
}

/** A Bitable date cell is epoch ms; the board stores the +08:00 calendar day. */
function dueFrom(stamp) {
  const value = Number(stamp);
  if (!Number.isFinite(value) || value <= 0) return '';
  return new Date(value + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

async function listRecords(token, appToken, tableId) {
  const records = [];
  let complete = true;
  let pageToken = '';
  do {
    const params = new URLSearchParams({ page_size: '500', automatic_fields: 'true' });
    if (pageToken) params.set('page_token', pageToken);
    const data = await call(token, 'GET', `/bitable/v1/apps/${appToken}/tables/${tableId}/records?${params.toString()}`);
    for (const record of data.items || []) records.push(record);
    const more = data.has_more === true;
    pageToken = more ? String(data.page_token || '') : '';
    // "has more" without a cursor means the listing was cut off.
    if (more && !pageToken) { complete = false; break; }
  } while (pageToken && records.length < MAX_RECORDS);
  if (pageToken) complete = false;
  if (records.length > MAX_RECORDS) complete = false;
  return { records: records.slice(0, MAX_RECORDS), complete };
}

async function chunked(token, appToken, tableId, action, items) {
  let done = 0;
  for (let index = 0; index < items.length; index += 100) {
    const slice = items.slice(index, index + 100);
    await call(token, 'POST', `/bitable/v1/apps/${appToken}/tables/${tableId}/records/${action}`, { records: slice });
    done += slice.length;
  }
  return done;
}

/**
 * Two-way sync, last writer wins.
 *
 * "Newer" is decided by the item's own `updatedAt` against the Bitable record's
 * `last_modified_time` (automatic, set by Feishu on every edit). A small skew
 * window keeps two writes that happened in the same second from flip-flopping.
 *
 * Deletions travel as tombstones: a removed item stays in `store.deleted`
 * until its remote row is gone, so a delete is never resurrected by the mirror.
 */
async function syncTodosNow() {
  const identity = botIdentity();
  if (!identity) return { ok: false, error: 'IM 里还没有可用的飞书机器人（appId / secret）' };
  const config = readJson(configFile(), {});
  const appToken = typeof config.appToken === 'string' ? config.appToken : '';
  const tableId = typeof config.tableId === 'string' ? config.tableId : '';
  if (!appToken || !tableId) return { ok: false, error: '还没有配置多维表格（app_token / table_id）' };

  let token = await tenantToken(identity);
  const store = readHomeStore();
  // Personal todos belong to the user calendar bridge. Keep the Bitable as a
  // project-only mirror instead of presenting a second, stale personal calendar.
  const rows = flatten(store).filter((row) => row.scope !== '个人');
  const localById = new Map(rows.map((row) => [row.item.id, row]));
  // Keep an immutable baseline: the working rows below adopt remote changes,
  // while the final merge must still recognize edits made during the awaits.
  const baseline = new Map(rows.map(({ item, scope }) => [item.id, { item: { ...item }, scope }]));
  const ownerBefore = new Map(flatten(store).map(({ item, scope }) => [item.id, { item: { ...item }, scope }]));
  const deletedBefore = { ...store.deleted };
  const pendingBefore = new Set(store.feishuPending || []);
  let listed;
  try {
    listed = await listRecords(token, appToken, tableId);
  } catch (error) {
    // call() clears the cached tenant token on an auth code; mint a fresh one
    // and retry this idempotent read once.
    if (!error || error.auth !== true) throw error;
    token = await tenantToken(identity);
    listed = await listRecords(token, appToken, tableId);
  }
  const { records: remote, complete: remoteComplete } = listed;
  const remoteById = new Map();
  for (const record of remote) {
    const id = fieldText(record.fields && record.fields[FIELD.id]);
    if (id) remoteById.set(id, record);
  }

  const creates = [];
  const updates = [];
  const deletes = [];
  let pulled = 0;
  let remoteRemoved = 0;
  const now = Date.now();

  // Ids this mirror pushed on a previous successful run. A local row missing
  // from the table after that is an owner deletion in Feishu, not a new item:
  // recreate it and the delete never sticks. On the first run after upgrading
  // there is no list yet, so rows that predate the last successful sync count
  // as pushed; anything created later is genuinely new and gets created.
  const lastSyncAt = Number(config.lastSyncAt) || 0;
  const known = new Set(Array.isArray(store.feishuIds)
    ? store.feishuIds
    : rows.filter((row) => lastSyncAt && (Number(row.item.createdAt) || 0) <= lastSyncAt)
      .map((row) => row.item.id));
  store.deleted = store.deleted || {};

  for (const { item, scope } of rows) {
    const localTs = Number(item.updatedAt) || Number(item.createdAt) || 0;
    const record = remoteById.get(item.id);
    if (!record) {
      if (remoteComplete && known.has(item.id) && !pendingBefore.has(item.id)) {
        // The row was deleted in Feishu. Feishu is the newest writer here, so
        // delete the local node instead of pushing it back up.
        const list = scope === '个人' ? store.personal : store.projects[scope];
        const index = Array.isArray(list) ? list.findIndex((entry) => entry.id === item.id) : -1;
        if (index >= 0) list.splice(index, 1);
        if (scope !== '个人' && Array.isArray(store.projects[scope]) && store.projects[scope].length === 0) {
          delete store.projects[scope];
        }
        delete store.deleted[item.id];
        remoteRemoved += 1;
        continue;
      }
      // A cut-off listing proves nothing about a row this mirror already owns
      // or may have just pushed: leave it for the next complete listing instead
      // of deleting it or creating a duplicate record.
      if (!remoteComplete && (known.has(item.id) || pendingBefore.has(item.id))) continue;
      creates.push({ fields: recordFields(item, scope) });
      continue;
    }
    const remoteTs = Number(record.last_modified_time) || 0;
    if (pendingBefore.has(item.id) || localTs > remoteTs + SKEW_MS) {
      const nextFields = recordFields(item, scope);
      if (!sameFields(record.fields || {}, nextFields)) {
        updates.push({ record_id: record.record_id, fields: nextFields });
      }
      continue;
    }
    if (remoteTs > localTs + SKEW_MS) {
      // The table is newer: adopt it locally, including a scope change.
      const fields = record.fields || {};
      const nextText = fieldText(fields[FIELD.text]);
      const nextScope = fieldText(fields[FIELD.scope]) || scope;
      if (nextText && nextText !== item.text) item.text = nextText.slice(0, 200);
      const nextDone = fields[FIELD.done] === true;
      if (nextDone !== item.done) item.done = nextDone;
      const nextDue = dueFrom(fields[FIELD.due]);
      if (nextDue !== item.due) item.due = nextDue;
      const nextStream = fieldText(fields[FIELD.stream]).slice(0, 40);
      if (nextStream !== (item.stream || '')) item.stream = nextStream;
      const nextOrder = Number(fields[FIELD.order]);
      if (Number.isFinite(nextOrder) && nextOrder > 0 && nextOrder !== item.order) item.order = nextOrder;
      item.updatedAt = remoteTs;
      if (nextScope !== scope) {
        // Move the item to the scope named by the table.
        const from = scope === '个人' ? store.personal : store.projects[scope];
        const index = Array.isArray(from) ? from.findIndex((entry) => entry.id === item.id) : -1;
        if (index >= 0) {
          from.splice(index, 1);
          if (nextScope === '个人') store.personal.push(item);
          else (store.projects[nextScope] = store.projects[nextScope] || []).push(item);
        }
        if (scope !== '个人' && Array.isArray(store.projects[scope]) && store.projects[scope].length === 0) {
          delete store.projects[scope];
        }
      }
      pulled += 1;
    }
  }

  // Rows only the table knows about: a fresh local item, or a pending delete.
  for (const [id, record] of remoteById) {
    if (localById.has(id)) continue;
    const remoteTs = Number(record.last_modified_time) || 0;
    const remoteScope = fieldText(record.fields && record.fields[FIELD.scope]) || '个人';
    if (remoteScope === '个人') {
      deletes.push(record.record_id);
      continue;
    }
    const tombstone = Number(store.deleted[id]) || 0;
    if (pendingBefore.has(id) || (tombstone && tombstone >= remoteTs)) {
      deletes.push(record.record_id);
      delete store.deleted[id];
      continue;
    }
    const fields = record.fields || {};
    const text = fieldText(fields[FIELD.text]);
    if (!text) continue;
    const scope = remoteScope;
    const item = {
      id,
      text: text.slice(0, 200),
      done: fields[FIELD.done] === true,
      due: dueFrom(fields[FIELD.due]),
      stream: fieldText(fields[FIELD.stream]).slice(0, 40),
      order: Number(fields[FIELD.order]) > 0 ? Number(fields[FIELD.order]) : (remoteTs || now),
      createdAt: remoteTs || now,
      updatedAt: remoteTs || now,
    };
    if (scope === '个人') store.personal.push(item);
    else (store.projects[scope] = store.projects[scope] || []).push(item);
    pulled += 1;
  }

  // A tombstone whose row is already gone has nothing left to do.
  for (const id of Object.keys(store.deleted)) {
    if (!remoteById.has(id)) delete store.deleted[id];
  }

  let created = 0;
  let updated = 0;
  let removed = 0;
  try {
    created = creates.length ? await chunked(token, appToken, tableId, 'batch_create', creates) : 0;
    updated = updates.length ? await chunked(token, appToken, tableId, 'batch_update', updates) : 0;
    if (deletes.length) {
      await call(token, 'POST', `/bitable/v1/apps/${appToken}/tables/${tableId}/records/batch_delete`, { records: deletes });
      removed = deletes.length;
    }
  } catch (error) {
    // An earlier batch may already have committed with a newer remote clock.
    // Preserve edits made during that batch even when a later request fails.
    updateHomeStore((current) => {
      const latest = new Map(flatten(current).map((row) => [row.item.id, row]));
      const pending = new Set(current.feishuPending || []);
      const size = pending.size;
      for (const [id, before] of baseline) {
        const row = latest.get(id);
        if (!row || row.scope !== before.scope || JSON.stringify(row.item) !== JSON.stringify(before.item)) pending.add(id);
      }
      if (pending.size === size) return false;
      current.feishuPending = [...pending];
    });
    throw error;
  }
  // Remember what this mirror now owns. Next run uses it to tell a new local
  // node from a row the owner deleted in the table.
  const nextRows = flatten(store);
  const nextById = new Map(nextRows.map((row) => [row.item.id, row]));
  const mirroredIds = nextRows.filter((row) => row.scope !== '个人').map((row) => row.item.id);
  updateHomeStore((current) => {
    const currentById = new Map(flatten(current).map((row) => [row.item.id, row]));
    const pending = new Set(current.feishuPending || []);
    const sameRow = (left, right) => (!left && !right) || Boolean(left && right
      && left.scope === right.scope && JSON.stringify(left.item) === JSON.stringify(right.item));
    // Clear an outbox entry only when this successful run used the exact state
    // still on disk. A second owner edit during the retry remains pending.
    for (const id of pendingBefore) {
      if (sameRow(currentById.get(id), ownerBefore.get(id)) && current.deleted?.[id] === deletedBefore[id]) pending.delete(id);
    }
    const remove = ({ item, scope }) => {
      const list = scope === '个人' ? current.personal : current.projects[scope];
      const index = list?.findIndex((entry) => entry.id === item.id) ?? -1;
      if (index >= 0) list.splice(index, 1);
      if (scope !== '个人' && list?.length === 0) delete current.projects[scope];
    };
    const add = ({ item, scope }) => {
      if (scope === '个人') current.personal.push(item);
      else {
        if (!Object.hasOwn(current.projects, scope)) {
          Object.defineProperty(current.projects, scope, { value: [], enumerable: true, writable: true, configurable: true });
        }
        current.projects[scope].push(item);
      }
    };
    for (const [id, before] of baseline) {
      const latest = currentById.get(id);
      // A changed scope, newer timestamp or same-ms content edit belongs to
      // the owner. Neither an old pull nor a remote deletion can discard it.
      if (!sameRow(latest, before)) { pending.add(id); continue; }
      const next = nextById.get(id);
      if (next && next.scope === before.scope && JSON.stringify(next.item) === JSON.stringify(before.item)) continue;
      remove(latest);
      if (next) add(next);
    }
    for (const [id, next] of nextById) {
      if (baseline.has(id) || currentById.has(id) || current.deleted?.[id]) continue;
      add(next);
    }
    for (const [id, at] of Object.entries(deletedBefore)) {
      if (!Object.hasOwn(store.deleted, id) && current.deleted?.[id] === at) delete current.deleted[id];
    }
    // Only ids actually mirrored in this run are known remotely. A concurrent
    // local addition must still be created by the next explicit sync.
    const present = new Set(flatten(current).filter((row) => row.scope !== '个人').map((row) => row.item.id));
    current.feishuIds = mirroredIds.filter((id) => present.has(id));
    current.feishuPending = [...pending];
  });
  const result = {
    ok: true, created, updated, removed, remoteRemoved, pulled, total: mirroredIds.length, at: Date.now(),
    ...(remoteComplete ? {} : { incomplete: true }),
  };
  await updateFeishuConfig((current) => ({
    ...current,
    appToken,
    tableId,
    lastSyncAt: result.at,
    lastResult: {
      created, updated, removed, remoteRemoved, pulled, total: rows.length,
      ...(remoteComplete ? {} : { incomplete: true }),
    },
  }));
  return result;
}

/** One Bitable mirror per host; concurrent clicks share the same run. */
export function syncTodos() {
  if (syncInflight) return syncInflight;
  syncInflight = syncTodosNow().finally(() => { syncInflight = null; });
  return syncInflight;
}

/** All-day calendar file for the open nodes: import it anywhere, no OAuth. */
function buildIcs(store) {
  const pad = (value) => String(value).padStart(2, '0');
  const stamp = (date) => `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Fairy//Todos//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Fairy 个人待办',
  ];
  const now = stamp(new Date());
  for (const item of store.personal || []) {
    // Schedule rows are already Feishu calendar events; exporting them back
    // out would duplicate the calendar. Real tasks and Fairy todos travel.
    if (!item.due || item.done || item.kind === 'schedule') continue;
    const day = item.due.replace(/-/g, '');
    // RFC 5545: DTEND of an all-day event is exclusive. Using the same day
    // produces a zero-length event that most importers drop.
    const at = Date.parse(`${item.due}T00:00:00Z`);
    const endDay = Number.isFinite(at)
      ? new Date(at + 86400000).toISOString().slice(0, 10).replace(/-/g, '')
      : day;
    // Backslash first: escaping `;` or `,` after it must not double the new one.
    const summary = String(item.text)
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n/g, '\\n')
      .replace(/[,;]/g, (ch) => `\\${ch}`);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${item.id}@fairy-skin`,
      `DTSTAMP:${now}`,
      `DTSTART;VALUE=DATE:${day}`,
      `DTEND;VALUE=DATE:${endDay}`,
      `SUMMARY:${summary}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

/** Route: POST /fairy-skin/feishu-sync, GET reports the last sync. */
export function installFeishuSync(ctx, registerJsonRoute) {
  // Feishu Calendar is a user-level resource: the bot's tenant token cannot
  // write into a personal calendar. An .ics file is the portable stand-in and
  // imports into Feishu / Apple / Google calendars without any OAuth step.
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/todos.ics',
    allow: 'GET, HEAD',
    failureLabel: 'todos ics route',
    handler: async (req, res) => {
      try {
        const body = buildIcs(readHomeStore());
        res.writeHead(200, {
          'content-type': 'text/calendar; charset=utf-8',
          'content-disposition': 'attachment; filename="fairy-personal-todos.ics"',
          'cache-control': 'no-store',
        });
        res.end(req.method === 'HEAD' ? '' : body);
      } catch (error) {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(`ics failed: ${(error && error.message) || error}`);
      }
    },
  });

  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/feishu-sync',
    allow: 'GET, POST',
    // The sync takes no payload; parsing a body would reject an empty POST.
    bodyMethods: [],
    bodyLimit: 4096,
    bodyLabel: 'feishu sync',
    failureLabel: 'feishu sync route',
    handler: async (req, res) => {
      const reply = (code, payload) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(payload));
      };
      if (req.method === 'GET') {
        const config = readJson(configFile(), {});
        reply(200, {
          ok: true,
          configured: Boolean(config.appToken && config.tableId),
          lastSyncAt: config.lastSyncAt || 0,
          lastResult: config.lastResult || null,
          bot: (botIdentity() || {}).name || '',
        });
        return;
      }
      try {
        reply(200, await syncTodos());
      } catch (error) {
        reply(200, { ok: false, error: String((error && error.message) || error) });
      }
    },
  });
}

export { configFile as feishuConfigFile };

/** Serialize read-modify-write so calendar and Bitable metadata cannot clobber. */
export function updateFeishuConfig(mutate) {
  const run = configWriteQueue.then(() => {
    const current = readJson(configFile(), {});
    const next = mutate(current);
    if (next) writeJson(configFile(), next);
  });
  configWriteQueue = run.catch(() => {});
  return run;
}
