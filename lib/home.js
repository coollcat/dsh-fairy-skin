/**
 * Home dashboard data: cross-session Timeline progress plus personal and
 * per-project todos. Lives beside the Fairy host plugin so the browser never
 * touches session logs directly.
 */
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { logVersionOf } from './list-accel.js';

const WEEK = 7 * 24 * 3600 * 1000;

/** Optional-service lookup: `ctx.sessionQuery` throws unless declared in inject. */
function service(ctx, name) {
  try {
    if (typeof ctx.get === 'function') return ctx.get(name);
    return ctx[name];
  } catch {
    return undefined;
  }
}
const DAY = 24 * 3600 * 1000;
const MAX_SCAN = 1200;
/** One workspace may not fill the board; a busy project is capped per group. */
const MAX_PER_PROJECT = 4;
const MAX_TOTAL = 36;
/** Activity window: a conversation older than this drops off the board. */
const RECENT_MS = WEEK;
/** Never project sessions older than this, even if one is reopened. */
const MAX_AGE_MS = 365 * DAY;
/** The board is polled by every open tab; serve one shared session scan. */
const SCAN_TTL_MS = 300_000;
/** A live corpus scan can queue behind persistence work; never hang the route. */
const SNAPSHOT_TIMEOUT_MS = 30_000;
/**
 * A cold scan reads every stored Session header, exactly like the sidebar's
 * `session.list`. Starting both at once makes the first paint wait behind a
 * second full scan, so a cold home board waits until the shell has had it.
 */
const COLD_SCAN_DELAY_MS = 6_000;
/** Bumped whenever the cached row shape changes; old files are discarded. */
const SCAN_SCHEMA = 2;
/** Read-cursor schema: 2 stores `{ms,size}` log versions instead of timestamps. */
const READ_SCHEMA = 2;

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
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(home, 'storages', 'fairy-skin', 'home.json');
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
  const clean = (list) => (Array.isArray(list) ? list.filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string').map((item) => ({
    id: item.id,
    text: item.text.slice(0, 200),
    done: item.done === true,
    due: typeof item.due === 'string' ? item.due.slice(0, 20) : '',
    createdAt: Number.isFinite(item.createdAt) ? item.createdAt : Date.now(),
    // Sort key for conflict resolution with the Feishu mirror: the later of
    // the two, so a legacy item without it still compares sensibly.
    updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt
      : (Number.isFinite(item.createdAt) ? item.createdAt : 0),
  })) : []);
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
  return {
    personal: clean(todos.personal),
    projects: outProjects,
    seen,
    deleted,
    finished,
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

function todayKey(offset = 0) {
  const date = new Date(Date.now() + offset * 86400000);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function projectOfPath(path) {
  const name = basename(path.replace(/\/+$/, ''));
  return name || '未分组';
}

function projectOf(header) {
  const cwd = typeof header.cwd === 'string' ? header.cwd : '';
  return cwd ? projectOfPath(cwd) : '未分组';
}

/** Same weighting the Timeline sidebar uses: leaf `done` ratios rolled up by timeShare. */
function measure(tasks) {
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
    const total = values.reduce((sum, { task }) => sum + (task.timeShare || 1) / largest, 0);
    const states = values.map(({ value }) => value.status);
    const status = states.every((state) => state === 'done') ? 'done'
      : states.includes('active') ? 'active'
        : states.includes('blocked') ? 'blocked'
          : states.includes('paused') ? 'paused' : 'pending';
    const progress = status === 'done' ? 1
      : Math.min(0.9999, values.reduce((sum, { task, value }) => sum + (task.timeShare || 1) / largest * value.progress, 0) / (total || 1));
    return { progress, status };
  };
  return visit(null) ?? { progress: 0, status: 'pending' };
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

function snapshotOf(ctx, record) {
  const id = record.header?.id;
  if (!id) return null;
  try {
    const sessions = service(ctx, 'sessions');
    const live = sessions && typeof sessions.get === 'function' ? sessions.get(id) : undefined;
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
    out.push({
      id: item.id,
      title: typeof item.title === 'string' && item.title ? item.title : item.id,
      path: item.path,
      // Always derive this from path: old home-scan files predate the field,
      // and a cached title/project must never change the todo key invariant.
      project,
    });
  }
  return out;
}

function workspaceTable(ctx) {
  const registry = service(ctx, 'workspaceRegistry');
  if (!registry || typeof registry.list !== 'function') return null;
  try {
    return normalizeWorkspaces(registry.list());
  } catch {
    return null;
  }
}

function workspaceFor(workspaces, cwd) {
  if (typeof cwd !== 'string' || !cwd) return null;
  const directory = cwd.replace(/\/+$/, '') || '/';
  let best = null;
  for (const item of workspaces) {
    if (!item.path) continue;
    const root = item.path.replace(/\/+$/, '') || '/';
    if (directory === root || directory.startsWith(root.endsWith('/') ? root : root + '/')) {
      if (!best || root.length > best.path.replace(/\/+$/, '').length) best = item;
    }
  }
  return best;
}

async function collectSessions(ctx, prefs, signal) {
  const query = service(ctx, 'sessionQuery');
  if (!query || typeof query.listSessions !== 'function') return [];
  let records = [];
  const t0 = Date.now();
  try {
    records = await query.listSessions(signal);
  } catch (error) {
    // An aborted scan is not an empty corpus: report failure so the cache
    // keeps the previous rows instead of persisting a blank board.
    if (signal?.aborted) return null;
    return [];
  }
  const listMs = Date.now() - t0;
  const now = Date.now();
  const rows = [];
  const workspaces = normalizeWorkspaces(workspaceTable(ctx));
  for (const record of records.slice(0, MAX_SCAN)) {
    const header = record?.header;
    if (!header || header.origin === 'subagent') continue;
    const created = header.createdAt || 0;
    // A Session header carries no activity time. Creation age only bounds how
    // many projection reads a scan pays for; recency is decided below by the
    // last human prompt, so a conversation started weeks ago and used today
    // still reaches the board.
    if (created && now - created > MAX_AGE_MS) continue;
    const values = snapshotOf(ctx, record);
    const tree = pickTree(values?.timeline);
    const meta = values && values.sessionListMetadata;
    const lastPrompt = meta && Number.isFinite(meta.lastPromptAt) ? meta.lastPromptAt : 0;
    const workspace = workspaceFor(workspaces, header.cwd);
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
    const running = isRunning(ctx, header.id);
    if (!tree) {
      // No Timeline tree: a recent conversation is still work and still shown,
      // without a bar, so the board follows every chat instead of only the ones
      // that recorded a task tree.
      if (meta && meta.blank === true) continue;
      if (!active || now - active > RECENT_MS) continue;
      rows.push({
        id: header.id,
        title: titled || '未命名会话',
        tree: '',
        project,
        baseProgress: null,
        baseParts: null,
        baseStatus: 'active',
        baseLeaves: null,
        cwd,
        workspaceId,
        tasks: null,
        log,
        running,
        updatedAt: active,
      });
      continue;
    }
    const last = Math.max(tree.createdAt || 0, lastPrompt, active, ...tree.tasks.map((task) => task.updatedAt || 0));
    if (now - last > RECENT_MS) continue;
    const summary = measure(tree.tasks);
    const parts = measureParts(tree.tasks);
    const leaves = leafStats(tree.tasks);
    rows.push({
      id: header.id,
      title: titled || tree.title,
      tree: tree.title,
      project,
      // Raw measurement only. Read state is owner state and is applied per
      // request by applyView, so marking a row read never waits for a scan.
      baseProgress: Math.round(summary.progress * 1000) / 10,
      baseParts: {
        done: Math.round(parts.progress * 1000) / 10,
        active: Math.round(parts.active * 1000) / 10,
        pending: Math.round(parts.pending * 1000) / 10,
      },
      baseStatus: summary.status,
      baseLeaves: leaves,
      cwd,
      workspaceId,
      tasks: treeLeaves(tree),
      log,
      running,
      updatedAt: last,
    });
  }
  // Unfinished work first: a long list of finished chats must never push a
  // running one off the board.
  rows.sort((a, b) => Number(a.baseStatus === 'done') - Number(b.baseStatus === 'done') || b.updatedAt - a.updatedAt);
  // Cap per workspace, not only globally: one busy project used to take every
  // row, so the board looked like it only knew that one workspace.
  const perProject = new Map();
  const keep = [];
  for (const row of rows) {
    const used = perProject.get(row.project) || 0;
    if (used >= MAX_PER_PROJECT) continue;
    perProject.set(row.project, used + 1);
    keep.push(row);
    if (keep.length >= MAX_TOTAL) break;
  }
  keep.sort((a, b) => b.updatedAt - a.updatedAt);
  if (listMs > 200) note(`listSessions ${listMs}ms for ${records.length} records, measure ${Date.now() - t0 - listMs}ms`);
  return keep;
}

function projectProgress(todos, sessions, project) {
  const list = Object.hasOwn(todos.projects, project) ? todos.projects[project] : [];
  const done = list.filter((item) => item.done).length;
  const scoped = sessions.filter((row) => row.project === project);
  const leafWork = scoped.reduce((sum, row) => sum + ((row.leaves && row.leaves.work) || 0), 0);
  const leafTotal = scoped.reduce((sum, row) => sum + ((row.leaves && row.leaves.total) || 0), 0);
  // One pool: every leaf of every session plus every manual todo, normalised
  // by total items — not an average of per-session percentages.
  const work = leafWork + done;
  const total = leafTotal + list.length;
  const ratio = total > 0 ? work / total : null;
  const todoRatio = list.length ? done / list.length : null;
  // Overall project shape: half the work lives in session trees, half in the
  // manual todo list, so each contributes its own segments.
  const avg = (key) => (scoped.length
    ? scoped.reduce((sum, row) => sum + ((row.parts && row.parts[key]) || 0), 0) / scoped.length
    : 0);
  const sessionParts = scoped.length
    ? { done: avg('done'), active: avg('active'), pending: avg('pending') }
    : null;
  const todoParts = todoRatio === null
    ? null
    : { done: todoRatio * 100, active: 0, pending: (1 - todoRatio) * 100 };
  let parts;
  if (sessionParts && todoParts) {
    parts = {
      done: (sessionParts.done + todoParts.done) / 2,
      active: sessionParts.active / 2,
      pending: (sessionParts.pending + todoParts.pending) / 2,
    };
  } else {
    parts = sessionParts || todoParts || { done: 0, active: 0, pending: 100 };
  }
  return {
    project,
    percent: ratio === null ? 0 : Math.round(ratio * 100),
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

async function scanSessions(ctx, signal) {
  const rows = await collectSessions(ctx, readStore().prefs, signal);
  if (!Array.isArray(rows)) return null;
  return { rows, workspaces: normalizeWorkspaces(workspaceTable(ctx)) };
}

/** Is an Agent currently working this Session? Cold Sessions never are. */
function isRunning(ctx, id) {
  try {
    const agents = service(ctx, 'agents');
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

/** Keep the furthest cursor the owner has reached; versions never rewind. */
function laterCursor(current, next) {
  if (!current || !Number.isFinite(current.ms) || next.ms > current.ms) return next;
  if (next.ms === current.ms && Number.isFinite(next.size) && next.size > (Number(current.size) || 0)) return next;
  return current;
}

/**
 * Has the log produced anything the owner has not seen?
 *
 * `size` is the discriminator, not the clock: every event appends bytes, while
 * a compression or format rewrite moves mtime without adding output. A cursor
 * recorded before the pair existed has no size, so the timestamp alone decides.
 */
function logIsNewer(log, cursor) {
  if (!log || !Number.isFinite(log.ms) || log.ms <= 0) return false;
  if (!cursor || !Number.isFinite(cursor.ms)) return true;
  if (log.ms <= cursor.ms) return false;
  // Unknown sizes (a host that has not stat'ed this log yet) fall back to the
  // clock; the size guard only exists to ignore rewrites that shrink the file.
  if (!Number.isFinite(log.size) || !Number.isFinite(cursor.size)) return true;
  return log.size >= cursor.size;
}

/**
 * The board lists conversations with output the owner has not read, plus every
 * conversation an Agent is working right now. Nothing else: task-tree progress,
 * closed-at state and age no longer decide visibility — read it once and it is
 * gone until it produces something new.
 */
function applyView(rows, store) {
  return shapeRows(rows, store).filter((row) => row.unread || row.running === true);
}

/** Measured rows with owner state folded in, before the board filter. */
function shapeRows(rows, store) {
  const read = store.read || {};
  const out = [];
  for (const row of rows) {
    const log = row.log || { ms: row.updatedAt || 0 };
    const unread = logIsNewer(log, read[row.id]);
    const baseLeaves = row.baseLeaves || null;
    out.push({
      ...row,
      status: row.baseStatus || row.status || 'running',
      closed: row.baseStatus === 'done',
      unread,
      log,
      progress: row.baseProgress === undefined ? row.progress : row.baseProgress,
      parts: row.baseParts === undefined ? row.parts : row.baseParts,
      leaves: baseLeaves,
    });
  }
  return out;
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
  const measured = shapeRows(scan.rows, store).map((row) => {
    const workspace = workspaceFor(workspaceList, row.cwd);
    return {
      ...row,
      // A session may run in a workspace subdirectory. Its board project is
      // still the registered workspace, not basename(that nested cwd).
      project: workspace ? workspace.project : projectOf(row),
      workspaceId: workspace ? workspace.id : '',
    };
  });
  const sessions = measured.filter((row) => row.unread || row.running === true);
  const workspaceProjects = workspaceList.map((item) => item.project).filter(Boolean);
  const legacyProjects = [...new Set([
    ...Object.keys(store.projects),
    ...measured.map((row) => row.project),
  ])].filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh'));
  const projects = [...new Set([...workspaceProjects, ...legacyProjects])];
  const current = store.prefs.defaultProject && projects.includes(store.prefs.defaultProject)
    ? store.prefs.defaultProject
    : workspaceProjects[0] || legacyProjects[0] || '未分组';
  const progress = projectProgress(store, measured, current);
  const projectsInfo = projects.map((name) => projectProgress(store, measured, name));
  return {
    ok: true,
    workspaces: workspaceList,
    today: todayKey(),
    sessions,
    todos: { personal: store.personal, projects: store.projects },
    prefs: { ...store.prefs, defaultProject: current },
    projects,
    projectsInfo,
    progress,
    updatedAt: Date.now(),
  };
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SNAPSHOT_TIMEOUT_MS);
  const startedAt = Date.now();
  const delay = scanCache === null ? COLD_SCAN_DELAY_MS : 0;
  if (delay > 0) {
    scanInflight = new Promise((resolve) => {
      setTimeout(resolve, delay).unref?.();
    }).then(() => runScan(ctx, controller, timer, startedAt)).finally(() => { scanInflight = null; });
    return scanInflight;
  }
  scanInflight = runScan(ctx, controller, timer, startedAt).finally(() => { scanInflight = null; });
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
function runScan(ctx, controller, timer, startedAt) {
  return scanSessions(ctx, controller.signal)
    .then((scan) => {
      if (!scan) return null;
      const cost = Date.now() - startedAt;
      if (cost > 1_500) note(`home scan took ${cost}ms v4`);
      scanCache = { at: Date.now(), rows: scan.rows, workspaces: scan.workspaces };
      writeScanFile(scanCache);
      return scanCache;
    })
    .catch((error) => {
      note(`home scan failed: ${(error && error.name) || 'error'}`);
      return null;
    })
    .finally(() => {
      clearTimeout(timer);
    });
}

async function currentScan(ctx) {
  if (scanCache === null) scanCache = readScanFile();
  const now = Date.now();
  if (scanCache !== null && now - scanCache.at < SCAN_TTL_MS) return scanCache;
  if (scanCache !== null) {
    // Serve the rows we have and refresh behind the request.
    kickScan(ctx);
    return scanCache;
  }
  // Never block the route on a cold scan: give it a short head start, then
  // answer with what we have and let the client retry.
  const started = kickScan(ctx);
  await Promise.race([started, new Promise((resolve) => setTimeout(resolve, 1200))]);
  return scanCache || { at: 0, rows: [], workspaces: [] };
}

async function snapshot(ctx) {
  // Migration lives on the request path, not inside `composeSnapshot`: the pure
  // function is what tests and one-off callers use, and it must never write the
  // owner's store as a side effect.
  const store = readStore();
  const scan = await currentScan(ctx);
  if (migrateReadCursors(store, scan.rows)) {
    try { writeStore(store); } catch { /* a failed migration write is retried next request */ }
  }
  return composeSnapshot(ctx, scan, store);
}

/**
 * Every write (todo, seen, finished, prefs) is answered from the cached scan:
 * `applyView` folds owner state into the rows per request, so nothing here has
 * to repay the multi-second corpus scan.
 */
function invalidateSnapshot() {}


/** stdout line: plugin loggers may be filtered, boot output is not. */
function note(message) {
  try {
    process.stdout.write(`[fairy-skin] ${message}\n`);
  } catch { /* a closed stdout must not break the host */ }
}

function fail(res, code, message) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ ok: false, error: message }));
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
  const listOf = () => {
    if (scope === 'personal') return store.personal;
    if (!Object.hasOwn(store.projects, project)) {
      Object.defineProperty(store.projects, project, {
        value: [], enumerable: true, writable: true, configurable: true,
      });
    }
    return store.projects[project];
  };
  if (scope === 'project' && (op === 'add' || op === 'batch') && !knownProjects.has(project)) {
    // Do not create a phantom project from a stale title/id or a typo. Legacy
    // todo keys remain valid even after their workspace leaves the registry.
    return 'unknown project';
  }
  if (op === 'add') {
    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 200) : '';
    if (!text) return 'empty todo';
    const due = typeof body?.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.due) ? body.due : '';
    const now = Date.now();
    listOf().push({ id: randomUUID(), text, done: false, due, createdAt: now, updatedAt: now });
  } else if (op === 'batch') {
    // One write for a whole plan: pasting N nodes must not cost N round trips.
    const items = Array.isArray(body?.items) ? body.items.slice(0, 200) : [];
    const list = listOf();
    let added = 0;
    for (const item of items) {
      const text = typeof item?.text === 'string' ? item.text.trim().slice(0, 200) : '';
      if (!text) continue;
      const due = typeof item?.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.due) ? item.due : '';
      const now = Date.now();
      list.push({ id: randomUUID(), text, done: false, due, createdAt: now, updatedAt: now });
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
    store.read[sessionId] = laterCursor(store.read[sessionId], cursor);
  } else if (op === 'due') {
    const item = listOf().find((row) => row.id === body?.id);
    if (!item) return 'todo not found';
    item.due = typeof body?.due === 'string' ? body.due.slice(0, 10) : '';
    item.updatedAt = Date.now();
  } else if (op === 'edit') {
    const item = listOf().find((row) => row.id === body?.id);
    if (!item) return 'todo not found';
    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 200) : '';
    if (text) { item.text = text; item.updatedAt = Date.now(); }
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
  if (scope === 'project' && op === 'add') store.projects[project] = store.projects[project] || [];
  writeStore(store);
  return '';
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
};

export function installHome(ctx, registerJsonRoute) {
  // Warm the shared scan: the first page paint should not pay the full corpus
  // read, and a slow scan then lands on the cache instead of a blank board.
  setTimeout(() => { snapshot(ctx).catch(() => {}); }, 1_500).unref?.();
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
          const error = mutate(body, workspaceTable(ctx) || []);
          if (error) { fail(res, 400, error); return; }
          invalidateSnapshot(body?.op, body);
        }
        const text = JSON.stringify(await snapshot(ctx));
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(text);
      } catch (error) {
        try {
          writeFileSync('/tmp/fairy-home-error.log', String((error && error.stack) || error));
        } catch { /* diagnostics are best-effort */ }
        ctx.logger?.warn?.('[fairy-skin] home route failed', error);
        if (!res.headersSent) fail(res, 500, 'home unavailable');
        else res.end();
      }
    },
  });
}
