// WGS84 -> GCJ-02 (Amap/China offset). Reads OSRM geojson on stdin or a path,
// prints GCJ-02 coordinate pairs for GenUI map routes.
import { readFileSync } from 'node:fs';
const PI = Math.PI, A = 6378245.0, EE = 0.00669342162296594323;
function outOfChina(lng, lat) { return !(lng > 73.66 && lng < 135.05 && lat > 3.86 && lat < 53.55); }
function transformLat(x, y) { let r = -100 + 2*x + 3*y + 0.2*y*y + 0.1*x*y + 0.2*Math.sqrt(Math.abs(x)); r += (20*Math.sin(6*x*PI) + 20*Math.sin(2*x*PI))*2/3; r += (20*Math.sin(y*PI) + 40*Math.sin(y/3*PI))*2/3; r += (160*Math.sin(y/12*PI) + 320*Math.sin(y*PI/30))*2/3; return r; }
function transformLng(x, y) { let r = 300 + x + 2*y + 0.1*x*x + 0.1*x*y + 0.1*Math.sqrt(Math.abs(x)); r += (20*Math.sin(6*x*PI) + 20*Math.sin(2*x*PI))*2/3; r += (20*Math.sin(x*PI) + 40*Math.sin(x/3*PI))*2/3; r += (150*Math.sin(x/12*PI) + 300*Math.sin(x/30*PI))*2/3; return r; }
export function wgs84ToGcj02(lng, lat) {
  if (outOfChina(lng, lat)) return [lng, lat];
  let dLat = transformLat(lng - 105, lat - 35), dLng = transformLng(lng - 105, lat - 35);
  const radLat = lat / 180 * PI; let magic = Math.sin(radLat); magic = 1 - EE*magic*magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = dLat * 180 / (A * (1 - EE) / (magic * sqrtMagic) * PI);
  dLng = dLng * 180 / (A / sqrtMagic * Math.cos(radLat) * PI);
  return [+(lng + dLng).toFixed(6), +(lat + dLat).toFixed(6)];
}
// CLI
const arg = process.argv[2];
if (arg) {
  const d = JSON.parse(readFileSync(arg, 'utf8'));
  const coords = d.routes?.[0]?.geometry?.coordinates || d.coordinates || [];
  const out = coords.map(([lng, lat]) => wgs84ToGcj02(lng, lat));
  console.log(JSON.stringify(out));
  console.error('converted', out.length, 'points; first', out[0], 'last', out.at(-1));
}
