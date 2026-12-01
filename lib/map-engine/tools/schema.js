// Tool schemas adapted from dsh-map-tools@0.7.3. See ../NOTICE.md.
export const coordinateSchema = { type: 'array', items: { type: 'number' } };
export const stepSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    instruction: { type: 'string', required: true },
    distanceM: { type: 'number', required: true },
    durationS: { type: 'number', required: true },
  },
};
export const alternativeSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    provider: { type: 'string', required: true },
    distanceM: { type: 'number', required: true },
    durationS: { type: 'number', required: true },
  },
};
export const routeOutputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    provider: { type: 'string', required: true },
    distanceM: { type: 'number', required: true },
    durationS: { type: 'number', required: true },
    fromName: { type: 'string' },
    toName: { type: 'string' },
    waypointCount: { type: 'integer', required: true },
    geometry: { type: 'array', items: coordinateSchema },
    steps: { type: 'array', required: true, items: stepSchema },
    alternatives: { type: 'array', required: true, items: alternativeSchema },
  },
};
export const geocodeOutputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    provider: { type: 'string', required: true },
    formatted: { type: 'string', required: true },
    location: { ...coordinateSchema, required: true },
    city: { type: 'string', required: true },
    district: { type: 'string', required: true },
  },
};
export const poiOutputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    count: { type: 'integer', required: true },
    results: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          location: { ...coordinateSchema, required: true },
          type: { type: 'string', required: true },
          address: { type: 'string', required: true },
          tel: { type: 'string', required: true },
          distanceM: { type: 'number' },
        },
      },
    },
  },
};

export function routeParameters(mode) {
  return {
    origin: { type: 'string', required: true, description: '起点：地址文本或 GCJ-02 "lng,lat" 坐标。' },
    destination: { type: 'string', required: true, description: '终点：地址文本或 GCJ-02 "lng,lat" 坐标。' },
    includeGeometry: { type: 'boolean', default: false, description: '仅设为 true 时返回抽稀至 ≤200 点的 GCJ-02 路线几何；默认关闭以节省上下文。' },
    ...(mode === 'transit' ? {} : {
      waypoints: { type: 'string', description: '有序途经点，GCJ-02 坐标以英文分号分隔，最多 16 个，如 "116.40,39.90;116.41,39.91"。' },
      alternatives: { type: 'boolean', default: false, description: '请求并返回数据源实际提供的备选路线摘要；无备选时返回空数组。' },
    }),
  };
}
