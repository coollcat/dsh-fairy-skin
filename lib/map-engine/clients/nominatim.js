// Nominatim client adapted from dsh-map-tools@0.7.3
// (MIT License, Copyright (c) 2026 HorusJiang). See ../NOTICE.md.
import { gcj02ToWgs84, wgs84ToGcj02 } from '../geo.js';
import { finiteNumber, stringValue } from '../json.js';
import { isValidLngLat } from '../types.js';
import { fetchJson } from './http.js';

const PUBLIC_NOMINATIM = 'https://nominatim.openstreetmap.org';

export class NominatimClient {
  constructor(options) { this.opts = options; }

  async get(path, params, signal) {
    const url = new URL(`${this.opts.baseUrl ?? PUBLIC_NOMINATIM}${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
    }
    return fetchJson(url, {
      signal,
      timeoutMs: this.opts.timeoutMs,
      provider: 'Nominatim',
      fetchImpl: this.opts.fetchImpl,
      headers: { 'User-Agent': this.opts.userAgent },
      networkHint: '免费地理编码服务可能不可达；请直接提供坐标，或配置高德 AMAP_API_KEY。',
    });
  }

  async geocode(query, signal) {
    const body = await this.get('/search', { format: 'jsonv2', q: query, limit: '1' }, signal);
    const entries = Array.isArray(body) ? body : [];
    const first = entries.find((entry) => isValidLngLat([finiteNumber(entry?.lon, NaN), finiteNumber(entry?.lat, NaN)]));
    if (!first) throw new Error(`Nominatim 未找到地址：${query}。请直接提供 "lng,lat" 坐标，或配置 AMAP_API_KEY。`);
    const wgs = [finiteNumber(first.lon, NaN), finiteNumber(first.lat, NaN)];
    const address = first.address ?? {};
    return {
      provider: 'nominatim',
      formatted: stringValue(first.display_name) || query,
      location: wgs84ToGcj02(wgs[0], wgs[1]),
      city: stringValue(address.city) || stringValue(address.town) || stringValue(address.village),
      district: stringValue(address.district),
    };
  }

  async reverseGeocode(location, signal) {
    const [lng, lat] = gcj02ToWgs84(location[0], location[1]);
    const body = await this.get('/reverse', { format: 'jsonv2', lat: String(lat), lon: String(lng) }, signal);
    if (!stringValue(body?.display_name)) throw new Error('Nominatim 逆地理编码未返回结果；请配置 AMAP_API_KEY 或稍后重试。');
    const address = body.address ?? {};
    return {
      provider: 'nominatim',
      formatted: stringValue(body.display_name),
      location,
      city: stringValue(address.city) || stringValue(address.town) || stringValue(address.village),
      district: stringValue(address.district),
    };
  }

  dispose() {}
}
