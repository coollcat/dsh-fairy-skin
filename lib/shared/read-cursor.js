/**
 * Read cursors: one rule shared by the Host and the Web client.
 *
 * The Host (`lib/home.js`) decides whether a Session is unread and keeps its
 * cursor monotonic; the client decides whether a board row may come back,
 * which version an acknowledgement carries, and whether a live read is a
 * repeat. Those questions used to be answered by five separate copies, and a
 * fix in one place left another answering from the old rule.
 *
 * `tools/parts.mjs` inlines this file into the client bundle (its `export`
 * keywords stripped), so the browser and the Host execute the same text.
 * Keep it dependency-free: it runs in both realms.
 */

/**
 * Has the log produced anything the cursor has not seen?
 *
 * `size` is the discriminator when both sides know it: every event appends
 * bytes, while a compression or format rewrite moves mtime without adding
 * output. A cursor recorded before sizes existed has size 0, which means
 * "unknown", not "read zero bytes", so the timestamp alone decides there.
 *
 * @param log - current log version `{ ms, size? }`.
 * @param cursor - last acknowledged version, or undefined.
 * @returns whether the log is newer than the cursor.
 */
export function logIsNewer(log, cursor) {
  const ms = Number(log && log.ms);
  if (!Number.isFinite(ms) || ms <= 0) return false;
  const base = Number(cursor && cursor.ms);
  if (!cursor || !Number.isFinite(base)) return true;
  const logSize = Number(log.size);
  const cursorSize = Number(cursor.size);
  if (!Number.isFinite(logSize) || logSize <= 0 || !Number.isFinite(cursorSize) || cursorSize <= 0) {
    return ms > base;
  }
  return logSize > cursorSize;
}

/**
 * Keep the furthest cursor the owner has reached; versions never rewind.
 *
 * @param current - stored cursor, or undefined.
 * @param next - candidate cursor.
 * @returns the cursor to store.
 */
export function laterCursor(current, next) {
  if (!current || !Number.isFinite(current.ms) || next.ms > current.ms) return next;
  if (next.ms === current.ms && Number.isFinite(next.size) && next.size > (Number(current.size) || 0)) return next;
  return current;
}

/**
 * The version an acknowledgement carries for one rendered log.
 *
 * The cursor is the log version the client rendered, never the request's
 * arrival time, and it may not rewind: stamping it forward past a legacy
 * cursor with a later timestamp is what lets a single read clear the row.
 *
 * @param log - log version the row was rendered from.
 * @param now - current clock, injectable for tests.
 * @returns `{ ms, size? }` with `ms` never older than `now`.
 */
export function ackVersion(log, now = Date.now()) {
  const ms = Math.max(now, Number(log && log.ms) || 0);
  const size = Number(log && log.size);
  return Number.isFinite(size) && size >= 0 ? { ms, size } : { ms };
}

/**
 * Stable identity of a version for repeat detection (live read acks).
 *
 * Size is the discriminator: a nonempty log with the same byte size needs no
 * repeat acknowledgement even when the observation clock moved.
 *
 * @param version - `{ ms, size? }`.
 * @returns a key, or '' without a version.
 */
export function versionKey(version) {
  if (!version) return '';
  const size = Number(version.size);
  return Number.isFinite(size) && size > 0
    ? 'size:' + size
    : 'empty:' + (Number(version.ms) || 0);
}
