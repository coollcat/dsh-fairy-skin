/** Runtime configuration supplied by Fairy; no config file or settings service is read here. */
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_QPS = 2;

export function normalizeMapConfig(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('map engine getConfig() must return an object');
  }
  const provider = input.provider ?? 'amap';
  if (provider !== 'amap' && provider !== 'osm' && provider !== 'tencent') {
    throw new TypeError('map engine provider must be "amap", "tencent" or "osm"');
  }
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('map engine timeoutMs must be a positive finite number');
  }
  const maxQps = input.maxQps ?? DEFAULT_MAX_QPS;
  if (!Number.isFinite(maxQps) || maxQps <= 0) {
    throw new TypeError('map engine maxQps must be a positive finite number');
  }
  const amapKey = typeof input.amapKey === 'string' ? input.amapKey.trim() : '';
  const tencentKey = typeof input.tencentKey === 'string' ? input.tencentKey.trim() : '';
  return { provider, amapKey, tencentKey, timeoutMs, maxQps };
}
