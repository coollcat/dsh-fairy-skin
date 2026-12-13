// Adapted from dsh-map-tools 0.7.3 (MIT, Copyright 2026 HorusJiang).
// See ../../NOTICE. Pure geometry helpers; no I/O.
// Coordinate conversion itself lives in ./coord.js: the two copies used to be
// maintained here and there, and they had already drifted apart.
import { gcj02ToWgs84 as convertGcj02ToWgs84, wgs84ToGcj02 as convertWgs84ToGcj02 } from './coord.js';

const COORD_DECIMALS = 5;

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
  // Number('') is 0: an omitted half must be rejected, not read as the equator
  // or the prime meridian.
  if (parts[0].trim() === '' || parts[1].trim() === '') return null;
  const point = [Number(parts[0]), Number(parts[1])];
  return isValidLngLat(point) ? point : null;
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
export function wgs84ToGcj02(lng, lat) {
  const [outLng, outLat] = convertWgs84ToGcj02([lng, lat]);
  return [round(outLng, 6), round(outLat, 6)];
}
export function geometryToGcj02(points) {
  return dedupeGeometry((points || []).map((point) => wgs84ToGcj02(point[0], point[1])));
}
export const isValidGeometryPoint = isValidLngLat;
export const convertWgsGeometry = geometryToGcj02;
export function gcj02ToWgs84(lng, lat) {
  const [outLng, outLat] = convertGcj02ToWgs84([lng, lat]);
  return [round(outLng, 6), round(outLat, 6)];
}
