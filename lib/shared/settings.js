/**
 * Settings defaults and enumerated values: one declaration for the Host, the
 * Web client and the map engine.
 *
 * The Host schema (`lib/index.js`) validates with these enums, the client
 * (`src/client/parts/10-shell.js`) mirrors `DEFAULT_SETTINGS` for the first
 * paint, and the map engine reads `MAP_DEFAULTS`. They used to be three
 * independent literals, so a new option had to be added in every copy and a
 * missed one silently fell back to a stale value.
 *
 * `tools/parts.mjs` inlines this file into the client bundle with its
 * `export` keywords stripped; the Host imports it as ESM. Keep it
 * dependency-free.
 */

/** Enumerated settings the schema, the UI and the engine all branch on. */
export const SETTING_ENUMS = Object.freeze({
  motion: Object.freeze(['auto', 'full', 'low']),
  mapProvider: Object.freeze(['amap', 'tencent', 'osm']),
  chatWidth: Object.freeze(['full', 'standard', 'wide', 'custom']),
  composerWidth: Object.freeze(['match', 'full']),
});

/** Map engine defaults shared by the settings schema, client mirror and clients. */
export const MAP_DEFAULTS = Object.freeze({
  provider: SETTING_ENUMS.mapProvider[0],
  timeoutMs: 15000,
  maxQps: 2,
});

/**
 * First-paint mirror of the Host settings. The Host file is authoritative;
 * the client reads this before `/fairy-skin/settings` answers.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  // Master switch, default ON. Host-persisted; when off every device paints
  // stock DSH and the client mounts only the same switch in its off state.
  enabled: true,
  motion: SETTING_ENUMS.motion[0], eye: true, wave: true, grain: true,
  grid: true, hiddenPlugins: [],
  // Empty = optimizer follows the model selected in the composer.
  optimizeProvider: '', optimizeModel: '',
  // Fairy-owned map engine. The key is deliberately absent from this store.
  mapProvider: MAP_DEFAULTS.provider, mapTimeoutMs: MAP_DEFAULTS.timeoutMs, mapMaxQps: MAP_DEFAULTS.maxQps,
  // Conversation column width: defaults to the full available frame; the
  // standard and wide presets are opt-in. Dragging an edge grip stores
  // 'custom' plus the exact width.
  chatWidth: SETTING_ENUMS.chatWidth[0],
  // Composer width: match the transcript column by default, or fill the
  // whole conversation area with no side gaps.
  composerWidth: SETTING_ENUMS.composerWidth[0],
  // Stock DSH reopens the last conversation on every reload. Fairy holds
  // on the home board once more than one conversation exists; turn this on
  // to restore the stock behaviour.
  restoreManySessions: false,
});
