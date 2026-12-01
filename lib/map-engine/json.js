/** Strict JSON normalization shared by every provider and tool boundary. */
export function stringValue(value) {
  if (Array.isArray(value)) return stringValue(value[0]);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

export function finiteNumber(value, fallback = 0) {
  if (value === '' || value === null || value === undefined) return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function nonNegativeNumber(value, fallback = 0) {
  return Math.max(0, finiteNumber(value, fallback));
}

export function optionalNonNegativeNumber(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

/** Remove undefined/non-finite values recursively without mutating provider data. */
export function losslessJson(value, stack = new Set()) {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
    return undefined;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : undefined;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value !== 'object') return undefined;
  if (stack.has(value)) throw new TypeError('map engine output contains a circular value');
  stack.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry) => losslessJson(entry, stack)).filter((entry) => entry !== undefined);
    }
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      const clean = losslessJson(entry, stack);
      if (clean !== undefined) {
        Object.defineProperty(out, key, { value: clean, enumerable: true, configurable: true, writable: true });
      }
    }
    return out;
  } finally {
    stack.delete(value);
  }
}
