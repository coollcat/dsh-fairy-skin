// Adapted from dsh-map-tools 0.7.3 (MIT, Copyright 2026 HorusJiang).
// See ../../NOTICE. Pure geometry helpers; no I/O.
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
