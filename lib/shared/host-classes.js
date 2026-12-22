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
export const HOST_CLASS_FAMILIES = [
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
export function hostClassNames(token) {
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
export function hostSelector(token) {
  let selector = SELECTOR_CACHE.get(token);
  if (selector === undefined) {
    const names = hostClassNames(token);
    selector = names.length === 1 ? `.${names[0]}` : `:is(${names.map((name) => `.${name}`).join(',')})`;
    SELECTOR_CACHE.set(token, selector);
  }
  return selector;
}

/** Does the element carry any known build's name for this token? */
export function hasHostClass(element, token) {
  if (!element || !element.classList) return false;
  return hostClassNames(token).some((name) => element.classList.contains(name));
}

/**
 * Expand every `.family_local` class selector in a CSS text to `:is(...)`.
 * Tokens without a mapping (Fairy's own classes, host classes that are stable
 * across builds) are left byte-for-byte unchanged.
 */
export function hostSelectorText(source) {
  // The family itself may contain underscores (`pI_x6G_frame`), so match the
  // whole class token and split at its last underscore.
  return source.replace(/\.([A-Za-z0-9][A-Za-z0-9_-]*)/g, (match, token) => {
    const [family, local] = splitHostToken(token);
    const group = local ? FAMILY_ALIASES.get(family) : null;
    if (!group) return match;
    return `:is(${group.map((name) => `.${name}_${local}`).join(',')})`;
  });
}
