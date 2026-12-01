/** 坐标系转换：WGS-84 / GCJ-02 / BD-09 互转，纯本地计算，不消耗任何配额。
 *  外来数据（GPX、OSM、第三方坐标）落到高德/腾讯底图前必须转成 GCJ-02。 */
const A = 6378245.0;
const EE = 0.00669342162296594323;
const X_PI = (Math.PI * 3000.0) / 180.0;

function transformLat(x, y) {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x, y) {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0;
  return ret;
}

/** 中国境外不做偏移（GCJ-02 只在国内生效）。 */
export function outOfChina([lng, lat]) {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

export function wgs84ToGcj02(lngLat) {
  const [lng, lat] = lngLat;
  if (outOfChina(lngLat)) return [lng, lat];
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * Math.PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * Math.PI);
  return [lng + dLng, lat + dLat];
}

export function gcj02ToWgs84(lngLat) {
  if (outOfChina(lngLat)) return [...lngLat];
  let [wLng, wLat] = lngLat;
  for (let i = 0; i < 6; i += 1) {
    const [gLng, gLat] = wgs84ToGcj02([wLng, wLat]);
    wLng -= gLng - lngLat[0];
    wLat -= gLat - lngLat[1];
  }
  return [wLng, wLat];
}

export function gcj02ToBd09(lngLat) {
  const [lng, lat] = lngLat;
  const z = Math.sqrt(lng * lng + lat * lat) + 0.00002 * Math.sin(lat * X_PI);
  const theta = Math.atan2(lat, lng) + 0.000003 * Math.cos(lng * X_PI);
  return [z * Math.cos(theta) + 0.0065, z * Math.sin(theta) + 0.006];
}

export function bd09ToGcj02(lngLat) {
  const [lng, lat] = lngLat;
  const x = lng - 0.0065;
  const y = lat - 0.006;
  const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI);
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI);
  return [z * Math.cos(theta), z * Math.sin(theta)];
}

export const COORD_SYSTEMS = Object.freeze(['wgs84', 'gcj02', 'bd09']);

/** 任意两种坐标系互转；同坐标系直接返回。 */
export function convertCoordinate(lngLat, from, to) {
  if (from === to) return [...lngLat];
  if (from === 'wgs84' && to === 'gcj02') return wgs84ToGcj02(lngLat);
  if (from === 'gcj02' && to === 'wgs84') return gcj02ToWgs84(lngLat);
  if (from === 'gcj02' && to === 'bd09') return gcj02ToBd09(lngLat);
  if (from === 'bd09' && to === 'gcj02') return bd09ToGcj02(lngLat);
  if (from === 'wgs84' && to === 'bd09') return gcj02ToBd09(wgs84ToGcj02(lngLat));
  if (from === 'bd09' && to === 'wgs84') return gcj02ToWgs84(bd09ToGcj02(lngLat));
  throw new Error(`unsupported coordinate conversion ${from} -> ${to}`);
}
