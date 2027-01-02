/**
 * Host half: keep the Session list cheap.
 *
 * `/api/session/list` is the one host read every page paint performs. Its cost
 * is linear in the stored corpus: `sessionPersistence.list()` opens every
 * session log and decompresses its first Zstandard frame for the header line,
 * the query layer clones every header, and the controller summarizes every
 * cold Session. With a few hundred Sessions the sidebar shows nothing until
 * that scan finishes — seconds on a host that is also running Agents.
 *
 * This module keeps the same data but stops rescanning it on every paint:
 *
 *  1. `ApiSessionList.list()` (the controller's list state) caches the *cold*
 *     rows it just computed. Live Sessions are never cached: they are
 *     summarized from memory on every call, so a running turn, a new Session,
 *     a rename, or a finished turn is always current. Cold rows are static —
 *     a stored log does not change without its Session becoming live again —
 *     so the cache is revalidated on lifecycle events and by a slow
 *     stale-while-revalidate sweep instead of on every request.
 *  2. Header parses are memoized per generation file and revalidated with one
 *     `stat`, which makes the sweep itself cheaper.
 *
 * Everything is installed on the live service prototypes from this plugin's
 * host half, so it lives and dies with the skin instead of an edited copy of
 * the DSH installation. Any unexpected shape leaves stock behavior in place:
 * every hook guards itself and falls back to the original method.
 */

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fairyStorageDir } from './shared/dsh-home.js';
import { note } from './shared/log.js';

/** Shared with the home board's cold-scan readiness gate. */
export const LIST_ACCEL_MARK = Symbol.for('fairy-skin.list-accel.v2');
const MARK = LIST_ACCEL_MARK;
const HEADER_CACHE_LIMIT = 8192;
/**
 * Parsed headers survive a Host restart. A cold start otherwise re-opens and
 * decompresses the first frame of every stored log before the sidebar can show
 * anything (measured 7.0s for 1343 Sessions; 0.45s warm). The file is keyed by
 * each generation's size/mtime/inode, so a changed log always re-parses.
 */
const HEADER_CACHE_FILE_NAME = 'list-headers.json';
/** The controller's cold rows, so the first paint after a restart is instant. */
const COLD_ROWS_FILE_NAME = 'list-cold-rows.json';
/** A restored cold half older than this is dropped instead of shown. */
const COLD_ROWS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A restored cold half is revalidated only after the first paint had its turn. */
const RESTORE_REFRESH_DELAY_MS = 4000;
function headerCacheFile() {
  return join(fairyStorageDir(), HEADER_CACHE_FILE_NAME);
}
/** Persisted entries beyond this are dropped; keeps the file small on huge corpora. */
const HEADER_DISK_LIMIT = 20000;
/** Writes are debounced: a listing pass touches every generation once. */
const HEADER_SAVE_DEBOUNCE_MS = 4000;
/**
 * Age after which the cold half is refreshed in the background.
 *
 * Cold rows only change when a Session becomes live or is deleted; those
 * transitions are handled by the lifecycle hooks below. The periodic sweep is
 * a safety net for files changed by another process, so it does not need to
 * re-read the whole corpus every two minutes (2205 slow listSessions logs in
 * the current log were dominated by this and by subagent teardown).
 */
const COLD_TTL_MS = 10 * 60 * 1000;
/** Let the persistence delete finish before the invalidation sweep reads it. */
const EVENT_DELETE_SETTLE_MS = 1200;

/**
 * Session id → identity of the log file the header was read from.
 *
 * The listing path already stats every generation to revalidate its header
 * cache, so one stat per Session buys the home board a "did this log grow
 * after I read it?" version number. Appends always grow the file, while a
 * compression/format rewrite changes mtime without producing output — hence
 * the pair, not the timestamp alone.
 *
 * Bounded because a host can hold thousands of Sessions; entries are only read
 * for the handful of rows a board renders.
 */
const LOG_VERSIONS = new Map();
const LOG_VERSION_LIMIT = 8192;

/** Latest {@link LOG_VERSIONS} entry for one Session, if the list pass saw it. */
export function logVersionOf(id) {
  return typeof id === 'string' ? LOG_VERSIONS.get(id) : undefined;
}

function rememberLogVersion(value, ms, size) {
  // The persistence read answers `{ header, formatStatus }`; a bare header is
  // accepted too so a future shape change degrades instead of going silent.
  const record = value && typeof value === 'object' ? value : null;
  const header = record && record.header && typeof record.header === 'object' ? record.header : record;
  const id = header && typeof header.id === 'string' ? header.id : '';
  if (!id || !Number.isFinite(ms) || !Number.isFinite(size)) return;
  if (LOG_VERSIONS.size >= LOG_VERSION_LIMIT && !LOG_VERSIONS.has(id)) LOG_VERSIONS.clear();
  LOG_VERSIONS.set(id, { ms, size });
}


/**
 * Memoize the header parse of one session generation, revalidated by stat.
 * @param ctx - plugin context that owns the prototype patch lifecycle.
 * @param persistence - composed Session persistence service instance.
 * @returns whether the private hook was found and wrapped.
 */
function installHeaderMemo(ctx, persistence) {
  const proto = persistence && Object.getPrototypeOf(persistence);
  if (!proto || typeof proto.readGenerationHeader !== 'function') return false;
  const markKey = Symbol.for('fairy-skin.list-accel.header');
  // A live generation may already have wrapped this method (plugin reload or a
  // second Fiber). Always stack a fresh wrapper over the current one: reusing
  // the old closure would leave this generation pointing at a disposed cache
  // the moment that earlier generation restores the original method.
  const original = proto.readGenerationHeader;
  const cache = new Map();
  const inflight = new Map();
  let hits = 0;
  let misses = 0;
  let diskHits = 0;
  let saveTimer = null;
  let dirty = false;
  const persisted = loadHeaderCache();
  if (persisted !== null) {
    for (const [path, entry] of persisted) cache.set(path, entry);
  }
  const scheduleSave = () => {
    dirty = true;
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (!dirty) return;
      dirty = false;
      saveHeaderCache(cache);
    }, HEADER_SAVE_DEBOUNCE_MS);
    saveTimer.unref?.();
  };
  const wrapped = async function readGenerationHeader(selected, expectedId, signal) {
    // `expectedId` is the open path's identity check, not the listing path.
    if (expectedId !== undefined || typeof selected?.sourcePath !== 'string') {
      return original.call(this, selected, expectedId, signal);
    }
    const path = selected.sourcePath;
    let stat;
    try {
      stat = statSync(path, { bigint: true });
    } catch {
      return original.call(this, selected, expectedId, signal);
    }
    const key = `${stat.size}:${stat.mtimeNs ?? stat.mtimeMs}:${stat.ino}`;
    const logMs = stat.mtimeNs === undefined ? Number(stat.mtimeMs) : Number(stat.mtimeNs / 1000000n);
    const logSize = Number(stat.size);
    const hit = cache.get(path);
    if (hit !== undefined && hit.key === key) {
      rememberLogVersion(hit.value, logMs, logSize);
      if (hit.fromDisk === true) {
        // The restart path: the parsed header never touched the log this boot.
        hit.fromDisk = false;
        diskHits += 1;
        scheduleSave();
      } else {
        hits += 1;
      }
      return hit.value;
    }
    const requestKey = `${path}\u0000${key}`;
    const pending = inflight.get(requestKey);
    if (pending) return pending;
    misses += 1;
    const task = (async () => {
      const value = await original.call(this, selected, expectedId, signal);
      rememberLogVersion(value, logMs, logSize);
      if (cache.size >= HEADER_CACHE_LIMIT) cache.clear();
      cache.set(path, { key, value });
      scheduleSave();
      return value;
    })();
    inflight.set(requestKey, task);
    try {
      return await task;
    } finally {
      if (inflight.get(requestKey) === task) inflight.delete(requestKey);
    }
  };
  const mark = { cache, stats: () => ({ hits, misses, diskHits, size: cache.size, inflight: inflight.size }) };
  proto.readGenerationHeader = wrapped;
  proto[markKey] = mark;
  if (typeof ctx?.effect === 'function') ctx.effect(() => () => {
    if (proto.readGenerationHeader === wrapped) proto.readGenerationHeader = original;
    if (proto[markKey] === mark) delete proto[markKey];
    if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; }
  });
  return true;
}

/**
 * Read the persisted path → header index, or null when it is missing or unusable.
 * @returns path → { key, value } entries, or null.
 */
function loadHeaderCache() {
  let raw;
  try {
    raw = JSON.parse(readFileSync(headerCacheFile(), 'utf8'));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || raw.version !== 1 || typeof raw.entries !== 'object' || raw.entries === null) return null;
  const cache = new Map();
  let kept = 0;
  for (const [path, entry] of Object.entries(raw.entries)) {
    if (kept >= HEADER_DISK_LIMIT) break;
    if (typeof path !== 'string' || !entry || typeof entry !== 'object') continue;
    if (typeof entry.k !== 'string' || entry.v === undefined) continue;
    cache.set(path, { key: entry.k, value: entry.v, fromDisk: true });
    kept += 1;
  }
  return cache;
}

/**
 * Persist the header index atomically. Unserializable values are dropped: the
 * cache is an optimization, never the only copy of a header.
 * @param cache - path → { key, value } map owned by the memo.
 */
function saveHeaderCache(cache) {
  const parts = [];
  let count = 0;
  for (const [path, entry] of cache) {
    if (count >= HEADER_DISK_LIMIT) break;
    let valueText;
    try {
      valueText = JSON.stringify(entry.value);
    } catch {
      continue;
    }
    // undefined (functions/symbols) cannot round-trip through JSON either.
    if (valueText === undefined) continue;
    parts.push(JSON.stringify(path) + ':{"k":' + JSON.stringify(entry.key) + ',"v":' + valueText + '}');
    count += 1;
  }
  try {
    mkdirSync(dirname(headerCacheFile()), { recursive: true });
    const temp = `${headerCacheFile()}.tmp`;
    writeFileSync(temp, '{"version":1,"at":' + Date.now() + ',"entries":{' + parts.join(',') + '}}');
    renameSync(temp, headerCacheFile());
  } catch {
    /* a failed write only costs the next boot one cold scan */
  }
}

/**
 * Read the previous process's cold list rows.
 * @returns { rows, at } or null when absent, malformed, or too old.
 */
function loadColdRows() {
  let raw;
  try {
    raw = JSON.parse(readFileSync(join(fairyStorageDir(), COLD_ROWS_FILE_NAME), 'utf8'));
  } catch {
    return null;
  }
  if (!raw || raw.version !== 1 || !Array.isArray(raw.rows)) return null;
  const at = Number(raw.at) || 0;
  if (at === 0 || Date.now() - at > COLD_ROWS_MAX_AGE_MS) return null;
  const rows = raw.rows.filter((row) => row && typeof row.sessionId === 'string');
  return rows.length === 0 ? null : { rows, at };
}

/**
 * Persist the cold list rows for the next process.
 * @param cold - { rows, at } to store.
 */
function saveColdRows(cold) {
  try {
    mkdirSync(fairyStorageDir(), { recursive: true });
    const file = join(fairyStorageDir(), COLD_ROWS_FILE_NAME);
    const temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify({ version: 1, at: cold.at, rows: cold.rows }));
    renameSync(temp, file);
  } catch {
    /* optional: a failed write only costs the next boot one cold scan */
  }
}

/**
 * Cache the cold rows of the controller's list state and always recompute the
 * live ones.
 * @param ctx - host context (service lookup and lifecycle events).
 * @param controller - composed Session controller service instance.
 * @returns whether the hook was found and wrapped.
 */
function installColdListCache(ctx, controller) {
  const listState = controller && controller.listState;
  const proto = listState && Object.getPrototypeOf(listState);
  if (!proto || typeof proto.list !== 'function' || typeof proto.summaryFor !== 'function') return false;

  // See installHeaderMemo: stack over the current method instead of reusing a
  // previous generation's closure, which its disposal then uninstalls.
  const original = proto.list;
  // A persisted cold half lets the very first request after a Host restart
  // answer immediately; the stock scan then replaces it in the background.
  let cold = loadColdRows(); // { rows: SessionSummary[], at: number } | null
  let restoredFromDisk = cold !== null;
  let refreshing = null;
  let dirty = false;
  let active = true;
  let restoreTimer = null;
  let bumpTimer = null;
  let saveColdTimer = null;
  let refreshController = null;
  const stats = { served: 0, coldRefreshes: 0, failures: 0, announced: 0, removed: 0, restored: cold === null ? 0 : cold.rows.length };

  const liveSessions = () => {
    try {
      const sessions = listState.ctx?.sessions;
      return typeof sessions?.list === 'function' ? sessions.list() : [];
    } catch {
      return [];
    }
  };

  /** Recompute the cold half; foreground failures keep the stock error contract. */
  const refresh = (foreground = false) => {
    if (!active) return Promise.resolve(cold);
    if (refreshing !== null) return refreshing;
    // The shared scan has its own lifecycle. Passing one caller's signal here
    // let that caller's cancellation fail every other waiter.
    const controller = new AbortController();
    refreshController = controller;
    refreshing = (async () => {
      do {
        dirty = false;
        const rows = await original.call(listState, controller.signal);
        if (!active) return cold;
        const live = liveSessions();
        const liveIds = new Set(live.map(session => session.id));
        const previousCold = cold;
        const known = new Set(liveIds);
        for (const row of previousCold?.rows || []) known.add(row.sessionId);
        cold = { rows: rows.filter(row => !liveIds.has(row.sessionId)), at: Date.now() };
        stats.coldRefreshes += 1;
        if (active) {
          saveColdRows(cold);
          // A restored cache can be incomplete: a Session that was live when
          // the previous process stopped was never in its cold half. The
          // sidebar reads the list once per connection, so the refreshed rows
          // must be pushed as additions or they stay hidden until a reload.
          if (previousCold !== null) {
            for (const row of cold.rows) {
              if (known.has(row.sessionId)) continue;
              try {
                if (typeof ctx.emit === 'function') {
                  ctx.emit('api-session/added', row);
                  stats.announced += 1;
                }
              } catch (error) {
                note(`list cache announce failed: ${String(error && error.message || error)}`);
              }
            }
            // The other direction has the same one-read-per-connection
            // problem: a row deleted while the Host was down used to linger
            // in the restored cache until a full page reload.
            const present = new Set(rows.map(row => row.sessionId));
            for (const row of previousCold.rows) {
              if (!row || present.has(row.sessionId)) continue;
              try {
                if (typeof ctx.emit === 'function') {
                  ctx.emit('api-session/removed', row.sessionId);
                  stats.removed += 1;
                }
              } catch (error) {
                note(`list cache removal announce failed: ${String(error && error.message || error)}`);
              }
            }
          }
        }
      } while (dirty && active);
      return cold;
    })()
      .catch((error) => {
        if (!active) return cold;
        stats.failures += 1;
        if (foreground) throw error;
        note(`list cache refresh failed: ${String(error && error.message || error)}`);
        return cold;
      })
      .finally(() => {
        if (refreshController === controller) refreshController = null;
        const again = dirty;
        refreshing = null;
        if (again && active) void refresh(false);
      });
    return refreshing;
  };

  /** Merge fresh live summaries over the already-sorted cold rows. */
  const compose = () => {
    const live = liveSessions();
    const liveIds = new Set(live.map(session => session.id));
    const liveRows = [];
    for (const session of live) {
      try {
        liveRows.push(listState.summaryFor(session));
      } catch {
        return null; // preserve stock behavior instead of silently dropping a Session
      }
    }
    liveRows.sort((left, right) => right.updatedAt - left.updatedAt);
    const coldRows = cold?.rows || [];
    if (!liveIds.size) return coldRows.slice();
    const items = [];
    let coldIndex = 0;
    let liveIndex = 0;
    while (coldIndex < coldRows.length || liveIndex < liveRows.length) {
      const coldRow = coldRows[coldIndex];
      if (coldRow && liveIds.has(coldRow.sessionId)) { coldIndex += 1; continue; }
      const liveRow = liveRows[liveIndex];
      if (!coldRow || (liveRow && liveRow.updatedAt > coldRow.updatedAt)) {
        items.push(liveRow);
        liveIndex += 1;
      } else {
        items.push(coldRow);
        coldIndex += 1;
      }
    }
    return items;
  };

  const wrappedList = async function list(signal) {
    const abortIf = () => { if (signal?.aborted) throw signal.reason || new Error('session list aborted'); };
    abortIf();
    if (!active) return original.call(listState, signal);
    if (restoredFromDisk) {
      // Rows from the previous process answer this request; correctness comes
      // from a refresh that starts once the first paint and its follow-up
      // requests have had the Host to themselves.
      restoredFromDisk = false;
      restoreTimer = setTimeout(() => {
        restoreTimer = null;
        if (active) void refresh(false);
      }, RESTORE_REFRESH_DELAY_MS);
      restoreTimer.unref?.();
    }
    const age = cold === null ? Number.POSITIVE_INFINITY : Date.now() - cold.at;
    if (cold === null) {
      if (refreshing !== null) await refreshing;
      else await refresh(true);
      abortIf();
      if (cold === null) return original.call(listState, signal);
      stats.served += 1;
      return compose() || original.call(listState, signal);
    }
    // Serve immediately; a stale cold half is refreshed out of band.
    if (age > COLD_TTL_MS && refreshing === null) {
      void refresh(false);
    }
    abortIf();
    stats.served += 1;
    return compose() || original.call(listState, signal);
  };

  // A new Session is live from its creation, so the cold half only needs a
  // sweep when the set of cold Sessions can change: detach (a row may be
  // missing) and deletion (a row may be stale).
  const bump = (event) => {
    if (!active) return;
    try {
      if (refreshing !== null) { dirty = true; return; }
      // Deletion notifies before the files disappear. A trailing pass starts
      // after that work and coalesces bursts instead of dropping the event.
      if (bumpTimer !== null) clearTimeout(bumpTimer);
      bumpTimer = setTimeout(() => {
        bumpTimer = null;
        if (active) void refresh(false);
      }, EVENT_DELETE_SETTLE_MS);
      bumpTimer.unref?.();
    } catch (error) {
      note(`list cache ${event} hook failed: ${String(error && error.message || error)}`);
    }
  };
  /**
   * Persist rows added by a subagent teardown without forcing a corpus scan.
   * Debounced: a team can dispose several children in one burst.
   */
  const scheduleColdSave = () => {
    if (!active || saveColdTimer !== null) return;
    saveColdTimer = setTimeout(() => {
      saveColdTimer = null;
      if (active && cold !== null) saveColdRows(cold);
    }, 4000);
    saveColdTimer.unref?.();
  };
  const disposers = [];
  const on = (name, listener) => {
    const dispose = ctx.on(name, listener);
    if (typeof dispose === 'function') disposers.push(dispose);
  };
  // A detached Session becomes a cold row at that moment: summarize it before
  // the object goes away so a reload in the same second still lists it.
  try {
    on('session/disposed', (session) => {
      let subagent = false;
      try {
        if (cold !== null && typeof session?.id === 'string') {
          const summary = listState.summaryFor(session);
          cold.rows = [summary, ...cold.rows.filter(row => row.sessionId !== session.id)]
            .sort((left, right) => right.updatedAt - left.updatedAt);
          // Subagent rows are hidden by the sidebar. Their repeated teardown
          // must not trigger a full corpus scan each time; a normal Session
          // still refreshes, because it can be deleted or renamed.
          subagent = summary?.origin === 'subagent' || session?.header?.origin === 'subagent';
        }
      } catch {
        /* the sweep below is the fallback */
      }
      if (subagent) scheduleColdSave();
      else bump('session/disposed');
    });
  } catch (error) {
    note(`list cache cannot observe session/disposed: ${String(error && error.message || error)}`);
  }
  // New Sessions are already live, so `session/created` must not scan the cold
  // corpus. Only detach/delete can change the cold half.
  // Warm the cache after boot only when no request has already done so.
  try {
    const timer = setTimeout(() => { if (active && cold === null) void refresh(false); }, 3000);
    timer.unref?.();
    disposers.push(() => clearTimeout(timer));
  } catch {
    /* warming is optional */
  }
  proto.list = wrappedList;
  const mark = { stats: () => ({ ...stats, coldRows: cold?.rows.length ?? 0, coldAgeMs: cold === null ? null : Date.now() - cold.at }) };
  proto[MARK] = mark;
  if (typeof ctx.effect === 'function') ctx.effect(() => () => {
    active = false;
    if (restoreTimer !== null) { clearTimeout(restoreTimer); restoreTimer = null; }
    if (bumpTimer !== null) { clearTimeout(bumpTimer); bumpTimer = null; }
    if (saveColdTimer !== null) { clearTimeout(saveColdTimer); saveColdTimer = null; }
    try { refreshController?.abort(); } catch { /* already gone */ }
    refreshController = null;
    for (const dispose of disposers.splice(0)) { try { dispose(); } catch { /* best effort */ } }
    if (proto.list === wrappedList) proto.list = original;
    if (proto[MARK] === mark) delete proto[MARK];
  });
  return true;
}

/**
 * Install the list acceleration on the live host services.
 * @param ctx - plugin context carrying the injected services.
 * @returns which hooks were installed.
 */
export function installListAccel(ctx) {
  const installed = { headers: false, list: false, reasons: [] };
  if (process.env.FAIRY_SKIN_LIST_ACCEL === 'off') {
    note('list accel disabled by FAIRY_SKIN_LIST_ACCEL=off');
    installed.reasons.push('disabled');
    return installed;
  }
  const lookup = typeof ctx.get === 'function' ? (name) => ctx.get(name) : undefined;
  if (lookup === undefined) {
    // Route-level tests pass a bare ctx: nothing to patch, and nothing to say.
    installed.reasons.push('no-service-lookup');
    return installed;
  }
  try {
    const persistence = lookup('sessionPersistence');
    if (persistence === undefined) installed.reasons.push('no-persistence');
    else installed.headers = installHeaderMemo(ctx, persistence);
    if (persistence !== undefined && installed.headers === false) installed.reasons.push('persistence-shape');
  } catch (error) {
    note(`list accel: persistence hook failed: ${String(error && error.message || error)}`);
    installed.reasons.push('persistence-error');
  }

  const attach = () => {
    let controller;
    try {
      controller = lookup('sessionController');
    } catch {
      controller = undefined;
    }
    if (controller === undefined) {
      installed.reasons.push('no-controller');
      return false;
    }
    const listState = controller.listState;
    const proto = listState && Object.getPrototypeOf(listState);
    if (proto === undefined || typeof proto.list !== 'function') { installed.reasons.push('controller-list-shape'); return false; }
    if (typeof proto.summaryFor !== 'function') { installed.reasons.push('controller-summary-shape'); return false; }
    try {
      installed.list = installColdListCache(ctx, controller);
    } catch (error) {
      note(`list accel: controller hook failed: ${String(error && error.message || error)}`);
      installed.reasons.push('controller-error');
    }
    return installed.list;
  };

  if (!attach()) {
    // The controller registers its list state during its own init, which can
    // land after this plugin's apply: retry briefly instead of polling forever.
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (attach() || attempts >= 40) clearInterval(timer);
    }, 250);
    timer.unref?.();
    try {
      ctx.effect(() => () => clearInterval(timer));
    } catch {
      /* the interval unrefs itself and stops on its own */
    }
  }
  note(`list accel headers=${installed.headers} list=${installed.list}${installed.reasons.length ? ` reasons=${installed.reasons.join(',')}` : ''}`);
  return installed;
}

/** Read the acceleration counters (used by the temporary debug route). */
export function listAccelStats(ctx) {
  try {
    const persistence = ctx.get('sessionPersistence');
    const headerMark = persistence && Object.getPrototypeOf(persistence)[Symbol.for('fairy-skin.list-accel.header')];
    const controller = ctx.get('sessionController');
    const listState = controller && controller.listState;
    const listMark = listState && Object.getPrototypeOf(listState)[MARK];
    return {
      headers: headerMark === undefined ? null : headerMark.stats(),
      list: listMark === undefined ? null : listMark.stats(),
    };
  } catch (error) {
    return { error: String(error && error.message || error) };
  }
}
