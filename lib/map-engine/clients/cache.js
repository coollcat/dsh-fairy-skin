/**
 * Provider-neutral cache and pacing primitives shared by the map clients.
 *
 * Amap and Tencent both need a QPS gate and a bounded TTL cache. They used to
 * carry separate copies (Tencent's were plain unbounded Maps), so a long-lived
 * Host accumulated geocode/route keys and the two providers drifted on
 * eviction and expiry. Keep the primitives dependency-free and inject `now`
 * so tests can control the clock.
 */

/** Resolve after `ms`, rejecting with the caller's abort reason. */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(signal?.reason ?? new DOMException('The operation was aborted', 'AbortError'));
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => { cleanup(); resolve(); }, ms);
  });
}

/** Serialized minimum interval between requests. */
export class RateLimiter {
  constructor(intervalMs, now = Date.now) {
    this.intervalMs = intervalMs;
    this.now = now;
    this.tail = Promise.resolve();
    this.lastSend = 0;
  }

  acquire(signal) {
    const run = this.tail.then(async () => {
      const wait = Math.max(0, this.lastSend + this.intervalMs - this.now());
      if (wait > 0) await sleep(wait, signal);
      this.lastSend = this.now();
    });
    this.tail = run.catch(() => undefined);
    return run;
  }
}

/** Bounded TTL cache with LRU-ish recency on read. */
export class TtlCache {
  constructor(ttlMs, maxEntries = 300, now = Date.now) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.now = now;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key, value) {
    if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  clear() { this.store.clear(); }
}
