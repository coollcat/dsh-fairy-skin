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

import { statSync } from 'node:fs';

const MARK = Symbol.for('fairy-skin.list-accel.v2');
const HEADER_CACHE_LIMIT = 8192;
/** Age after which the cold half is refreshed in the background. */
const COLD_TTL_MS = 120000;
/** Minimum gap between background refreshes triggered by lifecycle events. */
const EVENT_REFRESH_MS = 5000;

/** One line on stdout: plugin loggers may be level-filtered, boot logs are not. */
function note(message) {
  try {
    process.stdout.write(`[fairy-skin] ${message}\n`);
  } catch {
    /* a closed stdout must not break the host */
  }
}

/**
 * Memoize the header parse of one session generation, revalidated by stat.
 * @param persistence - composed Session persistence service instance.
 * @returns whether the private hook was found and wrapped.
 */
function installHeaderMemo(persistence) {
  const proto = persistence && Object.getPrototypeOf(persistence);
  if (!proto || typeof proto.readGenerationHeader !== 'function') return false;
  if (proto[Symbol.for('fairy-skin.list-accel.header')]) return true;
  const original = proto.readGenerationHeader;
  const cache = new Map();
  let hits = 0;
  let misses = 0;
  proto.readGenerationHeader = async function readGenerationHeader(selected, expectedId, signal) {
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
    const hit = cache.get(path);
    if (hit !== undefined && hit.key === key) {
      hits += 1;
      return hit.value;
    }
    const value = await original.call(this, selected, expectedId, signal);
    misses += 1;
    if (cache.size >= HEADER_CACHE_LIMIT) cache.clear();
    cache.set(path, { key, value });
    return value;
  };
  proto[Symbol.for('fairy-skin.list-accel.header')] = { cache, stats: () => ({ hits, misses, size: cache.size }) };
  return true;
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
  if (proto[MARK]) return true;

  const original = proto.list;
  let cold = null; // { rows: SessionSummary[], at: number }
  let refreshing = null;
  let lastEventRefresh = 0;
  const stats = { served: 0, coldRefreshes: 0, failures: 0 };

  const liveSessions = () => {
    try {
      const sessions = listState.ctx?.sessions;
      return typeof sessions?.list === 'function' ? sessions.list() : [];
    } catch {
      return [];
    }
  };

  /** Recompute the cold half; never throws into a caller. */
  const refresh = (signal) => {
    if (refreshing !== null) return refreshing;
    refreshing = (async () => {
      const rows = await original.call(listState, signal);
      const liveIds = new Set(liveSessions().map(session => session.id));
      cold = { rows: rows.filter(row => !liveIds.has(row.sessionId)), at: Date.now() };
      stats.coldRefreshes += 1;
      return cold;
    })()
      .catch((error) => {
        stats.failures += 1;
        note(`list cache refresh failed: ${String(error && error.message || error)}`);
        return cold;
      })
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  };

  /** Merge fresh live summaries over the cached cold rows. */
  const compose = () => {
    const live = liveSessions();
    const liveIds = new Set(live.map(session => session.id));
    const rows = cold === null ? [] : cold.rows.filter(row => !liveIds.has(row.sessionId));
    const items = [...rows];
    for (const session of live) {
      try {
        items.push(listState.summaryFor(session));
      } catch {
        /* a Session whose summary cannot be built is left to the next scan */
      }
    }
    items.sort((left, right) => right.updatedAt - left.updatedAt);
    return items;
  };

  proto.list = async function list(signal) {
    const age = cold === null ? Number.POSITIVE_INFINITY : Date.now() - cold.at;
    if (cold === null) {
      await refresh(signal);
      stats.served += 1;
      return compose();
    }
    // Serve immediately; a stale cold half is refreshed out of band.
    if (age > COLD_TTL_MS && refreshing === null) {
      void refresh(undefined);
    }
    stats.served += 1;
    return compose();
  };

  proto[MARK] = { stats: () => ({ ...stats, coldRows: cold?.rows.length ?? 0, coldAgeMs: cold === null ? null : Date.now() - cold.at }) };

  // A new Session is live from its creation, so the cold half only needs a
  // sweep when the set of cold Sessions can change: detach (a row may be
  // missing) and deletion (a row may be stale).
  const bump = (event) => {
    try {
      const now = Date.now();
      if (now - lastEventRefresh < EVENT_REFRESH_MS) return;
      lastEventRefresh = now;
      void refresh(undefined);
    } catch (error) {
      note(`list cache ${event} hook failed: ${String(error && error.message || error)}`);
    }
  };
  // A detached Session becomes a cold row at that moment: summarize it before
  // the object goes away so a reload in the same second still lists it.
  try {
    ctx.on('session/disposed', (session) => {
      try {
        if (cold !== null && typeof session?.id === 'string') {
          const summary = listState.summaryFor(session);
          cold.rows = [summary, ...cold.rows.filter(row => row.sessionId !== session.id)];
        }
      } catch {
        /* the sweep below is the fallback */
      }
      bump('session/disposed');
    });
  } catch (error) {
    note(`list cache cannot observe session/disposed: ${String(error && error.message || error)}`);
  }
  try {
    ctx.on('session/created', () => bump('session/created'));
  } catch (error) {
    note(`list cache cannot observe session/created: ${String(error && error.message || error)}`);
  }
  // Warm the cache after boot so the first paint does not pay for the sweep.
  try {
    const timer = setTimeout(() => { void refresh(undefined); }, 3000);
    timer.unref?.();
    ctx.effect(() => () => clearTimeout(timer));
  } catch {
    /* warming is optional */
  }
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
    else installed.headers = installHeaderMemo(persistence);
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
