// Photon client adapted from dsh-map-tools@0.7.3
// (MIT License, Copyright (c) 2026 HorusJiang). See ../NOTICE.md.
import { gcj02ToWgs84, isValidGeometryPoint, wgs84ToGcj02 } from '../geo.js';
import { stringValue } from '../json.js';
import { fetchJson } from './http.js';

const PUBLIC_PHOTON = 'https://photon.komoot.io';

export class PhotonClient {
  constructor(options) { this.opts = options; }

  async get(path, params, signal) {
    const url = new URL(`${this.opts.baseUrl ?? PUBLIC_PHOTON}${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
    }
    return fetchJson(url, {
      signal,
      timeoutMs: this.opts.timeoutMs,
      provider: 'Photon',
      fetchImpl: this.opts.fetchImpl,
      networkHint: '免费地理编码服务可能不可达；请直接提供坐标，或配置高德 AMAP_API_KEY。',
    });
  }

  async geocode(query, signal) {
    const body = await this.get('/api/', { q: query, limit: '1', lang: this.opts.lang ?? 'zh' }, signal);
    const features = Array.isArray(body?.features) ? body.features : [];
    const first = features.find((feature) => isValidGeometryPoint(feature?.geometry?.coordinates));
    const wgs = first?.geometry?.coordinates;
    if (!wgs) throw new Error(`Photon 未找到地址：${query}。请直接提供 "lng,lat" 坐标，或配置 AMAP_API_KEY。`);
    const props = first.properties ?? {};
    return {
      provider: 'photon',
      formatted: stringValue(props.name) || query,
      location: wgs84ToGcj02(wgs[0], wgs[1]),
      city: stringValue(props.city),
      district: stringValue(props.state),
    };
  }

  async reverseGeocode(location, signal) {
    const [lng, lat] = gcj02ToWgs84(location[0], location[1]);
    const body = await this.get('/reverse', { lon: String(lng), lat: String(lat), lang: this.opts.lang ?? 'zh' }, signal);
    const first = Array.isArray(body?.features) ? body.features[0] : undefined;
    if (!first) throw new Error('Photon 逆地理编码未返回结果；请配置 AMAP_API_KEY 或稍后重试。');
    const props = first.properties ?? {};
    return {
      provider: 'photon',
      formatted: [props.name, props.city, props.state].map(stringValue).filter(Boolean).join('，') || `${location[0]},${location[1]}`,
      location,
      city: stringValue(props.city),
      district: stringValue(props.state),
    };
  }

  dispose() {}
}
