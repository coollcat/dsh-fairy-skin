// Adapted from dsh-map-tools 0.7.3 (MIT, Copyright 2026 HorusJiang).
// See ../../NOTICE. Pure geometry helpers; no I/O.
export const MAX_GEOMETRY_POINTS = 200;
const COORD_DECIMALS = 5;
const PI = Math.PI;
const A = 6378245.0;
const EE = 0.00669342162296594323;

function round(value, decimals = COORD_DECIMALS) {
  const factor = 10 ** decimals;
  const result = Math.round(value * factor) / factor;
  return Object.is(result, -0) ? 0 : result;
}
export function isValidLngLat(point) {
  return Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])
    && point[0] >= -180 && point[0] <= 180 && point[1] >= -90 && point[1] <= 90;
}
export function parseLngLat(value) {
  if (typeof value !== 'string') return null;
  const parts = value.trim().split(',');
  if (parts.length !== 2) return null;
  const point = [Number(parts[0]), Number(parts[1])];
  return isValidLngLat(point) ? point : null;
}
export function formatLngLat(point) {
  return `${point[0]},${point[1]}`;
}
export function parseWaypoints(value, max = 16) {
  if (typeof value !== 'string' || value.trim() === '') return [];
  return value.split(';').map(parseLngLat).filter(Boolean).slice(0, max);
}
export function decodeAmapPolyline(text) {
  if (typeof text !== 'string' || text === '') return [];
  const points = [];
  for (const chunk of text.split(';')) {
    const point = parseLngLat(chunk);
    if (point) points.push(point);
  }
  return points;
}
export function dedupeGeometry(points) {
  const out = [];
  let lastKey = '';
  for (const point of points || []) {
    if (!isValidLngLat(point)) continue;
    const clean = [round(point[0]), round(point[1])];
    const key = `${clean[0]},${clean[1]}`;
    if (key === lastKey) continue;
    lastKey = key;
    out.push(clean);
  }
  return out;
}
function perpendicularDistance(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(point[0] - a[0], point[1] - a[1]);
  const t = ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy);
  const clamped = Math.max(0, Math.min(1, t));
  return Math.hypot(point[0] - (a[0] + clamped * dx), point[1] - (a[1] + clamped * dy));
}
function douglasPeucker(flat, tolerance) {
  const n = flat.length;
  if (n <= 2) return n === 2 ? [0, 1] : [0];
  const keep = new Array(n).fill(false);
  keep[0] = true; keep[n - 1] = true;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    if (last <= first + 1) continue;
    let maxDistance = -1, maxIndex = -1;
    for (let i = first + 1; i < last; i += 1) {
      const distance = perpendicularDistance(flat[i], flat[first], flat[last]);
      if (distance > maxDistance) { maxDistance = distance; maxIndex = i; }
    }
    if (maxIndex >= 0 && maxDistance > tolerance) {
      keep[maxIndex] = true;
      stack.push([first, maxIndex], [maxIndex, last]);
    }
  }
  return keep.flatMap((value, index) => value ? [index] : []);
}
function decimate(indices, maxPoints) {
  if (indices.length <= maxPoints) return [...indices];
  const out = [];
  const step = (indices.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    const index = indices[Math.round(i * step)];
    if (index !== undefined && out[out.length - 1] !== index) out.push(index);
  }
  const last = indices[indices.length - 1];
  if (last !== undefined && out[out.length - 1] !== last) out.push(last);
  return out;
}
export function simplifyGeometry(points, maxPoints = MAX_GEOMETRY_POINTS) {
  const limit = Math.max(2, Math.floor(maxPoints));
  const clean = dedupeGeometry(points);
  if (clean.length <= 2) return clean;
  const lat0 = clean.reduce((sum, point) => sum + point[1], 0) / clean.length;
  const scaleX = Math.max(0.01, Math.cos(lat0 * PI / 180));
  const flat = clean.map((point) => [point[0] * scaleX, point[1]]);
  const xs = flat.map((point) => point[0]), ys = flat.map((point) => point[1]);
  const diagonal = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  let tolerance = Math.max(diagonal / 1000, 1e-7);
  let indices = douglasPeucker(flat, tolerance);
  for (let i = 0; i < 12 && indices.length > limit; i += 1) {
    tolerance *= 2;
    indices = douglasPeucker(flat, tolerance);
  }
  if (indices.length > limit) indices = decimate(indices, limit);
  return indices.map((index) => clean[index]).filter(isValidLngLat);
}
export function encodeGeometry(points) {
  return points.map(formatLngLat).join(';');
}
export function shortPlaceName(formatted, strip) {
  const original = (formatted || '').trim();
  const prefixes = strip.filter((part) => typeof part === 'string' && part !== '');
  let text = original;
  for (let changed = true; changed;) {
    changed = false;
    for (const part of prefixes) {
      if (text.startsWith(part)) { text = text.slice(part.length); changed = true; }
    }
  }
  text = text.replace(/[(（][^)）]*[)）]\s*$/, '').trim();
  return text || original;
}

function outOfChina(lng, lat) {
  return !(lng > 73.66 && lng < 135.05 && lat > 3.86 && lat < 53.55);
}
function transformLat(x, y) {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
  r += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
  return r;
}
function transformLng(x, y) {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(x * PI)) * 2 / 3;
  r += (20 * Math.sin(x / 3 * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
  r += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
  return r;
}
export function wgs84ToGcj02(lng, lat) {
  if (outOfChina(lng, lat)) return [lng, lat];
  let dLat = transformLat(lng - 105, lat - 35);
  let dLng = transformLng(lng - 105, lat - 35);
  const radLat = lat / 180 * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = dLat * 180 / (A * (1 - EE) / (magic * sqrtMagic) * PI);
  dLng = dLng * 180 / (A / sqrtMagic * Math.cos(radLat) * PI);
  return [round(lng + dLng, 6), round(lat + dLat, 6)];
}
export function geometryToGcj02(points) {
  return dedupeGeometry((points || []).map((point) => wgs84ToGcj02(point[0], point[1])));
}
export const isValidGeometryPoint = isValidLngLat;
export const convertWgsGeometry = geometryToGcj02;
export function gcj02ToWgs84(lng, lat) {
  if (outOfChina(lng, lat)) return [lng, lat];
  let wgsLng = lng, wgsLat = lat;
  for (let i = 0; i < 5; i += 1) {
    const [gcjLng, gcjLat] = wgs84ToGcj02(wgsLng, wgsLat);
    wgsLng += lng - gcjLng;
    wgsLat += lat - gcjLat;
  }
  return [round(wgsLng, 6), round(wgsLat, 6)];
}
