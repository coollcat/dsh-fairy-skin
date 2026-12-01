import { nonNegativeNumber, stringValue } from '../json.js';

export function providerLabel(provider) {
  if (provider === 'amap') return '高德';
  if (provider === 'tencent') return '腾讯';
  if (provider === 'osrm') return 'OSRM';
  if (provider === 'photon') return 'Photon (OSM)';
  if (provider === 'nominatim') return 'Nominatim (OSM)';
  return '坐标输入';
}

export function distanceText(distanceM) {
  const distance = nonNegativeNumber(distanceM);
  return distance >= 1000 ? `${(distance / 1000).toFixed(1)} 公里` : `${Math.round(distance)} 米`;
}

export function renderRoute(args, value) {
  const lines = [
    `${providerLabel(value.provider)}${args.mode === 'transit' ? '公交' : ''}路线：${distanceText(value.distanceM)}${value.durationS > 0 ? `，约 ${Math.round(value.durationS / 60)} 分钟` : ''}`,
  ];
  if (value.fromName || value.toName) lines.push(`起终点：${value.fromName || args.origin} → ${value.toName || args.destination}`);
  if (value.waypointCount > 0) lines.push(`途经点：${value.waypointCount} 个`);
  const steps = Array.isArray(value.steps) ? value.steps : [];
  if (steps.length <= 24) {
    for (const step of steps) lines.push(`- ${stringValue(step.instruction)}`);
  } else {
    for (const step of steps.slice(0, 16)) lines.push(`- ${stringValue(step.instruction)}`);
    lines.push(`- …（中间省略 ${steps.length - 22} 步，共 ${steps.length} 步）`);
    for (const step of steps.slice(-6)) lines.push(`- ${stringValue(step.instruction)}`);
  }
  const alternatives = Array.isArray(value.alternatives) ? value.alternatives : [];
  if (alternatives.length) {
    lines.push(`备选路线（${alternatives.length} 条）：`);
    for (const alternative of alternatives) {
      lines.push(`- ${providerLabel(alternative.provider)}：${distanceText(alternative.distanceM)}${alternative.durationS > 0 ? ` / 约 ${Math.round(alternative.durationS / 60)} 分钟` : ''}`);
    }
  } else if (args.alternatives === true) {
    lines.push('备选路线：数据源未返回其他方案。');
  }
  if (Array.isArray(value.geometry)) lines.push(`路线几何：${value.geometry.length} 个抽稀点（GCJ-02）。`);
  return [{ type: 'text', text: lines.join('\n') }];
}

export function renderGeocode(_args, value) {
  const area = value.city ? `（${value.city}${value.district ? ` ${value.district}` : ''}）` : '';
  return [{ type: 'text', text: `${providerLabel(value.provider)} 解析：${value.formatted} → ${value.location[0]},${value.location[1]}${area}` }];
}

export function renderPoi(_args, value) {
  if (!value.results.length) return [{ type: 'text', text: '未找到匹配的 POI。可更换关键词、扩大半径或指定城市。' }];
  const lines = [`找到 ${value.count} 个 POI：`];
  for (const result of value.results.slice(0, 10)) {
    const distance = result.distanceM !== undefined ? `（距中心 ${Math.round(result.distanceM)} 米）` : '';
    const type = result.type ? ` [${result.type}]` : '';
    const address = result.address ? ` ${result.address}` : '';
    const tel = result.tel ? ` 电话：${result.tel}` : '';
    lines.push(`- ${result.name}${distance}${type}${address}${tel}`);
  }
  if (value.results.length > 10) lines.push(`- …（还有 ${value.results.length - 10} 个）`);
  return [{ type: 'text', text: lines.join('\n') }];
}

/**
 * 「成品卡」渲染：一次调用就把路线讲完——结论、指标、合并后的分段、导出提示。
 * 走这条路径时模型不必再复述数字，工具块自己就是可读的行程摘要。
 */
export function renderRouteCard(args, value) {
  const modeLabel = { driving: '驾车', transit: '公交/地铁', walking: '步行', bicycling: '骑行', ebicycling: '电动车' }[args.mode] ?? '路线';
  const minutes = value.durationS > 0 ? Math.round(value.durationS / 60) : 0;
  const steps = Array.isArray(value.steps) ? value.steps : [];
  // 把连续小段并成 6 段左右，读起来像行程而不是导航语音列表。
  const groups = [];
  let current = { distanceM: 0, durationS: 0, instruction: '' };
  for (const step of steps) {
    if (!current.instruction) current.instruction = stringValue(step.instruction);
    current.distanceM += nonNegativeNumber(step.distanceM);
    current.durationS += nonNegativeNumber(step.durationS);
    if (current.distanceM >= Math.max(800, value.distanceM / 7) || step === steps[steps.length - 1] && false) {
      groups.push(current);
      current = { distanceM: 0, durationS: 0, instruction: '' };
    }
  }
  if (current.instruction) groups.push(current);
  const lines = [
    `${providerLabel(value.provider)}${modeLabel}：${distanceText(value.distanceM)}${minutes > 0 ? ` · 约 ${minutes} 分钟` : ''}${steps.length ? ` · ${steps.length} 段` : ''}`,
  ];
  if (value.fromName || value.toName) lines.push(`起终点：${value.fromName || args.origin} → ${value.toName || args.destination}`);
  for (const group of groups.slice(0, 8)) {
    lines.push(`- ${String(group.instruction).split('，')[0].slice(0, 28)}${group.distanceM >= 1000 ? ` · ${(group.distanceM / 1000).toFixed(1)} km` : ` · ${Math.round(group.distanceM)} m`}`);
  }
  if (groups.length > 8) lines.push(`- …其余 ${groups.length - 8} 段（合计 ${distanceText(value.distanceM)}）`);
  const alternatives = Array.isArray(value.alternatives) ? value.alternatives : [];
  if (alternatives.length) lines.push(`备选：${alternatives.map((item) => `${providerLabel(item.provider)} ${distanceText(item.distanceM)}`).join(' / ')}`);
  if (Array.isArray(value.geometry) && value.geometry.length >= 2) lines.push(`折线：${value.geometry.length} 点（GCJ-02，可直接进 map.routes）`);
  lines.push('下一步：要地图就引用本结果的 geometry；要跳转就按首末点生成「高德 · 地点」。');
  return [{ type: 'text', text: lines.join('\n') }];
}
