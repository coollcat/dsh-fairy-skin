window.__ModuleLoader__.load({
  id: 'dsh-fairy-skin',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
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
const SETTING_ENUMS = Object.freeze({
  motion: Object.freeze(['auto', 'full', 'low']),
  mapProvider: Object.freeze(['amap', 'tencent', 'osm']),
  chatWidth: Object.freeze(['full', 'standard', 'wide', 'custom']),
  composerWidth: Object.freeze(['match', 'full']),
});

/** Map engine defaults shared by the settings schema, client mirror and clients. */
const MAP_DEFAULTS = Object.freeze({
  provider: SETTING_ENUMS.mapProvider[0],
  timeoutMs: 15000,
  maxQps: 2,
});

/**
 * First-paint mirror of the Host settings. The Host file is authoritative;
 * the client reads this before `/fairy-skin/settings` answers.
 */
const DEFAULT_SETTINGS = Object.freeze({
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
/**
 * Read cursors: one rule shared by the Host and the Web client.
 *
 * The Host (`lib/home.js`) decides whether a Session is unread and keeps its
 * cursor monotonic; the client decides whether a board row may come back,
 * which version an acknowledgement carries, and whether a live read is a
 * repeat. Those questions used to be answered by five separate copies, and a
 * fix in one place left another answering from the old rule.
 *
 * `tools/parts.mjs` inlines this file into the client bundle (its `export`
 * keywords stripped), so the browser and the Host execute the same text.
 * Keep it dependency-free: it runs in both realms.
 */

/**
 * Has the log produced anything the cursor has not seen?
 *
 * `size` is the discriminator when both sides know it: every event appends
 * bytes, while a compression or format rewrite moves mtime without adding
 * output. A cursor recorded before sizes existed has size 0, which means
 * "unknown", not "read zero bytes", so the timestamp alone decides there.
 *
 * @param log - current log version `{ ms, size? }`.
 * @param cursor - last acknowledged version, or undefined.
 * @returns whether the log is newer than the cursor.
 */
function logIsNewer(log, cursor) {
  const ms = Number(log && log.ms);
  if (!Number.isFinite(ms) || ms <= 0) return false;
  const base = Number(cursor && cursor.ms);
  if (!cursor || !Number.isFinite(base)) return true;
  const logSize = Number(log.size);
  const cursorSize = Number(cursor.size);
  if (!Number.isFinite(logSize) || logSize <= 0 || !Number.isFinite(cursorSize) || cursorSize <= 0) {
    return ms > base;
  }
  return logSize > cursorSize;
}

/**
 * Keep the furthest cursor the owner has reached; versions never rewind.
 *
 * @param current - stored cursor, or undefined.
 * @param next - candidate cursor.
 * @returns the cursor to store.
 */
function laterCursor(current, next) {
  if (!current || !Number.isFinite(current.ms) || next.ms > current.ms) return next;
  if (next.ms === current.ms && Number.isFinite(next.size) && next.size > (Number(current.size) || 0)) return next;
  return current;
}

/**
 * The version an acknowledgement carries for one rendered log.
 *
 * The cursor is the log version the client rendered, never the request's
 * arrival time, and it may not rewind: stamping it forward past a legacy
 * cursor with a later timestamp is what lets a single read clear the row.
 *
 * @param log - log version the row was rendered from.
 * @param now - current clock, injectable for tests.
 * @returns `{ ms, size? }` with `ms` never older than `now`.
 */
function ackVersion(log, now = Date.now()) {
  const ms = Math.max(now, Number(log && log.ms) || 0);
  const size = Number(log && log.size);
  return Number.isFinite(size) && size >= 0 ? { ms, size } : { ms };
}

/**
 * Stable identity of a version for repeat detection (live read acks).
 *
 * Size is the discriminator: a nonempty log with the same byte size needs no
 * repeat acknowledgement even when the observation clock moved.
 *
 * @param version - `{ ms, size? }`.
 * @returns a key, or '' without a version.
 */
function versionKey(version) {
  if (!version) return '';
  const size = Number(version.size);
  return Number.isFinite(size) && size > 0
    ? 'size:' + size
    : 'empty:' + (Number(version.ms) || 0);
}
/**
 * Host CSS-module class aliases.
 *
 * DSH's client is built from CSS modules, so every element carries a hashed
 * class (`an3WzG_header`). The hash prefix is a property of the build, not of
 * the component: the Web install and the Desktop app ship different prefixes
 * for the same modules. A skin that hardcodes one prefix silently stops
 * matching on the other host, which looks like broken layout everywhere.
 *
 * Keep one row per module that the skin touches, listing every prefix in use.
 * Source CSS/JS may keep using any single prefix from the row; the build
 * expands CSS selectors through hostSelectorText(), and client code goes
 * through hostSelector()/hasHostClass() instead of hardcoding a prefix.
 */
const HOST_CLASS_FAMILIES = [
  // layout frame
  ['mP3x-q', 'pI_x6G'],
  // conversation header/shell
  ['an3WzG', 'wSkVaW'],
  // left sidebar
  ['wtg9ga', 'hHd-Xa'],
  // session/workspace tree
  ['GAkraW', 'bhn1Oq'],
  // session/workspace rows
  ['wnFoaW', 'YDXeBa'],
  // overlays
  ['AnXs9G', 'VOzbGW'],
  // home hero
  ['WOwLGG', 'pXSMma'],
  // agent-preset seat (new-task chip and composer chip; every DSH module
  // hashes separately, and the Web and Desktop builds disagree)
  ['m2hUqa', 'cubgiG', 'OD4Lwa'],
  // session-header agent-preset label (read-only preset name)
  ['SVAs4q'],
  // composer
  ['GRgSLq', 'uV2eYG'],
  // composer permission trigger
  ['mCj6Eq', 'iWlSmW'],
  // message column
  ['V4vHZW', 'EvIC1a'],
];

const FAMILY_ALIASES = new Map();
for (const group of HOST_CLASS_FAMILIES) {
  if (group.length < 2) continue;
  for (const family of group) FAMILY_ALIASES.set(family, group);
}

function splitHostToken(token) {
  const index = token.lastIndexOf('_');
  if (index <= 0 || index === token.length - 1) return [token, ''];
  return [token.slice(0, index), token.slice(index + 1)];
}

const CLASS_NAMES_CACHE = new Map();
const SELECTOR_CACHE = new Map();

/** Every hashed name this build may use for one `family_local` token. */
function hostClassNames(token) {
  let names = CLASS_NAMES_CACHE.get(token);
  if (names === undefined) {
    const [family, local] = splitHostToken(token);
    const group = local ? FAMILY_ALIASES.get(family) : null;
    names = group ? group.map((name) => `${name}_${local}`) : [token];
    CLASS_NAMES_CACHE.set(token, names);
  }
  return names;
}

/** A selector matching any known build for one `family_local` token. */
function hostSelector(token) {
  let selector = SELECTOR_CACHE.get(token);
  if (selector === undefined) {
    const names = hostClassNames(token);
    selector = names.length === 1 ? `.${names[0]}` : `:is(${names.map((name) => `.${name}`).join(',')})`;
    SELECTOR_CACHE.set(token, selector);
  }
  return selector;
}

/** Does the element carry any known build's name for this token? */
function hasHostClass(element, token) {
  if (!element || !element.classList) return false;
  return hostClassNames(token).some((name) => element.classList.contains(name));
}

/**
 * Expand every `.family_local` class selector in a CSS text to `:is(...)`.
 * Tokens without a mapping (Fairy's own classes, host classes that are stable
 * across builds) are left byte-for-byte unchanged.
 */
function hostSelectorText(source) {
  // The family itself may contain underscores (`pI_x6G_frame`), so match the
  // whole class token and split at its last underscore.
  return source.replace(/\.([A-Za-z0-9][A-Za-z0-9_-]*)/g, (match, token) => {
    const [family, local] = splitHostToken(token);
    const group = local ? FAMILY_ALIASES.get(family) : null;
    if (!group) return match;
    return `:is(${group.map((name) => `.${name}_${local}`).join(',')})`;
  });
}
    // ── Fairy v3 skin ──────────────────────────────────────────────────────
    // Presentation-only client plugin: tokens, shell chrome, sidebar brand,
    // Fairy eye badge, three-wing composer dock and motion. It never rewrites the
    // native interaction tree; decorated rows delegate to the official
    // controls by overlaying them, and every change is removed on dispose.
    //
    // The composer CSS is keyed on `data-fairy-composer`, which is placed only
    // on the visible primary host card. The MutationObserver mounts its wings
    // in the same structural pass; the global boot gate is released before
    // decoration so a partial host update falls back to the native composer
    // instead of hiding it. Measurements and value copies settle in one rAF.
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const ROOT = document.documentElement;
    const COMPOSER_ATTR = 'data-fairy-composer';
    // One environment read for every touch decision. Seven call sites used to
    // query `(pointer: coarse)` themselves with three different fallbacks, so a
    // rule fixed in one place kept its old answer in another.
    const coarsePointer = () => {
      try {
        if (!coarseMq) coarseMq = window.matchMedia('(pointer: coarse)');
        return coarseMq.matches;
      } catch (error) { return false; }
    };
    // Hybrid laptops report a fine pointer while still sending touch events;
    // only the decisions that must treat them as tablets use this wider test.
    let coarseMq = null;
    let noHoverMq = null;
    const touchPointer = () => coarsePointer() || (navigator.maxTouchPoints || 0) > 0;
    const noHoverPointer = () => {
      try {
        if (!noHoverMq) noHoverMq = window.matchMedia('(hover: none)');
        return noHoverMq.matches;
      } catch (error) { return false; }
    };
    // `apply` receives the plugin context, but the Settings components are
    // defined above it and therefore cannot close over it. Service lookups
    // that the settings card needs (the model catalog) go through this handle;
    // it is assigned once in `apply` and never cleared, so a component that
    // survives an HMR re-apply still resolves services.
    let fairyCtx = null;
    const HERO_COPY = {
      titleA: '世界全剧终，',
      titleB: '欢迎来到新艾利都',
      titleC: '。',
      sub: '至少，不要「独自」进入空洞。',
      placeholder: '向 Fairy 交代任务，或输入 / 唤起命令…',
    };
    const BRAND_SUB = 'Ⅲ型总序式集成泛用人工智能';
    // ── startup restoration policy ────────────────────────────────────────
    // Stock ui-workspace reopens the remembered selection (or mints a fresh
    // blank in the most recent workspace) as soon as both catalogs are ready.
    // With more than one stored conversation that drops the user back into
    // yesterday's chat on every reload; Fairy keeps them on the home board and
    // still reopens a lone session, which has nothing else to show.
    const FAIRY_RESTORE_MANY_KEY = 'restoreManySessions';
    /**
     * Whether the remembered Session should be reopened.
     * @param workspaces - Workspace snapshot (its archived list is excluded).
     * @param sessions - Session list snapshot with `ids` and `byId`.
     * @returns true when only one conversation exists and the stock restore may run.
     */
    const fairyShouldRestoreSession = (workspaces, sessions) => {
      const ids = (sessions && sessions.ids) || [];
      const byId = (sessions && sessions.byId) || {};
      const archived = new Set((workspaces && workspaces.archivedSessionIds) || []);
      let stored = 0;
      for (const id of ids) {
        const row = byId[id];
        if (!row || row.blank === true || row.origin === 'subagent' || archived.has(id)) continue;
        stored += 1;
        if (stored > 1) return false;
      }
      return true;
    };
    /**
     * Wrap the one-shot startup restore on the live ui-workspace service.
     * Manual navigation never calls it, so this only changes what a reload opens.
     * @returns whether the hook was installed.
     */
    const installRestorePolicy = (ctx) => {
      let workspace = null;
      try { workspace = ctx && typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : null; } catch (error) { workspace = null; }
      const proto = workspace && Object.getPrototypeOf(workspace);
      if (!proto || typeof proto.restoreSelection !== 'function') return false;
      const original = proto.restoreSelection;
      const wrapped = async function restoreSelection(workspaces, sessions) {
        try {
          if (fairySettings[FAIRY_RESTORE_MANY_KEY] !== true && !fairyShouldRestoreSession(workspaces, sessions)) {
            // Leave the main panel empty: the home hero is the reload target.
            return;
          }
        } catch (error) { /* any shape surprise falls back to the stock restore */ }
        return original.call(this, workspaces, sessions);
      };
      proto.restoreSelection = wrapped;
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => {
          if (proto.restoreSelection === wrapped) proto.restoreSelection = original;
        });
      }
      return true;
    };

    // Injected by tools/build.mjs from package.json; shown in the settings
    // header so a stale/cached bundle is obvious at a glance.
    const FAIRY_VERSION = '0.5.0';
    // Gzip size of the on-demand high-effects pack (CSS + runtime), injected
    // by the build so the settings copy never claims a stale number.
    const FAIRY_FX_GZ_KB = '10.6';
    const SETTINGS_KEY = 'dsh-fairy-settings';
    // One-time marker for the old first-paint default (`standard`) that the
    // browser mirror kept after the Host moved the default to full width.
    // Explicit host settings still win, and a later choice of standard sticks.
    const WIDTH_DEFAULT_MIGRATION_KEY = 'dsh-fairy-width-default-v2';
    // hiddenPlugins is persisted by label, but the host GUI ships both zh and
    // en labels. Map the two fixed headings onto stable ids so a locale switch
    // cannot strand an unremovable ghost key (e.g. 「更多」 while GUI shows More).
    const FIXED_LABEL_KEYS = {
      '插件': '__plugins__', 'Plugins': '__plugins__', 'Plugin': '__plugins__',
      '更多': '__more__', 'More': '__more__',
    };
    // Own properties only: a plugin legitimately named `toString` or
    // `constructor` must not resolve to an inherited Object.prototype value.
    const fixedLabelKey = (label) => (Object.hasOwn(FIXED_LABEL_KEYS, label) ? FIXED_LABEL_KEYS[label] : undefined);
    const pluginKey = (label) => fixedLabelKey(label) || label;
    // Old builds wrote raw labels (incl. zh ones) into hiddenPlugins. Once
    // normalized, such a stale zh key pops up as a ghost toggle in an en GUI.
    // Drop raw fixed-label keys on load; stable `__*` keys are kept.
    const sanitizeHidden = (arr) => Array.isArray(arr)
      ? arr.filter((v) => typeof v === 'string' && !Object.hasOwn(FIXED_LABEL_KEYS, v)) : [];
    // R3: brand subtitle, hero copy, composer placeholder and footer label are
    // code constants now. Their old setting keys are ignored: not part of these
    // defaults, never read by the UI, and rejected by the host settings spec.
    const readFairySettings = () => {
      try {
        const stored = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || '{}') || {};
        const parsed = { ...DEFAULT_SETTINGS, ...stored };
        // Drop legacy raw-label keys (e.g. 「更多」) that would otherwise
        // become ghost toggles once labels are normalized to stable ids.
        parsed.hiddenPlugins = sanitizeHidden(parsed.hiddenPlugins);
        try {
          if (!window.localStorage.getItem(WIDTH_DEFAULT_MIGRATION_KEY)) {
            let marked = true;
            if (parsed.chatWidth === 'standard') {
              parsed.chatWidth = DEFAULT_SETTINGS.chatWidth;
              try {
                // Persist the upgraded mirror before marking it done: otherwise
                // the next boot would read the old value again.
                window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(parsed));
              } catch (error) { marked = false; }
            }
            if (marked) window.localStorage.setItem(WIDTH_DEFAULT_MIGRATION_KEY, '1');
          }
        } catch (error) { /* storage disabled: the seeded default still applies */ }
        // A hand-edited or damaged mirror must not leave the width on an enum
        // value that renders as the wrong preset; fall back to the real default.
        if (!['full', 'standard', 'wide', 'custom'].includes(parsed.chatWidth)) {
          parsed.chatWidth = DEFAULT_SETTINGS.chatWidth;
        } else if (parsed.chatWidth === 'custom') {
          const pxValue = Number(parsed.chatWidthPx);
          if (!Number.isFinite(pxValue) || pxValue <= 0) parsed.chatWidth = DEFAULT_SETTINGS.chatWidth;
        }
        return parsed;
      } catch (error) {
        return { ...DEFAULT_SETTINGS };
      }
    };
    // The head script carries the host's current settings snapshot, so the
    // first frame already uses the cross-device values and no hydration fetch
    // sits in the startup chain. Older hosts omit the seed: the background
    // GET below still reconciles localStorage exactly as before.
    const readHostSettingsSeed = () => {
      try {
        const seed = window.__fairySettingsSeed;
        if (!seed || typeof seed !== 'object' || Array.isArray(seed)) return null;
        return seed;
      } catch (error) { return null; }
    };
    const hostSettingsSeed = readHostSettingsSeed();
    const seedFairySettings = (base, seed) => {
      if (!seed) return base;
      const merged = { ...base };
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (!Object.hasOwn(seed, key)) continue;
        merged[key] = key === 'hiddenPlugins' ? sanitizeHidden(seed[key]) : seed[key];
      }
      // Valid Host settings outside the first-paint defaults: without these
      // a cleared browser (or a new device) lost the custom pixel width and
      // silently rendered standard 880 while the card still said custom.
      for (const key of ['chatWidthPx', 'passiveSessionOpen']) {
        if (Object.hasOwn(seed, key)) merged[key] = seed[key];
      }
      return merged;
    };
    let fairySettings = seedFairySettings(readFairySettings(), hostSettingsSeed);
    if (hostSettingsSeed) {
      try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(fairySettings)); } catch (error) { /* ignore */ }
      try { delete window.__fairySettingsSeed; } catch (error) { /* ignore */ }
    }
    // Host-side persistence ────────────────────────────────────────────────
    // localStorage alone meant every browser, every device and every cleared
    // site-data start over from the defaults. The host stores the same object
    // under ~/.dsh/storages/fairy-skin/settings.json; localStorage becomes a
    // first-paint cache. Keys written locally but not yet confirmed by the
    // host stay authoritative, so a failed POST cannot silently revert a
    // toggle the user just flipped.
    const SETTINGS_ENDPOINT = '/fairy-skin/settings';
    const dirtyKeys = new Set();
    let hostSyncState = 'idle';
    let hostWriteTimer = 0;
    let hostWriteRequest = null;
    let hostHydrateRequest = null;
    let settingsWriteVersion = 0;
    let settingsOwner = null;
    let pendingHostPatch = {};
    const publishHostSync = () => {
      if (settingsOwner?.active === false) return;
      try { window.dispatchEvent(new Event('fairy-host-sync')); } catch (error) { /* ignore */ }
    };
    const sameSetting = (left, right) => Object.is(left, right)
      || (Array.isArray(left) && Array.isArray(right) && left.length === right.length
        && left.every((value, index) => value === right[index]));
    const mergeHostSettings = (remote) => {
      if (!remote || typeof remote !== 'object') return;
      const merged = { ...fairySettings };
      let changed = false;
      for (const [key, value] of Object.entries(remote)) {
        if (dirtyKeys.has(key)) continue;
        const next = key === 'hiddenPlugins' ? sanitizeHidden(value) : value;
        if (sameSetting(merged[key], next)) continue;
        merged[key] = next;
        changed = true;
      }
      if (!changed) return;
      fairySettings = merged;
      try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(fairySettings)); } catch (error) { /* ignore */ }
      applyFairySettings(fairySettings);
      try { window.dispatchEvent(new Event('fairy-settings-change')); } catch (error) { /* ignore */ }
    };
    const flushHostPatch = () => {
      if (hostWriteTimer) window.clearTimeout(hostWriteTimer);
      hostWriteTimer = 0;
      // The host applies patches in arrival order. Keep one request in flight
      // so a slow earlier toggle cannot land after the user's latest choice.
      if (hostWriteRequest) return hostWriteRequest.then((ok) => ok ? flushHostPatch() : false);
      const body = pendingHostPatch;
      pendingHostPatch = {};
      const keys = Object.keys(body);
      if (!keys.length) return Promise.resolve(true);
      hostSyncState = 'saving';
      publishHostSync();
      let saved = false;
      hostWriteRequest = Promise.resolve()
        .then(() => window.fetch(SETTINGS_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          keepalive: true,
          body: JSON.stringify(body),
        }))
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          if (!data || !data.settings) throw new Error('settings save failed');
          for (const key of keys) {
            if (!Object.hasOwn(pendingHostPatch, key) && sameSetting(fairySettings[key], body[key])) dirtyKeys.delete(key);
          }
          saved = true;
          hostSyncState = dirtyKeys.size ? 'saving' : 'synced';
          publishHostSync();
          return true;
        })
        .catch(() => {
          // Retry the complete unsaved patch on the next edit. A newer value
          // wins when the same key changed while this request was in flight.
          pendingHostPatch = { ...body, ...pendingHostPatch };
          hostSyncState = 'local';
          publishHostSync();
          return false;
        })
        .finally(() => {
          hostWriteRequest = null;
          if (saved && settingsOwner?.active !== false && Object.keys(pendingHostPatch).length && !hostWriteTimer) {
            hostWriteTimer = window.setTimeout(flushHostPatch, 250);
          }
        });
      return hostWriteRequest;
    };
    const queueHostPatch = (patch) => {
      settingsWriteVersion += 1;
      for (const key of Object.keys(patch)) dirtyKeys.add(key);
      pendingHostPatch = { ...pendingHostPatch, ...patch };
      if (hostWriteTimer || hostWriteRequest) return;
      hostWriteTimer = window.setTimeout(flushHostPatch, 250);
    };
    const hydrateSettingsFromHost = () => {
      if (hostHydrateRequest) return hostHydrateRequest;
      const version = settingsWriteVersion;
      const owner = settingsOwner;
      hostHydrateRequest = Promise.resolve()
        .then(() => window.fetch(SETTINGS_ENDPOINT, { credentials: 'same-origin', cache: 'no-store' }))
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          if (owner && (!owner.active || settingsOwner !== owner)) return;
          if (!data || !data.settings) throw new Error('settings load failed');
          // A GET started before a local write may finish after its POST. Even
          // acknowledged keys must not be replaced by that older snapshot.
          if (version === settingsWriteVersion) mergeHostSettings(data.settings);
          hostSyncState = hostWriteRequest || hostWriteTimer ? 'saving' : dirtyKeys.size ? 'local' : 'synced';
          publishHostSync();
        })
        .catch(() => {
          if (owner && (!owner.active || settingsOwner !== owner)) return;
          hostSyncState = hostWriteRequest || hostWriteTimer ? 'saving' : 'local';
          publishHostSync();
        })
        .finally(() => { hostHydrateRequest = null; });
      return hostHydrateRequest;
    };
    const installSettingsSync = (ctx) => {
      const owner = { active: true };
      settingsOwner = owner;
      ctx.effect(() => () => {
        owner.active = false;
        if (settingsOwner !== owner) return;
        // Finish accepted edits with keepalive, without leaving a timer or
        // publishing late hydration into the next plugin generation.
        void flushHostPatch();
      });
    };
    const setAttrIf = (node, name, value) => {
      if (node && node.getAttribute(name) !== value) node.setAttribute(name, value);
    };
    // DOM builder shared by apply(ctx) and the module-level Settings card.
    // It used to live only inside apply(ctx), so module-level callers threw
    // `make is not defined`.
    const make = (tag, cls, attrs) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (attrs) for (const key of Object.keys(attrs)) node.setAttribute(key, attrs[key]);
      return node;
    };
    const readHidden = () => new Set(sanitizeHidden(fairySettings.hiddenPlugins).map(pluginKey));
    let appliedHiddenKey = '';
    // Sidebar panel rows carry a stable aria-label (native SidebarRoot sets
    // aria-label from the same `label` it renders). Match on that first, with
    // textContent as fallback. The two fixed entries are identified by
    // structure (panellist slot / aria-haspopup=menu) before falling back to
    // both zh and en labels — the host ships `Plugins`/`More` in an EN GUI,
    // which the old hardcoded `插件`/`更多` silently misclassified.
    const PANEL_ROWS = `${hostSelector('wtg9ga_panelRow')}, ${hostSelector('wtg9ga_panelTitle')}`;
    const panelLabel = (el) => {
      const aria = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (aria) return aria;
      return (el.textContent || '').replace(/\s+/g, ' ').trim();
    };
    const fixedLabelSet = new Set(['插件', 'Plugins', 'Plugin', '更多', 'More']);
    const panelRows = () => [...document.querySelectorAll(PANEL_ROWS)];
    const panelLabels = () => [...new Set(panelRows().map(panelLabel).filter(Boolean))];
    const isFixedLabel = (label) => fixedLabelSet.has(label);
    const applyPluginVisibilityRows = (rows) => {
      const hidden = readHidden();
      rows.forEach((row) => {
        const label = panelLabel(row);
        const value = hidden.has(pluginKey(label)) ? '1' : '0';
        setAttrIf(row, 'data-fairy-plugin-hidden', value);
        if (hasHostClass(row, 'wtg9ga_panelTitle')) {
          const entry = row.closest(hostSelector('wtg9ga_panelEntry'));
          if (entry) {
            setAttrIf(entry, 'data-fairy-plugin-hidden', value);
            // A real plugin entry always carries the native unpin control;
            // the 「Plugins」 group heading does not. Do NOT key off the
            // `sidebar.panellist` slot — every plugin glyph uses that slot,
            // which used to mark all seven entries as fixed and hijack clicks.
            const isGroupHeading = !entry.querySelector(hostSelector('wtg9ga_panelUnpin'))
              && !entry.querySelector('[aria-haspopup="menu"]');
            if (isGroupHeading || isFixedLabel(label)) setAttrIf(entry, 'data-fairy-plugin-fixed', '1');
            else entry.removeAttribute('data-fairy-plugin-fixed');
          }
        }
      });
    };
    const applyPluginVisibility = () => applyPluginVisibilityRows(panelRows());
    const applyFairySettings = (settings) => {
      setAttrIf(ROOT, 'data-fairy-eye', settings.eye ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-wave', settings.wave ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-grain', settings.grain ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-grid', settings.grid === false ? 'off' : 'on');
      setAttrIf(ROOT, 'data-fairy-composer-width', settings.composerWidth === 'full' ? 'full' : 'match');
      const hiddenKey = JSON.stringify(sanitizeHidden(settings.hiddenPlugins).map(pluginKey).sort());
      if (hiddenKey !== appliedHiddenKey) { appliedHiddenKey = hiddenKey; applyPluginVisibility(); }
    };
    const writeFairySettings = (patch, options = {}) => {
      const changes = Object.fromEntries(Object.entries(patch).filter(([key, value]) =>
        !sameSetting(fairySettings[key], value) || dirtyKeys.has(key)));
      if (!Object.keys(changes).length) return fairySettings;
      fairySettings = { ...fairySettings, ...changes };
      try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(fairySettings)); } catch (error) { /* ignore */ }
      applyFairySettings(fairySettings);
      if (options.persist !== false) queueHostPatch(changes);
      try { window.dispatchEvent(new Event('fairy-settings-change')); } catch (error) { /* ignore */ }
      return fairySettings;
    };

    // Subscription balance lives in the sidebar footer. The host reports which
    // providers have a credential (`GET /fairy-skin/balance`, no query) and the
    // browser only sees derived numbers. Nothing is persisted: when both keys
    // are configured one button flips opencodego ↔ DeepSeek, a single provider
    // is shown fixed, and no credential means the button is not rendered.
    const BALANCE_ORDER = ['opencodego', 'deepseek'];
    const BALANCE_NAME = { opencodego: 'GO', deepseek: 'DS' };

    function balanceGlyph() {
      return h('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
        h('circle', { cx: 8, cy: 8, r: 5.6 }),
        h('path', { d: 'M5.4 8h5.2M8 5.4v5.2' }));
    }

    const moneyText = (entry) => {
      const symbol = entry.currency === 'CNY' ? '¥' : entry.currency === 'USD' ? '$' : '';
      return symbol + Number(entry.total || 0).toFixed(2);
    };

    function balanceText(provider, value) {
      if (!value) return '—';
      if (provider === 'deepseek') {
        if (value.kind !== 'money' || !Array.isArray(value.balances) || !value.balances.length) return '—';
        return value.balances.map((entry) => moneyText(entry)).join(' · ');
      }
      if (provider === 'opencodego') {
        if (value.kind !== 'quota' || !Array.isArray(value.windows)) return '—';
        const pick = (kind) => value.windows.find((w) => w.kind === kind);
        const weekly = pick('weekly');
        const monthly = pick('monthly');
        if (!weekly && !monthly) return '—';
        const parts = [];
        if (weekly) parts.push('周 ' + Math.max(0, 100 - weekly.used) + '%');
        if (monthly) parts.push('月 ' + Math.max(0, 100 - monthly.used) + '%');
        return parts.join(' · ');
      }
      return '—';
    }

    function FairyBalanceAction() {
      // `providers` is null while the availability list is in flight, then it
      // holds the ordered available ids. An empty list renders nothing at all,
      // so an unconfigured account never flashes a dead button.
      const [providers, setProviders] = React.useState(null);
      const [provider, setProvider] = React.useState(null);
      const [value, setValue] = React.useState(null);
      const [loading, setLoading] = React.useState(false);
      const [failed, setFailed] = React.useState(false);
      React.useEffect(() => {
        let live = true;
        window.fetch('/fairy-skin/balance', { credentials: 'same-origin', cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : null))
          .then((data) => {
            if (!live) return;
            const listed = data && data.ok === true && Array.isArray(data.providers) ? data.providers : [];
            const usable = BALANCE_ORDER.filter((id) => listed.some(
              (entry) => entry && entry.id === id && entry.available === true,
            ));
            setProviders(usable);
            setProvider((current) => (current && usable.includes(current) ? current : usable[0] || null));
          })
          .catch(() => { if (live) { setProviders([]); setProvider(null); } });
        return () => { live = false; };
      }, []);
      React.useEffect(() => {
        if (!provider) { setValue(null); setLoading(false); setFailed(false); return undefined; }
        let live = true;
        setLoading(true);
        setFailed(false);
        window.fetch('/fairy-skin/balance?provider=' + encodeURIComponent(provider), {
          credentials: 'same-origin', cache: 'no-store',
        })
          .then((response) => (response.ok ? response.json() : null))
          .then((data) => {
            if (!live) return;
            // On failure the previous value stays in memory, but the button
            // paints the explicit failure mark — never the loading ellipsis.
            if (data && data.ok === true) setValue(data.value);
            else setFailed(true);
            setLoading(false);
          })
          .catch(() => { if (live) { setFailed(true); setLoading(false); } });
        return () => { live = false; };
      }, [provider]);
      if (!providers || !providers.length || !provider) return null;
      const switchable = providers.length > 1;
      const next = () => {
        if (!switchable) return;
        const index = providers.indexOf(provider);
        setLoading(true);
        setFailed(false);
        setProvider(providers[(index + 1) % providers.length]);
      };
      return h('button', {
        type: 'button',
        className: 'fairy-balance-action',
        'data-provider': provider,
        'data-fixed': switchable ? undefined : 'true',
        onClick: next,
      },
        balanceGlyph(),
        h('span', { className: 'fairy-balance-name' }, BALANCE_NAME[provider] || provider),
        h('span', { className: 'fairy-balance-value' },
          failed ? '—' : (loading || !value) ? '···' : balanceText(provider, value)));
    }

    function FairyFooterBalanceAction() {
      return h('div', { className: 'fairy-footer-stack' }, h(FairyBalanceAction));
    }

    // One shared 16px glyph for the two sidebar panel entries. `kind` selects
    // the path set; a component per entry duplicated the same <span>/<svg>
    // wrapper and let the two icons drift apart.
    const FAIRY_NAV_ICON_SHAPES = {
      sessions: [
        ['rect', { x: 2.2, y: 2.6, width: 5, height: 5, rx: 1 }],
        ['rect', { x: 8.8, y: 2.6, width: 5, height: 5, rx: 1 }],
        ['rect', { x: 2.2, y: 9, width: 5, height: 4.4, rx: 1 }],
        ['rect', { x: 8.8, y: 9, width: 5, height: 4.4, rx: 1 }],
      ],
      todos: [
        ['path', { d: 'M3 4.5h1.6M3 8h1.6M3 11.5h1.6' }],
        ['path', { d: 'M6.6 4.5h6.4M6.6 8h6.4M6.6 11.5h4.2' }],
      ],
      map: [
        ['path', { d: 'M2.5 4.4 6 2.7l4 1.7 3.5-1.7v9.2L10 13.6l-4-1.7-3.5 1.7z' }],
        ['path', { d: 'M6 2.7v9.2M10 4.4v9.2' }],
      ],
    };

    function FairyNavIcon({ kind, size } = {}) {
      const px = Number(size) || 16;
      const shapes = FAIRY_NAV_ICON_SHAPES[kind] || FAIRY_NAV_ICON_SHAPES.sessions;
      return h('span', { className: 'fairy-sm-navIcon', 'aria-hidden': 'true' },
        h('svg', {
          viewBox: '0 0 16 16', width: px, height: px, fill: 'none',
          stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        },
          ...shapes.map(([tag, attrs], index) => h(tag, { key: index, ...attrs }))));
    }

    // The session/workspace manager used to be anchored to a footer button and
    // rendered as a floating dialog. It now lives in DSH's `main` slot as a
    // standalone page selected from the global sidebar panel list, so opening
    // it never covers the conversation and its filters survive navigation.
    // The host's SlotErrorBoundary freezes on the first thrown render
    // (`getDerivedStateFromError -> {failed:true}`, render only emits
    // `data-slot-error`, never resets). A single bad manager render therefore
    // removed the "会话与工作区" page for the rest of the session — the user
    // saw the entry vanish and could not open it again. Catch it inside our
    // own fiber and offer a retry so the host slot stays healthy.
    class FairyManagerRetry extends React.Component {
      constructor(props) { super(props); this.state = { failed: false }; }
      static getDerivedStateFromError() { return { failed: true }; }
      render() {
        if (this.state.failed) {
          return h('div', { className: 'sm-page sm-pageError' },
            h('div', { className: 'sm-workspaceNotice', role: 'status' }, '会话与工作区加载失败'),
            h('button', {
              type: 'button', className: 'fairy-set-toggle',
              onClick: () => this.setState({ failed: false }),
            }, '重试'));
        }
        return this.props.children;
      }
    }

    function FairySessionManagerPage() {
      // The loader resolves after assigning the factory's exports. Its promise
      // is the completion signal; polling cannot recover a failed asset load.
      const [Page, setPage] = React.useState(() => window.__fairySessionManager?.SessionManagerPage || null);
      const [failed, setFailed] = React.useState(false);
      const [attempt, setAttempt] = React.useState(0);
      React.useEffect(() => {
        if (Page) return undefined;
        let alive = true;
        Promise.resolve().then(() => window.__fairyEnsureSessionManager?.()).then(() => {
          if (!alive) return;
          const next = window.__fairySessionManager?.SessionManagerPage;
          if (typeof next === 'function') setPage(() => next);
          else setFailed(true);
        }).catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
      }, [Page, attempt]);
      if (typeof Page !== 'function') {
        return h('div', { className: 'sm-page ' + (failed ? 'sm-pageError' : 'sm-pageLoading') },
          h('div', { className: 'sm-workspaceNotice', role: 'status' }, failed ? '会话与工作区加载失败' : '正在加载会话与工作区…'),
          failed ? h('button', {
            type: 'button', className: 'fairy-set-toggle',
            onClick: () => { setFailed(false); setAttempt((value) => value + 1); },
          }, '重试') : null);
      }
      return h(FairyManagerRetry, null, h(Page));
    }

    const KNOWN_PLUGINS_KEY = 'dsh-fairy-known-plugins';
    let knownPluginRows = null;
    const readKnownPluginRows = () => {
      if (knownPluginRows) return knownPluginRows;
      try {
        const stored = JSON.parse(localStorage.getItem(KNOWN_PLUGINS_KEY) || '[]');
        knownPluginRows = Array.isArray(stored) ? [...new Set(stored.filter((label) => typeof label === 'string' && label))] : [];
      } catch (error) {
        knownPluginRows = [];
      }
      return knownPluginRows;
    };
    const rememberPluginRows = (seen = panelLabels()) => {
      if (!seen.length) return;
      const known = new Set(readKnownPluginRows());
      const before = known.size;
      seen.forEach((label) => known.add(label));
      if (known.size !== before) {
        knownPluginRows = [...known];
        try { localStorage.setItem(KNOWN_PLUGINS_KEY, JSON.stringify(knownPluginRows)); } catch (error) { /* ignore */ }
      }
    };
    // The settings list must mirror what is actually registered in the left
    // sidebar RIGHT NOW. The old `seen ∪ known` union kept every label ever
    // observed, so uninstalled plugins and zh/en aliases became ghost rows
    // whose toggles did nothing. `known` is retained only as a first-paint
    // hint (before the sidebar mounts); live DOM always wins thereafter.
    const readPluginRows = () => {
      const seen = panelLabels();
      if (seen.length) {
        rememberPluginRows(seen);
        return seen;
      }
      return readKnownPluginRows();
    };

    function FairyPluginVisibility(props) {
      const [rows, setRows] = React.useState(() => readPluginRows());
      React.useEffect(() => {
        const refresh = () => {
          const next = readPluginRows();
          setRows((prev) => (prev.join('|') === next.join('|') ? prev : next));
        };
        const root = document.querySelector(hostSelector('wtg9ga_root')) || document.body;
        const observer = new MutationObserver((records) => {
          // Only records touching the plugin rows can change their labels;
          // skip body/sidebar churn (streaming, toasts, rows, scroll) instead
          // of rescanning every panel row in the document.
          const touchesRows = (node) => {
            if (!node || node.nodeType !== 1) return false;
            return Boolean(node.matches?.(PANEL_ROWS) || node.closest?.(PANEL_ROWS) || node.querySelector?.(PANEL_ROWS));
          };
          const relevant = records.some((record) => {
            if (touchesRows(record.target)) return true;
            for (const node of record.addedNodes) if (touchesRows(node)) return true;
            for (const node of record.removedNodes) if (touchesRows(node)) return true;
            return false;
          });
          if (!relevant) return;
          refresh();
        });
        observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });
        return () => { observer.disconnect(); };
      }, []);
      // All rows are controllable, including the fixed 「插件」 heading and 「更多」.
      // Only the five real plugin rows count toward the plugin number.
      const allRows = [...new Set(rows.filter(Boolean))];
      const fixedRows = allRows.filter(isFixedLabel);
      const actualPlugins = allRows.filter((label) => !isFixedLabel(label));
      const hidden = new Set(sanitizeHidden(props.state.hiddenPlugins).map(pluginKey));
      const renderToggle = (label) => {
        const key = pluginKey(label);
        const on = !hidden.has(key);
        return h('div', { className: 'fairy-set-plugin-row', key },
          h('span', { className: 'fairy-set-plugin-name', title: label }, label),
          h('button', {
            type: 'button',
            className: 'fairy-set-toggle',
            'data-on': on ? 'true' : 'false',
            // `on` means currently visible. Clicking a visible row must HIDE
            // it (add key to hidden); clicking a hidden row must SHOW it
            // (remove key). The 0.3.9 refactor inverted these two branches,
            // making every settings toggle a no-op while the popover (which
            // tests hidden.has directly) kept working.
            onClick: () => props.update({ hiddenPlugins: on
              ? [...hidden, key]
              : [...hidden].filter((item) => item !== key) }),
          }, on ? '开' : '关'));
      };
      if (!allRows.length) return null;
      return h('div', { className: 'fairy-set-group' },
        h('div', { className: 'fairy-set-group-title' }, '已注册插件 · ' + actualPlugins.length),
        h('div', { className: 'fairy-set-texthint' }, '「插件」是固定分组标题；固定入口也会列在下方，同样可显示/隐藏。'),
        ...actualPlugins.map(renderToggle),
        fixedRows.length ? h('div', { className: 'fairy-set-group-title', style: { marginTop: '10px' } }, '固定入口') : null,
        ...fixedRows.map(renderToggle),
        h('button', {
          type: 'button',
          className: 'fairy-set-reset fairy-set-showall',
          onClick: () => props.update({ hiddenPlugins: [] }),
        }, '全部显示'));
    }

    // The one master switch. Enabled, it is the first row of the Fairy
    // settings card; disabled, the host loads no Fairy stylesheet, so the very
    // same component paints itself with inline styles from the native settings
    // section and is the only way back on. One write, then one reload.
    function FairyMasterSwitch(props) {
      // Only the settings card passes enabled=true; the disabled shell mounts
      // this component directly, so "no props" is the off state.
      const enabled = !!(props && props.enabled === true);
      const standalone = enabled ? !!(props && props.standalone) : true;
      const [busy, setBusy] = React.useState(false);
      const [failed, setFailed] = React.useState(false);
      const flip = async () => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        writeFairySettings({ enabled: !enabled });
        // Wait for the host to commit before requesting head assets for the
        // new state; a fixed delay alone loses slow or queued writes on reload.
        if (!await flushHostPatch()) { setFailed(true); setBusy(false); return; }
        window.setTimeout(() => { try { window.location.reload(); } catch (error) { /* ignore */ } }, 400);
      };
      const copy = h('div', {
        className: 'fairy-set-copy',
        style: standalone
          ? { display: 'flex', flex: '1 1 200px', flexDirection: 'column', gap: '3px', minWidth: 0 }
          : undefined,
      },
        h('b', { style: standalone ? { fontSize: '15px', fontWeight: 600 } : undefined }, 'Fairy'),
        h('span', { style: standalone ? { fontSize: '12px', lineHeight: 1.5, opacity: .75 } : undefined },
          '关闭后所有设备回到原生界面'));
      const control = h('button', {
        type: 'button',
        className: 'fairy-set-toggle',
        'data-on': enabled ? 'true' : 'false',
        'data-fairy-master': enabled ? 'on' : 'off',
        disabled: busy,
        // Inline styles are required when off: early.css is not injected then.
        style: standalone ? {
          minWidth: '52px', height: '28px', padding: '0 12px', cursor: busy ? 'default' : 'pointer',
          border: '1px solid rgba(90,208,255,.5)', borderRadius: '8px',
          background: 'rgba(90,208,255,.14)', color: 'inherit', font: 'inherit',
        } : undefined,
        onClick: flip,
      }, enabled ? '开' : '关');
      return h('div', {
        className: 'fairy-set-row fairy-master-switch',
        'data-enabled': enabled ? 'true' : 'false',
        style: standalone ? { display: 'flex', alignItems: 'center', gap: '12px', padding: '14px 16px' } : undefined,
      }, copy, control, failed ? h('span', { role: 'status' }, '保存失败，请重试') : null);
    }

    // The host can keep retained/embedded composers mounted at the same time.
    // `querySelector` therefore does not identify the composer the user is
    // actually looking at: a hidden subagent card used to win, leaving the main
    // conversation on the stock composer. Pick a rendered card, prefer the
    // active session, and keep sidebar/embedded cards as the last fallback.
    // One values/heartbeat pass resolves the visible composer once: the same
    // pass asks for it through activeSessionId, visibleSessionId, timer bar and
    // surface sync. Each raw probe scans the document and forces layout, so a
    // pass-scoped cache removes five redundant scans without caching across
    // event handlers (where the visible card may have changed).
    let cardPassToken = 0;
    let cardPassFor = -1;
    let cardPassValue = null;
    let cardPassActive = false;
    // Last card resolved outside a pass. Callers such as visibleSessionId and
    // the optimizer used to re-measure every composer card on each call; a
    // connected, marked card is stable until a structural change clears this.
    let composerCardCache = null;
    const invalidateComposerCard = () => { composerCardCache = null; };
    const beginCardPass = () => { cardPassToken += 1; cardPassActive = true; };
    const endCardPass = () => { cardPassActive = false; cardPassFor = -1; cardPassValue = null; };
    const findComposerCard = () => {
      const rendered = (node) => {
        if (!node.isConnected || node.closest('[hidden]')) return false;
        // One layout read: a zero rect already covers display:none and
        // unrendered boxes, so getClientRects() + getBoundingClientRect() no
        // longer force two reflows per candidate.
        const rect = node.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) return false;
        const style = getComputedStyle(node);
        // The boot gate hides the composer with `visibility: hidden` until the
        // skin has decorated it. Treat that one state as renderable, otherwise
        // the probe rejects every card, decoration never runs, and the marker
        // that opens the gate is never written — the composer stays stock.
        const bootGated = typeof node.hasAttribute === 'function'
          && node.hasAttribute('data-composer-card') && !ROOT.hasAttribute('data-fairy-ready');
        if (style.display === 'none' || style.visibility === 'collapse'
          || (style.visibility === 'hidden' && !bootGated)) return false;
        return rect.bottom > 0 && rect.right > 0
          && rect.top < window.innerHeight && rect.left < window.innerWidth;
      };
      const cards = [...document.querySelectorAll('[data-composer-card]')];
      const visible = cards.filter(rendered);
      if (!visible.length) return null;
      const sessionId = [...document.querySelectorAll('[data-conversation-session]')]
        .filter(rendered)
        .map((node) => node.getAttribute('data-conversation-session'))
        .find(Boolean);
      const primary = visible.filter((card) => !card.closest('[data-sidebar-chat]')
        && card.closest(`${hostSelector('mP3x-q_mainPanel')}, [data-composer-seat]`));
      if (sessionId) {
        const activePrimary = primary.find((card) => card.closest('[data-conversation-session]')
          ?.getAttribute('data-conversation-session') === sessionId);
        if (activePrimary) return activePrimary;
      }
      // A new-chat hero has no session id, while an embedded subagent chat
      // does. The main-panel card must still win over that child session.
      if (primary.length) return primary[0];
      if (sessionId) {
        const active = visible.find((card) => card.closest('[data-conversation-session]')
          ?.getAttribute('data-conversation-session') === sessionId);
        if (active) return active;
      }
      return visible.find((card) => !card.closest('[data-sidebar-chat]')) || visible[0];
    };
    const passComposerCard = () => {
      // Event handlers outside a values/heartbeat pass reuse the cached card
      // while it is still connected and marked; structural changes invalidate
      // it. The pass itself still resolves fresh once per pass (geometry probe).
      if (!cardPassActive) {
        if (composerCardCache && composerCardCache.isConnected
          && typeof composerCardCache.hasAttribute === 'function'
          && composerCardCache.hasAttribute('data-composer-card')) return composerCardCache;
        const card = findComposerCard();
        composerCardCache = card;
        return card;
      }
      if (cardPassFor === cardPassToken && cardPassValue?.isConnected) return cardPassValue;
      const card = findComposerCard();
      cardPassFor = cardPassToken;
      cardPassValue = card;
      composerCardCache = card;
      return card;
    };
    // Shared by Settings, the optimizer and composer value sync. The DOM is
    // authoritative for the visible conversation; callers that need a service
    // fallback layer it on top of this id.
    const findVisibleConversationId = () => {
      const card = passComposerCard();
      // If the selected primary card has no session (new-chat hero), do not
      // borrow a visible subagent/embedded session id from elsewhere in the DOM.
      return card?.closest('[data-conversation-session]')?.getAttribute('data-conversation-session') || '';
    };
    // The service-side answer to the same question, for callers outside the
    // DOM's reach (home board, settings, passive opens). Prefer a named
    // Session; a blank one is still main-view and is returned when it is all
    // there is, because its log has nothing to acknowledge either way.
    const fairyMainViewSessionId = () => {
      try {
        const sessions = fairyCtx && typeof fairyCtx.get === 'function' ? fairyCtx.get('sessions') : null;
        const list = sessions?.list?.getSnapshot?.() || null;
        const rows = Object.values((list && list.byId) || {});
        const main = rows.find((row) => row && row.blank !== true && (row.retainedBy?.mainView || 0) > 0)
          || rows.find((row) => row && (row.retainedBy?.mainView || 0) > 0);
        return main?.id;
      } catch (error) {
        return undefined;
      }
    };
    const readCurrentModel = (dirs, sessionId) => {
      try {
        if (!dirs || !sessionId || typeof dirs.directoryFor !== 'function') return null;
        const current = dirs.directoryFor(sessionId)?.store?.getSnapshot?.()?.current;
        if (!current || typeof current.provider !== 'string' || typeof current.model !== 'string') return null;
        return { provider: current.provider, model: current.model };
      } catch (error) { return null; }
    };
    const optimizeRowLiveModel = () => readCurrentModel(fairyCtx?.get?.('modelDirectories'), findVisibleConversationId());

    // Model override for the composer prompt optimizer. Empty = follow the
    // model currently selected in the composer; a chosen pair is persisted as
    // a Fairy setting and applied by the host on every device.
    //
    // The optimizer itself is a session-independent host route, so this picker
    // must not depend on a live conversation either: Settings can be opened on
    // the new-chat screen, where no session directory exists. That dependency
    // left the list with only the "follow" entry, so no provider could be
    // chosen at all. Prefer the session directory (it carries the provider
    // failures the composer shows) and fall back to the Host catalog, which is
    // the same source the native model picker fills from.
    function OptimizeModelRow(props) {
      const [options, setOptions] = React.useState([]);
      const [catalogState, setCatalogState] = React.useState('loading');
      React.useEffect(() => {
        let alive = true;
        const collect = (groups) => {
          const list = [];
          for (const group of (Array.isArray(groups) ? groups : [])) {
            for (const model of (Array.isArray(group.models) ? group.models : [])) {
              const provider = String(group.id || '');
              const modelId = String(model.id || '');
              if (!provider || !modelId) continue;
              list.push({
                value: provider + '|' + modelId,
                label: (group.name || group.label || provider) + ' · ' + (model.name || model.label || modelId),
              });
            }
          }
          return list;
        };
        const load = async () => {
          const list = [];
          try {
            const dirs = fairyCtx?.get?.('modelDirectories');
            const sid = findVisibleConversationId();
            if (dirs && sid && typeof dirs.directoryFor === 'function') {
              try {
                const directory = dirs.directoryFor(sid);
                await directory.load?.();
                if (!alive) return;
                list.push(...collect(directory.store?.getSnapshot?.()?.groups));
              } catch (error) { /* no live session scope: use the Host catalog */ }
            }
          } catch (error) { /* service absent */ }
          if (!list.length) {
            try {
              const api = fairyCtx || {};
              const response = await (api.remote?.session?.modelCatalog?.() || api.get?.('remote')?.session?.modelCatalog?.());
              if (!alive) return;
              if (response && response.ok && response.value) list.push(...collect(response.value.groups));
            } catch (error) { /* offline: the stored value stays usable */ }
          }
          if (!alive) return;
          setOptions(list);
          setCatalogState(list.length ? 'ready' : 'empty');
        };
        load();
        return () => { alive = false; };
      }, []);
      const value = (props.state.optimizeProvider || '') + '|' + (props.state.optimizeModel || '');
      const known = options.some((option) => option.value === value);
      // A stored pair that left the catalog must stay visible and selectable:
      // silently showing "follow" hid exactly the wrong-provider state this
      // setting exists to correct.
      const stale = !!props.state.optimizeProvider && !!props.state.optimizeModel && !known;
      const selected = known ? value : (stale ? value : '');
      const live = optimizeRowLiveModel();
      const followHint = live
        ? '当前跟随：' + live.provider + ' · ' + live.model
        : '当前跟随：输入框里选中的模型';
      return h('div', { className: 'fairy-set-textrow' },
        h('span', { className: 'fairy-set-textlabel' }, '提示词优化模型'),
        h('select', {
          className: 'fairy-set-input',
          value: selected,
          onChange: (event) => {
            const picked = event.target.value;
            if (!picked || picked === value) {
              props.update({ optimizeProvider: '', optimizeModel: '' });
              return;
            }
            const index = picked.indexOf('|');
            props.update({
              optimizeProvider: picked.slice(0, index),
              optimizeModel: picked.slice(index + 1),
            });
          },
        },
          h('option', { value: '' }, '跟随输入框当前模型'),
          ...(stale ? [h('option', { key: value, value }, '不可用：' + value.replace('|', ' · ') + '（选中即清除）')] : []),
          ...options.map((option) => h('option', { key: option.value, value: option.value }, option.label))),
        h('span', { className: 'fairy-set-texthint' },
          stale
            ? '已选的供应商 / 模型不在当前目录里，优化会失败；换成下面的可用项。'
            : (catalogState === 'empty'
              ? '模型目录加载失败，暂时无法指定；可先用「跟随输入框当前模型」。'
              : followHint + '。指定后所有设备都固定用这个模型。')));
    }

    function FairyMapConfig() {
      const [view, setView] = React.useState(null);
      const [provider, setProvider] = React.useState('amap');
      const [timeoutMs, setTimeoutMs] = React.useState('15000');
      const [maxQps, setMaxQps] = React.useState('2');
      const [amapKey, setAmapKey] = React.useState('');
      const [tencentKey, setTencentKey] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [note, setNote] = React.useState('');
      const applyView = (data) => {
        setView(data);
        setProvider(data.provider || 'amap');
        setTimeoutMs(String(data.timeoutMs || 15000));
        setMaxQps(String(data.maxQps || 2));
      };
      const load = async () => {
        try {
          const response = await window.fetch('/fairy-skin/map-config', { credentials: 'same-origin', cache: 'no-store' });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || '地图配置读取失败');
          applyView(data);
          setNote('');
        } catch (error) {
          setNote(error.message || '地图配置读取失败');
        }
      };
      React.useEffect(() => { load(); }, []);
      const save = async (clear = false) => {
        const timeout = Number(timeoutMs);
        const qps = Number(maxQps);
        // Clearing a key only needs the provider: validating the advanced
        // fields first made the clear button unusable while one was invalid.
        if (!clear) {
          if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 60000) {
            setNote('超时必须是 1000–60000 毫秒'); return;
          }
          if (!Number.isInteger(qps) || qps < 1 || qps > 20) {
            setNote('QPS 必须是 1–20 的整数'); return;
          }
          if (amapKey && (amapKey.length < 8 || amapKey.length > 200)) {
            setNote('高德 Key 长度应为 8–200'); return;
          }
          if (tencentKey && (tencentKey.length < 8 || tencentKey.length > 200)) {
            setNote('腾讯 Key 长度应为 8–200'); return;
          }
        }
        setBusy(true); setNote('');
        try {
          // Clear only the provider that is actually selected: the old button
          // always sent clearAmapKey, so a Tencent key could never be removed.
          const body = clear
            ? { provider, [provider === 'tencent' ? 'clearTencentKey' : 'clearAmapKey']: true }
            : {
              provider, timeoutMs: timeout, maxQps: qps,
              ...(amapKey ? { amapKey } : {}), ...(tencentKey ? { tencentKey } : {}),
            };
          const response = await window.fetch('/fairy-skin/map-config', {
            method: 'POST', credentials: 'same-origin', cache: 'no-store',
            headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || '地图配置保存失败');
          applyView(data);
          setAmapKey('');
          setTencentKey('');
          setNote(clear ? 'Key 已清除' : '地图配置已更新');
        } catch (error) {
          setNote(error.message || '地图配置保存失败');
        } finally {
          setBusy(false);
        }
      };
      const amapReady = view?.key?.configured === true;
      const tencentReady = view?.tencent?.configured === true;
      // One connection card: the data source decides which single Key field is
      // relevant, so the other provider's field is not shown at all.
      const keyRow = (label, value, setValue, ready, placeholder) => h('label', { className: 'fairy-set-textrow' },
        h('span', { className: 'fairy-set-textlabel' }, label),
        h('input', {
          className: 'fairy-set-input', type: 'password', value,
          placeholder: ready ? '已配置；留空表示不修改' : placeholder,
          autoComplete: 'new-password', spellCheck: false,
          onChange: (event) => setValue(event.target.value),
        }),
        h('span', { className: 'fairy-set-texthint' },
          view ? (ready ? 'Key 已配置，浏览器永远看不到原值。' : '尚未配置 Key，该数据源不可用。') : '正在读取配置…'));
      return h('div', { className: 'fairy-map-config' },
        h('div', { className: 'fairy-set-textrow' },
          h('span', { className: 'fairy-set-textlabel' }, '数据源'),
          h('div', { className: 'fairy-set-seg' },
            h('button', { type: 'button', className: 'fairy-set-seg-btn', 'data-on': provider === 'amap' ? 'true' : 'false', onClick: () => setProvider('amap') }, '高德'),
            h('button', { type: 'button', className: 'fairy-set-seg-btn', 'data-on': provider === 'tencent' ? 'true' : 'false', onClick: () => setProvider('tencent') }, '腾讯'),
            h('button', { type: 'button', className: 'fairy-set-seg-btn', 'data-on': provider === 'osm' ? 'true' : 'false', onClick: () => setProvider('osm') }, '免费 OSM')),
          h('span', { className: 'fairy-set-texthint' }, provider === 'osm'
            ? 'OSM 不需要 Key，但只覆盖驾车/步行/骑行，没有公交与 POI。'
            : '路线、地址解析与 POI 都走这一家；两家 Key 不会同时使用。')),
        provider === 'amap'
          ? keyRow('高德 Web 服务 Key', amapKey, setAmapKey, amapReady, '填写后只保存在 DSH 凭据中')
          : null,
        provider === 'tencent'
          ? keyRow('腾讯位置服务 Key', tencentKey, setTencentKey, tencentReady, '填写后只保存在 DSH 凭据中')
          : null,
        h('details', { className: 'fairy-set-details fairy-map-advanced' },
          h('summary', null, h('span', null, '高级'),
            h('span', { className: 'fairy-set-sect-hint' }, '超时 / 限流')),
          h('div', { className: 'fairy-set-details-body' },
            h('div', { className: 'fairy-map-config-numbers' },
              h('label', { className: 'fairy-set-textrow' },
                h('span', { className: 'fairy-set-textlabel' }, '超时（毫秒）'),
                h('input', { className: 'fairy-set-input', type: 'number', min: 1000, max: 60000, step: 1000, value: timeoutMs, onChange: (event) => setTimeoutMs(event.target.value) })),
              h('label', { className: 'fairy-set-textrow' },
                h('span', { className: 'fairy-set-textlabel' }, 'QPS 上限'),
                h('input', { className: 'fairy-set-input', type: 'number', min: 1, max: 20, step: 1, value: maxQps, onChange: (event) => setMaxQps(event.target.value) }))),
            h('div', { className: 'fairy-set-texthint' }, '默认值够用；只有遇到配额限制或网络慢时才需要调。QPS 同时约束高德与腾讯。'))),
        h('div', { className: 'fairy-map-config-actions' },
          h('button', { type: 'button', className: 'fairy-set-action primary', disabled: busy, onClick: () => save(false) }, busy ? '保存中…' : '保存'),
          provider !== 'osm' && (provider === 'amap' ? amapReady : tencentReady)
            ? h('button', { type: 'button', className: 'fairy-set-action', disabled: busy, onClick: () => save(true) },
              provider === 'amap' ? '清除高德 Key' : '清除腾讯 Key')
            : null,
          h('span', { className: 'fairy-set-texthint', role: 'status' }, note)));
    }

    function FairySettingsCard() {
      const [state, setState] = React.useState(() => readFairySettings());
      const [sync, setSync] = React.useState(() => hostSyncState);
      const [fxPkg, setFxPkg] = React.useState(() => ROOT.getAttribute('data-fairy-fx-pkg') || 'off');
      React.useEffect(() => {
        const onFx = () => setFxPkg(ROOT.getAttribute('data-fairy-fx-pkg') || 'off');
        window.addEventListener('fairy-fx-status', onFx);
        onFx();
        return () => window.removeEventListener('fairy-fx-status', onFx);
      }, []);
      const update = (patch) => setState(writeFairySettings(patch));
      // The card mirrors the live store instead of its own snapshot: a host
      // hydrate that lands after this pane opened must update the visible
      // toggles, and a failed host write has to be visible, not implied.
      React.useEffect(() => {
        const refresh = () => { setState(fairySettings); setSync(hostSyncState); };
        window.addEventListener('fairy-settings-change', refresh);
        window.addEventListener('fairy-host-sync', refresh);
        refresh();
        return () => {
          window.removeEventListener('fairy-settings-change', refresh);
          window.removeEventListener('fairy-host-sync', refresh);
        };
      }, []);
      // One segmented button for both kinds of choice: a single setting key,
      // or a computed value that writes several keys at once (backdrop).
      const segment = (value, label, on, onClick) => h('button', {
        type: 'button',
        className: 'fairy-set-seg-btn',
        'data-on': on ? 'true' : 'false',
        onClick,
      }, label);
      const settingSegment = (key, value, label) => segment(value, label,
        (state[key] || (key === 'chatWidth' ? DEFAULT_SETTINGS.chatWidth : '')) === value,
        () => update({ [key]: value }));
      const toggle = (key) => h('button', {
        type: 'button',
        className: 'fairy-set-toggle',
        'data-on': state[key] ? 'true' : 'false',
        onClick: () => update({ [key]: !state[key] }),
      }, state[key] ? '开' : '关');
      // One page, most-used first. A tab bar forced a click before every
      // setting family and each pane held only 3-5 rows, so the section
      // order now mirrors how often each group is touched: effects, layout,
      // home, optimize, map, plugins.
      const row = (key, title, hint) => h('div', { className: 'fairy-set-row' },
        h('div', { className: 'fairy-set-copy' }, h('b', null, title), h('span', null, hint)),
        toggle(key));
      const section = (id, title, hint, children) => h('div', { className: 'fairy-set-sect', 'data-sect': id },
        h('div', { className: 'fairy-set-sect-head' },
          h('span', { className: 'fairy-set-sect-title' }, title),
          hint ? h('span', { className: 'fairy-set-sect-hint' }, hint) : null),
        ...children);
      // Background texture used to be two switches (grid + grain). One four-way
      // control covers the same states without asking the user to reason about
      // two independent booleans that only differ visually.
      const gridOn = state.grid !== false;
      const grainOn = state.grain !== false;
      const backdrop = !gridOn && !grainOn ? 'none' : gridOn && grainOn ? 'both' : (gridOn ? 'grid' : 'grain');
      const setBackdrop = (value) => update({
        grid: value === 'grid' || value === 'both',
        grain: value === 'grain' || value === 'both',
      });
      const backdropBtn = (value, label) => segment(value, label, backdrop === value, () => setBackdrop(value));
      const fxLabel = fxPkg === 'ready' ? '已加载 · 运行中'
        : fxPkg === 'loading' ? '按需加载中…'
          : fxPkg === 'error' ? '加载失败'
            : '未加载';
      return h('div', { className: 'fairy-settings' },
        h('div', { className: 'fairy-set-head' },
          h('span', { className: 'fairy-set-title' }, 'Fairy 设置'),
          h('span', { className: 'fairy-set-ver' }, 'v' + FAIRY_VERSION + ' · client')),
        h(FairyMasterSwitch, { enabled: true }),
        section('fx', '特效', '最常用', [
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '特效档位'),
              h('span', null, '低特效只保留静态界面，打开更快、更省电；高特效按需下载专属特效包，开启眼徽追踪、光环、粒子、指针光场、卡片倾斜与发送反馈。')),
            h('div', { className: 'fairy-set-seg' },
              settingSegment('motion', 'auto', '自动'), settingSegment('motion', 'full', '高特效'), settingSegment('motion', 'low', '低特效'))),
          h('div', { className: 'fairy-set-row fairy-fx-pack' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '高特效包 · 按需下载'),
              h('span', null, '独立特效样式与交互运行时（合计约 ' + FAIRY_FX_GZ_KB + ' KB gzip）；只在启动完成且实际处于高特效档时下载启用，切回低特效即卸载，低特效访问不请求。')),
            h('span', { className: 'fairy-fx-pack-state', 'data-state': fxPkg, role: 'status' }, fxLabel),
            fxPkg === 'ready'
              ? h('button', {
                type: 'button', className: 'fairy-set-preview',
                onClick: () => { try { window.__fairyHighFx?.preview?.(); } catch (error) { /* ignore */ } },
              }, '预览')
              : fxPkg === 'error'
                ? h('button', {
                  type: 'button', className: 'fairy-set-preview',
                  onClick: () => { try { window.__fairyRetryFx?.(); } catch (error) { /* ignore */ } },
                }, '重试')
                : null),
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '背景质感'),
              h('span', null, '全屏淡网格与细颗粒纹理，可单独或同时开启。')),
            h('div', { className: 'fairy-set-seg' },
              backdropBtn('none', '无'), backdropBtn('grid', '网格'),
              backdropBtn('grain', '颗粒'), backdropBtn('both', '网格+颗粒'))),
        ]),
        h('details', { className: 'fairy-set-details' },
          h('summary', null, h('span', null, '自定义特效'),
            h('span', { className: 'fairy-set-sect-hint' }, '眼徽 / 频谱')),
          h('div', { className: 'fairy-set-details-body' },
            row('eye', '眼徽动画', '眨眼、闭眼、半睑、瞟视与呼吸；低特效关闭。'),
            row('wave', '频谱/波形动画', '输入坞上下文的音量条动画；低特效关闭。'),
            h('div', { className: 'fairy-set-texthint' }, '特效档位选「低」时这两项自动关闭，无需单独设置。'))),
        section('layout', '布局', null, [
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '对话宽度'),
              h('span', null, state.chatWidth === 'custom'
                ? '当前为自定义宽度（拖动对话区左右边缘调整；双击边缘恢复铺满）。'
                : '默认铺满可用宽度；也可选择标准 880 / 宽 1080，或拖动对话区左右边缘微调。')),
            h('div', { className: 'fairy-set-seg' },
              settingSegment('chatWidth', 'full', '满宽'), settingSegment('chatWidth', 'standard', '标准'), settingSegment('chatWidth', 'wide', '宽'))),
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '输入框宽度'),
              h('span', null, state.composerWidth === 'full'
                ? '输入框左右占满对话区域，不留缝隙。'
                : '默认与对话区同宽，左右边缘对齐。')),
            h('div', { className: 'fairy-set-seg' },
              settingSegment('composerWidth', 'match', '同宽'), settingSegment('composerWidth', 'full', '占满'))),
        ]),
        section('home', '首页', '看板与待办', [
          h(FairyHomeSettings),
        ]),
        section('optimize', '提示词优化', '输入框发送键左侧', [
          h(OptimizeModelRow, { state, update }),
        ]),
        section('map', '地图', 'Fairy 原生工具 · 自由地图卡', [
          h(FairyMapConfig),
        ]),
        h('details', { className: 'fairy-set-details' },
          h('summary', null, h('span', null, '插件'),
            h('span', { className: 'fairy-set-sect-hint' }, '显隐')),
          h('div', { className: 'fairy-set-details-body' },
            h(FairyPluginVisibility, { state, update }))),
        h('div', { className: 'fairy-set-foot' },
          h('button', {
            type: 'button',
            className: 'fairy-set-reset',
            title: '只重置皮肤与布局；首页待办、地图 Key 与飞书连接不受影响',
            onClick: () => setState(writeFairySettings({ ...DEFAULT_SETTINGS })),
          }, '恢复默认'),
          h('span', null, sync === 'synced'
            ? '设置保存在本机 DSH，换浏览器或设备同样生效。'
            : sync === 'saving'
              ? '正在写入本机 DSH…'
              : sync === 'local'
                ? '本机 DSH 暂时不可达，设置暂存在本浏览器。'
                : '正在读取本机 DSH 设置…')));
    }

    const EYE_SVG = `<!-- SPDX-License-Identifier: Apache-2.0 Adapted from Fairy-DSH, Copyright 2026 Chengzhibense. Source commit d639887a386b0de6fef2e61c97dc268631854591: mascot-geometry.js / mascot-eye-svg.js (see ../NOTICE). MODIFIED for pi-fairy-animation: standalone SVG, padded canvas, named offline animation anchors, white outer halo in both themes, separate contrast edge; browser effects, states, scanlines and glitch clones removed. Generated PNGs and vector previews inherit this attribution; see ../NOTICE. --> <svg class="fairy-eye-svg" xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-1 -1 162 162"> <defs> <linearGradient id="outer-gradient" x1=".2" y1="0" x2=".8" y2="1"> <stop stop-color="#3145d6"/> <stop offset=".54" stop-color="#2233b2"/> <stop offset="1" stop-color="#2b3cbc"/> </linearGradient> <!-- One static radial field replaces separate halo strokes, avoiding alpha seams. --> <radialGradient id="sclera-halo-gradient" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="56" color-interpolation="linearRGB"> <stop offset=".82" stop-color="#ffffff" stop-opacity="0"/> <stop offset=".864" stop-color="#ffffff" stop-opacity=".22"/> <stop offset=".875" stop-color="#ffffff" stop-opacity=".28"/> <stop offset=".89" stop-color="#ffffff" stop-opacity=".19"/> <stop offset=".91" stop-color="#ffffff" stop-opacity=".11"/> <stop offset=".94" stop-color="#ffffff" stop-opacity=".07"/> <stop offset=".96" stop-color="#ffffff" stop-opacity=".035"/> <stop offset="1" stop-color="#ffffff" stop-opacity="0"/> </radialGradient> <radialGradient id="outer-halo-gradient" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="79" color-interpolation="linearRGB"> <stop offset=".80" stop-color="#ffffff" stop-opacity="0"/> <stop offset=".84" stop-color="#ffffff" stop-opacity=".10"/> <stop offset=".868" stop-color="#ffffff" stop-opacity=".28"/> <stop offset=".90" stop-color="#ffffff" stop-opacity=".18"/> <stop offset=".95" stop-color="#ffffff" stop-opacity=".06"/> <stop offset=".99" stop-color="#ffffff" stop-opacity=".02"/> <stop offset="1" stop-color="#ffffff" stop-opacity="0"/> </radialGradient> <radialGradient id="highlight-halo-gradient" gradientUnits="userSpaceOnUse" cx="98" cy="100.5" r="18" color-interpolation="linearRGB"> <stop offset=".53" stop-color="#f5f8fd" stop-opacity="0"/> <stop offset=".56" stop-color="#f5f8fd" stop-opacity=".16"/> <stop offset=".611" stop-color="#f5f8fd" stop-opacity=".43"/> <stop offset=".72" stop-color="#f5f8fd" stop-opacity=".19"/> <stop offset=".77" stop-color="#f5f8fd" stop-opacity=".12"/> <stop offset=".83" stop-color="#f5f8fd" stop-opacity=".055"/> <stop offset=".89" stop-color="#f5f8fd" stop-opacity=".02"/> <stop offset=".96" stop-color="#f5f8fd" stop-opacity=".004"/> <stop offset="1" stop-color="#f5f8fd" stop-opacity="0"/> </radialGradient> <clipPath id="fairy-lid-cover-clip"><circle cx="80" cy="80" r="56"/></clipPath> </defs> <!-- 79-unit halo within an 81-unit half-canvas: padding with near-original apparent disc size. --> <g id="fairy"> <circle id="outer-halo" cx="80" cy="80" r="79" fill="url(#outer-halo-gradient)"/> <!-- Only this supporting edge changes with theme; white rim and halo stay white. --> <circle id="contrast-edge" cx="80" cy="80" r="68" fill="none" stroke="#dceaff" stroke-width="1.8"/> <circle id="outer-disc" cx="80" cy="80" r="68" fill="url(#outer-gradient)" stroke="#f2fbff" stroke-width="1.2"/> <g id="corners" transform="rotate(0 80 80)" fill="#1f2573"> <circle cx="80" cy="80" r="51.75"/> <rect x="37" y="37" width="86" height="86" rx="2" transform="rotate(3 80 80)"/> </g> <g id="eye-anatomy"><g id="sclera" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="48" fill="#eef0f5"/> <circle id="sclera-halo" cx="80" cy="80" r="56" fill="url(#sclera-halo-gradient)"/> <circle cx="80" cy="80" r="48" fill="none" stroke="#ffffff" stroke-width=".8" stroke-opacity=".16"/> </g> <g id="iris-outer" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="33" fill="#9daee0"/> </g> <g id="iris-blue" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="24.15" fill="#eef0f5"/> <circle cx="80" cy="80" r="23.5" fill="#2f74c9"/> </g> <g id="pupil" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="16.6" fill="none" stroke="#f5f8fd" stroke-width=".1"/> <circle cx="80" cy="80" r="16" fill="#2e2f78"/> </g> <!-- Same phase as blue iris, but painted last (above pupil), as in upstream. --> <g id="highlight" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle id="highlight-halo" cx="98" cy="100.5" r="18" fill="url(#highlight-halo-gradient)"/> <circle id="catchlight-lower-right" cx="98" cy="100.5" r="11" fill="#f5f8fd"/> </g> </g> <g id="fairy-lid-cover" clip-path="url(#fairy-lid-cover-clip)"><path class="fairy-lid-shape" d="M20 60 Q80 90 140 60 V-40 H20 Z" fill="#1f2573"/></g> </g> </svg> `;

    const LOGO_SVG = `<svg class="fairy-logo-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true"><defs><radialGradient id="fairy-logo-blue" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#00103c"/><stop offset="70%" stop-color="#0a2f9e"/><stop offset="79%" stop-color="#0a2f98"/><stop offset="86%" stop-color="#133fa8"/><stop offset="94%" stop-color="#1e55c0"/><stop offset="100%" stop-color="#2f6ac8"/></radialGradient><clipPath id="fairy-logo-core"><circle cx="50" cy="50" r="17.5"/></clipPath></defs><circle cx="50" cy="50" r="50" fill="#f5f5f3"/><circle cx="50" cy="50" r="47" fill="url(#fairy-logo-blue)"/><path d="M50 9 Q60 32 76 25 Q72 40 91 50 Q72 60 76 75 Q60 68 50 91 Q40 68 24 75 Q28 60 9 50 Q28 40 24 25 Q40 32 50 9 Z" fill="#000205"/><circle cx="50" cy="50" r="37" fill="#000205"/><circle cx="50" cy="50" r="27" fill="#f0f0ee"/><circle cx="50" cy="50" r="17.5" fill="#040b16"/><path d="M58.0 53.0 C62.0 53.0 66.0 56.0 66.0 59.5 C66.0 63.0 63.0 66.0 58.0 66.8 C54.0 67.5 50.5 67.0 49.5 66.5 C48.5 63.0 49.0 59.5 50.5 57.5 C52.5 55.0 55.0 53.0 58.0 53.0 Z" fill="#f5f5f2" clip-path="url(#fairy-logo-core)"/></svg>`;

    function Eye(props) {
      return h('div', {
        className: 'fairy-eye ' + (props && props.className ? props.className : ''),
      }, h('div', {
        className: 'fairy-eye-motion',
        dangerouslySetInnerHTML: { __html: EYE_SVG },
      }));
    }
    function FairyBrandEye() {
      return h('span', {
        className: 'fairy-brand-eye',
        'aria-hidden': 'true',
        dangerouslySetInnerHTML: { __html: LOGO_SVG },
      });
    }
    function FairyBrandName() {
      return h('span', { className: 'fairy-brand-txt' },
        h('b', null, 'FAIRY'),
        h('span', null, BRAND_SUB),
      );
    }
    // ── home dashboard ────────────────────────────────────────────────────
    // The new-chat page carries what the profile's own session list cannot:
    // Timeline progress for recent sessions plus personal and per-project
    // todos. The host half (lib/home.js) owns both the aggregation and the
    // JSON file, so this component never touches a session log.
    const HOME_ENDPOINT = '/fairy-skin/home';
    const HOME_REFRESH_MS = 30000;
    const HOME_RUNNING_REFRESH_MS = 10000;
    /** Nodes shown per project on the home board; the rest live on the 待办 page. */
    const TODO_ROWS = 4;
    let fairyToastSink = null;
    const notifyFairy = (text) => { if (fairyToastSink) fairyToastSink(text); };

    function fairyHomeRequest(body) {
      try {
        return window.fetch(HOME_ENDPOINT, body
          ? { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) }
          : { credentials: 'same-origin', cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : null))
          .catch(() => null);
      } catch (error) {
        return Promise.resolve(null);
      }
    }

    let homeReadInflight = null;
    let homeWriteQueue = Promise.resolve();
    let homeWriteVersion = 0;
    function fairyHomeFetch(body) {
      if (body) {
        const version = ++homeWriteVersion;
        const task = homeWriteQueue.then(() => fairyHomeRequest(body));
        homeWriteQueue = task.then(() => {}, () => {});
        return task.then((next) => {
          // A later mutation owns the next visible snapshot. Old write replies
          // follow the shared fresh read instead of reverting a newer checkbox.
          if (body.reply !== 'ack' && version !== homeWriteVersion && next?.ok) return fairyHomeFetch();
          return next;
        });
      }
      if (homeReadInflight) return homeReadInflight;
      const version = homeWriteVersion;
      const task = homeWriteQueue.then(() => fairyHomeRequest()).then((next) => {
        if (version !== homeWriteVersion) {
          if (homeReadInflight === task) homeReadInflight = null;
          return fairyHomeFetch();
        }
        return next;
      }).finally(() => { if (homeReadInflight === task) homeReadInflight = null; });
      homeReadInflight = task;
      return task;
    }

    function fairyHomeAct(body) {
      return fairyHomeFetch(body).then((next) => (next && next.ok ? next : null));
    }

    // The host prewarms its shared scan while the shell mounts; request the
    // snapshot when apply starts and hand the finished task to the first
    // board mount, so the hero paints with data instead of waiting for its
    // own effect to run after the initial shell commit.
    let homePrefetch = null;
    let homePrefetchUsed = false;
    function prefetchFairyHome() {
      if (homePrefetchUsed || homePrefetch || homeWriteVersion > 0) return;
      try { homePrefetch = fairyHomeFetch(); } catch (error) { homePrefetch = null; }
    }
    function takeFairyHomePrefetch() {
      if (!homePrefetch) return null;
      const task = homePrefetch;
      homePrefetch = null;
      homePrefetchUsed = true;
      return task;
    }

    // A Session opened from the Workspace/sidebar never passes through the
    // home row click handler. The board is the only place that knows which log
    // version a Conversation had when it was rendered, so read acknowledgement
    // is derived from the board itself: while the main-view Conversation still
    // appears on it as unread, that row's version is the one to acknowledge.
    // A row that is absent is already read — nothing to retry.
    const homeSeenRequests = new Map();
    let homeSeenBoard = null;
    /**
     * Moment this board (or the todo page) was opened. Only output that was
     * already there counts as read: a background conversation that finishes
     * while the owner is looking at the board would otherwise be acknowledged
     * before they could click its row, and the unread row they were waiting
     * for would never appear.
     */
    let homeOpenedAt = 0;
    function fairyMarkVisibleSessionSeen(data = null) {
      if (data && data.ok === true && data.pending !== true) homeSeenBoard = data;
      const current = fairyMainViewSessionId();
      if (!current) return;
      const rows = (homeSeenBoard && homeSeenBoard.sessions) || [];
      const row = rows.find((item) => item && item.id === current);
      const log = row && row.log;
      if (!log || !Number.isFinite(log.ms)) return;
      if (!homeOpenedAt || !(log.ms < homeOpenedAt)) return;
      const previous = homeSeenRequests.get(current);
      if (previous && !logIsNewer(log, previous)) return;
      const version = ackVersion(log);
      homeSeenRequests.set(current, version);
      fairyHomeAct({ op: 'seen', sessionId: current, version, reply: 'ack' }).then((result) => {
        if (!result && homeSeenRequests.get(current) === version) homeSeenRequests.delete(current);
      });
    }

    /** Push the board's todos into the Feishu Bitable (host resolves the bot). */
    function fairyFeishuSync() {
      try {
        return window.fetch('/fairy-skin/feishu-sync', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }).then((response) => (response.ok ? response.json() : null)).catch(() => null);
      } catch (error) {
        return Promise.resolve(null);
      }
    }

    function fairyCalendarRequest(method) {
      try {
        return window.fetch('/fairy-skin/feishu-calendar', {
          method,
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          ...(method === 'POST' ? { body: '{}' } : {}),
        }).then((response) => (response.ok ? response.json() : null)).catch(() => null);
      } catch (error) {
        return Promise.resolve(null);
      }
    }

    /**
     * Show one Session in the main view. Returns whether a navigation owner
     * accepted it: a board row may only be consumed as read after this
     * succeeds, never before.
     */
    function fairyOpenSession(id) {
      try {
        const workspace = fairyCtx && typeof fairyCtx.get === 'function' ? fairyCtx.get('uiWorkspace') : null;
        if (workspace && typeof workspace.openSession === 'function') {
          workspace.openSession(id);
          return true;
        }
        // Older hosts expose only the Session controller: retaining the
        // Session as the main view is the same navigation without the
        // Workspace layer, and the reference stays held by the host view.
        const sessions = fairyCtx && typeof fairyCtx.get === 'function' ? fairyCtx.get('sessions') : null;
        if (sessions && typeof sessions.retain === 'function') {
          sessions.retain(id, { source: 'mainView' });
          return true;
        }
      } catch (error) { return false; }
      return false;
    }

    function fairyOpenWorkspaceNew(workspaceId) {
      try {
        const workspace = fairyCtx && typeof fairyCtx.get === 'function' ? fairyCtx.get('uiWorkspace') : null;
        if (!workspaceId) { notifyFairy('该项目未关联工作区，无法新建对话'); return; }
        if (!workspace) { notifyFairy('工作区服务暂不可用，请重试'); return; }
        if (typeof workspace.startSession === 'function') {
          workspace.startSession(workspaceId);
        } else if (typeof workspace.openWorkspace === 'function') {
          // Compatibility with older hosts: the second argument is a callback,
          // never a boolean. Keep the native promise rejection observable.
          Promise.resolve(workspace.openWorkspace(workspaceId)).catch(() => notifyFairy('无法新建对话，请重试'));
        }
      } catch (error) {
        notifyFairy('无法新建对话，请重试');
      }
    }

    const FAIRY_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    /** Short, human due label: today / tomorrow / weekday / MM-DD. */
    function fairyDueLabel(due, today) {
      if (!due) return '';
      if (due === today) return '今天';
      const base = Date.parse(today + 'T00:00:00');
      const target = Date.parse(due + 'T00:00:00');
      if (Number.isFinite(base) && Number.isFinite(target)) {
        const diff = Math.round((target - base) / 86400000);
        if (diff === 1) return '明天';
        if (diff === -1) return '昨天';
        if (diff > 1 && diff <= 6) return FAIRY_WEEKDAYS[new Date(target).getDay()];
      }
      return due.slice(5);
    }

    function fairyDateOffset(today, days) {
      const date = new Date((today || fairyTodayKey()) + 'T12:00:00');
      if (!Number.isFinite(date.getTime())) return today || '';
      date.setDate(date.getDate() + days);
      return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
    }

    function fairyTodayKey() {
      const date = new Date();
      return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
    }

    function fairyPathBasename(value) {
      const parts = String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').split('/');
      return parts[parts.length - 1] || '';
    }

    /** Workspaces are authoritative; stored projects fill gaps for legacy data. */
    function fairyTodoProjects(data) {
      const rows = [];
      const seen = new Set();
      const add = (name, extra = {}) => {
        const project = String(name || '').trim();
        if (!project || seen.has(project)) return;
        seen.add(project);
        const folders = Array.isArray(extra.folders) ? extra.folders.filter((folder) => typeof folder === 'string' && folder) : [];
        if (!folders.length && extra.path) folders.push(extra.path);
        rows.push({ project, title: extra.title || project, path: extra.path || folders[0] || '', folders, id: extra.id || '' });
      };
      for (const item of (data && data.workspaces) || []) add(item.project || fairyPathBasename(item.path), item);
      for (const item of (data && data.projectsInfo) || []) add(item.project, item);
      for (const item of (data && data.projects) || []) add(item);
      for (const item of Object.keys((data && data.todos && data.todos.projects) || {})) add(item);
      return rows;
    }

    function fairyProjectTodos(data, name) {
      const projects = data && data.todos && data.todos.projects;
      return projects && Object.hasOwn(projects, name) && Array.isArray(projects[name]) ? projects[name] : [];
    }

    /** Every workspace project, including 0% / 100% / no-todo ones. */
    function fairyValidDate(value) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
      const date = new Date(value + 'T12:00:00');
      return Number.isFinite(date.getTime())
        && date.getFullYear() === Number(value.slice(0, 4))
        && date.getMonth() + 1 === Number(value.slice(5, 7))
        && date.getDate() === Number(value.slice(8, 10));
    }

    /**
     * Phase of a session row. v2 snapshots send it explicitly; an old snapshot
     * only knew `running`, so anything not running counts as finished — an
     * unread row that is not being generated has stopped producing output.
     */
    function fairyRowRunning(row) {
      if (!row) return false;
      if (row.phase === 'running') return true;
      if (row.phase === 'finished') return false;
      return row.running === true;
    }

    /**
     * Does this row have a measured task tree? v2 sends `hasTree`; on a v1
     * snapshot only measured rows carried `parts` or a numeric `progress`
     * (v2 fills 0/100 for no-tree rows, so `percent` cannot be the signal).
     */
    function fairyRowHasTree(row) {
      if (!row) return false;
      if (row.hasTree === true) return true;
      if (row.hasTree === false) return false;
      return Boolean(row.parts) || Number.isFinite(row.progress);
    }

    /** Integer percentage: measured for a tree, 0/100 for a bare conversation. */
    function fairyRowPercent(row) {
      if (fairyRowHasTree(row)) {
        const value = Number.isFinite(row.percent) ? row.percent
          : (Number.isFinite(row.progress) ? row.progress : 0);
        return Math.max(0, Math.min(100, Math.round(value)));
      }
      return fairyRowRunning(row) ? 0 : 100;
    }

    /** Three segments for a tree; a flat bar still needs its filled width. */
    function fairyRowParts(row, percent) {
      const parts = row && row.parts;
      const values = parts ? [parts.done, parts.active, parts.pending] : [];
      if (values.length === 3 && values.every((value) => Number.isFinite(value))) {
        return {
          done: Math.max(0, Math.min(100, parts.done)),
          active: Math.max(0, Math.min(100, parts.active)),
          pending: Math.max(0, Math.min(100, parts.pending)),
        };
      }
      return { done: percent, active: 0, pending: Math.max(0, 100 - percent) };
    }

    function fairyRowLogMs(row) {
      const log = row && row.log;
      if (log && Number.isFinite(log.ms) && log.ms > 0) return log.ms;
      return Number.isFinite(row && row.updatedAt) ? row.updatedAt : 0;
    }

    /**
     * Inside one workspace group, sort by rank ascending: finished-and-unread
     * first (newest finish first), then running rows (newest output first),
     * then the rest. Host v2 sends the number; the fallback reproduces the same
     * order for old snapshots that may still sit in a browser cache.
     */
    function fairyCompareRows(a, b) {
      const rankA = Number(a && a.rank);
      const rankB = Number(b && b.rank);
      if (Number.isFinite(rankA) && Number.isFinite(rankB)) {
        return rankA - rankB || String(a.id || '').localeCompare(String(b.id || ''));
      }
      const bucket = (row) => (fairyRowRunning(row) ? 1 : (row && row.unread === true) ? 0 : 2);
      const left = bucket(a);
      const right = bucket(b);
      const stamp = (row) => {
        if (bucket(row) === 0 && Number.isFinite(row && row.finishedAt)) return row.finishedAt;
        return fairyRowLogMs(row);
      };
      return left - right || stamp(b) - stamp(a) || String(a.id || '').localeCompare(String(b.id || ''));
    }

    /**
     * One composer for every add entry point: home panels and the todo page.
     * One form for one batch — every non-empty line is a todo, one date covers
     * the batch, and a failed save keeps the draft so nothing is retyped.
     */
    function FairyTodoDialog(props) {
      const projects = Array.isArray(props.projects) ? props.projects : [];
      const initialProject = projects.some((item) => item.project === props.initialProject)
        ? props.initialProject : (props.initialScope === 'project' ? (projects[0] || {}).project || '' : '');
      const [scope, setScope] = React.useState(props.initialScope === 'project' ? 'project' : 'personal');
      const [project, setProject] = React.useState(initialProject);
      const [text, setText] = React.useState('');
      const [due, setDue] = React.useState(props.defaultDue || '');
      const [busy, setBusy] = React.useState(false);
      const [error, setError] = React.useState('');
      const dialogRef = React.useRef(null);
      const inputRef = React.useRef(null);
      const busyRef = React.useRef(false);
      const titleId = React.useId();
      const today = props.today || fairyTodayKey();
      const selected = projects.find((item) => item.project === project) || null;
      const selectedFolders = selected && Array.isArray(selected.folders) ? selected.folders : [];
      const selectedPathText = selectedFolders.length > 1
        ? selectedFolders.length + ' 个目录 · ' + (selected.path || selectedFolders[0])
        : (selected?.path || selectedFolders[0] || '');
      const selectedPathTitle = selectedFolders.length ? selectedFolders.join('\n') : (selected?.path || '');
      const rawLines = text.split('\n');
      const lines = rawLines.map((line) => line.trim()).filter(Boolean);
      const chars = lines.reduce((sum, line) => sum + line.length, 0);
      // Grow with the pasted plan, never past 8 rows: a one-line todo must not
      // reserve seven fixed rows, and a long plan should not become a page.
      const rows = Math.min(8, Math.max(3, rawLines.length));
      busyRef.current = busy;

      const close = React.useCallback(() => {
        if (!busyRef.current && typeof props.onClose === 'function') props.onClose();
      }, [props.onClose]);

      React.useEffect(() => {
        const opener = document.activeElement;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            close();
            return;
          }
          if (event.key !== 'Tab') return;
          const nodes = [...(dialogRef.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]') || [])]
            .filter((node) => node.getClientRects().length > 0);
          if (!nodes.length) {
            event.preventDefault();
            dialogRef.current?.focus();
            return;
          }
          const first = nodes[0];
          const last = nodes[nodes.length - 1];
          const active = document.activeElement;
          if (!dialogRef.current?.contains(active)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          } else if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => {
          window.cancelAnimationFrame(frame);
          document.removeEventListener('keydown', onKeyDown);
          document.body.style.overflow = previousOverflow;
          if (opener && typeof opener.focus === 'function' && opener.isConnected) opener.focus();
        };
      }, [close]);

      React.useEffect(() => {
        if (scope === 'project' && !projects.some((item) => item.project === project)) setProject((projects[0] || {}).project || '');
      }, [projects, project, scope]);

      const changeScope = (next) => {
        setScope(next);
        setError('');
        if (next === 'project' && !projects.some((item) => item.project === project)) setProject((projects[0] || {}).project || '');
      };

      const onEditorKeyDown = (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault();
          dialogRef.current?.requestSubmit();
        }
      };

      const submit = async (event) => {
        event.preventDefault();
        if (busyRef.current) return;
        if (scope === 'project' && !project) { setError('请先选择工作区'); return; }
        const values = text.split('\n').map((line) => line.trim()).filter(Boolean);
        if (!values.length) { setError('请至少输入一条待办'); return; }
        if (values.length > 200) { setError('单次最多添加 200 条待办'); return; }
        if (values.some((line) => line.length > 200)) { setError('每条待办最多 200 字'); return; }
        if (due && !fairyValidDate(due)) { setError('请选择有效截止日期'); return; }
        const items = values.map((line) => ({ text: line, due }));
        setBusy(true);
        setError('');
        const next = await fairyHomeAct({ op: 'batch', scope, ...(scope === 'project' ? { project } : {}), items });
        setBusy(false);
        if (!next) {
          const message = '待办保存失败，草稿已保留';
          setError(message);
          notifyFairy(message);
          return;
        }
        notifyFairy('已添加 ' + items.length + ' 条待办');
        // Hand the target scope back: the todo page opens the project block it
        // just wrote into, so a collapsed project never looks unsaved.
        if (typeof props.onSaved === 'function') {
          props.onSaved(next, { op: 'batch', items, scope, project: scope === 'project' ? project : '' });
        }
      };

      const overlay = h('div', {
        className: 'fairy-todo-overlay',
        onMouseDown: (event) => { if (event.target === event.currentTarget) close(); },
      },
        h('form', {
          ref: dialogRef,
          className: 'fairy-todo-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          tabIndex: -1,
          'aria-labelledby': titleId,
          onSubmit: submit,
        },
          h('header', { className: 'fairy-todo-dialog-head' },
            h('div', null,
              h('h2', { id: titleId }, '新建待办'),
              h('p', null, '一行一条，保存到 Fairy 首页与待办页。')),
            h('button', { type: 'button', className: 'fairy-todo-close', 'aria-label': '关闭', disabled: busy, onClick: close }, '×')),
          h('fieldset', { className: 'fairy-todo-fields', disabled: busy },
            h('div', { className: 'fairy-todo-field' },
              h('span', { className: 'fairy-todo-label' }, '归属'),
              h('div', { className: 'fairy-todo-scope' },
                h('button', { type: 'button', 'aria-pressed': scope === 'personal', className: scope === 'personal' ? 'on' : '', onClick: () => changeScope('personal') }, '个人待办'),
                h('button', { type: 'button', 'aria-pressed': scope === 'project', className: scope === 'project' ? 'on' : '', onClick: () => changeScope('project') }, '项目待办'))),
            scope === 'project' ? h('label', { className: 'fairy-todo-field' },
              h('span', { className: 'fairy-todo-label' }, '工作区'),
              h('select', { 'aria-label': '待办归属工作区', value: project, onChange: (event) => { setProject(event.target.value); setError(''); } },
                projects.length ? projects.map((item) => h('option', {
                  key: item.project, value: item.project,
                }, item.title || item.project)) : h('option', { value: '' }, '暂无工作区')),
              h('span', { className: 'fairy-todo-path', title: selectedPathTitle || '' }, selectedPathText || (projects.length ? '请选择工作区' : '请先在 DSH 中添加工作区')))
              : null,
            h('label', { className: 'fairy-todo-field' },
              h('span', { className: 'fairy-todo-label' }, '待办内容'),
              h('textarea', {
                ref: inputRef,
                className: 'fairy-todo-content',
                value: text,
                rows,
                autoComplete: 'off',
                'aria-label': '待办内容',
                placeholder: '一行一条，例如：\n完成依赖梳理\n输出周报',
                onChange: (event) => { setText(event.target.value); setError(''); },
                onKeyDown: onEditorKeyDown,
              }),
              h('span', { className: 'fairy-todo-count' }, lines.length + ' 条 · ' + chars + ' 字')),
            h('div', { className: 'fairy-todo-field' },
              h('span', { className: 'fairy-todo-label' }, '截止日期'),
              h('div', { className: 'fairy-todo-date-row' },
                h('input', { type: 'date', 'aria-label': '截止日期', value: due, onChange: (event) => { setDue(event.target.value); setError(''); } }),
                h('button', { type: 'button', onClick: () => setDue(today) }, '今天'),
                h('button', { type: 'button', onClick: () => setDue(fairyDateOffset(today, 1)) }, '明天'),
                h('button', { type: 'button', onClick: () => setDue('') }, '无日期')),
              h('span', { className: 'fairy-todo-hint' }, '可选；一个日期作用于本次添加的全部条目，行首不再解析日期。'))),
          error ? h('div', { className: 'fairy-todo-error', role: 'alert' }, error) : null,
          h('footer', { className: 'fairy-todo-dialog-foot' },
            h('span', null, 'Ctrl / ⌘ + Enter 保存'),
            h('div', null,
              h('button', { type: 'button', className: 'fairy-todo-cancel', disabled: busy, onClick: close }, '取消'),
              h('button', {
                type: 'submit', className: 'fairy-todo-submit', disabled: busy || !text.trim() || (scope === 'project' && !project),
                'aria-busy': busy,
              }, busy ? '保存中…' : '保存')))));
      return ReactDOM.createPortal(overlay, document.body);
    }

    /** One request lifecycle for the board, todo page and home preferences. */
    function useFairyHomeData(prepare = null, requireScan = false) {
      const [data, setData] = React.useState(null);
      const [failed, setFailed] = React.useState(false);
      const alive = React.useRef(true);
      const generation = React.useRef(0);
      // Monotonic request clock; updatedAt is not part of the content rev, so
      // the board must still reject an answer older than one already accepted.
      const updatedAtRef = React.useRef(0);
      const retryTimer = React.useRef(0);
      // The Host keeps serving its last good scan while it refreshes behind
      // the request, so an "expired" answer is a reason to ask again, not a
      // banner the owner has to act on. Back off up to the ordinary poll
      // interval; a fresh answer (or unmount) clears it.
      const staleRetry = React.useRef({ timer: 0, delay: 3000 });
      const refreshRef = React.useRef(null);
      const scheduleStaleRetry = React.useCallback((isStale) => {
        const state = staleRetry.current;
        window.clearTimeout(state.timer);
        state.timer = 0;
        if (!isStale) { state.delay = 3000; return; }
        state.timer = window.setTimeout(() => {
          state.timer = 0;
          state.delay = Math.min(state.delay * 2, HOME_REFRESH_MS);
          // A hidden page fetches on the visibilitychange/focus path instead.
          if (document.hidden) return;
          if (refreshRef.current) refreshRef.current();
        }, state.delay);
      }, []);
      const accept = React.useCallback((next) => {
        if (!alive.current || !next || next.ok !== true || (requireScan && next.pending === true)) return false;
        // An acknowledgement is not a dashboard. Keep existing data intact if
        // a caller accidentally forwards a lightweight {ok:true} response.
        if (!Array.isArray(next.sessions) || !Array.isArray(next.todos?.personal)
          || !next.todos.projects || typeof next.todos.projects !== 'object' || Array.isArray(next.todos.projects)
          || !next.prefs || typeof next.prefs !== 'object' || Array.isArray(next.prefs)
          || !Number.isFinite(next.updatedAt)) return false;
        generation.current += 1;
        const clean = prepare ? prepare(next) : next;
        fairyMarkVisibleSessionSeen(clean);
        const stamp = Number(clean.updatedAt);
        if (stamp >= updatedAtRef.current) {
          updatedAtRef.current = stamp;
          setData((current) => {
            // Unchanged host content (and no seen-floor row filtered by
            // prepare): keep the same object so the board does not re-render
            // and re-run its layout fit on every 10/30 s poll.
            if (current && current.rev && clean.rev && current.rev === clean.rev && clean === next) return current;
            return current && Number(current.updatedAt) > stamp ? current : clean;
          });
        }
        setFailed(false);
        scheduleStaleRetry(next.stale === true);
        if (next.pending !== true) window.clearTimeout(retryTimer.current);
        return true;
      }, [prepare, requireScan, scheduleStaleRetry]);
      const refresh = React.useCallback(() => {
        const request = ++generation.current;
        return fairyHomeFetch().then((next) => {
          if (!alive.current || request !== generation.current) return false;
          window.clearTimeout(retryTimer.current);
          if (next?.ok === true) {
            if (next.pending === true) retryTimer.current = window.setTimeout(refresh, 3000);
            return accept(next);
          }
          setFailed(true);
          return false;
        });
      }, [accept]);
      React.useEffect(() => {
        alive.current = true;
        refreshRef.current = refresh;
        // Read acknowledgement compares against the moment this page opened.
        homeOpenedAt = Date.now();
        const boot = typeof takeFairyHomePrefetch === 'function' ? takeFairyHomePrefetch() : null;
        if (boot) {
          const request = ++generation.current;
          boot.then((next) => {
            if (!alive.current || request !== generation.current) return;
            window.clearTimeout(retryTimer.current);
            if (next?.ok === true) {
              if (next.pending === true) retryTimer.current = window.setTimeout(refresh, 3000);
              accept(next);
            } else setFailed(true);
          }).catch(() => { if (alive.current) setFailed(true); });
        } else {
          refresh();
        }
        const onVisible = () => { if (!document.hidden) refresh(); };
        const onLocalWrite = (event) => { if (event.detail?.ok) accept(event.detail); else onVisible(); };
        window.addEventListener('focus', onVisible);
        window.addEventListener('fairy-home-refresh', onLocalWrite);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
          alive.current = false;
          homeOpenedAt = 0;
          generation.current += 1;
          refreshRef.current = null;
          window.clearTimeout(retryTimer.current);
          window.clearTimeout(staleRetry.current.timer);
          staleRetry.current.timer = 0;
          window.removeEventListener('focus', onVisible);
          window.removeEventListener('fairy-home-refresh', onLocalWrite);
          document.removeEventListener('visibilitychange', onVisible);
        };
      }, [refresh]);
      return { data, setData, failed, setFailed, accept, refresh };
    }

    function FairyHome() {
      const homeRef = React.useRef(null);
      const [todoDialog, setTodoDialog] = React.useState(null);
      const closeTodo = React.useCallback(() => setTodoDialog(null), []);
      const [paneProject, setPaneProject] = React.useState('');
      const setProject = (name) => setPaneProject(name);
      // Session ids removed by a row click, with the log version that click
      // acknowledged. A poll landing before the seen POST must not flash the
      // row back; genuinely newer output clears the floor and shows again.
      const seenFloor = React.useRef(new Map());
      const prepare = React.useCallback((next) => {
        const rows = Array.isArray(next.sessions) ? next.sessions : [];
        const sessions = rows.filter((row) => {
          if (!row || typeof row.id !== 'string') return false;
          const floor = seenFloor.current.get(row.id);
          if (!floor) return true;
          if (!logIsNewer(row.log || { ms: row.updatedAt || 0 }, floor)) return false;
          seenFloor.current.delete(row.id);
          return true;
        });
        return sessions.length === rows.length ? next : { ...next, sessions };
      }, []);
      const { data, setData, failed, setFailed, accept, refresh } = useFairyHomeData(prepare, true);

      // The column heights are measured, not guessed from the viewport: a fixed
      // calc(100dvh - N) left the project panel's bottom buttons under the
      // composer on tablets, which is why that side 「would not scroll」.
      // Layout effect: the measured cap must exist before the board's first
      // paint, or a tablet frame shows panels under the composer shortcuts.
      React.useLayoutEffect(() => {
        const root = homeRef.current;
        if (!root) return undefined;
        // Write only when the number really changed. fit() used to assign the
        // same maxHeight on every DOM mutation, so a settled board still paid
        // a style recalc and could paint 1px off while the composer animated.
        const writeStyle = (node, prop, value) => {
          if (!node) return;
          if (node.style[prop] !== value) node.style[prop] = value;
        };
        const clearStyle = (node, prop) => {
          if (node && node.style[prop]) node.style[prop] = '';
        };
        const fit = () => {
          // Read the ref on every call: the slot host can re-create the board
          // DOM without re-running this effect, and a captured node would then
          // receive a cap that the visible node never gets.
          const node = homeRef.current;
          if (!node) return;
          const composer = document.querySelector('[data-fairy-composer]')
            || document.querySelector('[data-slot="conversation.composer.bar"]');
          const top = node.getBoundingClientRect().top;
          const limit = composer ? composer.getBoundingClientRect().top : window.innerHeight - 24;
          // The board may scroll, but it must never paint under the composer's
          // top-right shortcuts ("main / 新建工作树"). Measure the real gap at
          // every width; the old code only capped the right column on wide
          // screens, so a tablet's left panel could cover that row.
          // Never force a minimum that exceeds the measured gap: on a short
          // tablet window 120px pushed the board back under the composer.
          const height = Math.max(0, Math.floor(limit - top - 14));
          const grid = node.querySelector('.fairy-home-grid');
          // `.single` means one panel; a two-panel board stacked by compact is
          // also one visual column. In that case the board itself scrolls, so
          // the project panel below the fold stays reachable.
          const columns = grid && grid.isConnected
            ? getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length
            : 1;
          const single = !grid || grid.classList.contains('single') || columns <= 1;
          if (single) {
            // One stacked column: the board itself scrolls.
            writeStyle(node, 'maxHeight', height + 'px');
            writeStyle(node, 'overflowY', 'auto');
            for (const column of node.querySelectorAll('.fairy-home-col')) {
              clearStyle(column, 'maxHeight');
              clearStyle(column, 'overflowY');
            }
            // A width change or an open/closed right panel can turn a
            // two-column board into one column. The old dual-column cap was
            // written inline on the session body; clear it so the single
            // column falls back to its stylesheet height instead of keeping a
            // stale measurement from the wider layout.
            for (const body of node.querySelectorAll('.fairy-home-sessions')) {
              clearStyle(body, 'maxHeight');
              clearStyle(body, 'overflowY');
            }
          } else {
            // Two columns: cap the right column, and cap the session body
            // itself on the left. Capping the left column made a wheel over the
            // list scroll the whole panel (the header moved); the body is the
            // only element allowed to scroll there.
            clearStyle(node, 'maxHeight');
            clearStyle(node, 'overflowY');
            const left = node.querySelector('.fairy-home-col-left');
            const right = node.querySelector('.fairy-home-col-right');
            clearStyle(left, 'maxHeight');
            clearStyle(left, 'overflowY');
            if (right) {
              // In compact the columns stack, so the right column starts below
              // the left panel. Capping it by the board's full height pushed
              // its bottom buttons under the composer.
              const rightHeight = Math.max(0, Math.floor(limit - right.getBoundingClientRect().top - 14));
              writeStyle(right, 'maxHeight', rightHeight + 'px');
              writeStyle(right, 'overflowY', 'auto');
            }
            const head = left && left.querySelector('.fairy-home-head');
            const body = left && left.querySelector('.fairy-home-sessions');
            if (body) {
              const headHeight = head ? head.getBoundingClientRect().height : 0;
              writeStyle(body, 'maxHeight', Math.max(0, Math.floor(height - headHeight - 8)) + 'px');
              writeStyle(body, 'overflowY', 'auto');
            }
          }
        };
        let frame = 0;
        let settleA = 0;
        let settleB = 0;
        const schedule = () => {
          if (frame) return;
          frame = window.requestAnimationFrame(() => { frame = 0; fit(); });
        };
        schedule();
        // The composer mounts and settles after the board; a ResizeObserver
        // only fires on size changes, not when it slides up. Two one-shot
        // settle passes (no polling) keep the measured cap honest.
        settleA = window.setTimeout(schedule, 160);
        settleB = window.setTimeout(schedule, 700);
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
        if (observer) observer.observe(root);
        // The composer mounts/moves after the board. Do NOT watch document.body:
        // any toast, spinner or streamed token used to schedule a layout read +
        // style write, which is what made settled elements twitch. A slot-host
        // re-creation re-runs this effect (the dependency below is the snapshot).
        const composerNode = document.querySelector('[data-fairy-composer]');
        const composerObserver = typeof ResizeObserver === 'function' && composerNode
          ? new ResizeObserver(schedule) : null;
        if (composerObserver) composerObserver.observe(composerNode);
        // Opening the overlay right panel or crossing the compact threshold
        // changes the grid from two columns to one without resizing the board
        // itself; otherwise the inline caps from the old layout would remain.
        const compactObserver = typeof MutationObserver === 'function'
          ? new MutationObserver(schedule) : null;
        if (compactObserver) compactObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-fairy-compact'],
        });
        window.addEventListener('resize', schedule);
        return () => {
          if (frame) window.cancelAnimationFrame(frame);
          window.clearTimeout(settleA);
          window.clearTimeout(settleB);
          if (observer) observer.disconnect();
          if (composerObserver) composerObserver.disconnect();
          if (compactObserver) compactObserver.disconnect();
          window.removeEventListener('resize', schedule);
        };
      }, [data]);

      // Work in flight is worth watching closely; an idle board only needs to
      // notice new output every 30s. Window focus always refreshes immediately.
      const anyRunning = Boolean(data && (data.sessions || []).some((row) => fairyRowRunning(row)));
      React.useEffect(() => {
        const tick = () => { if (!document.hidden) refresh(); };
        const timer = window.setInterval(tick, anyRunning ? HOME_RUNNING_REFRESH_MS : HOME_REFRESH_MS);
        return () => {
          window.clearInterval(timer);
        };
      }, [anyRunning, refresh]);

      const prefs = (data && data.prefs) || {};
      const today = (data && data.today) || '';
      const personalAll = (data && data.todos && data.todos.personal) || [];
      const personalTomorrow = fairyDateOffset(today, 1);
      const stored = prefs.defaultProject || '';
      const project = stored || ((data && data.projects && data.projects[0]) || '');
      const infoByProject = new Map(((data && data.projectsInfo) || []).map((item) => [item.project, item]));
      const projectOptions = fairyTodoProjects(data);
      const projectsInfo = projectOptions.map((item) => {
        const info = infoByProject.get(item.project) || {
          project: item.project, percent: 0, sessions: 0, todosDone: 0, todosTotal: 0, parts: null,
        };
        const folders = Array.isArray(info.folders) && info.folders.length ? info.folders : item.folders;
        return { ...info, title: info.title || item.title, path: info.path || item.path, folders: folders || [] };
      });
      const sessionsOf = (name) => ((data && data.sessions) || []).filter((row) => row.project === name);
      const todosOf = (name) => fairyProjectTodos(data, name);
      const ordered = (list) => {
        const items = list.slice();
        if (prefs.sort === 'manual') return items;
        items.sort((a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999') || a.createdAt - b.createdAt);
        return items;
      };
      // A project earns a panel only when it owns a todo line; a bare
      // workspace is a sidebar concern. Chips and the pane share this list.
      // A project whose todo line is entirely done is finished work, not a
      // todo: the panel drops it instead of parking a 100% card on the board.
      const ongoingProjects = projectsInfo
        .map((info) => ({ ...info, todosTotal: Number(info.todosTotal) || 0, todosDone: Number(info.todosDone) || 0 }))
        .filter((info) => info.todosTotal > 0 && info.todosDone < info.todosTotal);
      const sessionGroups = projectsInfo
        .map((info) => ({ info, list: sessionsOf(info.project) }))
        .filter((group) => group.list.length > 0)
        .map((group) => ({ ...group, list: group.list.slice().sort(fairyCompareRows) }));
      const sessionTotal = sessionGroups.reduce((sum, group) => sum + group.list.length, 0);
      const sessionUnread = sessionGroups.reduce((sum, group) => sum + group.list.filter((row) => row.unread === true).length, 0);
      const sessionRunning = sessionGroups.reduce((sum, group) => sum + group.list.filter((row) => fairyRowRunning(row)).length, 0);
      // Personal board = today + tomorrow, unfinished only. Overdue rows are
      // not shown at all: a schedule that already happened is not a todo, and
      // the owner asked for the red past pile to disappear.
      const tomorrow = personalTomorrow;
      const openPersonal = ordered(personalAll)
        .filter((item) => !item.done && item.due && item.due >= today);
      const personalBuckets = [
        { key: 'today', label: '今天', hint: today.slice(5).replace('-', '/'), items: openPersonal.filter((item) => item.due === today) },
        { key: 'tomorrow', label: '明天', hint: tomorrow.slice(5).replace('-', '/'), items: openPersonal.filter((item) => item.due === tomorrow) },
      ].filter((bucket) => bucket.items.length > 0);
      const personalCount = personalBuckets.reduce((sum, bucket) => sum + bucket.items.length, 0);
      // Three independent panel toggles, but a panel with nothing to show is
      // not rendered at all. The board itself disappears when all three do.
      const showSessions = prefs.showSessions !== false && sessionTotal > 0;
      const showPersonal = prefs.showPersonal !== false && personalCount > 0;
      const showProject = prefs.showProject !== false && ongoingProjects.length > 0;
      const hasContent = showSessions || showPersonal || showProject;

      React.useEffect(() => {
        const root = document.documentElement;
        if (hasContent) root.setAttribute('data-fairy-home', 'on');
        else root.removeAttribute('data-fairy-home');
        return () => root.removeAttribute('data-fairy-home');
      }, [hasContent]);

      if (!data) {
        return h('div', { className: 'fairy-home' + (failed ? ' fairy-home-error' : ' fairy-home-loading'), ref: homeRef },
          failed
            ? h('button', {
              type: 'button', className: 'fairy-home-retry',
              onClick: () => { setFailed(false); refresh(); },
            }, '加载失败，重试')
            : h('div', { className: 'fairy-home-skel', role: 'status', 'aria-label': '看板数据读取中' },
              [0, 1, 2].map((index) => h('div', { key: index, className: 'fairy-home-skel-row', 'aria-hidden': 'true' },
                h('i', null), h('i', null), h('i', null)))));
      }

      // Nothing to draw: keep the Fairy eye, fixed title and composer, and do
      // not leave an empty dashboard frame behind.
      if (!hasContent) return null;

      const act = (body) => fairyHomeAct(body).then(accept);
      const openTodo = (scope, projectName = '') => setTodoDialog({ scope, project: projectName });
      const saveTodo = (next) => { accept(next); setTodoDialog(null); };
      const toggleTodo = (scope, projectName, item) => act({ op: 'toggle', scope, project: projectName, id: item.id, done: !item.done })
        .then((result) => {
          // Older hosts reject every personal mutation; say so instead of
          // letting the checkbox bounce back with no explanation.
          if (!result) notifyFairy('待办状态更新失败，请重试');
        });
      const todoRow = (scope, projectName = '') => (item, isNext) => h('label', {
        key: item.id,
        className: 'fairy-home-todo' + (item.done ? ' is-done' : '') + (isNext ? ' is-next' : ''),
        title: isNext ? '下一步：' + item.text : undefined,
        onDoubleClick: () => act({ op: 'remove', scope, project: projectName, id: item.id }),
      },
        h('input', { type: 'checkbox', checked: item.done, onChange: () => toggleTodo(scope, projectName, item) }),
        h('span', { className: 'fairy-home-todo-text' }, item.text),
        item.origin === 'agent' ? h('span', { className: 'fairy-home-agent', title: '由 Agent 添加' }, 'Agent') : null,
        scope === 'personal' && item.kind === 'schedule'
          ? h('span', { className: 'fairy-home-agent', title: '来自飞书日历的时间安排' }, '日程')
          : scope === 'personal' && item.kind === 'task'
            ? h('span', { className: 'fairy-home-agent', title: '来自飞书任务' }, '任务')
            : null,
        item.due ? h('span', {
          className: 'fairy-home-due' + (!item.done && item.due < today ? ' is-over' : ''),
          title: item.at ? item.due + ' ' + item.at : item.due,
        }, fairyDueLabel(item.due, today) + (item.at ? ' · ' + item.at : '')) : null,
      );

      const ring = (percent, label) => h('span', {
        className: 'fairy-home-mini',
        style: { background: 'conic-gradient(var(--fairy-brand) 0 ' + percent + '%, var(--fairy-line-2) ' + percent + '% 100%)' },
      }, h('i', null, label));

      /**
       * Open = read. Navigate first: a row must never vanish as "read" while
       * the conversation failed to open (a swallowed openSession error used to
       * look exactly like that). Only a successful navigation consumes the
       * row and advances the cursor; a rejected acknowledgement puts it back.
       * Keyboard Enter/Space goes through the same path.
       */
      const openRow = (row) => {
        if (!fairyOpenSession(row.id)) {
          notifyFairy('无法打开这个对话，请重试');
          // The row may name a Session the board still lists but the host can
          // no longer open (deleted, archived elsewhere). Re-read instead of
          // leaving a clickable corpse or silently marking it read.
          refresh();
          return;
        }
        const version = ackVersion(row && row.log);
        if (Number.isFinite(version.ms) && version.ms > 0) seenFloor.current.set(row.id, version);
        setData((current) => {
          if (!current || !Array.isArray(current.sessions)) return current;
          const sessions = current.sessions.filter((item) => item.id !== row.id);
          if (sessions.length === current.sessions.length) return current;
          return { ...current, sessions };
        });
        fairyHomeAct({ op: 'seen', sessionId: row.id, version }).then((result) => {
          if (result) {
            if (!accept(result)) refresh();
            return;
          }
          seenFloor.current.delete(row.id);
          notifyFairy('标记已读失败，请重试');
          setData((current) => {
            if (!current || (current.sessions || []).some((item) => item.id === row.id)) return current;
            return { ...current, sessions: [...(current.sessions || []), row] };
          });
        });
      };

      const rowEl = (row) => {
        const running = fairyRowRunning(row);
        const hasTree = fairyRowHasTree(row);
        const percent = fairyRowPercent(row);
        const parts = fairyRowParts(row, percent);
        // Unread has to be visible on the row itself: the header count alone
        // left the owner guessing which conversation it meant.
        const unread = row.unread === true;
        return h('div', { key: row.id, className: 'fairy-home-sgroup' + (unread ? ' is-unread' : '') },
          h('div', {
            className: 'fairy-home-sgroup-head' + (unread ? ' is-unread' : ''),
            role: 'button',
            tabIndex: 0,
            title: unread ? '未读 · 打开会话' : '打开会话',
            onClick: () => openRow(row),
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openRow(row);
              }
            },
          },
            unread ? h('span', { className: 'fairy-home-unread', role: 'img', 'aria-label': '未读' }) : null,
            h('span', { className: 'fairy-home-sgroup-title' }, row.title),
            hasTree
              ? h('span', { className: 'fairy-home-bar fairy-home-sgroup-bar', role: 'img', 'aria-label': '任务树进度 ' + percent + '%' },
                h('i', { className: 'done', style: { width: parts.done + '%' } }),
                h('i', { className: 'active', style: { width: parts.active + '%' } }),
                h('i', { className: 'pending', style: { width: parts.pending + '%' } }))
              // No task tree, but the row still has a state: running 0%,
              // finished 100%. The bar paints that state and the label says
              // there is nothing measured.
              : h('span', {
                className: 'fairy-home-bar fairy-home-sgroup-bar is-flat' + (running ? ' is-running' : ' is-finished'),
                role: 'img',
                'aria-label': '进度 ' + percent + '%',
              }, h('i', { style: { width: percent + '%' } })),
            running ? h('span', { className: 'fairy-home-running', title: 'Agent 正在这个对话里工作' }, '在跑') : null,
            h('span', {
              className: 'fairy-home-sgroup-pct' + (hasTree ? '' : ' is-none'),
              title: hasTree ? '任务树实测进度' : '进度',
            }, percent + '%'),
          ),
          (row.tasks || []).slice(0, 3).map((task) => h('div', { key: task.id, className: 'fairy-home-leaf', 'data-status': task.status },
            h('span', { className: 'fairy-home-leaf-dot' }),
            h('span', { className: 'fairy-home-leaf-text' }, task.title),
          )),
        );
      };

      const markRead = (rows) => {
        if (!rows.length) return;
        const items = rows.map((row) => ({ sessionId: row.id, version: ackVersion(row && row.log) }));
        for (const item of items) seenFloor.current.set(item.sessionId, item.version);
        setData((current) => current ? { ...current, sessions: (current.sessions || []).filter((row) => !rows.some((item) => item.id === row.id)) } : current);
        fairyHomeAct({ op: 'markAll', items }).then((next) => {
          if (next) { accept(next); return; }
          for (const item of items) seenFloor.current.delete(item.sessionId);
          notifyFairy('标记已读失败，请重试');
          refresh();
        });
      };
      const markAllSeenAll = () => markRead(((data && data.sessions) || []).filter((row) => row.unread === true));

      // ── left: session tasks, one group per workspace ───────────────────
      const projectOptionsById = new Map(projectOptions.map((item) => [item.project, item]));
      const workspaceIdOf = (name) => (projectOptionsById.get(name) || {}).id || '';

      const sessionPanel = h('section', { className: 'fairy-home-panel fairy-home-sessions-panel' },
        h('div', { className: 'fairy-home-head' },
          h('b', null, '会话任务'),
          h('span', null, sessionUnread + ' 条未读 · ' + sessionGroups.length + ' 个工作区'
            + (sessionRunning ? ' · ' + sessionRunning + ' 个在跑' : '')),
          h('span', { className: 'r' },
            h('button', { className: 'fairy-home-addtodo', title: '新建个人待办', onClick: () => openTodo('personal') }, '＋ 待办'),
            h('button', { className: 'fairy-home-readall', title: '把这一栏全部标记为已读', onClick: markAllSeenAll }, '已读全部'),
          ),
        ),
        h('div', { className: 'fairy-home-sessions', role: 'region', 'aria-label': '会话任务列表' },
          sessionGroups.map((group) => h('div', { key: group.info.project, className: 'fairy-home-wsgroup' },
            h('div', { className: 'fairy-home-wshead' },
              h('b', null,
                (group.info.title && group.info.title !== group.info.project ? group.info.title : group.info.project)
                + (Array.isArray(group.info.folders) && group.info.folders.length > 1 ? ' · ' + group.info.folders.length + ' 目录' : '')),
              // The workspace number only describes rows that are actually on
              // the board; without a measured tree it says so instead of 0%.
              // A pre-restart host sends no `treeSessions`: fall back to the
              // old number rather than claiming every group has no tree.
              Number.isFinite(Number(group.info.treeSessions)) && Number(group.info.treeSessions) === 0
                ? null
                : h('span', null, group.info.percent + '%'),
              h('button', {
                className: 'fairy-home-newchat',
                disabled: !workspaceIdOf(group.info.project),
                title: workspaceIdOf(group.info.project) ? '在工作区新建对话' : '该项目未关联工作区，无法新建对话',
                'aria-label': workspaceIdOf(group.info.project) ? '在工作区新建对话' : '该项目未关联工作区，无法新建对话',
                onClick: () => fairyOpenWorkspaceNew(workspaceIdOf(group.info.project)),
              }, '＋ 新对话'),
            ),
            group.list.map(rowEl),
          ))),
      );

      // ── right: personal schedule, then the project plan ─────────────────
      const personalCalendar = h('div', { className: 'fairy-home-cal' },
        personalBuckets.map((bucket) => {
          const shown = bucket.items.slice(0, TODO_ROWS);
          const rest = bucket.items.length - shown.length;
          return h('div', { key: bucket.key, className: 'fairy-home-cal-day', 'data-day': bucket.key },
            h('div', { className: 'fairy-home-cal-head' },
              h('b', null, bucket.label),
              h('span', null, bucket.hint),
              h('em', null, bucket.items.length + ' 项'),
            ),
            h('div', { className: 'fairy-home-todos' }, shown.map((item) => todoRow('personal')(item))),
            rest > 0 ? h('div', { className: 'fairy-home-more' }, '还有 ' + rest + ' 项，见「待办」页') : null,
          );
        }),
      );
      const personalPanel = showPersonal
        ? h('section', { className: 'fairy-home-panel fairy-home-cal-panel' },
          h('div', { className: 'fairy-home-head' },
            // No ring: personal rows are calendar reminders, so there is no
            // "done" to score. A percentage here would be a lie.
            h('b', null, '个人 · 时间安排'),
            h('span', null, personalCount + ' 条 · 今天与明天'),
          ),
          personalCalendar,
          h('button', { type: 'button', className: 'fairy-home-addentry', onClick: () => openTodo('personal') },
            h('span', { 'aria-hidden': 'true' }, '＋'), '添加个人待办'),
        )
        : null;

      const activeProjectName = paneProject || project;
      const pane = ongoingProjects.find((info) => info.project === activeProjectName) || ongoingProjects[0] || null;
      const paneTodos = pane ? todosOf(pane.project) : [];
      const paneNext = ordered(paneTodos.filter((item) => !item.done))[0] || null;
      const paneTotal = pane ? paneTodos.length : 0;
      const paneDone = pane ? paneTodos.filter((item) => item.done).length : 0;
      const panePercent = paneTotal ? Math.round(paneDone / paneTotal * 100) : 0;
      const projectPanel = showProject && pane
        ? h('section', { className: 'fairy-home-panel fairy-home-project' },
          h('div', { className: 'fairy-home-head' },
            ring(panePercent, panePercent + '%'),
            h('b', null, '项目待办'),
            h('span', null, pane.project + ' · ' + paneDone + '/' + paneTotal),
            h('span', { className: 'r' },
              h('button', {
                className: 'fairy-home-newchat',
                disabled: !workspaceIdOf(pane.project),
                title: workspaceIdOf(pane.project) ? '在工作区新建对话' : '该项目未关联工作区，无法新建对话',
                'aria-label': workspaceIdOf(pane.project) ? '在工作区新建对话' : '该项目未关联工作区，无法新建对话',
                onClick: () => fairyOpenWorkspaceNew(workspaceIdOf(pane.project)),
              }, '＋ 新对话'),
            ),
          ),
          h('div', { className: 'fairy-home-projects' },
            ongoingProjects.map((info) => h('button', {
              key: info.project,
              type: 'button',
              className: info.project === pane.project ? 'on' : '',
              onClick: () => setProject(info.project),
            }, info.project)),
          ),
          h('div', { className: 'fairy-home-todos' },
            ordered(paneTodos).slice(0, TODO_ROWS).map((item) => todoRow('project', pane.project)(item, paneNext && item.id === paneNext.id))),
          paneTotal > TODO_ROWS
            ? h('div', { className: 'fairy-home-more' }, '还有 ' + (paneTotal - TODO_ROWS) + ' 个待办，见「待办」页')
            : null,
          h('button', { type: 'button', className: 'fairy-home-addentry', onClick: () => openTodo('project', pane.project) },
            h('span', { 'aria-hidden': 'true' }, '＋'), '给 ' + pane.project + ' 添加待办'),
        )
        : null;

      // Only mount the columns that have something in them: an empty grid
      // column used to leave a visible half-page gap when a panel was off.
      const rightPanels = [personalPanel, projectPanel].filter(Boolean);
      const showRight = rightPanels.length > 0;
      // One real column = one full-width panel. Sessions + personal todos are
      // still two columns even without a project panel; only a missing side
      // collapses the grid.
      const singleColumn = !(showSessions && showRight);
      return h(React.Fragment, null,
        h('div', { className: 'fairy-home', ref: homeRef },
          h('div', { className: 'fairy-home-grid' + (singleColumn ? ' single' : '') },
            showSessions ? h('div', { className: 'fairy-home-col fairy-home-col-left' }, sessionPanel) : null,
            showRight ? h('div', { className: 'fairy-home-col fairy-home-col-right' }, ...rightPanels) : null,
          ),
        ),
        todoDialog ? h(FairyTodoDialog, {
          initialScope: todoDialog.scope,
          initialProject: todoDialog.project,
          defaultDue: todoDialog.scope === 'personal' ? today : '',
          projects: projectOptions,
          today,
          onSaved: saveTodo,
          onClose: closeTodo,
        }) : null,
      );
    }

    function useFairyBitableStatus() {
      const [status, setStatus] = React.useState({ label: '多维表格状态未读取', failed: false });
      const generation = React.useRef(0);
      React.useEffect(() => {
        const request = ++generation.current;
        setStatus({ label: '读取表格配置…', failed: false });
        window.fetch('/fairy-skin/feishu-sync', { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : null))
          .then((next) => {
            if (request !== generation.current) return;
            if (!next?.ok || typeof next.configured !== 'boolean') {
              setStatus({ label: '表格配置读取失败', failed: true });
              return;
            }
            setStatus({ label: next.configured ? '多维表格已配置' : '多维表格未配置', failed: false });
          })
          .catch(() => { if (request === generation.current) setStatus({ label: '表格配置读取失败', failed: true }); });
        return () => { generation.current += 1; };
      }, []);
      const confirmConfigured = () => {
        generation.current += 1;
        setStatus({ label: '多维表格已配置', failed: false });
      };
      return [status, confirmConfigured];
    }

    function FairyTodoPage() {
      const { data, failed, accept, refresh } = useFairyHomeData();
      const [todoDialog, setTodoDialog] = React.useState(null);
      const closeTodo = React.useCallback(() => setTodoDialog(null), []);
      const [filter, setFilter] = React.useState('all');
      const [calendarState, setCalendarState] = React.useState('');
      const [bitableState, setBitableState] = React.useState('');
      const [calendarBusy, setCalendarBusy] = React.useState(false);
      const [bitableBusy, setBitableBusy] = React.useState(false);
      const [calendar, setCalendar] = React.useState(null);
      // Which project's 「＋ 流水」 composer is open, and what has been typed.
      const [streamDraft, setStreamDraft] = React.useState(null);
      const [yearOpen, setYearOpen] = React.useState(false);
      const [historyOpen, setHistoryOpen] = React.useState(false);
      // Which project block is open, and the inline 「＋」 draft per stream.
      const [projOpen, setProjOpen] = React.useState({});
      const [quickDraft, setQuickDraft] = React.useState(null);
      const [bitableStatus, confirmBitableConfigured] = useFairyBitableStatus();
      React.useEffect(() => {
        let alive = true;
        fairyCalendarRequest('GET').then((next) => {
          if (!alive) return;
          if (next && next.ok) setCalendar(next);
          else setCalendarState('日历状态读取失败');
        });
        return () => { alive = false; };
      }, []);
      React.useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const result = params.get('feishu');
        if (result === 'calendar-authorized') notifyFairy('飞书日历已授权并同步');
        if (result === 'calendar-error') notifyFairy(params.get('reason') || '飞书日历授权失败');
        if (result) {
          params.delete('feishu');
          params.delete('reason');
          const query = params.toString();
          window.history.replaceState(null, '', window.location.pathname + (query ? '?' + query : '') + window.location.hash);
        }
      }, []);

      const projects = fairyTodoProjects(data);
      const today = (data && data.today) || '';
      const streamsOf = (name) => (((data && data.todos && data.todos.streams) || {})[name] || []);
      /** Create one pipeline on a project; the input stays open until it lands. */
      const addStream = (projectName, name) => {
        const value = String(name || '').trim().slice(0, 40);
        if (!value) { setStreamDraft(null); return; }
        run({ op: 'stream-add', scope: 'project', project: projectName, name: value }, '流水创建失败，请重试')
          .then((ok) => { if (ok) setStreamDraft(null); });
      };

      const run = (body, failure) => fairyHomeAct(body).then((next) => {
        if (next) { accept(next); return true; }
        notifyFairy(failure);
        return false;
      });
      const openTodo = (scope, project = '') => setTodoDialog({ scope, project });
      const saveTodo = (next, info) => {
        // Land where the work went: a project block that just received a todo
        // opens, otherwise a collapsed project looks like the save did nothing.
        const savedProject = (info && info.scope === 'project' && info.project)
          || (todoDialog && todoDialog.scope === 'project' ? todoDialog.project : '');
        if (savedProject) setOpen(savedProject, true);
        accept(next);
        setTodoDialog(null);
      };
      const authorizeCalendar = () => {
        setCalendarState('打开授权…');
        fetch('/fairy-skin/feishu-oauth/start', { credentials: 'same-origin', cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : null))
          .then((next) => {
            if (!next || !next.ok || !next.url) { setCalendarState('授权失败'); notifyFairy((next && next.error) || '无法发起飞书授权'); return; }
            window.location.assign(next.url);
          })
          .catch(() => { setCalendarState('授权失败'); notifyFairy('无法发起飞书授权'); });
      };
      const syncCalendar = () => {
        setCalendarBusy(true);
        setCalendarState('日历同步中…');
        fairyCalendarRequest('POST').then((result) => {
          if (!result) { setCalendarState('日历同步失败'); notifyFairy('飞书日历同步失败，请重试'); return; }
          if (!result.ok) {
            const reauth = result.reauthRequired === true;
            setCalendarState(reauth ? '需要重新授权' : '日历同步失败');
            if (reauth) setCalendar((current) => ({ ...(current || {}), authorized: false, reauthRequired: true }));
            notifyFairy(result.error || '飞书日历同步失败');
            return;
          }
          setCalendar((current) => ({ ...(current || {}), authorized: true, lastSyncAt: result.at, lastResult: result }));
          const tasks = result.tasks || null;
          const taskText = tasks && tasks.ok !== false
            ? ' · 任务 ' + (tasks.created || 0) + ' 新增 / ' + (tasks.updated || 0) + ' 更新'
              + (tasks.removed ? ' / ' + tasks.removed + ' 移除' : '')
            : tasks && tasks.taskScope === false ? ' · 任务未授权'
              : tasks && tasks.error ? ' · 任务失败' : '';
          setCalendarState('已同步 ' + result.total + taskText
            + (result.imported ? ' · 导入 ' + result.imported : '')
            + (result.importRemoved ? ' · 移除 ' + result.importRemoved : ''));
          notifyFairy('飞书：新推 ' + result.created + ' · 更新 ' + result.updated + ' · 删除 ' + result.removed
            + (result.imported ? ' · 导入 ' + result.imported : '')
            + (result.pulled ? ' · 拉取 ' + result.pulled : '')
            + (result.importError ? ' · 导入失败：' + result.importError : ''));
          refresh();
        }).finally(() => setCalendarBusy(false));
      };
      const syncFeishu = () => {
        setBitableBusy(true);
        setBitableState('同步中…');
        fairyFeishuSync().then((result) => {
          if (!result) { setBitableState('同步失败'); notifyFairy('飞书同步失败，请重试'); return; }
          if (!result.ok) { setBitableState('同步失败'); notifyFairy(result.error || '飞书同步未配置'); return; }
          confirmBitableConfigured();
          setBitableState('已同步 ' + result.total);
          const detail = '推送 新增 ' + result.created + ' · 更新 ' + result.updated + ' · 删除 ' + result.removed
            + (result.remoteRemoved ? ' · 飞书已删 ' + result.remoteRemoved : '')
            + (result.importRemoved ? ' · 日历已移除 ' + result.importRemoved : '')
            + '，拉取 ' + (result.pulled || 0);
          notifyFairy('已同步 ' + result.total + ' 条（' + detail + '）');
          refresh();
        }).finally(() => setBitableBusy(false));
      };

      // Same outer box as the ready page: a different max-width/padding here
      // made the whole agenda jump when the first snapshot landed.
      if (!data) return h('div', { className: 'fairy-ag' }, h('div', { className: 'fairy-ag-empty' },
        failed ? h('button', { type: 'button', onClick: refresh }, '加载失败，重试') : '加载中…'));

      const personalAll = (data.todos && data.todos.personal) || [];
      // One list, two different things: calendar imports are the schedule,
      // Feishu tasks and Fairy reminders are todos. `kind` is persisted by the
      // host; the id prefix keeps older rows readable without a migration.
      const kindOf = (item) => (item.kind === 'schedule' || item.kind === 'task' ? item.kind
        : String(item.id || '').startsWith('cal:') ? 'schedule'
          : String(item.id || '').startsWith('task:') ? 'task' : 'todo');
      // Projects with at least one stored line own a card; a bare workspace is
      // a sidebar concern and stays out of the page.
      const groups = [...new Set([...projects.map((item) => item.project), ...Object.keys(data.todos.projects || {})])]
        .filter(Boolean);
      const projectGroups = groups.filter((name) => fairyProjectTodos(data, name).length > 0);
      const projectAll = projectGroups.flatMap((name) => fairyProjectTodos(data, name));
      const projectDone = projectAll.filter((item) => item.done).length;
      // Overdue rows are not listed in the personal area at all: the owner
      // asked for them to disappear, and a past class is not a debt.
      const overdueOf = (item) => !item.done && item.due && item.due < today;
      const personalVisible = personalAll.filter((item) => !overdueOf(item));
      const scheduleCount = personalVisible.filter((item) => kindOf(item) === 'schedule').length;
      const personalTodoCount = personalVisible.length - scheduleCount;
      const reminderCount = personalVisible.length;
      // Calendar-synced rows keep the event on Feishu; a local tick only marks
      // it done here, which the sync layer preserves instead of reviving it.
      const calendarOwned = (item) => kindOf(item) === 'schedule'
        && (item.imported === true || String(item.id || '').startsWith('cal:'));
      const dueToday = personalAll.filter((item) => !item.done && item.due === today).length
        + projectAll.filter((item) => !item.done && item.due === today).length;

      // ── rows ───────────────────────────────────────────────────────────
      // One filter drives both halves of the page: the project blocks on top
      // and the personal reminder agenda below.
      const keepItem = (item) => {
        if (filter === 'today') return item.due === today;
        if (filter === 'open') return !item.done;
        if (filter === 'done') return !!item.done;
        if (filter === 'nodate') return !item.due;
        return true;
      };
      // `today` is fixed for one render: parse it once and memoize each due
      // date, so a sorted list does not re-parse every comparison.
      const todayAt = today ? new Date(today + 'T12:00:00+08:00').getTime() : NaN;
      const dueDays = new Map();
      const dayDistance = (due) => {
        if (!due || !today || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
        if (dueDays.has(due)) return dueDays.get(due);
        const left = new Date(due + 'T12:00:00+08:00').getTime();
        const value = Number.isFinite(left) && Number.isFinite(todayAt) ? Math.round((left - todayAt) / 86400000) : null;
        dueDays.set(due, value);
        return value;
      };
      /** A due date said the way the owner reads it: 逾期 / 今天 / 明天 / 12-09. */
      const dueChip = (due, done) => {
        if (!due) return h('span', { className: 'fairy-ag-due is-none' }, '未排期');
        const days = dayDistance(due);
        const label = days === null ? due.slice(5).replace('-', '/')
          : days === 0 ? '今天'
          : days === 1 ? '明天'
          : days < 0 ? '逾期 ' + Math.abs(days) + ' 天'
          : due.slice(5).replace('-', '/');
        return h('span', {
          className: 'fairy-ag-due'
            + (days === 0 ? ' is-today' : '')
            + (days !== null && days < 0 && !done ? ' is-over' : ''),
          title: due,
        }, label);
      };
      // Due order inside one stream: overdue, today, future, undated. Finished
      // rows are folded separately, so they never push work down the block.
      const dueRank = (item) => {
        const days = dayDistance(item.due || '');
        if (days === null) return 3;
        if (days < 0) return 0;
        if (days === 0) return 1;
        return 2;
      };
      // Same due date keeps the order the owner wrote them in; a locale
      // string compare would reorder Chinese titles arbitrarily.
      const dueSeq = (item) => (Number(item.order) || Number(item.createdAt) || 0);
      const byDue = (a, b) => dueRank(a) - dueRank(b)
        || String(a.due || '').localeCompare(String(b.due || ''))
        || dueSeq(a) - dueSeq(b)
        || String(a.id || '').localeCompare(String(b.id || ''));
      const toggle = (item, project) => run({
        op: 'toggle', scope: project ? 'project' : 'personal', project, id: item.id, done: !item.done,
      }, '待办状态更新失败，请重试');
      const remove = (item, project) => run({
        op: 'remove', scope: project ? 'project' : 'personal', project, id: item.id,
      }, '待办删除失败，请重试');

      const personalRow = (row) => h('label', {
        key: row.key,
        className: 'fairy-ag-row is-personal' + (row.done ? ' is-done' : ''),
        title: row.kind === 'schedule' ? '勾选只在本机标记完成，不删除飞书日历事件'
          : row.kind === 'task' ? '来自飞书任务；勾选会把完成状态写回飞书' : undefined,
      },
        h('input', { type: 'checkbox', checked: row.done, onChange: () => toggle(row.item, '') }),
        // Calendar-synced rows keep the class time; without it a 08:10 lesson
        // and a 14:00 lesson looked identical on the same day.
        row.item.at ? h('span', { className: 'fairy-ag-at', title: '日程时间 ' + row.item.at }, row.item.at) : null,
        h('span', { className: 'fairy-ag-text' }, row.item.text),
        row.kind === 'schedule'
          ? h('span', { className: 'fairy-ag-owned', title: '来自飞书日历，事件本身不会被删除' }, '日程')
          : row.kind === 'task'
            ? h('span', { className: 'fairy-ag-owned', title: '来自飞书任务' }, '任务')
            : null,
        row.kind === 'todo' ? h('button', {
          className: 'fairy-ag-del',
          'aria-label': '删除提醒',
          onClick: (event) => { event.preventDefault(); event.stopPropagation(); remove(row.item, ''); },
        }, '×') : null);

      const projectRow = (item, projectName) => h('label', {
        key: item.id,
        className: 'fairy-ag-row is-project' + (item.done ? ' is-done' : '') + (!item.done && item.due === today ? ' is-today' : ''),
        title: item.text,
      },
        h('input', { type: 'checkbox', checked: !!item.done, onChange: () => toggle(item, projectName) }),
        h('span', { className: 'fairy-ag-text' }, item.text),
        item.origin === 'agent' ? h('span', { className: 'fairy-ag-agent', title: '由 Agent 添加' }, 'Agent') : null,
        dueChip(item.due || '', !!item.done),
        h('button', {
          className: 'fairy-ag-del',
          'aria-label': '删除待办',
          onClick: (event) => { event.preventDefault(); event.stopPropagation(); remove(item, projectName); },
        }, '×'));

      // The project that needs attention first opens by default, so the page
      // lands on the work instead of on a list of collapsed project names.
      // One pass per project instead of re-filtering and re-sorting inside a
      // comparator (O(n log n) full scans of the same rows).
      let firstOpenProject = '';
      let firstOpenDue = '9999-99-99';
      for (const name of projectGroups) {
        let next = null;
        for (const item of fairyProjectTodos(data, name)) {
          if (item.done) continue;
          if (!next || byDue(item, next) < 0) next = item;
        }
        if (!next) continue;
        const due = String(next.due || '9999-99-99');
        if (!firstOpenProject || due.localeCompare(firstOpenDue) < 0) {
          firstOpenProject = name;
          firstOpenDue = due;
        }
      }
      firstOpenProject = firstOpenProject || projectGroups[0] || '';
      // 已完成 is an explicit "show me the archives" mode: every block opens so
      // the rows are visible without a second click.
      const isOpen = (name) => (filter === 'done'
        ? true
        : (Object.hasOwn(projOpen, name) ? projOpen[name] : name === firstOpenProject));
      const setOpen = (name, next) => setProjOpen((current) => ({ ...current, [name]: next }));

      /** Add exactly one line into a stream, without leaving the page. */
      const addQuick = () => {
        if (!quickDraft) return;
        const text = String(quickDraft.value || '').trim().slice(0, 200);
        if (!text) { setQuickDraft(null); return; }
        run({
          op: 'add', scope: 'project', project: quickDraft.project,
          ...(quickDraft.stream ? { stream: quickDraft.stream } : {}),
          text,
        }, '待办创建失败，请重试').then((ok) => {
          if (!ok) return;
          setOpen(quickDraft.project, true);
          setQuickDraft(null);
        });
      };

      const projBlocks = projectGroups.map((name) => {
        const all = fairyProjectTodos(data, name);
        const open = all.filter((item) => !item.done);
        const rows = all.filter(keepItem);
        // A project whose work is finished is not a todo anymore: no 100%
        // card. It stays reachable through the 已完成 filter only.
        if (!rows.length) return null;
        if (filter !== 'done' && open.length === 0) return null;
        const streams = streamsOf(name).slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
        const loose = rows.filter((item) => !item.stream || !streams.some((stream) => stream.name === item.stream));
        const expanded = isOpen(name);
        // The body is the only consumer: a collapsed block (the default for
        // all but one project) pays neither the per-stream filters nor the sort.
        const buckets = !expanded ? [] : [
          ...streams.map((stream) => ({
            key: stream.id, name: stream.name, color: stream.color || '',
            rows: rows.filter((item) => item.stream === stream.name),
          })),
          { key: 'loose', name: '未归类', color: '', rows: loose },
        // Declared streams always stay visible (that is where you file work);
        // the 未归类 fallback only appears when something actually sits there.
        ].filter((bucket) => bucket.key !== 'loose' || bucket.rows.length > 0);
        const doneRows = expanded ? rows.filter((item) => item.done).sort(byDue) : [];
        const percent = all.length ? Math.round(((all.length - open.length) / all.length) * 100) : 0;
        const todayOpen = open.filter((item) => item.due === today).length;
        const overdue = open.filter((item) => item.due && item.due < today).length;
        const summary = open.length === 0 ? '全部完成'
          : [todayOpen ? '今天 ' + todayOpen : '', overdue ? '逾期 ' + overdue : ''].filter(Boolean).join(' · ')
            || open.length + ' 项未完成';
        return h('section', {
          key: name,
          className: 'fairy-ag-proj' + (expanded ? ' is-open' : '') + (!open.length ? ' is-done' : ''),
          'data-project': name,
        },
          h('div', { className: 'fairy-ag-projhead' },
            h('button', {
              type: 'button', className: 'fairy-ag-projname', 'aria-expanded': expanded,
              onClick: () => setOpen(name, !expanded),
            },
              h('i', { className: 'fairy-ag-caret', 'aria-hidden': 'true' }),
              h('b', null, name),
              h('span', { className: 'fairy-ag-projcount' }, (all.length - open.length) + '/' + all.length),
            ),
            h('span', { className: 'fairy-ag-projbar', 'aria-hidden': 'true' }, h('i', { style: { width: percent + '%' } })),
            expanded ? null : h('span', { className: 'fairy-ag-projsum' }, summary),
            h('button', {
              type: 'button', className: 'fairy-ag-addstream',
              'aria-label': '给' + name + '新建流水',
              onClick: () => setStreamDraft({ project: name, value: '' }),
            }, '＋ 流水'),
            h('button', {
              type: 'button', className: 'fairy-ag-addtodo',
              'aria-label': '给' + name + '添加待办',
              onClick: () => openTodo('project', name),
            }, '＋ 待办'),
          ),
          expanded ? h('div', { className: 'fairy-ag-projbody' },
            streamDraft && streamDraft.project === name
              ? h('form', {
                className: 'fairy-ag-newstream',
                onSubmit: (event) => { event.preventDefault(); addStream(name, streamDraft.value); },
              },
                h('input', {
                  autoFocus: true,
                  value: streamDraft.value,
                  placeholder: '流水名',
                  'aria-label': '新流水名',
                  onChange: (event) => setStreamDraft({ project: name, value: event.target.value }),
                  onKeyDown: (event) => { if (event.key === 'Escape') { event.preventDefault(); setStreamDraft(null); } },
                }),
                h('button', { type: 'submit' }, '建'))
              : null,
            buckets.map((bucket) => {
              const bucketStream = bucket.key === 'loose' ? '' : bucket.name;
              const drafting = quickDraft && quickDraft.project === name && quickDraft.stream === bucketStream;
              return h('div', { key: bucket.key, className: 'fairy-ag-sgroup' + (bucket.key === 'loose' ? ' is-loose' : '') },
                h('div', { className: 'fairy-ag-shead' },
                  h('i', { className: 'fairy-ag-dot', 'data-color': bucket.color }),
                  h('b', null, bucket.name),
                  h('span', null, bucket.rows.filter((item) => !item.done).length || ''),
                  h('button', {
                    type: 'button', className: 'fairy-ag-sadd',
                    'aria-label': '在 ' + bucket.name + ' 下添加待办',
                    onClick: () => setQuickDraft({ project: name, stream: bucketStream, value: '' }),
                  }, '＋'),
                ),
                bucket.rows.filter((item) => !item.done).sort(byDue).map((item) => projectRow(item, name)),
                drafting
                  ? h('form', {
                    className: 'fairy-ag-quick',
                    onSubmit: (event) => { event.preventDefault(); addQuick(); },
                  },
                    h('input', {
                      autoFocus: true,
                      value: quickDraft.value,
                      placeholder: '加一条，回车保存',
                      'aria-label': '待办内容',
                      onChange: (event) => setQuickDraft({ project: name, stream: bucketStream, value: event.target.value }),
                      onKeyDown: (event) => { if (event.key === 'Escape') { event.preventDefault(); setQuickDraft(null); } },
                    }),
                    h('button', { type: 'submit' }, '保存'))
                  : null,
              );
            }),
            doneRows.length
              ? h('details', {
                className: 'fairy-ag-projdones',
                open: filter === 'done' ? true : undefined,
              },
                h('summary', null, '已完成 ' + doneRows.length),
                doneRows.map((item) => projectRow(item, name)))
              : null,
          ) : null,
        );
      }).filter(Boolean);
      const projectsSection = projBlocks.length
        ? h('section', { className: 'fairy-ag-projs', 'aria-label': '项目待办' }, projBlocks)
        : null;

      // ── personal reminder agenda ───────────────────────────────────────
      // One row = one reminder. The date is the calendar day it belongs to;
      // project work lives in the blocks above, never in this agenda.
      const personalRows = personalVisible.map((item) => ({
        key: 'p:' + item.id, item, due: item.due || '',
        done: !!item.done, owned: calendarOwned(item), kind: kindOf(item),
      }));
      const shownRows = personalRows.filter((row) => {
        if (filter === 'today') return row.due === today;
        if (filter === 'open') return !row.done;
        if (filter === 'done') return row.done;
        if (filter === 'nodate') return !row.due;
        return true;
      });
      // The date is a wall-clock day, not an instant: parse it locally (noon
      // avoids DST edges) so the weekday is the same in every browser timezone.
      const weekOf = (date) => FAIRY_WEEKDAYS[new Date(date + 'T12:00:00').getDay()];
      const byDay = new Map();
      const pastDays = new Map();
      const undatedRows = [];
      // Everything before today folds into one expandable history block, so a
      // calendar with weeks of recurring classes opens on today, not on last
      // week. The 「已完成」 filter keeps its flat chronological list.
      const foldPast = filter !== 'done';
      for (const row of shownRows) {
        if (!row.due) { undatedRows.push(row); continue; }
        if (foldPast && row.due < today) {
          if (!pastDays.has(row.due)) pastDays.set(row.due, []);
          pastDays.get(row.due).push(row);
          continue;
        }
        if (!byDay.has(row.due)) byDay.set(row.due, []);
        byDay.get(row.due).push(row);
      }
      const dayList = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      const historyDays = [...pastDays.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
      const pastCount = historyDays.reduce((sum, [, rows]) => sum + rows.length, 0);

      const dayBlock = ([date, rows]) => h('section', {
        key: date,
        className: 'fairy-ag-day' + (date === today ? ' is-today' : ''),
      },
        h('div', { className: 'fairy-ag-date' },
          h('b', null, date.slice(5)),
          h('span', null, weekOf(date) + (date === today ? ' · 今天' : '')),
          h('i', null, rows.length + ' 条提醒')),
        h('div', { className: 'fairy-ag-lanes' },
          h('div', { className: 'fairy-ag-lane' }, rows.map(personalRow))));

      // Year strip: how busy each month of this year is. Counted from the rows
      // the page already has, so it costs no request.
      const yearOf = Number((today || '').slice(0, 4)) || new Date().getFullYear();
      const perDate = new Map();
      for (const item of [...personalVisible, ...projectAll]) {
        if (!item.due || !item.due.startsWith(yearOf + '-')) continue;
        perDate.set(item.due, (perDate.get(item.due) || 0) + 1);
      }
      const yearTotal = [...perDate.values()].reduce((sum, count) => sum + count, 0);
      const yearStrip = h('details', { className: 'fairy-ag-year-box', open: yearOpen, onToggle: (event) => setYearOpen(event.currentTarget.open) },
        h('summary', null,
          h('b', null, '全年节奏'),
          h('span', null, yearOf + ' · ' + yearTotal + ' 条'),
          h('em', null, '按月查看')),
        yearOpen ? h('section', { className: 'fairy-ag-year' },
          h('div', { className: 'fairy-ag-months' }, Array.from({ length: 12 }, (_, index) => {
          const month = index + 1;
          const days = new Date(Date.UTC(yearOf, month, 0)).getUTCDate();
          const key = String(month).padStart(2, '0');
          const m = String(month);
          let total = 0;
          const bars = Array.from({ length: days }, (_, day) => {
            const date = yearOf + '-' + key + '-' + String(day + 1).padStart(2, '0');
            const count = perDate.get(date) || 0;
            total += count;
            return h('s', { key: date, 'data-n': Math.min(3, count), title: date + ' · ' + count + ' 条' });
          });
          return h('div', {
            key: m,
            className: 'fairy-ag-month' + (today.slice(0, 7) === yearOf + '-' + key ? ' is-now' : ''),
          },
          h('div', { className: 'fairy-ag-mlabel' }, h('b', null, m), h('i', null, total || '')),
          h('div', { className: 'fairy-ag-bars' }, bars));
        }))) : null);

      const calendarLabel = calendarState || (calendar
        ? (calendar.authorized
          // A host that predates the task scope sends no field: say nothing
          // rather than claiming tasks are unauthorized.
          ? '日历已授权' + (calendar.taskScope === false ? ' · 任务未授权' : calendar.taskScope ? ' · 任务已授权' : '')
          : '日历未授权')
        : '日历状态待确认');
      const syncButton = (label, title, onClick, extra) => h('button', {
        className: 'fairy-todos-sync', type: 'button', title, onClick, ...(extra || {}),
      }, label);
      const syncState = (text, failed) => h('em', {
        className: 'fairy-todos-syncstate' + (failed ? ' is-error' : ''),
        role: failed ? 'alert' : 'status',
      }, text);

      return h(React.Fragment, null,
        h('div', { className: 'fairy-ag' },
          h('header', { className: 'fairy-ag-head' },
            h('div', { className: 'fairy-ag-title' },
              h('h1', null, '待办'),
              h('span', null, (today || '').replace(/-/g, '.') + ' · 项目 ' + projectDone + '/' + projectAll.length
                + ' · 今天 ' + dueToday + ' 条'
                + ' · 时间安排 ' + scheduleCount + ' 条'
                + ' · 待办 ' + personalTodoCount + ' 条')),
            h('button', { type: 'button', className: 'fairy-ag-new', onClick: () => openTodo('personal') },
              h('span', { 'aria-hidden': 'true' }, '＋'), '新建待办'),
          ),
          yearStrip,
          h('div', { className: 'fairy-ag-filters' },
            [['all', '全部'], ['today', '今天'], ['open', '未完成'], ['done', '已完成'], ['nodate', '无日期']]
              .map(([key, label]) => h('button', {
                key,
                type: 'button',
                className: filter === key ? 'on' : '',
                'aria-pressed': filter === key,
                onClick: () => setFilter(key),
              }, label))),
          projectsSection,
          h('section', { className: 'fairy-ag-reminders', 'aria-label': '个人时间安排与待办' },
            h('div', { className: 'fairy-ag-sechead' },
              h('b', null, '时间安排'),
              h('span', null, scheduleCount + ' 条日程 · ' + personalTodoCount + ' 条待办 · 飞书'
                + (shownRows.length !== reminderCount ? ' · 符合 ' + shownRows.length : '')),
            ),
            h('div', { className: 'fairy-ag-days' },
              dayList.map(dayBlock),
              undatedRows.length
                ? h('section', { className: 'fairy-ag-day is-undated' },
                  h('div', { className: 'fairy-ag-date' },
                    h('b', null, '未排期'),
                    h('span', null, '没有日期'),
                    h('i', null, undatedRows.length + ' 条'),
                  ),
                  h('div', { className: 'fairy-ag-lanes' },
                    h('div', { className: 'fairy-ag-lane' }, undatedRows.map(personalRow))),
                )
                : null,
              pastCount
                ? h('details', { className: 'fairy-ag-history', open: historyOpen, onToggle: (event) => setHistoryOpen(event.currentTarget.open) },
                  h('summary', null,
                    h('b', null, '历史'),
                    h('span', null, pastCount + ' 条'),
                    h('em', null, '已完成历史 · 展开查看')),
                  historyOpen ? h('div', { className: 'fairy-ag-history-body' }, historyDays.map(dayBlock)) : null)
                : null,
              shownRows.length === 0
                ? h('div', { className: 'fairy-ag-empty' }, '没有符合条件的时间安排')
                : null,
            ),
          ),
          h('section', { className: 'fairy-todos-syncbox', 'aria-label': '飞书同步' },
            h('div', { className: 'fairy-todos-synchead' },
              h('span', null, '飞书同步'),
              syncState(calendarLabel,
                /失败|未授权|重新授权/.test(calendarState))),
            h('div', { className: 'fairy-todos-syncbody' },
              h('p', { className: 'fairy-todos-integrations' },
                '一次同步：把 Fairy 待办写回个人日历，并导入飞书日程为「时间安排」、未完成任务为待办。多维表格只镜像项目待办。'),
              h('div', { className: 'fairy-todos-syncrow' },
                syncButton(calendarBusy ? '处理中…' : calendar && calendar.authorized ? '同步飞书' : calendar && calendar.reauthRequired ? '重新授权' : '授权并同步',
                  '先把 Fairy 待办写回个人日历，再导入飞书日程与任务',
                  calendar && calendar.authorized ? syncCalendar : authorizeCalendar,
                  { disabled: calendarBusy, 'aria-busy': calendarBusy }),
                syncButton(bitableBusy ? '处理中…' : '同步项目表格',
                  'Fairy 项目待办多维表格：双向同步；个人待办走飞书日历与任务',
                  syncFeishu,
                  { disabled: bitableBusy, 'aria-busy': bitableBusy }),
                syncState(bitableStatus.label + (bitableState ? ' · ' + bitableState : ''), bitableStatus.failed || /失败/.test(bitableState)),
              )),
          ),
        ),
        todoDialog ? h(FairyTodoDialog, {
          initialScope: todoDialog.scope,
          initialProject: todoDialog.project,
          projects,
          today,
          onSaved: saveTodo,
          onClose: closeTodo,
        }) : null,
      );
    }

    function FairyHomeSettings() {
      const { data, failed, accept, refresh } = useFairyHomeData();
      const prefs = (data && data.prefs) || {};
      const patch = (value) => fairyHomeAct({ op: 'prefs', patch: value }).then((next) => {
        if (!next) return;
        if (!accept(next)) return;
        // The board is a separate component with its own fetch; tell it to
        // re-read now so the toggled panel changes without a 30s wait.
        try { window.dispatchEvent(new CustomEvent('fairy-home-refresh', { detail: next })); } catch (error) { /* ignore */ }
      });
      if (!data) return h('div', { className: 'fairy-set-row' }, h('div', { className: 'fairy-set-copy' }, h('b', null, '首页'),
        failed ? h('button', { type: 'button', onClick: refresh }, '加载失败，重试') : h('span', null, '读取中…')));
      // Three independent "show this panel" switches collapsed into ONE row of
      // chips: same state, one decision surface, no extra rows to scroll past.
      const moduleChip = (key, label) => h('button', {
        type: 'button',
        className: 'fairy-set-seg-btn',
        'data-on': prefs[key] === false ? 'false' : 'true',
        onClick: () => patch({ [key]: prefs[key] === false }),
      }, label);
      return h(React.Fragment, null,
        h('div', { className: 'fairy-set-row' },
          h('div', { className: 'fairy-set-copy' },
            h('b', null, '首页模块'),
            h('span', null, '新对话页显示哪些面板；关掉的面板不渲染，也不留空位。')),
          h('div', { className: 'fairy-set-seg' },
            moduleChip('showSessions', '会话任务'),
            moduleChip('showPersonal', '个人时间安排'),
            moduleChip('showProject', '项目待办'))),
        h('div', { className: 'fairy-set-row' },
          h('div', { className: 'fairy-set-copy' }, h('b', null, '默认项目'), h('span', null, '首页右侧优先展示的工作区。')),
          h('select', {
            className: 'fairy-set-input fairy-set-select',
            value: prefs.defaultProject || '',
            onChange: (event) => patch({ defaultProject: event.target.value }),
          },
            h('option', { value: '' }, '自动'),
            ...(data.projects || []).map((name) => h('option', { key: name, value: name }, name)))),
      );
    }
    function FairyHero() {
      return h('div', { className: 'fairy-hero' },
        h(Eye, { className: 'fairy-hero-eye' }),
        h('h1', { className: 'fairy-hero-title' },
          HERO_COPY.titleA, h('em', null, HERO_COPY.titleB), HERO_COPY.titleC),
        h('p', { className: 'fairy-hero-sub' }, HERO_COPY.sub),
        h(FairyHome, null),
      );
    }
    // ── sidebar view across devices ────────────────────────────────────────
    // Native DSH keeps "Group by: Workspace Tree" in a localStorage-only store,
    // so every other browser/device silently fell back to WorkSpace. The host
    // half seeds localStorage from an inline <head> script before that store
    // hydrates; this half mirrors every later write back to the host. We wrap
    // Storage.prototype.setItem because that is exactly what the native store's
    // persist subscription calls — no polling and no React coupling.
    const WORKSPACE_VIEW_KEY = 'dsh.workspace.view.v5';
    const WORKSPACE_VIEW_ENDPOINT = '/fairy-skin/workspace-view';
    let workspaceViewTimer = 0;
    // A host that predates the route answers 404 (or 405 for POST on the
    // static fallback). Stop hammering it and stop printing failed resources
    // in the console until the page is reloaded after the host reload.
    let workspaceViewBlocked = false;
    let workspaceViewSynced = '';
    let workspaceViewKnown = '';
    let workspaceViewPending = '';
    // Canonical form (sorted keys) so hydration echo and key reordering never
    // count as a user change.
    const canonicalWorkspaceView = (raw) => {
      try {
        const view = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!view || typeof view !== 'object' || Array.isArray(view)) return '';
        const sort = (value) => {
          if (Array.isArray(value)) return value.map(sort);
          if (value && typeof value === 'object') {
            const out = {};
            for (const key of Object.keys(value).sort()) out[key] = sort(value[key]);
            return out;
          }
          return value;
        };
        return JSON.stringify(sort(view));
      } catch (error) { return ''; }
    };
    const flushWorkspaceView = () => {
      workspaceViewTimer = 0;
      if (workspaceViewBlocked) return;
      const raw = workspaceViewPending;
      workspaceViewPending = '';
      if (!raw) return;
      const canon = canonicalWorkspaceView(raw);
      if (!canon || canon === workspaceViewSynced) return;
      let view;
      try { view = JSON.parse(raw); } catch (error) { return; }
      if (!view || typeof view !== 'object' || Array.isArray(view)) return;
      try {
        window.fetch(WORKSPACE_VIEW_ENDPOINT, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ view }),
        }).then((response) => {
          if (response && (response.status === 404 || response.status === 405)) { workspaceViewBlocked = true; return; }
          if (response && response.ok === false) { workspaceViewKnown = workspaceViewSynced; return; }
          workspaceViewSynced = canon;
        }).catch(() => { workspaceViewKnown = workspaceViewSynced; /* next write retries; host stays authoritative */ });
      } catch (error) { /* fetch unavailable */ }
    };
    const postWorkspaceView = (raw) => {
      if (workspaceViewBlocked || typeof raw !== 'string' || !raw) return;
      const canon = canonicalWorkspaceView(raw);
      if (!canon || canon === workspaceViewKnown) return;
      workspaceViewKnown = canon;
      workspaceViewPending = raw;
      window.clearTimeout(workspaceViewTimer);
      workspaceViewTimer = window.setTimeout(flushWorkspaceView, 500);
    };
    const installWorkspaceViewSync = (track) => {
      let storage = null;
      let value = null;
      try {
        storage = window.localStorage;
        value = storage.getItem(WORKSPACE_VIEW_KEY);
      } catch (error) { storage = null; }
      // The head script marks the view it already seeded from the host. Only a
      // real difference or a host without a stored view needs an initial POST;
      // hydration echoing the seeded value must not write the file again.
      let seedRaw = '';
      try {
        seedRaw = typeof window.__fairyWorkspaceViewSeed === 'string' ? window.__fairyWorkspaceViewSeed : '';
        if (seedRaw) delete window.__fairyWorkspaceViewSeed;
      } catch (error) { seedRaw = ''; }
      const seedCanon = canonicalWorkspaceView(seedRaw);
      if (seedCanon) {
        workspaceViewSynced = seedCanon;
        workspaceViewKnown = seedCanon;
        const initialCanon = canonicalWorkspaceView(value);
        if (initialCanon && initialCanon !== seedCanon) postWorkspaceView(value);
      } else if (value) {
        workspaceViewKnown = '';
        postWorkspaceView(value);
      }
      try {
        const proto = window.Storage && window.Storage.prototype;
        const original = proto && proto.setItem;
        if (typeof original === 'function' && proto.__fairyWorkspaceViewSync !== true) {
          proto.setItem = function (key, next) {
            const result = original.call(this, key, next);
            if (key === WORKSPACE_VIEW_KEY && this === window.localStorage) postWorkspaceView(next);
            return result;
          };
          proto.__fairyWorkspaceViewSync = true;
          track(() => {
            window.clearTimeout(workspaceViewTimer);
            if (proto.__fairyWorkspaceViewSync !== true) return;
            try { delete proto.__fairyWorkspaceViewSync; proto.setItem = original; } catch (error) { /* ignore */ }
          });
        }
      } catch (error) { /* Storage may be unavailable in private modes */ }
    };

    /* session manager client is served from /fairy-skin/session-manager-client.js */

    // ── map controls and reader-facing coordinate cleanup ─────────────────
    const FAIRY_MAP_COORD = /^-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,2}\.\d{3,}$/;
    function fairyMapControlsRow(section) {
      for (const div of section.querySelectorAll('div')) {
        const children = [...div.children];
        if (children.length >= 2 && children.every((child) => child.tagName === 'BUTTON')) return div;
      }
      return null;
    }
    function fairyDropCoordinates(section) {
      // The raw "lng,lat" span is left in place: the safety-net CSS rule below
      // hides it, and the sidebar linkage reads it on later clicks.
      // The <details> block listing every route vertex is a debug dump: pure
      // coordinate noise for a reader who asked where to go. Two or more raw
      // coordinate pairs means it is that dump, not prose.
      for (const details of section.querySelectorAll('details')) {
        // Already-hidden dumps stay hidden: skip materialising their text on
        // every settle pass, which was the expensive part of this scan.
        if (details.hidden) continue;
        const pairs = (details.textContent ?? '').match(/-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,2}\.\d{3,}/g);
        // Hide instead of deleting: the node belongs to React's tree and a
        // later re-render must still find it.
        if ((pairs?.length ?? 0) >= 2) details.hidden = true;
      }
    }
    function fairyMapButtonData(button) {
      const spans = [...button.querySelectorAll('span')];
      if (spans.length < 2) return null;
      const text = (spans[spans.length - 1].textContent ?? '').trim();
      if (!FAIRY_MAP_COORD.test(text)) return null;
      const [lng, lat] = text.split(',').map(Number);
      return {
        label: (spans[0].textContent ?? '').trim(),
        description: spans.length > 2 ? (spans[1].textContent ?? '').trim() : '',
        coordinates: [lng, lat],
      };
    }
    /** The locations a rendered conversation map card currently shows. */
    function fairyMapCardData(section) {
      const locations = [];
      for (const button of section.querySelectorAll('ul button')) {
        const data = fairyMapButtonData(button);
        if (!data) continue;
        locations.push({ id: 'card-' + locations.length, ...data });
      }
      if (!locations.length) return null;
      const pressedButton = section.querySelector('ul button[aria-pressed="true"]');
      const pressed = pressedButton ? fairyMapButtonData(pressedButton) : null;
      const selectedIndex = pressed
        ? locations.findIndex((item) => item.coordinates[0] === pressed.coordinates[0]
          && item.coordinates[1] === pressed.coordinates[1])
        : -1;
      return { locations, selectedIndex };
    }
    function installMapNavLinks() {
      let frame = 0;
      let firstRetry = 0;
      let lastRetry = 0;
      const decorate = () => {
        for (const canvas of document.querySelectorAll('.maplibregl-map')) {
          const section = canvas.closest('section');
          if (section === null) continue;
          fairyDropCoordinates(section);
          // Presence is the decoration marker: a card that already carries
          // both controls must not pay the control-row, card-data or per-button
          // scans again on the two settle passes of the same fence burst.
          if (section.querySelector('.fairy-tile-select, .fairy-map-open')) continue;
          const row = fairyMapControlsRow(section);
          if (row === null) continue;
          const select = document.createElement('select');
          select.className = 'fairy-tile-select';
          select.title = '切换底图';
          select.setAttribute('aria-label', '切换底图');
          for (const [key, set] of Object.entries(FAIRY_TILE_SETS)) {
            const option = document.createElement('option');
            option.value = key;
            option.textContent = set.label;
            select.append(option);
          }
          select.value = fairyTileKey();
          select.addEventListener('change', () => fairyApplyTileSet(select.value));
          row.append(select);
          // Hand this card to the right-sidebar map. The button lives beside
          // the tile switch so every map card grows the same controls.
          const cardData = fairyMapCardData(section);
          if (cardData === null) continue;
          const openButton = document.createElement('button');
          openButton.type = 'button';
          openButton.className = 'fairy-map-open';
          openButton.textContent = '侧栏';
          openButton.title = '在右侧栏打开增强地图';
          openButton.setAttribute('aria-label', '在右侧栏打开增强地图');
          openButton.addEventListener('click', () => openFairyMapSidebar(fairyMapCardData(section) || cardData));
          row.append(openButton);
        }
      };
      // A fence can mount before its map canvas. A burst shares one immediate
      // pass and two settle passes instead of scheduling three full scans per
      // fence (including fences that contain no maps).
      const schedule = () => {
        if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; decorate(); });
        if (!firstRetry) firstRetry = window.setTimeout(() => { firstRetry = 0; decorate(); }, 450);
        if (!lastRetry) lastRetry = window.setTimeout(() => { lastRetry = 0; decorate(); }, 1400);
      };
      document.addEventListener('genui:fence-mounted', schedule);
      // GenUI dispatches fence-mounted for every fence it mounts (including
      // maps restored from history), so boot needs no speculative full-document
      // scan; the old unconditional schedule() ran three on every page.
      // Mirror a marker or list selection into the sidebar map. The pressed
      // state is written after the click handler ran, so read it next tick.
      const mirror = (event) => {
        const target = event.target && event.target.closest ? event.target : event.target?.parentElement;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest('[data-fairy-map-surface]')) return;
        // Only a location pick should mirror; the tile select, zoom buttons
        // and the 「侧栏」 button live in the same card.
        if (!target.closest('ul button') && !target.closest('.genui-map-marker')) return;
        // Cheap filters first: :has(.maplibregl-map) ran on every click in the
        // page. The section is only checked for clicks that can be a pick.
        const section = target.closest('section');
        if (!section || !section.querySelectorAll
          || section.querySelectorAll('.maplibregl-map').length === 0) return;
        window.setTimeout(() => {
          const button = section.querySelector('ul button[aria-pressed="true"]');
          const data = button ? fairyMapButtonData(button) : null;
          if (data) window.dispatchEvent(new CustomEvent('fairy:map-focus', { detail: data }));
        }, 0);
      };
      document.addEventListener('click', mirror, true);
      return () => {
        document.removeEventListener('genui:fence-mounted', schedule);
        document.removeEventListener('click', mirror, true);
        window.cancelAnimationFrame(frame);
        window.clearTimeout(firstRetry);
        window.clearTimeout(lastRetry);
      };
    }

    // ── GenUI basemap tiles ────────────────────────────────────────────────
    // Host-owned style: never let model JSON pick a tile source. Amap raster
    // tiles are GCJ-02, so they line up with Amap MCP / fairy_map_* coordinates
    // without a WGS84→GCJ-02 hop (OSM, Carto, MapTiler are all WGS84/WebMercator
    // and would shift several hundred metres in Shanghai).
    //   vector    webrd01-04  style=8  高德矢量标准（默认）
    //   satellite webst01-04  style=6  高德卫星影像
    // Switch per browser with ?fairy-tile=satellite (also kept in localStorage).
    const AMAP_TILE_HOSTS = ['01', '02', '03', '04'];
    const amapTiles = (host, style) => AMAP_TILE_HOSTS.map(
      (n) => `https://${host}${n}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=${style}&x={x}&y={y}&z={z}`,
    );
    // 高德栅格是 GCJ-02，与地图工具的点位/折线使用相同坐标系。
    const FAIRY_TILE_SETS = {
      vector: { label: '高德矢量', attribution: '高德地图', tiles: amapTiles('webrd', 8), maxzoom: 18 },
      satellite: { label: '高德卫星', attribution: '高德卫星影像', tiles: amapTiles('webst', 6), maxzoom: 18 },
    };
    const FAIRY_TILE_STORAGE = 'fairy.tileSet';
    let tileQuerySearch = null;
    let tileQueryPick = null;
    function fairyTileKey() {
      const pick = (value) => (typeof value === 'string' && Object.hasOwn(FAIRY_TILE_SETS, value) ? value : null);
      try {
        const search = window.location.search;
        if (search !== tileQuerySearch) {
          tileQuerySearch = search;
          try { tileQueryPick = pick(new URLSearchParams(search).get('fairy-tile')); } catch (error) { tileQueryPick = null; }
        }
        const fromQuery = tileQueryPick;
        if (fromQuery !== null) {
          try { window.localStorage.setItem(FAIRY_TILE_STORAGE, fromQuery); } catch (error) { /* private mode */ }
          return fromQuery;
        }
        return pick(window.localStorage.getItem(FAIRY_TILE_STORAGE)) ?? 'vector';
      } catch (error) {
        return 'vector';
      }
    }
    function fairyMapStyle() {
      const key = fairyTileKey();
      const set = FAIRY_TILE_SETS[key];
      const sources = { base: { type: 'raster', tiles: set.tiles, tileSize: 256, maxzoom: set.maxzoom ?? 18, attribution: set.attribution } };
      const layers = [{ id: 'base', type: 'raster', source: 'base' }];
      return { version: 8, sources, layers };
    }
    /** 运行时切底图：genui 的 map 卡片订阅了这份配置，改完会自动重建地图。 */
    let fairyGenuiModule = null;
    function fairyApplyTileSet(key) {
      if (!Object.hasOwn(FAIRY_TILE_SETS, key)) return;
      try { window.localStorage.setItem(FAIRY_TILE_STORAGE, key); } catch (error) { /* private mode */ }
      try { fairyGenuiModule?.setGenuiMapConfig?.({ style: fairyMapStyle() }); } catch (error) { console.warn('[fairy-skin] tile switch failed', error); }
    }

    // ── sidebar map page ──────────────────────────────────────────────────
    // The chat card is a reader: fixed height, one declared set of locations.
    // This page is the working surface: a full-height map, place search,
    // route planning and a basemap switch. It mounts the same MapLibre engine
    // the card uses (window.__GenuiAssets__.maplibre), so markers, route
    // lines and the tile style stay identical to the conversation.
    const FAIRY_MAP_DEFAULT = { center: [104.2, 35.8], zoom: 4 };
    const FAIRY_MAP_MODES = [
      ['driving', '驾车'], ['transit', '公交'], ['walking', '步行'], ['bicycling', '骑行'],
    ];
    // Per-leg colors: the map, the leg rows and the legend read this list in
    // the same order, so one color always means the same segment.
    const FAIRY_ROUTE_COLORS = ['#e8590c', '#2f9e44', '#1971c2', '#9c36b5', '#c2255c', '#0c8599', '#f08c00', '#495057'];
    const fairyRouteColor = (index) => FAIRY_ROUTE_COLORS[index % FAIRY_ROUTE_COLORS.length];
    // The right-sidebar tab type shared by the tab registration (40-apply) and
    // the conversation card's "侧栏" button.
    const FAIRY_MAP_TAB_ID = 'dsh-fairy-skin/map';
    const FAIRY_MAP_TAB_KIND = 'fairy-map';
    let fairySidebarRight = null;
    let fairyMapOpenSeq = 0;
    function openFairyMapSidebar(data) {
      let sidebar = fairySidebarRight;
      if (!sidebar) {
        try { sidebar = fairyCtx?.get?.('sidebarRight') ?? null; } catch (error) { sidebar = null; }
      }
      if (!sidebar || typeof sidebar.openTab !== 'function' || !data) return false;
      try {
        sidebar.openTab(FAIRY_MAP_TAB_KIND, {
          params: { seq: ++fairyMapOpenSeq, locations: data.locations, selected: Number.isInteger(data.selectedIndex) ? data.selectedIndex : -1 },
        });
        return true;
      } catch (error) {
        console.warn('[fairy-skin] sidebar map open failed', error);
        notifyFairy('右侧栏地图打开失败');
        return false;
      }
    }
    // The build serves the patched MapLibre copy from the host (see
    // tools/patches/fairy-map-runtime.js): the vendor asset has no wheel zoom
    // and no scale bar.
    const FAIRY_MAP_ASSET = '/fairy-skin/maplibre.js';
    let fairyMapAssetPromise = null;
    function loadFairyMapAsset() {
      const ready = window.__GenuiAssets__?.maplibre;
      if (ready && typeof ready.mountMap === 'function') return Promise.resolve(ready);
      if (fairyMapAssetPromise) return fairyMapAssetPromise;
      fairyMapAssetPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = FAIRY_MAP_ASSET;
        script.async = true;
        script.onload = () => {
          const api = window.__GenuiAssets__?.maplibre;
          if (api && typeof api.mountMap === 'function') return resolve(api);
          fairyMapAssetPromise = null;
          reject(new Error('地图引擎未注册'));
        };
        script.onerror = () => {
          fairyMapAssetPromise = null;
          script.remove();
          reject(new Error('地图引擎加载失败'));
        };
        document.head.append(script);
      });
      return fairyMapAssetPromise;
    }
    function fairyDistanceText(meters) {
      const value = Number(meters) || 0;
      return value >= 1000 ? (value / 1000).toFixed(1) + ' 公里' : Math.round(value) + ' 米';
    }
    const FAIRY_MAP_RECENT_KEY = 'fairy.map.recent';
    const FAIRY_MAP_SAVED_KEY = 'fairy.map.saved';
    const FAIRY_MAP_MAX_STOPS = 9;
    function fairyMapReadJson(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (error) { return fallback; }
    }
    function fairyMapWriteJson(key, value) {
      try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* private mode */ }
    }
    function fairyClock(minutes) {
      const value = ((Math.round(minutes) % 1440) + 1440) % 1440;
      return String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
    }
    function fairyParseClock(text) {
      const match = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
      return match ? Number(match[1]) * 60 + Number(match[2]) : null;
    }
    function fairyNowClock() {
      const now = new Date();
      return now.getHours() * 60 + now.getMinutes();
    }
    /** Departure clock per gap: an explicit time wins, otherwise chain from the previous arrival. */
    function fairyLegTimes(legs, routeLegs) {
      const times = [];
      let clock = null;
      for (let index = 0; index < legs.length; index += 1) {
        const planned = fairyParseClock(legs[index]?.at);
        if (clock === null) {
          clock = planned ?? fairyNowClock();
        } else if (planned !== null) {
          // An explicit time earlier than the chained arrival means the next
          // day, not a time in the past.
          let next = planned;
          while (next < clock) next += 1440;
          clock = next;
        }
        times.push(clock);
        clock += Math.round((routeLegs?.[index]?.durationS || 0) / 60);
      }
      return times;
    }
    function fairyRouteText(stops, legs, route) {
      const lines = ['# 路线：' + stops.map((stop) => stop.label).join(' → '), ''];
      const times = fairyLegTimes(legs, route?.legs);
      stops.forEach((stop, index) => {
        lines.push(`${index + 1}. ${stop.label}${stop.description ? '（' + stop.description + '）' : ''}`);
        const leg = route?.legs?.[index];
        if (index < stops.length - 1 && leg) {
          const label = (FAIRY_MAP_MODES.find(([key]) => key === (legs[index]?.mode || 'driving')) || ['', ''])[1];
          const depart = times[index] ?? 0;
          lines.push(`   ${label} ${fairyClock(depart)} → ${fairyClock(depart + Math.round(leg.durationS / 60))} · ${fairyDistanceText(leg.distanceM)} · ${Math.max(1, Math.round(leg.durationS / 60))} 分钟`);
        }
      });
      if (route) lines.push('', `合计 ${fairyDistanceText(route.distanceM)} · ${Math.round(route.durationS / 60)} 分钟`);
      return lines.join('\n');
    }
    function fairyRouteGpx(stops, route) {
      const escape = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
      const name = stops.map((stop) => stop.label).join(' → ') || 'Fairy route';
      const points = stops.map((stop) => `  <wpt lat="${stop.coordinates[1]}" lon="${stop.coordinates[0]}"><name>${escape(stop.label)}</name></wpt>`).join('\n');
      const segments = (route?.legs || []).map((leg) => ['   <trkseg>',
        ...(leg.geometry || []).map(([lng, lat]) => `    <trkpt lat="${lat}" lon="${lng}"/>`),
        '   </trkseg>'].join('\n')).join('\n');
      return ['<?xml version="1.0" encoding="UTF-8"?>',
        '<gpx version="1.1" creator="Fairy" xmlns="http://www.topografix.com/GPX/1/1">',
        ` <metadata><name>${escape(name)}</name></metadata>`,
        points,
        ` <trk><name>${escape(name)}</name>`,
        segments,
        ' </trk>',
        '</gpx>',
        ''].join('\n');
    }
    function fairyRouteGeoJson(stops, legs, route) {
      const features = stops.map((stop, index) => ({
        type: 'Feature',
        properties: { kind: 'stop', index: index + 1, label: stop.label },
        geometry: { type: 'Point', coordinates: stop.coordinates },
      }));
      (route?.legs || []).forEach((leg, index) => {
        if (!Array.isArray(leg.geometry) || leg.geometry.length < 2) return;
        features.push({
          type: 'Feature',
          properties: {
            kind: 'leg', index: index + 1, mode: legs[index]?.mode || 'driving',
            distanceM: leg.distanceM, durationS: leg.durationS,
          },
          geometry: { type: 'LineString', coordinates: leg.geometry },
        });
      });
      return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
    }
    function fairyDownload(filename, content, type) {
      const url = URL.createObjectURL(new Blob([content], { type }));
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    }
    async function fairyCopyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (copyError) { ok = false; }
        area.remove();
        return ok;
      }
    }
    function FairyMapSurface({ params, panel, active = true } = {}) {
      const [stops, setStops] = React.useState([]);
      const [places, setPlaces] = React.useState([]);
      const [route, setRoute] = React.useState(null);
      const [legs, setLegs] = React.useState([]);
      const [selected, setSelected] = React.useState('');
      const [tile, setTile] = React.useState(() => fairyTileKey());
      const [mapState, setMapState] = React.useState('loading');
      const [retry, setRetry] = React.useState(0);
      const [query, setQuery] = React.useState('');
      const [searchState, setSearchState] = React.useState('');
      const [searching, setSearching] = React.useState(false);
      const [recent, setRecent] = React.useState(() => {
        const value = fairyMapReadJson(FAIRY_MAP_RECENT_KEY, []);
        return Array.isArray(value) ? value.filter((item) => typeof item === 'string').slice(0, 8) : [];
      });
      const [saved, setSaved] = React.useState(() => {
        const value = fairyMapReadJson(FAIRY_MAP_SAVED_KEY, []);
        return Array.isArray(value)
          ? value.filter((item) => item && typeof item.label === 'string' && Array.isArray(item.coordinates))
          : [];
      });
      const [routing, setRouting] = React.useState(false);
      const [routeState, setRouteState] = React.useState('');
      const [exportState, setExportState] = React.useState('');
      const canvasRef = React.useRef(null);
      const mapRef = React.useRef(null);
      const nodeRef = React.useRef(null);
      const selectedRef = React.useRef(selected);
      const pendingSelect = React.useRef('');
      const pendingFit = React.useRef(false);
      const searchSeq = React.useRef(0);
      const linkedSeq = React.useRef(0);
      const stopSeq = React.useRef(0);
      const savedView = React.useRef(null);
      const initialView = React.useRef(null);
      const mapSettled = React.useRef(false);
      const requestEpoch = React.useRef(0);
      const inflight = React.useRef(new Set());
      selectedRef.current = selected;

      // The map node is derived, not stored: stops first (their numbers are
      // the route list's numbers), then the latest search batch, then one
      // polyline per planned leg.
      const node = React.useMemo(() => ({
        type: 'map',
        locations: [
          ...stops.map((stop, index) => ({
            id: stop.id,
            label: stop.label,
            description: '第 ' + (index + 1) + ' 站',
            coordinates: stop.coordinates,
          })),
          ...places.map((place) => ({
            id: place.id,
            label: place.label,
            description: place.description || place.type || '',
            coordinates: place.coordinates,
          })),
        ],
        routes: route && Array.isArray(route.legs)
          ? route.legs
            .filter((leg) => Array.isArray(leg.geometry) && leg.geometry.length >= 2)
            .map((leg, index) => ({
              id: 'leg-' + index,
              label: '第 ' + (index + 1) + ' 段 · '
                + (FAIRY_MAP_MODES.find(([key]) => key === (legs[index]?.mode || 'driving')) || ['', '驾车'])[1],
              coordinates: leg.geometry,
              color: fairyRouteColor(index),
            }))
          : [],
      }), [stops, places, route, legs]);
      nodeRef.current = node;

      const routeKey = stops.map((stop) => stop.coordinates.join(',')).join(';')
        + '|' + legs.map((leg) => leg.mode).join(',');
      const routeStale = route !== null && route.key !== routeKey;
      const legTimes = React.useMemo(() => fairyLegTimes(legs, route?.legs), [legs, route]);

      // Every lookup is disposable: clearing, opening another card or
      // unmounting aborts the request AND bumps the epoch, so a response that
      // was already in flight cannot refill the map the user just cleared.
      const cancelInflight = () => {
        requestEpoch.current += 1;
        for (const controller of inflight.current) {
          try { controller.abort(); } catch (error) { /* already settled */ }
        }
        inflight.current.clear();
        setSearching(false);
        setRouting(false);
      };
      React.useEffect(() => () => {
        requestEpoch.current += 1;
        for (const controller of inflight.current) {
          try { controller.abort(); } catch (error) { /* already settled */ }
        }
        inflight.current.clear();
      }, []);
      // Same-origin JSON with the transport guarded once: a failed body read
      // is an error reply, not an exception before the ok/data check. Search
      // and route used to repeat this chain verbatim.
      const requestJson = (url, signal) => window.fetch(url, {
        credentials: 'same-origin', cache: 'no-store', signal,
      }).then((response) => response.json()
        .then((data) => ({ ok: response.ok, data }))
        .catch(() => ({ ok: false, data: null })));

      const beginRequest = () => {
        const controller = new AbortController();
        inflight.current.add(controller);
        const epoch = requestEpoch.current;
        return {
          controller,
          done: () => inflight.current.delete(controller),
          current: () => !controller.signal.aborted && epoch === requestEpoch.current,
        };
      };

      // One MapLibre mount per visible tile set. A hidden keep-mounted tab
      // drops its WebGL instance (several Sessions would otherwise exhaust the
      // browser's contexts) but keeps the React state, so returning remounts
      // the same content. The style is read at construction, hence the remount
      // on a basemap switch, with the viewport carried over by savedView.
      React.useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !active) return undefined;
        let alive = true;
        let api = null;
        let observer = null;
        setMapState('loading');
        mapSettled.current = false;
        loadFairyMapAsset().then((asset) => {
          if (!alive || !canvasRef.current) return;
          const current = nodeRef.current;
          const seed = current.locations.length || current.routes.length
            ? current
            : { ...current, center: FAIRY_MAP_DEFAULT.center, zoom: FAIRY_MAP_DEFAULT.zoom };
          let settled = false;
          // mountMap's load handler re-runs its own fit/jump before onReady.
          // Updating the node earlier would overwrite that target with a
          // center-less snapshot, so every later step waits for settle().
          const settle = () => {
            if (!alive || settled || !api) return;
            settled = true;
            mapSettled.current = true;
            api.update(nodeRef.current, selectedRef.current);
            const view = savedView.current || initialView.current;
            if (view && typeof api.jumpTo === 'function') {
              api.jumpTo(view.center, view.zoom);
              savedView.current = null;
              initialView.current = null;
            }
            flushPending(api, nodeRef.current, selectedRef.current);
          };
          try {
            api = asset.mountMap(canvas, seed, selectedRef.current, {
              config: { style: fairyMapStyle() },
              onSelect: (id) => setSelected(id),
              onError: () => { if (alive) setMapState('failed'); },
              onReady: () => { if (alive) { setMapState('ready'); settle(); } },
              markerLabel: (label) => label || '地图点',
            });
          } catch (error) {
            if (alive) setMapState('failed');
            return;
          }
          mapRef.current = api;
          if (typeof window.ResizeObserver === 'function') {
            observer = new window.ResizeObserver(() => api?.resize());
            observer.observe(canvas);
          }
        }).catch(() => { if (alive) setMapState('failed'); });
        return () => {
          alive = false;
          observer?.disconnect();
          api?.destroy();
          mapRef.current = null;
        };
      }, [tile, retry, active]);

      // A fit is always a real fitBounds over the current markers and route.
      // mountMap only falls back to fitBounds when the node carries no center,
      // so the temporary center is stripped for the call and restored after.
      const fitMap = (api, target, pressed) => {
        if (target.locations.length || target.routes.length) {
          if (target.center || target.zoom) api.update({ ...target, center: undefined, zoom: undefined }, pressed);
          api.reset();
        } else {
          api.update({ ...target, center: FAIRY_MAP_DEFAULT.center, zoom: FAIRY_MAP_DEFAULT.zoom }, pressed);
          api.reset();
          api.update(target, pressed);
        }
      };

      // A specific place deserves a street-level view: centering alone kept
      // the nationwide zoom (1000 km scale) when a search result was picked.
      const focusLocation = (id, minZoom = 15) => {
        setSelected((current) => (current === id ? current : id));
        const api = mapRef.current;
        const item = (nodeRef.current?.locations || []).find((entry) => entry.id === id);
        if (!api || !item) return;
        const view = api.getView?.();
        if (view && typeof api.jumpTo === 'function') {
          api.jumpTo(item.coordinates, Math.max(Number(view.zoom) || 0, minZoom));
        } else {
          api.select(id);
        }
      };

      // Apply the navigation queued before the map was ready. The first-ready
      // settle and the later node/selection effect used to repeat this block
      // verbatim; they differ only in where api/node/selection come from.
      const flushPending = (mapApi, mapNode, mapSelected) => {
        if (!mapApi) return;
        if (pendingSelect.current) {
          const id = pendingSelect.current;
          pendingSelect.current = '';
          if (pendingFit.current) setSelected(id);
          else focusLocation(id);
        }
        if (pendingFit.current) {
          pendingFit.current = false;
          fitMap(mapApi, mapNode, mapSelected);
        }
      };

      React.useEffect(() => {
        const api = mapRef.current;
        if (!api || !mapSettled.current) return;
        api.update(node, selected);
        flushPending(api, node, selected);
      }, [node, selected]);

      // One leg row per gap, kept by position while the stop list changes.
      React.useEffect(() => {
        setLegs((current) => {
          const count = Math.max(0, stops.length - 1);
          if (current.length === count) return current;
          return Array.from({ length: count }, (_, index) => current[index] || { mode: 'driving', at: '' });
        });
      }, [stops.length]);

      // A conversation map card hands its locations over as navigation
      // params. Every open carries a new seq, so opening the same card again
      // replaces the mirrored content instead of appending duplicates.
      const lastParamSeq = React.useRef(0);
      React.useEffect(() => {
        if (!params || !Array.isArray(params.locations) || !params.locations.length) return;
        const seq = Number(params.seq) || 0;
        if (seq && seq === lastParamSeq.current) return;
        lastParamSeq.current = seq;
        cancelInflight();
        setQuery('');
        setSearchState('');
        setRouteState('');
        setExportState('');
        setRoute(null);
        setPlaces([]);
        const next = params.locations
          .filter((item) => item && Array.isArray(item.coordinates))
          .map((item) => ({
            id: 'stop-' + (++stopSeq.current),
            label: item.label || '地图地点',
            description: item.description || '',
            coordinates: item.coordinates,
          }));
        setStops(next);
        const index = Number(params.selected);
        setSelected(Number.isInteger(index) && next[index] ? next[index].id : '');
        if (Array.isArray(params.center) && params.center.length >= 2 && params.center.every(Number.isFinite)) {
          const view = { center: params.center, zoom: Number.isFinite(params.zoom) ? params.zoom : 12 };
          if (mapRef.current?.jumpTo) mapRef.current.jumpTo(view.center, view.zoom);
          else initialView.current = view;
        } else {
          pendingFit.current = true;
        }
      }, [params]);

      // Marker/list clicks in a conversation map are mirrored here while the
      // tab is visible; hidden keep-mounted tabs stay silent.
      React.useEffect(() => {
        if (!active) return undefined;
        const onFocus = (event) => {
          const detail = event.detail;
          if (!detail || !Array.isArray(detail.coordinates)) return;
          const key = (point) => Number(point[0]).toFixed(5) + ',' + Number(point[1]).toFixed(5);
          const hit = (nodeRef.current?.locations || []).find((item) => Array.isArray(item.coordinates)
            && key(item.coordinates) === key(detail.coordinates));
          if (hit) {
            focusLocation(hit.id);
            return;
          }
          const id = 'linked-' + (++linkedSeq.current);
          pendingSelect.current = id;
          // Functional update: a params response landing in the same batch
          // must not be overwritten by this stale snapshot.
          setPlaces((current) => [...current, {
            id,
            label: detail.label || '对话地图地点',
            description: detail.description || '',
            coordinates: detail.coordinates,
          }]);
        };
        window.addEventListener('fairy:map-focus', onFocus);
        return () => window.removeEventListener('fairy:map-focus', onFocus);
      }, [active]);

      const zoomBy = (delta) => { mapRef.current?.zoom(delta); };
      const resetView = () => {
        const api = mapRef.current;
        if (api) fitMap(api, nodeRef.current, selectedRef.current);
      };
      const changeTile = (event) => {
        const key = event.target.value;
        const view = mapRef.current?.getView?.();
        if (view && view.center) savedView.current = { center: [view.center.lng, view.center.lat], zoom: view.zoom };
        setTile(key);
        fairyApplyTileSet(key);
      };
      const clearAll = () => {
        cancelInflight();
        setStops([]);
        setPlaces([]);
        setRoute(null);
        setSelected('');
        setRouteState('');
        setSearchState('');
        setExportState('');
        pendingFit.current = true;
      };
      const addStop = (place) => {
        if (!place || !Array.isArray(place.coordinates)) return;
        if (stops.length >= FAIRY_MAP_MAX_STOPS) {
          setRouteState('最多 ' + FAIRY_MAP_MAX_STOPS + ' 个站点');
          return;
        }
        const id = 'stop-' + (++stopSeq.current);
        setStops((current) => [...current, {
          id,
          label: place.label || '地图地点',
          description: place.description || place.type || '',
          coordinates: place.coordinates,
        }]);
        pendingSelect.current = id;
        setPlaces((current) => current.filter((item) => item.id !== place.id));
      };
      const removeStop = (id) => setStops((current) => current.filter((stop) => stop.id !== id));
      const moveStop = (index, delta) => {
        setStops((current) => {
          const target = index + delta;
          if (target < 0 || target >= current.length) return current;
          const next = [...current];
          [next[index], next[target]] = [next[target], next[index]];
          return next;
        });
      };
      const setLeg = (index, patch) => {
        setLegs((current) => current.map((leg, position) => (position === index ? { ...leg, ...patch } : leg)));
      };
      const placeKey = (item) => (item.label || '') + '|' + (item.coordinates || []).join(',');
      const isSaved = (item) => saved.some((entry) => placeKey(entry) === placeKey(item));
      const toggleSaved = (item) => {
        setSaved((current) => {
          const exists = current.some((entry) => placeKey(entry) === placeKey(item));
          const next = exists
            ? current.filter((entry) => placeKey(entry) !== placeKey(item))
            : [...current, { label: item.label, description: item.description || '', coordinates: item.coordinates }];
          fairyMapWriteJson(FAIRY_MAP_SAVED_KEY, next);
          return next;
        });
      };
      const rememberSearch = (text) => {
        setRecent((current) => {
          const next = [text, ...current.filter((item) => item !== text)].slice(0, 8);
          fairyMapWriteJson(FAIRY_MAP_RECENT_KEY, next);
          return next;
        });
      };
      const locateMe = () => {
        if (!navigator.geolocation) {
          setSearchState('当前浏览器不支持定位');
          return;
        }
        setSearchState('定位中…');
        navigator.geolocation.getCurrentPosition(
          (position) => {
            const id = 'stop-' + (++stopSeq.current);
            setStops((current) => [...current, {
              id,
              label: '我的位置',
              description: '浏览器定位',
              coordinates: [position.coords.longitude, position.coords.latitude],
            }]);
            pendingSelect.current = id;
            setSearchState('');
          },
          () => setSearchState('定位失败或被拒绝'),
          { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
        );
      };

      const runSearch = (text) => {
        const value = String(text || '').trim();
        if (!value || searching) return;
        const request = beginRequest();
        setSearching(true);
        setSearchState('搜索中…');
        setQuery(value);
        const params = new URLSearchParams({ q: value });
        requestJson('/fairy-skin/map-search?' + params.toString(), request.controller.signal)
          .then(({ ok, data }) => {
            if (!request.current()) return;
            if (!ok || !data || data.ok !== true) throw new Error((data && data.error) || '搜索失败');
            const list = Array.isArray(data.results) ? data.results : [];
            const seq = ++searchSeq.current;
            const next = list
              .filter((item) => item && Array.isArray(item.location))
              .map((item, index) => ({
                id: 'place-' + seq + '-' + index,
                label: item.label || value,
                description: item.address || '',
                type: item.type || '',
                tel: item.tel || '',
                ...(typeof item.distanceM === 'number' ? { distanceM: item.distanceM } : {}),
                coordinates: item.location,
              }));
            setPlaces(next);
            setSearchState(next.length ? '找到 ' + next.length + ' 个地点' : '没有匹配的地点');
            if (next.length) pendingSelect.current = next[0].id;
            rememberSearch(value);
          })
          .catch((error) => { if (request.current()) setSearchState(error?.message || '搜索失败'); })
          .finally(() => { request.done(); if (request.current()) setSearching(false); });
      };

      const planRoute = (event) => {
        event.preventDefault();
        if (routing) return;
        if (stops.length < 2) {
          setRouteState('至少添加两个站点');
          return;
        }
        const request = beginRequest();
        const key = routeKey;
        setRouting(true);
        setRouteState('规划中…');
        setExportState('');
        const params = new URLSearchParams({
          stops: stops.map((stop) => stop.coordinates.join(',')).join(';'),
          modes: legs.map((leg) => leg.mode).join(','),
        });
        requestJson('/fairy-skin/map-route?' + params.toString(), request.controller.signal)
          .then(({ ok, data }) => {
            if (!request.current()) return;
            if (!ok || !data || data.ok !== true) throw new Error((data && data.error) || '路线规划失败');
            setRoute({ ...data, key });
            setPlaces([]);
            setRouteState('');
            pendingFit.current = true;
          })
          .catch((error) => {
            if (!request.current()) return;
            setRouteState(error?.message || '路线规划失败');
            setRoute(null);
          })
          .finally(() => { request.done(); if (request.current()) setRouting(false); });
      };

      const openNavLink = (provider) => {
        if (stops.length < 2) {
          setExportState('至少两个站点才能生成导航链接');
          return;
        }
        const first = stops[0];
        const last = stops[stops.length - 1];
        const params = new URLSearchParams({
          flng: first.coordinates[0], flat: first.coordinates[1], fname: first.label,
          tlng: last.coordinates[0], tlat: last.coordinates[1], tname: last.label,
          mode: 'car', provider,
        });
        requestJson('/fairy-skin/map-export?' + params.toString())
          .then(({ ok, data }) => {
            if (!ok || !data || typeof data.url !== 'string') throw new Error((data && data.error) || '导航链接生成失败');
            window.open(data.url, '_blank', 'noopener');
            setExportState('已打开' + (provider === 'tencent' ? '腾讯' : '高德') + '导航');
          })
          .catch((error) => setExportState(error?.message || '导航链接生成失败'));
      };
      const copyRoute = () => {
        fairyCopyText(fairyRouteText(stops, legs, route))
          .then((ok) => setExportState(ok ? '行程文本已复制' : '复制失败'))
          .catch(() => setExportState('复制失败'));
      };

      const controlsReady = mapState === 'ready';
      const statusText = mapState === 'failed'
        ? '地图加载失败'
        : mapState === 'loading' ? '地图加载中…' : '';
      const totals = route
        ? {
          distanceM: route.distanceM,
          durationS: route.durationS,
          depart: legTimes[0],
          arrive: legTimes.length
            ? (legTimes[legTimes.length - 1] + Math.round((route.legs?.[route.legs.length - 1]?.durationS || 0) / 60))
            : legTimes[0],
        }
        : null;
      return h('div', { className: 'fairy-map-page' + (panel ? ' is-panel' : ''), 'data-fairy-map-surface': '' },
        h('div', { className: 'fairy-map-toolbar' },
          h('div', { className: 'fairy-map-searchcol' },
            h('form', { className: 'fairy-map-search', onSubmit: (event) => { event.preventDefault(); runSearch(query, false); } },
              h('input', {
                type: 'search',
                value: query,
                placeholder: '搜索地点或地址…',
                'aria-label': '搜索地点或地址',
                onChange: (event) => setQuery(event.target.value),
              }),
              h('button', { type: 'submit', disabled: searching || !query.trim() }, searching ? '搜索中…' : '搜索'),
            ),
            stops.length >= 2
              ? h('div', { className: 'fairy-map-exportrows', 'aria-label': '导出与导航' },
                h('button', { type: 'button', onClick: copyRoute }, '复制行程文本'),
                h('button', {
                  type: 'button', onClick: () => fairyDownload('fairy-route.geojson', fairyRouteGeoJson(stops, legs, route), 'application/geo+json'),
                }, '下载 GeoJSON'),
                h('button', {
                  type: 'button', onClick: () => fairyDownload('fairy-route.gpx', fairyRouteGpx(stops, route), 'application/gpx+xml'),
                }, '下载 GPX'),
                h('button', { type: 'button', onClick: () => openNavLink('amap') }, '高德导航'),
                h('button', { type: 'button', onClick: () => openNavLink('tencent') }, '腾讯导航'),
                exportState ? h('div', { className: 'fairy-map-hint' }, exportState) : null,
              )
              : null,
          ),
          h('div', { className: 'fairy-map-tools' },
            h('select', {
              className: 'fairy-tile-select', value: tile, title: '切换底图', 'aria-label': '切换底图',
              onChange: changeTile,
            }, Object.entries(FAIRY_TILE_SETS).map(([key, set]) => h('option', { key, value: key }, set.label))),
            h('button', { type: 'button', onClick: () => zoomBy(1), disabled: !controlsReady, 'aria-label': '放大地图' }, '＋'),
            h('button', { type: 'button', onClick: () => zoomBy(-1), disabled: !controlsReady, 'aria-label': '缩小地图' }, '－'),
            h('button', { type: 'button', onClick: resetView, disabled: !controlsReady }, '复位'),
            h('button', { type: 'button', onClick: locateMe, title: '添加我的位置', 'aria-label': '添加我的位置' }, '◎'),
            h('button', { type: 'button', onClick: clearAll }, '清空'),
          ),
        ),
        h('div', { className: 'fairy-map-stage' },
          h('div', { className: 'fairy-map-canvas-wrap', role: 'group', 'aria-label': '地图画布' },
            h('div', { className: 'fairy-map-canvas', ref: canvasRef }),
            statusText
              ? h('div', { className: 'fairy-map-status', 'data-state': mapState, role: 'status' },
                statusText,
                mapState === 'failed'
                  ? h('button', { type: 'button', className: 'fairy-map-retry', onClick: () => setRetry((value) => value + 1) }, '重试')
                  : null)
              : null,
          ),
          h('aside', { className: 'fairy-map-aside' },
            places.length || searching || searchState
              ? h('section', { className: 'fairy-map-card' },
              h('div', { className: 'fairy-map-cardhead' },
                h('b', null, '地点'),
                h('span', null, places.length ? String(places.length) : ''),
              ),
              recent.length
                ? h('div', { className: 'fairy-map-chipline' },
                  h('em', null, '最近'),
                  recent.map((text) => h('button', {
                    key: text, type: 'button', onClick: () => runSearch(text, false),
                  }, text)))
                : null,
              saved.length
                ? h('div', { className: 'fairy-map-chipline' },
                  h('em', null, '收藏'),
                  saved.map((item) => h('button', {
                    key: placeKey(item), type: 'button', title: '加入路线',
                    onClick: () => addStop(item),
                  }, item.label)))
                : null,
              h('div', { className: 'fairy-map-hint', role: 'status', 'aria-live': 'polite' },
                searchState || (places.length ? '点条目定位，＋ 加入路线' : '搜索地点后会出现在这里')),
              places.length
                ? h('ol', { className: 'fairy-map-places', 'aria-label': '搜索结果' }, places.map((item) => {
                  const savedNow = isSaved(item);
                  return h('li', { key: item.id },
                  h('button', {
                    type: 'button',
                    'aria-pressed': selected === item.id,
                    onClick: () => focusLocation(item.id),
                  },
                    h('span', null,
                      h('b', null, item.label || '未命名地点'),
                      item.description ? h('em', null, item.description) : null,
                    ),
                  ),
                  h('span', { className: 'fairy-map-place-actions' },
                    h('button', {
                      type: 'button', title: '加入路线',
                      'aria-label': '把' + (item.label || '地点') + '加入路线',
                      onClick: () => addStop(item),
                    }, '＋'),
                    h('button', {
                      type: 'button', title: savedNow ? '取消收藏' : '收藏',
                      'aria-pressed': savedNow ? 'true' : 'false',
                      'aria-label': (savedNow ? '取消收藏' : '收藏') + (item.label || '地点'),
                      onClick: () => toggleSaved(item),
                    }, savedNow ? '★' : '☆'),
                  ),
                ); }))
                : null,
              ) : null,
            h('section', { className: 'fairy-map-card' },
              h('div', { className: 'fairy-map-cardhead' },
                h('b', null, '路线'),
                h('span', null, stops.length ? String(stops.length) + ' 站' : ''),
              ),
              stops.length
                ? h('ol', { className: 'fairy-map-stops', 'aria-label': '路线站点' }, stops.flatMap((stop, index) => [
                  h('li', { key: stop.id, className: 'fairy-map-stop' },
                    h('i', null, index + 1),
                    h('span', { className: 'fairy-map-stopname' },
                      h('b', null, stop.label),
                      stop.description ? h('em', null, stop.description) : null,
                    ),
                    h('span', { className: 'fairy-map-stopactions' },
                      h('button', {
                        type: 'button', disabled: index === 0,
                        'aria-label': '上移' + stop.label,
                        onClick: () => moveStop(index, -1),
                      }, '↑'),
                      h('button', {
                        type: 'button', disabled: index === stops.length - 1,
                        'aria-label': '下移' + stop.label,
                        onClick: () => moveStop(index, 1),
                      }, '↓'),
                      h('button', {
                        type: 'button', 'aria-label': '定位' + stop.label,
                        onClick: () => focusLocation(stop.id),
                      }, '◎'),
                      h('button', {
                        type: 'button', 'aria-label': '移除' + stop.label,
                        onClick: () => removeStop(stop.id),
                      }, '×'),
                    ),
                  ),
                  index < stops.length - 1
                    ? h('li', { key: stop.id + '-leg', className: 'fairy-map-leg', style: { borderLeftColor: fairyRouteColor(index) } },
                      h('select', {
                        value: legs[index]?.mode || 'driving',
                        'aria-label': '第 ' + (index + 1) + ' 段出行方式',
                        onChange: (event) => setLeg(index, { mode: event.target.value }),
                      }, FAIRY_MAP_MODES.map(([key, label]) => h('option', { key, value: key }, label))),
                      h('input', {
                        type: 'time',
                        value: legs[index]?.at || '',
                        'aria-label': '第 ' + (index + 1) + ' 段出发时间',
                        onChange: (event) => setLeg(index, { at: event.target.value }),
                      }),
                      h('span', { className: 'fairy-map-legmeta' },
                        route?.legs?.[index]
                          ? fairyDistanceText(route.legs[index].distanceM) + ' · ' + Math.max(1, Math.round(route.legs[index].durationS / 60)) + ' 分钟'
                            + (legTimes[index] !== undefined ? ' · ' + fairyClock(legTimes[index]) : '')
                          : ''),
                    )
                    : null,
                ]))
                : h('div', { className: 'fairy-map-hint' }, '搜索上方地点，点 ＋ 加入路线'),
              h('form', { className: 'fairy-map-route', onSubmit: planRoute },
                h('button', {
                  type: 'submit', className: 'fairy-map-go',
                  disabled: routing || stops.length < 2,
                }, routing ? '规划中…' : route ? '重新规划' : '规划路线'),
              ),
              routeState ? h('div', { className: 'fairy-map-hint', role: 'status', 'aria-live': 'polite' }, routeState) : null,
              routeStale ? h('div', { className: 'fairy-map-hint is-warn' }, '站点或出行方式已变更，请重新规划') : null,
              totals
                ? h('div', { className: 'fairy-map-routemeta' },
                  h('b', null, fairyDistanceText(totals.distanceM)),
                  h('span', null, Math.max(1, Math.round(totals.durationS / 60)) + ' 分钟'),
                  totals.depart !== undefined
                    ? h('span', null, fairyClock(totals.depart) + ' → ' + fairyClock(totals.arrive))
                    : null,
                )
                : null,
              route && route.legs?.length
                ? h('div', { className: 'fairy-map-legend', 'aria-label': '路线颜色图例' },
                  routeStale
                    ? h('div', { className: 'fairy-map-legend-state' }, '路线已变更，颜色仍对应上次规划')
                    : null,
                  route.legs.map((leg, index) => h('div', { key: index, className: 'fairy-map-legend-row' },
                    h('i', { 'aria-hidden': true, style: { background: fairyRouteColor(index) } }),
                    h('span', null, '第 ' + (index + 1) + ' 段 · '
                      + (FAIRY_MAP_MODES.find(([key]) => key === (legs[index]?.mode || 'driving')) || ['', '驾车'])[1]),
                    h('em', null, fairyDistanceText(leg.distanceM) + ' · ' + Math.max(1, Math.round(leg.durationS / 60)) + ' 分钟'),
                  )))
                : null,
              route && route.legs?.length
                ? h('details', { className: 'fairy-map-stepsbox' },
                  h('summary', null, '分段详情'),
                  route.legs.map((leg, index) => h('div', { key: index, className: 'fairy-map-stepleg' },
                    h('b', null, (index + 1) + '. ' + (FAIRY_MAP_MODES.find(([key]) => key === (legs[index]?.mode || 'driving')) || ['', ''])[1]
                      + ' · ' + fairyDistanceText(leg.distanceM)),
                    h('ol', null, (leg.steps || []).slice(0, 6).map((step, position) =>
                      h('li', { key: position }, step.instruction || '继续前行'))),
                  )))
                : null,
            ),
          ),
        ),
      );
    }

    // Right-sidebar tab body. `useTabInfo` is the slot-owned standard prop: it
    // binds this body to its own tab without subscribing by hand, and gives the
    // navigation params a conversation card opened it with.
    function FairyMapTabBody({ useTabInfo } = {}) {
      const info = typeof useTabInfo === 'function' ? useTabInfo() : undefined;
      const params = info?.tab?.navigation?.params;
      const active = info?.tab ? info.tab.visible !== false : true;
      return h(FairyMapSurface, { params, panel: true, active });
    }
    // ── interactive diagrams ───────────────────────────────────────────────
    // Mermaid renders a sanitized, static SVG inside `[data-genui-mermaid]`.
    // Next to an interactive map card that reads as dead weight, so this layer
    // adds inline pan/zoom and node focus on top of the rendered SVG. It is
    // pure DOM work in our own bundle: the hash-locked GenUI vendor stays
    // byte-identical, and every listener is torn down with the client.
    const FAIRY_DIAGRAM_HOST = '[data-genui-mermaid]';
    const FAIRY_DIAGRAM_DIALOG = '[data-genui-mermaid-stage]';
    const FAIRY_DIAGRAM_MIN_ZOOM = 0.4;
    const FAIRY_DIAGRAM_MAX_ZOOM = 4;

    function fairyDiagramClamp(value, min, max) {
      return Math.max(min, Math.min(max, value));
    }

    // Natural size of a rendered diagram: the viewBox is authoritative (it is
    // the coordinate space the SVG content is drawn in); width/height are only
    // a fallback for hand-written SVG without one.
    function fairyDiagramNaturalSize(svg) {
      const box = svg && svg.viewBox && svg.viewBox.baseVal;
      if (box && box.width > 0 && box.height > 0) return { width: box.width, height: box.height };
      const width = parseFloat(svg && svg.getAttribute('width'));
      const height = parseFloat(svg && svg.getAttribute('height'));
      if (width > 0 && height > 0) return { width, height };
      return null;
    }

    // Display scale for a diagram: never above its own size (that is what blows
    // a small flowchart up to the full column on a PC), shrinking only as far
    // as the stage needs to show the whole drawing.
    function fairyDiagramFit(stageWidth, stageHeight, width, height) {
      if (!(stageWidth > 0) || !(stageHeight > 0) || !(width > 0) || !(height > 0)) return 1;
      return Math.min(1, stageWidth / width, stageHeight / height);
    }

    // `genui-mermaid-0-flowchart-A-0` -> `A`; keeps hyphens and underscores
    // that belong to the author's node id and only drops the trailing index.
    function fairyDiagramNodeKey(node, svgId) {
      const id = (node && node.id) || '';
      if (!id) return null;
      let rest = svgId && id.indexOf(svgId + '-') === 0 ? id.slice(svgId.length + 1) : id;
      if (rest.indexOf('flowchart-') === 0) rest = rest.slice('flowchart-'.length);
      const cut = rest.lastIndexOf('-');
      if (cut > 0 && /^\d+$/.test(rest.slice(cut + 1))) rest = rest.slice(0, cut);
      return rest || null;
    }

    // Edges carry `data-id="L_<from>_<to>_<n>"`. Node ids may themselves contain
    // `_`, so resolve both ends against the known node keys (longest prefix
    // wins) instead of splitting on the separator.
    function fairyDiagramEdgeEnds(edge, keys) {
      const raw = (edge && edge.getAttribute('data-id')) || '';
      const match = /^L[_-](.+)$/.exec(raw);
      if (!match) return null;
      const core = match[1].replace(/[_-]\d+$/, '');
      let best = null;
      keys.forEach((key) => {
        if (core.indexOf(key + '_') !== 0) return;
        const rest = core.slice(key.length + 1);
        if (!keys.has(rest)) return;
        if (!best || key.length > best[0].length) best = [key, rest];
      });
      return best;
    }

    // Enhance one rendered Mermaid SVG. Returns a disposer, or null when the
    // node is not (or no longer) a GenUI diagram.
    function fairyDiagramEnhance(svg) {
      const stage = svg && svg.parentElement;
      if (!stage || !stage.closest || !stage.closest(FAIRY_DIAGRAM_HOST)) return null;
      if (svg.__fairyDiagramEnhanced) return null;
      svg.__fairyDiagramEnhanced = true;
      stage.classList.add('fairy-diagram-stage');

      // The host stylesheet stretches the SVG to the column (width:100%) and
      // clamps it with max-height, which fights the drawing's own ratio. Pin
      // the layout box to the natural size; the view below does the scaling.
      const natural = fairyDiagramNaturalSize(svg);
      const originalStyle = svg.getAttribute('style');
      if (natural) {
        svg.style.width = natural.width + 'px';
        svg.style.height = natural.height + 'px';
        svg.style.maxWidth = 'none';
        svg.style.maxHeight = 'none';
      }

      const cleanups = [];
      const on = (target, type, handler, options) => {
        target.addEventListener(type, handler, options);
        cleanups.push(() => target.removeEventListener(type, handler, options));
      };

      const zoomChip = document.createElement('button');
      zoomChip.type = 'button';
      zoomChip.className = 'fairy-diagram-zoom';
      zoomChip.setAttribute('aria-label', '重置图表缩放');
      zoomChip.hidden = true;
      const chip = document.createElement('div');
      chip.className = 'fairy-diagram-chip';
      chip.setAttribute('aria-live', 'polite');
      chip.hidden = true;
      const chipLabel = document.createElement('span');
      chipLabel.className = 'fairy-diagram-chip-label';
      const chipMeta = document.createElement('span');
      chipMeta.className = 'fairy-diagram-chip-meta';
      chip.append(chipLabel, chipMeta);
      stage.append(zoomChip, chip);
      cleanups.push(() => { zoomChip.remove(); chip.remove(); });

      const nodes = Array.prototype.slice.call(svg.querySelectorAll('g.node'));
      const keyByNode = new Map();
      const nodeByKey = new Map();
      const keys = new Set();
      nodes.forEach((node) => {
        const key = fairyDiagramNodeKey(node, svg.id);
        if (!key || keys.has(key)) return;
        keys.add(key);
        keyByNode.set(node, key);
        nodeByKey.set(key, node);
        node.setAttribute('tabindex', '0');
        node.setAttribute('role', 'button');
      });
      const edges = Array.prototype.slice.call(svg.querySelectorAll('path[data-edge]'));
      const edgeEnds = new Map();
      edges.forEach((edge) => {
        const ends = fairyDiagramEdgeEnds(edge, keys);
        if (ends) edgeEnds.set(edge, ends);
      });
      // Mermaid emits edge labels in edge order; only pair them when the counts
      // agree, otherwise leave labels alone rather than dim the wrong one.
      const labels = Array.prototype.slice.call(svg.querySelectorAll('g.edgeLabels > g.edgeLabel'));
      const labelForEdge = new Map();
      if (labels.length === edges.length) edges.forEach((edge, index) => labelForEdge.set(edge, labels[index]));

      let selectedKey = null;
      const applySelection = (key) => {
        selectedKey = key;
        if (!key) {
          svg.classList.remove('fairy-diagram-has-selection');
          nodes.forEach((node) => node.removeAttribute('data-fairy-focus'));
          edges.forEach((edge) => {
            edge.removeAttribute('data-fairy-edge');
            const label = labelForEdge.get(edge);
            if (label) label.removeAttribute('data-fairy-edge-label');
          });
          chip.hidden = true;
          return;
        }
        const neighbors = new Set();
        edges.forEach((edge) => {
          const ends = edgeEnds.get(edge);
          const active = Boolean(ends) && (ends[0] === key || ends[1] === key);
          if (active) {
            neighbors.add(ends[0] === key ? ends[1] : ends[0]);
            edge.setAttribute('data-fairy-edge', '1');
          } else {
            edge.removeAttribute('data-fairy-edge');
          }
          const label = labelForEdge.get(edge);
          if (!label) return;
          if (active) label.setAttribute('data-fairy-edge-label', '1');
          else label.removeAttribute('data-fairy-edge-label');
        });
        svg.classList.add('fairy-diagram-has-selection');
        nodes.forEach((node) => {
          const nodeKey = keyByNode.get(node);
          if (!nodeKey) return;
          node.setAttribute('data-fairy-focus', nodeKey === key ? 'selected' : (neighbors.has(nodeKey) ? 'neighbor' : ''));
        });
        const node = nodeByKey.get(key);
        chipLabel.textContent = node ? (node.textContent || '').trim().replace(/\s+/g, ' ') : key;
        chipMeta.textContent = neighbors.size ? '直接关联 ' + neighbors.size + ' 个节点' : '没有出边或入边';
        chip.hidden = false;
      };

      // The fitted view is the baseline: the diagram is shown whole at its own
      // size or smaller, and zoom, pan and reset are relative to it.
      const view = { scale: 1, x: 0, y: 0 };
      const fit = { scale: 1, x: 0, y: 0 };
      let touched = false;
      const sameAsFit = () => Math.abs(view.scale - fit.scale) <= 0.001
        && Math.abs(view.x - fit.x) <= 0.5 && Math.abs(view.y - fit.y) <= 0.5;
      const applyView = () => {
        svg.style.transformOrigin = '0 0';
        svg.style.transform = 'translate(' + view.x + 'px, ' + view.y + 'px) scale(' + view.scale + ')';
        zoomChip.hidden = sameAsFit();
        zoomChip.textContent = Math.round(view.scale / fit.scale * 100) + '%';
      };
      const resetView = () => {
        const box = stage.getBoundingClientRect();
        fit.scale = natural ? fairyDiagramFit(box.width, box.height, natural.width, natural.height) : 1;
        fit.x = natural ? (box.width - natural.width * fit.scale) / 2 : 0;
        fit.y = natural ? (box.height - natural.height * fit.scale) / 2 : 0;
        view.scale = fit.scale;
        view.x = fit.x;
        view.y = fit.y;
        touched = false;
        applyView();
      };
      let resizeObserver = null;
      if (natural && typeof ResizeObserver === 'function') {
        // A column or window resize changes the fitted baseline; follow it only
        // while the reader has not zoomed away from that baseline.
        resizeObserver = new ResizeObserver(() => { if (!touched) resetView(); });
        resizeObserver.observe(stage);
      }

      on(stage, 'wheel', (event) => {
        if (!event.deltaY) return;
        event.preventDefault();
        const rect = stage.getBoundingClientRect();
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        const next = fairyDiagramClamp(
          view.scale * Math.exp(-event.deltaY * 0.0015),
          Math.min(FAIRY_DIAGRAM_MIN_ZOOM, fit.scale),
          FAIRY_DIAGRAM_MAX_ZOOM,
        );
        const ratio = next / view.scale;
        view.x = px - ratio * (px - view.x);
        view.y = py - ratio * (py - view.y);
        view.scale = next;
        touched = true;
        applyView();
      }, { passive: false });

      const pointers = new Map();
      let drag = null;
      let pinch = null;
      let suppressClick = false;
      const stagePoint = (clientX, clientY) => {
        const rect = stage.getBoundingClientRect();
        return { x: clientX - rect.left, y: clientY - rect.top };
      };

      on(stage, 'pointerdown', (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (event.target.closest && event.target.closest('button')) return;
        if (stage.setPointerCapture) {
          try { stage.setPointerCapture(event.pointerId); } catch (error) { /* not capturable */ }
        }
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 1) {
          drag = { x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY, moved: false };
        } else if (pointers.size === 2) {
          const points = Array.from(pointers.values());
          const mid = stagePoint((points[0].x + points[1].x) / 2, (points[0].y + points[1].y) / 2);
          pinch = {
            distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) || 1,
            mid,
            scale: view.scale,
            x: view.x,
            y: view.y,
          };
          drag = null;
        }
      });

      on(stage, 'pointermove', (event) => {
        if (!pointers.has(event.pointerId)) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pinch && pointers.size >= 2) {
          const points = Array.from(pointers.values()).slice(0, 2);
          const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) || 1;
          const next = fairyDiagramClamp(pinch.scale * (distance / pinch.distance), Math.min(FAIRY_DIAGRAM_MIN_ZOOM, fit.scale), FAIRY_DIAGRAM_MAX_ZOOM);
          const ratio = next / pinch.scale;
          view.x = pinch.mid.x - ratio * (pinch.mid.x - pinch.x);
          view.y = pinch.mid.y - ratio * (pinch.mid.y - pinch.y);
          view.scale = next;
          touched = true;
          applyView();
          return;
        }
        if (!drag) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!dx && !dy) return;
        drag.x = event.clientX;
        drag.y = event.clientY;
        if (!drag.moved && Math.hypot(event.clientX - drag.x0, event.clientY - drag.y0) > 4) {
          drag.moved = true;
          suppressClick = true;
          stage.setAttribute('data-fairy-dragging', '');
        }
        view.x += dx;
        view.y += dy;
        touched = true;
        applyView();
      });

      const endPointer = (event) => {
        pointers.delete(event.pointerId);
        if (pointers.size < 2) pinch = null;
        if (pointers.size === 0) {
          drag = null;
          stage.removeAttribute('data-fairy-dragging');
        }
      };
      on(stage, 'pointerup', endPointer);
      on(stage, 'pointercancel', endPointer);

      // Capture phase: run before GenUI's own click-to-enlarge handler, so a
      // node click focuses the node instead of opening the preview dialog.
      on(stage, 'click', (event) => {
        if (event.target.closest && event.target.closest('.fairy-diagram-zoom, .fairy-diagram-chip')) return;
        if (suppressClick) {
          suppressClick = false;
          event.stopPropagation();
          event.preventDefault();
          return;
        }
        const node = event.target.closest ? event.target.closest('g.node') : null;
        if (node && svg.contains(node)) {
          event.stopPropagation();
          event.preventDefault();
          const key = keyByNode.get(node);
          if (key) applySelection(selectedKey === key ? null : key);
          return;
        }
        if (selectedKey) {
          event.stopPropagation();
          applySelection(null);
          return;
        }
        if (!sameAsFit()) {
          event.stopPropagation();
          resetView();
        }
      }, true);

      on(zoomChip, 'click', (event) => {
        event.preventDefault();
        resetView();
      });

      on(svg, 'keydown', (event) => {
        if (event.key === 'Escape') {
          if (selectedKey) applySelection(null);
          resetView();
          return;
        }
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const node = event.target.closest ? event.target.closest('g.node') : null;
        if (!node) return;
        event.preventDefault();
        event.stopPropagation();
        const key = keyByNode.get(node);
        if (key) applySelection(selectedKey === key ? null : key);
      });

      resetView();

      return () => {
        if (resizeObserver) resizeObserver.disconnect();
        cleanups.forEach((fn) => fn());
        stage.classList.remove('fairy-diagram-stage');
        stage.removeAttribute('data-fairy-dragging');
        svg.classList.remove('fairy-diagram-has-selection');
        svg.style.transform = '';
        svg.style.transformOrigin = '';
        if (originalStyle === null) svg.removeAttribute('style');
        else svg.setAttribute('style', originalStyle);
        nodes.forEach((node) => {
          node.removeAttribute('data-fairy-focus');
          node.removeAttribute('tabindex');
          node.removeAttribute('role');
        });
        edges.forEach((edge) => edge.removeAttribute('data-fairy-edge'));
        labels.forEach((label) => label.removeAttribute('data-fairy-edge-label'));
        svg.__fairyDiagramEnhanced = false;
      };
    }

    // The preview dialog sizes the diagram by the stage height, so a small
    // flowchart opens several times larger than it was drawn. Pin the SVG to
    // its natural box; the dialog's own zoom and pan still work on top.
    const dialogCapped = new WeakSet();
    function fairyDiagramCapDialog(host) {
      const svg = host.querySelector('svg');
      if (!svg || dialogCapped.has(svg)) return;
      const natural = fairyDiagramNaturalSize(svg);
      if (!natural) return;
      dialogCapped.add(svg);
      svg.style.maxWidth = natural.width + 'px';
      svg.style.maxHeight = natural.height + 'px';
    }

    // Watch the conversation for newly rendered Mermaid diagrams. Streaming
    // replaces the SVG on every re-render, so disconnected entries are pruned
    // before their listeners can pile up.
    function installDiagramInteractivity() {
      if (typeof document === 'undefined' || typeof window === 'undefined') return () => {};
      const active = new Map();
      let raf = 0;
      const prune = () => {
        active.forEach((cleanup, svg) => {
          if (svg.isConnected) return;
          cleanup();
          active.delete(svg);
        });
      };
      const scan = () => {
        raf = 0;
        prune();
        document.querySelectorAll(FAIRY_DIAGRAM_HOST).forEach((host) => {
          const svg = host.querySelector('svg');
          if (!svg || active.has(svg)) return;
          const cleanup = fairyDiagramEnhance(svg);
          if (cleanup) active.set(svg, cleanup);
        });
        document.querySelectorAll(FAIRY_DIAGRAM_DIALOG).forEach(fairyDiagramCapDialog);
      };
      const schedule = () => {
        if (raf) return;
        raf = window.requestAnimationFrame(scan);
      };
      // The observer sees the whole document, so its callback must stay cheap:
      // a full-document scan per mutation batch used to run on every keystroke
      // and every streaming token. Only a record that can actually change the
      // diagram set schedules a scan; a removed node matters only while an
      // enhanced SVG is still tracked (that scan prunes it).
      const touchesDiagrams = (records) => {
        for (const record of records) {
          if (record.type === 'attributes') return true;
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.matches?.(DIAGRAM_ANY) || node.closest?.(DIAGRAM_ANY)
              || node.querySelector?.(DIAGRAM_ANY)) return true;
          }
        }
        // Any removed element used to schedule a full scan while a diagram was
        // active (toasts, pending bubbles). Only an actual disconnect matters.
        if (active.size) for (const svg of active.keys()) if (!svg.isConnected) return true;
        return false;
      };
      const DIAGRAM_ANY = `${FAIRY_DIAGRAM_HOST}, ${FAIRY_DIAGRAM_DIALOG}`;
      let observer = null;
      if (typeof MutationObserver === 'function') {
        observer = new MutationObserver((records) => { if (touchesDiagrams(records)) schedule(); });
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-genui-mermaid'],
        });
      }
      scan();
      return () => {
        if (observer) observer.disconnect();
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
        active.forEach((cleanup) => cleanup());
        active.clear();
      };
    }
    function apply(ctx) {
      fairyCtx = ctx;
      // One reader for the host composer: the textarea value, or a layout-free
      // walk of the Lexical contenteditable. `innerText` forced a synchronous
      // style/layout on every values pass, keystroke and height sync; this walk
      // mirrors the paragraph breaks without reading layout.
      const composerInputText = (input) => {
        if (!input) return '';
        if (input.tagName === 'TEXTAREA') return input.value || '';
        let out = '';
        const walk = (node) => {
          for (let child = node.firstChild; child; child = child.nextSibling) {
            if (child.nodeType === 3) { out += child.nodeValue; continue; }
            if (child.nodeType !== 1) continue;
            const tag = child.tagName;
            if (tag === 'BR') { out += '\n'; continue; }
            if (tag === 'P' || tag === 'DIV' || tag === 'LI' || tag === 'PRE' || tag === 'BLOCKQUOTE') {
              if (out && !out.endsWith('\n')) out += '\n';
              walk(child);
            } else {
              walk(child);
            }
          }
        };
        walk(input);
        return out || input.textContent || '';
      };
      // Whitespace is presentation in Lexical; every "did the write land"
      // comparison uses the same normalization.
      const flatText = (text) => String(text || '').replace(/[\s\u00a0]+/g, '');
      installSettingsSync(ctx);
      // ── GenUI client (lazy) ──────────────────────────────────────────────
      // The GenUI renderer used to be inlined into this bundle (1.09 MB, 74%
      // of it) and applied synchronously before the skin revealed the composer.
      // It now ships as a package-local client chunk (client.genui.js) loaded
      // with require.async the first time a conversation is on screen; the
      // chunk registers the GenUI module through __ModuleLoader__, so
      // require('@changfenhuang/dsh-genui') resolves it. A host that ships
      // GenUI itself resolves that require immediately.
      let genuiModule = null;
      let disposeGenui = null;
      let genuiLoading = null;
      let genuiDisposed = false;
      let genuiObserver = null;
      const genuiOnConversation = () => Boolean(document.querySelector('[data-chat-flow], [data-conversation-session], [data-genui-tool]'));
      const applyGenui = (module) => {
        if (!module || genuiDisposed || genuiModule) return;
        genuiModule = module;
        fairyGenuiModule = module;
        try {
          if (typeof module.apply === 'function') disposeGenui = module.apply(ctx);
          // Host-owned basemap style (never from model JSON): Amap raster tiles
          // are GCJ-02, matching Amap MCP coordinates, so markers/routes line up.
          // Offline fallback remains when tiles fail or WebGL is unavailable.
          if (typeof module.setGenuiMapConfig === 'function') module.setGenuiMapConfig({ style: fairyMapStyle() });
        } catch (error) {
          console.warn('[fairy-skin] genui client bridge failed', error);
        }
      };
      // Older hosts without require.async still serve package-local chunks at
      // /plugins/<package>/client.<name>.js?rev=<entry rev>.
      const loadGenuiChunkScript = () => new Promise((resolve) => {
        const rev = (window.__DSH_BOOT__?.entries?.find((entry) => entry.id === 'dsh-fairy-skin')?.rev) || '';
        const script = document.createElement('script');
        script.async = true;
        script.src = '/plugins/dsh-fairy-skin/client.genui.js' + (rev ? '?rev=' + encodeURIComponent(rev) : '');
        script.addEventListener('load', () => {
          try { require('./client.genui.js'); resolve(true); } catch (error) { resolve(false); }
        }, { once: true });
        script.addEventListener('error', () => resolve(false), { once: true });
        document.head.appendChild(script);
      });
      const requireGenui = () => {
        try { return require('@changfenhuang/dsh-genui'); } catch (error) { return null; }
      };
      const ensureGenui = () => {
        if (genuiModule || genuiDisposed) return;
        const registered = requireGenui();
        if (registered) { applyGenui(registered); return; }
        if (genuiLoading) return;
        genuiLoading = (typeof require.async === 'function'
          ? require.async('./client.genui.js').then(() => true, () => false)
          : loadGenuiChunkScript())
          .then((loaded) => {
            genuiLoading = null;
            if (!loaded) { console.warn('[fairy-skin] genui client chunk failed to load'); return; }
            if (genuiDisposed || genuiModule) return;
            applyGenui(requireGenui());
          });
      };
      const armGenui = () => {
        if (genuiModule || genuiDisposed) return;
        if (genuiOnConversation()) { window.setTimeout(() => { if (!genuiDisposed) ensureGenui(); }, 0); return; }
        if (typeof MutationObserver !== 'function') return;
        genuiObserver = new MutationObserver(() => {
          if (!genuiOnConversation()) return;
          genuiObserver?.disconnect();
          genuiObserver = null;
          window.setTimeout(ensureGenui, 0);
        });
        genuiObserver.observe(document.body, { childList: true, subtree: true });
      };
      armGenui();
      // Conversation map cards keep their tile switch, sidebar hand-off and
      // focus mirror regardless of which chunk owns the GenUI renderer.
      try {
        const stopMapNav = installMapNavLinks();
        if (ctx && typeof ctx.effect === 'function') ctx.effect(() => stopMapNav, 'fairy-skin: map nav links');
        else window.addEventListener('pagehide', stopMapNav, { once: true });
      } catch (error) {
        console.warn('[fairy-skin] map nav links failed', error);
      }
      // GenUI is independent of the visual skin switch, but its DOM renderer,
      // prefetch listener and slot registrations still belong to this apply.
      // Upstream returns an explicit disposer; never drop it on HMR/unload.
      {
        const dispose = () => {
          genuiDisposed = true;
          try { genuiObserver?.disconnect(); } catch (error) { /* ignore */ }
          genuiObserver = null;
          try { disposeGenui?.(); } catch (error) { console.warn('[fairy-skin] genui dispose failed', error); }
          try { genuiModule?.setGenuiMapConfig?.(undefined); } catch (error) { /* module may be gone */ }
          disposeGenui = null;
        };
        if (ctx && typeof ctx.effect === 'function') ctx.effect(() => dispose, 'fairy-skin: genui client');
        else window.addEventListener('pagehide', dispose, { once: true });
      }
      // Master switch, persisted on the host (cross-device). The <head> marker
      // script publishes it synchronously; `fairySettings.enabled` is the
      // localStorage mirror used for first paint. Both mean the same thing.
      // Only a URL override (?fairy=off|on) remains per-tab, for troubleshooting.
      let enabled = fairySettings.enabled !== false;
      try {
        const search = new URLSearchParams(window.location.search);
        const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const marker = ROOT.getAttribute('data-fairy-enabled');
        if (marker === '0') enabled = false;
        else if (marker === '1') enabled = true;
        const override = search.get('fairy') || hash.get('fairy');
        if (override === 'off') enabled = false;
        else if (override === 'on') enabled = true;
      } catch (error) { /* ignore query / marker access failures */ }
      if (!enabled) {
        // Nothing else mounts: no stylesheet is loaded by the host, no wings,
        // no observers, no prefetch, no view sync — only the same master
        // switch, rendered in its inline off state.
        ROOT.setAttribute('data-fairy-skin', 'off');
        ROOT.setAttribute('data-fairy-disabled', '1');
        const disposers = [];
        if (ctx && ctx.slots) {
          try {
            disposers.push(ctx.slots.inject('settings.section', () => ctx.slots.register(
              { name: 'settings.section', priority: -1, id: 'fairy', order: 24, label: () => 'Fairy' },
              FairyMasterSwitch)));
          } catch (error) { console.warn('[fairy-skin] disabled switch registration failed', error); }
        }
        if (ctx && typeof ctx.effect === 'function') {
          ctx.effect(() => () => { for (const fn of disposers.splice(0)) { try { fn(); } catch (error) { /* ignore */ } } });
        }
        return;
      }
      // Startup restoration policy belongs to the skin only. With the skin
      // off the Host must keep its own remembered-Session behavior.
      // ui-workspace registers its service after this plugin applies, so retry
      // briefly instead of polling forever.
      let restoreTimer = 0;
      let restoreAttempts = 0;
      const armRestorePolicy = () => {
        let installed = false;
        try { installed = installRestorePolicy(ctx); } catch (error) { installed = false; }
        if (installed) return true;
        restoreAttempts += 1;
        // Back off from 250 ms to 2 s instead of 80 fixed 250 ms wakeups: the
        // service lands within the first second on a normal boot, and waiting
        // longer later costs nothing (the policy applies when it arrives).
        if (restoreAttempts >= 12) return true;
        const delay = Math.min(250 * 2 ** (restoreAttempts - 1), 2000);
        restoreTimer = window.setTimeout(() => { restoreTimer = 0; armRestorePolicy(); }, delay);
        return false;
      };
      armRestorePolicy();
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => { if (restoreTimer) { clearTimeout(restoreTimer); restoreTimer = 0; } });
      }
      const cleanups = [];
      const track = (fn) => { if (typeof fn === 'function') cleanups.push(fn); };
      // Workspace/sidebar navigation changes the host's main-view retention.
      // Keep Fairy's own read account in step with that public Session signal.
      try {
        const sessions = ctx.get('sessions');
        if (sessions?.list?.subscribe) {
          track(sessions.list.subscribe(() => fairyMarkVisibleSessionSeen()));
          fairyMarkVisibleSessionSeen();
        }
      } catch (error) {
        console.warn('[fairy-skin] home read-state sync unavailable', error);
      }
      ROOT.setAttribute('data-fairy-skin', 'on');
      // Boot timings stay available for diagnosis; decorative motion is held
      // back (data-fairy-perf="boot") until the page has painted and the
      // browser is idle, so high effects never compete with first paint.
      const bootMarks = { start: Math.round(performance.now()) };
      try { window.__fairyBoot = bootMarks; } catch (error) { /* ignore */ }
      ROOT.setAttribute('data-fairy-perf', 'boot');
      applyFairySettings(fairySettings);
      // The head script seeds the host's settings when available, so the
      // startup chain skips the hydration GET. Older hosts still reconcile the
      // localStorage mirror in the background.
      if (hostSettingsSeed) hostSyncState = 'synced';
      else hydrateSettingsFromHost();
      installWorkspaceViewSync(track);
      // The host prewarms its shared session scan; fetch the home snapshot as
      // soon as the client applies so the board never waits for slot mount.
      const homeWarmTimer = window.setTimeout(() => {
        if (!timersDisposed && !document.hidden && typeof prefetchFairyHome === 'function') prefetchFairyHome();
      }, 0);
      track(() => window.clearTimeout(homeWarmTimer));

      // Every write in this plugin is change-guarded: a setAttribute with the
      // same value still produces a mutation record, and repeating those on a
      // 500ms timer was the main source of needless main-thread work.
      const toggleAttrIf = (node, name, on) => {
        if (node && node.hasAttribute(name) !== Boolean(on)) node.toggleAttribute(name, Boolean(on));
      };
      // Assigned once the composer helpers exist: a visual-viewport change
      // (IME, toolbar) must re-run the input height fit immediately, not on
      // the next tap.
      let viewportSyncHook = null;

      // Visual viewport height: tablets/mobile browsers report a smaller
      // visible area than 100dvh when a toolbar or IME is present.
      let viewportSettlePasses = 0;
      const syncViewport = () => {
        const wasKeyboard = ROOT.hasAttribute('data-fairy-keyboard');
        const vv = window.visualViewport;
        const candidates = [vv && vv.height, window.innerHeight, document.documentElement && document.documentElement.clientHeight].filter((n) => typeof n === 'number' && n > 0);
        const height = candidates.length ? Math.min.apply(null, candidates) : window.innerHeight;
        const value = Math.round(height) + 'px';
        if (ROOT.style.getPropertyValue('--fairy-vvh') !== value) ROOT.style.setProperty('--fairy-vvh', value);
        // IME: the keyboard shrinks the *visual* viewport while 100dvh keeps
        // the layout height, so the native composer seat stays behind the
        // keyboard. Lift the seat by exactly the covered height. Keying the
        // lift on a root attribute (not on a per-workspace node) makes a
        // freshly mounted workspace inherit it on its first frame.
        const coarse = coarsePointer();
        const layoutHeight = window.innerHeight;
        const visibleHeight = vv && vv.height ? vv.height : layoutHeight;
        const offsetTop = vv && vv.offsetTop ? vv.offsetTop : 0;
        const scale = vv && vv.scale ? vv.scale : 1;
        // The keyboard covers `layoutHeight - visibleHeight`. offsetTop only
        // says where the shrunken visual viewport sits inside the layout
        // viewport: the host pans it to keep the focused input visible. Using
        // it in the detection made a panned IME look like "no keyboard", which
        // left the composer above the keyboard with the host's reserved
        // context row showing as a gap. Pinch-zoom (scale ≠ 1) is not an IME.
        const keyboardHeight = Math.max(0, Math.round(layoutHeight - visibleHeight));
        const coveredBottom = Math.max(0, Math.round(layoutHeight - visibleHeight - offsetTop));
        const keyboard = coarse && keyboardHeight > 120 && Math.abs(scale - 1) < 0.02;
        // Fall back only to the part actually below the visual viewport when
        // no card can be measured; otherwise a host pan would over-lift.
        let inset = coveredBottom;
        if (keyboard && typeof findComposerCard === 'function') {
          const card = findComposerCard();
          if (card) {
            const previousInset = parseFloat(ROOT.style.getPropertyValue('--fairy-keyboard-inset')) || 0;
            const rect = card.getBoundingClientRect();
            const visibleBottom = visibleHeight + offsetTop;
            // Signed: the host may have panned the card ABOVE the keyboard
            // top (its reserved context row then shows as a gap). A negative
            // lift moves the seat down until the card meets the IME; a
            // positive one lifts a card still hidden behind it. Adding the
            // previous transform back makes this converge across animation
            // frames instead of accumulating.
            inset = Math.round(rect.bottom + previousInset - visibleBottom);
          }
        }
        const insetText = (keyboard ? inset : 0) + 'px';
        if (ROOT.style.getPropertyValue('--fairy-keyboard-inset') !== insetText) {
          ROOT.style.setProperty('--fairy-keyboard-inset', insetText);
        }
        toggleAttrIf(ROOT, 'data-fairy-keyboard', keyboard);
        if (keyboard && !wasKeyboard) viewportSettlePasses = 3;
        if (viewportSyncHook) viewportSyncHook();
      };
      syncViewport();
      if (coarsePointer()) {
        // Some tablet browsers report the large viewport on first paint. A
        // synthetic resize makes the host recompute its 100dvh layout, but it
        // forces a full relayout, so only do it when the viewport really
        // disagrees and only once (the old 240ms + 1200ms pair doubled the
        // boot relayout).
        const kick = () => {
          syncViewport();
          const vv = window.visualViewport;
          const height = vv && vv.height ? vv.height : window.innerHeight;
          if (Math.abs(height - window.innerHeight) > 2) {
            try { window.dispatchEvent(new Event('resize')); } catch (error) { /* ignore */ }
          }
        };
        const kickTimer = window.setTimeout(kick, 350);
        track(() => window.clearTimeout(kickTimer));
      }
      let viewportMeasureFrame = 0;
      const scheduleViewportSync = () => {
        if (viewportMeasureFrame) return;
        viewportMeasureFrame = window.requestAnimationFrame(() => {
          viewportMeasureFrame = 0;
          syncViewport();
          // The host can publish its final composer position a few frames
          // after visualViewport. Re-measure a bounded number of times, then
          // stop; the heartbeat remains the slow fallback.
          if (ROOT.hasAttribute('data-fairy-keyboard') && viewportSettlePasses-- > 0) scheduleViewportSync();
        });
      };
      // The host may scroll the focused composer into view after publishing
      // the new visual viewport. Internal scroll does not bubble, so capture it
      // and re-measure while the IME is open; otherwise the previous lift can
      // survive and reopen the gap.
      const onViewportScroll = () => {
        if (ROOT.hasAttribute('data-fairy-keyboard')) scheduleViewportSync();
      };
      window.addEventListener('resize', scheduleViewportSync, { passive: true });
      document.addEventListener('scroll', onViewportScroll, { capture: true, passive: true });
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', scheduleViewportSync);
        window.visualViewport.addEventListener('scroll', scheduleViewportSync);
      }
      track(() => {
        if (viewportMeasureFrame) window.cancelAnimationFrame(viewportMeasureFrame);
        window.removeEventListener('resize', scheduleViewportSync);
        document.removeEventListener('scroll', onViewportScroll, { capture: true });
      });
      track(() => {
        if (!window.visualViewport) return;
        window.visualViewport.removeEventListener('resize', scheduleViewportSync);
        window.visualViewport.removeEventListener('scroll', scheduleViewportSync);
      });

      // Touch must not open the IME just because a composer mounts focused,
      // or because a toolbar button refocuses it. Only a direct typing gesture
      // grants focus permission; the send action takes that permission away
      // again so the host's post-submit focus cannot raise the keyboard.
      let userInteracted = false;
      let lastInputPointerAt = 0;
      let lastInputPointerTarget = null;
      let pendingEnterTimer = 0;
      let pendingEnterSeq = 0;
      let commandFocusActive = false;
      let commandFocusTimer = 0;
      let commandPickPending = false;
      const cancelPendingEnter = () => {
        pendingEnterSeq = 0;
        if (pendingEnterTimer) window.clearTimeout(pendingEnterTimer);
        pendingEnterTimer = 0;
      };
      const noteInputGesture = (input) => {
        lastInputPointerAt = Date.now();
        lastInputPointerTarget = input;
        cancelPendingEnter();
      };
      const hasFreshInputGesture = (card) => {
        const active = document.activeElement?.closest?.('[data-composer-input]');
        const expected = card?.querySelector?.('[data-composer-input]');
        return Boolean(userInteracted && active && expected && active === expected
          && lastInputPointerTarget === expected && Date.now() - lastInputPointerAt < 1500);
      };
      const markInteraction = (event) => {
        const target = event.target;
        if (event.type === 'keydown') {
          if (target && target.closest && target.closest('[data-composer-input]')) {
            if (event.key === 'Escape' && commandFocusActive) endCommandFocus();
            else {
              userInteracted = true;
              if (event.key === 'Enter' && commandFocusActive) commandPickPending = true;
            }
          }
          return;
        }
        if (!target || !target.closest) return;
        if (target.closest('[data-composer-input]')) {
          noteInputGesture(target.closest('[data-composer-input]'));
          stopCommandFocusWatch();
          userInteracted = true;
          return;
        }
        const card = target.closest('[data-composer-card]');
        // Blank card/input padding means "focus the editor". Buttons, menus,
        // the height grip and send controls are not typing intent.
        if (card && !target.closest('button, a, input, select, textarea, [role="button"], [data-composer-overlay], .fairy-input-grip')) {
          noteInputGesture(card.querySelector('[data-composer-input]'));
          stopCommandFocusWatch();
          userInteracted = true;
          return;
        }
        // Command options deliberately keep the editor focused (combobox
        // pattern). A pick is explicit input intent: keep the scoped allowance
        // through the pick, then transfer it to normal editor permission.
        if (commandFocusActive && target.closest('[role="listbox"]')) {
          if (target.closest('[role="option"]')) commandPickPending = true;
          return;
        }
        // Permission is bound to the current typing gesture, not "ever tapped
        // the editor". A toolbar tap / outside tap must revoke it so a later
        // programmatic focus cannot raise the IME again.
        lastInputPointerAt = 0;
        lastInputPointerTarget = null;
        cancelPendingEnter();
        userInteracted = false;
        endCommandFocus();
      };
      document.addEventListener('pointerdown', markInteraction, true);
      document.addEventListener('keydown', markInteraction, true);
      track(() => document.removeEventListener('pointerdown', markInteraction, true));
      track(() => document.removeEventListener('keydown', markInteraction, true));
      const closeIdleComposerFocus = () => {
        if (!coarsePointer() || userInteracted || commandFocusActive) return;
        const active = document.activeElement;
        // The host deliberately focuses the non-editable composer card on
        // mobile after a run; that does not raise the IME and should stay.
        if (active && active.closest && active.closest('[data-composer-input]')) {
          try { active.blur(); } catch (error) { /* ignore */ }
        }
      };
      const stopCommandFocusWatch = () => {
        commandFocusActive = false;
        commandPickPending = false;
        if (commandFocusTimer) window.clearTimeout(commandFocusTimer);
        commandFocusTimer = 0;
      };
      const endCommandFocus = () => {
        if (!commandFocusActive) return;
        stopCommandFocusWatch();
        userInteracted = false;
        closeIdleComposerFocus();
      };
      const commandMenuOpen = () => {
        let nodes = [];
        try { nodes = [...document.querySelectorAll('[role="listbox"]')]; } catch (error) { return false; }
        return nodes.some((node) => {
          if (!node.isConnected) return false;
          const rects = node.getClientRects?.();
          if (rects && rects.length === 0) return false;
          const style = typeof getComputedStyle === 'function' ? getComputedStyle(node) : null;
          return !style || (style.display !== 'none' && style.visibility !== 'hidden');
        });
      };
      const beginCommandFocus = (anchor) => {
        endCommandFocus();
        commandFocusActive = true;
        commandPickPending = false;
        userInteracted = false;
        // The native command launcher focuses the editor before opening its
        // combobox. Allow only that scoped focus; some host builds do not
        // mirror aria-expanded onto the launcher, so the visible listbox is
        // the authoritative close signal.
        const check = () => {
          commandFocusTimer = 0;
          if (!commandFocusActive) return;
          const anchorOpen = anchor && anchor.isConnected && anchor.getAttribute('aria-expanded') === 'true';
          if (anchorOpen || commandMenuOpen()) {
            commandFocusTimer = window.setTimeout(check, 250);
            return;
          }
          if (commandPickPending) {
            stopCommandFocusWatch();
            userInteracted = true;
            return;
          }
          endCommandFocus();
        };
        commandFocusTimer = window.setTimeout(check, 250);
      };
      track(() => { cancelPendingEnter(); stopCommandFocusWatch(); });
      // Entering a conversation (or switching one) must not pop the IME: the
      // host focuses the composer on mount, which on touch raises the
      // keyboard. `userInteracted` is reset on every session switch, so the
      // same guard that protects the hero also covers existing conversations;
      // a real tap on the editor marks the interaction first and keeps it open.
      const composerFocusGuard = (event) => {
        const target = event.target;
        if (!target || !target.closest || !target.closest('[data-composer-input]')) return;
        if (userInteracted || commandFocusActive) return;
        window.setTimeout(() => { if (!userInteracted && !commandFocusActive) closeIdleComposerFocus(); }, 0);
      };
      const releaseComposerFocus = (event) => {
        const target = event.target;
        if (target && target.closest && target.closest('[data-composer-input]')) userInteracted = false;
      };
      document.addEventListener('focusin', composerFocusGuard, true);
      document.addEventListener('focusout', releaseComposerFocus, true);
      track(() => document.removeEventListener('focusin', composerFocusGuard, true));
      track(() => document.removeEventListener('focusout', releaseComposerFocus, true));
      const suppressFocusAfterSend = () => {
        cancelPendingEnter();
        endCommandFocus();
        if (!coarsePointer()) return;
        userInteracted = false;
        closeIdleComposerFocus();
      };
      const afterSendClick = (event) => {
        const target = event.target;
        if (!target || !target.closest || !target.closest(`${hostSelector('GRgSLq_primary')}, .fairy-send`)) return;
        suppressFocusAfterSend();
        // While a turn runs the primary is STOP, so a click is not a send.
        if (typeof queueRecallProbe === 'function'
          && (typeof ROOT === 'undefined' || !ROOT.hasAttribute('data-fairy-running'))) queueRecallProbe();
      };
      const afterSendKey = (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
        const target = event.target;
        const input = target && target.closest ? target.closest('[data-composer-input]') : null;
        if (!input) return;
        const text = composerInputText(input);
        if (!text.trim()) return;
        if (typeof queueRecallProbe === 'function') queueRecallProbe();
        // Enter may mean "newline" (host setting / command menu), not submit.
        // A real send awaits nextPaint + Host acceptance before clearing the
        // draft, so watch for either the native sending state or the committed
        // clear. A new pointer gesture cancels this probe and keeps the IME.
        cancelPendingEnter();
        const seq = ++pendingEnterSeq;
        const started = Date.now();
        const check = () => {
          pendingEnterTimer = 0;
          if (seq !== pendingEnterSeq || !input.isConnected) return;
          const next = composerInputText(input);
          const card = input.closest('[data-composer-card]');
          const sending = card && card.querySelector(`${hostSelector('GRgSLq_primary')}[data-sending], ${hostSelector('GRgSLq_primary')}[aria-busy="true"]`);
          if (!next.trim() || sending) {
            suppressFocusAfterSend();
            cancelPendingEnter();
            return;
          }
          if (Date.now() - started < 15000) pendingEnterTimer = window.setTimeout(check, 50);
          else cancelPendingEnter();
        };
        pendingEnterTimer = window.setTimeout(check, 50);
      };
      document.addEventListener('click', afterSendClick, true);
      document.addEventListener('keydown', afterSendKey, true);
      track(() => document.removeEventListener('click', afterSendClick, true));
      track(() => document.removeEventListener('keydown', afterSendKey, true));

      // Decorated rows must not steal focus into the composer (on touch this
      // pops the IME before the native menu opens).
      const preventWingFocus = (event) => {
        const target = event.target && event.target.closest
          ? event.target.closest('.fairy-wing-l, .fairy-wing-r, .fairy-chip, .fairy-wrow-model, .fairy-wrow-think, .fairy-balance-action, .fairy-wave, .fairy-slider')
          : null;
        if (!target) return;
        if (event.target.closest && event.target.closest('[data-composer-input]')) return;
        // Keep the native composer from focusing the input on touch, but let
        // the tap's click reach the chip (preventDefault would swallow it).
        event.stopPropagation();
      };
      document.addEventListener('mousedown', preventWingFocus, true);
      document.addEventListener('touchstart', preventWingFocus, { capture: true, passive: true });
      track(() => document.removeEventListener('mousedown', preventWingFocus, true));
      track(() => document.removeEventListener('touchstart', preventWingFocus, { capture: true }));

      // stylesheet ────────────────────────────────────────────────────────
      // The host serves the sheet from <head> (id fairy-early-css) so the
      // kernel boot page already paints in Fairy colours. The bundle carries
      // no second copy: the sheet used to be inlined here as well, so every
      // cold load downloaded and parsed the same ~200 KB twice. When the
      // host's ?v= differs from this build's content hash
      // (a2b7ce134c70) the URL is repointed at the current rev instead —
      // same route, new immutable key — and a missing sheet is fetched from
      // that same route, so there is exactly one source of Fairy CSS.
      const cssRev = 'a2b7ce134c70';
      const sheetHref = '/fairy-skin/early.css?v=' + cssRev;
      let earlySheet = document.getElementById('fairy-early-css');
      let earlyRev = '';
      try { earlyRev = new URL(earlySheet.href, location.href).searchParams.get('v') || ''; } catch (error) { earlyRev = ''; }
      if (!earlySheet) {
        earlySheet = document.createElement('link');
        earlySheet.id = 'fairy-early-css';
        earlySheet.rel = 'stylesheet';
        earlySheet.href = sheetHref;
        document.head.appendChild(earlySheet);
        track(() => { if (earlySheet && earlySheet.parentNode) earlySheet.parentNode.removeChild(earlySheet); });
      } else if (earlyRev !== cssRev) {
        earlySheet.href = sheetHref;
      }
      ROOT.setAttribute('data-fairy-boot', earlyRev === cssRev ? 'early' : 'client');

      // The effect half of the sheet (animations, transitions, compositing) is
      // its own immutable resource. The head script fetches it only for the
      // full-effects tier; this keeps a runtime tier change (or a missing head
      // link after HMR) in step, so low power never downloads or matches it.
      // The sheet and the interactive runtime are one on-demand pack: neither
      // is requested before the boot mark, and switching to low tears both
      // down. Once the script has run, the global is kept so a later switch
      // back to full reuses it; a low-tier visit never fetches either.
      const fxRev = '8fdae0772701';
      const fxHref = '/fairy-skin/early-fx.css?v=' + fxRev;
      const fxJsRev = '15be13f33361';
      const fxJsHref = '/fairy-skin/fx.js?v=' + fxJsRev;
      const fxSendSelector = hostSelector('GRgSLq_primary') + ',' + hostSelector('uV2eYG_primary');
      // Parsed once: syncFxSheet runs on every values frame and the href only
      // changes when a new build ships.
      let fxSheetRev = '';
      let fxCssReady = false;
      let fxJsState = 'idle';
      let fxActive = false;
      let fxStatus = '';
      const setFxStatus = (state) => {
        if (state === fxStatus) return;
        fxStatus = state;
        ROOT.setAttribute('data-fairy-fx-pkg', state);
        try { window.dispatchEvent(new Event('fairy-fx-status')); } catch (error) { /* ignore */ }
      };
      const deactivateFx = () => {
        if (!fxActive) return;
        fxActive = false;
        try { window.__fairyHighFx?.deactivate?.(); } catch (error) { console.warn('[fairy-skin] high effects teardown failed', error); }
      };
      const fxRuntimeReady = () => Boolean(window.__fairyHighFx && typeof window.__fairyHighFx.activate === 'function');
      const tryActivateFx = () => {
        if (fxActive) return;
        if (ROOT.getAttribute('data-fairy-fx') !== 'full') return;
        if (ROOT.getAttribute('data-fairy-perf') !== 'ready') return;
        if (!fxCssReady || fxJsState !== 'ready') return;
        if (!fxRuntimeReady()) { setFxStatus('error'); return; }
        try {
          window.__fairyHighFx.activate({ sendSelector: fxSendSelector });
          fxActive = true;
          setFxStatus('ready');
        } catch (error) {
          console.warn('[fairy-skin] high effects activation failed', error);
          setFxStatus('error');
        }
      };
      const hookFxSheet = (sheet) => {
        sheet.onload = () => { fxCssReady = true; tryActivateFx(); };
        sheet.onerror = () => { if (ROOT.getAttribute('data-fairy-fx') === 'full') setFxStatus('error'); };
      };
      const ensureFxSheet = () => {
        let sheet = document.getElementById('fairy-early-fx');
        if (!sheet) {
          sheet = document.createElement('link');
          sheet.id = 'fairy-early-fx';
          sheet.rel = 'stylesheet';
          sheet.href = fxHref;
          fxSheetRev = fxRev;
          fxCssReady = false;
          hookFxSheet(sheet);
          document.head.appendChild(sheet);
          return;
        }
        if (!fxSheetRev) {
          try { fxSheetRev = new URL(sheet.href, location.href).searchParams.get('v') || ''; } catch (error) { fxSheetRev = ''; }
        }
        if (fxSheetRev !== fxRev) {
          fxSheetRev = fxRev;
          fxCssReady = false;
          hookFxSheet(sheet);
          sheet.href = fxHref;
          return;
        }
        if (sheet.sheet) { fxCssReady = true; return; }
        if (!sheet.onload) hookFxSheet(sheet);
      };
      const ensureFxScript = () => {
        if (fxRuntimeReady()) { fxJsState = 'ready'; return; }
        if (fxJsState === 'loading') return;
        // A failed load stays failed until the retry affordance resets it;
        // every values pass calls syncFxSheet, so retrying here would hammer
        // the broken URL.
        if (fxJsState === 'error') return;
        let script = document.getElementById('fairy-high-fx');
        if (script) {
          let sameRev = false;
          try { sameRev = new URL(script.src, location.href).searchParams.get('v') === fxJsRev; } catch (error) { sameRev = false; }
          if (sameRev) { fxJsState = 'loading'; return; }
          script.remove();
        }
        script = document.createElement('script');
        script.id = 'fairy-high-fx';
        script.src = fxJsHref;
        script.async = true;
        script.addEventListener('load', () => {
          if (script.dataset.settled) return;
          script.dataset.settled = '1';
          if (fxRuntimeReady()) { fxJsState = 'ready'; tryActivateFx(); }
          else { fxJsState = 'error'; setFxStatus('error'); }
        });
        script.addEventListener('error', () => {
          if (script.dataset.settled) return;
          script.dataset.settled = '1';
          script.remove();
          fxJsState = 'error';
          setFxStatus('error');
        });
        fxJsState = 'loading';
        if (fxStatus !== 'error') setFxStatus('loading');
        document.head.appendChild(script);
      };
      const syncFxSheet = (level) => {
        if (level !== 'full') {
          const sheet = document.getElementById('fairy-early-fx');
          if (sheet) { sheet.onload = null; sheet.onerror = null; sheet.remove(); }
          const script = document.getElementById('fairy-high-fx');
          if (script) script.remove();
          fxSheetRev = '';
          fxCssReady = false;
          deactivateFx();
          // A switched-off load must never leave the state machine stuck on
          // 'loading' (the tag was removed, so its load event may never fire).
          fxJsState = fxRuntimeReady() ? 'ready' : 'idle';
          setFxStatus('off');
          return;
        }
        if (fxActive) return;
        // The pack is not needed for the first paint: wait until the boot mark
        // is released so its rules and runtime do not take part in early style
        // recalculation. Older hosts may have preloaded the sheet; it is
        // reused once ready.
        if (ROOT.getAttribute('data-fairy-perf') !== 'ready') return;
        ensureFxSheet();
        if (fxJsState !== 'ready') ensureFxScript();
        tryActivateFx();
      };
      const retryFx = () => {
        if (ROOT.getAttribute('data-fairy-fx') !== 'full') return;
        const script = document.getElementById('fairy-high-fx');
        if (script) script.remove();
        if (!fxRuntimeReady()) fxJsState = 'idle';
        const sheet = document.getElementById('fairy-early-fx');
        if (sheet) { sheet.onload = null; sheet.onerror = null; sheet.remove(); }
        fxSheetRev = '';
        fxCssReady = false;
        fxStatus = '';
        setFxStatus('loading');
        syncFxSheet('full');
      };
      window.__fairyRetryFx = retryFx;
      track(() => {
        if (window.__fairyRetryFx === retryFx) delete window.__fairyRetryFx;
        deactivateFx();
        const sheet = document.getElementById('fairy-early-fx');
        if (sheet) { sheet.onload = null; sheet.onerror = null; sheet.remove(); }
        const script = document.getElementById('fairy-high-fx');
        if (script) script.remove();
      });

      // ambient paint layer ───────────────────────────────────────────────
      const bg = document.createElement('div');
      bg.id = 'fairy-bg';
      bg.setAttribute('aria-hidden', 'true');
      // The aurora layer only animates in the full-effects tier; it is inert
      // (display:none) otherwise, so low power pays neither paint nor layout.
      bg.innerHTML = '<div class="fairy-fx-aurora"></div><div class="fairy-fx-grid"></div><div class="fairy-fx-grain"></div>';
      document.body.insertBefore(bg, document.body.firstChild);
      track(() => bg.remove());

      // Mark the moment wall-clock paint work is over. requestIdleCallback is
      // available in the DSH web shell; fall back to a short timeout.
      let onBootReady = null;
      const markReady = () => {
        if (ROOT.getAttribute('data-fairy-perf') === 'ready') return;
        ROOT.setAttribute('data-fairy-perf', 'ready');
        bootMarks.ready = Math.round(performance.now());
        syncFxSheet(ROOT.getAttribute('data-fairy-fx') === 'full' ? 'full' : 'low');
        if (typeof restartBlink === 'function') restartBlink();
        if (onBootReady) onBootReady();
      };
      const readyFallback = window.setTimeout(markReady, 1400);
      track(() => window.clearTimeout(readyFallback));
      // The host early.css hides [data-composer-card] until data-fairy-ready
      // is set. That gate used to be a single 1.2 s one-shot: on a slow cold
      // load, a session restore, or a phone that mounts the chat panel later
      // than 1.2 s, no card existed at the moment of the check, the attribute
      // was never set, and the whole composer — text field and native STOP
      // button — stayed invisible for the rest of the session ("输入框丢失").
      // Reveal must be idempotent and event-driven, phrased as "set once the
      // card exists", never "set if the card exists right now".
      const revealGate = () => {
        if (ROOT.hasAttribute('data-fairy-ready')) return true;
        // Wait for the decorated card, not just the Host's: the wings, phone
        // rows and compact composition are already in place by then, so the
        // first visible frame is the final one.
        if (!document.querySelector('[data-fairy-composer]')) return false;
        ROOT.setAttribute('data-fairy-ready', 'watchdog');
        return true;
      };
      // One immediate check catches a card that mounted before this observer;
      // the observer catches every later mount, so no polling is needed.
      revealGate();
      // Safety net only: if decoration keeps throwing, a mounted card must not
      // stay hidden behind the gate. Long enough to never race a normal load.
      const gateWatchdog = window.setTimeout(() => {
        if (!ROOT.hasAttribute('data-fairy-ready') && document.querySelector('[data-composer-card]')) {
          ROOT.setAttribute('data-fairy-ready', 'watchdog');
        }
      }, 4000);
      track(() => window.clearTimeout(gateWatchdog));
      let gateObserver = null;
      let gateObserverStop = 0;
      const dropGateObserver = () => {
        if (gateObserver) { gateObserver.disconnect(); gateObserver = null; }
        window.clearTimeout(gateObserverStop);
      };
      if (typeof MutationObserver === 'function') {
        gateObserver = new MutationObserver(() => { if (revealGate()) dropGateObserver(); });
        gateObserver.observe(document.body, { childList: true, subtree: true });
        gateObserverStop = window.setTimeout(dropGateObserver, 30000);
        track(dropGateObserver);
      }
      // Mermaid renders a static SVG; make flowcharts operable in place
      // (drag/zoom/focus) without patching the hash-locked GenUI bundle.
      try {
        track(installDiagramInteractivity());
      } catch (error) {
        console.warn('[fairy-skin] diagram interactivity failed', error);
      }
      if (typeof window.requestIdleCallback === 'function') {
        const idle = window.requestIdleCallback(markReady, { timeout: 1200 });
        track(() => { try { window.cancelIdleCallback(idle); } catch (error) { /* ignore */ } });
      }

      // slot registrations ────────────────────────────────────────────────
      if (ctx && ctx.slots) {
        const slots = ctx.slots;
        const register = (name, component, options) => {
          try {
            const dispose = slots.inject(name, () => slots.register({ name, priority: -1, ...(options || {}) }, component));
            track(dispose);
          } catch (error) {
            console.warn('[fairy-skin] slot registration failed', name, error);
          }
        };
        // One helper per sidebar page: the shared glyph, the entry order and
        // the main-slot page key all come from the same record, so the two
        // entries can no longer drift.
        const registerPanelEntry = ({ id, label, order, icon, page }) => {
          register('sidebar.panellist', (props) => h(FairyNavIcon, { kind: icon, size: props && props.size }),
            { id, order, label: () => label });
          if (page) register('main', page, { key: id });
        };
        register('sidebar.brand.mark', FairyBrandEye);
        register('sidebar.brand.name', FairyBrandName);
        register('conversation.hero.brand.mark', FairyHero);
        register('sidebar.footer.action', FairyFooterBalanceAction, { id: 'fairy-footer', order: 29 });
        registerPanelEntry({ id: 'session-manager', label: '会话与工作区', order: 24, icon: 'sessions', page: FairySessionManagerPage });
        registerPanelEntry({ id: 'fairy-todos', label: '待办', order: 26, icon: 'todos', page: FairyTodoPage });
        register('settings.section', FairySettingsCard, { id: 'fairy', order: 24, label: () => 'Fairy' });

        // Right-sidebar map tab. Registered through optional injection so a
        // client without the right sidebar keeps every other Fairy feature.
        // The conversation map card's 「侧栏」 button opens this kind, and the
        // right sidebar's guide lists it directly.
        try {
          if (typeof ctx.inject === 'function') {
            const stopInject = ctx.inject(['sidebarRightTabs', 'sidebarRight'], (scope) => {
              try {
                fairySidebarRight = scope.sidebarRight || null;
                const tabs = scope.sidebarRightTabs;
                if (tabs && typeof tabs.register === 'function') {
                  track(tabs.register({
                    id: FAIRY_MAP_TAB_ID,
                    kind: FAIRY_MAP_TAB_KIND,
                    keepMounted: true,
                    title: () => '地图',
                    guide: [{
                      id: 'fairy-map',
                      order: 30,
                      title: () => '地图',
                      description: () => '搜索地点、规划路线、切换底图',
                      icon: (props) => h(FairyNavIcon, { kind: 'map', size: props && props.size }),
                    }],
                  }));
                }
                if (scope.slots && typeof scope.slots.register === 'function') {
                  track(scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
                    name: 'sidebar.right.pane.tab',
                    key: FAIRY_MAP_TAB_ID,
                  }, FairyMapTabBody)));
                }
              } catch (error) {
                console.warn('[fairy-skin] sidebar map tab registration failed', error);
              }
            });
            if (typeof stopInject === 'function') track(stopInject);
          }
        } catch (error) {
          console.warn('[fairy-skin] sidebar map tab injection failed', error);
        }
      }

      // OAuth returns to /ds/, not necessarily to the todo page. Consume the
      // result globally, then open 待办 when its sidebar button finishes
      // mounting so the user sees the sync outcome instead of a silent home.
      const feishuResult = new URLSearchParams(window.location.search).get('feishu');
      if (feishuResult) {
        const params = new URLSearchParams(window.location.search);
        const reason = params.get('reason') || '';
        params.delete('feishu');
        params.delete('reason');
        const query = params.toString();
        window.history.replaceState(null, '', window.location.pathname + (query ? '?' + query : '') + window.location.hash);
        notifyFairy(feishuResult === 'calendar-authorized' ? '飞书日历已授权并同步' : reason || '飞书日历授权失败');
        let tries = 0;
        const openTodos = () => {
          const button = [...document.querySelectorAll(`${hostSelector('wtg9ga_panelEntry')} button`)]
            .find((node) => node.getAttribute('aria-label') === '待办');
          if (!button) return false;
          button.click();
          return true;
        };
        if (!openTodos()) {
          const timer = window.setInterval(() => {
            if (openTodos() || ++tries >= 24) window.clearInterval(timer);
          }, 250);
          track(() => window.clearInterval(timer));
        }
      }

      // The session/workspace manager client is vendored but loaded lazily
      // from the host route below. This keeps the skin bundle small and makes
      // the first paint faster; low-motion users only pay for it when they
      // actually open the manager.
      let smLoading = null;
      let smDisposed = false;
      let smManager = null;
      let smScript = null;
      let finishSmLoad = null;
      const ensureSessionManager = () => {
        if (smDisposed) return Promise.resolve(false);
        if (smManager && window.__fairySessionManager === smManager) return Promise.resolve(true);
        if (smLoading) return smLoading;
        smLoading = new Promise((resolve) => {
          finishSmLoad = resolve;
          const materialize = () => {
            if (smDisposed) { resolve(false); return; }
            try {
              const factory = window.__fairySessionManagerFactory;
              if (typeof factory !== 'function') throw new Error('session manager factory missing');
              // ui-primitives is a regular client module row, so the manager's
              // own require resolves like every other shared module.
              const manager = factory(require);
              smManager = manager;
              window.__fairySessionManager = manager;
              if (manager && typeof manager.apply === 'function') {
                // The manager declares inject: [slots, sessions, workspaces,
                // locale, uiWorkspace]. Applying it on our own ctx throws
                // "cannot get property locale without inject" — Cordis only
                // exposes injected services to an active fiber. Give it a
                // child fiber with exactly the services it declares.
                const child = ctx.plugin({
                  name: 'fairy-session-manager-client',
                  inject: Array.isArray(manager.inject) ? manager.inject : [],
                  apply(scope) { manager.apply(scope); },
                });
                if (child && typeof child.dispose === 'function') track(() => child.dispose());
              }
              window.__fairySessionManagerLoaded = true;
              resolve(true);
            } catch (error) {
              console.warn('[fairy-skin] session manager client failed', error);
              resolve(false);
            }
          };
          // The factory is stateless code; an HMR generation can reuse it,
          // but must create its own manager child fiber and exported record.
          if (typeof window.__fairySessionManagerFactory === 'function') { materialize(); return; }
          const script = document.createElement('script');
          smScript = script;
          script.src = '/fairy-skin/session-manager-client.js?v=0.7.5-fairy.3-2c1a4dcd277b';
          script.async = true;
          const dropScript = () => { if (smScript === script) smScript = null; script.remove(); };
          script.onload = () => { dropScript(); materialize(); };
          script.onerror = () => { dropScript(); resolve(false); };
          document.head.appendChild(script);
        }).finally(() => { smLoading = null; finishSmLoad = null; });
        return smLoading;
      };
      window.__fairyEnsureSessionManager = ensureSessionManager;
      track(() => {
        smDisposed = true;
        finishSmLoad?.(false);
        if (smScript) { smScript.onload = null; smScript.onerror = null; smScript.remove(); }
        if (window.__fairyEnsureSessionManager === ensureSessionManager) delete window.__fairyEnsureSessionManager;
        if (smManager && window.__fairySessionManager === smManager) {
          delete window.__fairySessionManager;
          delete window.__fairySessionManagerLoaded;
        }
      });
      // No idle prefetch of the 417KB manager chunk: it loads only when the
      // manager page opens, so a homepage visit pays neither the download and
      // parse nor its background update-check requests.

      // theme + motion state ──────────────────────────────────────────────
      const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
      const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const saveData = () => Boolean(navigator.connection && navigator.connection.saveData);
      const syncTheme = () => {
        // The official ThemePresenter owns the palette: it writes
        // `html { color-scheme }` and `body[data-ds-dark-theme]`. Ask that
        // authority first (service snapshot, then its DOM projection) and only
        // fall back to the media query while it has not run yet — never infer
        // light from an attribute the presenter does not set.
        let scheme = null;
        try {
          const theme = ctx.get('theme');
          const snapshot = theme && typeof theme.getTheme === 'function' ? theme.getTheme() : null;
          const active = snapshot && snapshot.active;
          if (active && (active.colorScheme === 'dark' || active.colorScheme === 'light')) scheme = active.colorScheme;
        } catch (error) { /* theme service absent: use the DOM projection */ }
        if (!scheme) {
          const inline = document.documentElement.style.colorScheme;
          if (inline === 'dark' || inline === 'light') scheme = inline;
          else if (document.body.hasAttribute('data-ds-dark-theme')) scheme = 'dark';
        }
        const dark = scheme ? scheme === 'dark' : darkMq.matches;
        setAttrIf(ROOT, 'data-fairy-theme', dark ? 'dark' : 'light');
        const pref = fairySettings.motion;
        const weak = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
        // Automated/headless pages do not need decorative paint. Keeping them
        // on full effects makes leaked Playwright tabs burn CPU and GPU even
        // while the user works in another tab.
        const automated = navigator.webdriver === true;
        const low = pref === 'low' ? true : pref === 'full' ? false : (motionMq.matches || saveData() || weak || automated);
        const nextFx = low ? 'low' : 'full';
        const prevFx = ROOT.getAttribute('data-fairy-fx');
        setAttrIf(ROOT, 'data-fairy-fx', nextFx);
        syncFxSheet(nextFx);
        if (prevFx !== nextFx && typeof onFxChange === 'function') onFxChange(nextFx);
      };
      // Assigned once the effects wiring exists (the function is hoisted but
      // its dependencies are not); syncTheme may run before that on boot.
      let onFxChange = null;
      const syncHidden = () => {
        toggleAttrIf(ROOT, 'data-fairy-hidden', document.hidden);
      };
      const onVisibility = () => {
        syncHidden();
        if (document.hidden) { if (typeof stopBlink === 'function') stopBlink(); }
        else { queueValues(); if (typeof restartBlink === 'function') restartBlink(); }
      };
      syncTheme(); syncHidden();
      document.addEventListener('visibilitychange', onVisibility);
      track(() => document.removeEventListener('visibilitychange', onVisibility));
      const onMq = () => syncTheme();
      if (darkMq.addEventListener) { darkMq.addEventListener('change', onMq); track(() => darkMq.removeEventListener('change', onMq)); }
      if (motionMq.addEventListener) { motionMq.addEventListener('change', onMq); track(() => motionMq.removeEventListener('change', onMq)); }
      // Official palette changes (light/dark switch, theme swap) arrive on this
      // event; listening to it instead of polling the DOM keeps one authority.
      try {
        const offTheme = ctx.on('theme/change', () => syncTheme());
        if (typeof offTheme === 'function') track(offTheme);
      } catch (error) { /* theme service absent: DOM projection still drives syncTheme */ }

      // markup helpers ────────────────────────────────────────────────────
      // `make` is defined at module scope so both the settings card and
      // apply(ctx) share one DOM builder.
      const SVG_NS = 'http://www.w3.org/2000/svg';
      const icon = (path, viewBox) => {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', viewBox || '0 0 16 16');
        svg.setAttribute('aria-hidden', 'true');
        for (const d of Array.isArray(path) ? path : [path]) {
          const p = document.createElementNS(SVG_NS, 'path');
          p.setAttribute('d', d);
          svg.appendChild(p);
        }
        return svg;
      };
      // Phone rows: one geometry, written inline from the sheet's tokens.
      // The phone composition has two control rows. A host shell — the Android
      // wrapper in particular — can restyle native <button> elements behind our
      // back: Material touch targets lift every button to 40px while the
      // div-based chip row keeps the sheet's 28px, so row 2 reads taller than
      // row 1 no matter what the stylesheet says. Both rows therefore carry the
      // same geometry as inline !important declarations, which no stylesheet —
      // ours or the shell's — can outrank. The numbers come from the tokens on
      // <html>, read on every call so the sheet stays their only definition; the
      // fallbacks only apply before the skin's stylesheet has landed.
      const phoneRecipe = () => {
        const style = getComputedStyle(document.documentElement);
        const token = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
        const px = (name, fallback) => {
          const value = parseFloat(token(name, ''));
          return Number.isFinite(value) ? value : fallback;
        };
        const height = px('--fairy-chip-h', 28);
        const padTop = px('--fairy-row-pad-top', 6);
        return {
          height,
          padTop,
          total: height + padTop,
          font: token('--fairy-chip-font', '11px'),
          radius: px('--fairy-chip-radius', 7),
          padX: px('--fairy-chip-pad-x', 8),
        };
      };
      const lockPhoneControl = (node, recipe, square) => {
        if (!node || !node.style) return;
        const set = (prop, value) => node.style.setProperty(prop, value, 'important');
        set('height', recipe.height + 'px');
        set('min-height', recipe.height + 'px');
        set('max-height', recipe.height + 'px');
        set('box-sizing', 'border-box');
        set('font-size', recipe.font);
        set('line-height', '1');
        set('border-radius', recipe.radius + 'px');
        set('padding', square ? '0' : '0 ' + recipe.padX + 'px');
        if (square) {
          set('width', recipe.height + 'px');
          set('min-width', recipe.height + 'px');
          set('flex', '0 0 ' + recipe.height + 'px');
        }
        const iconSize = node.classList.contains('fairy-mobile-upload') ? 14 : 10;
        for (const svg of node.querySelectorAll('svg')) {
          svg.style.setProperty('width', iconSize + 'px', 'important');
          svg.style.setProperty('height', iconSize + 'px', 'important');
        }
      };
      const lockPhoneRows = (chips, row) => {
        const recipe = phoneRecipe();
        for (const shell of [chips, row]) {
          for (const prop of ['height', 'min-height', 'max-height']) {
            shell.style.setProperty(prop, recipe.total + 'px', 'important');
          }
          shell.style.setProperty('box-sizing', 'border-box', 'important');
          shell.style.setProperty('align-items', 'center', 'important');
        }
        const pad = recipe.padTop + 'px ' + recipe.padX + 'px 0';
        chips.style.setProperty('padding', pad, 'important');
        row.style.setProperty('padding', pad, 'important');
        for (const chip of chips.children) lockPhoneControl(chip, recipe, false);
        for (const button of row.children) {
          const square = button.classList.contains('fairy-mobile-cmd') || button.classList.contains('fairy-mobile-upload');
          lockPhoneControl(button, recipe, square);
        }
      };
      const workspaceTrigger = () => document.querySelector(`${hostSelector('an3WzG_heroWorkspaceRow')} button${hostSelector('WOwLGG_workspace')}`) || document.querySelector(`button${hostSelector('WOwLGG_workspace')}`) || null;
      const FOLDER = 'M1.8 4.2A1.2 1.2 0 0 1 3 3h3l1.4 1.6H13a1.2 1.2 0 0 1 1.2 1.2v6A1.2 1.2 0 0 1 13 13H3a1.2 1.2 0 0 1-1.2-1.2z';
      const CHEVRON = 'M4.5 6.2 8 9.7l3.5-3.5';
      const MODE_ICON = 'M3.2 4.4h9.6M3.2 8h9.6M3.2 11.6h6';
      const activate = (node, fn) => {
        node.setAttribute('role', 'button');
        node.setAttribute('tabindex', '0');
        node.addEventListener('click', (event) => {
          if (event && event.preventDefault) event.preventDefault();
          if (event && event.stopPropagation) event.stopPropagation();
          fn(event);
        });
        node.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fn(); }
        });
      };
      // 附件、命令 都不得为了完成动作去聚焦输入框：聚焦会呼出输入法，
      // 正是这两个快捷入口要避免的。需要原生 "+" 菜单时只在编辑器已经
      // 聚焦的情况下复用它，绝不主动抢焦点。
      const composerFocused = (card) => {
        const active = document.activeElement;
        if (!active || !active.closest) return false;
        const input = active.closest('[data-composer-input]');
        return !!(input && (!card || card.contains(input)));
      };
      // A chip click moves focus to the chip itself before its click handler
      // runs, so read the editor's focus on pointerdown (before that default
      // action) and let the click consume the reading.
      let toolsPointerFocused = false;
      const armToolsFocus = (node, card) => node.addEventListener('pointerdown', () => {
        toolsPointerFocused = composerFocused(card);
      }, true);
      const takeToolsFocus = (card) => {
        const focused = toolsPointerFocused || composerFocused(card);
        toolsPointerFocused = false;
        return focused;
      };
      const openAttachmentPicker = (card) => {
        const input = card?.querySelector('input[type="file"]');
        if (input) { input.click(); return true; }
        // The "+" menu focuses the editor, so it is only a fallback while the
        // composer already owns focus; otherwise the file entry stays closed.
        if (!takeToolsFocus(card)) { showFairyToast('先点输入框，再添加文件'); return false; }
        const add = card?.querySelector(hostSelector('GRgSLq_add')) || document.querySelector(hostSelector('GRgSLq_add'));
        if (!add) return false;
        add.click();
        window.setTimeout(() => {
          const item = [...document.querySelectorAll('[role="menuitem"], button')]
            .find((node) => /^(File|添加文件|文件|Add file)(?:\s|$)/i.test((node.innerText || '').trim()));
          if (item) item.click();
        }, 150);
        return true;
      };
      const LABELS = {
        'Standard mode': '传统模式',
        'Legacy mode': '传统模式',
        'Agent mode': '智能体模式',
        'PTC mode': '智能体模式',
        'Chat mode': '聊天模式',
        'Creator mode': '创造模式',
        'Minimal mode': '极简模式',
        'Agent team': '智能体团队',
        'Full access': '完全访问',
        'Read Only': '只读',
        'Workspace Write': '工作区写入',
        'Default': '默认',
        'Max': '最高',
        'High': '高',
        'Medium': '中',
        'Low': '低',
        'Off': '关闭',
      };
      const displayLabel = (label) => LABELS[label] || label;
      // The agentPreset projection carries only the preset id; DSH's roster
      // names live in its own client. Cover the built-ins and let a custom
      // preset fall back to its id when no chip or header label is on screen.
      // DSH 0.4.x renamed the built-in labels: ptc is now Agent mode (智能体模式) and
      // standard is the legacy mode (传统模式). Keep the ids from the projection.
      const PRESET_NAMES = { standard: '传统模式', ptc: '智能体模式', chat: '聊天模式', cordis: '创造模式', minimal: '极简模式' };
      // Native menu anchoring — one path for all three host menus.
      // The host positions its workspace / permission portals with CSS anchor
      // positioning: the portal carries a `position-anchor` pointing at a hidden
      // trigger's dynamically generated `anchor-name`. We mirror that name onto
      // the visible chip (later in DOM, so it wins shared-name resolution) and
      // let the host layout place the menu. A one-shot pending anchor ensures
      // only the portal opened by this click can claim the chip.
      const anchorSupported = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
        && CSS.supports('anchor-name', '--fairy-probe');
      let nativeAnchorChip = null;
      let activeNativePortal = null;
      let pendingNativeMenu = null;
      let pendingNativeTimer = 0;
      let anchorWarned = false;
      const readAnchorName = (node) => {
        if (!node) return '';
        const inline = node.style && node.style.getPropertyValue ? node.style.getPropertyValue('anchor-name') : '';
        // Only pay for a computed-style read when the inline value is absent.
        const name = inline || (typeof getComputedStyle === 'function' ? (getComputedStyle(node).anchorName || '') : '');
        return name === 'none' ? '' : name;
      };
      const readPortalAnchor = (portal) => {
        if (!portal) return '';
        const inline = portal.style && portal.style.getPropertyValue ? portal.style.getPropertyValue('position-anchor') : '';
        const name = inline || (typeof getComputedStyle === 'function' ? (getComputedStyle(portal).positionAnchor || '') : '');
        return name === 'none' || name === 'normal' ? '' : name;
      };
      const readTriggerAnchor = (trigger) => {
        for (let node = trigger, depth = 0; node && depth < 8; node = node.parentElement, depth += 1) {
          const name = readAnchorName(node);
          if (name) return name;
          if (node.matches && node.matches('[data-composer-card], body')) break;
        }
        return '';
      };
      const clearActiveNativeAnchor = () => {
        if (nativeAnchorChip && nativeAnchorChip.isConnected) nativeAnchorChip.style.removeProperty('anchor-name');
        nativeAnchorChip = null;
        activeNativePortal = null;
      };
      const acceptNativePortal = (portal, pending) => {
        pendingNativeMenu = null;
        if (pendingNativeTimer) window.clearTimeout(pendingNativeTimer);
        pendingNativeTimer = 0;
        nativeAnchorChip = pending.chip;
        activeNativePortal = portal;
        return pending;
      };
      // Only the first portal opened by a Fairy chip may consume the pending
      // anchor. When the host exposes anchor names, also require the portal's
      // position-anchor to equal the clicked trigger's anchor-name; this keeps
      // unrelated body portals (TaskMenu, plugin menus) on their own anchors.
      const claimNativePortal = (portal, onAccept) => {
        const pending = pendingNativeMenu;
        if (!pending || Date.now() > pending.expiresAt) { pendingNativeMenu = null; return null; }
        const portalName = readPortalAnchor(portal);
        const triggerName = readTriggerAnchor(pending.trigger);
        const accept = () => {
          acceptNativePortal(portal, pending);
          onAccept(portal, pending);
          return pending;
        };
        if (portalName && triggerName) return portalName === triggerName ? accept() : null;
        // The host may set the trigger name in a passive effect after the
        // portal mounts. The pending anchor is already one-shot and tied to
        // this click, so place immediately rather than showing one wrong frame.
        return accept();
      };
      const clearRemovedNativePortal = (records) => {
        if (!activeNativePortal) return;
        for (const record of records) {
          for (const node of record.removedNodes) {
            if (node === activeNativePortal || (node.contains && node.contains(activeNativePortal))) {
              clearActiveNativeAnchor();
              return;
            }
          }
        }
      };
      const cancelPendingNativeMenu = () => {
        pendingNativeMenu = null;
        if (pendingNativeTimer) window.clearTimeout(pendingNativeTimer);
        pendingNativeTimer = 0;
      };
      document.addEventListener('pointerdown', cancelPendingNativeMenu, true);
      document.addEventListener('keydown', cancelPendingNativeMenu, true);
      track(() => {
        document.removeEventListener('pointerdown', cancelPendingNativeMenu, true);
        document.removeEventListener('keydown', cancelPendingNativeMenu, true);
        cancelPendingNativeMenu();
        clearActiveNativeAnchor();
      });
      // The portal is identified by the job it does, not by its class name:
      // the host marks it with an inline `position-anchor` aimed at the trigger
      // it belongs to. CSS-module names are rehashed every host build, and a
      // searchable menu (the workspace picker) renders without `role="menu"`,
      // so the old `_surface_` / role probe missed exactly that portal and left
      // it anchored to the host's own hidden trigger.
      const portalWithAnchor = (node) => (node && node.nodeType === 1 && node.style
        && readPortalAnchor(node).indexOf('--dsh-menu-trigger-') === 0 ? node : null);
      const isMenuPortal = (node) => portalWithAnchor(node) !== null;
      const applyNativeAnchor = (portal, pending) => {
        if (!pending || !pending.chip || !pending.chip.isConnected || !isMenuPortal(portal)) return;
        const name = readPortalAnchor(portal);
        if (name && pending.chip.style.getPropertyValue('anchor-name') !== name) {
          pending.chip.style.setProperty('anchor-name', name, 'important');
        }
      };
      const portalInNodes = (nodes) => {
        for (const node of nodes) {
          if (node.nodeType !== 1) continue;
          const self = portalWithAnchor(node);
          if (self) return self;
          if (node.querySelector) {
            const found = portalWithAnchor(node.querySelector('[style*="position-anchor"]'));
            if (found) return found;
          }
        }
        return null;
      };
      const nativeAnchorObserver = anchorSupported && typeof MutationObserver === 'function'
        ? new MutationObserver((records) => {
            clearRemovedNativePortal(records);
            if (!pendingNativeMenu) return;
            for (const record of records) {
              const portal = portalInNodes(record.addedNodes);
              if (portal && claimNativePortal(portal, applyNativeAnchor)) return;
            }
          })
        : null;
      if (nativeAnchorObserver) {
        nativeAnchorObserver.observe(document.body, { childList: true, subtree: true });
        track(() => nativeAnchorObserver.disconnect());
      } else if (!anchorWarned) {
        anchorWarned = true;
        // Host browser without CSS anchor positioning: the native menu portal
        // is repositioned onto the chip by the fallback observer below; if that
        // cannot match the portal, the host's own placement is still the result
        // (never a broken coordinate guess).
        console.warn('[fairy-skin] CSS anchor positioning unavailable; using JS menu placement');
      }
      const openNativeMenu = (anchor, trigger, clickFn) => {
        clearActiveNativeAnchor();
        cancelPendingNativeMenu();
        pendingNativeMenu = anchor && trigger
          ? { chip: anchor, trigger, expiresAt: Date.now() + 1200 }
          : null;
        if (pendingNativeMenu) {
          pendingNativeTimer = window.setTimeout(cancelPendingNativeMenu, 1200);
        }
        clickFn(); // host mounts a fresh portal into body; only it may consume the pending anchor
      };
      // openWorkspaceMenu reports whether the host exposed a trigger at all;
      // the desktop row falls back to a static label when it did not.
      const openWorkspaceMenu = (anchor) => {
        const trigger = workspaceTrigger();
        if (!trigger) return false;
        openNativeMenu(anchor, trigger, () => trigger.click());
        return true;
      };
      const openModeMenu = (anchor) => {
        // DSH 0.4.1 moved the preset picker into the conversation header. The
        // old composer/hero seat no longer exists, so prefer the visible header
        // preset trigger and keep the legacy seats as a fallback for old hosts.
        const header = [...document.querySelectorAll('[data-slot="conversation.header"]')]
          .find((node) => !node.closest('[data-sidebar-chat]'))
          || document.querySelector('[data-slot="conversation.header"]');
        const headerTrigger = header?.querySelector(
          '[data-slot="conversation.session.header.actions"] [data-plugin="@deepseek-ai/dsh-client-ui-agent-preset"] .dscfja_label, ' +
          '[data-slot="conversation.session.header.actions"] .dscfja_label',
        ) || null;
        const seats = [...document.querySelectorAll(hostSelector('m2hUqa_seat'))];
        const trigger = headerTrigger
          || seats.find((node) => node.closest('[data-fairy-composer]'))
          || seats[0]
          || null;
        if (!trigger) return false;
        openNativeMenu(anchor, trigger, () => trigger.click());
        return true;
      };
      const openPermissionMenu = (anchor) => {
        const trigger = document.querySelector('[data-slot="conversation.input.permission"] button');
        if (!trigger) return false;
        openNativeMenu(anchor, trigger, () => trigger.click());
        return true;
      };

      // One placement routine for every fairy-owned popover: clamp the width,
      // prefer opening above the anchor, flip below when there is no room,
      // then clamp into the viewport. (The phone model picker used to anchor
      // to a hidden wing row and open 390px above the top edge.)
      const placeFloating = (pop, anchor, options) => {
        if (!pop || !pop.isConnected) return;
        const opts = options || {};
        const margin = 8;
        const rect = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
        const viewportWidth = window.innerWidth || 360;
        const viewportHeight = window.innerHeight || 640;
        const width = Math.min(opts.width || pop.offsetWidth || 240, viewportWidth - margin * 2);
        pop.style.width = Math.round(width) + 'px';
        pop.style.maxWidth = (viewportWidth - margin * 2) + 'px';
        pop.style.maxHeight = Math.max(140, Math.min(opts.maxHeight || (viewportHeight - margin * 2), viewportHeight - margin * 2)) + 'px';
        const safe = rect && rect.width
          ? rect
          : { left: viewportWidth - margin - 28, width: 28, top: viewportHeight - margin - 28, bottom: viewportHeight - margin, right: viewportWidth - margin };
        const height = Math.min(pop.offsetHeight || 0, viewportHeight - margin * 2);
        const above = safe.top - height - margin;
        const below = safe.bottom + margin;
        const top = above >= margin ? above : (below + height <= viewportHeight - margin ? below : margin);
        const left = Math.max(margin, Math.min(viewportWidth - width - margin, safe.left + safe.width / 2 - width / 2));
        pop.style.left = Math.round(left) + 'px';
        pop.style.top = Math.round(top) + 'px';
        pop.style.bottom = 'auto';
        pop.style.right = 'auto';
      };

      // WebView fallback for hosts without CSS anchor positioning: the host
      // mounts its workspace / permission portal at the hidden native trigger
      // instead of over the Fairy chip the user tapped. Reposition the freshly
      // mounted portal with the same routine our own popovers use. Only the
      // no-anchor branch installs this coordinate tracker; both branches share
      // the one-shot pending-anchor ownership check above.
      if (!anchorSupported && typeof MutationObserver === 'function') {
        // Same portal probe as the anchor branch: the host still writes
        // `position-anchor` even where the CSS cannot use it.
        const fallbackPortalIn = portalInNodes;
        const placeNativePortal = (portal, chip) => {
          if (!portal || !portal.isConnected || !chip || !chip.isConnected) return;
          placeFloating(portal, chip);
        };
        let lastPortal = null;
        let lastChip = null;
        let portalFrame = 0;
        let portalResizeObserver = null;
        const clearPortalTracking = () => {
          if (portalFrame) window.cancelAnimationFrame(portalFrame);
          portalFrame = 0;
          if (portalResizeObserver) portalResizeObserver.disconnect();
          portalResizeObserver = null;
          window.removeEventListener('resize', schedulePortalPlacement);
          if (window.visualViewport) {
            window.visualViewport.removeEventListener('resize', schedulePortalPlacement);
            window.visualViewport.removeEventListener('scroll', schedulePortalPlacement);
          }
        };
        const schedulePortalPlacement = () => {
          if (portalFrame) return;
          portalFrame = window.requestAnimationFrame(() => {
            portalFrame = 0;
            if (lastPortal && lastPortal.isConnected && lastChip && lastChip.isConnected) {
              placeNativePortal(lastPortal, lastChip);
            }
          });
        };
        const trackNativePortal = (portal, pending) => {
          const chip = pending && pending.chip;
          clearPortalTracking();
          lastPortal = portal;
          lastChip = chip;
          placeNativePortal(portal, chip);
          // Workspace items can arrive after the first paint. A one-shot rAF
          // only caught fonts; when the menu grew later it stayed anchored to
          // its old top and appeared far from the chip. Track size changes for
          // the whole open lifetime, plus viewport/anchor movement.
          if (typeof ResizeObserver === 'function') {
            portalResizeObserver = new ResizeObserver(schedulePortalPlacement);
            portalResizeObserver.observe(portal);
            if (chip) portalResizeObserver.observe(chip);
          }
          window.addEventListener('resize', schedulePortalPlacement, { passive: true });
          if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', schedulePortalPlacement);
            window.visualViewport.addEventListener('scroll', schedulePortalPlacement);
          }
          schedulePortalPlacement();
        };
        const fallbackObserver = new MutationObserver((records) => {
          clearRemovedNativePortal(records);
          for (const record of records) {
            for (const node of record.removedNodes) {
              if (lastPortal && (node === lastPortal || (node.contains && node.contains(lastPortal)))) {
                clearPortalTracking();
                lastPortal = null;
                lastChip = null;
              }
            }
          }
          if (!pendingNativeMenu) return;
          let portal = null;
          for (const record of records) {
            portal = fallbackPortalIn(record.addedNodes);
            if (portal) break;
          }
          if (portal) claimNativePortal(portal, trackNativePortal);
        });
        fallbackObserver.observe(document.body, { childList: true, subtree: true });
        track(() => { clearPortalTracking(); fallbackObserver.disconnect(); });
      }

      // composer wings ────────────────────────────────────────────────────
      let wings = null;
      let placeInputGrip = null;
      let placeHeightChip = null;
      let syncHeightAffordance = null;
      let inputGripFrame = 0;
      const scheduleInputGrip = () => {
        if (inputGripFrame || !placeInputGrip) return;
        inputGripFrame = window.requestAnimationFrame(() => {
          inputGripFrame = 0;
          placeInputGrip?.();
        });
      };
      let thinkManualUntil = 0;
      let sendToastTimer = 0;
      let toastNode = null;
      const showFairyToast = (text) => {
        if (!toastNode?.isConnected) {
          toastNode = make('div', 'fairy-toast', { role: 'status' });
          document.body.appendChild(toastNode);
        }
        toastNode.textContent = text;
        toastNode.setAttribute('data-open', '');
        window.clearTimeout(sendToastTimer);
        sendToastTimer = window.setTimeout(() => toastNode.removeAttribute('data-open'), 2600);
      };
      fairyToastSink = showFairyToast;
      track(() => {
        window.clearTimeout(sendToastTimer);
        toastNode?.remove();
        if (fairyToastSink === showFairyToast) fairyToastSink = null;
      });

      // ── scheduled send ─────────────────────────────────────────────────
      // Each scheduled item keeps the draft text it was created with, so a
      // second schedule no longer overwrites the first one and the message
      // does not depend on what happens to be in the box at fire time.
      const TIMER_STORAGE_KEY = 'dsh-fairy-scheduled-sends-v2';
      const scheduledSends = [];
      let timersDisposed = false;
      const timerRequests = new Set();
      const sessionSchedules = (sessionId = visibleSessionId()) => scheduledSends
        .filter((item) => sessionId && item.sessionId === sessionId)
        .sort((a, b) => a.at - b.at);
      const saveSchedules = () => {
        try {
          window.sessionStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(scheduledSends.map(
            ({ id, requestId, at, text, sessionId, state, error }) => ({ id, requestId, at, text, sessionId, state, error }),
          )));
        } catch (error) { /* tab storage may be unavailable */ }
      };
      let timerBar = null;
      let timerPop = null;
      const composerCardNode = passComposerCard;
      const composerInputNode = () => {
        const card = composerCardNode();
        return card ? card.querySelector('[data-composer-input]') : null;
      };
      const readComposerText = () => {
        return composerInputText(composerInputNode());
      };
      const writeComposerText = (value) => {
        const input = composerInputNode();
        if (!input) return false;
        try { input.focus(); } catch (error) { /* ignore */ }
        try {
          if (input.tagName === 'TEXTAREA') {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
            setter.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          }
          // The host composer is a Lexical contenteditable: assigning
          // textContent changes the DOM but not the editor state, so use the
          // same command a paste/keypress would (delete works for '').
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(input);
          if (selection) { selection.removeAllRanges(); selection.addRange(range); }
          let applied = false;
          if (value) {
            applied = document.execCommand('insertText', false, value);
          } else {
            // Lexical ignores execCommand('delete') on a root range but
            // handles the beforeinput event a real Backspace produces.
            try {
              input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true }));
            } catch (error) { /* ignore */ }
            applied = document.execCommand('delete', false);
          }
          // A DOM-only fallback would leave Lexical's document unchanged.
          // Report failure so withdrawing a timer never consumes its text.
          return applied || (!value && !readComposerText().trim());
        } catch (error) { return false; }
      };

      // Prompt optimization: a small button in the composer's bottom-right
      // (the input.right slot, immediately left of the native send). The host
      // route owns the model call and the credentials; this side only moves
      // the draft text and the session's current model out, and the rewritten
      // prompt back in. Once rewritten the button becomes Undo; editing the
      // draft substantially turns it back into Optimize so Undo can never
      // clobber later work.
      // opencodego needs a session id on every auxiliary LLM call. On an
      // existing conversation borrow the host's own id; on the hero/new-chat
      // screen use a stable per-browser id so the button still works.
      const optimizeSessionId = () => {
        const fromDom = findVisibleConversationId();
        if (fromDom) return fromDom;
        try {
          let sid = window.localStorage.getItem('dsh-fairy-optimize-sid');
          if (!sid) {
            sid = 'fairy-' + (window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : String(Date.now()));
            window.localStorage.setItem('dsh-fairy-optimize-sid', sid);
          }
          return sid;
        } catch (error) {
          return 'fairy-' + Date.now();
        }
      };

      // The model currently selected in this session's composer. The host uses
      // it for the rewrite unless a Fairy setting overrides it. No credentials
      // are involved — only the provider/model ids already visible in the UI.
      const currentOptimizeModel = () => {
        try {
          return readCurrentModel(ctx.get('modelDirectories'), activeSessionId());
        } catch (error) { return null; }
      };

      // The pair the Host will actually call: a fixed Fairy setting wins, else
      // the composer selection. Reported in the toast so "which provider ran?"
      // is answerable without opening settings.
      const effectiveOptimizeModel = () => {
        if (fairySettings.optimizeProvider && fairySettings.optimizeModel) {
          return fairySettings.optimizeProvider + ' · ' + fairySettings.optimizeModel;
        }
        const live = currentOptimizeModel();
        if (live) return live.provider + ' · ' + live.model;
        return '宿主默认模型';
      };

      // Writing into the composer is not observable synchronously: Lexical
      // applies execCommand's beforeinput on the next frame, and execCommand
      // reports success even when the editor ignored the command. The draft
      // after a settled frame is the only trustworthy signal, so every rewrite
      // is verified here instead of trusting the return value.
      // The host exposes inputActions.setDraft to this slot (uiSession.provide
      // resolves `inputActions: shell.actions` for every session-scoped slot).
      // It mutates Lexical with a discrete update and NEVER focuses the editor,
      // so it works identically in a fresh hero conversation and on touch,
      // without triggering the §17 IME guard or popping the keyboard. The DOM
      // path (focus + execCommand) is only a fallback for hosts that omit it.
      const hostDraftWriter = (props) => {
        const actions = props && props.inputActions;
        if (actions && typeof actions.setDraft === 'function') {
          return (value) => {
            try { actions.setDraft(value); return true; } catch (error) { return false; }
          };
        }
        return writeComposerText;
      };
      const writeComposerTextVerified = async (value, write = writeComposerText) => {
        // Whitespace is presentation here: Lexical renders the rewrite as
        // paragraphs and innerText differs from the source text in line
        // breaks, so comparing raw strings declared a landed write a failure.
        const same = () => flatText(readComposerText()) === flatText(value);
        const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
        // Poll instead of sampling one frame: Lexical commits a long paste
        // ~100-300ms after beforeinput, so a two-frame check declared failure
        // on writes that had in fact landed.
        const settle = async () => {
          for (let i = 0; i < 15; i += 1) { await wait(40); if (same()) return true; }
          return false;
        };
        if (!write(value)) return false;
        if (await settle()) return true;
        // One retry: a first insert can land while Lexical is still restoring
        // focus, which drops the text without an error.
        if (!write(value)) return false;
        return settle();
      };
      // A Lexical delete can report success and still keep the draft. Warning
      // after the fact is the safe minimum: the message is already queued or
      // scheduled, so silently leaving the text invites a duplicate send.
      const ensureDraftCleared = (sentText) => {
        window.setTimeout(() => {
          if (flatText(readComposerText()) === flatText(sentText)) {
            showFairyToast('输入框未清空，请手动清空以免重复发送');
          }
        }, 600);
      };

      // ── recall a prompt the Agent has not claimed yet ───────────────────
      // The Host owns the pending occurrences (`inbox` projection) and the
      // pending bubbles render from that projection on every device. The
      // action therefore derives from Host state alone: no floating geometry
      // and no per-tab "seen" baseline, so a message queued on one device
      // offers the same recall on another, inside the message's own action
      // row next to Copy.
      const recallFlow = () => {
        const card = composerCardNode();
        const host = (card && card.closest('[data-conversation-session]'))
          || (card && card.closest(hostSelector('mP3x-q_mainPanel')))
          || document.querySelector(hostSelector('mP3x-q_mainPanel'));
        return (host && host.querySelector('[data-chat-flow]')) || document.querySelector('[data-chat-flow]');
      };
      const recallRowsOf = (binding) => {
        try {
          const face = binding && binding.session && binding.session.projections
            && binding.session.projections.faceOf('inbox');
          const value = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : null;
          // `next-turn` holds ordinary queued prompts; `next-step` holds
          // steering occurrences that wait for the current step to finish.
          const queued = value && value['next-turn'];
          const steering = value && value['next-step'];
          return [
            ...(Array.isArray(queued) ? queued : []),
            ...(Array.isArray(steering) ? steering : []),
          ].filter((row) => row && row.source && row.source.kind === 'user');
        } catch (error) { return []; }
      };
      const recallPayloadOf = (row) => {
        const parts = row && Array.isArray(row.content) ? row.content : [];
        const text = parts.filter((part) => part && part.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text).join('\n').trim();
        // Image/file blocks are durable references this affordance cannot put
        // back into the composer. Removing such a row would delete them.
        const hasAttachment = parts.some((part) => part && (part.type === 'image' || part.type === 'file'));
        return { text, hasAttachment };
      };
      const recallText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const recallMatch = (rows, text) => {
        if (!text) return null;
        const usable = rows.filter((row) => {
          const payload = recallPayloadOf(row);
          // Attachments cannot be restored from the queue row; never offer a
          // recall that would delete them.
          return payload.text.length > 0 && !payload.hasAttachment;
        });
        const exact = usable.find((row) => recallText(recallPayloadOf(row).text) === text);
        if (exact) return exact;
        // Long prompts are rendered paged or ellipsized in places; compare a
        // stable prefix as well as the exact string.
        return usable.find((row) => {
          const rowText = recallText(recallPayloadOf(row).text);
          return text.length > 16 && rowText.length > 16
            && (rowText.startsWith(text.slice(0, 48)) || text.startsWith(rowText.slice(0, 48)));
        }) || null;
      };
      const recallBubbleText = (bubble) => {
        const body = bubble.querySelector('[data-message-bubble]') || bubble;
        return recallText(body.textContent);
      };
      // Host-pending steering rows and local submission echoes are the only
      // bubbles that can still be pending; a durable row is already claimed.
      const recallBubbles = () => {
        const flow = recallFlow();
        if (!flow) return [];
        return [...flow.querySelectorAll('[data-pending-steering], [data-submission-echo]')];
      };
      const recallActionsOf = (bubble) => bubble.querySelector('[data-clock="start"]');
      const recallSessionBinding = () => {
        const sessionId = activeSessionId();
        if (!sessionId) return null;
        const sessions = ctx.get('sessions');
        const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : null;
        if (!binding) return null;
        // A one-shot subagent cannot mutate its queue; the stock dock hides
        // the actions there for the same reason.
        const snapshot = typeof binding.session.getSnapshot === 'function'
          ? binding.session.getSnapshot() : null;
        if (snapshot && snapshot.subagent && snapshot.subagent.address
          && snapshot.subagent.address.mode !== 'continuable') return null;
        return binding;
      };
      let recallProbes = [];
      const makeRecallButton = (bubble) => {
        const button = make('button', 'fairy-recall', {
          type: 'button', 'aria-label': '撤回刚发送的消息', title: '撤回刚发送的消息',
        });
        button.textContent = '撤回';
        button.addEventListener('click', async (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (button.disabled) return;
          const binding = recallSessionBinding();
          const row = binding ? recallMatch(recallRowsOf(binding), recallBubbleText(bubble)) : null;
          if (!binding || !row) {
            showFairyToast('已被读取，无法撤回');
            reconcileRecall();
            return;
          }
          const text = recallPayloadOf(row).text;
          button.disabled = true;
          let result = null;
          try { result = await binding.session.updateQueue(row.id, { kind: 'remove' }); } catch (error) { result = null; }
          if (result && result.ok) {
            if (text && !readComposerText().trim()) {
              writeComposerTextVerified(text).then((restored) => {
                if (!restored) showFairyToast('已撤回，但草稿恢复失败');
              }).catch(() => {});
            }
            showFairyToast('已撤回');
          } else {
            const code = result && result.error && result.error.code ? String(result.error.code) : '';
            showFairyToast(code.indexOf('not-found') >= 0 ? '已被读取，无法撤回' : '撤回失败');
          }
          reconcileRecall();
        });
        return button;
      };
      // Reconcile against the Host inbox instead of positioning anything: a
      // pending bubble keeps the action while its occurrence is pending and
      // loses it the moment the Agent claims the row or the bubble unmounts.
      // Driven by the inbox subscription, the brief post-send probes and the
      // slow heartbeat; there is no private poll.
      const reconcileRecall = () => {
        const bubbles = recallBubbles();
        // No pending bubble in the current flow: do not pay for a Session
        // binding read and inbox snapshot every heartbeat.
        if (!bubbles.length) return;
        const binding = recallSessionBinding();
        const rows = binding ? recallRowsOf(binding) : [];
        for (const bubble of bubbles) {
          const actions = recallActionsOf(bubble);
          if (!actions) continue;
          const row = recallMatch(rows, recallBubbleText(bubble));
          const button = actions.querySelector(':scope > .fairy-recall');
          if (!row) { if (button) button.remove(); continue; }
          if (!button) actions.appendChild(makeRecallButton(bubble));
        }
      };
      const queueRecallProbe = () => {
        // The bubble mounts a few frames after the send and the Host
        // occurrence arrives asynchronously; probe briefly, then let the
        // inbox subscription and heartbeat keep the action honest.
        for (const timer of recallProbes) window.clearTimeout(timer);
        recallProbes = [];
        reconcileRecall();
        for (const delay of [180, 450, 900, 1500]) {
          recallProbes.push(window.setTimeout(reconcileRecall, delay));
        }
      };
      if (typeof track === 'function') {
        track(() => {
          for (const timer of recallProbes) window.clearTimeout(timer);
          recallProbes = [];
        });
      }

      // Cheap character-multiset Dice distance: O(n+m) even on a 12k-char draft.
      // "Edited too much" means more than ~35% of the characters changed, so a
      // small tweak keeps Undo available while a rewrite drops it.
      const optimizeDiverged = (a, b) => {
        if (a === b) return false;
        const bag = new Map();
        for (const ch of a) bag.set(ch, (bag.get(ch) || 0) + 1);
        let same = 0;
        for (const ch of b) {
          const left = bag.get(ch) || 0;
          if (left > 0) { bag.set(ch, left - 1); same += 1; }
        }
        const denom = a.length + b.length;
        return denom > 0 && 1 - (2 * same) / denom > 0.35;
      };

      function FairyOptimizeButton(props) {
        const write = hostDraftWriter(props);
        const buttonRef = React.useRef(null);
        const [busy, setBusy] = React.useState(false);
        const [undo, setUndo] = React.useState(null);
        // Retained conversations keep this slot mounted. Watch only this
        // button's editor, so typing in another conversation cannot consume
        // its Undo snapshot. Lexical changes are local DOM mutations as well
        // as input events; coalesce both signals instead of polling globally.
        React.useEffect(() => {
          if (!undo) return undefined;
          const card = buttonRef.current?.closest('[data-composer-card]');
          if (!card) return undefined;
          let frame = 0;
          const check = () => {
            frame = 0;
            if (!card.isConnected) return;
            const input = card.querySelector('[data-composer-input]');
            if (!input) return;
            const now = composerInputText(input).trim();
            if (now !== undo.optimized && optimizeDiverged(now, undo.optimized)) setUndo(null);
          };
          const schedule = () => { if (!frame) frame = window.requestAnimationFrame(check); };
          const observer = new MutationObserver((records) => {
            if (records.some((record) => {
              const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
              return target?.closest('[data-composer-input]') || [...record.addedNodes, ...record.removedNodes].some((node) =>
                node.nodeType === 1 && (node.matches('[data-composer-input]') || node.querySelector('[data-composer-input]')));
            })) schedule();
          });
          observer.observe(card, { childList: true, subtree: true, characterData: true });
          card.addEventListener('input', schedule, true);
          return () => {
            if (frame) window.cancelAnimationFrame(frame);
            observer.disconnect();
            card.removeEventListener('input', schedule, true);
          };
        }, [undo]);
        const run = async (event) => {
          event.preventDefault(); event.stopPropagation();
          if (busy) return;
          if (undo) {
            if (!(await writeComposerTextVerified(undo.original, write))) { showFairyToast('撤回失败，原文已保留在输入框'); return; }
            setUndo(null);
            showFairyToast('已撤回优化');
            return;
          }
          const text = readComposerText().trim();
          if (!text) { showFairyToast('请先输入要优化的内容'); return; }
          setBusy(true);
          try {
            const response = await window.fetch('/fairy-skin/optimize-prompt', {
              method: 'POST', credentials: 'same-origin', cache: 'no-store',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ text, sessionId: optimizeSessionId(), model: currentOptimizeModel() }),
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || !data || !data.ok || typeof data.text !== 'string') {
              throw new Error((data && data.error) || '优化失败');
            }
            const optimized = data.text.trim();
            // "成功但没变化" can be truthful: some providers ignore the system
            // prompt and hand the draft back verbatim. Say so instead of
            // claiming a rewrite that never happened.
            if (flatText(optimized) === flatText(text)) {
              showFairyToast('模型原样返回了草稿（没有改写）；换一个供应商再试');
              return;
            }
            if (!(await writeComposerTextVerified(optimized, write))) {
              showFairyToast('已优化，但写回输入框失败（草稿未改动）');
              return;
            }
            setUndo({ original: text, optimized });
            showFairyToast('提示词已优化 · ' + effectiveOptimizeModel());
          } catch (error) {
            // Provider failures arrive as nested JSON; one readable line beats
            // pasting the raw envelope into a 2.6s toast.
            const reason = String((error && error.message) || '未知错误')
              .replace(/\s+/g, ' ').trim().slice(0, 180);
            showFairyToast('提示词优化失败：' + reason);
          } finally {
            setBusy(false);
          }
        };
        const undoMode = !!undo && !busy;
        return h('button', {
          ref: buttonRef,
          type: 'button',
          className: 'fairy-optimize-btn',
          'data-mode': undoMode ? 'undo' : 'optimize',
          'data-busy': busy ? 'true' : '',
          disabled: busy,
          title: busy ? '正在优化提示词…' : (undoMode ? '撤回优化（恢复原文）' : '优化提示词'),
          'aria-label': busy ? '正在优化提示词' : (undoMode ? '撤回优化' : '优化提示词'),
          onClick: run,
        },
          undoMode
            ? h('svg', {
              viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none',
              stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round',
              strokeLinejoin: 'round', 'aria-hidden': 'true',
            },
              h('path', { d: 'M6 3 2.5 6.5 6 10' }),
              h('path', { d: 'M2.5 6.5H9a4.5 4.5 0 1 1 0 9H7' }),
            )
            : h('svg', {
              viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none',
              stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round',
              strokeLinejoin: 'round', 'aria-hidden': 'true',
            },
              h('path', { d: 'M2.8 13.2 10.8 5.2' }),
              h('path', { d: 'M9.2 3.6 12.4 6.8' }),
              h('path', { d: 'M13 1.8v2.4M11.8 3h2.4' }),
              h('path', { d: 'M3.2 8.2v2M2.2 9.2h2' }),
            ));
      }

      if (ctx && ctx.slots) {
        try {
          const dispose = ctx.slots.inject('conversation.input.right', () => ctx.slots.register(
            { name: 'conversation.input.right', id: 'fairy-optimize', order: 1 },
            FairyOptimizeButton,
          ));
          track(dispose);
        } catch (error) {
          console.warn('[fairy-skin] optimize button slot failed', error);
        }
      }

      // Command menu: stock DSH opens it from the native "+" button
      // (GRgSLq_add → toggleCommandMenu), which anchors the slash menu at the
      // caret WITHOUT rewriting the draft. Fairy's 命令 chip used to call
      // writeComposerText('/'), whose Lexical path selects the whole editor and
      // replaces it: everything typed before the click was gone. Prefer the
      // native control; only the empty composer (hero, no retained session yet)
      // falls back to writing "/", and a non-empty draft is never destroyed.
      const openCommandMenu = (card) => {
        const root = card || composerCardNode();
        const add = root ? root.querySelector(`button${hostSelector('GRgSLq_add')}`) : null;
        if (add && !add.disabled) {
          if (coarsePointer()) beginCommandFocus(add);
          add.click();
          return true;
        }
        if (readComposerText().trim()) return false;
        if (coarsePointer()) beginCommandFocus(null);
        return writeComposerText('/');
      };
      const openCommandMenuOrToast = (card) => {
        if (openCommandMenu(card)) return true;
        showFairyToast('命令菜单暂不可用');
        return false;
      };
      const fmtClock = (ts) => {
        const d = new Date(ts);
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      };
      const fmtScheduledTime = (ts) => {
        const date = new Date(ts);
        const today = new Date();
        const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
        const day = date.toDateString() === today.toDateString() ? '今天' : date.toDateString() === tomorrow.toDateString() ? '明天' : (date.getMonth() + 1) + '/' + date.getDate();
        return day + ' ' + fmtClock(ts);
      };
      const nextTimeAt = (value) => {
        const match = /^(\d{1,2}):(\d{2})$/.exec(value || '');
        if (!match) return null;
        const target = new Date();
        target.setHours(Number(match[1]), Number(match[2]), 0, 0);
        if (target.getTime() <= Date.now()) target.setDate(target.getDate() + 1);
        return target.getTime();
      };
      const removeTimerPop = () => { if (timerPop) { timerPop.remove(); timerPop = null; } };
      let timerPopEditId = null;
      const firstScheduled = () => sessionSchedules()[0];
      const makeTimerActions = ({ onEdit, onNow, onWithdraw, onDelete, nowLabel = '直接发送', className = 'fairy-timer-actions' }) => {
        const element = make('div', className);
        const button = (label, onClick, danger = false) => {
          const node = make('button', 'fairy-timer-act', { type: 'button', ...(danger ? { 'data-danger': '' } : {}) });
          node.textContent = label;
          node.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            onClick();
          });
          return node;
        };
        const edit = button('改时间', onEdit);
        const now = button(nowLabel, onNow);
        const withdraw = button('撤回', onWithdraw);
        const del = button('删除', onDelete, true);
        element.append(edit, now, withdraw, del);
        return { element, edit, now, withdraw, delete: del };
      };
      const renderTimerPop = () => {
        if (!timerPop) return;
        if (timerPop.dataset.sessionId !== visibleSessionId()) { removeTimerPop(); return; }
        const list = timerPop.querySelector('.fairy-timer-list');
        if (!list) return;
        list.textContent = '';
        sessionSchedules().forEach((item) => {
          const row = make('div', 'fairy-timer-item', { 'data-id': item.id });
          const time = make('button', 'fairy-timer-item-time', { type: 'button', title: '点击修改时间' });
          time.textContent = item.state === 'sending' ? '发送中' : fmtScheduledTime(item.at);
          const body = make('div', 'fairy-timer-item-body');
          const preview = make('div', 'fairy-timer-item-text');
          preview.textContent = item.text.replace(/\s+/g, ' ').trim().slice(0, 60) || '（空消息）';
          preview.title = item.error || item.text;
          if (item.state === 'failed') preview.textContent = '发送失败 · ' + preview.textContent;
          body.append(preview);
          row.append(time, body);
          list.appendChild(row);
          const startEdit = () => {
            if (item.sessionId !== visibleSessionId() || item.state === 'sending') return;
            const input = make('input', 'fairy-timer-edit-time', { type: 'time', step: '60', 'aria-label': '修改定时发送时间' });
            input.value = fmtClock(item.at);
            const save = make('button', 'fairy-timer-act', { type: 'button' }); save.textContent = '保存';
            const wrap = make('div', 'fairy-timer-edit');
            wrap.append(input, save);
            time.replaceWith(wrap);
            try { input.focus(); } catch (error) { /* ignore */ }
            save.addEventListener('click', (event) => {
              event.preventDefault(); event.stopPropagation();
              const timestamp = nextTimeAt(input.value);
              if (timestamp == null) { showFairyToast('请选择有效时间'); return; }
              if (item.sessionId !== visibleSessionId() || item.state === 'sending') return;
              item.at = timestamp;
              item.state = 'pending'; item.error = '';
              saveSchedules();
              if (item.timer) window.clearTimeout(item.timer);
              armScheduled(item);
              renderTimerBar();
              renderTimerPop();
              showFairyToast('已改到 ' + fmtScheduledTime(item.at));
            });
          };
          time.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); startEdit(); });
          const { element: actions, edit, now, withdraw, delete: del } = makeTimerActions({
            className: 'fairy-timer-item-actions',
            nowLabel: item.state === 'failed' ? '重试' : '直接发送',
            onEdit: startEdit,
            onNow: () => fireScheduled(item.id, true),
            onWithdraw: () => withdrawScheduled(item.id),
            onDelete: () => { cancelScheduled(item.id); showFairyToast('已删除定时消息'); },
          });
          body.appendChild(actions);
          [time, edit, now, withdraw, del].forEach((button) => { button.disabled = item.state === 'sending'; });
          if (timerPopEditId === item.id) {
            timerPopEditId = null;
            window.setTimeout(() => { if (time.isConnected) startEdit(); }, 30);
          }
        });
        if (!sessionSchedules().length) removeTimerPop();
      };
      const openTimerPop = (anchor, editId) => {
        const ownerSessionId = visibleSessionId();
        if (!ownerSessionId || anchor?.dataset.sessionId && anchor.dataset.sessionId !== ownerSessionId) return;
        closeFairyPopovers();
        removeTimerPop();
        timerPopEditId = editId || null;
        timerPop = make('div', 'fairy-timer-pop', { role: 'dialog', 'aria-label': '定时发送', 'data-session-id': ownerSessionId });
        const head = make('div', 'fairy-timer-pop-head');
        const headTitle = make('span'); headTitle.textContent = '本对话的定时发送';
        head.append(headTitle);
        const all = make('button', 'fairy-timer-act', { type: 'button', 'data-danger': '' }); all.textContent = '取消本对话全部';
        all.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          if (ownerSessionId !== visibleSessionId()) { removeTimerPop(); return; }
          clearAllSchedules(ownerSessionId);
          showFairyToast('已取消本对话的定时发送');
        });
        head.appendChild(all);
        const list = make('div', 'fairy-timer-list');
        timerPop.append(head, list);
        document.body.appendChild(timerPop);
        renderTimerPop();
        placeFloating(timerPop, anchor, { width: 320 });
        timerPop.setAttribute('data-open', '');
      };
      const renderTimerBar = () => {
        const card = composerCardNode();
        const sessionId = visibleSessionId();
        const items = sessionSchedules(sessionId);
        if (timerBar && timerBar.dataset.sessionId !== sessionId) {
          timerBar.remove(); timerBar = null; removeTimerPop();
          document.querySelector('.fairy-send-menu')?.remove();
        }
        if (!card || !card.parentElement || !items.length) {
          if (timerBar) { timerBar.remove(); timerBar = null; }
          removeTimerPop();
          return;
        }
        if (!timerBar || !timerBar.isConnected || timerBar.parentElement !== card.parentElement) {
          if (timerBar) timerBar.remove();
          timerBar = make('div', 'fairy-timer-bar', { role: 'status', 'data-session-id': sessionId });
          const ico = make('span', 'fairy-timer-ico'); ico.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l2.8 1.8"/></svg>';
          const label = make('span', 'fairy-timer-label'); label.textContent = '定时';
          const meta = make('button', 'fairy-timer-meta', { type: 'button', title: '查看全部定时消息' });
          const runFirst = (fn) => {
            if (sessionId !== visibleSessionId()) { renderTimerBar(); return; }
            const item = firstScheduled();
            if (item) fn(item);
          };
          const { element: actions } = makeTimerActions({
            onEdit: () => runFirst((item) => openTimerPop(timerBar, item.id)),
            onNow: () => runFirst((item) => fireScheduled(item.id, true)),
            onWithdraw: () => runFirst((item) => withdrawScheduled(item.id)),
            onDelete: () => runFirst((item) => { cancelScheduled(item.id); showFairyToast('已删除定时消息'); }),
          });
          const preview = make('span', 'fairy-timer-preview');
          timerBar.append(ico, label, meta, preview, actions);
          meta.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            if (sessionId !== visibleSessionId()) { renderTimerBar(); return; }
            if (timerPop) removeTimerPop(); else openTimerPop(timerBar);
          });
          card.before(timerBar);
        }
        const meta = timerBar.querySelector('.fairy-timer-meta');
        const next = items[0];
        const status = next.state === 'failed' ? '发送失败 · 可重试' : next.state === 'sending' ? '发送中…' : fmtScheduledTime(next.at);
        const metaText = items.length > 1 ? items.length + ' 条 · ' + status : status;
        const preview = timerBar.querySelector('.fairy-timer-preview');
        const previewText = next.text.replace(/\s+/g, ' ').trim();
        if (preview && preview.textContent !== previewText) preview.textContent = previewText;
        if (preview && preview.title !== (next.error || next.text)) preview.title = next.error || next.text;
        if (meta && meta.textContent !== metaText) meta.textContent = metaText;
        const metaTitle = '查看本对话 ' + items.length + ' 条定时消息';
        if (meta && meta.title !== metaTitle) meta.title = metaTitle;
        timerBar.querySelectorAll('.fairy-timer-act').forEach((btn) => {
          if (btn.textContent === '改时间' || btn.textContent === '直接发送' || btn.textContent === '撤回' || btn.textContent === '删除') {
            const disabled = next.state === 'sending';
            if (btn.disabled !== disabled) btn.disabled = disabled;
            const tip = items.length > 1 ? '对最近一条 ' + fmtClock(next.at) + ' 的定时消息' : fmtClock(next.at) + ' 的定时消息';
            const title = btn.textContent + '（' + tip + '）';
            if (btn.title !== title) btn.title = title;
          }
        });
      };
      const removeScheduled = (item) => {
        if (item.timer) window.clearTimeout(item.timer);
        const index = scheduledSends.indexOf(item);
        if (index >= 0) scheduledSends.splice(index, 1);
        saveSchedules();
        renderTimerBar();
        if (timerPop) renderTimerPop();
      };
      const withdrawScheduled = (id) => {
        const item = sessionSchedules().find((entry) => entry.id === id);
        if (!item || item.state === 'sending') return;
        if (readComposerText().trim()) {
          showFairyToast('输入框已有内容，请先保存草稿再撤回'); return;
        }
        if (!writeComposerText(item.text)) { showFairyToast('撤回失败，定时消息已保留'); return; }
        removeScheduled(item);
        showFairyToast('已撤回，内容已放回本对话输入框');
      };
      const cancelScheduled = (id) => {
        const item = sessionSchedules().find((entry) => entry.id === id);
        if (item && item.state !== 'sending') removeScheduled(item);
      };
      const clearAllSchedules = (sessionId = visibleSessionId()) => {
        if (sessionId !== visibleSessionId()) return;
        sessionSchedules(sessionId).filter((item) => item.state !== 'sending').forEach(removeScheduled);
      };
      const armScheduled = (item) => {
        if (item.timer) window.clearTimeout(item.timer);
        if (item.state !== 'pending' || timersDisposed) return;
        const delay = Math.max(0, item.at - Date.now());
        item.timer = window.setTimeout(() => {
          if (item.at > Date.now()) armScheduled(item);
          else fireScheduled(item.id, false);
        }, Math.min(delay, 2147483000));
      };
      const fireScheduled = async (id, early) => {
        const item = scheduledSends.find((entry) => entry.id === id);
        if (!item || timersDisposed || item.state === 'sending') return;
        if (early && item.sessionId !== visibleSessionId()) return;
        if (item.timer) window.clearTimeout(item.timer);
        item.timer = 0;
        item.state = 'sending'; item.error = '';
        saveSchedules(); renderTimerBar(); if (timerPop) renderTimerPop();
        let reference;
        const request = { controller: new AbortController(), reference: null };
        timerRequests.add(request);
        try {
          const sessions = ctx.get('sessions');
          if (!sessions || !item.sessionId) throw new Error('原会话不可用');
          reference = sessions.retain(item.sessionId, { source: 'fairyScheduledSend', signal: request.controller.signal });
          request.reference = reference;
          const binding = await reference.ready;
          if (timersDisposed) return;
          if (binding.sessionId !== item.sessionId) throw new Error('会话身份不匹配');
          const result = await binding.session.prompt([{ type: 'text', text: item.text }], 'queue', request.controller.signal, item.requestId);
          if (timersDisposed) return;
          if (!result?.ok) throw new Error(result?.error?.message || result?.error?.code || '宿主未确认接收');
          removeScheduled(item);
          showFairyToast(early ? '定时消息已提前提交到原对话' : '定时消息已提交到原对话');
        } catch (error) {
          if (timersDisposed) return;
          item.state = 'failed'; item.error = String(error?.message || error);
          saveSchedules(); renderTimerBar(); if (timerPop) renderTimerPop();
          showFairyToast('定时发送未确认，消息已保留，请在原对话重试');
        } finally {
          timerRequests.delete(request);
          reference?.release();
        }
      };
      const scheduleComposerSendAt = (timestamp) => {
        const sessionId = visibleSessionId();
        const text = readComposerText();
        if (!sessionId) { showFairyToast('当前对话尚未就绪'); return; }
        if (!text.trim()) { showFairyToast('请先输入要发送的内容'); return; }
        if (!Number.isFinite(timestamp) || timestamp <= Date.now()) { showFairyToast('请选择未来的发送时间'); return; }
        const card = composerCardNode();
        const attachmentSlot = card?.querySelector('[data-slot="conversation.input.attachments"]');
        if (attachmentSlot?.childElementCount) {
          showFairyToast('定时发送仅支持文字，请先移除附件'); return;
        }
        if (sessionSchedules(sessionId).length >= 5) { showFairyToast('每个对话最多安排 5 条定时消息'); return; }
        const item = { id: 'fairy-timer-' + crypto.randomUUID(), requestId: crypto.randomUUID(), at: timestamp, text, sessionId, timer: 0, state: 'pending', error: '' };
        scheduledSends.push(item);
        saveSchedules(); armScheduled(item); renderTimerBar();
        if (timerPop) renderTimerPop();
        if (sessionId === visibleSessionId() && readComposerText() === text) {
          writeComposerText('');
          suppressFocusAfterSend();
          ensureDraftCleared(text);
        }
        showFairyToast('本对话已安排在 ' + fmtScheduledTime(timestamp) + ' 发送（需保持页面打开）');
      };
      const restoreSchedules = () => {
        try {
          const saved = JSON.parse(window.sessionStorage.getItem(TIMER_STORAGE_KEY) || '[]');
          if (!Array.isArray(saved)) return;
          for (const item of saved) {
            if (!item || typeof item.id !== 'string' || typeof item.sessionId !== 'string'
              || typeof item.text !== 'string' || !item.text.trim() || !Number.isFinite(item.at)) continue;
            // Refreshing an in-flight request cannot prove whether the Host
            // admitted it. Keep it visible for manual retry, never resend blindly.
            item.state = item.state === 'sending' ? 'failed' : item.state === 'pending' ? 'pending' : 'failed';
            if (typeof item.requestId !== 'string') item.requestId = crypto.randomUUID();
            item.timer = 0;
            scheduledSends.push(item);
            armScheduled(item);
          }
        } catch (error) { /* invalid tab storage does not block the composer */ }
      };
      track(() => {
        timersDisposed = true;
        for (const request of timerRequests) { request.controller.abort(); request.reference?.release(); }
        timerRequests.clear();
        saveSchedules();
        scheduledSends.forEach((item) => { if (item.timer) window.clearTimeout(item.timer); });
        timerBar?.remove(); removeTimerPop();
      });
      const openSendMenu = (anchor, x, y) => {
        closeFairyPopovers();
        const old = document.querySelector('.fairy-send-menu'); if (old) old.remove();
        const menuCard = anchor && anchor.closest ? anchor.closest('[data-composer-card]') : null;
        const menuSessionId = (menuCard && cardSessionId(menuCard)) || activeSessionId();
        const menu = make('div', 'fairy-send-menu', { 'data-open': '' });
        const queue = make('button', 'fairy-send-menu-item', { type: 'button' }); queue.textContent = '排队发送';
        queue.addEventListener('click', async (event) => {
          event.preventDefault(); event.stopPropagation();
          menu.remove();
          const text = readComposerText();
          if (!text.trim()) { showFairyToast('请先输入要发送的内容'); return; }
          const card = menuCard || composerCardNode();
          const attachmentSlot = card && card.querySelector('[data-slot="conversation.input.attachments"]');
          if (attachmentSlot && attachmentSlot.childElementCount) {
            showFairyToast('排队发送仅支持文字，请先移除附件');
            return;
          }
          // Use the host's own queue mode instead of clicking the send button:
          // a click follows the "繁忙时发送行为" setting (often 插话), which is
          // why 排队发送 used to fire immediately.
          try {
            const sessions = ctx.get('sessions');
            const sessionId = menuSessionId || activeSessionId();
            const binding = sessionId && sessions && sessions.binding && sessions.binding(sessionId);
            const session = binding && binding.session;
            if (session && typeof session.prompt === 'function') {
              const result = await session.prompt([{ type: 'text', text }], 'queue');
              if (result && result.ok) {
                if (activeSessionId() === sessionId && visibleSessionId() === sessionId && readComposerText() === text) {
                  writeComposerText('');
                  suppressFocusAfterSend();
                  ensureDraftCleared(text);
                }
                showFairyToast('已排队发送');
              } else {
                showFairyToast('排队失败：' + ((result && result.error && result.error.code) || '未知错误'));
              }
            } else {
              showFairyToast('排队发送不可用，请使用原生发送');
            }
          } catch (error) { showFairyToast('排队失败，请重试'); }
        });
        const head = make('div', 'fairy-send-menu-head'); head.textContent = '定时发送（输入框内容）';
        const times = make('div', 'fairy-send-times');
        [5, 15, 30, 60].forEach((minutes) => {
          const item = make('button', 'fairy-send-menu-item', { type: 'button' }); item.textContent = minutes + ' 分钟后';
          item.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            menu.remove();
            if (menuSessionId === activeSessionId()) scheduleComposerSendAt(Date.now() + minutes * 60000);
          });
          times.appendChild(item);
        });
        const timeHead = make('div', 'fairy-send-menu-head'); timeHead.textContent = '指定时间（24 小时制）';
        const timeRow = make('div', 'fairy-send-time-row');
        const timeInput = make('input', 'fairy-send-time', { type: 'time', step: '60', 'aria-label': '定时发送时间' });
        const keepMenuOpen = (event) => { event.stopPropagation(); };
        timeRow.addEventListener('pointerdown', keepMenuOpen);
        timeInput.addEventListener('pointerdown', keepMenuOpen);
        timeInput.addEventListener('click', keepMenuOpen);
        const timeGo = make('button', 'fairy-send-menu-item', { type: 'button' }); timeGo.textContent = '定时';
        timeGo.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          const timestamp = nextTimeAt(timeInput.value);
          if (timestamp == null) { showFairyToast('请先选择时间'); return; }
          menu.remove();
          if (menuSessionId === activeSessionId()) scheduleComposerSendAt(timestamp);
        });
        timeRow.append(timeInput, timeGo);
        menu.append(queue, head, times, timeHead, timeRow);
        if (sessionSchedules().length) {
          const manage = make('button', 'fairy-send-menu-item', { type: 'button' }); manage.textContent = '管理本对话 ' + sessionSchedules().length + ' 条定时消息';
          manage.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); menu.remove(); openTimerPop(anchor); });
          menu.appendChild(manage);
        }
        document.body.appendChild(menu);
        const rect = menu.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(window.innerWidth - rect.width - 8, x)) + 'px';
        menu.style.top = Math.max(8, Math.min(window.innerHeight - rect.height - 8, y)) + 'px';
      };
      const closeFairyPopovers = () => {
        const nodes = document.querySelectorAll('.fairy-model-pop[data-open], .fairy-ctx-pop[data-open], .fairy-mthink-pop[data-open], .fairy-send-menu, .fairy-timer-pop');
        for (const node of nodes) {
          if (node.classList.contains('fairy-send-menu') || node.classList.contains('fairy-timer-pop')) node.remove();
          else node.removeAttribute('data-open');
        }
        timerPop = null;
      };
      let inputs = {};
      // Eye alignment measures the outer box only. All float motion lives on
      // the inner `.fairy-eye-motion` layer, so the rect never includes an
      // animation phase; every read happens before the first write. Observers
      // and home mutations only mark it dirty, so a frame measures once.
      let heroEyeDirty = true;
      let heroEyeFrame = 0;
      const centerHeroEye = () => {
        const hero = q('.fairy-hero');
        // Both variables are only consumed inside the hero subtree, so write
        // them there instead of on <html>: a root style write invalidated the
        // whole 1.9MB document (measured ~460ms of style recalc per write),
        // while a hero-scoped one only touches the hero.
        const fxHost = hero || ROOT;
        if (ROOT.getAttribute('data-fairy-surface') !== 'hero') {
          if (fxHost.style.getPropertyValue('--fairy-hero-lift')) fxHost.style.removeProperty('--fairy-hero-lift');
          if (fxHost.style.getPropertyValue('--fairy-eye-shift-x')) fxHost.style.removeProperty('--fairy-eye-shift-x');
          if (fxHost !== ROOT) {
            if (ROOT.style.getPropertyValue('--fairy-hero-lift')) ROOT.style.removeProperty('--fairy-hero-lift');
            if (ROOT.style.getPropertyValue('--fairy-eye-shift-x')) ROOT.style.removeProperty('--fairy-eye-shift-x');
          }
          return;
        }
        const eye = q('.fairy-hero-eye');
        const composer = q('[data-fairy-composer]');
        if (!hero || !eye || !composer) return;
        const home = ROOT.getAttribute('data-fairy-home') === 'on';
        const heroRect = hero.getBoundingClientRect();
        const eyeRect = eye.getBoundingClientRect();
        const previousLift = parseFloat(fxHost.style.getPropertyValue('--fairy-hero-lift')) || 0;
        // The hero eases between lifts in the full-effects sheet. Measure
        // from its actual computed translation, not the target custom
        // property, or a mid-transition read would feed the interpolation back
        // into the next lift calculation.
        let currentLift = previousLift;
        try {
          const rawTransform = typeof getComputedStyle === 'function' ? getComputedStyle(hero).transform : 'none';
          if (!rawTransform || rawTransform === 'none') currentLift = 0;
          else if (typeof window.DOMMatrixReadOnly === 'function') currentLift = new window.DOMMatrixReadOnly(rawTransform).m42 || 0;
          else {
            const parts = rawTransform.slice(rawTransform.indexOf('(') + 1, -1).split(',');
            currentLift = parseFloat(parts[rawTransform.startsWith('matrix3d') ? 13 : 5]) || 0;
          }
        } catch (error) { currentLift = previousLift; }
        const appliedShift = parseFloat(fxHost.style.getPropertyValue('--fairy-eye-shift-x')) || 0;
        let shiftX = 0;
        // Align the eye to the gap between two side-by-side home cards. The
        // target is relative to the hero's own centre, never the eye's already
        // shifted rect (that made a fresh pass read its own residual shift).
        if (home) {
          const leftCard = q('.fairy-home-col-left .fairy-home-panel');
          const rightCard = q('.fairy-home-col-right .fairy-home-panel');
          if (leftCard && rightCard) {
            const leftRect = leftCard.getBoundingClientRect();
            const rightRect = rightCard.getBoundingClientRect();
            // Stacked / single-column cards have no centre gap; the eye keeps
            // the hero's own centre instead of being pushed sideways.
            const sideBySide = rightRect.left >= leftRect.right - 1
              && Math.min(leftRect.bottom, rightRect.bottom) > Math.max(leftRect.top, rightRect.top);
            if (sideBySide) {
              const gapCenter = (leftRect.right + rightRect.left) / 2;
              shiftX = Math.round(gapCenter - (heroRect.left + heroRect.width / 2));
            }
          }
        }
        const body = q(hostSelector('an3WzG_scrollBody')) || q(hostSelector('WOwLGG_root'));
        const top = Math.max(0, body ? body.getBoundingClientRect().top : 0);
        const composerTop = composer.getBoundingClientRect().top;
        // All measurements are done; write the horizontal lock first.
        if (shiftX === 0) {
          if (fxHost.style.getPropertyValue('--fairy-eye-shift-x')) fxHost.style.removeProperty('--fairy-eye-shift-x');
        } else if (Math.round(appliedShift) !== shiftX) {
          fxHost.style.setProperty('--fairy-eye-shift-x', shiftX + 'px');
        }
        if (composerTop <= top + 80) return;
        // With the home board under the eye the pair owns most of the column,
        // so anchor it near the top instead of centring the eye alone.
        const ratio = home ? 0.18 : 0.42;
        const target = top + (composerTop - top) * ratio;
        // The hero itself carries the translate, so remove the previous lift
        // arithmetically instead of writing 0 and forcing a layout readback.
        const baseCenter = eyeRect.top + eyeRect.height / 2 - currentLift;
        let lift = Math.round(Math.max(-520, Math.min(260, target - baseCenter)));
        // The whole hero (eye + board on home) carries this translate. A
        // negative lift that pulls its base top above the content viewport
        // slips the eye under the header; clamp the lift at the header's
        // lower edge instead of letting the centering target win.
        const baseTop = heroRect.top - currentLift;
        const minTop = top + 8;
        const floorLift = Math.ceil(minTop - baseTop);
        if (lift < floorLift) lift = floorLift;
        // Deadband: sub-pixel rounding used to flip the lift between N and N±1
        // on every runValues pass, which read as the hero twitching by a pixel.
        if (Math.abs(lift - previousLift) < 2) return;
        const liftText = lift + 'px';
        if (fxHost.style.getPropertyValue('--fairy-hero-lift') !== liftText) fxHost.style.setProperty('--fairy-hero-lift', liftText);
      };
      const flushHeroEye = () => {
        heroEyeFrame = 0;
        if (timersDisposed || !heroEyeDirty) return;
        heroEyeDirty = false;
        if (ROOT.getAttribute('data-fairy-surface') === 'hero') centerHeroEye();
      };
      const markHeroEyeDirty = () => {
        heroEyeDirty = true;
        if (timersDisposed || heroEyeFrame) return;
        heroEyeFrame = window.requestAnimationFrame(flushHeroEye);
      };
      let chatWidthObserver = null;
      let chatWidthPanelObserver = null;
      let chatWidthAsideObserver = null;
      let chatWidthColumn = null;
      let chatWidthBody = null;
      let chatWidthObservedBody = null;
      let chatWidthObservedAside = null;
      let widthDragging = false;
      let applyPreferredChatWidth = null;
      const CHAT_WIDTH_PRESETS = { standard: 880, wide: 1080, full: 0 };
      const CHAT_WIDTH_MIN = 360;
      const CHAT_PANEL_GAP = 16;
      const CHAT_GRIP_EDGE_BUDGET = 176;
      const CHAT_WIDTH_CUSTOM_MAX = 2400;
      // The Host's SessionPanel dock probe reserves clear 40 + edge 8 +
      // minimum panel 300 + composer clearance 16 + spare 16 = 380px before
      // it lets the panel dock. One extra pixel absorbs DOM rounding.
      const CHAT_DOCK_RESERVE = 380;
      const HOST_WIDTH_PREF_KEY = 'dsh.conversation.contentWidth';

      const isEmbeddedConversation = (node) => {
        if (!node || !node.closest) return false;
        if (node.closest('[data-sidebar-chat]')) return true;
        const body = node.closest('[data-conversation-content]');
        return body?.getAttribute('data-conversation-variant') === 'embedded';
      };
      /** Grips need the host's 176px horizontal edge budget and no compact layout. */
      const chatWidthGripsAllowed = () => {
        if (window.innerWidth <= 600) return false;
        if (coarsePointer() || noHoverPointer()) return false;
        // Keep the dragged grip until pointer release, even if the pointer
        // temporarily pushes the column to the edge and the budget reaches 0.
        if (widthDragging) return true;
        if (ROOT.hasAttribute('data-fairy-compact')) return false;
        const col = chatWidthColumn;
        const body = chatWidthBody;
        if (!col || !body || !col.isConnected || !body.isConnected) return false;
        const columnWidth = col.getBoundingClientRect().width;
        const bodyWidth = body.clientWidth;
        if (!Number.isFinite(columnWidth) || columnWidth <= 0) return false;
        if (!Number.isFinite(bodyWidth) || bodyWidth <= 0) return false;
        return bodyWidth - columnWidth >= CHAT_GRIP_EDGE_BUDGET;
      };
      const dropChatGrips = () => {
        widthDragging = false;
        for (const node of document.querySelectorAll('.fairy-chat-resizer')) {
          if (node.isConnected) node.remove();
        }
      };
      const clearWidthOverride = (body, col) => {
        widthDragging = false;
        if (body?.hasAttribute('data-fairy-chat-width')) body.removeAttribute('data-fairy-chat-width');
        if (body?.style.getPropertyValue('--fairy-chat-width')) body.style.removeProperty('--fairy-chat-width');
        if (col) {
          delete col.dataset.fairyIntendedW;
          if (col.style.width) col.style.removeProperty('width');
          if (col.style.maxWidth) col.style.removeProperty('max-width');
          const scrollBody = col.closest('[data-conversation-scroll]');
          if (scrollBody?.style.getPropertyValue('--dsh-chat-end-inset')) {
            scrollBody.style.removeProperty('--dsh-chat-end-inset');
          }
        }
      };
      const forgetHostWidthPreference = () => {
        try { window.localStorage.removeItem(HOST_WIDTH_PREF_KEY); } catch (error) { /* ignore */ }
      };

      /**
       * Width controller (DSH 0.4.x).
       *
       * The host has three different centering rules driven by the current
       * content width and the docked session panel; changing width across the
       * thresholds makes the column jump and the transcript flicker. Fairy
       * replaces that with one fixed frame per panel layout:
       *
       *   frame = the body area left of any visible docked session panel
       *   inset = constant for the panel geometry, never derived from width
       *   column = centered inside that frame for every width
       *
       * Dragging converts the pointer's edge position through the frame center
       * (width = 2 * distance from center), so both sides stay symmetric and the
       * grabbed edge follows the pointer. The inset/column width are written
       * atomically from the measured frame; no host thresholds participate.
       */
      const ensureChatResizer = () => {
        const visible = (node) => {
          if (!node?.isConnected) return false;
          if (!node.getClientRects().length) return false;
          if (node.closest('[hidden], [aria-hidden="true"]')) return false;
          if (typeof node.checkVisibility === 'function'
            && !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
          const rect = node.getBoundingClientRect();
          const style = window.getComputedStyle(node);
          return rect.width > 0 && rect.height > 0
            && rect.right > 0 && rect.left < window.innerWidth
            && rect.bottom > 0 && rect.top < window.innerHeight
            && style.visibility !== 'hidden' && style.display !== 'none';
        };
        const allColumns = [...document.querySelectorAll(hostSelector('V4vHZW_column'))];
        const columns = allColumns.filter((node) => visible(node) && !isEmbeddedConversation(node));
        const sessionId = activeSessionId();
        const card = composerCardNode();
        const col = columns.find((node) => sessionId && node.closest('[data-conversation-session]')?.getAttribute('data-conversation-session') === sessionId)
          || columns.find((node) => card && node.contains(card))
          || columns[0]
          || null;
        if (!col) {
          chatWidthObserver?.disconnect(); chatWidthObserver = null;
          chatWidthPanelObserver?.disconnect(); chatWidthPanelObserver = null;
          chatWidthAsideObserver?.disconnect(); chatWidthAsideObserver = null;
          chatWidthObservedBody = null;
          chatWidthObservedAside = null;
          if (chatWidthColumn) {
            clearWidthOverride(chatWidthBody, chatWidthColumn);
            chatWidthColumn.querySelectorAll('.fairy-chat-resizer').forEach((node) => node.remove());
            chatWidthColumn.removeAttribute('data-fairy-chat-column');
            chatWidthColumn = null; chatWidthBody = null;
          }
          dropChatGrips();
          return;
        }
        for (const other of allColumns) {
          if (other === col) continue;
          other.querySelectorAll('.fairy-chat-resizer').forEach((node) => node.remove());
          other.removeAttribute('data-fairy-chat-column');
          delete other.dataset.fairyWidthInit;
          delete other.dataset.fairyIntendedW;
          const otherBody = other.closest('[data-conversation-content]');
          if (otherBody?.hasAttribute('data-fairy-chat-width')) clearWidthOverride(otherBody, other);
        }
        const body = col.closest('[data-conversation-content]');
        if (!body) return;
        if (chatWidthColumn !== col) {
          chatWidthObserver?.disconnect(); chatWidthObserver = null;
          chatWidthPanelObserver?.disconnect(); chatWidthPanelObserver = null;
          chatWidthAsideObserver?.disconnect(); chatWidthAsideObserver = null;
          chatWidthObservedBody = null;
          chatWidthObservedAside = null;
          if (chatWidthColumn) {
            clearWidthOverride(chatWidthBody, chatWidthColumn);
            chatWidthColumn.querySelectorAll('.fairy-chat-resizer').forEach((node) => node.remove());
            chatWidthColumn.removeAttribute('data-fairy-chat-column');
          }
          chatWidthColumn = col;
          chatWidthBody = body;
          delete col.dataset.fairyIntendedW;
        }
        chatWidthColumn = col;
        chatWidthBody = body;
        setAttrIf(col, 'data-fairy-chat-column', '');

        const scrollBody = col.closest('[data-conversation-scroll]') || body.querySelector('[data-conversation-scroll]');
        const px = (value) => {
          const parsed = Number.parseFloat(value);
          return Number.isFinite(parsed) ? parsed : 0;
        };
        const visibleDockedPanels = () => {
          const list = [];
          for (const panel of body.querySelectorAll('[data-session-panel="docked"]')) {
            if (!panel.isConnected) continue;
            const rect = panel.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) continue;
            const style = window.getComputedStyle(panel);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            list.push(panel);
          }
          return list;
        };
        const frameMetrics = () => {
          // Measure the real scrollport, not the outer conversation body: the
          // latter still includes the vertical scrollbar, which overestimated
          // every width and compact threshold by its gutter.
          const scrollEl = col.parentElement;
          const viewport = scrollBody || scrollEl || body;
          const viewportRect = viewport.getBoundingClientRect();
          const viewportStyle = window.getComputedStyle(viewport);
          const padLeft = px(viewportStyle.paddingLeft);
          const borderLeft = px(viewportStyle.borderLeftWidth);
          const borderRight = px(viewportStyle.borderRightWidth);
          const viewportWidth = Math.max(0, viewport.clientWidth - borderLeft - borderRight);
          const frameLeft = viewportRect.left + borderLeft + padLeft;
          // clientWidth includes padding. The frame is the content area left
          // after the left padding; the dynamic end inset is subtracted below
          // and is written as padding-inline-end on the same scrollport.
          const contentBase = Math.max(0, viewportWidth - padLeft);
          let panelLeft = null;
          for (const panel of visibleDockedPanels()) {
            const left = panel.getBoundingClientRect().left;
            if (panelLeft === null || left < panelLeft) panelLeft = left;
          }
          let reservePanel = false;
          let panelRightBound = null;
          if (panelLeft !== null) {
            panelRightBound = Math.max(frameLeft, panelLeft - CHAT_PANEL_GAP);
            const paneMax = Math.max(0, Math.floor(panelRightBound - frameLeft));
            // If the docked panel leaves less than a usable transcript, let it
            // overlay the conversation instead of crushing the column.
            reservePanel = paneMax >= CHAT_WIDTH_MIN;
          }
          const inset = reservePanel
            ? Math.max(0, Math.round(contentBase - Math.max(0, panelRightBound - frameLeft)))
            : 0;
          const contentWidth = Math.max(0, contentBase - inset);
          const maxWidth = Math.max(0, Math.floor(contentWidth));
          const center = frameLeft + contentWidth / 2;
          return { inset, maxWidth, center, viewportWidth };
        };
        const syncStableFrame = () => {
          const metrics = frameMetrics();
          if (scrollBody) {
            const wanted = metrics.inset + 'px';
            if (scrollBody.style.getPropertyValue('--dsh-chat-end-inset') !== wanted) {
              scrollBody.style.setProperty('--dsh-chat-end-inset', wanted);
            }
          }
          return metrics;
        };
        const savedWidth = () => {
          const stored = Number(fairySettings.chatWidthPx);
          return Number.isFinite(stored) && stored > 0 ? stored : null;
        };
        const availableWidth = () => Math.max(0, frameMetrics().maxWidth);
        const panelWantsDock = () => body.hasAttribute('data-session-panel-reserve');
        // Full fills the usable frame. While the Host's right SessionPanel is
        // pinned, leave its 380px dock reserve first, but only when the
        // remaining transcript is still usable; a narrow frame overlays the
        // panel instead of crushing the column.
        const fullWidth = () => {
          const metrics = frameMetrics();
          const available = Math.max(0, metrics.maxWidth);
          if (!panelWantsDock()) return available;
          const cap = Math.max(0, Math.floor(metrics.viewportWidth - CHAT_DOCK_RESERVE - 1));
          return cap >= CHAT_WIDTH_MIN ? Math.min(available, cap) : available;
        };
        const currentIntended = () => {
          if (widthDragging) {
            const live = Number(col.dataset.fairyIntendedW);
            if (Number.isFinite(live) && live > 0) return live;
          }
          const preset = fairySettings.chatWidth;
          if (preset === 'full') return fullWidth();
          if (preset === 'wide') return Math.min(CHAT_WIDTH_PRESETS.wide, availableWidth());
          if (preset === 'standard') return Math.min(CHAT_WIDTH_PRESETS.standard, availableWidth());
          if (preset === 'custom') {
            const custom = savedWidth();
            if (custom) return Math.min(custom, availableWidth());
          }
          return fullWidth();
        };
        const applyWidth = (width) => {
          if (!col.isConnected || !body.isConnected) return;
          forgetHostWidthPreference();
          if (isEmbeddedConversation(col)) {
            clearWidthOverride(body, col);
            return;
          }
          const metrics = syncStableFrame();
          const max = metrics.maxWidth;
          const min = Math.min(CHAT_WIDTH_MIN, max);
          const intended = Math.round(Number(width));
          const value = Math.max(min, Math.min(max, Number.isFinite(intended) ? intended : min));
          if (col.dataset.fairyIntendedW !== String(value)) col.dataset.fairyIntendedW = String(value);
          setAttrIf(body, 'data-fairy-chat-width', '');
          if (body.style.getPropertyValue('--fairy-chat-width') !== value + 'px') body.style.setProperty('--fairy-chat-width', value + 'px');
          if (col.style.width) col.style.removeProperty('width');
          if (col.style.maxWidth) col.style.removeProperty('max-width');
          // Keep the compact/phone composition tied to the real rendered
          // column width. A narrow user-chosen chat width must switch to the
          // mobile layout before the three-wing dock starts overlapping.
          cachedColumnWidth = value;
          const wasCompact = ROOT.hasAttribute('data-fairy-compact');
          const nextCompact = compactFor(value, wasCompact);
          if (nextCompact !== wasCompact) syncCompact();
          syncChatGrips();
        };
        let syncChatGrips = () => {};
        applyPreferredChatWidth = () => applyWidth(currentIntended());
        const resetWidth = () => {
          writeFairySettings({ chatWidth: 'full' });
          delete col.dataset.fairyIntendedW;
          applyWidth(currentIntended());
        };
        const addGrip = (side) => {
          const grip = make('div', 'fairy-chat-resizer fairy-chat-resizer-' + side, {
            title: '拖动调整对话宽度（双击恢复铺满宽度）',
            'aria-label': side === 'left' ? '从左侧调整对话宽度' : '从右侧调整对话宽度',
          });
          let active = null;
          const onDown = (event) => {
            if (event.button !== undefined && event.button !== 0) return;
            event.preventDefault(); event.stopPropagation();
            syncStableFrame();
            const rect = col.getBoundingClientRect();
            if (rect.width <= 0) return;
            widthDragging = true;
            active = {
              startX: event.clientX,
              startEdge: side === 'left' ? rect.left : rect.right,
              startCenter: rect.left + rect.width / 2,
              width: 0,
            };
            try { grip.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          };
          const onMove = (event) => {
            if (!active) return;
            event.preventDefault();
            const metrics = syncStableFrame();
            const max = metrics.maxWidth;
            const min = Math.min(CHAT_WIDTH_MIN, max);
            const targetEdge = active.startEdge + (event.clientX - active.startX);
            const wanted = side === 'left'
              ? 2 * (active.startCenter - targetEdge)
              : 2 * (targetEdge - active.startCenter);
            const next = Math.max(min, Math.min(max, Math.round(wanted)));
            active.width = next;
            applyWidth(next);
          };
          const finishDrag = (event, cancelled) => {
            if (!active) return;
            const finished = active;
            active = null;
            widthDragging = false;
            if (cancelled || finished.width <= 0) {
              delete col.dataset.fairyIntendedW;
              applyWidth(currentIntended());
            } else {
              const preset = fairySettings.chatWidth;
              const prior = currentIntended();
              const max = availableWidth();
              const dragged = Math.max(0, Math.min(max, Math.round(finished.width)));
              if (max > 0 && (dragged >= max || (preset === 'full' && dragged >= prior) || Math.abs(dragged - prior) < 1)) {
                // A cancelled gesture, a click without moving, or a drag all
                // the way to the frame edge must not turn full into custom.
                delete col.dataset.fairyIntendedW;
                if (dragged >= max) writeFairySettings({ chatWidth: 'full' });
                applyWidth(currentIntended());
              } else {
                const next = Math.max(320, Math.min(CHAT_WIDTH_CUSTOM_MAX, dragged));
                if (next >= max) {
                  delete col.dataset.fairyIntendedW;
                  writeFairySettings({ chatWidth: 'full' });
                  applyWidth(currentIntended());
                } else {
                  writeFairySettings({ chatWidth: 'custom', chatWidthPx: next });
                  delete col.dataset.fairyIntendedW;
                  applyWidth(currentIntended());
                }
              }
            }
            try { grip.releasePointerCapture?.(event.pointerId); } catch (error) { /* ignore */ }
          };
          const onUp = (event) => finishDrag(event, false);
          const onCancel = (event) => finishDrag(event, true);
          grip.addEventListener('pointerdown', onDown);
          grip.addEventListener('pointermove', onMove);
          grip.addEventListener('pointerup', onUp);
          grip.addEventListener('pointercancel', onCancel);
          grip.addEventListener('lostpointercapture', onCancel);
          grip.addEventListener('dblclick', resetWidth);
          col.appendChild(grip);
        };
        syncChatGrips = () => {
          if (chatWidthColumn !== col) return;
          if (!chatWidthGripsAllowed()) { dropChatGrips(); return; }
          if (!col.querySelector('.fairy-chat-resizer-left')) addGrip('left');
          if (!col.querySelector('.fairy-chat-resizer-right')) addGrip('right');
        };

        // Always run one full frame+width application for the active column so
        // a panel change that doesn't alter any observed size still recalculates
        // the inset before the next paint.
        applyWidth(currentIntended());
        syncChatGrips();

        const aside = body.querySelector('[data-chat-aside]');
        if (chatWidthObservedBody !== body || chatWidthObservedAside !== aside || !chatWidthObserver) {
          chatWidthObserver?.disconnect();
          chatWidthPanelObserver?.disconnect();
          chatWidthAsideObserver?.disconnect();
          chatWidthAsideObserver = null;
          chatWidthObservedBody = body;
          chatWidthObservedAside = aside;
          if (window.ResizeObserver) {
            chatWidthObserver = new ResizeObserver(() => {
              if (chatWidthColumn === col && chatWidthBody === body) applyWidth(currentIntended());
            });
            chatWidthObserver.observe(body);
            if (scrollBody) chatWidthObserver.observe(scrollBody);
            const scrollEl = col.parentElement;
            if (scrollEl && scrollEl !== scrollBody) chatWidthObserver.observe(scrollEl);
          } else {
            chatWidthObserver = null;
          }
          if (typeof MutationObserver === 'function') {
            chatWidthPanelObserver = new MutationObserver(() => {
              if (chatWidthColumn === col) applyWidth(currentIntended());
            });
            chatWidthPanelObserver.observe(body, {
              attributes: true,
              attributeFilter: ['data-session-panel-reserve'],
            });
            // The dock probe flips docked/overlay on the panel element itself
            // after the Host recomputes its fits state.
            if (aside) {
              chatWidthPanelObserver.observe(aside, {
                attributes: true,
                subtree: true,
                attributeFilter: ['data-session-panel'],
              });
            }
          } else {
            chatWidthPanelObserver = null;
          }
          // The panel mounts/unmounts as a direct child of the aside layer
          // after its dock probe flips. Re-measure the frame when that happens
          // so the end inset never keeps the old 0px or a stale reservation.
          if (typeof MutationObserver === 'function' && aside) {
            chatWidthAsideObserver = new MutationObserver(() => {
              if (chatWidthColumn === col) applyWidth(currentIntended());
            });
            chatWidthAsideObserver.observe(aside, { childList: true });
          }
        }
      };

      const ensureWings = (card) => {
        if (wings && wings.card !== card) clearWings();
        if (wings && wings.card === card) {
          if (card.isConnected && wings.left.isConnected && wings.right.isConnected) return;
          clearWings();
        }
        const left = make('div', 'fairy-wing fairy-wing-l', { 'aria-hidden': 'true' });
        const project = make('div', 'fairy-wrow fairy-wrow-project', {});
        const folder = icon(FOLDER); folder.setAttribute('class', 'fairy-ic');
        const projectName = make('span', 'fairy-project-name');
        const projectChev = icon(CHEVRON); projectChev.setAttribute('class', 'fairy-chev');
        project.append(folder, projectName, projectChev);
        project.addEventListener('click', () => {
          if (openWorkspaceMenu(project)) project.removeAttribute('data-static');
          else project.setAttribute('data-static', '');
        });

        const perm = make('div', 'fairy-wrow fairy-wrow-perm', {});
        const modeChip = make('div', 'fairy-chip fairy-chip-mode');
        const modeIcon = icon(MODE_ICON); modeIcon.setAttribute('class', 'fairy-ic');
        const modeName = make('span', 'fairy-mode-name');
        modeChip.append(modeIcon, modeName);
        modeChip.title = '切换模式 / Agent preset';
        activate(modeChip, () => openModeMenu(modeChip));

        const permChip = make('div', 'fairy-chip fairy-chip-perm');
        const dot = make('i', 'fairy-dot');
        const permName = make('span', 'fairy-perm-name');
        const permChev = icon(CHEVRON); permChev.setAttribute('class', 'fairy-chev');
        permChip.append(dot, permName, permChev);
        permChip.title = '切换访问权限';
        activate(permChip, () => openPermissionMenu(permChip));
        perm.append(modeChip, permChip);

        // Two separate buttons: file picker and slash commands. Same three-row
        // left wing (project / perm / tools); each chip reuses the existing
        // mobile-upload and mobile-command paths instead of inventing new ones.
        const tools = make('div', 'fairy-wrow fairy-wrow-tools fairy-tools-split', {});
        const attach = make('div', 'fairy-chip fairy-tools-attach');
        const plus = icon('M8 3.2v9.6M3.2 8h9.6'); plus.setAttribute('class', 'fairy-ic');
        const attachName = make('span', 'fairy-tool-name'); attachName.textContent = '附件';
        attach.append(plus, attachName);
        attach.title = '添加文件';
        activate(attach, () => openAttachmentPicker(card));
        const cmd = make('div', 'fairy-chip fairy-tools-cmd');
        const slash = make('span', 'fairy-ic fairy-cmd-slash'); slash.textContent = '/'; slash.setAttribute('aria-hidden', 'true');
        const cmdName = make('span', 'fairy-tool-name'); cmdName.textContent = '命令';
        cmd.append(slash, cmdName);
        cmd.title = '命令（斜杠指令）';
        activate(cmd, () => {
          // The host menu anchors to the caret, so opening it always focuses
          // the editor. Never do that from here: keep the shortcut as a
          // one-click menu only while the composer is already focused.
          if (!takeToolsFocus(card)) { showFairyToast('先点输入框，再使用命令'); return; }
          // Native "+" first: it opens the command menu at the caret and keeps
          // whatever is already typed. See openCommandMenu for the old bug.
          openCommandMenuOrToast(card);
        });
        tools.append(attach, cmd);
        // The chips must not steal focus from the editor before their click
        // handler runs: focus state is exactly what decides whether the host
        // menu may open (see composerFocused).
        // Focus is read on pointerdown, before the chip's own focus steal.
        for (const chip of [attach, cmd]) armToolsFocus(chip, card);
        left.append(project, perm, tools);

        const right = make('div', 'fairy-wing fairy-wing-r', { 'aria-hidden': 'true' });
        const ctxRow = make('div', 'fairy-wrow fairy-wrow-ctx', {});
        const ctxDot = make('span', 'fairy-ctx-dot');
        const ctxWave = make('div', 'fairy-wave');
        for (let i = 0; i < 16; i += 1) {
          const bar = make('i');
          bar.style.setProperty('--i', String(i));
          bar.style.setProperty('--h', (6 + ((i * 7) % 14)) + 'px');
          ctxWave.append(bar);
        }
        ctxWave.prepend(ctxDot);
        ctxRow.appendChild(ctxWave);
        ctxRow.title = '上下文占用';
        let ctxPop = null;
        const ctxStat = (parent, label, value, swatch) => {
          const row = make('div', 'fairy-ctx-stat');
          const k = make('span', 'fairy-ctx-stat-k');
          if (swatch) k.append(make('i', 'fairy-ctx-swatch is-' + swatch, { 'aria-hidden': 'true' }), label);
          else k.textContent = label;
          const v = make('span', 'fairy-ctx-stat-v');
          v.textContent = value;
          row.append(k, v);
          parent.appendChild(row);
        };
        const ctxSection = (title) => {
          const box = make('div', 'fairy-ctx-section');
          const head = make('div', 'fairy-ctx-sect-title');
          head.textContent = title;
          box.appendChild(head);
          return box;
        };
        const openCtxPop = () => {
          const info = readContextInfo();
          const stats = readSessionStats();
          const pct = info && info.pct != null ? info.pct : null;
          if (!ctxPop) {
            ctxPop = make('div', 'fairy-ctx-pop', { role: 'dialog', 'aria-label': '上下文占用' });
            document.body.appendChild(ctxPop);
          }
          ctxPop.textContent = '';
          const head = make('div', 'fairy-ctx-pop-head');
          head.textContent = pct == null ? '上下文占用' : '上下文占用 ' + Math.round(pct) + '%';
          const detail = make('div', 'fairy-ctx-detail');
          if (info && info.used != null) {
            detail.textContent = info.total != null
              ? ('~' + fmtTokens(info.used) + ' / ' + fmtTokens(info.total) + ' tokens')
              : ('~' + fmtTokens(info.used) + ' tokens');
          } else {
            detail.textContent = pct == null ? '暂无数据 · 发送一条消息后显示' : Math.round(pct) + '%';
          }
          const bar = make('div', 'fairy-ctx-meter');
          const usedPct = pct == null ? 0 : Math.max(0, Math.min(100, pct));
          const breakdown = info && info.breakdown;
          const parts = [
            ['system', Number(breakdown && breakdown.systemTokens) || 0, '系统'],
            ['tools', Number(breakdown && breakdown.toolsTokens) || 0, '工具'],
            ['messages', Number(breakdown && breakdown.messageTokens) || 0, '消息'],
          ];
          const partsTotal = parts.reduce((sum, entry) => sum + entry[1], 0);
          if (breakdown && partsTotal > 0 && usedPct > 0) {
            bar.title = '上下文占用构成：系统 / 工具 / 消息';
            for (const [kind, value, label] of parts) {
              if (!(value > 0)) continue;
              const seg = make('i', 'fairy-ctx-seg is-' + kind);
              seg.style.width = (usedPct * value / partsTotal) + '%';
              seg.title = label + ' ~' + fmtTokens(value) + ' tokens · ' + Math.round(value / partsTotal * 100) + '%';
              bar.appendChild(seg);
            }
          } else {
            const fill = make('i', 'fairy-ctx-seg is-total');
            fill.style.width = usedPct + '%';
            if (pct != null) fill.style.background = contextColor(pct);
            bar.appendChild(fill);
          }
          const contextBox = ctxSection('上下文');
          if (info && info.breakdown) {
            ctxStat(contextBox, '系统', fmtTokens(info.breakdown.systemTokens), 'system');
            ctxStat(contextBox, '工具', fmtTokens(info.breakdown.toolsTokens), 'tools');
            ctxStat(contextBox, '消息', fmtTokens(info.breakdown.messageTokens), 'messages');
          } else {
            ctxStat(contextBox, '已用', info && info.used != null ? fmtTokens(info.used) : '—');
            ctxStat(contextBox, '窗口', info && info.total != null ? fmtTokens(info.total) : '—');
          }
          // Performance: first-token latency and output speed were the two
          // numbers the stock context popover never showed on PC.
          const perfBox = ctxSection('性能 · 本会话');
          const ttft = stats && stats.ttftSteps > 0 ? stats.ttftMs / stats.ttftSteps : null;
          const tps = stats && stats.decodeMs > 0 ? stats.decodeTokens / (stats.decodeMs / 1000) : null;
          ctxStat(perfBox, '首 token 平均', fmtDuration(ttft));
          ctxStat(perfBox, '输出速度', tps == null ? '—' : tps.toFixed(1) + ' tok/s');
          ctxStat(perfBox, '模型用时', stats ? fmtDuration(stats.llmMs) : '—');
          ctxStat(perfBox, '工具用时', stats ? fmtDuration(stats.toolMs) : '—');
          ctxStat(perfBox, '轮次 / 步数', stats ? (stats.turns + ' 轮 · ' + stats.steps + ' 步') : '—');
          // Provider-reported token usage (cache read/write) as a session total.
          const usage = info && info.usage;
          let cacheBlock = null;
          if (usage) {
            const uncached = Number(usage.uncachedInputTokens) || 0;
            const cacheRead = Number(usage.cacheReadTokens) || 0;
            const cacheWrite = Number(usage.cacheWriteTokens) || 0;
            const output = Number(usage.outputTokens) || 0;
            const promptTotal = uncached + cacheRead + cacheWrite;
            const hitPct = promptTotal > 0 ? Math.round(cacheRead / promptTotal * 100) : null;
            const cache = make('div', 'fairy-ctx-cache');
            const cacheHead = make('div', 'fairy-ctx-cache-head');
            cacheHead.textContent = 'Token 用量 · 会话累计';
            cache.appendChild(cacheHead);
            const grid = make('div', 'fairy-ctx-cache-grid');
            [['缓存命中', fmtTokens(cacheRead) + (hitPct == null ? '' : ' · ' + hitPct + '%')], ['缓存写入', fmtTokens(cacheWrite)], ['未缓存输入', fmtTokens(uncached)], ['输出', fmtTokens(output)]]
              .forEach(([label, value]) => {
                const cell = make('div', 'fairy-ctx-cache-cell');
                const k = make('span', 'fairy-ctx-cache-k');
                k.textContent = label;
                const v = make('span', 'fairy-ctx-cache-v');
                v.textContent = value;
                cell.append(k, v);
                grid.appendChild(cell);
              });
            cache.appendChild(grid);
            cacheBlock = cache;
          }
          const compress = make('button', 'fairy-ctx-compress', { type: 'button' });
          compress.textContent = '压缩上下文';
          compress.addEventListener('click', async (event) => {
            event.preventDefault(); event.stopPropagation();
            if (compress.getAttribute('data-busy') === '1') return;
            const sessionId = activeSessionId();
            let session;
            try {
              const sessions = ctx.get('sessions');
              const binding = sessionId && sessions && sessions.binding && sessions.binding(sessionId);
              session = binding && binding.session;
            } catch (error) { /* fall through */ }
            if (session && typeof session.command === 'function') {
              compress.setAttribute('data-busy', '1'); compress.disabled = true; compress.textContent = '压缩中…';
              try {
                const result = await session.command('/compact');
                const matched = !!(result && result.ok === true && result.value && result.value.matched !== false);
                if (matched) {
                  compress.textContent = '已提交压缩';
                  window.setTimeout(() => { if (ctxPop && ctxPop.hasAttribute('data-open')) ctxPop.removeAttribute('data-open'); }, 500);
                } else {
                  compress.textContent = '压缩失败';
                  window.setTimeout(() => { compress.textContent = '压缩上下文'; compress.disabled = false; compress.removeAttribute('data-busy'); }, 1600);
                }
              } catch (error) {
                compress.textContent = '压缩失败';
                window.setTimeout(() => { compress.textContent = '压缩上下文'; compress.disabled = false; compress.removeAttribute('data-busy'); }, 1600);
              }
              return;
            }
            const add = card.querySelector(hostSelector('GRgSLq_add'));
            if (add) add.click();
            window.setTimeout(() => {
              const item = [...document.querySelectorAll('[role="menuitem"], button')]
                .filter((node) => !node.closest('.fairy-ctx-pop'))
                .find((node) => /^(压缩上下文|压缩|Compact)/i.test((node.innerText || '').trim()));
              if (item) item.click();
            }, 150);
            ctxPop.removeAttribute('data-open');
          });
          ctxPop.append(head, detail, bar, contextBox, perfBox, ...(cacheBlock ? [cacheBlock] : []), compress);
          ctxPop.setAttribute('data-open', '1');
          placeFloating(ctxPop, ctxRow, { width: 360, maxHeight: Math.min(560, window.innerHeight - 24) });
        };
        ctxRow.style.pointerEvents = 'auto';
        ctxWave.style.pointerEvents = 'auto';
        ctxRow.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          if (ctxPop && ctxPop.hasAttribute('data-open')) { ctxPop.removeAttribute('data-open'); return; }
          openCtxPop();
        });

        // Two side-by-side chip buttons, same family as the wing-l mode /
        // permission chips: the wide one selects the model, the narrow one
        // toggles agent teamwork. Each has its own handler; stock DSH's team
        // row inside the native model menu stays hidden while Fairy is on.
        const modelRow = make('div', 'fairy-wrow fairy-wrow-model', {});
        const modelChip = make('div', 'fairy-chip fairy-model-chip');
        const modelName = make('span', 'fairy-model-name');
        const modelChev = icon(CHEVRON); modelChev.setAttribute('class', 'fairy-chev');
        modelChip.append(modelName, modelChev);
        modelChip.title = '选择模型';
        const teamBtn = make('button', 'fairy-chip fairy-chip-team fairy-team-btn', {
          type: 'button', 'aria-pressed': 'false', 'data-on': 'false', 'data-available': 'false',
          title: '启用智能体团队协作',
        });
        const teamDot = make('i', 'fairy-team-dot');
        const teamName = make('span', 'fairy-team-name'); teamName.textContent = '团队';
        teamBtn.append(teamDot, teamName);
        modelRow.append(modelChip, teamBtn);
        let modelPop = null;
        let modelPopGeneration = 0;
        const closeModelPop = () => { modelPopGeneration++; if (modelPop) modelPop.removeAttribute('data-open'); };
        const openModelPop = async (anchor) => {
          const dirs = ctx.get('modelDirectories');
          const sessionId = activeSessionId();
          const generation = ++modelPopGeneration;
          const isCurrent = () => !timersDisposed && card.isConnected && composerCardNode() === card && sessionId === activeSessionId()
            && generation === modelPopGeneration && modelPop?.hasAttribute('data-open');
          const place = () => placeFloating(modelPop, anchor || modelRow, { width: 340, maxHeight: Math.min(460, window.innerHeight - 24) });
          if (!modelPop) {
            modelPop = make('div', 'fairy-model-pop', { role: 'dialog', 'aria-label': '选择模型' });
            document.body.appendChild(modelPop);
          }
          modelPop.textContent = '';
          const head = make('div', 'fairy-model-pop-head');
          head.textContent = '选择模型';
          const list = make('div', 'fairy-model-pop-list');
          const loading = make('div', 'fairy-model-empty');
          loading.textContent = '模型列表加载中…';
          list.appendChild(loading);
          modelPop.append(head, list);
          modelPop.setAttribute('data-open', '1');
          place();
          if (!dirs || !sessionId) {
            loading.textContent = '模型列表暂不可用';
            return;
          }
          try {
            const directory = dirs.directoryFor(sessionId);
            await directory.load?.();
            if (!isCurrent()) return;
            const snap = directory.store.getSnapshot();
            const groups = Array.isArray(snap.groups) ? snap.groups : [];
            const current = snap.current || {};
            list.textContent = '';
            groups.forEach((group) => {
              const models = Array.isArray(group.models) ? group.models : [];
              if (!models.length) return;
              const label = make('div', 'fairy-model-group');
              label.textContent = group.name || group.label || group.id || '';
              list.appendChild(label);
              models.forEach((model) => {
                const btn = make('button', 'fairy-model-option', { type: 'button' });
                btn.textContent = model.name || model.label || model.id || '';
                btn.setAttribute('data-on', current.provider === group.id && current.model === model.id ? 'true' : 'false');
                btn.addEventListener('click', async (event) => {
                  event.preventDefault(); event.stopPropagation();
                  if (!isCurrent()) return;
                  const snapshot = directory.store.getSnapshot();
                  if (snapshot.pending || snapshot.status === 'selecting') return;
                  btn.disabled = true;
                  const latest = snapshot.current;
                  const effort = model.reasoning?.efforts?.some((level) => level.id === latest?.reasoningEffort)
                    ? latest.reasoningEffort : model.reasoning?.defaultEffort;
                  try {
                    const result = await directory.select({
                      provider: group.id, model: model.id,
                      ...(effort === undefined ? {} : { reasoningEffort: effort }),
                    });
                    if (!isCurrent()) return;
                    if (!result?.ok) { showFairyToast('模型切换失败'); btn.disabled = false; return; }
                    closeModelPop();
                    queueValues();
                  } catch (error) {
                    if (isCurrent()) { showFairyToast('模型切换失败'); btn.disabled = false; }
                  }
                });
                list.appendChild(btn);
              });
            });
            if (!list.children.length) {
              const empty = make('div', 'fairy-model-empty');
              empty.textContent = '模型列表暂不可用';
              list.appendChild(empty);
            }
            place();
          } catch (error) {
            if (!isCurrent()) return;
            list.textContent = '';
            const empty = make('div', 'fairy-model-empty');
            empty.textContent = '模型列表暂不可用';
            list.appendChild(empty);
          }
        };
        activate(modelChip, () => { if (modelPop && modelPop.hasAttribute('data-open')) closeModelPop(); else openModelPop(modelChip); });

        // One painter for every seat this parameter is mirrored into (right
        // wing + phone row). No optimistic state beyond the in-flight request:
        // the durable projection is the single source of truth.
        let mobileTeamBtn = null;
        const paintTeam = (enabled, available) => {
          for (const btn of [teamBtn, mobileTeamBtn]) {
            if (!btn) continue;
            const on = available && !!enabled;
            setAttrIf(btn, 'data-on', String(on));
            setAttrIf(btn, 'aria-pressed', String(on));
            setAttrIf(btn, 'data-available', String(!!available));
            const title = !available ? '当前会话不支持团队协作'
              : on ? '智能体团队协作：开（点击关闭）' : '智能体团队协作：关（点击开启）';
            if (btn.title !== title) btn.title = title;
          }
        };
        const toggleTeam = async (event) => {
          event.preventDefault(); event.stopPropagation();
          if (teamBusy) return;
          const state = readTeamMode();
          if (!state.sessionId || !state.available) {
            showFairyToast('当前会话不可切换团队协作');
            return;
          }
          teamBusy = true;
          teamBtn.disabled = true;
          if (mobileTeamBtn) mobileTeamBtn.disabled = true;
          teamSeen = { sessionId: state.sessionId, enabled: !state.enabled };
          paintTeam(!state.enabled, true);
          try {
            let teams = null;
            try { teams = ctx.get('remote.agentTeams'); } catch (error) { /* older host */ }
            if (!teams) {
              const remote = ctx.get('remote');
              teams = remote && (remote.agentTeams
                || (typeof remote.get === 'function' ? remote.get('agentTeams') : null));
            }
            const result = teams && typeof teams.setEnabled === 'function'
              ? await teams.setEnabled(state.sessionId, !state.enabled) : null;
            if (!result || !result.ok) {
              teamSeen = { sessionId: state.sessionId, enabled: state.enabled };
              paintTeam(state.enabled, true);
              const detail = result && result.error && result.error.message ? '：' + result.error.message : '';
              showFairyToast('团队协作切换失败' + detail);
            }
          } catch (error) {
            teamSeen = { sessionId: state.sessionId, enabled: state.enabled };
            paintTeam(state.enabled, true);
            showFairyToast('团队协作切换失败');
          } finally {
            teamBusy = false;
            teamBtn.disabled = false;
            if (mobileTeamBtn) mobileTeamBtn.disabled = false;
            queueValues();
          }
        };
        teamBtn.addEventListener('click', toggleTeam);

        const thinkRow = make('div', 'fairy-wrow fairy-wrow-think', {});
        const thinkBar = make('div', 'fairy-bar fairy-think-bar is-live', {
          role: 'slider', tabindex: '0', 'aria-label': '思考强度', 'aria-valuemin': '0', 'aria-valuemax': '0',
        });
        const thinkFill = make('i', 'fairy-bar-fill');
        const thinkEdge = make('i', 'fairy-bar-edge');
        const knob = make('i', 'fairy-bar-knob');
        thinkBar.append(thinkFill, thinkEdge, knob);
        thinkRow.appendChild(thinkBar);
        thinkRow.title = '拖动或用方向键调整思考强度';
        let thinkSelectionSeq = 0;
        let thinkDragging = false;
        let dragIdentity = '';
        let reasoning = { sessionId: undefined, current: null, levels: [], selectedId: undefined, key: '' };
        let mobileThinkBtns = [];
        const pctForLevel = (index) => reasoning.levels.length > 1 ? index * 100 / (reasoning.levels.length - 1) : 0;
        const levelIndexAt = (pct) => Math.round(Math.max(0, Math.min(100, pct)) * Math.max(0, reasoning.levels.length - 1) / 100);
        const pctFromThinkEvent = (event) => {
          const rect = thinkBar.getBoundingClientRect();
          return rect.width ? ((event.clientX - rect.left) / rect.width) * 100 : 0;
        };
        const paintThink = (pct) => {
          setBar(thinkBar, pctForLevel(levelIndexAt(pct)));
        };
        const reasoningIdentity = () => [reasoning.sessionId, reasoning.current?.provider, reasoning.current?.model, reasoning.key].join('|');
        const setEffortDirect = async (level, identity) => {
          const { sessionId, current, levels } = reasoning;
          if (!sessionId || !current || sessionId !== activeSessionId() || (identity && identity !== reasoningIdentity())
            || !levels.some((entry) => entry.id === level)) return false;
          try {
            const directory = ctx.get('modelDirectories').directoryFor(sessionId);
            const snapshot = directory.store.getSnapshot();
            if (snapshot.pending || snapshot.status === 'selecting') return false;
            const latest = snapshot.current;
            if (!latest || latest.provider !== current.provider || latest.model !== current.model) return false;
            const result = await directory.select({ provider: current.provider, model: current.model, reasoningEffort: level });
            return !!result?.ok;
          } catch (error) { return false; }
        };
        const chooseThink = (index, identity = reasoningIdentity()) => {
          const level = reasoning.levels[index];
          if (!level || reasoning.busy || identity !== reasoningIdentity()) return;
          const selectionSeq = ++thinkSelectionSeq;
          thinkManualUntil = Date.now() + 900;
          paintThink(pctForLevel(index));
          setEffortDirect(level.id, identity).then((ok) => {
            if (timersDisposed || !card.isConnected || composerCardNode() !== card || selectionSeq !== thinkSelectionSeq
              || identity !== reasoningIdentity() || reasoning.sessionId !== activeSessionId()) return;
            thinkManualUntil = 0;
            if (!ok) showFairyToast('思考强度切换失败');
            queueValues();
          });
        };
        const syncReasoning = (state) => {
          reasoning = state;
          const disabled = state.levels.length === 0 || state.busy;
          const key = state.key;
          if (thinkBar.dataset.levels !== key) {
            thinkBar.dataset.levels = key;
            thinkBar.querySelectorAll('.fairy-think-dot,.fairy-think-band').forEach((node) => node.remove());
            state.levels.forEach((level, index) => {
              const dot = make('i', 'fairy-think-dot', { 'data-level': level.id, title: level.name || level.id });
              dot.style.left = pctForLevel(index) + '%';
              thinkBar.insertBefore(dot, knob);
              if (index < state.levels.length - 1) {
                const band = make('i', 'fairy-think-band');
                band.style.left = ((index + 0.5) * 100 / (state.levels.length - 1)) + '%';
                thinkBar.insertBefore(band, knob);
              }
            });
            mobileThinkPop.textContent = '';
            mobileThinkBtns = state.levels.map((level, index) => {
              const btn = make('button', 'fairy-mthink-option', { type: 'button', role: 'menuitemradio', 'data-level': level.id });
              btn.textContent = level.name || level.id;
              btn.title = level.description || level.id;
              btn.addEventListener('click', (event) => {
                event.preventDefault(); event.stopPropagation();
                chooseThink(index);
                mobileThinkPop.removeAttribute('data-open');
              });
              mobileThinkPop.appendChild(btn);
              return btn;
            });
          }
          const index = state.levels.findIndex((level) => level.id === state.selectedId);
          const label = index >= 0 ? state.levels[index].name || state.selectedId : !state.levels.length ? '无思考档位' : state.selectedId || '供应商默认';
          if (mobileThinkText.textContent !== label) mobileThinkText.textContent = label;
          mobileThinkBtn.disabled = disabled;
          setAttrIf(thinkBar, 'aria-disabled', String(disabled));
          setAttrIf(thinkBar, 'tabindex', disabled ? '-1' : '0');
          setAttrIf(thinkBar, 'aria-valuemax', String(Math.max(0, state.levels.length - 1)));
          setAttrIf(thinkBar, 'aria-valuenow', String(Math.max(0, index)));
          setAttrIf(thinkBar, 'aria-valuetext', label);
          const title = disabled ? '当前模型没有可配置的思考档位' : '思考强度：' + label + ' · ' + state.levels.map((level) => level.name || level.id).join(' / ');
          if (thinkBar.title !== title) thinkBar.title = title;
          if (!thinkDragging && Date.now() >= thinkManualUntil) setBar(thinkBar, pctForLevel(Math.max(0, index)));
          mobileThinkBtns.forEach((button) => {
            const on = button.dataset.level === state.selectedId;
            setAttrIf(button, 'data-on', String(on)); setAttrIf(button, 'aria-checked', String(on));
          });
          thinkBar.querySelectorAll('.fairy-think-dot').forEach((dot) => setAttrIf(dot, 'data-on', String(dot.dataset.level === state.selectedId)));
        };
        thinkBar.addEventListener('pointerdown', (event) => {
          if (!reasoning.levels.length || reasoning.busy) return;
          event.preventDefault(); event.stopPropagation();
          thinkDragging = true; dragIdentity = reasoningIdentity(); thinkRow.setAttribute('data-dragging', '1');
          try { thinkBar.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          paintThink(pctFromThinkEvent(event));
        });
        thinkBar.addEventListener('pointermove', (event) => {
          if (!thinkDragging) return;
          event.preventDefault(); paintThink(pctFromThinkEvent(event));
        });
        const cancelThink = () => { thinkDragging = false; thinkRow.removeAttribute('data-dragging'); queueValues(); };
        thinkBar.addEventListener('pointerup', (event) => {
          if (!thinkDragging) return;
          const index = levelIndexAt(pctFromThinkEvent(event));
          thinkDragging = false; thinkRow.removeAttribute('data-dragging');
          try { thinkBar.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          if (dragIdentity === reasoningIdentity()) chooseThink(index, dragIdentity);
          else queueValues();
        });
        thinkBar.addEventListener('pointercancel', cancelThink);
        thinkBar.addEventListener('keydown', (event) => {
          const index = Math.max(0, reasoning.levels.findIndex((level) => level.id === reasoning.selectedId));
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? reasoning.levels.length - 1
            : ['ArrowRight', 'ArrowUp'].includes(event.key) ? Math.min(reasoning.levels.length - 1, index + 1)
              : ['ArrowLeft', 'ArrowDown'].includes(event.key) ? Math.max(0, index - 1) : null;
          if (reasoning.busy || next === null || next < 0) return;
          event.preventDefault(); chooseThink(next);
        });
        right.append(ctxRow, modelRow, thinkRow);

        // Mobile: compact workspace / mode / permission chips replace the wings.
        const mobileChips = make('div', 'fairy-mobile-chips');
        const mProject = make('div', 'fairy-chip fairy-mchip');
        const mProjectName = make('span', 'fairy-mchip-name');
        mProject.append(mProjectName);
        mProject.title = '切换工作区';
        activate(mProject, () => openWorkspaceMenu(mProject));
        const mMode = make('div', 'fairy-chip fairy-mchip');
        const mModeName = make('span', 'fairy-mchip-name');
        mMode.append(mModeName);
        mMode.title = '切换模式';
        activate(mMode, () => openModeMenu(mMode));
        const mPerm = make('div', 'fairy-chip fairy-mchip');
        const mPermName = make('span', 'fairy-mchip-name');
        mPerm.append(mPermName);
        mPerm.title = '切换访问权限';
        activate(mPerm, () => openPermissionMenu(mPerm));
        mobileChips.append(mProject, mMode, mPerm);

        // Mobile second row: model · thinking · command · upload.
        const mobileRow = make('div', 'fairy-mobile-row');
        const mobileModelBtn = make('button', 'fairy-chip fairy-mobile-modelbtn', { type: 'button', 'aria-haspopup': 'dialog', title: '选择模型' });
        const mobileModel = make('span', 'fairy-mobile-model');
        const mobileModelCaret = icon(CHEVRON); mobileModelCaret.setAttribute('class', 'fairy-chev');
        mobileModelBtn.append(mobileModel, mobileModelCaret);
        const mobileThinkBtn = make('button', 'fairy-chip fairy-mobile-thinkbtn', { type: 'button', 'aria-haspopup': 'menu', title: '思考深度' });
        const mobileThinkText = make('span', 'fairy-mobile-effort'); mobileThinkText.textContent = '最高';
        const mobileThinkCaret = icon(CHEVRON); mobileThinkCaret.setAttribute('class', 'fairy-chev');
        mobileThinkBtn.append(mobileThinkText, mobileThinkCaret);
        const mobileCmd = make('button', 'fairy-chip fairy-mobile-cmd', { type: 'button', title: '命令' });
        mobileCmd.innerHTML = '<span aria-hidden="true">/</span>';
        const mobileUpload = make('button', 'fairy-chip fairy-mobile-upload', { type: 'button', 'aria-label': '上传文件', title: '上传文件' });
        mobileUpload.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/></svg>';
        // Phone mirrors the same parameter in a compact seat next to the model
        // button; both seats share the projection read and the toggle handler.
        // Keep the shared team class: the on/off, unavailable and light-theme
        // states are all styled on `.fairy-team-btn`; without it the phone
        // button only changed its dot and never its border, fill or label.
        mobileTeamBtn = make('button', 'fairy-chip fairy-team-btn fairy-mobile-team', {
          type: 'button', 'aria-pressed': 'false', 'data-on': 'false', 'data-available': 'false',
          title: '启用智能体团队协作',
        });
        const mTeamDot = make('i', 'fairy-team-dot');
        const mTeamName = make('span', 'fairy-team-name'); mTeamName.textContent = '团队';
        mobileTeamBtn.append(mTeamDot, mTeamName);
        mobileTeamBtn.addEventListener('click', toggleTeam);
        mobileRow.append(mobileModelBtn, mobileTeamBtn, mobileThinkBtn, mobileCmd, mobileUpload);
        for (const btn of [mobileCmd, mobileUpload]) armToolsFocus(btn, card);
        const blurComposer = () => {
          userInteracted = false;
          endCommandFocus();
          const active = document.activeElement;
          if (active && active !== document.body && typeof active.blur === 'function') active.blur();
        };
        mobileModelBtn.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          closeFairyPopovers();
          blurComposer();
          if (modelPop && modelPop.hasAttribute('data-open')) closeModelPop(); else openModelPop(mobileModelBtn);
        });
        mobileRow.addEventListener('pointerdown', (event) => {
          if (event.target.closest('button') && !event.target.closest('.fairy-mobile-cmd')) blurComposer();
        }, { passive: true });

        const mobileThinkPop = make('div', 'fairy-mthink-pop', { role: 'menu' });
        document.body.appendChild(mobileThinkPop);
        mobileThinkBtn.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          closeFairyPopovers();
          blurComposer();
          const open = mobileThinkPop.hasAttribute('data-open');
          if (open) { mobileThinkPop.removeAttribute('data-open'); return; }
          if (!reasoning.levels.length || reasoning.busy) return;
          mobileThinkPop.setAttribute('data-open', '1');
          placeFloating(mobileThinkPop, mobileThinkBtn, { width: 148, maxHeight: Math.min(320, window.innerHeight - 24) });
        });
        mobileCmd.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          if (!takeToolsFocus(card)) { showFairyToast('先点输入框，再使用命令'); return; }
          // Same path as desktop: native "+" preserves the draft. Do not blur
          // first — the native handler refocuses the editor and restores the
          // caret span the menu anchors to.
          openCommandMenuOrToast(card);
        });

        mobileUpload.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          blurComposer();
          openAttachmentPicker(card);
        });

        card.append(left, right, mobileChips, mobileRow);
        // Wings attached: release the boot gate now, not on the next poll.
        if (left.isConnected && right.isConnected) revealGate();
        lockPhoneRows(mobileChips, mobileRow);
        const inputScroll = card.querySelector('[data-input-scroll]');
        if (inputScroll && !inputScroll.querySelector('.fairy-input-grip')) {
          const grip = make('div', 'fairy-input-grip', { title: '拖动调整输入框高度 · 单击展开或还原', 'aria-label': '拖动调整输入框高度' });
          const heightChip = make('button', 'fairy-height-chip', { type: 'button', 'aria-label': '调整输入框高度', title: '调整输入框高度' });
          heightChip.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M4.5 6 8 2.5 11.5 6M4.5 10 8 13.5 11.5 10"/></svg><span>调整高度</span>';
          let startY = 0; let startH = 0; let resizing = false; let moved = false;
          let lastHeight = 0; let expanded = false;
          let fitText = null; let fitViewport = ''; let fitManual = null; let fitExpanded = null;
          // Tablets get a shorter ceiling: a 1112-tall viewport allowed a 340px
          // editor, which swallows half the conversation. Coarse-pointer wide
          // screens cap at 240 (≈30% of the viewport), desktop keeps 340/42%.
          const coarseWide = () => coarsePointer() && window.innerWidth > 720;
          const maxHeight = () => {
            const cap = coarseWide() ? 240 : 340;
            const ratio = coarseWide() ? 0.30 : 0.42;
            return Math.max(90, Math.min(cap, window.innerHeight * ratio));
          };
          // Padding only moves with the viewport-driven composition, so read it
          // once per viewport instead of running getComputedStyle on every
          // keystroke (a style recalc over the whole document).
          let fitPad = -1;
          let fitPadViewport = '';
          const fitHeight = () => {
            const max = maxHeight();
            // Measure the editor content, never the container: growing the
            // container also grows its scrollHeight when the editor fills it,
            // which used to ratchet the box to max height with blank space and
            // clip the lower half on tablets.
            const editor = inputScroll.querySelector('[data-composer-input]');
            const editorContent = editor
              ? Math.max(editor.scrollHeight || 0, Math.round(editor.getBoundingClientRect().height) || 0)
              : inputScroll.scrollHeight;
            const viewport = window.innerWidth + 'x' + window.innerHeight;
            if (fitPad < 0 || viewport !== fitPadViewport) {
              fitPadViewport = viewport;
              const cs = getComputedStyle(inputScroll);
              fitPad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
            }
            const contentHeight = editorContent + fitPad;
            const wanted = Math.min(max, Math.max(52, Math.ceil(contentHeight)));
            return { wanted, max, contentHeight };
          };
          const setHeight = (height, opts) => {
            const options = opts || {};
            const max = maxHeight();
            const value = Math.max(44, Math.min(max, height));
            const rounded = Math.round(value);
            const heightText = rounded + 'px';
            if (inputScroll.style.getPropertyValue('--fairy-input-h') !== heightText) inputScroll.style.setProperty('--fairy-input-h', heightText);
            toggleAttrIf(inputScroll, 'data-fairy-manual-h', !!options.persist);
            toggleAttrIf(inputScroll, 'data-fairy-autoh', !options.persist);
            if (card.style.getPropertyValue('--fairy-input-h') !== heightText) card.style.setProperty('--fairy-input-h', heightText);
            const extraText = Math.max(0, rounded - 52) + 'px';
            if (card.style.getPropertyValue('--fairy-input-extra') !== extraText) card.style.setProperty('--fairy-input-extra', extraText);
            lastHeight = rounded;
          };
          const resetHeight = () => {
            inputScroll.style.removeProperty('--fairy-input-h');
            inputScroll.removeAttribute('data-fairy-manual-h');
            inputScroll.removeAttribute('data-fairy-autoh');
            card.style.removeProperty('--fairy-input-h');
            card.style.removeProperty('--fairy-input-extra');
            lastHeight = 0;
            try { localStorage.removeItem('dsh-fairy-input-height'); } catch (error) { /* ignore */ }
          };
          try {
            const saved = Number(localStorage.getItem('dsh-fairy-input-height') || '');
            if (saved >= 44) setHeight(saved, { persist: true });
          } catch (error) { /* ignore */ }
          // Round 3 (#2): when the text outgrows the box, grow it automatically
          // up to the ceiling above (42vh desktop / 30vh + 240px cap on tablets). Only writes when the target moves by >4px, so typing
          // does not trigger a layout per keystroke.
          const syncFit = (rawText) => {
            if (!inputScroll.isConnected) return;
            const manual = inputScroll.hasAttribute('data-fairy-manual-h');
            const viewport = window.innerWidth + 'x' + window.innerHeight;
            if (rawText === fitText && viewport === fitViewport && manual === fitManual && expanded === fitExpanded) return false;
            fitText = rawText; fitViewport = viewport; fitManual = manual; fitExpanded = expanded;
            if (manual) {
              toggleAttrIf(card, 'data-fairy-overflow', inputScroll.scrollHeight > inputScroll.clientHeight + 6);
              return false;
            }
            const current = Math.round(inputScroll.getBoundingClientRect().height);
            const { wanted, max, contentHeight } = fitHeight();
            let fitted = current;
            if (wanted > current + 4 && wanted > lastHeight + 4) {
              setHeight(wanted, {});
              fitted = Math.round(wanted);
            } else if (!expanded && wanted + 4 < current && inputScroll.getAttribute('data-fairy-autoh')) {
              setHeight(wanted, {});
              fitted = Math.round(wanted);
            }
            // Predict overflow from the same pre-write content measurement.
            // Reading scrollHeight/clientHeight after setHeight forced a second
            // synchronous layout on every keystroke that crossed a fit boundary.
            const overflowing = contentHeight > fitted + 6;
            toggleAttrIf(card, 'data-fairy-overflow', overflowing);
            if (overflowing && lastHeight >= max - 2) setAttrIf(card, 'data-fairy-overflow', 'max');
            return fitted !== current;
          };
          const toggleExpanded = () => {
            if (!expanded) {
              setHeight(maxHeight(), {});
              expanded = true;
              heightChip.setAttribute('data-expanded', '1');
            } else {
              resetHeight();
              expanded = false;
              heightChip.removeAttribute('data-expanded');
            }
          };
          grip.addEventListener('pointerdown', (event) => {
            event.preventDefault(); event.stopPropagation();
            resizing = true; moved = false; startY = event.clientY; startH = inputScroll.getBoundingClientRect().height;
            try { grip.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          });
          grip.addEventListener('pointermove', (event) => {
            if (!resizing) return;
            event.preventDefault();
            if (Math.abs(event.clientY - startY) > 3) {
              moved = true; expanded = false;
              heightChip.removeAttribute('data-expanded');
            }
            setHeight(startH - (event.clientY - startY), { persist: true });
          });
          const stop = (event) => {
            if (!resizing) return;
            resizing = false;
            if (moved) {
              try { localStorage.setItem('dsh-fairy-input-height', String(lastHeight)); } catch (error) { /* ignore */ }
            }
            try { grip.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          };
          grip.addEventListener('pointerup', stop);
          grip.addEventListener('pointercancel', stop);
          grip.addEventListener('click', (event) => {
            if (moved) { moved = false; return; }
            event.preventDefault(); event.stopPropagation();
            toggleExpanded();
          });
          grip.addEventListener('dblclick', () => { resetHeight(); expanded = false; heightChip.removeAttribute('data-expanded'); });
          card.appendChild(grip);
          heightChip.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            toggleExpanded();
          });
          document.body.appendChild(heightChip);
          // The chip is a fixed-size affordance; reading offsetWidth on every
          // placement forced a layout each time the composer moved.
          let heightChipWidth = 0;
          placeHeightChip = (measuredCardRect) => {
            if (!heightChip.isConnected) return;
            const cardRect = measuredCardRect || card.getBoundingClientRect();
            if (!heightChipWidth) heightChipWidth = heightChip.offsetWidth || 92;
            const w = heightChipWidth;
            const leftText = Math.round(Math.min(window.innerWidth - w - 10, cardRect.right - w - 12)) + 'px';
            const topText = Math.round(Math.max(8, cardRect.top - 30)) + 'px';
            if (heightChip.style.left !== leftText) heightChip.style.left = leftText;
            if (heightChip.style.top !== topText) heightChip.style.top = topText;
          };
          syncHeightAffordance = (rawText) => {
            if (!heightChip.isConnected) return;
            const heightChanged = syncFit(rawText || '');
            const long = (rawText || '').length >= 96;
            const overflow = card.getAttribute('data-fairy-overflow');
            const show = long || overflow;
            if (show !== (heightChip.getAttribute('data-show') === '1')) {
              if (show) heightChip.setAttribute('data-show', '1');
              else heightChip.removeAttribute('data-show');
            }
            if (expanded && heightChip.getAttribute('data-expanded') !== '1') heightChip.setAttribute('data-expanded', '1');
            return heightChanged;
          };
          placeInputGrip = () => {
            if (!grip.isConnected) return;
            const cardRect = card.getBoundingClientRect();
            const top = inputScroll.getBoundingClientRect().top - cardRect.top;
            // The grip is absolutely positioned against the composer card, so its
            // top must track the input's offset inside the card. Several coarse /
            // compact media rules write `top:0!important`; a plain inline style
            // loses to those, which parked the grip at the card top — visually on
            // the TODO strip above it. An inline !important wins over them and
            // keeps the grip pinned to the input box on tablets and phones.
            const topText = Math.max(-4, Math.round(top) - 5) + 'px';
            if (grip.style.getPropertyValue('top') !== topText) grip.style.setProperty('top', topText, 'important');
            if (placeHeightChip) placeHeightChip(cardRect);
          };
        }

        // Popovers are created lazily, after this record is installed. Keep
        // live references so switching cards or HMR also removes late mounts.
        wings = { card, left, right, get ctxPop() { return ctxPop; }, get modelPop() { return modelPop; }, mobileThinkPop };
        inputs = { project, projectName, modeName, permName, modelName, ctxWave, thinkBar, thinkFill, thinkEdge, knob, syncReasoning, syncTeam: paintTeam, mobileModel, mobileEffort: mobileThinkText, mobileProjectName: mProjectName, mobileModeName: mModeName, mobilePermName: mPermName };
      };

      const clearWings = () => {
        closeFairyPopovers();
        if (!wings) return;
        reasoningUnsubscribe?.(); reasoningUnsubscribe = null; reasoningDirectory = null;
        const oldCard = wings.card;
        if (inputGripFrame) { window.cancelAnimationFrame(inputGripFrame); inputGripFrame = 0; }
        wings.left.remove(); wings.right.remove(); oldCard.querySelectorAll('.fairy-mobile-chips,.fairy-mobile-row,.fairy-input-grip,.fairy-send').forEach(n=>n.remove());
        wings.ctxPop?.remove(); wings.modelPop?.remove(); wings.mobileThinkPop?.remove();
        document.querySelectorAll('.fairy-height-chip, .fairy-mthink-pop').forEach((node)=>node.remove());
        if (oldCard.isConnected) oldCard.removeAttribute(COMPOSER_ATTR);
        wings = null; inputs = {};
        placeInputGrip = null; placeHeightChip = null; syncHeightAffordance = null;
      };

      // marker + value sync ──────────────────────────────────────────────
      const q = (sel) => document.querySelector(sel);
      const text = (node) => (node && node.textContent ? node.textContent.trim() : '');

      const workspaceBasename = (value) => {
        const trimmed = String(value || '').replace(/[\\/]+$/, '') || String(value || '');
        const parts = trimmed.split(/[\\/]/);
        return parts[parts.length - 1] || trimmed;
      };
      const workspaceDisplayName = (title, mainPath) => {
        const raw = typeof title === 'string' ? title.trim() : '';
        if (raw === 'default-workspace') return '默认工作区';
        if (raw) return raw;
        return workspaceBasename(mainPath) || '';
      };
      const workspaceFoldersOf = (service, workspace) => {
        let folders = [];
        try {
          const snap = service?.environments?.getSnapshot?.();
          const environments = Array.isArray(snap) ? snap : (snap && Array.isArray(snap.items) ? snap.items : []);
          const env = environments.find((entry) => entry && entry.environmentId === workspace.defaultEnvironmentId);
          if (env && Array.isArray(env.resources)) {
            folders = env.resources.map((resource) => resource && typeof resource.path === 'string' ? resource.path : '').filter(Boolean);
          }
        } catch (error) { /* environments may still be mounting */ }
        if (!folders.length && typeof workspace.path === 'string' && workspace.path) folders = [workspace.path];
        return folders;
      };
      const workspaceCleanPath = (value) => {
        let s = String(value || '').trim().replace(/\\/g, '/');
        while (s.length > 1 && s.endsWith('/') && !/^[A-Za-z]:\/$/.test(s)) s = s.slice(0, -1);
        return s;
      };
      const workspacePathContains = (child, parent) => {
        let a = workspaceCleanPath(child);
        let b = workspaceCleanPath(parent);
        if (!a || !b) return false;
        if (a.includes(':') || b.includes(':')) { a = a.toLowerCase(); b = b.toLowerCase(); }
        return a === b || b === '/' || a.startsWith(b + '/');
      };
      const readWorkspaceDisplay = () => {
        let cwd = '';
        try {
          const service = ctx.get('workspaces');
          const items = service?.list?.getSnapshot?.()?.items;
          const list = Array.isArray(items) ? items : [];
          const sid = activeSessionId();
          let summary = null;
          if (sid) {
            try { summary = ctx.get('sessions')?.list?.getSnapshot?.()?.byId?.[sid] || null; } catch (error) { /* session list may lag */ }
            if (summary && typeof summary.cwd === 'string') cwd = summary.cwd;
          }
          if (list.length) {
            let workspace = sid
              ? list.find((item) => item && Array.isArray(item.sessionIds) && item.sessionIds.includes(sid))
              : null;
            if (!workspace && cwd) {
              let best = null;
              let bestLength = -1;
              for (const item of list) {
                for (const folder of workspaceFoldersOf(service, item)) {
                  if (workspacePathContains(cwd, folder) && folder.length > bestLength) {
                    best = item;
                    bestLength = folder.length;
                  }
                }
              }
              workspace = best;
            }
            if (workspace) {
              const folders = workspaceFoldersOf(service, workspace);
              const mainPath = typeof workspace.path === 'string' && workspace.path ? workspace.path : (folders[0] || '');
              return { name: workspaceDisplayName(workspace.title, mainPath), folders, mainPath, workspaceId: workspace.workspaceId };
            }
          }
        } catch (error) { /* the workspace service may mount after the composer */ }
        // DOM fallback for older hosts without the workspaces service.
        const heroLabel = q(hostSelector('WOwLGG_workspaceLabel'));
        let domName = heroLabel ? text(heroLabel) : '';
        if (!domName) {
          const selected = q('[data-row-key^="session:"][aria-selected="true"]') || q(`${hostSelector('wnFoaW_sessionRow')}${hostSelector('wnFoaW_selected')}`);
          if (selected) {
            const group = selected.closest(hostSelector('GAkraW_groupSection'));
            const project = group && group.querySelector(hostSelector('wnFoaW_projectText'));
            if (project) domName = text(project);
          }
        }
        if (!domName) {
          const firstProject = q(`[data-row-key^="workspace:"] ${hostSelector('wnFoaW_projectText')}`);
          if (firstProject) domName = text(firstProject);
        }
        if (domName === 'default-workspace') domName = '默认工作区';
        if (!domName && cwd) domName = workspaceBasename(cwd);
        return { name: domName, folders: cwd ? [cwd] : [], mainPath: cwd, workspaceId: '' };
      };

      const fmtTokens = (n) => n == null ? '—' : n >= 1e6 ? ((n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M') : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(Math.round(n));
      const fmtDuration = (ms) => ms == null || !Number.isFinite(ms) ? '—' : ms >= 60000 ? ((ms / 60000).toFixed(1) + ' min') : ms >= 1000 ? ((ms / 1000).toFixed(2) + ' s') : Math.round(ms) + ' ms';
      const mixRgb = (from, to, t, alpha) => { const ch = (i) => Math.round(from[i] + (to[i] - from[i]) * t); return `rgba(${ch(0)}, ${ch(1)}, ${ch(2)}, ${alpha})`; };
      const contextColor = (pct, alpha = 1) => {
        const t = Math.max(0, Math.min(1, (pct == null ? 0 : pct) / 100));
        const start = ROOT.getAttribute('data-fairy-theme') === 'light' ? [27, 52, 70] : [232, 247, 255];
        return mixRgb(start, [226, 85, 92], Math.pow(t, 1.15), alpha);
      };
      const visibleSessionId = () => findVisibleConversationId() || undefined;
      let frameSessionActive = false;
      let frameSessionReady = false;
      let frameSessionId;
      const activeSessionId = () => {
        if (frameSessionActive && frameSessionReady) return frameSessionId;
        const id = visibleSessionId() || fairyMainViewSessionId();
        if (frameSessionActive) { frameSessionReady = true; frameSessionId = id; }
        return id;
      };
      /**
       * One projection value for a Session: the live face first, then the
       * list's cached values for a Session whose Agent is not resident (a
       * passively opened conversation). Undefined when neither source has it.
       */
      const projectionValue = (sessionId, key) => {
        if (!sessionId) return undefined;
        try {
          const sessions = ctx.get('sessions');
          const face = sessions?.binding?.(sessionId)?.session?.projections?.faceOf?.(key);
          const live = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : undefined;
          if (live != null) return live;
          const cached = sessions?.list?.getSnapshot?.()?.projectionsBySession?.[sessionId]?.values;
          return cached ? cached[key] : undefined;
        } catch (error) { return undefined; }
      };
      const readContextInfo = () => {
        const sessionId = activeSessionId();
        const pressure = projectionValue(sessionId, 'contextPressure');
        const breakdown = projectionValue(sessionId, 'contextBreakdown');
        const usageSnap = projectionValue(sessionId, 'tokenUsage');
        const usage = usageSnap && typeof usageSnap === 'object' ? usageSnap : null;
        const used = pressure && (pressure.projectedTokens ?? pressure.pressureTokens);
        const total = pressure && pressure.contextWindow;
        if (typeof used === 'number' && typeof total === 'number' && total > 0) {
          return { pct: Math.max(0, Math.min(100, Math.round(used / total * 100))), used, total, breakdown: breakdown || null, usage };
        }
        if (typeof used === 'number') return { pct: null, used, total: null, breakdown: breakdown || null, usage };
        const btn = document.querySelector(`[data-composer-dock="true"] ${hostSelector('JObwrW_root')} button`) || document.querySelector(`${hostSelector('JObwrW_root')} button`);
        if (!btn) return null;
        const own = (btn.textContent || '').trim();
        const match = own.match(/(\d+(?:\.\d+)?)\s*%/) || (btn.getAttribute('aria-label') || '').match(/(\d+(?:\.\d+)?)\s*%/);
        if (!match) return null;
        return { pct: Math.max(0, Math.min(100, parseFloat(match[1]))), used: null, total: null, breakdown: null };
      };
      // Session-wide performance fold written by the host's sessionStats
      // projection: turns/steps, model & tool wall time, and the per-step
      // first-token / decode accumulators behind the stock stats dialog.
      const readSessionStats = () => {
        const stats = projectionValue(activeSessionId(), 'sessionStats');
        return stats && typeof stats === 'object' ? stats : null;
      };
      const readContext = () => { const info = readContextInfo(); return info && info.pct != null ? info.pct : null; };

      // Agent teamwork (agent集群) is a durable per-root-Session selection in
      // the `agentTeam` projection. Read the same face the native model-menu
      // switch uses; a short-lived overlay covers the round-trip of setEnabled.
      let teamBusy = false;
      let teamSeen = null;
      const readTeamMode = () => {
        const sessionId = activeSessionId();
        if (!sessionId) return { sessionId: null, available: false, enabled: false };
        let available = false;
        let enabled = false;
        try {
          const sessions = ctx.get('sessions');
          const listed = sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
          if (listed?.origin === 'subagent') return { sessionId, available: false, enabled: false };
        } catch (error) { /* projection may not be mounted yet */ }
        const snap = projectionValue(sessionId, 'agentTeam');
        if (snap && typeof snap.enabled === 'boolean') { available = true; enabled = snap.enabled; }
        if (teamSeen && teamSeen.sessionId !== sessionId) teamSeen = null;
        if (teamSeen && teamSeen.sessionId === sessionId) {
          if (available && enabled === teamSeen.enabled) teamSeen = null;
          else { available = true; enabled = teamSeen.enabled; }
        }
        return { sessionId, available, enabled };
      };

      let reasoningDirectory = null;
      let reasoningUnsubscribe = null;
      const readReasoning = () => {
        const sessionId = activeSessionId();
        let directory;
        try { if (sessionId) directory = ctx.get('modelDirectories')?.directoryFor(sessionId); } catch (error) { /* session scope may be mounting */ }
        if (directory !== reasoningDirectory) {
          reasoningUnsubscribe?.(); reasoningUnsubscribe = null;
          reasoningDirectory = directory;
          if (directory) {
            reasoningUnsubscribe = directory.store.subscribe(queueValues);
            directory.load().then(queueValues, queueValues);
          }
        }
        const state = directory?.store.getSnapshot();
        const current = state?.current || null;
        const group = state?.groups?.find((entry) => entry.id === current?.provider);
        const model = group?.models?.find((entry) => entry.id === current?.model);
        const levels = Array.isArray(model?.reasoning?.efforts) ? model.reasoning.efforts.filter((level) => typeof level.id === 'string') : [];
        return { sessionId, current, levels, busy: !!state?.pending || state?.status === 'selecting', selectedId: current?.reasoningEffort ?? model?.reasoning?.defaultEffort,
          key: JSON.stringify(levels.map(({ id, name, description }) => [id, name, description])) };
      };
      track(() => reasoningUnsubscribe?.());

      // The Host publishes finished projection values independently of DOM
      // message phases. Subscribe to the visible Session's stable key faces,
      // once each, so context/team/inbox changes need no structural scan.
      let signalSession = null;
      let signalCleanups = [];
      const clearSessionSignals = () => {
        for (const off of signalCleanups.splice(0)) off();
        signalSession = null;
      };
      const syncSessionSignals = () => {
        let session = null;
        try {
          const id = visibleSessionId();
          if (id) session = ctx.get('sessions')?.binding?.(id)?.session || null;
        } catch (error) { /* the binding may still be mounting */ }
        if (session === signalSession) return;
        clearSessionSignals();
        signalSession = session;
        if (!session) return;
        const changed = () => { if (!timersDisposed && signalSession === session) queueValues(); };
        const subscribe = (face, listener) => {
          if (typeof face?.subscribe !== 'function') return;
          const off = face.subscribe(listener);
          if (typeof off === 'function') signalCleanups.push(off);
        };
        subscribe(session, changed); // running / admission / restored lifecycle
        for (const key of ['contextPressure', 'contextBreakdown', 'tokenUsage', 'sessionStats', 'agentTeam', 'inbox']) {
          try {
            subscribe(session.projections?.faceOf?.(key), key === 'inbox' ? () => {
              if (timersDisposed || signalSession !== session) return;
              reconcileRecall();
              queueValues();
            } : changed);
          } catch (error) { /* optional projection absent on an older Host */ }
        }
      };
      track(clearSessionSignals);

      const setWave = (wave, pct) => {
        if (!wave) return;
        const bars = wave.__fairyBars || (wave.__fairyBars = [...wave.children].filter((node) => node.tagName === 'I'));
        const value = pct == null ? 0 : Math.max(0, Math.min(100, pct));
        const lit = Math.round((value / 100) * bars.length);
        const lightTheme = ROOT.getAttribute('data-fairy-theme') === 'light';
        bars.forEach((bar, index) => {
          const on = index < lit;
          if (bar.classList.contains('on') !== on) bar.classList.toggle('on', on);
          let background;
          if (on) background = contextColor(value, 0.62 + 0.38 * (index / Math.max(1, lit - 1)));
          else {
            const tint = (0.14 + 0.12 * (index / Math.max(1, bars.length - 1))).toFixed(2);
            background = lightTheme ? `rgba(27, 52, 70, ${tint})` : `rgba(164, 186, 202, ${tint})`;
          }
          const opacity = on ? '0.95' : '1';
          if (bar.style.getPropertyValue('background') !== background) bar.style.setProperty('background', background, 'important');
          if (bar.style.getPropertyValue('opacity') !== opacity) bar.style.setProperty('opacity', opacity, 'important');
        });
        setAttrIf(wave, 'data-empty', pct == null ? 'true' : 'false');
        const pctText = value + '%';
        if (wave.style.getPropertyValue('--fairy-pct') !== pctText) wave.style.setProperty('--fairy-pct', pctText);
      };

      const setBar = (bar, pct) => {
        if (!bar) return;
        const value = pct == null ? 0 : Math.max(0, Math.min(100, pct));
        const cssValue = value + '%';
        if (bar.style.getPropertyValue('--fairy-pct') !== cssValue) bar.style.setProperty('--fairy-pct', cssValue);
        setAttrIf(bar, 'data-empty', pct == null ? 'true' : 'false');
      };

      // ── composer decoration: structure first, values later ─────────────
      // A route switch remounts the native composer. The MutationObserver
      // callback below runs as a microtask, before the browser paints, so the
      // wings are appended in that same tick and the stock DSH composer is
      // never drawn. Everything else (labels, meters, measurements) settles
      // in the next animation frame and only writes when a value changed.
      let composerCard = null;
      let composerRoot = null;
      let chromeRoots = [];
      // The hero visibility probe below forces layout; structural/session
      // changes mark it dirty instead of measuring on every values pass.
      let surfaceDirty = true;
      // The visible composer card changes only with structure; values and
      // heartbeat passes reuse it unless this flag or its connectivity says
      // otherwise (re-reading every card's rect each frame was costly).
      let composerLookupDirty = true;
      const ensureComposerCard = () => {
        if (!composerLookupDirty && composerCard && composerCard.isConnected && composerCard.hasAttribute(COMPOSER_ATTR)) return composerCard;
        composerLookupDirty = false;
        return composerCardNode();
      };
      const refreshChromeRoots = () => {
        chromeRoots = [
          q('[data-composer-seat]'),
          q(hostSelector('wtg9ga_root')),
          q('[data-slot="conversation.header"]'),
          q(hostSelector('AnXs9G_overlay')),
          q('.sm-panelModal'),
        ].filter(Boolean);
      };
      const inChrome = (node) => {
        if (!node) return false;
        for (const root of chromeRoots) {
          if (root === node) return true;
          if (root.isConnected && root.contains(node)) return true;
        }
        return false;
      };

      // Native STOP vs SEND detection. DSH's InputBar switches its primary
      // button between a filled <rect> STOP icon (aria-label 停止生成, locale
      // independent via the rect) and the send arrow; it never sets
      // data-running. While running it can render TWO .GRgSLq_primary buttons
      // (interruptible STOP + primary), so "the first one" is not necessarily
      // the send button. Read the real DOM signal instead of guessing.
      const SEND_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
      const STOP_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3"/></svg>';
      const nativePrimaries = (card) => card ? Array.prototype.slice.call(card.querySelectorAll(hostSelector('GRgSLq_primary'))) : [];
      const isStopButton = (btn) => {
        if (!btn) return false;
        const label = btn.getAttribute('aria-label') || '';
        return Boolean(btn.querySelector('svg rect')) || /停止|暂停|stop|abort|halt/i.test(label);
      };
      const stopTarget = (card) => nativePrimaries(card).find(isStopButton) || null;
      const sendTarget = (card) => {
        const list = nativePrimaries(card);
        return list.find((btn) => !isStopButton(btn)) || list[list.length - 1] || null;
      };
      // Which session this composer belongs to: prefer the host's own marker
      // on the conversation host, then the visible/active session helpers.
      const cardSessionId = (card) => {
        const host = card && card.closest ? card.closest('[data-conversation-session]') : null;
        return (host && host.getAttribute('data-conversation-session')) || visibleSessionId() || activeSessionId();
      };
      // Service-level stop. The native STOP button already calls DSH's scoped
      // cancel (queue-preserving) — use it when mounted. During restore/replay
      // the native button may not exist yet; fall back to the same session's
      // cancel() service so pausing never depends on a single DOM proxy.
      const requestStop = (card) => {
        const stop = stopTarget(card);
        if (stop && !stop.disabled) { stop.click(); return true; }
        try {
          const sessionId = cardSessionId(card);
          const sessions = ctx.get('sessions');
          const binding = sessionId && sessions && sessions.binding && sessions.binding(sessionId);
          if (binding && binding.session && typeof binding.session.cancel === 'function') {
            const result = binding.session.cancel();
            if (result && typeof result.catch === 'function') result.catch(() => {});
            return true;
          }
        } catch (error) { /* fall through: no service path available */ }
        return false;
      };

      const ensureFairySend = (card) => {
        let fairySend = card.querySelector('.fairy-send');
        if (fairySend) return fairySend;
        fairySend = make('button', 'fairy-send', { type: 'button', 'aria-label': '发送消息' });
        fairySend.innerHTML = SEND_SVG;
        fairySend.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          const stop = stopTarget(card);
          if (stop || ROOT.hasAttribute('data-fairy-running')) { requestStop(card); return; }
          const target = sendTarget(card);
          if (target && !target.disabled) target.click();
        });
        fairySend.addEventListener('contextmenu', (event) => {
          event.preventDefault(); event.stopPropagation();
          const native = sendTarget(card);
          if (!native) return;
          try { ROOT.removeAttribute('data-fairy-model-auto'); } catch (error) { /* ignore */ }
          native.dispatchEvent(new MouseEvent('contextmenu', {
            bubbles: true, cancelable: true, view: window, button: 2, buttons: 2,
            clientX: event.clientX, clientY: event.clientY,
          }));
        });
        card.appendChild(fairySend);
        return fairySend;
      };

      const updateRunningFlag = (card) => {
        if (!card || !card.isConnected) return;
        const primaries = nativePrimaries(card);
        const fairySend = card.querySelector('.fairy-send');
        // DSH 0.4.1 renders a voice/activity slot even when no plugin fills it;
        // its empty footprint is what leaves a 44px hole between the right
        // action slot and Send. Record whether the activity slot is occupied so
        // CSS can close that gap only when the mic is actually present.
        const activityHost = card.querySelector('.GRgSLq_activity, .GRgSLq_activityExpanded');
        const activitySlot = activityHost?.querySelector('[data-slot="conversation.input.activity"]');
        setAttrIf(card, 'data-fairy-activity', activitySlot && activitySlot.childElementCount > 0 ? 'on' : 'off');
        // CSS owns the actual display so a React remount cannot leave a new
        // Send/STOP node with stale inline visibility. Set the mode before the
        // primary-existence guard: while React is between Send/STOP nodes the
        // card still needs the right layout, otherwise a tablet can flash the
        // native arrow under the wing.
        const compact = ROOT.hasAttribute('data-fairy-compact');
        const tabletTouch = !compact && window.innerWidth > 720 && touchPointer();
        const mode = tabletTouch ? 'fairy' : 'native';
        setAttrIf(card, 'data-fairy-send-mode', mode);
        // The session is "running" when a native STOP button is present.
        // DSH renders STOP as a filled <rect> / stop aria-label and never sets
        // data-running; relying on that attribute left data-fairy-running off
        // and the proxy stuck as a send arrow during replay/restore.
        const stop = primaries.find(isStopButton) || null;
        const running = Boolean(stop);
        toggleAttrIf(ROOT, 'data-fairy-running', running);
        if (!primaries.length || !fairySend) return;
        const action = stop || primaries.find((btn) => !isStopButton(btn)) || primaries[primaries.length - 1] || null;
        const iconKey = running ? 'stop' : 'send';
        if (fairySend.getAttribute('data-fairy-icon') !== iconKey) {
          fairySend.setAttribute('data-fairy-icon', iconKey);
          fairySend.innerHTML = running ? STOP_SVG : SEND_SVG;
          setAttrIf(fairySend, 'aria-label', running ? '停止生成' : '发送消息');
        }
        if (action && fairySend.disabled !== !!action.disabled) fairySend.disabled = !!action.disabled;
        setAttrIf(fairySend, 'data-running', running ? 'true' : '');
      };

      // Width of the *visible* middle column. The host's main panel keeps its
      // full width when the right bar opens without a grid track and the bar
      // hangs over the centre; the composer card shrinks with the real column
      // in both modes, so use the smallest positive witness.
      const columnWidth = () => {
        let width = 0;
        let found = false;
        for (const node of [q(hostSelector('mP3x-q_mainPanel')), q('[data-fairy-composer]'), q('[data-composer-seat]')]) {
          // A subagent page keeps its own Conversation seat in the right
          // Sidebar; its narrower frame must not decide the centre's compact
          // state, so only the main occurrence is measured.
          if (!node || !node.isConnected || isEmbeddedConversation(node)) continue;
          const value = node.getBoundingClientRect().width;
          if (value > 0) {
            found = true;
            if (width === 0 || value < width) width = value;
          }
        }
        if (!found) return window.innerWidth;
        // A right panel can hang over the centre from a zero-width track
        // (host track=false): the main panel, composer and seat all keep the
        // full width, so subtract the covered part. Fullscreen panels are
        // excluded on purpose — they own the whole frame, not the column.
        const panel = q('[data-sidebar-right-panel="push"][data-sidebar-right-open]');
        if (panel && width) {
          const panelRect = panel.getBoundingClientRect();
          const holder = q(hostSelector('mP3x-q_centerCol')) || q(hostSelector('mP3x-q_mainPanel'));
          const holderRect = holder && holder.getBoundingClientRect();
          if (holderRect && panelRect.width > 0) {
            width = Math.min(width, Math.max(0, panelRect.left - holderRect.left));
          }
        }
        // width === 0 means the column is fully covered: behave as compact
        // instead of falling back to the (very wide) window.
        return width;
      };
      const compactFor = (width, was) => width <= 0 || (was ? width < 732 : width < 708);
      // The visible column only changes when a panel opens/closes or the window
      // resizes; ResizeObservers invalidate this cache on exactly those events.
      let cachedColumnWidth = -1;

      const syncComposerStructure = () => {
        // Decide the column layout before the first decorated paint: the boot
        // gate below only opens once the card is marked, so the phone/compact
        // composition is in place instead of being swapped in after reveal.
        surfaceDirty = true;
        composerLookupDirty = false;
        const compactNow = ROOT.hasAttribute('data-fairy-compact');
        cachedColumnWidth = columnWidth();
        toggleAttrIf(ROOT, 'data-fairy-compact', compactFor(cachedColumnWidth, compactNow));
        syncSurfaceFlags();
        refreshChromeRoots();
        const card = composerCardNode();
        if (!card) {
          renderTimerBar();
          ensureChatResizer();
          if (composerCard) {
            clearWings(); composerCard = null; composerRoot = null; resetValueCache();
            cancelPendingEnter();
            userInteracted = false;
            closeIdleComposerFocus();
          }
          return;
        }
        if (card !== composerCard) {
          // A route switch replaces the card and all wing nodes; drop the
          // value cache so the new nodes are filled even with equal values.
          // Reset focus here as well as in runValues: the structural observer
          // can update composerCard before the rAF settle pass.
          if (!hasFreshInputGesture(card)) {
            cancelPendingEnter();
            userInteracted = false;
            closeIdleComposerFocus();
          }
          composerCard = card;
          resetValueCache();
        }
        composerRoot = card.parentElement || null;
        if (composerRoot) setAttrIf(composerRoot, 'data-fairy-composer-root', '');
        // Decoration is optional: a host update or partial wing failure must
        // never leave the user with an invisible, unusable composer.
        try {
          ensureWings(card);
        } catch (error) {
          console.warn('[fairy-skin] composer decoration failed', error);
          return;
        }
        if (!card.hasAttribute(COMPOSER_ATTR)) card.setAttribute(COMPOSER_ATTR, '');
        revealGate();
        ensureFairySend(card);
        ensureChatResizer();
        renderTimerBar();
        updateRunningFlag(card);
      };

      // Values are written only when they actually change, so a settled page
      // performs no DOM writes and triggers no further observer callbacks.
      const lastValues = { workspace: null, mode: null, perm: null, model: null, team: null, wave: null, mood: null };
      const setTextIf = (node, value) => {
        if (node && node.textContent !== value) node.textContent = value;
      };
      const resetValueCache = () => {
        for (const key of Object.keys(lastValues)) lastValues[key] = null;
      };

      const syncComposerInput = (placeGrip = false) => {
        const card = composerCard;
        if (!card || !card.isConnected) return;
        const input = card.querySelector('[data-composer-input]');
        if (!input) return;
        const rawText = composerInputText(input);
        const heightChanged = syncHeightAffordance?.(rawText) === true;
        if (heightChanged) scheduleInputGrip();
        else if (placeGrip && placeInputGrip) placeInputGrip();
        return input;
      };

      const syncComposerValues = () => {
        const card = composerCard;
        if (!card || !card.isConnected || !inputs?.projectName) return;

        const workspace = readWorkspaceDisplay();
        const workspaceKey = workspace.name + '\u0000' + workspace.folders.join('\u0000');
        if (workspaceKey !== lastValues.workspace) {
          lastValues.workspace = workspaceKey;
          const folderCount = workspace.folders.length;
          const label = workspace.name
            ? workspace.name + (folderCount > 1 ? ' · ' + folderCount + ' 目录' : '')
            : '未分组';
          setTextIf(inputs.projectName, label);
          if (inputs.mobileProjectName) setTextIf(inputs.mobileProjectName, label);
          const folderLines = folderCount
            ? '\n目录' + (folderCount > 1 ? '（' + folderCount + ' 个，主目录在前）' : '') + '：\n'
              + workspace.folders.map((folder, index) => (index === 0 ? '（主）' : '') + folder).join('\n')
            : '';
          const title = workspace.name ? '工作区：' + workspace.name + folderLines : '未分组会话';
          if (inputs.project.title !== title) inputs.project.title = title;
        }
        toggleAttrIf(inputs.project, 'data-static', !workspaceTrigger());

        // DSH names the Session's preset in three places that come and go:
        // the composer seat while the choice can still change, the hero seat
        // on the new-task screen, and the read-only header label afterwards.
        // A chip that read only the seat kept its last value forever, so a
        // PTC Session still showed Standard mode.
        const seatName = (node) => node
          ? text(node.querySelector(hostSelector('m2hUqa_seatLabel')))
            || text(node)
            || node.getAttribute('aria-label') || node.getAttribute('title') || ''
          : '';
        const seats = [...document.querySelectorAll(hostSelector('m2hUqa_seat'))]
          .filter((node) => !node.closest('[data-sidebar-chat]'));
        // Pick by ownership and label, not geometry: getClientRects() forced a
        // style and layout on every values pass. The composer card is already
        // resolved as the visible card; the hero seat only wins on the hero
        // surface, where the stage is not in the Session projection yet.
        const heroSeat = seats.find((node) => !card.contains(node) && seatName(node)) || null;
        const modeBtn = seats.find((node) => card.contains(node) && seatName(node))
          || (ROOT.getAttribute('data-fairy-surface') === 'hero' ? heroSeat : null)
          || seats.find(seatName) || null;
        const headerName = text(document.querySelector(`[data-slot="conversation.session.header.actions"] ${hostSelector('SVAs4q_label')}`));
        const presetId = projectionValue(activeSessionId(), 'agentPreset');
        const headerSlot = [...document.querySelectorAll('[data-slot="conversation.session.header.actions"]')]
          .find((node) => !node.closest('[data-sidebar-chat]'))
          || document.querySelector('[data-slot="conversation.session.header.actions"]');
        const headerPresetName = text(headerSlot?.querySelector('.dscfja_name'))
          || text(headerSlot?.querySelector('.dscfja_label'))
          || text(headerSlot?.querySelector('[data-slot-item]'));
        const modeLabel = headerPresetName
          || seatName(modeBtn)
          || headerName
          || (typeof presetId === 'string' ? (PRESET_NAMES[presetId] || presetId) : '')
          || seatName(seats[0]);
        const resolvedMode = displayLabel(modeLabel) || '模式';
        if (resolvedMode !== lastValues.mode) {
          lastValues.mode = resolvedMode;
          setTextIf(inputs.modeName, resolvedMode);
          if (inputs.mobileModeName) setTextIf(inputs.mobileModeName, resolvedMode);
        }

        const perm = q('[data-slot="conversation.input.permission"] button');
        const permLabel = perm && (perm.querySelector(hostSelector('mCj6Eq_triggerLabel')) || perm);
        const permAria = (perm && perm.getAttribute('aria-label')) || '';
        const permAriaMatch = permAria.match(/current:\s*(.+)$/i);
        const permText = displayLabel(((permAriaMatch ? permAriaMatch[1] : text(permLabel)) || '').trim()) || '权限';
        if (permText !== lastValues.perm) {
          lastValues.perm = permText;
          setTextIf(inputs.permName, permText);
          if (inputs.mobilePermName) setTextIf(inputs.mobilePermName, permText);
          toggleAttrIf(inputs.project, 'data-permission', !(permAria || (permLabel && text(permLabel))));
        }

        const modelBtn = q('[data-slot="conversation.input.model"] button');
        const modelNameNode = q('[data-slot="conversation.input.model.label"]');
        const modelAria = (modelBtn && modelBtn.getAttribute('aria-label')) || '';
        const modelAriaMatch = modelAria.match(/current\s+(.+?)(?:,\s*reasoning|$)/i);
        const modelLabel = text(modelNameNode) || text(modelBtn && modelBtn.querySelector('._7KE1Ra_triggerLabel')) || (modelAriaMatch ? modelAriaMatch[1].trim() : '');
        if (modelLabel !== lastValues.model) {
          lastValues.model = modelLabel;
          setTextIf(inputs.modelName, modelLabel || '模型');
          if (inputs.mobileModel) setTextIf(inputs.mobileModel, modelLabel || '模型');
        }
        if (inputs.syncReasoning) inputs.syncReasoning(readReasoning());

        const team = readTeamMode();
        const teamKey = [team.sessionId, team.available, team.enabled].join('|');
        if (teamKey !== lastValues.team) {
          lastValues.team = teamKey;
          if (inputs.syncTeam) inputs.syncTeam(team.enabled, team.available);
        }

        const pct = readContext();
        const waveKey = String(pct) + '|' + ROOT.getAttribute('data-fairy-theme');
        if (waveKey !== lastValues.wave) {
          lastValues.wave = waveKey;
          setWave(inputs.ctxWave, pct);
          if (inputs.ctxWave) {
            const waveLabel = pct == null ? '上下文占用' : '上下文占用 ' + Math.round(pct) + '%';
            if (inputs.ctxWave.title !== waveLabel) inputs.ctxWave.title = waveLabel;
            if (inputs.ctxWave.getAttribute('aria-label') !== waveLabel) inputs.ctxWave.setAttribute('aria-label', waveLabel);
          }
        }

        const input = syncComposerInput();
        // The placeholder container is HOST-owned React output: its only child is
        // the slot's own span[data-slot="conversation.input.placeholder"]. Writing
        // textContent into the container destroyed that span, so the next commit
        // of the composer threw NotFoundError from React's removeChild, the
        // composer slot's error boundary froze, and the whole composer — input and
        // STOP button — vanished until a reload. It reproduced whenever something
        // re-rendered the bar, e.g. resuming an interrupted goal. Copy is painted
        // by CSS from an attribute now; the host subtree is never modified.
        const placeholder = card.querySelector('[data-composer-placeholder], ' + hostSelector('GRgSLq_placeholder'));
        if (placeholder) {
          const placeholderText = HERO_COPY.placeholder;
          setAttrIf(placeholder, 'data-fairy-ph', placeholderText);
        }
        if (input) setAttrIf(input, 'aria-label', HERO_COPY.placeholder);
      };

      // Plugin rows only exist while a sidebar panel is open; scanning the
      // whole document for them on every settle was pure waste.
      const syncPluginChrome = () => {
        const rows = panelRows();
        if (!rows.length) return;
        rememberPluginRows([...new Set(rows.map(panelLabel).filter(Boolean))]);
        applyPluginVisibilityRows(rows);
      };

      const syncSurfaceFlags = (force = false) => {
        if (!force && !surfaceDirty) return;
        surfaceDirty = false;
        // Only the main conversation's visible hero counts: a retained or
        // Sidebar-embedded hero must not flip the whole page's surface rules.
        const hero = [...document.querySelectorAll(hostSelector('an3WzG_composerHero'))].some((node) => {
          if (node.closest('[data-sidebar-chat]')) return false;
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        setAttrIf(ROOT, 'data-fairy-surface', hero ? 'hero' : 'active');
        if (hero && typeof markHeroEyeDirty === 'function') markHeroEyeDirty();
        setAttrIf(q('[data-conversation-scroll]'), 'data-fairy-scroll', '');
        setAttrIf(q('[data-slot="conversation.header"]'), 'data-fairy-header', '');
        setAttrIf(q(hostSelector('an3WzG_heroWorkspaceRow')), 'data-fairy-hero-ws', '');
      };

      // eye motion: random blinks, a half-lid beat, a long close on click, and
      // a held half-lid while the host reports a thinking/working phase.
      let blinkTimer = 0;
      let blinkClearTimer = 0;
      let halfClearTimer = 0;
      let glanceTimer = 0;
      let glanceClearTimer = 0;
      const eyeNode = () => document.querySelector('.fairy-hero .fairy-eye');
      const setLid = (state) => {
        const eye = eyeNode();
        if (!eye) return;
        if (state) eye.setAttribute('data-lid', state);
        else eye.removeAttribute('data-lid');
      };
      const setGlance = (direction) => {
        const eye = eyeNode();
        if (!eye) return;
        if (direction) eye.setAttribute('data-glance', direction);
        else eye.removeAttribute('data-glance');
      };
      const busyPhase = () => Boolean(document.querySelector('[data-phase="thinking"], [data-phase="working"], [data-content-phase="thinking"], [data-content-phase="working"]'));
      // Round 3 (#5): the idle blink/glance loop is a full-effects feature.
      // Low power never starts a timer; high effects wait for data-fairy-perf
      // ="ready" so the first frames stay quiet.
      const fxLive = () => ROOT.getAttribute('data-fairy-fx') === 'full'
        && ROOT.getAttribute('data-fairy-perf') === 'ready';
      const canBlink = () => fairySettings.eye !== false && fxLive() && !document.hidden && !busyPhase() && !['close', 'half'].includes(eyeNode()?.getAttribute('data-lid') || '');
      const doBlink = () => {
        if (!canBlink()) return;
        setLid('blink');
        window.clearTimeout(blinkClearTimer);
        blinkClearTimer = window.setTimeout(() => setLid(null), 300);
      };
      // Idle half-lid beat: the same half-closed look the screenshot shows,
      // now part of the rotation. Own timer so blink/hover/click never fight
      // over data-lid; syncEye only touches think/soft, so half is safe.
      const doHalf = () => {
        if (!canBlink()) return;
        setLid('half');
        window.clearTimeout(halfClearTimer);
        halfClearTimer = window.setTimeout(() => {
          if ((eyeNode()?.getAttribute('data-lid') || '') === 'half') setLid(null);
        }, 2000);
      };
      const scheduleBlink = () => {
        window.clearTimeout(blinkTimer);
        if (!fxLive() || fairySettings.eye === false) return;
        blinkTimer = window.setTimeout(() => {
          if (!fxLive()) return;
          if (Math.random() < 0.3) {
            doHalf();
          } else {
            doBlink();
            if (Math.random() < 0.24) window.setTimeout(() => { if (canBlink()) { setLid('blink'); blinkClearTimer = window.setTimeout(() => setLid(null), 260); } }, 470);
          }
          if (Math.random() < 0.45) {
            const direction = Math.random() < 0.5 ? 'l' : 'r';
            window.clearTimeout(glanceTimer); window.clearTimeout(glanceClearTimer);
            glanceTimer = window.setTimeout(() => { if (canBlink()) setGlance(direction); }, 520);
            glanceClearTimer = window.setTimeout(() => setGlance(null), 1240);
          }
          scheduleBlink();
        }, 3400 + Math.random() * 5200);
      };
      const stopBlink = () => {
        window.clearTimeout(blinkTimer); window.clearTimeout(blinkClearTimer);
        window.clearTimeout(halfClearTimer);
        window.clearTimeout(glanceTimer); window.clearTimeout(glanceClearTimer);
        const eye = eyeNode();
        if (eye) {
          if (['blink', 'half'].includes(eye.getAttribute('data-lid') || '')) eye.removeAttribute('data-lid');
          eye.removeAttribute('data-glance');
        }
      };
      const restartBlink = () => {
        if (typeof stopBlink === 'function') stopBlink();
        if (fxLive() && fairySettings.eye !== false) scheduleBlink();
      };
      onFxChange = () => { if (typeof restartBlink === 'function') restartBlink(); };
      const onEyeClick = (event) => {
        const target = event.target && event.target.closest ? event.target.closest('.fairy-hero-eye, .fairy-eye') : null;
        if (!target || !canBlink()) return;
        setLid('close');
        window.clearTimeout(blinkClearTimer);
        blinkClearTimer = window.setTimeout(() => setLid(null), 1150);
      };
      const onEyeHover = (event) => {
        const target = event.target && event.target.closest ? event.target.closest('.fairy-hero-eye') : null;
        if (!target || !canBlink()) return;
        const eye = eyeNode();
        if (eye && eye.getAttribute('data-lid')) return;
        setLid('soft');
        window.clearTimeout(blinkClearTimer);
        blinkClearTimer = window.setTimeout(() => setLid(null), 1900);
      };
      document.addEventListener('mouseover', onEyeHover, true);
      document.addEventListener('click', onEyeClick, true);
      track(() => document.removeEventListener('mouseover', onEyeHover, true));
      track(() => document.removeEventListener('click', onEyeClick, true));
      track(() => { window.clearTimeout(blinkTimer); window.clearTimeout(blinkClearTimer); window.clearTimeout(halfClearTimer); window.clearTimeout(glanceTimer); window.clearTimeout(glanceClearTimer); });
      if (typeof restartBlink === 'function') restartBlink();

      let composerKicked = false;
      let composerKickTimer = 0;
      let valuesFrame = 0;
      let lastValuesAt = 0;
      let pendingValues = false;
      let sidebarObserver = null;
      let composerObserver = null;
      let observedComposerSeat = null;
      let observedSidebar = null;
      let lastSidebarWidth = -1;
      let sidebarWidthDirty = true;

      const applySidebarWidth = (width) => {
        if (width !== lastSidebarWidth) {
          lastSidebarWidth = width;
          ROOT.style.setProperty('--fairy-sidebar-w', width + 'px');
        }
        toggleAttrIf(ROOT, 'data-fairy-collapsed', width > 0 && width < 120);
      };
      // The sidebar ResizeObserver already fires on every real width change, so
      // the values pass reuses the last measurement instead of forcing a layout
      // on every frame.
      const syncSidebarWidth = () => {
        if (!sidebarWidthDirty && lastSidebarWidth >= 0) {
          applySidebarWidth(lastSidebarWidth);
          return;
        }
        const side = q(hostSelector('wtg9ga_root'));
        if (!side) return;
        sidebarWidthDirty = false;
        applySidebarWidth(Math.round(side.getBoundingClientRect().width));
      };

      // A wide window can still have a narrow chat column once both the left
      // sidebar and the right dock are open. Below 720px the three-wing dock
      // is unusable, so switch to the phone/compact composition instead of
      // squeezing the desktop one (the Build step duplicates the phone CSS
      // under html[data-fairy-compact]).
      let centerObserver = null;
      let observedCenter = null;
      let heroObserver = null;
      let observedHero = null;
      let compactDecided = false;
      const syncCompact = (force) => {
        // While the shell is still mounting the composer card can briefly
        // measure 680px, flip the compact composition on, then off again a
        // second later. Each flip re-matches the compact rules against the
        // whole document (measured ~600ms here). Keep the first decision, which
        // must exist before the first decorated paint, and re-decide once boot
        // is over.
        if (!force && compactDecided && ROOT.getAttribute('data-fairy-perf') === 'boot') return;
        const width = cachedColumnWidth >= 0 ? cachedColumnWidth : (cachedColumnWidth = columnWidth());
        const was = ROOT.hasAttribute('data-fairy-compact');
        // Hysteresis: a scrollbar or a sub-pixel width change at the edge must
        // not flip the whole composition back and forth.
        const compact = compactFor(width, was);
        compactDecided = true;
        toggleAttrIf(ROOT, 'data-fairy-compact', compact);
        if (was !== compact) {
          if (composerCard) updateRunningFlag(composerCard);
          ensureChatResizer();
          if (applyPreferredChatWidth) applyPreferredChatWidth();
        }
      };
      onBootReady = () => syncCompact(true);

      // The sidebar and the composer seat are observed directly, so width
      // changes never require polling or a full-document read.
      const attachObservers = () => {
        const side = q(hostSelector('wtg9ga_root'));
        if (side && side !== observedSidebar && window.ResizeObserver) {
          if (sidebarObserver) sidebarObserver.disconnect();
          observedSidebar = side;
          sidebarObserver = new ResizeObserver(() => {
            sidebarWidthDirty = true;
            cachedColumnWidth = -1;
            syncSidebarWidth();
            markHeroEyeDirty();
          });
          sidebarObserver.observe(side);
        }
        const center = q(hostSelector('mP3x-q_mainPanel'));
        if (center && center !== observedCenter && window.ResizeObserver) {
          if (centerObserver) centerObserver.disconnect();
          observedCenter = center;
          centerObserver = new ResizeObserver(() => {
            cachedColumnWidth = -1;
            syncCompact();
            markHeroEyeDirty();
          });
          centerObserver.observe(center);
        }
        const seat = q('[data-composer-seat]');
        if (seat && seat !== observedComposerSeat && window.ResizeObserver) {
          if (composerObserver) composerObserver.disconnect();
          observedComposerSeat = seat;
          composerObserver = new ResizeObserver(() => {
            cachedColumnWidth = -1;
            syncCompact();
            markHeroEyeDirty();
            if (placeInputGrip) placeInputGrip();
          });
          composerObserver.observe(seat);
        }
        // The home board changes height/columns as data arrives; observe the
        // hero itself (its translate/left writes never resize it) so the eye
        // re-locks to the settled layout without waiting for another event.
        const hero = q('.fairy-hero');
        if (hero && hero !== observedHero && window.ResizeObserver) {
          if (heroObserver) heroObserver.disconnect();
          observedHero = hero;
          heroObserver = new ResizeObserver(() => markHeroEyeDirty());
          heroObserver.observe(hero);
        }
      };

      const syncEye = () => {
        const eye = eyeNode();
        if (!eye || ROOT.getAttribute('data-fairy-surface') !== 'hero') return;
        // One document pass instead of three: working wins, then thinking,
        // then done/idle.
        let working = false;
        let busy = false;
        let done = false;
        for (const node of document.querySelectorAll('[data-phase], [data-content-phase]')) {
          const phase = node.getAttribute('data-phase') || node.getAttribute('data-content-phase');
          if (phase === 'working') { working = true; busy = true; break; }
          if (phase === 'thinking') busy = true;
          else if (phase === 'done' || phase === 'idle') done = true;
        }
        const mood = working ? 'working' : busy ? 'thinking' : done ? 'done' : '';
        if (mood !== lastValues.mood) {
          lastValues.mood = mood;
          if (mood) eye.setAttribute('data-mood', mood); else eye.removeAttribute('data-mood');
        }
        const lid = eye.getAttribute('data-lid') || '';
        if (busy) {
          if (lid !== 'close') eye.setAttribute('data-lid', 'think');
          setGlance(null);
        } else if (lid === 'think') {
          eye.removeAttribute('data-lid');
        } else if (!lid && done && fairySettings.eye !== false && ROOT.getAttribute('data-fairy-fx') !== 'low') {
          eye.setAttribute('data-lid', 'soft');
        } else if (lid === 'soft' && !done) {
          eye.removeAttribute('data-lid');
        }
      };

      let displayedSessionId = null;
      let displayedVisibleSessionId = null;
      const runValues = () => {
        if (document.hidden) return;
        beginCardPass();
        lastValuesAt = Date.now();
        pendingValues = false;
        frameSessionActive = true;
        frameSessionReady = false;
        try {
          const sessionId = activeSessionId();
          const visibleId = visibleSessionId();
          syncSessionSignals();
          if (displayedSessionId !== sessionId || displayedVisibleSessionId !== visibleId) {
            displayedSessionId = sessionId;
            displayedVisibleSessionId = visibleId;
            surfaceDirty = true;
            composerLookupDirty = true;
            // A new conversation entry starts keyboard-closed on touch; the
            // previous session's tap must not leak permission into this mount.
            // Keep a genuinely fresh editor tap if the user beat this rAF.
            if (!hasFreshInputGesture(composerCardNode())) userInteracted = false;
            closeIdleComposerFocus();
            closeFairyPopovers();
            resetValueCache();
            ensureChatResizer();
          }
          syncTheme();
          syncSidebarWidth();
          syncCompact();
          syncSurfaceFlags();
          attachObservers();
          closeIdleComposerFocus();
          const currentCard = ensureComposerCard();
          if (currentCard !== composerCard) {
            if (!hasFreshInputGesture(currentCard)) userInteracted = false;
            closeIdleComposerFocus();
            syncComposerStructure();
          }
          syncComposerValues();
          renderTimerBar();
          updateRunningFlag(composerCard);
          syncPluginChrome();
          syncEye();
          if (heroEyeDirty) {
            heroEyeDirty = false;
            if (heroEyeFrame) { window.cancelAnimationFrame(heroEyeFrame); heroEyeFrame = 0; }
            if (ROOT.getAttribute('data-fairy-surface') === 'hero') centerHeroEye();
          }
          ensureSettingsBack();
          if (!composerKicked && composerCard && coarsePointer()) {
            composerKicked = true;
            composerKickTimer = window.setTimeout(() => {
              syncViewport();
              try { window.dispatchEvent(new Event('resize')); } catch (error) { /* ignore */ }
            }, 80);
          }
        } catch (error) {
          console.warn('[fairy-skin] sync failed', error);
        } finally {
          endCardPass();
          frameSessionActive = false;
          frameSessionReady = false;
        }
      };

      const queueValues = () => {
        if (timersDisposed) return;
        if (valuesFrame) return;
        valuesFrame = window.requestAnimationFrame(() => {
          valuesFrame = 0;
          runValues();
        });
      };
      let inputFrame = 0;
      const queueComposerInput = (event) => {
        if (event && (!composerCard?.contains(event.target) || !event.target.closest?.('[data-composer-input]'))) return;
        if (timersDisposed || inputFrame) return;
        inputFrame = window.requestAnimationFrame(() => {
          inputFrame = 0;
          syncComposerInput();
        });
      };
      let viewportFrame = 0;
      viewportSyncHook = () => {
        if (timersDisposed || viewportFrame) return;
        viewportFrame = window.requestAnimationFrame(() => {
          viewportFrame = 0;
          syncComposerInput(true);
        });
      };
      track(() => {
        if (inputFrame) window.cancelAnimationFrame(inputFrame);
        if (viewportFrame) window.cancelAnimationFrame(viewportFrame);
        if (inputGripFrame) window.cancelAnimationFrame(inputGripFrame);
        inputGripFrame = 0;
        if (valuesFrame) window.cancelAnimationFrame(valuesFrame);
        if (structureFrame) window.cancelAnimationFrame(structureFrame);
        if (sidebarObserver) sidebarObserver.disconnect();
        if (composerObserver) composerObserver.disconnect();
        if (centerObserver) centerObserver.disconnect();
        if (heroObserver) heroObserver.disconnect();
        if (heroEyeFrame) window.cancelAnimationFrame(heroEyeFrame);
        heroEyeFrame = 0;
        if (chatWidthObserver) chatWidthObserver.disconnect();
        if (chatWidthPanelObserver) { chatWidthPanelObserver.disconnect(); chatWidthPanelObserver = null; }
        if (chatWidthAsideObserver) { chatWidthAsideObserver.disconnect(); chatWidthAsideObserver = null; }
        clearWidthOverride(chatWidthBody, chatWidthColumn);
        dropChatGrips();
        window.clearTimeout(composerKickTimer);
      });

      // Only mounting/removing a shell boundary needs decoration. Native
      // labels and Send/STOP swaps need values; editor changes need its local
      // height fit. Fairy-owned labels are outputs, never new input signals.
      let structureFrame = 0;
      const queueStructure = () => {
        if (timersDisposed || structureFrame) return;
        structureFrame = window.requestAnimationFrame(() => {
          structureFrame = 0;
          invalidateComposerCard();
          syncComposerStructure();
          queueValues();
        });
      };
      const shellBoundaries = `[data-composer-card], [data-composer-seat], ${hostSelector('mP3x-q_mainPanel')}, ${hostSelector('wtg9ga_root')}, [data-sidebar-right-panel], ${hostSelector('V4vHZW_column')}`;
      const shellChrome = `[data-slot="conversation.header"], ${hostSelector('AnXs9G_overlay')}, ${hostSelector('AnXs9G_panel')}, .sm-panelModal, ${hostSelector('wtg9ga_panelTitle')}, ${hostSelector('wtg9ga_panelRow')}, ${hostSelector('an3WzG_heroWorkspaceRow')}, ${hostSelector('an3WzG_composerHero')}`;
      const fairyChrome = '.fairy-wing, .fairy-mobile-chips, .fairy-mobile-row, .fairy-input-grip, .fairy-send, .fairy-height-chip, .fairy-timer-bar, .fairy-timer-pop, .fairy-model-pop, .fairy-ctx-pop, .fairy-mthink-pop, .fairy-optimize-btn, .fairy-chat-resizer, .fairy-toast, .fairy-settings, #fairy-bg';
      const elementOf = (node) => node?.nodeType === 1 ? node : node?.parentElement;
      const fairyOwns = (node) => Boolean(elementOf(node)?.closest(fairyChrome));
      const containsMatch = (node, selector) => node.nodeType === 1 && (node.matches(selector) || Boolean(node.querySelector(selector)));
      const observer = new MutationObserver((records) => {
        let structural = false;
        let relevant = false;
        let inputChanged = false;
        let heroLayout = false;
        if (timersDisposed) return;
        for (const record of records) {
          const target = elementOf(record.target);
          if (!target) continue;
          // Streamed transcript descendants are intentionally invisible to the
          // shell sync observer; skip them before the Fairy-decoration walk.
          if (target.closest('[data-chat-flow]')) continue;
          if (fairyOwns(target)) continue;
          if (target.closest('.fairy-home, .fairy-hero')) heroLayout = true;
          if (record.type === 'attributes') {
            if (record.attributeName === 'data-conversation-session') { structural = true; relevant = true; }
            // The right panel can open as an overlay without resizing the
            // centre column; re-select compact in the same frame.
            if (record.attributeName === 'data-sidebar-right-open') { structural = true; relevant = true; }
            // Conversation hosts can become visible by phase alone. Message
            // and tool phases inside that host do not replace its composer.
            if (record.attributeName === 'data-phase' || record.attributeName === 'data-content-phase') {
              if (target.matches(`${hostSelector('mP3x-q_mainPanel')}, [data-composer-seat], [data-conversation-session]`)) structural = true;
              else continue;
            }
            if (target === ROOT || target === document.body || inChrome(target)) relevant = true;
            continue;
          }
          if (target.closest('[data-composer-input]')) { inputChanged = true; continue; }
          const changed = [...record.addedNodes, ...record.removedNodes].filter((node) => !fairyOwns(node));
          if (changed.some((node) => containsMatch(node, shellBoundaries))) structural = true;
          // A host commit may remove our direct decorations without replacing
          // its card. Repair that boundary, but ignore our label/SVG writes.
          if (target === composerCard && wings && (!wings.left.isConnected || !wings.right.isConnected
            || !composerCard.querySelector('.fairy-send'))) structural = true;
          if (changed.length && (inChrome(target) || target.closest(shellChrome)
            || changed.some((node) => containsMatch(node, shellChrome)))) relevant = true;
          if (structural && relevant) break;
        }
        if (structural || relevant) { pendingValues = true; surfaceDirty = true; }
        if (structural) { composerLookupDirty = true; invalidateComposerCard(); }
        if (structural) queueStructure();
        else if (relevant) queueValues();
        else if (inputChanged) queueComposerInput();
        if (heroLayout) markHeroEyeDirty();
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        // Native state signals only; class/style writes and Fairy's own
        // data-fairy-* output attributes must not feed this observer.
        attributeFilter: ['data-ds-dark-theme', 'data-ds-light-theme', 'aria-label', 'aria-checked', 'aria-selected', 'aria-expanded', 'data-phase', 'data-content-phase', 'data-slot', 'data-conversation-session', 'data-sidebar-right-open'],
      });
      track(() => observer.disconnect());

      // Safety net: if a mount slips past the observer (or a host update
      // moves the composer), recover without a 500ms polling loop.
      // A Conversation the owner is watching is read as the bytes arrive. The
      // board only returns unread rows, so the client asks the host for this
      // one exact log version and acknowledges it; otherwise a turn watched
      // live reappears as unread the moment the owner opens Home.
      let liveReadKey = '';
      let liveReadAt = 0;
      let liveReadRequest = null;
      const ackLiveRead = async (force = false) => {
        if (timersDisposed || document.hidden || liveReadRequest) return;
        if (ROOT.getAttribute('data-fairy-surface') !== 'active') return;
        const sessionId = visibleSessionId();
        if (!sessionId) return;
        const now = Date.now();
        if (!force && now - liveReadAt < 7000) return;
        liveReadAt = now;
        const request = { controller: new AbortController() };
        liveReadRequest = request;
        const current = () => !timersDisposed && !document.hidden && visibleSessionId() === sessionId
          && ROOT.getAttribute('data-fairy-surface') === 'active';
        try {
          const response = await window.fetch('/fairy-skin/session-version?id=' + encodeURIComponent(sessionId), {
            cache: 'no-store', credentials: 'same-origin', signal: request.controller.signal,
          });
          const data = response.ok ? await response.json() : null;
          if (!current()) { liveReadAt = 0; return; }
          const version = data && data.ok === true ? data.version : null;
          if (!version || !Number.isFinite(version.ms) || !Number.isFinite(version.size)) { liveReadAt = 0; return; }
          // This endpoint's ms is the observation time, not the log mtime.
          // A nonempty log with the same byte size needs no repeat ACK.
          const key = sessionId + ':' + versionKey(version);
          if (key === liveReadKey) return;
          const result = await fairyHomeAct({ op: 'seen', sessionId, version, reply: 'ack' });
          if (current() && result?.ok === true) liveReadKey = key;
          else liveReadAt = 0;
        } catch (error) {
          liveReadAt = 0;
        } finally {
          if (liveReadRequest === request) liveReadRequest = null;
        }
      };
      track(() => { liveReadRequest?.controller.abort(); liveReadRequest = null; });
      const heartbeat = () => {
        if (document.hidden) return;
        beginCardPass();
        try {
          syncSessionSignals();
          heartbeatTick += 1;
          // A swapped or hidden card usually comes from a structural change the
          // observer already marks dirty; keep a 10 s safety probe for missed
          // mounts instead of resolving every card's rect on every beat.
          if (composerLookupDirty
            || (heartbeatTick % 5 === 0 && composerCardNode() !== composerCard)
            || !composerCard || !composerCard.isConnected || !composerCard.hasAttribute(COMPOSER_ATTR)
            || !wings || !wings.left.isConnected || !wings.right.isConnected) {
            syncComposerStructure();
            queueValues();
            return;
          }
          syncSurfaceFlags(heartbeatTick % 8 === 0);
          // Host layout/scroll adjustments do not always emit viewport or
          // internal scroll events. Reconcile the card-to-IME gap slowly even
          // when those events are missed.
          if (ROOT.hasAttribute('data-fairy-keyboard')) syncViewport();
          if (chatWidthColumn && (!chatWidthColumn.isConnected || !chatWidthBody?.isConnected)) ensureChatResizer();
          if (pendingValues && Date.now() - lastValuesAt > 900) queueValues();
          // The native model-menu switch can change the durable agentTeam
          // projection without touching any watched attribute. Reconcile the
          // standalone team button on every heartbeat as well, so it never
          // drifts from the real setting.
          if (inputs.syncTeam) {
            const teamNow = readTeamMode();
            const teamKey = [teamNow.sessionId, teamNow.available, teamNow.enabled].join('|');
            if (teamKey !== lastValues.team) {
              lastValues.team = teamKey;
              inputs.syncTeam(teamNow.enabled, teamNow.available);
            }
          }
          reconcileRecall();
          ackLiveRead();
        } finally {
          endCardPass();
        }
      };
      let heartbeatTick = 0;
      // Safety net only; structural changes still queue through the observer.
      // 2s keeps idle DOM work down without making panel state visibly stale.
      const heartbeatTimer = window.setInterval(heartbeat, 2000);
      track(() => window.clearInterval(heartbeatTimer));

      const onSettingsChange = () => {
        queueValues(); if (typeof restartBlink === 'function') restartBlink();
        if (applyPreferredChatWidth) applyPreferredChatWidth();
      };
      window.addEventListener('fairy-settings-change', onSettingsChange);
      track(() => window.removeEventListener('fairy-settings-change', onSettingsChange));

      const onInput = queueComposerInput;
      // Native panel attributes and ResizeObservers handle normal layout
      // changes. Only these shell toggles need a bounded transition fallback;
      // clicking messages, todo rows or map controls never starts a full sync.
      let layoutClickTimer = 0;
      const onDocClick = (event) => {
        if (!event.target?.closest?.('[data-sidebar-right-expand], [data-dsh-bottom-toggle], [data-sidebar-opener]')) return;
        window.clearTimeout(layoutClickTimer);
        layoutClickTimer = window.setTimeout(() => {
          layoutClickTimer = 0;
          if (!timersDisposed) {
            cachedColumnWidth = -1;
            syncCompact();
          }
        }, 180);
      };
      document.addEventListener('input', onInput, true);
      document.addEventListener('click', onDocClick, true);
      track(() => document.removeEventListener('input', onInput, true));
      track(() => document.removeEventListener('click', onDocClick, true));
      track(() => window.clearTimeout(layoutClickTimer));
      const onWindowResize = () => {
        cachedColumnWidth = -1;
        sidebarWidthDirty = true;
        markHeroEyeDirty();
        queueValues();
      };
      window.addEventListener('resize', onWindowResize, { passive: true });
      track(() => window.removeEventListener('resize', onWindowResize));

      const ensureSettingsBack = () => {
        const panel = document.querySelector(hostSelector('AnXs9G_panel'));
        if (!panel || panel.querySelector('.fairy-settings-back')) return;
        const title = panel.querySelector(hostSelector('AnXs9G_navTitle'));
        if (!title) return;
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'fairy-settings-back';
        back.setAttribute('aria-label', '返回上一级');
        back.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
        back.addEventListener('click', () => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        });
        title.prepend(back);
      };

      restoreSchedules();
      syncComposerStructure();
      runValues();

      const closeOnOutside = (event) => {
        const target = event.target;
        if (target && target.closest && target.closest('.fairy-model-pop, .fairy-ctx-pop, .fairy-mthink-pop, .fairy-mobile-modelbtn, .fairy-mobile-thinkbtn, .fairy-mobile-team, .fairy-send-menu, .fairy-timer-pop, .fairy-timer-bar, .fairy-wrow-model, .fairy-wrow-ctx')) return;
        closeFairyPopovers();
      };
      document.addEventListener('pointerdown', closeOnOutside, true);
      track(() => document.removeEventListener('pointerdown', closeOnOutside, true));
      const closeOnNav = () => { closeFairyPopovers(); queueValues(); ackLiveRead(true); };
      const onSendContextMenu = (event) => {
        const target = event.target;
        if (!target || !target.closest) return;
        // Embedded Sidebar chats reuse the native primary button but belong to
        // another Session: their context menu must stay native.
        if (target.closest('[data-sidebar-chat]')) return;
        const anchor = target.closest(`${hostSelector('GRgSLq_primary')}, .fairy-send`);
        if (!anchor) return;
        // Only the decorated primary composer owns this menu.
        const card = anchor.closest('[data-composer-card]');
        if (!card || !composerCard || card !== composerCard) return;
        event.preventDefault(); event.stopPropagation();
        openSendMenu(anchor, event.clientX, event.clientY);
      };
      document.addEventListener('contextmenu', onSendContextMenu, true);
      track(() => document.removeEventListener('contextmenu', onSendContextMenu, true));
      const blockPluginPin = (event) => {
        const row = event.target && event.target.closest && event.target.closest(`${hostSelector('wtg9ga_panelEntry')}, ${hostSelector('wtg9ga_panelRow')}`);
        if (!row) return;
        const pin = event.target.closest && event.target.closest('svg, [href*="pin"]');
        if (pin && (pin.matches('[href*="pin"]') || pin.querySelector && pin.querySelector('[href*="pin"]'))) {
          event.preventDefault(); event.stopImmediatePropagation();
        }
      };
      document.addEventListener('click', blockPluginPin, true);
      track(() => document.removeEventListener('click', blockPluginPin, true));
      // The host's Esc×2 stop shortcut only accepts a target inside
      // [data-conversation-session]. Fairy popovers live on <body>, so when a
      // popover has focus the host ignores Esc×2. Restore the same gesture by
      // tracking two Escapes while a fairy popover is open and routing them to
      // the stop service. Only engage when focus is actually in one of our
      // popovers, so the host shortcut keeps sole authority everywhere else.
      let lastEscAt = 0;
      const closeOnEscape = (event) => {
        if (event.key !== 'Escape') return;
        const focusInPopover = event.target && event.target.closest
          && event.target.closest('.fairy-model-pop, .fairy-ctx-pop, .fairy-mthink-pop, .fairy-send-menu, .fairy-timer-pop');
        if (focusInPopover && ROOT.hasAttribute('data-fairy-running')) {
          const now = Date.now();
          if (now - lastEscAt <= 900) {
            requestStop(composerCard);
            lastEscAt = 0;
          } else {
            lastEscAt = now;
          }
        } else {
          lastEscAt = 0;
        }
        closeFairyPopovers();
      };
      document.addEventListener('keydown', closeOnEscape, true);
      track(() => document.removeEventListener('keydown', closeOnEscape, true));
      window.addEventListener('popstate', closeOnNav);
      window.addEventListener('hashchange', closeOnNav);
      track(() => { window.removeEventListener('popstate', closeOnNav); window.removeEventListener('hashchange', closeOnNav); });

      // disposal ──────────────────────────────────────────────────────────
      track(() => {
        clearWings();
        // Restore the native surface even when the host preloaded the sheet:
        // every Fairy rule is gated by this attribute, so a real unload must
        // drop it rather than leaving half a skin over removed controls. HMR
        // re-applies in the same task, so the marker returns immediately.
        ROOT.removeAttribute('data-fairy-skin');
        ROOT.removeAttribute('data-fairy-ready');
        ROOT.removeAttribute('data-fairy-disabled');
        ROOT.removeAttribute('data-fairy-perf');
        ROOT.removeAttribute('data-fairy-theme');
        ROOT.removeAttribute('data-fairy-surface');
        ROOT.removeAttribute('data-fairy-fx');
        ROOT.removeAttribute('data-fairy-fx-pkg');
        ROOT.removeAttribute('data-fairy-fx-runtime');
        ROOT.removeAttribute('data-fairy-fx-focus');
        ROOT.removeAttribute('data-fairy-fx-typing');
        ROOT.removeAttribute('data-fairy-fx-sending');
        ROOT.removeAttribute('data-fairy-fx-preview');
        ROOT.removeAttribute('data-fairy-hidden');
        ROOT.removeAttribute('data-fairy-keyboard');
        ROOT.removeAttribute('data-fairy-eye');
        ROOT.removeAttribute('data-fairy-wave');
        ROOT.removeAttribute('data-fairy-grain');
        ROOT.removeAttribute('data-fairy-grid');
        ROOT.removeAttribute('data-fairy-composer-width');
        for (const name of ['--fairy-vvh', '--fairy-keyboard-inset', '--fairy-sidebar-w', '--fairy-hero-lift', '--fairy-eye-shift-x']) {
          ROOT.style.removeProperty(name);
        }
        const heroFx = document.querySelector('.fairy-hero');
        if (heroFx) for (const name of ['--fairy-hero-lift', '--fairy-eye-shift-x']) heroFx.style.removeProperty(name);
        document.querySelectorAll('[data-fairy-chat-column]').forEach((node) => node.removeAttribute('data-fairy-chat-column'));
        document.querySelectorAll('.fairy-settings-back, .fairy-recall, .fairy-send-menu, .fairy-timer-pop, .fairy-timer-bar, .fairy-toast').forEach((node) => node.remove());
        document.getElementById('fairy-bg')?.remove();
      });
      if (typeof ctx !== 'undefined' && ctx && typeof ctx.effect === 'function') {
        ctx.effect(() => () => { for (const fn of cleanups.splice(0)) { try { fn(); } catch (error) { /* ignore */ } } });
      }
    }
    exports.name = 'dsh-fairy-skin';
    // Only the services required by the GenUI renderer are hard activation
    // gates. Model catalog, remote and agent-team capabilities are optional and
    // are looked up defensively by the features that use them.
    exports.inject = ['slots', 'sessions'];
    exports.apply = apply;

    return module.exports;
  }
});
