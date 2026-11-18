import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

// ── vendored session-manager integrity ───────────────────────────────────
// The copy in vendor/ is what this bundle ships, while the same plugin also
// runs from the profile. Without a check we can ship one client and test
// another. Verify before writing anything; the profile comparison only warns
// so the build still runs on a machine that does not have the plugin.
const smVendorClient = path.join(root, 'vendor/session-manager/lib/client.js');
const smUpstreamFile = path.join(root, 'vendor/session-manager/UPSTREAM.json');
const smInstalledClient = path.join(
  os.homedir(),
  '.dsh/profiles/web/node_modules/dsh-session-manager/lib/client.js',
);
const smRefresh = 'node tools/vendor-refresh.mjs';
function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function failBuild(lines) {
  console.error(lines.join('\n'));
  process.exit(1);
}
if (!fs.existsSync(smVendorClient)) {
  failBuild([
    `[build] vendor drift: missing ${path.relative(root, smVendorClient)}`,
    `  fix: ${smRefresh}`,
  ]);
}
if (!fs.existsSync(smUpstreamFile)) {
  failBuild([
    `[build] vendor drift: missing ${path.relative(root, smUpstreamFile)}`,
    `  fix: ${smRefresh}`,
  ]);
}
let smUpstream;
try {
  smUpstream = JSON.parse(fs.readFileSync(smUpstreamFile, 'utf8'));
} catch (err) {
  failBuild([
    `[build] vendor drift: ${path.relative(root, smUpstreamFile)} is not valid JSON`,
    `  ${err.message}`,
    `  fix: ${smRefresh}`,
  ]);
}
const smVendorHash = sha256File(smVendorClient);
const smExpectedHash = String(smUpstream.sha256 || '').toLowerCase();
if (smVendorHash !== smExpectedHash) {
  failBuild([
    `[build] vendor drift: ${path.relative(root, smVendorClient)} does not match ${path.relative(root, smUpstreamFile)}`,
    `  upstream: ${smUpstream.package}@${smUpstream.version}`,
    `  expected: ${smExpectedHash || '(none)'}`,
    `  actual:   ${smVendorHash}`,
    `  fix: ${smRefresh}   (then rebuild)`,
  ]);
}
if (fs.existsSync(smInstalledClient)) {
  const smInstalledHash = sha256File(smInstalledClient);
  if (smInstalledHash !== smVendorHash) {
    console.warn('');
    console.warn('!!  vendored session-manager differs from the installed profile copy');
    console.warn(`!!  vendored:  ${smVendorHash}  (${smUpstream.package}@${smUpstream.version})`);
    console.warn(`!!  installed: ${smInstalledHash}  (${smInstalledClient})`);
    console.warn('!!  this build ships the vendored copy; to adopt the installed one:');
    console.warn(`!!    ${smRefresh}`);
    console.warn('');
  }
}

let css = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
let body = fs.readFileSync(path.join(root, 'src/client/index.js'), 'utf8');

// ── compact composition ──────────────────────────────────────────────────
// A wide window with both sidebars open can leave the chat column narrower
// than a phone. Duplicate every @media (max-width:600px) block under
// html[data-fairy-compact] so the same phone composition is available when
// the *column* is narrow, without touching the phone media queries.
function splitSelectorList(selector) {
  const out = [];
  let current = '';
  let depth = 0;
  let quote = null;
  for (const ch of selector) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === '(' || ch === '[') depth += 1;
    if (ch === ')' || ch === ']') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}
function compactSelector(selector) {
  return splitSelectorList(selector.replace(/\/\*[\s\S]*?\*\//g, '').trim())
    .map((part) => {
      const sel = part.trim();
      if (!sel) return sel;
      if (sel.startsWith('html')) return sel.replace(/^html/, 'html[data-fairy-compact]');
      return 'html[data-fairy-compact] ' + sel;
    })
    .filter(Boolean)
    .join(', ');
}
function compactifyBlock(inner) {
  let out = '';
  let i = 0;
  while (i < inner.length) {
    const brace = inner.indexOf('{', i);
    if (brace < 0) break;
    const selector = inner.slice(i, brace).trim();
    let depth = 1;
    let j = brace + 1;
    while (j < inner.length && depth > 0) {
      if (inner[j] === '{') depth += 1;
      else if (inner[j] === '}') depth -= 1;
      j += 1;
    }
    const declarations = inner.slice(brace + 1, j - 1);
    if (selector && !selector.startsWith('@')) {
      const prefixed = compactSelector(selector);
      if (prefixed) out += prefixed + ' {' + declarations + '}\n';
    }
    i = j;
  }
  return out;
}
function buildCompactCss(source) {
  let out = '';
  const marker = '@media (max-width: 600px)';
  let index = 0;
  while (true) {
    const start = source.indexOf(marker, index);
    if (start < 0) break;
    const brace = source.indexOf('{', start);
    if (brace < 0) break;
    let depth = 1;
    let i = brace + 1;
    while (i < source.length && depth > 0) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') depth -= 1;
      i += 1;
    }
    out += compactifyBlock(source.slice(brace + 1, i - 1));
    index = i;
  }
  return out;
}
function minifyCss(source) {
  let out = '';
  let quote = null;
  let pendingSpace = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      out += ch;
      if (ch === quote && source[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; out += ch; pendingSpace = false; continue; }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 1;
      pendingSpace = true;
      continue;
    }
    if (/\s/.test(ch)) { pendingSpace = true; continue; }
    if (pendingSpace) {
      const prev = out[out.length - 1];
      if (prev && ch !== '{' && ch !== '}' && ch !== ';' && prev !== '{' && prev !== '}' && prev !== ';') out += ' ';
      pendingSpace = false;
    }
    out += ch;
  }
  return out;
}
if (!css.includes('/* __FAIRY_COMPACT_CSS__ */')) throw new Error('compact CSS marker missing');
css = css.replace('/* __FAIRY_COMPACT_CSS__ */', '/* compact duplicates of @media (max-width:600px) */\n' + buildCompactCss(css));
css = minifyCss(css);

// Content hash of the shipped sheet. The client bundle compares it with the
// host's early.css ?v= so a rebuilt skin replaces an older host copy instead of
// silently deferring to it.
const cssRev = createHash('sha256').update(css).digest('hex').slice(0, 12);

// Vendor the session-manager client factory into this bundle. The upstream
// file is a ModuleLoader registration; keep only the factory body so it can
// run inside our own factory (its `require` is ours).
const smPath = path.join(root, 'vendor/session-manager/lib/client.js');
let smBlock = '';
if (fs.existsSync(smPath)) {
  const sm = fs.readFileSync(smPath, 'utf8');
  const start = sm.indexOf('factory: (require) => {');
  const end = sm.lastIndexOf('return module.exports;');
  if (start < 0 || end < 0) throw new Error('session-manager client factory not found');
  const smBody = sm.slice(sm.indexOf('\n', start) + 1, end);
  smBlock = 'lazy';
  const factory = `window.__fairySessionManagerFactory = (require) => {\n  var module = { exports: {} };\n  var exports = module.exports;\n${smBody}\n  return module.exports;\n};\n`;
  fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'lib/session-manager-client.js'), factory);
}
if (!smBlock) throw new Error('vendor/session-manager/lib/client.js missing');
body = body.replace('/* __FAIRY_SESSION_MANAGER__ */', '/* session manager client is served from /fairy-skin/session-manager-client.js */');
// The host serves this sheet from <head> so the kernel boot page paints in
// Fairy colours before any client bundle runs.
fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
fs.writeFileSync(path.join(root, 'lib/early.css'), css);
// Expose the package version inside the bundle (settings header) so a cached
// bundle is identifiable without opening devtools.
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!body.includes('__FAIRY_VERSION__')) throw new Error('version placeholder missing in src/client/index.js');
body = body.replace(/__FAIRY_VERSION__/g, String(pkg.version));
if (!body.includes('__FAIRY_CSS_REV__')) throw new Error('css revision placeholder missing in src/client/index.js');
body = body.replace(/__FAIRY_CSS_REV__/g, cssRev);
// The client's session-manager asset query must track the vendored bundle it
// actually ships. Inject from UPSTREAM.json so vendor / client fetch / host
// import rev share one identity; a stale hardcoded ?v= used to cache an old
// manager forever behind immutable headers.
if (!body.includes('__FAIRY_SM_VERSION__')) throw new Error('session-manager version placeholder missing in src/client/index.js');
const smVersion = String(smUpstream.version || '').trim();
if (!smVersion) throw new Error('UPSTREAM.json has no version for the vendored session manager');
body = body.replace(/__FAIRY_SM_VERSION__/g, smVersion);

// The DSH web client serves each plugin's `exports["./client"]` as a
// ModuleLoader bundle: executing it only registers a factory; module side
// effects run when the factory materializes. The stylesheet is *not* inlined:
// the host already serves it from <head> as /fairy-skin/early.css, and a
// second ~200 KB copy in this file cost one extra download plus a full CSS
// parse on every cold load.
const bundle = `window.__ModuleLoader__.load({
  id: 'dsh-fairy-skin',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
${body}
    return module.exports;
  }
});
`;

fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
fs.writeFileSync(path.join(root, 'lib/client.js'), bundle);
console.log('built lib/client.js', (bundle.length / 1024).toFixed(1) + 'KB', 'css', (css.length / 1024).toFixed(1) + 'KB');
