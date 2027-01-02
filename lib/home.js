/**
 * Home dashboard data: cross-session Timeline progress plus personal and
 * per-project todos. Lives beside the Fairy host plugin so the browser never
 * touches session logs directly.
 */
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LIST_ACCEL_MARK, logVersionOf } from './list-accel.js';
import { fairyStorageDir } from './shared/dsh-home.js';
import { service } from './shared/ctx.js';
import { note } from './shared/log.js';
import { laterCursor, logIsNewer } from './shared/read-cursor.js';

const WEEK = 7 * 24 * 3600 * 1000;

const DAY = 24 * 3600 * 1000;
const MAX_SCAN = 1200;
/**
 * Display caps: one workspace may not fill the board, and the board itself
 * stays short. They are applied where the rows are shown, not while collecting
 * them, because the scan cannot know which rows will turn out unread.
 */
const MAX_PER_PROJECT = 4;
const MAX_TOTAL = 36;
/** Activity window: a conversation older than this drops off the board. */
const RECENT_MS = WEEK;
/** Never project sessions older than this, even if one is reopened. */
const MAX_AGE_MS = 365 * DAY;
/** The board is polled by every open tab; serve one shared session scan. */
const SCAN_TTL_MS = 1_800_000;
/** Only a freshly created Session needs the cache-miss overlay (not archived history). */
const NEW_SESSION_MS = 6 * 3600_000;
/** A live corpus scan can queue behind persistence work; never hang the route. */
const SNAPSHOT_TIMEOUT_MS = 90_000;
/**
 * A cold scan reads every stored Session header, exactly like the sidebar's
 * `session.list`. Starting both at once makes the first paint wait behind a
 * second full scan. The sidebar's cold-list cache publishes when its first
 * scan has produced rows, so start then; this value is the ceiling for hosts
 * that run without that cache.
 */
const COLD_SCAN_DELAY_MS = 6_000;
/** How often the cold scan checks for the sidebar's first completed scan. */
const COLD_SCAN_READY_POLL_MS = 250;
/** Bumped whenever the cached row shape changes; old files are discarded. */
const SCAN_SCHEMA = 3;
/** Read-cursor schema: 2 stores `{ms,size}` log versions instead of timestamps. */
const READ_SCHEMA = 2;
/** Cap on observed turn snapshots; only live/recent ids need a finish time. */
const TURN_LIMIT = 500;

const DEFAULT_PREFS = {
  showSessions: true,
  showPersonal: true,
  showProject: true,
  sort: 'due',
  defaultProject: '',
};

/**
 * Keep only known preference keys with the right type. Files written by older
 * builds can still carry retired switches (e.g. `showProgress`, `priority`);
 * echoing them back makes a removed setting look like it still exists.
 */
function normalizePrefs(raw) {
  const out = { ...DEFAULT_PREFS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of Object.keys(DEFAULT_PREFS)) {
    if (!Object.hasOwn(raw, key)) continue;
    if (typeof raw[key] !== typeof DEFAULT_PREFS[key]) continue;
    out[key] = raw[key];
  }
  return out;
}

function storageFile() {
  return join(fairyStorageDir(), 'home.json');
}

/** Pipeline colours are a closed set so the board never paints a stray value. */
const STREAM_COLORS = ['brand', 'violet', 'magenta', 'amber', 'green'];

/**
 * Pipelines per project: `{ [project]: [{ id, name, color, order }] }`.
 * They are parallel by design — no ordering between them, no dependency — so
 * this is a flat list and never a tree.
 */
function normalizeStreams(raw) {
  const source = raw && typeof raw.streams === 'object' && raw.streams ? raw.streams : {};
  const out = {};
  for (const [project, list] of Object.entries(source)) {
    if (typeof project !== 'string' || !project) continue;
    if (!Array.isArray(list)) continue;
    const seen = new Set();
    const rows = [];
    for (const entry of list) {
      if (!entry || typeof entry.id !== 'string' || typeof entry.name !== 'string') continue;
      const name = entry.name.trim().slice(0, 40);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      rows.push({
        id: entry.id,
        name,
        color: STREAM_COLORS.includes(entry.color) ? entry.color : 'brand',
        order: Number.isFinite(entry.order) ? entry.order : rows.length,
      });
    }
    Object.defineProperty(out, project, {
      value: rows, enumerable: true, writable: true, configurable: true,
    });
  }
  return out;
}

/** The live pipeline list for one project, created on demand. */
function streamsOf(store, project) {
  if (!store.streams || typeof store.streams !== 'object') store.streams = {};
  if (!Array.isArray(store.streams[project])) {
    Object.defineProperty(store.streams, project, {
      value: [], enumerable: true, writable: true, configurable: true,
    });
  }
  return store.streams[project];
}

function readStore() {
  let raw = null;
  try {
    raw = JSON.parse(readFileSync(storageFile(), 'utf8'));
  } catch {
    raw = null;
  }
  // `todos` was the first on-disk shape; current files keep the lists at the
  // top level. Accept both so an older file is not read as empty.
  const todos = raw
    ? (typeof raw.todos === 'object' && raw.todos ? raw.todos : { personal: raw.personal, projects: raw.projects })
    : {};
  const prefs = raw && typeof raw.prefs === 'object' ? raw.prefs : {};
  const projects = raw && typeof raw.todos === 'object' && raw.todos && typeof raw.todos.projects === 'object'
    ? raw.todos.projects
    : (raw && typeof raw.projects === 'object' ? raw.projects : {});
  // One clock read for the whole file: a legacy item's createdAt and updatedAt
  // must fall back to the same instant, not "now" and 0 respectively.
  const now = Date.now();
  const clean = (list) => (Array.isArray(list) ? list.filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string').map((item) => {
    const createdAt = Number.isFinite(item.createdAt) ? item.createdAt : now;
    return {
    id: item.id,
    text: item.text.slice(0, 200),
    done: item.done === true,
    due: typeof item.due === 'string' ? item.due.slice(0, 20) : '',
    // What the row actually is: `schedule` is a Feishu calendar event (a class,
    // a meeting), `task` is a real Feishu task pulled into the todo system, and
    // `todo` is a reminder created in Fairy. Older files predate the field, so
    // the id prefix is the fallback: cal: rows were always calendar imports and
    // task: rows are minted by the task bridge.
    kind: item.kind === 'schedule' || item.kind === 'task' ? item.kind
      : (item.id.startsWith('cal:') ? 'schedule' : item.id.startsWith('task:') ? 'task' : 'todo'),
    // Time of day for calendar-synced reminders (Asia/Shanghai wall clock).
    // Kept verbatim so a class that moves from 08:10 to 10:00 stays a change;
    // the push direction never writes it into a Feishu event.
    ...(typeof item.at === 'string' && /^\d{2}:\d{2}$/.test(item.at) ? { at: item.at } : {}),
    // Which parallel pipeline the item belongs to (project scope only). Empty
    // means "not filed yet"; the project board shows those in a 未归类 column.
    stream: typeof item.stream === 'string' ? item.stream.slice(0, 40) : '',
    order: Number.isFinite(item.order) ? item.order : 0,
    // Who wrote the item. Files from before the Agent tool have no `origin`;
    // they were all typed by the owner, so the legacy value is `user`.
    origin: item.origin === 'agent' ? 'agent' : 'user',
    ...(item.imported === true ? { imported: true } : {}),
    createdAt,
    // Sort key for conflict resolution with the Feishu mirror: the later of
    // the two, so a legacy item without it still compares sensibly.
    updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : createdAt,
    };
  }) : []);
  const seen = raw && typeof raw.seen === 'object' && raw.seen ? raw.seen : {};
  // Tombstones: deletions must survive long enough to be mirrored to Feishu.
  const deleted = raw && typeof raw.deleted === 'object' && raw.deleted ? raw.deleted : {};
  const finished = raw && typeof raw.finished === 'object' && raw.finished ? raw.finished : {};
  const outProjects = {};
  for (const [name, list] of Object.entries(projects)) {
    if (typeof name === 'string' && name.trim() && name.length <= 80 && !/[\u0000-\u001f\u007f]/u.test(name)) {
      // A workspace directory may legitimately be named `__proto__`; keep it
      // as an own todo key instead of mutating the object's prototype.
      Object.defineProperty(outProjects, name, {
        value: clean(list), enumerable: true, writable: true, configurable: true,
      });
    }
  }
  // Turn observations: session id → what the last scan saw about generation.
  // `running` arms the running→false detector; `finishedAt` is the moment the
  // board may rank a finished conversation by. Missing on every older file.
  const rawTurns = raw && typeof raw.turns === 'object' && raw.turns ? raw.turns : {};
  const turns = {};
  for (const [id, value] of Object.entries(rawTurns)) {
    if (typeof id !== 'string' || !id || id.length > 200) continue;
    if (!value || typeof value !== 'object') continue;
    // A Session id is data: keep `__proto__` as an own key, never the prototype.
    Object.defineProperty(turns, id, {
      value: {
        running: value.running === true,
        finishedAt: Number.isFinite(value.finishedAt) ? value.finishedAt : null,
        at: Number.isFinite(value.at) ? value.at : 0,
      },
      enumerable: true, writable: true, configurable: true,
    });
  }
  return {
    personal: clean(todos.personal),
    projects: outProjects,
    // Pipelines (流水) per project: parallel workstreams, each with its own
    // progress. Stored apart from the items so an empty pipeline still shows.
    streams: normalizeStreams(raw),
    seen,
    deleted,
    finished,
    turns,
    feishuIds: Array.isArray(raw?.feishuIds) ? raw.feishuIds.filter((id) => typeof id === 'string') : undefined,
    feishuPending: Array.isArray(raw?.feishuPending) ? raw.feishuPending.filter((id) => typeof id === 'string') : [],
    // Read cursors (schema 2): session id → the log version the owner last saw.
    // Anything older than this — the legacy timestamp `seen` map and the
    // `finished` closed-at map — is migrated on the first snapshot.
    read: raw && typeof raw.read === 'object' && raw.read ? raw.read : {},
    schema: Number(raw && raw.schema) || 1,
    prefs: normalizePrefs(prefs),
  };
}

function writeStore(store) {
  const file = storageFile();
  mkdirSync(join(file, '..'), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`);
  renameSync(tmp, file);
}

/**
 * Read-modify-write the home store without holding a snapshot across an
 * `await`. Feishu sync and pull run for seconds while the owner or an Agent
 * may toggle a todo; writing a whole stale store back would silently drop
 * that work. The mutator runs synchronously against the latest file, so any
 * other field is preserved, and returning `false` skips the write.
 * @param mutator - receives the freshly read store; return false to keep the file.
 * @returns whether the store was written.
 */
export function updateHomeStore(mutator) {
  const store = readStore();
  if (mutator(store) === false) return false;
  writeStore(store);
  return true;
}

function todayKey(offset = 0) {
  const date = new Date(Date.now() + offset * 86400000);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function projectOf(header) {
  const cwd = typeof header.cwd === 'string' ? header.cwd : '';
  const name = cwd ? basename(cwd.replace(/\/+$/, '')) : '';
  return name || '未分组';
}

/**
 * Weighted split of one tree's work into the Timeline sidebar's segments:
 * finished, running, and everything still waiting. Blocked work counts as
 * waiting so the bar keeps the same three colours the dock uses.
 */
function measureParts(tasks) {
  const children = new Map();
  for (const task of tasks) {
    if (task.status === 'retired') continue;
    const key = task.parent ?? null;
    const rows = children.get(key);
    if (rows) rows.push(task); else children.set(key, [task]);
  }
  const visit = (id) => {
    const rows = children.get(id);
    if (!rows || rows.length === 0) return undefined;
    const values = rows.map((task) => ({
      task,
      value: visit(task.id) ?? {
        progress: task.status === 'done' ? 1 : (task.done?.[0] ?? 0) / (task.done?.[1] ?? 1),
        status: task.status,
      },
    }));
    const largest = Math.max(...rows.map((task) => task.timeShare || 1));
    const total = values.reduce((sum, { task }) => sum + (task.timeShare || 1) / largest, 0) || 1;
    let active = 0;
    let pending = 0;
    for (const { task, value } of values) {
      const share = ((task.timeShare || 1) / largest) / total;
      if (value.status === 'active') active += share * (1 - value.progress);
      else if (value.status !== 'done') pending += share * (1 - value.progress);
    }
    const states = values.map(({ value }) => value.status);
    const status = states.every((state) => state === 'done') ? 'done'
      : states.includes('active') ? 'active'
        : states.includes('blocked') ? 'blocked'
          : states.includes('paused') ? 'paused' : 'pending';
    const progress = status === 'done' ? 1
      : Math.min(0.9999, values.reduce((sum, { task, value }) => sum + (task.timeShare || 1) / largest * value.progress, 0) / total);
    const rest = Math.max(0, 1 - progress);
    const activeShare = active + pending > 0 ? active / (active + pending) : 0;
    return { progress, status, active: rest * activeShare, pending: rest * (1 - activeShare) };
  };
  return visit(null) ?? { progress: 0, status: 'pending', active: 0, pending: 1 };
}

function leafStats(tasks) {
  const parents = new Set(tasks.filter((task) => task.status !== 'retired').map((task) => task.parent));
  const leaves = tasks.filter((task) => task.status !== 'retired' && !parents.has(task.id));
  // `work` is the exact leaf fraction sum, so a project can normalise over all
  // of its leaves instead of averaging per-session percentages.
  const work = leaves.reduce((sum, task) => {
    if (task.status === 'done') return sum + 1;
    const [done, total] = task.done || [0, 1];
    return sum + (total > 0 ? Math.min(1, done / total) : 0);
  }, 0);
  return {
    done: leaves.filter((task) => task.status === 'done').length,
    total: leaves.length,
    work: Math.round(work * 1000) / 1000,
  };
}

function treeLeaves(tree, limit = 4) {
  const parents = new Set(tree.tasks.filter((task) => task.status !== 'retired').map((task) => task.parent));
  return tree.tasks
    .filter((task) => task.status !== 'retired' && !parents.has(task.id) && task.status !== 'pending')
    .slice(0, limit)
    .map((task) => ({ id: task.id, title: task.title, status: task.status }));
}

function treeMeasurement(tree) {
  if (!tree) return {
    tree: '', hasTree: false, baseProgress: null, baseParts: null,
    baseStatus: 'active', baseLeaves: null, tasks: null,
  };
  const parts = measureParts(tree.tasks);
  return {
    tree: tree.title,
    hasTree: true,
    baseProgress: Math.round(parts.progress * 1000) / 10,
    baseParts: {
      done: Math.round(parts.progress * 1000) / 10,
      active: Math.round(parts.active * 1000) / 10,
      pending: Math.round(parts.pending * 1000) / 10,
    },
    baseStatus: parts.status,
    baseLeaves: leafStats(tree.tasks),
    tasks: treeLeaves(tree),
  };
}

function pickTree(state) {
  // `values.timeline` is the projection's wire view; the recovery state wraps
  // the same shape under `view`. Accept both.
  const view = state && (state.view || state);
  const trees = Array.isArray(view?.trees) ? view.trees : [];
  if (trees.length === 0) return null;
  const active = trees.find((tree) => tree.id === view.activeTreeId);
  return active || trees[trees.length - 1];
}

/**
 * The board needs three projections per session: the task tree, the title, and
 * `sessionListMetadata` (blankness + last human prompt). `snapshot()` computes
 * only the keys it is given, so omitting the metadata key makes every
 * conversation without a Timeline tree invisible.
 */
const SNAPSHOT_KEYS = ['timeline', 'title', 'sessionListMetadata'];

function snapshotOf(ctx, record, liveSession = null) {
  const id = record.header?.id;
  if (!id) return null;
  try {
    const sessions = service(ctx, 'sessions');
    const live = liveSession || (sessions && typeof sessions.get === 'function' ? sessions.get(id) : undefined);
    const projections = service(ctx, 'sessionProjections');
    if (live && projections && typeof projections.snapshot === 'function') {
      const snap = projections.snapshot(live, SNAPSHOT_KEYS);
      if (snap?.values) return snap.values;
    }
  } catch { /* a live read can fail while the session is being replaced */ }
  try {
    const cache = service(ctx, 'sessionProjectionCache');
    if (cache && typeof cache.cachedSnapshot === 'function') {
      const snap = cache.cachedSnapshot(record.header, SNAPSHOT_KEYS);
      if (snap?.values) return snap.values;
    }
  } catch { /* no persisted cache for this session */ }
  return null;
}

function normalizeWorkspaces(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const item of value) {
    if (!item || typeof item.id !== 'string' || !item.id || typeof item.path !== 'string' || !item.path) continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const project = basename(item.path);
    const folders = Array.isArray(item.folders)
      ? item.folders.filter((folder) => typeof folder === 'string' && folder)
      : [];
    if (!folders.length) folders.push(item.path);
    const rawTitle = typeof item.title === 'string' && item.title ? item.title : item.id;
    const sessionIds = Array.isArray(item.sessionIds)
      ? item.sessionIds.filter((id) => typeof id === 'string' && id)
      : [];
    out.push({
      id: item.id,
      title: rawTitle === 'default-workspace' ? '默认工作区' : rawTitle,
      path: item.path,
      folders,
      sessionIds,
      // Always derive this from path: old home-scan files predate the field,
      // and a cached title/project must never change the todo key invariant.
      project,
    });
  }
  return out;
}

function workspaceDirectoryOf(registry, item) {
  if (typeof item?.path === 'string' && item.path) return item.path;
  const envId = item?.defaultEnvironmentId;
  if (envId !== undefined && envId !== null && registry && typeof registry.environments?.mainDirectory === 'function') {
    try {
      const dir = registry.environments.mainDirectory(envId);
      if (typeof dir === 'string' && dir) return dir;
    } catch { /* fall through: environment gone */ }
  }
  return '';
}

function workspaceTable(ctx) {
  const registry = service(ctx, 'workspaceRegistry');
  if (!registry || typeof registry.list !== 'function') return null;
  try {
    const rows = registry.list();
    if (!Array.isArray(rows)) return null;
    // DSH 0.4 removed Workspace.path: a workspace owns an environment and its
    // main directory is environments.mainDirectory(defaultEnvironmentId).
    // Copy the fields explicitly: spreading a Workspace entity drops the
    // prototype getters (`title`, ...).
    return normalizeWorkspaces(rows.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const folders = workspaceFoldersOf(registry, item);
      const path = workspaceDirectoryOf(registry, item) || folders[0] || '';
      return {
        id: item.id,
        title: item.title,
        path,
        folders,
        sessionIds: Array.isArray(item.sessionIds) ? item.sessionIds : [],
      };
    }));
  } catch {
    return null;
  }
}

/** Every directory of a Workspace's default environment; the first is the main one. */
function workspaceFoldersOf(registry, item) {
  const envId = item?.defaultEnvironmentId;
  if (envId !== undefined && envId !== null && registry && registry.environments && typeof registry.environments.get === 'function') {
    try {
      const env = registry.environments.get(envId);
      const folders = env && Array.isArray(env.resources)
        ? env.resources.map((resource) => resource && typeof resource.path === 'string' ? resource.path : '').filter(Boolean)
        : [];
      if (folders.length) return folders;
    } catch { /* environment removed; fall back to the main directory */ }
  }
  const single = workspaceDirectoryOf(registry, item);
  return single ? [single] : [];
}

function workspaceFor(workspaces, cwd, sessionId) {
  // Workspace membership wins: a Session in a secondary folder still belongs
  // to its Workspace even when the path is not under the main folder.
  if (typeof sessionId === 'string' && sessionId) {
    for (const item of workspaces) {
      if (Array.isArray(item.sessionIds) && item.sessionIds.includes(sessionId)) return item;
    }
  }
  if (typeof cwd !== 'string' || !cwd) return null;
  // Sessions and workspace roots can use either separator (Windows reports
  // `C:\...`); compare path segments instead of assuming `/`.
  const normalize = (value) => String(value).trim().replace(/[\\/]+$/, '') || '/';
  const fold = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
  const within = (child, parent) => {
    const c = fold(child);
    const p = fold(parent);
    if (c === p) return true;
    if (p === '/') return c.startsWith('/');
    if (!c.startsWith(p)) return false;
    const next = c[p.length];
    return next === '/' || next === '\\';
  };
  const directory = normalize(cwd);
  let best = null;
  let bestLength = -1;
  for (const item of workspaces) {
    const folders = Array.isArray(item.folders) && item.folders.length ? item.folders : (item.path ? [item.path] : []);
    for (const folder of folders) {
      const root = normalize(folder);
      if (within(directory, root) && root.length > bestLength) {
        best = item;
        bestLength = root.length;
      }
    }
  }
  return best;
}

/** Whether a previous row's log fingerprint is still the current listing's. */
function sameLogVersion(log, version) {
  if (!log || !version || !Number.isFinite(log.ms) || !Number.isFinite(version.ms)) return false;
  if (log.ms !== version.ms) return false;
  return !Number.isFinite(log.size) || !Number.isFinite(version.size) || log.size === version.size;
}

/**
 * Session ids the board can possibly show, taken from the sidebar's cached
 * list (a cold home scan waits for it to be warm). Passing ids to
 * sessionQuery.listSessions makes it stat just those logs instead of reading
 * every stored header and projection again. Returns null when the cached list
 * is unavailable, so the caller falls back to the full corpus read.
 */
async function recentSessionIds(ctx, now, signal) {
  try {
    const controller = service(ctx, 'sessionController');
    const listState = controller && controller.listState;
    if (!listState || typeof listState.list !== 'function') return null;
    // A list restored from the previous process has not seen sessions that
    // turned cold while the Host was down; fall back to the full corpus read
    // until its first refresh lands.
    const proto = Object.getPrototypeOf(listState);
    const mark = proto && proto[LIST_ACCEL_MARK];
    const stats = mark && typeof mark.stats === 'function' ? mark.stats() : null;
    if (stats && Number(stats.restored) > 0 && Number(stats.coldRefreshes) === 0) return null;
    const rows = await listState.list(signal);
    if (!Array.isArray(rows)) return null;
    const ids = [];
    for (const row of rows) {
      if (!row || typeof row.sessionId !== 'string' || !row.sessionId) continue;
      if (row.origin === 'subagent') continue;
      if (row.running !== true && !(Number(row.updatedAt) >= now - RECENT_MS)) continue;
      ids.push(row.sessionId);
    }
    return ids;
  } catch { return null; }
}

async function collectSessions(ctx, _prefs, signal, previous = null) {
  const query = service(ctx, 'sessionQuery');
  if (!query || typeof query.listSessions !== 'function') return [];
  const now = Date.now();
  // The sidebar list already holds every session id and its last activity.
  // Reuse it to narrow the corpus read to the handful of rows that can reach
  // the board; without it, fall back to the full list.
  const candidates = signal?.aborted ? null : await recentSessionIds(ctx, now, signal);
  let records = [];
  const t0 = Date.now();
  try {
    records = candidates === null
      ? await query.listSessions(signal)
      : await query.listSessions(signal, candidates);
  } catch (error) {
    // An aborted scan is not an empty corpus: report failure so the cache
    // keeps the previous rows instead of persisting a blank board.
    if (signal?.aborted) return null;
    throw error;
  }
  const listMs = Date.now() - t0;
  const previousRows = new Map();
  if (Array.isArray(previous)) {
    for (const row of previous) if (row && typeof row.id === 'string') previousRows.set(row.id, row);
  }
  const rows = [];
  const workspaces = normalizeWorkspaces(workspaceTable(ctx));
  let visited = 0;
  for (const record of records.slice(0, MAX_SCAN)) {
    // A cold corpus scan parses every stored header and Timeline. Yield every
    // batch so the /home route's 1.2s race can answer with a skeleton instead
    // of waiting behind a multi-second synchronous loop.
    if ((visited += 1) % 25 === 0) {
      if (signal?.aborted) return null;
      await new Promise((resolve) => setImmediate(resolve));
    }
    const header = record?.header;
    if (!header || header.origin === 'subagent') continue;
    const created = header.createdAt || 0;
    // A Session header carries no activity time. Creation age only bounds how
    // many projection reads a scan pays for; recency is decided below by the
    // last human prompt, so a conversation started weeks ago and used today
    // still reaches the board.
    if (created && now - created > MAX_AGE_MS) continue;
    const running = isRunning(ctx, header.id);
    const version = logVersionOf(header.id);
    // A log that has not grown for a week cannot be on the board; skip its
    // projection reads before snapshotOf. An unchanged log reuses the
    // previous scan's measured row, so a rescan reads only sessions that
    // actually changed instead of the whole recent corpus.
    if (!running && version && Number.isFinite(version.ms)) {
      if (now - version.ms > RECENT_MS) continue;
      const previousRow = previousRows.get(header.id);
      if (previousRow && sameLogVersion(previousRow.log, version)) {
        rows.push({ ...previousRow, running: false });
        continue;
      }
    }
    const values = snapshotOf(ctx, record);
    const tree = pickTree(values?.timeline);
    const meta = values && values.sessionListMetadata;
    const lastPrompt = meta && Number.isFinite(meta.lastPromptAt) ? meta.lastPromptAt : 0;
    const workspace = workspaceFor(workspaces, header.cwd, header.id);
    const project = workspace ? workspace.project : projectOf(header);
    const cwd = typeof header.cwd === 'string' ? header.cwd : '';
    const workspaceId = workspace ? workspace.id : '';
    const titled = typeof values?.title === 'string' && values.title.trim() ? values.title : '';
    // Version of the conversation as the owner can observe it: the log file's
    // own growth. A Timeline write, a plan edit or a re-measure is not output;
    // an appended event is. Falls back to the last human prompt on hosts where
    // the listing pass has not stat'ed this log yet.
    const log = logVersionOf(header.id) || { ms: lastPrompt };
    const active = Math.max(log.ms || 0, lastPrompt);
    if (!tree) {
      // No Timeline tree: a recent conversation is still work and still shown,
      // without a bar, so the board follows every chat instead of only the ones
      // that recorded a task tree.
      if (meta && meta.blank === true) continue;
      if (!active || now - active > RECENT_MS) continue;
      rows.push({
        id: header.id,
        title: titled || '新对话',
        ...treeMeasurement(null),
        phase: running ? 'running' : 'finished',
        project,
        cwd,
        workspaceId,
        log,
        running,
        updatedAt: active,
      });
      continue;
    }
    const last = Math.max(tree.createdAt || 0, lastPrompt, active, ...tree.tasks.map((task) => task.updatedAt || 0));
    if (now - last > RECENT_MS) continue;
    rows.push({
      id: header.id,
      title: titled || tree.title,
      ...treeMeasurement(tree),
      phase: running ? 'running' : 'finished',
      project,
      cwd,
      workspaceId,
      log,
      running,
      updatedAt: last,
    });
  }
  // The scan is the data source, not the board. Dropping rows here used to
  // throw away a conversation the moment it finished: a project with a few
  // unfinished rows already filled its slots (finished work sorted last), so
  // the board never received the finished-but-unread conversation the owner
  // was waiting to see. Keep every recent row and let the board cap what it
  // displays, once it knows which rows are unread or running.
  rows.sort((a, b) => b.updatedAt - a.updatedAt);
  const keep = rows;
  // listSessions already enumerated the corpus. Only a selected row whose
  // header memo has no size needs an individual stat, and only the newest
  // rows can ever reach the board.
  const persistence = service(ctx, 'sessionPersistence');
  if (persistence && typeof persistence.stat === 'function') {
    await Promise.all(keep.filter((row) => !Number.isFinite(row.log.size)).slice(0, MAX_TOTAL).map(async (row) => {
      if (signal?.aborted) return;
      try {
        const entry = await persistence.stat(row.id);
        if (entry && Number.isFinite(entry.sizeBytes)) row.log = { ...row.log, size: entry.sizeBytes };
      } catch { /* timestamp fallback remains usable */ }
    }));
  }
  if (signal?.aborted) return null;
  if (listMs > 200) note(`listSessions ${listMs}ms for ${records.length} records, measure ${Date.now() - t0 - listMs}ms`);
  return keep;
}

/**
 * Trim the rows the board will draw, not the rows it collected. Input is
 * already ranked (finished-and-unread first, then running, then the rest), so
 * the cap drops the tail instead of whichever conversation the corpus scan
 * happened to visit first.
 * @param rows - ranked board candidates.
 * @returns at most {@link MAX_PER_PROJECT} rows per workspace and
 *   {@link MAX_TOTAL} rows overall, in rank order.
 */
function capBoardRows(rows) {
  const perProject = new Map();
  const kept = [];
  for (const row of rows) {
    const used = perProject.get(row.project) || 0;
    if (used >= MAX_PER_PROJECT) continue;
    perProject.set(row.project, used + 1);
    kept.push(row);
    if (kept.length >= MAX_TOTAL) break;
  }
  return kept;
}

function projectProgress(todos, sessions, project, bucket) {
  const list = Object.hasOwn(todos.projects, project) ? todos.projects[project] : [];
  const done = list.filter((item) => item.done).length;
  // The group header describes the sessions the board actually shows (unread
  // or running). A finished-and-read conversation is history: one leftover
  // leaf in it used to hold today's header below 100% forever. Manual todos
  // belong to the project panel and its own ring, so they never dilute this
  // number either.
  // Callers that already grouped rows pass the project's bucket; a direct
  // caller keeps the full scan and the original filter.
  const candidates = bucket || sessions.filter((row) => row.project === project);
  const scoped = candidates.filter((row) => row.unread === true || row.running === true);
  const treeRows = scoped.filter((row) => row.hasTree !== false);
  const leafWork = treeRows.reduce((sum, row) => sum + ((row.leaves && row.leaves.work) || 0), 0);
  const leafTotal = treeRows.reduce((sum, row) => sum + ((row.leaves && row.leaves.total) || 0), 0);
  // Normalised by every leaf — not an average of per-session percentages.
  const ratio = leafTotal > 0 ? leafWork / leafTotal : null;
  const avg = (key) => (treeRows.length
    ? treeRows.reduce((sum, row) => sum + ((row.parts && row.parts[key]) || 0), 0) / treeRows.length
    : 0);
  const parts = treeRows.length
    ? { done: avg('done'), active: avg('active'), pending: avg('pending') }
    : { done: 0, active: 0, pending: 100 };
  return {
    project,
    percent: ratio === null ? 0 : Math.round(ratio * 100),
    // 0 means the board has nothing measured to show; the client prints
    // 「无任务树」 instead of a misleading 0%.
    treeSessions: treeRows.length,
    boardSessions: scoped.length,
    todosDone: done,
    todosTotal: list.length,
    sessions: scoped.length,
    parts: {
      done: Math.round(parts.done * 10) / 10,
      active: Math.round(parts.active * 10) / 10,
      pending: Math.round(parts.pending * 10) / 10,
    },
  };
}

/**
 * Observe every row the scan measured: a generation that was running last scan
 * and is not running now just finished, and that moment is what the board uses
 * to rank finished-but-unread work. Only transitions are written, so a quiet
 * corpus never rewrites the store.
 */
function observeTurns(store, rows, now = Date.now()) {
  const turns = store.turns || (store.turns = {});
  let changed = false;
  for (const row of rows) {
    if (!row || typeof row.id !== 'string') continue;
    const current = turns[row.id];
    if (row.running === true) {
      if (!current || current.running !== true) {
        turns[row.id] = { running: true, finishedAt: null, at: now };
        changed = true;
      }
      continue;
    }
    if (current && current.running === true) {
      turns[row.id] = { running: false, finishedAt: now, at: now };
      changed = true;
    }
  }
  if (!changed) return false;
  const entries = Object.entries(turns);
  if (entries.length > TURN_LIMIT) {
    entries.sort((a, b) => (Number(a[1] && a[1].at) || 0) - (Number(b[1] && b[1].at) || 0));
    const kept = {};
    for (const [id, value] of entries.slice(entries.length - TURN_LIMIT)) {
      Object.defineProperty(kept, id, { value, enumerable: true, writable: true, configurable: true });
    }
    store.turns = kept;
  }
  return true;
}

async function scanSessions(ctx, signal, previous = null) {
  const rows = await collectSessions(ctx, undefined, signal, previous);
  if (!Array.isArray(rows)) return null;
  try {
    // Re-read after the await: a todo write during the multi-second scan must
    // not be clobbered by the turn observation's whole-store rewrite.
    const store = readStore();
    if (observeTurns(store, rows)) writeStore(store);
  } catch (error) {
    note(`turn observation failed: ${(error && error.message) || error}`);
  }
  return { rows, workspaces: normalizeWorkspaces(workspaceTable(ctx)) };
}

/** Is an Agent currently working this Session? Cold Sessions never are. */
function isRunning(ctx, id) {
  return agentRunning(service(ctx, 'agents'), id);
}

/** The same question against an already-resolved agent registry. */
function agentRunning(agents, id) {
  try {
    const agent = agents && typeof agents.get === 'function' ? agents.get(id) : undefined;
    return agent?.status === 'running';
  } catch {
    return false;
  }
}

/** Normalise the version a client acknowledges; legacy numbers are ms-only. */
function readCursorOf(body) {
  const version = body && typeof body.version === 'object' && body.version ? body.version : null;
  const ms = Number(version ? version.ms : body?.updatedAt);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const size = Number(version && version.size);
  return Number.isFinite(size) && size >= 0 ? { ms, size } : { ms };
}

/**
 * v2 board rank (ascending): finished-and-unread first, newest finish first;
 * then anything an Agent is generating, newest output first; then the rest.
 * Ranks are dense and stable — the sort has an id tiebreak and the index
 * becomes the rank, so the client only ever compares numbers.
 */
function rankRows(rows) {
  const bucketOf = (row) => (row.phase === 'running' ? 1 : row.unread ? 0 : 2);
  const stampOf = (row) => {
    const logMs = Number.isFinite(row.log && row.log.ms) ? row.log.ms : 0;
    if (row.phase !== 'running' && row.unread && Number.isFinite(row.finishedAt)) return row.finishedAt;
    return logMs || row.updatedAt || 0;
  };
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const left = bucketOf(a.row);
      const right = bucketOf(b.row);
      if (left !== right) return left - right;
      const byStamp = stampOf(b.row) - stampOf(a.row);
      if (byStamp !== 0) return byStamp;
      const byId = String(a.row.id ?? '').localeCompare(String(b.row.id ?? ''));
      return byId !== 0 ? byId : a.index - b.index;
    })
    .map(({ row }, index) => ({ ...row, rank: index }));
}

/** Measured rows with v2 fields and owner state folded in, before the filter. */
function shapeRows(rows, store) {
  const read = store.read || {};
  const turns = store.turns || {};
  const out = [];
  for (const row of rows) {
    const log = row.log || { ms: row.updatedAt || 0 };
    const unread = logIsNewer(log, read[row.id]);
    const running = row.running === true;
    const baseLeaves = row.baseLeaves || null;
    // Scan caches from before v2 have no `hasTree`; a non-empty `tree` is the
    // same measurement they carried, and they always filled `baseProgress`.
    const hasTree = typeof row.hasTree === 'boolean'
      ? row.hasTree
      : Boolean(row.tree) || (row.baseProgress !== null && row.baseProgress !== undefined);
    const observed = turns[row.id];
    const finishedAt = running
      ? null
      : (observed && Number.isFinite(observed.finishedAt)
        ? observed.finishedAt
        : (Number.isFinite(log.ms) && log.ms > 0 ? log.ms : null));
    // `progress` keeps its pre-v2 meaning (null = no task tree), so an old
    // client still hides the bar; `percent` is what v2 clients draw.
    const progress = row.baseProgress === undefined ? row.progress : row.baseProgress;
    out.push({
      ...row,
      status: row.baseStatus || row.status || 'running',
      closed: row.baseStatus === 'done',
      hasTree,
      phase: running ? 'running' : 'finished',
      finishedAt,
      unread,
      log,
      progress,
      percent: Number.isFinite(progress) ? Math.round(progress) : (running ? 0 : 100),
      parts: row.baseParts === undefined ? row.parts : row.baseParts,
      leaves: baseLeaves,
    });
  }
  return rankRows(out);
}

/**
 * One-time upgrade to read cursors. Everything already on the board was read
 * under the old rules (or is stale noise the owner asked to stop seeing), so
 * the first snapshot after the upgrade stamps every current version as read:
 * the board starts empty and only new output brings a conversation back.
 */
function migrateReadCursors(store, rows) {
  if (store.schema >= READ_SCHEMA) return false;
  store.read = store.read || {};
  for (const row of rows) {
    if (!row || typeof row.id !== 'string') continue;
    // A cursor written before the migration (an explicit "mark read") wins:
    // stamping it again would resurrect output the owner already dismissed.
    if (store.read[row.id]) continue;
    store.read[row.id] = row.log || { ms: row.updatedAt || 0 };
  }
  store.schema = READ_SCHEMA;
  store.seen = {};
  store.finished = {};
  return true;
}

/** Cheap half: todos, per-project numbers and the default project. */
function composeSnapshot(ctx, scan, store = readStore()) {
  // The registry is cheap and authoritative. Read it for every snapshot so a
  // newly registered empty workspace appears without waiting for a session
  // scan. Only an unavailable service falls back to the old scan cache.
  const live = workspaceTable(ctx);
  const workspaceList = live === null ? normalizeWorkspaces(scan.workspaces) : live;
  // Project percentages describe all measured work, so they are computed from
  // the whole scan — not from the unread subset the board renders.
  // Concurrent /home requests can each overlay the same live Agent before any
  // of them appends; the response must still contain one row per Session. Keep
  // the freshest copy when duplicates disagree.
  const uniqueRows = new Map();
  for (const row of scan.rows) {
    if (!row || typeof row.id !== 'string') continue;
    const previous = uniqueRows.get(row.id);
    const stamp = Number(row.log && row.log.ms) || 0;
    const previousStamp = Number(previous && previous.log && previous.log.ms) || 0;
    if (!previous || stamp >= previousStamp) uniqueRows.set(row.id, row);
  }
  const measured = shapeRows([...uniqueRows.values()], store).map((row) => {
    const workspace = workspaceFor(workspaceList, row.cwd, row.id);
    return {
      ...row,
      // A session may run in a workspace subdirectory. Its board project is
      // still the registered workspace, not basename(that nested cwd).
      project: workspace ? workspace.project : projectOf(row),
      workspaceId: workspace ? workspace.id : '',
    };
  });
  const sessions = capBoardRows(measured.filter((row) => row.unread || row.running === true));
  const workspaceProjects = workspaceList.map((item) => item.project).filter(Boolean);
  const legacyProjects = [...new Set([
    ...Object.keys(store.projects),
    ...measured.map((row) => row.project),
  ])].filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh'));
  const projects = [...new Set([...workspaceProjects, ...legacyProjects])];
  const current = store.prefs.defaultProject && projects.includes(store.prefs.defaultProject)
    ? store.prefs.defaultProject
    : workspaceProjects[0] || legacyProjects[0] || '未分组';
  // One grouping pass replaces one full scan per project per request.
  const rowsByProject = new Map();
  for (const row of measured) {
    if (!row.project) continue;
    const bucket = rowsByProject.get(row.project);
    if (bucket) bucket.push(row); else rowsByProject.set(row.project, [row]);
  }
  const workspaceByProject = new Map();
  for (const item of workspaceList) {
    if (item && item.project && !workspaceByProject.has(item.project)) workspaceByProject.set(item.project, item);
  }
  const projectsInfo = projects.map((name) => {
    const info = projectProgress(store, measured, name, rowsByProject.get(name));
    const meta = workspaceByProject.get(name);
    return meta ? { ...info, title: meta.title, folders: meta.folders, workspaceId: meta.id } : info;
  });
  const progress = projectsInfo[projects.indexOf(current)]
    ?? projectProgress(store, measured, current, rowsByProject.get(current));
  const snapshot = {
    ok: true,
    workspaces: workspaceList,
    today: todayKey(),
    sessions,
    todos: { personal: store.personal, projects: store.projects, streams: store.streams || {} },
    prefs: { ...store.prefs, defaultProject: current },
    projects,
    projectsInfo,
    progress,
  };
  // A content revision lets the board ignore polls that changed nothing.
  // updatedAt is a request clock for stale-response ordering, so it cannot
  // double as the identity of the content. cyrb53 (64-bit) is enough here and
  // keeps this module's in-memory test harness free of crypto imports.
  const baseJson = JSON.stringify(snapshot);
  snapshot.rev = contentRev(baseJson);
  snapshot.updatedAt = Date.now();
  // The serialized base is reused by the route: appending the request-only
  // fields cannot change rev, so the snapshot is stringified once per GET.
  Object.defineProperty(snapshot, SNAPSHOT_BASE_JSON, { value: baseJson, enumerable: false, configurable: true });
  return snapshot;
}

const SNAPSHOT_BASE_JSON = Symbol('fairy-snapshot-base-json');
const SNAPSHOT_ROUTE_TEXT = Symbol('fairy-snapshot-route-text');

/** Stable 64-bit content fingerprint (cyrb53) with the byte length appended. */
function contentRev(text) {
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + '-' + text.length.toString(36);
}

function scanFile() {
  return join(dirname(storageFile()), 'home-scan.json');
}

/** The last good scan survives a restart, so the first paint is never empty. */
function readScanFile() {
  try {
    const raw = JSON.parse(readFileSync(scanFile(), 'utf8'));
    if (!raw || raw.v !== SCAN_SCHEMA || !Array.isArray(raw.rows) || !Array.isArray(raw.workspaces)) return null;
    return { at: Number(raw.at) || 0, rows: raw.rows, workspaces: normalizeWorkspaces(raw.workspaces) };
  } catch {
    return null;
  }
}

function writeScanFile(scan) {
  try {
    const file = scanFile();
    mkdirSync(dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify({ v: SCAN_SCHEMA, at: scan.at, rows: scan.rows, workspaces: scan.workspaces }));
    renameSync(temp, file);
  } catch (error) {
    note(`scan cache write failed: ${(error && error.message) || error}`);
  }
}

let scanCache = null;
let scanInflight = null;
let lastScanFailedAt = 0;

/**
 * Has the sidebar's cold list finished its first scan? Its cache reports
 * `coldAgeMs: null` until rows exist, which is the signal a cold home scan
 * needs: start once the shell's own corpus read is done instead of guessing
 * a fixed delay.
 */
function listScanReady(ctx) {
  try {
    const controller = service(ctx, 'sessionController');
    const listState = controller && controller.listState;
    const proto = listState && Object.getPrototypeOf(listState);
    const mark = proto && proto[LIST_ACCEL_MARK];
    const stats = mark && typeof mark.stats === 'function' ? mark.stats() : null;
    return Boolean(stats && stats.coldAgeMs !== null);
  } catch {
    return false;
  }
}

/** Wait for the sidebar list's first scan, bounded by the cold-start ceiling. */
function waitForListScan(ctx) {
  const deadline = Date.now() + COLD_SCAN_DELAY_MS;
  return new Promise((resolve) => {
    const check = () => {
      if (listScanReady(ctx) || Date.now() >= deadline) { resolve(); return; }
      const timer = setTimeout(check, COLD_SCAN_READY_POLL_MS);
      timer.unref?.();
    };
    const first = setTimeout(check, COLD_SCAN_READY_POLL_MS);
    first.unref?.();
  });
}

/**
 * The session scan is the only expensive part of the board: it reads every
 * stored header and re-measures every Timeline tree. Todos, per-project
 * numbers and prefs are cheap and are recomputed on every request, so a
 * checkbox toggle or a new node answers instantly instead of re-scanning the
 * corpus.
 *
 * The scan itself is stale-while-revalidate: a request never waits for a
 * refresh once a good scan exists, and a slow scan can never hold the route
 * (it is aborted and the previous rows are served).
 */
function kickScan(ctx) {
  if (scanInflight !== null) return scanInflight;
  // The last good scan survives a restart (written by the previous process),
  // so load it before deciding this is a cold scan: the warm-up can then
  // reuse unchanged rows instead of re-measuring every Session's Timeline.
  if (scanCache === null) scanCache = readScanFile();
  const controller = new AbortController();
  const startedAt = Date.now();
  const cold = scanCache === null;
  // Rows from the current cache let the rescan skip sessions whose log has
  // not changed since they were measured.
  const previous = scanCache !== null && Array.isArray(scanCache.rows) ? scanCache.rows : null;
  // The snapshot budget starts with the scan, not with the cold-start delay:
  // arming it first silently shortened a delayed scan by COLD_SCAN_DELAY_MS.
  const start = () => {
    const timer = setTimeout(() => controller.abort(), SNAPSHOT_TIMEOUT_MS);
    // A background scan must not keep a short-lived process alive.
    timer.unref?.();
    return runScan(ctx, controller, timer, startedAt, previous);
  };
  const started = cold ? waitForListScan(ctx).then(start) : start();
  scanInflight = started.finally(() => { scanInflight = null; });
  return scanInflight;
}

/**
 * Run one session scan and publish it as the current board.
 * @param ctx - plugin context.
 * @param controller - aborts a scan that overruns the snapshot budget.
 * @param timer - abort timer already armed by {@link kickScan}.
 * @param startedAt - start of the whole attempt, for the cost note.
 * @returns the published scan, or null when nothing usable was produced.
 */
function runScan(ctx, controller, timer, startedAt, previous = null) {
  return scanSessions(ctx, controller.signal, previous)
    .then((scan) => {
      if (!scan) { lastScanFailedAt = Date.now(); return null; }
      lastScanFailedAt = 0;
      const cost = Date.now() - startedAt;
      if (cost > 1_500) note(`home scan took ${cost}ms v4`);
      scanCache = { at: Date.now(), rows: scan.rows, workspaces: scan.workspaces };
      writeScanFile(scanCache);
      return scanCache;
    })
    .catch((error) => {
      lastScanFailedAt = Date.now();
      note(`home scan failed: ${(error && error.name) || 'error'}`);
      return null;
    })
    .finally(() => {
      clearTimeout(timer);
    });
}

/**
 * Refresh only the volatile `running` flag on cached rows. A full scan walks
 * every Session header and Timeline tree; running state is a cheap registry
 * lookup per id, so the 30-minute scan cache never has to become a 5-second
 * corpus scan just to notice that an Agent stopped.
 */
function refreshRunning(ctx, scan) {
  const rows = scan && Array.isArray(scan.rows) ? scan.rows : null;
  if (!rows) return scan;
  // One registry lookup per request, not one per row: /home is polled by every
  // open tab and the board can hold a thousand rows.
  const agents = service(ctx, 'agents');
  for (const row of rows) {
    if (!row || typeof row.id !== 'string') continue;
    row.running = agentRunning(agents, row.id);
  }
  return scan;
}

async function currentScan(ctx) {
  if (scanCache === null) scanCache = readScanFile();
  const now = Date.now();
  if (scanCache !== null && now - scanCache.at < SCAN_TTL_MS) return refreshRunning(ctx, scanCache);
  if (scanCache !== null) {
    // Serve the rows we have and refresh behind the request; the volatile
    // running flags are refreshed on every request without a corpus scan.
    refreshRunning(ctx, scanCache);
    kickScan(ctx);
    return scanCache;
  }
  // Never block the route on a cold scan: give it a short head start, then
  // answer with what we have and let the client retry.
  const started = kickScan(ctx);
  await Promise.race([started, new Promise((resolve) => setTimeout(resolve, 1200))]);
  return scanCache || { at: 0, rows: [], workspaces: [] };
}

/**
 * Overlay Sessions that exist live but are missing from the cached scan. A new
 * conversation can be created and finish inside the 30-minute scan window; the
 * board must still show it (running or unread) instead of waiting for the next
 * full corpus scan. Only live Agents are considered, so this is a handful of
 * rows, not the corpus.
 */
function firstPromptOf(session) {
  // No readable event stream (an older host or a stubbed Agent) is not
  // evidence of a blank conversation: keep the row and use the fallback title.
  if (typeof session?.snapshotEvents !== 'function') return { blank: false, text: '' };
  try {
    const events = session.snapshotEvents();
    for (const event of events) {
      if (!event || event.type !== 'user/message') continue;
      const content = Array.isArray(event.data?.content) ? event.data.content : [];
      const text = content
        .map((part) => (part && part.type === 'text' ? String(part.text || '') : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      // Workspace instructions are also `user/message`; the reminder envelope
      // starts with `<` and must not become the row title.
      if (!text || text.startsWith('<')) continue;
      return { blank: false, text: text.slice(0, 24) };
    }
  } catch { /* a session without a readable log keeps the fallback */ }
  return { blank: true, text: '' };
}

async function overlayLiveSessions(ctx, scan) {
  const rows = scan && Array.isArray(scan.rows) ? scan.rows : null;
  if (!rows) return;
  const agents = service(ctx, 'agents');
  if (!agents || typeof agents.list !== 'function') return;
  let live = [];
  try { live = agents.list(); } catch { return; }
  if (!Array.isArray(live) || live.length === 0) return;
  const byId = new Map(rows.map((row) => [row && row.id, row]));
  const workspaces = normalizeWorkspaces(workspaceTable(ctx));
  const persistence = service(ctx, 'sessionPersistence');
  const now = Date.now();
  const update = async (agent) => {
    const id = agent && agent.id;
    if (typeof id !== 'string' || !id) return;
    const header = (agent.session && agent.session.header) || {};
    if (header.origin === 'subagent') return;
    const running = isRunning(ctx, id);
    const existing = byId.get(id);
    const recent = Number.isFinite(header.createdAt) && now - header.createdAt < NEW_SESSION_MS;
    if (!existing && !running && !recent) return;
    // A conversation opened but never prompted is not work. It used to reach
    // the board as 「未命名会话」 because only the corpus scan knew about
    // `blank`; the first human prompt is both the blank test and the best
    // title before the title service commits one.
    const values = snapshotOf(ctx, { header: { ...header, id } }, agent.session);
    if (values?.sessionListMetadata?.blank === true) return;
    const prompt = existing || values?.title ? { blank: false, text: '' } : firstPromptOf(agent.session);
    if (prompt.blank) return;
    // A finished row's log cannot grow, so its cached size stays authoritative.
    // Only a running Agent needs a fresh stat; this removes one disk read per
    // idle live row on every /home poll.
    let size = !running && Number.isFinite(existing?.log?.size) ? existing.log.size : undefined;
    if (!Number.isFinite(size)) {
      try {
        const snap = persistence && typeof persistence.stat === 'function' ? await persistence.stat(id) : null;
        if (snap && Number.isFinite(snap.sizeBytes)) size = snap.sizeBytes;
      } catch { /* timestamp-only row is still visible while running */ }
    }
    const known = logVersionOf(id);
    const previousLog = existing?.log;
    const measured = known || previousLog;
    const log = Number.isFinite(size)
      ? { ms: measured?.size === size ? measured.ms : now, size }
      : measured || { ms: now };
    const workspace = workspaceFor(workspaces, header.cwd, id);
    let title = typeof values?.title === 'string' ? values.title.trim() : '';
    try {
      const titles = service(ctx, 'sessionTitle');
      const fold = titles && typeof titles.get === 'function' ? titles.get(agent.session) : null;
      if (!title && fold && typeof fold.title === 'string') title = fold.title.trim();
    } catch { /* the id remains a usable fallback */ }
    const row = {
      ...existing,
      ...(values && Object.hasOwn(values, 'timeline')
        ? treeMeasurement(pickTree(values.timeline)) : !existing ? treeMeasurement(null) : {}),
      id,
      // Until the title service folds a real title, the first prompt is the
      // honest label. 「未命名会话」 made a just-opened chat look like a
      // duplicate the owner never created.
      title: title || existing?.title || prompt.text || '新对话',
      phase: running ? 'running' : 'finished',
      project: workspace ? workspace.project : projectOf(header),
      cwd: typeof header.cwd === 'string' ? header.cwd : '',
      workspaceId: workspace ? workspace.id : '',
      log,
      running,
      updatedAt: Math.max(Number(log.ms) || 0, Number(header.createdAt) || 0, Number(existing?.updatedAt) || 0),
    };
    // Another /home can finish the same stat while this one is awaiting it.
    // Replace in place instead of appending another copy to the shared scan.
    const current = rows.find((item) => item.id === id);
    if (current && Number(current.log?.ms) > Number(row.log.ms)) return;
    if (current) Object.assign(current, row);
    else rows.push(row);
  };
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(8, live.length) }, async () => {
    while (index < live.length) await update(live[index++]);
  }));
}

/**
 * The board may keep serving the last good scan, but it must say when that
 * snapshot is no longer trustworthy: two TTLs old, or a scan failed after it.
 */
function scanStale() {
  if (scanCache === null) return false;
  const age = Date.now() - scanCache.at;
  return age > SCAN_TTL_MS * 2 || lastScanFailedAt > scanCache.at;
}

async function snapshot(ctx) {
  // Migration lives on the request path, not inside `composeSnapshot`: the pure
  // function is what tests and one-off callers use, and it must never write the
  // owner's store as a side effect.
  const scan = await currentScan(ctx);
  await overlayLiveSessions(ctx, scan);
  // All asynchronous work finishes before reading owner state: a GET that
  // awaited a stat must include a todo/seen write made during that wait.
  const store = readStore();
  const turnsChanged = observeTurns(store, scan.rows);
  if ((scan.at && migrateReadCursors(store, scan.rows)) || turnsChanged) {
    try { writeStore(store); } catch { /* a failed migration write is retried next request */ }
  }
  const data = composeSnapshot(ctx, scan, store);
  data.pending = !scan.at;
  data.stale = scanStale();
  data.scanAt = Number(scan && scan.at) || 0;
  const base = data[SNAPSHOT_BASE_JSON];
  if (typeof base === 'string' && base.endsWith('}')) {
    const text = base.slice(0, -1)
      + ',"rev":' + JSON.stringify(data.rev)
      + ',"updatedAt":' + JSON.stringify(data.updatedAt)
      + ',"pending":' + JSON.stringify(data.pending)
      + ',"stale":' + JSON.stringify(data.stale)
      + ',"scanAt":' + JSON.stringify(data.scanAt) + '}';
    Object.defineProperty(data, SNAPSHOT_ROUTE_TEXT, { value: text, enumerable: false, configurable: true });
  }
  return data;
}

function fail(res, code, message) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ ok: false, error: message }));
}

// The Feishu task bridge owns the remote half of a task checkbox. It is
// registered from the bridge itself: this module already owns the store and
// the bridge imports it, so a hook keeps the dependency one-way.
let taskToggleWriter = null;

/** Register (or clear) the remote writer used when a Feishu task is toggled. */
export function setTaskToggleWriter(writer) {
  taskToggleWriter = typeof writer === 'function' ? writer : null;
}

function mutate(body, workspaces = []) {
  const store = readStore();
  const op = typeof body?.op === 'string' ? body.op : '';
  const scope = body?.scope === 'project' ? 'project' : 'personal';
  const knownProjects = new Set([
    ...workspaces.map((item) => item.project),
    ...Object.keys(store.projects),
  ]);
  const preferred = store.prefs.defaultProject && knownProjects.has(store.prefs.defaultProject)
    ? store.prefs.defaultProject
    : workspaces[0]?.project || store.prefs.defaultProject || '未分组';
  const project = typeof body?.project === 'string' && body.project ? body.project.slice(0, 80) : preferred;
  // Who is writing. Only the chat tool passes 'agent'; every UI path (and every
  // older client) sends nothing and keeps the owner's `user` value.
  const origin = body?.origin === 'agent' ? 'agent' : 'user';
  const ensureProjectList = (name) => {
    if (!Object.hasOwn(store.projects, name)) {
      Object.defineProperty(store.projects, name, {
        value: [], enumerable: true, writable: true, configurable: true,
      });
    }
    return store.projects[name];
  };
  const listOf = () => {
    if (scope === 'personal') return store.personal;
    return ensureProjectList(project);
  };
  if (scope === 'project' && (op === 'add' || op === 'batch') && !knownProjects.has(project)) {
    // Do not create a phantom project from a stale title/id or a typo. Legacy
    // todo keys remain valid even after their workspace leaves the registry.
    return 'unknown project';
  }
  // Calendar-owned personal rows (imported events, `cal:` ids) may be ticked
  // locally: sync keeps that flag and never pushes a done imported event, so
  // the user can clear the past without touching the real calendar. Their text,
  // date and deletion still belong to the calendar. A reminder created in Fairy
  // has no calendar owner and stays fully editable.
  if (scope === 'personal' && ['remove', 'edit', 'due', 'move'].includes(op)) {
    const owned = store.personal.find((row) => row.id === body?.id);
    if (owned && (owned.imported === true || String(owned.id || '').startsWith('cal:')
      || String(owned.id || '').startsWith('task:'))) {
      return 'calendar-owned todo';
    }
  }
  /** Resolve the pipeline a new item lands in; unknown names fall back to ''. */
  const streamOf = () => {
    if (scope !== 'project') return '';
    const name = typeof body?.stream === 'string' ? body.stream.trim().slice(0, 40) : '';
    if (!name) return '';
    return streamsOf(store, project).some((row) => row.name === name) ? name : '';
  };
  if (op === 'add') {
    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 200) : '';
    if (!text) return 'empty todo';
    const due = typeof body?.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.due) ? body.due : '';
    const now = Date.now();
    listOf().push({
      id: randomUUID(), text, done: false, due, stream: streamOf(), order: Date.now(), origin, createdAt: now, updatedAt: now,
    });
  } else if (op === 'batch') {
    // One write for a whole plan: pasting N nodes must not cost N round trips.
    const items = Array.isArray(body?.items) ? body.items.slice(0, 200) : [];
    const list = listOf();
    const stream = streamOf();
    let added = 0;
    for (const item of items) {
      const text = typeof item?.text === 'string' ? item.text.trim().slice(0, 200) : '';
      if (!text) continue;
      const due = typeof item?.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.due) ? item.due : '';
      const now = Date.now();
      list.push({
        id: randomUUID(), text, done: false, due, stream, order: now + added, origin, createdAt: now, updatedAt: now,
      });
      added += 1;
    }
    if (!added) return 'empty batch';
  } else if (op === 'toggle') {
    const item = listOf().find((row) => row.id === body?.id);
    if (!item) return 'todo not found';
    item.done = body?.done === true;
    item.updatedAt = Date.now();
  } else if (op === 'remove') {
    const list = listOf();
    const index = list.findIndex((row) => row.id === body?.id);
    if (index >= 0) {
      store.deleted = store.deleted || {};
      store.deleted[list[index].id] = Date.now();
      list.splice(index, 1);
    }
  } else if (op === 'markAll') {
    const items = Array.isArray(body?.items) ? body.items : [];
    if (items.length > 2000) return 'too many read cursors';
    const cursors = items.map((item) => ({
      id: typeof item?.sessionId === 'string' ? item.sessionId : '',
      version: readCursorOf(item),
    }));
    if (cursors.some((item) => !item.id || !item.version)) return 'missing version';
    store.read = store.read || {};
    let changed = false;
    for (const { id, version } of cursors) {
      const next = laterCursor(store.read[id], version);
      if (next !== store.read[id]) { store.read[id] = next; changed = true; }
    }
    if (!changed) return '';
  } else if (op === 'finish' || op === 'seen') {
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
    if (!sessionId) return 'missing session';
    // Both operations mean the same thing now: "I have seen everything this
    // conversation produced up to here". The cursor is the log version the
    // client rendered, never the request's arrival time — an output that lands
    // while the POST is in flight must stay unread.
    const cursor = readCursorOf(body);
    if (!cursor) return 'missing version';
    store.read = store.read || {};
    const next = laterCursor(store.read[sessionId], cursor);
    if (next === store.read[sessionId]) return '';
    store.read[sessionId] = next;
  } else if (op === 'due') {
    const item = listOf().find((row) => row.id === body?.id);
    if (!item) return 'todo not found';
    const due = typeof body?.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.due) ? body.due : '';
    item.due = due;
    item.updatedAt = Date.now();
  } else if (op === 'edit') {
    const item = listOf().find((row) => row.id === body?.id);
    if (!item) return 'todo not found';
    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 200) : '';
    if (text) { item.text = text; item.updatedAt = Date.now(); }
  } else if (op === 'stream-add') {
    if (scope !== 'project') return 'streams are project-only';
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
    if (!name) return 'empty stream';
    const list = streamsOf(store, project);
    if (list.some((row) => row.name === name)) return 'stream exists';
    list.push({
      id: randomUUID(),
      name,
      color: STREAM_COLORS.includes(body?.color) ? body.color : STREAM_COLORS[list.length % STREAM_COLORS.length],
      order: list.length,
    });
  } else if (op === 'stream-rename') {
    if (scope !== 'project') return 'streams are project-only';
    const from = typeof body?.from === 'string' ? body.from.trim().slice(0, 40) : '';
    const to = typeof body?.to === 'string' ? body.to.trim().slice(0, 40) : '';
    if (!from || !to) return 'empty stream';
    const row = streamsOf(store, project).find((entry) => entry.name === from);
    if (!row) return 'stream not found';
    if (streamsOf(store, project).some((entry) => entry.name === to)) return 'stream exists';
    row.name = to;
    for (const item of listOf()) {
      if (item.stream === from) { item.stream = to; item.updatedAt = Date.now(); }
    }
  } else if (op === 'stream-remove') {
    if (scope !== 'project') return 'streams are project-only';
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
    if (!name) return 'empty stream';
    const list = streamsOf(store, project);
    const index = list.findIndex((entry) => entry.name === name);
    if (index < 0) return 'stream not found';
    list.splice(index, 1);
    // The items outlive the lane: they fall back to 未归类 instead of vanishing
    // with the pipeline the owner only meant to tidy up.
    for (const item of listOf()) {
      if (item.stream === name) { item.stream = ''; item.updatedAt = Date.now(); }
    }
  } else if (op === 'move') {
    // Drag one item to another pipeline (and optionally another project).
    const item = listOf().find((row) => row.id === body?.id);
    if (!item) return 'todo not found';
    const target = body?.to && typeof body.to === 'object' ? body.to : {};
    const targetProject = typeof target.project === 'string' && knownProjects.has(target.project)
      ? target.project : project;
    const targetStream = typeof target.stream === 'string' ? target.stream.trim().slice(0, 40) : '';
    if (targetProject !== project) {
      const from = listOf();
      from.splice(from.indexOf(item), 1);
      ensureProjectList(targetProject).push(item);
    }
    item.stream = targetStream && streamsOf(store, targetProject).some((row) => row.name === targetStream)
      ? targetStream : '';
    item.order = Number.isFinite(target.order) ? target.order : Date.now();
    item.updatedAt = Date.now();
  } else if (op === 'prefs') {
    const patch = body?.patch && typeof body.patch === 'object' ? body.patch : {};
    for (const key of Object.keys(DEFAULT_PREFS)) {
      if (!(key in patch)) continue;
      const value = patch[key];
      if (key === 'sort') {
        if (['due', 'priority', 'manual'].includes(value)) store.prefs.sort = value;
      } else if (key === 'defaultProject') {
        if (typeof value === 'string') store.prefs.defaultProject = value.slice(0, 80);
      } else if (typeof value === 'boolean') {
        store.prefs[key] = value;
      }
    }
  } else {
    return 'unknown op';
  }
  if (scope === 'project' && store.projects[project] && store.projects[project].length === 0) {
    delete store.projects[project];
  }
  writeStore(store);
  return '';
}

// ── Agent tool: fairy_todo ────────────────────────────────────────────────
// The chat tool never takes a project name: the workspace an Agent runs in is
// decided by its Session cwd, and normalising that through the live registry is
// the same rule the board uses for its columns. Nothing else is writable.

/** The workspace of a Session, by membership first and any of its folders second. */
function todoProjectFor(workspaces, cwd, sessionId) {
  return workspaceFor(workspaces, cwd, sessionId)?.project || '';
}

function allowedProjectNames(workspaces) {
  return [...new Set(workspaces.map((item) => item.project).filter(Boolean))];
}

/** The public shape of one todo row; never leak internal mirrors/tombstones. */
function toolTodo(item) {
  return {
    id: item.id,
    text: item.text,
    done: item.done === true,
    due: typeof item.due === 'string' ? item.due : '',
    origin: item.origin === 'agent' ? 'agent' : 'user',
  };
}

const TODO_TOOL_ITEM_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    text: { type: 'string' },
    done: { type: 'boolean' },
    due: { type: 'string' },
    origin: { type: 'string' },
  },
  required: ['id', 'text', 'done', 'due', 'origin'],
  additionalProperties: false,
};

const TODO_TOOL_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string' },
    ok: { type: 'boolean' },
    project: { type: 'string' },
    count: { type: 'number' },
    message: { type: 'string' },
    todo: TODO_TOOL_ITEM_SCHEMA,
    todos: { type: 'array', items: TODO_TOOL_ITEM_SCHEMA },
    allowedProjects: { type: 'array', items: { type: 'string' } },
  },
  required: ['action', 'ok', 'project'],
  additionalProperties: false,
};

function todoToolSummary(value) {
  if (!value || value.ok !== true) {
    const allowed = Array.isArray(value?.allowedProjects) && value.allowedProjects.length
      ? `（允许的项目：${value.allowedProjects.join('、')}）`
      : '';
    return `[fairy-todo] ${value?.action || 'unknown'} 失败：${value?.message || '未知错误'}${allowed}`;
  }
  // The model needs ids to call complete(); the structured output has them, but
  // the rendered text is what most turns actually see.
  const idOf = (item) => (item && item.id ? `（id: ${item.id}）` : '');
  if (value.action === 'add') return `[fairy-todo] 已加入「${value.project}」：${value.todo?.text || ''}${idOf(value.todo)}`;
  if (value.action === 'complete') return `[fairy-todo] 已完成「${value.project}」：${value.todo?.text || ''}${idOf(value.todo)}`;
  const todos = Array.isArray(value.todos) ? value.todos : [];
  const open = todos.filter((item) => !item.done).length;
  const rows = todos.filter((item) => !item.done).slice(0, 20)
    .map((item) => `- ${item.text}${item.due ? `（${item.due}）` : ''} · ${item.id}`);
  const more = open > rows.length ? `\n…另有 ${open - rows.length} 条未完成` : '';
  return `[fairy-todo] 「${value.project}」共 ${value.count ?? 0} 条，未完成 ${open} 条`
    + (rows.length ? `\n${rows.join('\n')}${more}` : '');
}

/**
 * Define the `fairy_todo` model tool. Registered by {@link installFairyTodoTool}
 * through `ctx.tools.register`, exactly like the GenUI host tools.
 */
function createFairyTodoTool(ctx) {
  return {
    name: 'fairy_todo',
    description: '管理 Fairy 首页待办中的当前项目：add 新增一条，complete 勾选完成（可重复调用），list 列出本项目全部条目。项目由当前会话的工作区自动决定，不能指定其他项目；新增条目会标记为 Agent。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'complete', 'list'], description: '要执行的操作。' },
        text: { type: 'string', description: '待办内容，1–200 字；仅 add 使用。' },
        due: { type: 'string', description: '截止日期，YYYY-MM-DD；仅 add 使用，可省略。' },
        id: { type: 'string', description: '待办 id，取自 list 结果；仅 complete 使用。' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: TODO_TOOL_OUTPUT_SCHEMA,
      render(_args, value) {
        return [{ type: 'text', text: todoToolSummary(value) }];
      },
    },
    async execute(args, exec) {
      const action = typeof args?.action === 'string' ? args.action : '';
      const workspaces = workspaceTable(ctx) || [];
      const cwd = exec?.agent?.session?.header?.cwd;
      const sessionId = exec?.agent?.session?.header?.id || exec?.agent?.id || '';
      const project = todoProjectFor(workspaces, cwd, sessionId);
      if (!project) {
        // Refuse instead of guessing: a todo written under the wrong project is
        // silently lost from the board, so echo every project that would work.
        return {
          action: action || 'unknown',
          ok: false,
          project: '',
          allowedProjects: allowedProjectNames(workspaces),
          message: `当前会话工作目录（${typeof cwd === 'string' && cwd ? cwd : '未知'}）不在任何已注册工作区内，无法确定项目`,
        };
      }
      if (action === 'add') {
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        if (!text || text.length > 200) {
          return { action, ok: false, project, message: 'text 必须是 1–200 个字符' };
        }
        const due = typeof args.due === 'string' && args.due ? args.due : '';
        if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) {
          return { action, ok: false, project, message: 'due 必须是 YYYY-MM-DD，或省略' };
        }
        const error = mutate({ op: 'add', scope: 'project', project, text, due, origin: 'agent' }, workspaces);
        if (error) return { action, ok: false, project, message: error };
        const list = readStore().projects[project] || [];
        return { action, ok: true, project, count: list.length, todo: toolTodo(list[list.length - 1]) };
      }
      if (action === 'complete') {
        const id = typeof args.id === 'string' ? args.id.trim() : '';
        if (!id) return { action, ok: false, project, message: 'id 必填（从 list 结果中取）' };
        const item = (readStore().projects[project] || []).find((row) => row.id === id);
        // Look up inside the current project only: completing another project's
        // item by id would reach across workspaces.
        if (!item) return { action, ok: false, project, message: `当前项目「${project}」没有该待办 id` };
        const error = mutate({ op: 'toggle', scope: 'project', project, id, done: true }, workspaces);
        if (error) return { action, ok: false, project, message: error };
        return { action, ok: true, project, todo: toolTodo({ ...item, done: true }) };
      }
      if (action === 'list') {
        const todos = (readStore().projects[project] || []).map(toolTodo);
        return { action, ok: true, project, count: todos.length, todos };
      }
      return { action: action || 'unknown', ok: false, project, message: 'action 必须是 add / complete / list' };
    },
  };
}

/**
 * Register the tool with the host. Same lifecycle as the GenUI host tools: the
 * registration lives in an effect so an HMR reload replaces it cleanly.
 */
function installFairyTodoTool(ctx) {
  if (!ctx || typeof ctx.inject !== 'function') return;
  try {
    ctx.inject(['tools'], (scope) => {
      try {
        scope.effect(function* registerFairyTodo() {
          yield scope.tools.register(createFairyTodoTool(ctx));
        }, 'fairy-skin: fairy_todo tool');
      } catch (error) {
        scope.logger?.warn?.('[fairy-skin] fairy_todo register failed', error);
      }
    });
  } catch (error) {
    ctx.logger?.warn?.('[fairy-skin] fairy_todo inject failed', error);
  }
}

export {
  readStore as readHomeStore,
  writeStore as writeHomeStore,
  composeSnapshot,
  collectSessions,
  mutate as mutateHome,
  migrateReadCursors,
  normalizeWorkspaces,
  projectOf,
  workspaceFor,
  // v2 board pieces and the Agent tool, exported for host tests and callers.
  shapeRows as shapeHomeRows,
  capBoardRows,
  observeTurns as observeHomeTurns,
  overlayLiveSessions as overlayHomeLiveSessions,
  listScanReady,
  waitForListScan,
  todoProjectFor,
  createFairyTodoTool,
  installFairyTodoTool,
};

export function installHome(ctx, registerJsonRoute) {
  // Warm the shared scan: the first page paint should not pay the full corpus
  // read, and a slow scan then lands on the cache instead of a blank board.
  // Kick the corpus scan itself instead of going through `snapshot`, whose
  // 1.2s race would otherwise leave the warm-up waiting on nothing.
  setTimeout(() => { kickScan(ctx).catch(() => {}); }, 500).unref?.();
  // One exact log version for the open Conversation. The board only returns
  // unread rows, so the client cannot learn the version of the row it is
  // currently watching from `/home`; this route is what lets it acknowledge
  // output as it arrives instead of discovering the row as unread later.
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/session-version',
    allow: 'GET, HEAD',
    failureLabel: 'session-version route',
    handler: async (req, res) => {
      let id = '';
      try { id = new URL(req.url || '/', 'http://localhost').searchParams.get('id') || ''; } catch { /* empty id */ }
      if (!id) { fail(res, 400, 'missing session id'); return; }
      let version = null;
      try {
        const persistence = service(ctx, 'sessionPersistence');
        const snap = persistence && typeof persistence.stat === 'function' ? await persistence.stat(id) : null;
        if (snap && Number.isFinite(snap.sizeBytes)) version = { ms: Date.now(), size: snap.sizeBytes };
      } catch { /* fall back to the list memo */ }
      if (!version) {
        const known = logVersionOf(id);
        if (known && Number.isFinite(known.size)) version = known;
      }
      if (!version) { fail(res, 404, 'unknown session'); return; }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, version }));
    },
  });
  registerJsonRoute(ctx, {
    kind: 'exact',
    path: '/fairy-skin/home',
    allow: 'GET, HEAD, POST',
    // A legal batch is 200 items x 200 characters; multibyte Chinese JSON can
    // exceed 64 KiB, so keep enough headroom for the whole request body.
    bodyLimit: 256 * 1024,
    bodyLabel: 'home',
    failureLabel: 'home route',
    handler: async (req, res, body) => {
      try {
        if (req.method === 'POST') {
          const payload = body && typeof body === 'object' ? body : {};
          // A Feishu-task row is completed in Feishu, not only on this disk:
          // write the remote state first so a failed call cannot leave a
          // checkbox claiming something Feishu never agreed to.
          if (payload.op === 'toggle' && payload.scope !== 'project'
            && typeof payload.id === 'string' && payload.id.startsWith('task:') && taskToggleWriter) {
            try {
              await taskToggleWriter(ctx, payload.id, payload.done === true);
            } catch (error) {
              fail(res, 502, String((error && error.message) || error));
              return;
            }
          }
          // `origin: "agent"` is a server-side fact, not a client claim: only
          // the fairy_todo tool (which calls mutate directly) may set it.
          const error = mutate({ ...payload, origin: 'user' }, workspaceTable(ctx) || []);
          if (error) { fail(res, 400, error); return; }
          if (body?.reply === 'ack' && (body.op === 'seen' || body.op === 'markAll')) {
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
            res.end('{"ok":true}');
            return;
          }
        }
        const data = await snapshot(ctx);
        const text = data[SNAPSHOT_ROUTE_TEXT] || JSON.stringify(data);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(text);
      } catch (error) {
        ctx.logger?.warn?.('[fairy-skin] home route failed', error);
        if (!res.headersSent) fail(res, 500, 'home unavailable');
        else res.end();
      }
    },
  });
}
