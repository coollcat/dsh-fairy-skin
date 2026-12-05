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
