/** Shared coordinate helpers. Public tool coordinates are always GCJ-02. */
export function isValidLngLat(value) {
  return Array.isArray(value)
    && value.length >= 2
    && Number.isFinite(value[0])
    && Number.isFinite(value[1])
    && value[0] >= -180
    && value[0] <= 180
    && value[1] >= -90
    && value[1] <= 90;
}

export function parseLngLat(text) {
  if (typeof text !== 'string') return null;
  const match = /^\s*(-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*,\s*(-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*$/i.exec(text);
  if (!match) return null;
  const point = [Number(match[1]), Number(match[2])];
  return isValidLngLat(point) ? point : null;
}

export function formatLngLat(point) {
  return `${point[0]},${point[1]}`;
}

export function parseWaypointList(text, max = 16) {
  if (text === undefined || text === '') return [];
  if (typeof text !== 'string') throw new TypeError('waypoints must be a semicolon-separated coordinate string');
  const chunks = text.split(';').map((part) => part.trim()).filter(Boolean);
  if (chunks.length > max) throw new Error(`waypoints 最多支持 ${max} 个途经点`);
  const points = chunks.map((chunk) => {
    const point = parseLngLat(chunk);
    if (!point) throw new Error(`无效途经点坐标：${chunk}（应为 "lng,lat"）`);
    return point;
  });
  return points;
}
