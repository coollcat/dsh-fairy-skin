import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readClientBody } from './parts.mjs';
import { hostSelectorText } from '../lib/shared/host-classes.js';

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

// The same host module carries a different CSS-module hash on the Web and
// Desktop DSH builds. Expand every known class to `:is(...)` once here so the
// source stays readable and both hosts get the same skin.
let css = hostSelectorText(fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8'));
let body = readClientBody(root);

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
css = minifyCss(css);

// High/low effects load different sheets. Every rule that paints motion or
// compositing (animation, transition, will-change, backdrop-filter) and every
// keyframes block moves into a second sheet that only the full-effects tier
// fetches; low power parses and matches the base sheet alone. Rules that pin
// the low tier (`data-fairy-fx="low"`) always stay in the base sheet.
function splitFxCss(source) {
  const FX_DECL = /^(?:-webkit-)?(?:animation|transition|will-change|backdrop-filter)(?::|-|$)/;
  // Split one declaration block into the effect declarations and the rest.
  // Quotes and parentheses (url(), gradients, fonts) can hide semicolons.
  const splitDecls = (body) => {
    const keep = [];
    const fx = [];
    let current = '';
    let quote = null;
    let depth = 0;
    for (const ch of body) {
      if (quote) { current += ch; if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
      if (ch === '(') depth += 1;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === ';' && depth === 0) {
        if (current.trim()) (FX_DECL.test(current.trim()) ? fx : keep).push(current.trim());
        current = '';
        continue;
      }
      current += ch;
    }
    if (current.trim()) (FX_DECL.test(current.trim()) ? fx : keep).push(current.trim());
    return { keep, fx };
  };
  const readBlocks = (text) => {
    const blocks = [];
    let i = 0;
    while (i < text.length) {
      let quote = null;
      let open = -1;
      for (let j = i; j < text.length; j += 1) {
        const ch = text[j];
        if (quote) { if (ch === quote && text[j - 1] !== '\\') quote = null; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === '{') { open = j; break; }
      }
      if (open < 0) { if (text.slice(i).trim()) blocks.push({ prelude: '', inner: '', whole: text.slice(i) }); break; }
      let depth = 0;
      quote = null;
      let end = -1;
      for (let j = open; j < text.length; j += 1) {
        const ch = text[j];
        if (quote) { if (ch === quote && text[j - 1] !== '\\') quote = null; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === '{') depth += 1;
        else if (ch === '}') { depth -= 1; if (!depth) { end = j + 1; break; } }
      }
      if (end < 0) { blocks.push({ prelude: '', inner: '', whole: text.slice(i) }); break; }
      const prelude = text.slice(i, open);
      const inner = text.slice(open + 1, end - 1);
      blocks.push({ prelude, inner, whole: text.slice(i, end) });
      i = end;
    }
    return blocks;
  };
  const classify = (text) => {
    const base = [];
    const fx = [];
    for (const { prelude, inner, whole } of readBlocks(text)) {
      const head = prelude.trim();
      if (head.startsWith('@keyframes')) {
        fx.push(whole);
      } else if (head.startsWith('@media') || head.startsWith('@supports')) {
        const nested = classify(inner);
        if (nested.base.length) base.push(prelude + '{' + nested.base.join('') + '}');
        if (nested.fx.length) fx.push(prelude + '{' + nested.fx.join('') + '}');
      } else if (/data-fairy-fx="low"/.test(head)) {
        // Rules that pin the low tier describe what low power keeps or drops;
        // they belong with the base sheet that low power actually loads.
        base.push(whole);
      } else {
        // A rule that mixes layout with motion keeps its layout in the base
        // sheet; only the effect declarations move.
        const declarations = splitDecls(inner);
        if (declarations.keep.length) base.push(prelude + '{' + declarations.keep.join(';') + '}');
        if (declarations.fx.length) fx.push(prelude + '{' + declarations.fx.join(';') + '}');
      }
    }
    return { base, fx };
  };
  const split = classify(source);
  // A keyframes block that a base rule still names must stay in the base
  // sheet: the low tier keeps one cheap breathing animation.
  const baseText = split.base.join('');
  const fxKept = [];
  for (const block of split.fx) {
    const name = /^@keyframes\s+([A-Za-z0-9_-]+)/.exec(block.trimStart());
    if (name && baseText.includes(name[1])) split.base.push(block);
    else fxKept.push(block);
  }
  return { base: split.base.join(''), fx: fxKept.join('') };
}
const fxSplit = splitFxCss(css);
css = fxSplit.base;
// The high-effects pack is a separate source file that only ever ships in the
// full-tier sheet. It is not run through splitFxCss: every rule here is part
// of the on-demand payload, including static selectors for the runtime's
// injected layers, so low effects never downloads any of it.
const fxPackCss = minifyCss(hostSelectorText(fs.readFileSync(path.join(root, 'src/client/fx/high-fx.css'), 'utf8')));
const fxPackJs = fs.readFileSync(path.join(root, 'src/client/fx/high-fx.js'), 'utf8');
if (!fxPackJs.includes('window.__fairyHighFx')) failBuild(['[build] src/client/fx/high-fx.js does not expose window.__fairyHighFx']);
if (fxPackJs.includes('</script>')) failBuild(['[build] high-fx.js must not contain a literal closing script tag']);
const fxCss = fxSplit.fx + fxPackCss;

// Content hash of the shipped sheet. The client bundle compares it with the
// host's early.css ?v= so a rebuilt skin replaces an older host copy instead of
// silently deferring to it.
const cssRev = createHash('sha256').update(css).digest('hex').slice(0, 12);
const fxCssRev = createHash('sha256').update(fxCss).digest('hex').slice(0, 12);
const fxJsRev = createHash('sha256').update(fxPackJs).digest('hex').slice(0, 12);
const fxGzKb = ((gzipSync(fxCss).length + gzipSync(fxPackJs).length) / 1024).toFixed(1);

// Vendor the session-manager client factory into this bundle. The upstream
// file is a ModuleLoader registration; keep only the factory body so it can
// run inside our own factory (its `require` is ours).
const smPath = path.join(root, 'vendor/session-manager/lib/client.js');
let smBlock = '';
let smClientRev = '';
if (fs.existsSync(smPath)) {
  const sm = fs.readFileSync(smPath, 'utf8');
  const start = sm.indexOf('factory: (require) => {');
  const end = sm.lastIndexOf('return module.exports;');
  if (start < 0 || end < 0) throw new Error('session-manager client factory not found');
  let smBody = sm.slice(sm.indexOf('\n', start) + 1, end);
  // DSH 0.4.1 workspaces own an environment with several directories. The
  // pinned vendor client only indexes the main path; teach the generated copy
  // to match sessions and search by every folder while leaving vendor/ intact.
  const smMultiFolderPatches = [
    [
      '        const key = pathKey(workspace.path);\n        if (key) {\n          if (!byPath.has(key)) byPath.set(key, new Set());\n          byPath.get(key).add(workspace.id);\n        }',
      '        const folders = Array.isArray(workspace.folders) && workspace.folders.length ? workspace.folders : [workspace.path];\n        for (const folder of folders) {\n          const key = pathKey(folder);\n          if (key) {\n            if (!byPath.has(key)) byPath.set(key, new Set());\n            byPath.get(key).add(workspace.id);\n          }\n        }',
      'workspace folder index',
    ],
    [
      '            const path = ws.path || "";\n            const matchesTitle = title.toLowerCase().includes(needle);\n            const matchesPath = path.toLowerCase().includes(needle);',
      '            const path = ws.path || "";\n            const folders = Array.isArray(ws.folders) && ws.folders.length ? ws.folders : [path];\n            const matchesTitle = title.toLowerCase().includes(needle);\n            const matchesPath = folders.some(folder => String(folder || "").toLowerCase().includes(needle));',
      'workspace search folders',
    ],
    [
      '        const title = ws.title || ws.name || ws.id;\n        const path = ws.path || "";\n        const sessionCount = typeof ws.sessionCount === "number"',
      '        const title = ws.title || ws.name || ws.id;\n        const path = ws.path || "";\n        const folders = Array.isArray(ws.folders) && ws.folders.length ? ws.folders : [path];\n        const folderTitle = folders.filter(Boolean).join("\\n") || title;\n        const sessionCount = typeof ws.sessionCount === "number"',
      'workspace row folders',
    ],
    [
      '            h("div", { className: "sm-rowTitle", title: path || title },',
      '            h("div", { className: "sm-rowTitle", title: folderTitle },',
      'workspace row title tooltip',
    ],
    [
      '                t("workspace.sessions", { count: sessionCount }) +\n                " · " +\n                timeFormatted',
      '                t("workspace.sessions", { count: sessionCount }) +\n                (folders.length > 1 ? " · " + folders.length + " 个目录" : "") +\n                " · " +\n                timeFormatted',
      'workspace row folder count',
    ],
    [
      '                      workspaces.map(workspace => h("option", { key: workspace.id, value: workspaceValue(workspace.id), title: workspace.path || workspace.id }, workspace.title || workspace.name || workspace.id))',
      '                      workspaces.map(workspace => {\n                        const folders = Array.isArray(workspace.folders) && workspace.folders.length ? workspace.folders : [workspace.path || workspace.id];\n                        return h("option", { key: workspace.id, value: workspaceValue(workspace.id), title: folders.join("\\n") }, workspace.title || workspace.name || workspace.id);\n                      })',
      'workspace option tooltip folders',
    ],
  ];
  for (const [oldText, newText, label] of smMultiFolderPatches) {
    if (smBody.split(oldText).length - 1 !== 1) {
      throw new Error(`session-manager client patch target changed (${label})`);
    }
    smBody = smBody.replace(oldText, newText);
  }
  smBlock = 'lazy';
  const factory = `window.__fairySessionManagerFactory = (require) => {\n  var module = { exports: {} };\n  var exports = module.exports;\n${smBody}\n  return module.exports;\n};\n`;
  fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'lib/session-manager-client.js'), factory);
  smClientRev = createHash('sha256').update(factory).digest('hex').slice(0, 12);
}
if (!smBlock) throw new Error('vendor/session-manager/lib/client.js missing');
body = body.replace('/* __FAIRY_SESSION_MANAGER__ */', '/* session manager client is served from /fairy-skin/session-manager-client.js */');
// The host serves this sheet from <head> so the kernel boot page paints in
// Fairy colours before any client bundle runs.
fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
fs.writeFileSync(path.join(root, 'lib/early.css'), css);
fs.writeFileSync(path.join(root, 'lib/early-fx.css'), fxCss);
fs.writeFileSync(path.join(root, 'lib/fx.js'), fxPackJs);
// Expose the package version inside the bundle (settings header) so a cached
// bundle is identifiable without opening devtools.
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!body.includes('__FAIRY_VERSION__')) throw new Error('version placeholder missing in client parts');
body = body.replace(/__FAIRY_VERSION__/g, String(pkg.version));
if (!body.includes('__FAIRY_CSS_REV__')) throw new Error('css revision placeholder missing in client parts');
body = body.replace(/__FAIRY_CSS_REV__/g, cssRev);
if (!body.includes('__FAIRY_FX_CSS_REV__')) throw new Error('fx css revision placeholder missing in client parts');
body = body.replace(/__FAIRY_FX_CSS_REV__/g, fxCssRev);
if (!body.includes('__FAIRY_FX_JS_REV__')) throw new Error('fx js revision placeholder missing in client parts');
body = body.replace(/__FAIRY_FX_JS_REV__/g, fxJsRev);
if (!body.includes('__FAIRY_FX_GZ_KB__')) throw new Error('fx gzip size placeholder missing in client parts');
body = body.replace(/__FAIRY_FX_GZ_KB__/g, fxGzKb);
// The client's session-manager asset query must track the vendored bundle it
// actually ships. Inject the upstream version plus a hash of the generated
// factory: custom Fairy patches and rebuilds change the bytes without
// necessarily bumping UPSTREAM.json, and the Host serves this asset with
// immutable one-year caching. A version-only query would strand Web browsers
// on an old manager after a server update.
if (!body.includes('__FAIRY_SM_VERSION__')) throw new Error('session-manager version placeholder missing in client parts');
const smVersion = String(smUpstream.version || '').trim();
if (!smVersion) throw new Error('UPSTREAM.json has no version for the vendored session manager');
if (!smClientRev) throw new Error('session-manager client hash was not computed');
body = body.replace(/__FAIRY_SM_VERSION__/g, smVersion + '-' + smClientRev);

// The DSH web client serves each plugin's `exports["./client"]` as a
// ModuleLoader bundle: executing it only registers a factory; module side
// effects run when the factory materializes. The stylesheet is *not* inlined:
// the host already serves it from <head> as /fairy-skin/early.css, and a
// second ~200 KB copy in this file cost one extra download plus a full CSS
// parse on every cold load.
// GenUI client is vendored (its own __ModuleLoader__.load with id
// '@changfenhuang/dsh-genui'). Piggyback the registration onto this single
// served bundle: genui is removed from profile bundles so it has no graph row
// of its own, and the ModuleLoader registers factories from every load() call
// in a combo before materialising any module. fairyskin's client apply() then
// requires and applies the genui module by id. Inlining avoids a second
// network round trip and any index-inject ordering race.
const genuiClientPath = path.join(root, 'vendor/genui/lib/client.js');
const genuiUpstreamPath = path.join(root, 'vendor/genui/UPSTREAM.json');
if (!fs.existsSync(genuiClientPath) || !fs.existsSync(genuiUpstreamPath)) {
  failBuild([
    '[build] vendor drift: missing GenUI client or UPSTREAM.json',
    '  Fairy must ship its own GenUI host/client/assets; a silent no-GenUI build is not allowed.',
  ]);
}
const genuiUpstream = JSON.parse(fs.readFileSync(genuiUpstreamPath, 'utf8'));
const genuiHostSource = fs.readFileSync(path.join(root, 'vendor/genui/lib/host.js'), 'utf8');
if (/import\(["']@deepseek-ai\//.test(genuiHostSource)) {
  failBuild(['[build] GenUI Host contains an unresolved dynamic DSH package import; use importDshPackage instead.']);
}
// Fairy adds inline `svg` / `html` to the `image` component. The vendored Host
// stays byte-identical (hash check above); emit an asserted patched copy so the
// model-facing validator accepts the new fields while upstream upgrades still
// fail loudly instead of silently losing the patch.
const hostImageSchemaOld = '\timage: schema(["src"], {\n\t\t...nodeFields,\n\t\tsrc: "string",\n\t\talt: "string",\n\t\tcaption: "string"\n\t}, {\n\t\turl: "src",\n\t\tlink: "src"\n\t}),';
const hostImageSchemaNew = '\timage: schema([], {\n\t\t...nodeFields,\n\t\tsrc: "string",\n\t\tsvg: "string",\n\t\thtml: "string",\n\t\talt: "string",\n\t\tcaption: "string"\n\t}, {\n\t\turl: "src",\n\t\tlink: "src"\n\t}),';
const hostImageCanonicalOld = '\t\tcase "image": {\n\t\t\tconst src = safeMediaSrc(v.src);\n\t\t\tif (src === void 0) return null;\n\t\t\treturn {\n\t\t\t\ttype: "image",\n\t\t\t\tsrc,\n\t\t\t\t...opt("alt", str(v.alt, GENUI_LIMITS.maxString)),\n\t\t\t\t...opt("caption", str(v.caption, GENUI_LIMITS.maxString))\n\t\t\t};\n\t\t}';
const hostImageCanonicalNew = '\t\tcase "image": {\n\t\t\tconst src = safeMediaSrc(v.src);\n\t\t\tconst svg = typeof v.svg === "string" && v.svg.length <= GENUI_LIMITS.maxCode ? v.svg : void 0;\n\t\t\tconst html = typeof v.html === "string" && v.html.length <= GENUI_LIMITS.maxCode ? v.html : void 0;\n\t\t\tif (src === void 0 && svg === void 0 && html === void 0) return null;\n\t\t\treturn {\n\t\t\t\ttype: "image",\n\t\t\t\t...src === void 0 ? {} : { src },\n\t\t\t\t...svg === void 0 ? {} : { svg },\n\t\t\t\t...html === void 0 ? {} : { html },\n\t\t\t\t...opt("alt", str(v.alt, GENUI_LIMITS.maxString)),\n\t\t\t\t...opt("caption", str(v.caption, GENUI_LIMITS.maxString))\n\t\t\t};\n\t\t}';
const hostImageValidateOld = '\t\tcase "image":\n\t\tcase "audio":\n\t\tcase "video":\n\t\t\tif (typeof v.src !== "string") errors.push(`${at}: type \'${type}\' requires src (string)`);\n\t\t\tisStr("src");\n\t\t\tisStr("alt");\n\t\t\tif (type === "video") isStr("poster");\n\t\t\tbreak;';
const hostImageValidateNew = '\t\tcase "image":\n\t\t\tif (typeof v.src !== "string" && typeof v.svg !== "string" && typeof v.html !== "string") errors.push(`${at}: type \'image\' requires one of src, svg, or html (string)`);\n\t\t\tisStr("src");\n\t\t\tisStr("svg");\n\t\t\tisStr("html");\n\t\t\tisStr("alt");\n\t\t\tbreak;\n\t\tcase "audio":\n\t\tcase "video":\n\t\t\tif (typeof v.src !== "string") errors.push(`${at}: type \'${type}\' requires src (string)`);\n\t\t\tisStr("src");\n\t\t\tisStr("alt");\n\t\t\tif (type === "video") isStr("poster");\n\t\t\tbreak;';
// The generated copy lives in lib/, one level shallower than vendor/genui/lib/.
const hostSkillPathOld = 'resolve(moduleDirectory, "../SKILL.md")';
// Read the build-generated skill copy (below) instead of the hash-locked vendor
// file, so Fairy can strengthen the model-facing `choices` contract without
// forking upstream.
const hostSkillPathNew = 'resolve(moduleDirectory, "genui-SKILL.md")';
const hostAssetPathOld = 'new URL("./assets/", import.meta.url)';
const hostAssetPathNew = 'new URL("../vendor/genui/lib/assets/", import.meta.url)';
// The tool view is `ctx.tools.getAll(scope)` (ToolDefinition entries, still
// carrying `name`); `ctx.tools.schemas()` no longer exists, so the vendored
// Host is patched to the only supported read.
const hostToolSchemasOld = '\t\tconst schemas = tools?.schemas(context.scope) ?? [];';
const hostToolSchemasNew = '\t\tconst schemas = tools?.getAll(context.scope) ?? [];';
// Desktop starts the host from dsh-desktop-host/lib/index.js inside Electron,
// so process.argv[1] is not <install>/lib/bin.js. Prefer the managed
// DSH_INSTALL_DIR the harness exports, then the argv walk, then the runtime
// root argument Desktop passes positionally.
const hostImportRootOld = '\tconst bin = realpathSync(process.argv[1] || "");\n\tconst installRoot = dirname(dirname(bin));';
const hostImportRootNew = '\tconst roots = [];\n\tif (process.env.DSH_INSTALL_DIR) roots.push(process.env.DSH_INSTALL_DIR);\n\tif (process.argv[1]) { let current = dirname(realpathSync(process.argv[1])); for (;;) { roots.push(current); const parent = dirname(current); if (parent === current) break; current = parent; } }\n\tfor (const arg of process.argv.slice(1)) { if (arg) roots.push(join(resolve(arg), "node_modules", "@deepseek-ai", "dsh")); }\n\tconst installRoot = roots.find((dir) => { try { return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name === "@deepseek-ai/dsh"; } catch { return false; } });\n\tif (!installRoot) throw new Error("cannot locate @deepseek-ai/dsh; set DSH_INSTALL_DIR");';
// Fairy trims duplicate always-on prompt text. The full fence section already
// states both channels and the panel fallback, and the render_ui tool
// description carries the tool channel; the extra line only repeats them.
const hostRenderGuidanceOld = 'const RENDER_UI_TOOL_GUIDANCE = "- Tool channel: render_ui 用于工具结果区域的独立 UI；正文内联用 dsh-ui 围栏。Fairy 只支持这两种通道；不要设置 panel/append，遗留 panel:true 会由 client 降级为 inline。两种通道都能交互并保存状态，按呈现位置选择。";';
const hostRenderGuidanceNew = 'const RENDER_UI_TOOL_GUIDANCE = "- 通道：render_ui 输出到工具结果区；正文内联用 dsh-ui 围栏。只支持这两种，不要设 panel/append（遗留 panel:true 由 client 降级为 inline）；两者都能交互并保存状态。";';
// system-prompt/assemble runs for every model request. The bundled `genui`
// skill is our own SKILL.md, so componentReference() parses the markdown and
// scans every section only to return the same empty update each time. Cache
// the result keyed by the loaded skill content.
const hostRefDeclOld = '\tlet bundledRaw;\n\tctx.systemPrompt.section({';
const hostRefDeclNew = '\tlet bundledRaw, refCacheRaw, refCacheSkill, refCacheText;\n\tctx.systemPrompt.section({';
const hostRefComputeOld = '\t\t\t\t\treferenceUpdate = componentReference(bundledRaw ??= readFileSync(bundledSkillPath(), "utf8"), skill.content);';
const hostRefComputeNew = '\t\t\t\t\tconst refRaw = bundledRaw ??= readFileSync(bundledSkillPath(), "utf8");\n\t\t\t\t\tif (refCacheRaw !== refRaw) { refCacheRaw = refRaw; refCacheSkill = void 0; refCacheText = ""; }\n\t\t\t\t\tif (refCacheSkill !== skill.content) { refCacheSkill = skill.content; refCacheText = componentReference(refRaw, skill.content); }\n\t\t\t\t\treferenceUpdate = refCacheText;';
// Tool descriptions are injected on every request. Trim the render_ui
// paragraph that repeats the fence section and the validate_dsh_ui wording
// that repeats the repair protocol already stated in the same string.
const hostRenderDescriptionOld = 'Use it for a standalone UI in the tool result; use a dsh-ui fence for inline reply content. Fairy supports only these two channels: do not set panel or append; legacy panel:true specs are downgraded to inline by the client. Both supported channels preserve interaction state; choose by placement. Follow the current usage preference and user request. The card is interactive client-side (tabs, buttons, inputs, switches); components carrying an';
const hostRenderDescriptionNew = 'Use it for a standalone UI in a tool result; use a dsh-ui fence for inline reply content. Fairy supports only these two channels: do not set panel or append. Components carrying an';
const hostValidateDescriptionOld = 'A warning=unknown_field requires fixing the indicated path and another validation call. A warning=block_markdown requires the indicated replacement node and another validation call. When native_fence_json is returned, emit that exact JSON: it keeps the web items and adds the existing dsh-go native projection. Native [dsh-ui reply] messages carry visible choices, not hidden action payloads.';
const hostValidateDescriptionNew = 'Fix unknown_field and block_markdown warnings, then validate again. When native_fence_json is returned, emit that exact JSON: it keeps the web items and adds the existing dsh-go native projection. Native [dsh-ui reply] messages carry visible choices, not hidden action payloads.';
// system-prompt/assemble already scans the tool schemas for the skill loader;
// reuse that array for the render_ui visibility branch instead of scanning twice.
const hostRenderVisibleOld = 'const skillSchemaVisible = schemas.some((tool) => tool.name === "skill");';
const hostRenderVisibleNew = hostRenderVisibleOld + '\n\t\tconst renderUiSchemaVisible = schemas.some((tool) => tool.name === "render_ui");';
const hostRenderRefOld = 'const referenceText = !(config?.fenceSection !== false || renderUiToolEnabled && schemas.some((tool) => tool.name === "render_ui")) ? "" : skillAvailable ? referenceUpdate : GENUI_QUICK_REFERENCE;';
const hostRenderRefNew = 'const referenceText = !(config?.fenceSection !== false || renderUiToolEnabled && renderUiSchemaVisible) ? "" : skillAvailable ? referenceUpdate : GENUI_QUICK_REFERENCE;';
// PTC roots expose their tools only inside `run_code`; `tools:sdk` then lists
// each SDK binding as `tools.<name>: (...)`. Detect the skill loader there too
// so the fence keeps its MUST-load instruction instead of the fallback
// quick-reference path (and the skill vocabulary is not duplicated).
const hostPtcSkillOld = 'const toolVisible = isSkillLoader(scopedTool) && skillSchemaVisible && (sdkSection === void 0 || sdkSection.text.includes("skill"));';
const hostPtcSkillNew = 'const sdkSkillVisible = sdkSection !== void 0 && /tools\\.skill\\s*:/.test(sdkSection.text);\n\t\tconst toolVisible = (isSkillLoader(scopedTool) && skillSchemaVisible && (sdkSection === void 0 || sdkSection.text.includes("skill"))) || sdkSkillVisible;';
let genuiHost = genuiHostSource;
for (const [oldText, newText, label] of [
  [hostImageSchemaOld, hostImageSchemaNew, 'schema'],
  [hostImageCanonicalOld, hostImageCanonicalNew, 'canonical'],
  [hostImageValidateOld, hostImageValidateNew, 'validate'],
  [hostSkillPathOld, hostSkillPathNew, 'skill path'],
  [hostAssetPathOld, hostAssetPathNew, 'asset path'],
  [hostToolSchemasOld, hostToolSchemasNew, 'tool schema compat'],
  [hostImportRootOld, hostImportRootNew, 'install root'],
  [hostRenderGuidanceOld, hostRenderGuidanceNew, 'render guidance dedupe'],
  [hostRefDeclOld, hostRefDeclNew, 'reference cache declaration'],
  [hostRefComputeOld, hostRefComputeNew, 'reference cache compute'],
  [hostRenderDescriptionOld, hostRenderDescriptionNew, 'render_ui description trim'],
  [hostValidateDescriptionOld, hostValidateDescriptionNew, 'validate_dsh_ui description trim'],
  [hostRenderVisibleOld, hostRenderVisibleNew, 'assemble tool scan reuse'],
  [hostRenderRefOld, hostRenderRefNew, 'assemble render_ui visibility'],
  [hostPtcSkillOld, hostPtcSkillNew, 'PTC skill visibility'],
]) {
  if (genuiHost.split(oldText).length - 1 !== 1) {
    failBuild([`[build] GenUI host image patch target changed (${label}); update the asserted patch before shipping.`]);
  }
  genuiHost = genuiHost.replace(oldText, newText);
}
// DSH 0.4.1 removed the STRUCTURED_OUTPUT section-order key. getSectionOrder()
// then returns undefined and systemPrompt.section() throws, which used to abort
// the whole GenUI host install (no sections, tools or skill). Keep the upstream
// name when present and fall back to a finite slot just before output-spec.
const hostSectionOrderOld = 'getSectionOrder("STRUCTURED_OUTPUT")';
const hostSectionOrderFallback = 'getSectionOrder("STRUCTURED_OUTPUT") ?? 10140';
if (genuiHost.split(hostSectionOrderOld).length - 1 !== 3) {
  failBuild(['[build] GenUI section-order anchor changed; update the asserted DSH 0.4.1 fallback patch.']);
}
genuiHost = genuiHost.split(hostSectionOrderOld).join(hostSectionOrderFallback);
// The fence section is the only GenUI instruction the model sees before it
// loads the skill. Keep it to the trigger, the exact load call and the hard
// constraints; component vocabulary, fields and examples live in the skill.
// Replace the whole constant so a reordering cannot leave a stale duplicate.
const hostSectionNew = [
  'Render reply UI with a \\`dsh-ui\\` JSON block:',
  '',
  '\\`\\`\\`dsh-ui',
  '{"items":[{"type":"callout","content":"一个 items 对象一个组件"},{"type":"table","columns":["组件","字段"],"rows":[["callout","content"]]}]}',
  '\\`\\`\\`',
  '',
  '${LOAD_GENUI_SKILL} 要写围栏但本轮还没加载时，先加载：允许的 type 与字段名都在里面。',
  '',
  '结构比散文清楚时 SHOULD 用最小的合适组件（无配额，不按条数/字数触发）：比较/取舍 → table/choices；前后差异 → compare；趋势/占比/多指标 → chart/echart/table；步骤/流程/结构 → steps/diagram/mermaid；筛选/选择/问卷 → input/select/choices+submit。普通解释和短清单默认正文；用户明确要纯文字时 MUST 服从。card MAY 用作容器。',
  '',
  'Rules:',
  '- LANGUAGE: MUST match reply+UI to conversation language; JSON keys/types/ids stay unchanged.',
  '- JSON MUST 严格合法；≥3 节点或含 table 时 MUST 调 validate_dsh_ui，按诊断改到通过，再逐字复制它返回的 JSON（warning=block_markdown 按 replacement 改写后重验）。',
  '- 规模 ≤200 节点、嵌套≤8 层（超出被截断）；组件节点必须带字符串 \\`type\\`。',
  '- Secrets ban: 不索取密码、API Key、Token、恢复码；需要时拒绝并解释。',
  '${RENDER_UI_TOOL_GUIDANCE}',
  '- 围栏位置：\\`dsh-ui\\` 只写在**回答正文**；写在 reasoning/思考块里不渲染、用户看不到。',
].join('\n');
const hostSectionStart = 'const GENUI_SECTION_TEXT = `';
const hostSectionEnd = '`;\n/** 最小围栏提示词要求模型加载完整组件规范。 */';
if (genuiHost.split(hostSectionStart).length !== 2 || genuiHost.split(hostSectionEnd).length !== 2) {
  failBuild(['[build] GenUI fence section changed; update the asserted section rewrite before shipping.']);
}
const hostSectionFrom = genuiHost.indexOf(hostSectionStart);
const hostSectionTo = genuiHost.indexOf(hostSectionEnd, hostSectionFrom);
genuiHost = genuiHost.slice(0, hostSectionFrom) + hostSectionStart + hostSectionNew + genuiHost.slice(hostSectionTo);
fs.writeFileSync(path.join(root, 'lib/genui-host.js'), genuiHost);
// The vendored SKILL.md is sha256-locked, so teach the model the `choices`
// submit rule in a generated copy next to the patched host. Upstream drift still
// fails loudly: the anchor must match exactly once.
const genuiSkillSource = fs.readFileSync(path.join(root, 'vendor/genui/SKILL.md'), 'utf8');
const genuiSkillChoicesOld = '- `choices`: title, prompt?, mode(single|multi), max?, items:[{label,hint?,meta?,recommended?,disabled?,reason?}], submit?, action?；≤8 项。要读者做决定时用，每项带代价 hint。';
const genuiSkillChoicesNew = '- `choices`: title, prompt?, mode(single|multi), max?, items:[{label,hint?,meta?,recommended?,disabled?,reason?}], submit?, action?；≤8 项。要读者做决定时用，每项带代价 hint。**要模型收到选择并推进对话，`submit`（提交按钮文案）与 `action` 必须成对给出**：只写 `action` 不写 `submit` 时卡片没有提交入口，选择只留在本地；只写 `submit` 不写 `action` 会被校验拒绝。';
// The basic skill is the only spec the model gets after loading `genui`, so its
// vocabulary must equal the Host's component schema. It used to omit core types
// (card, callout, text…) that the system prompt and Fairy recipes already use,
// which taught the model to distrust the skill exactly when it loaded it.
const genuiSkillVocabOld = [
  '布局：`col` `grid` `carousel` `divider` `arrow`',
  '展示：`stat` `badge` `progress` `list` `table` `keyvalue` `avatar` `image` `image-group` `compare` `audio` `video` `timeline` `file-tree` `breadcrumb` `diff` `json` `steps` `blocks`',
  '图表：`chart` `plot` `echart` `map`',
  '交互：`button` `input` `select` `checkbox` `radio` `switch` `slider` `textarea` `editor` `date-picker` `segmented-control` `copy` `link` `submit` `choices`',
  '高级：`svg` `mermaid` `diagram` `scene3d` `quiz` `entity-card`',
].join('\n');
const genuiSkillVocabNew = [
  '布局：`text` `row` `col` `grid` `card` `carousel` `divider` `spacer` `arrow` `hero`',
  '展示：`stat` `badge` `progress` `list` `table` `keyvalue` `avatar` `image` `image-group` `compare` `audio` `video` `timeline` `file-tree` `breadcrumb` `diff` `json` `code` `callout` `steps` `icon` `blocks`',
  '图表：`chart`（bars/line/donut，可多序列）`plot`（数学函数图）`echart`（ECharts 全功能图表）`map`',
  '交互：`button` `input` `select` `checkbox` `radio` `switch` `slider` `textarea` `editor` `date-picker` `segmented-control` `tabs` `accordion` `copy` `link` `submit` `popover` `choices`',
  '高级：`svg` `mermaid` `diagram` `scene3d` `quiz` `entity-card`',
].join('\n');
const genuiSkillImageOld = '- `image`: src(http(s)/同源相对), alt, caption?；本机图用 `/api/file?path=<绝对路径percent-encoded>`。';
const genuiSkillImageNew = '- `image`: src(http(s)/同源相对) 或 svg/html 内联源码（各≤12000 字符，至少一项）, alt, caption?；svg 转 data URL、html 进无脚本 sandbox iframe；本机图用 `/api/file?path=<绝对路径percent-encoded>`。';
const genuiSkillFieldsAnchor = '- `audio`/`video`: src, alt, loop?, muted?, poster?(video), aspectRatio?(video)。';
const genuiSkillFieldsExtra = [
  '- `text`: size(display|h1|h2|h3|body|muted|caption), content, align?, tone?, mono?；display 一条回答 ≤1。',
  '- `row`/`col`: items, wrap?, gap?, justify?(row), width?(col 1-100), spacer?。',
  '- `card`: title?, eyebrow?, items, tone?, accent?, flat?；不是默认容器。',
  '- `spacer`: 空占位。',
  '- `hero`: title, subtitle?, value?, label?, delta?, spark?, tone?；一条回答 ≤1。',
  '- `callout`: tone(info|success|warning|error), title?, content（JSON "\\n" 分行）。',
  '- `code`: lang?, code。',
  '- `icon`: name, tone?, size(16|20|24|32)?, tile?, label?。',
  '- `tabs`: tabs:[{label, items}]。',
  '- `accordion`: items:[{title, items}]。',
  '- `popover`: label, content, trigger(click|hover)?, placement?。',
].join('\n');
// The routing description is the catalog line the model reads before deciding
// whether to invoke the skill; say when to load it instead of "when structured
// presentation beats prose".
const genuiSkillDescriptionOld = 'description: "Render structured interactive UI inline with dsh-ui fences or through the render_ui tool. Use for key points, comparisons, flows, steps, status, data, demos and interactions when structured presentation beats prose. Keep conversation language for all user-visible text."';
const genuiSkillDescriptionNew = 'description: "生成式 UI 规范：要输出 dsh-ui 围栏或 render_ui（比较、步骤、流程、状态、表格、图表、表单、问卷、地图、按钮等结构化或交互内容）时先加载，拿组件词汇与字段。用户可见文字跟随对话语言。"';
const genuiSkillPatches = [
  [genuiSkillChoicesOld, genuiSkillChoicesNew, 'choices submit'],
  [genuiSkillVocabOld, genuiSkillVocabNew, 'component vocabulary'],
  [genuiSkillImageOld, genuiSkillImageNew, 'image svg/html'],
  [genuiSkillFieldsAnchor, `${genuiSkillFieldsAnchor}\n${genuiSkillFieldsExtra}`, 'core fields'],
  [genuiSkillDescriptionOld, genuiSkillDescriptionNew, 'routing description'],
];
let genuiSkill = genuiSkillSource;
for (const [oldText, newText, label] of genuiSkillPatches) {
  if (genuiSkillSource.split(oldText).length - 1 !== 1) {
    failBuild([`[build] GenUI SKILL.md ${label} changed; update the asserted skill patch before shipping.`]);
  }
  genuiSkill = genuiSkill.replace(oldText, newText);
}
// Questionnaire recipe: the ask card is a composition of existing primitives
// (card > grouped choices + input + one submit), so the model needs the shape,
// not a new component. Anchor on the last section heading.
const genuiSkillRulesAnchor = '\n## 使用规则\n';
const genuiSkillQuestionnaire = `
## 问卷：一卡多题 + 第 5 个输入框

用户要做选择、确认或补充信息时，用一张 \`card\` 装多组 \`choices\`：每组 4 个选项，后面接一个 \`input\` 当第 5 行（自由文本），最后用一个 \`submit\` 收全部答案。

- 每组 \`choices\` 带唯一 \`group\`（如 \`seen\`），**不写** \`action\` / \`submit\`；\`title\` 就是问题，\`items\` 恰好 4 项。
- 第 5 行是 \`input\`，给它 \`id\`（如 \`seen_other\`）和 \`label\`（"其他"）。它不必进 \`submit.groups\`：填了文字会随 \`fields\` 一起提交，空着也不阻塞确定按钮。
- 一个 \`submit\`：\`label\` 用"确定"，\`action\` 必填（如 \`questionnaire\`，否则按钮永远禁用），\`groups\` 只列问题组的 \`group\` id（不要列 input，否则空输入会让按钮永远禁用）。
- 多题就重复「choices + input」；卡片内的组之间自动有分隔线。

示例（两道题，各 4 个选项 + 第 5 个输入框，一次提交）：

\`\`\`json
{"items":[{"type":"card","items":[
  {"type":"choices","group":"seen","title":"你在哪里看到舒曼波天线的？","items":[
    {"label":"人体保健、助眠类舒曼波天线"},
    {"label":"自己制作的 7.83Hz 发射天线"},
    {"label":"检测地球舒曼共振的专业设备"},
    {"label":"宣称能量场、地球频率、人体共振的产品"}]},
  {"type":"input","id":"seen_other","label":"其他","placeholder":"补充你看到的具体产品…"},
  {"type":"choices","group":"goal","title":"你主要想了解什么？","items":[
    {"label":"改善睡眠、人体健康"},
    {"label":"天线工作原理和电路设计"},
    {"label":"实际效果和科学真实性"},
    {"label":"自己制作一套设备"}]},
  {"type":"input","id":"goal_other","label":"其他","placeholder":"补充你想了解的内容…"},
  {"type":"submit","label":"确定","action":"questionnaire","groups":["seen","goal"]}
]}]}
\`\`\`

单题同理：一个 \`choices\` + 一个 \`input\` + 一个 \`submit\` 放在同一张 \`card\` 里。
`;
if (genuiSkillSource.split(genuiSkillRulesAnchor).length - 1 !== 1) {
  failBuild(['[build] GenUI SKILL.md rules heading changed; update the questionnaire recipe anchor before shipping.']);
}
fs.writeFileSync(
  path.join(root, 'lib/genui-SKILL.md'),
  genuiSkill.replace(genuiSkillRulesAnchor, `${genuiSkillQuestionnaire}${genuiSkillRulesAnchor}`),
);
for (const [relative, expected] of Object.entries(genuiUpstream.files || {})) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) failBuild([`[build] vendor drift: missing ${relative}`]);
  const actual = sha256File(file);
  if (actual !== String(expected).toLowerCase()) {
    failBuild([
      `[build] vendor drift: ${relative} sha256 mismatch`,
      `  expected: ${expected}`,
      `  actual:   ${actual}`,
    ]);
  }
}
const genuiAssetsDir = path.join(root, 'vendor/genui/lib/assets');
const expectedAssets = genuiUpstream.assets || {};
for (const [relative, expected] of Object.entries(expectedAssets)) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) failBuild([`[build] vendor drift: missing GenUI asset ${relative}`]);
  const actual = sha256File(file);
  if (actual !== String(expected).toLowerCase()) {
    failBuild([
      `[build] vendor drift: GenUI asset ${relative} sha256 mismatch`,
      `  expected: ${expected}`,
      `  actual:   ${actual}`,
    ]);
  }
}
const assetsRel = 'vendor/genui/lib/assets';
const actualAssetNames = fs.readdirSync(genuiAssetsDir).filter((name) => name.endsWith('.js')).sort();
// Same rule on both sides: top-level .js files of this directory only.
const expectedAssetNames = Object.keys(expectedAssets)
  .filter((relative) => relative.startsWith(assetsRel + '/')
    && relative.endsWith('.js')
    && !relative.slice(assetsRel.length + 1).includes('/'))
  .map((relative) => relative.slice(assetsRel.length + 1))
  .sort();
if (actualAssetNames.join('\n') !== expectedAssetNames.join('\n')) {
  failBuild(['[build] vendor drift: GenUI asset set differs from UPSTREAM.json']);
}

// PC map interaction: the GenUI map mounts MapLibre with scroll zoom off and
// the asset bundle tree-shakes ScaleControl away. Patch a generated copy of
// the hash-locked vendor asset instead of editing vendor: enable wheel zoom,
// inject Fairy's scale bar, and remove it with the map. Asserted anchors make
// an upstream upgrade fail loudly rather than silently dropping the feature.
const maplibreAssetPath = path.join(genuiAssetsDir, 'maplibre.js');
const maplibreRuntimePath = path.join(root, 'tools/patches/fairy-map-runtime.js');
if (!fs.existsSync(maplibreRuntimePath)) failBuild(['[build] missing tools/patches/fairy-map-runtime.js']);
let maplibre = fs.readFileSync(maplibreAssetPath, 'utf8');
const maplibrePatches = [
  [
    'scrollZoom:!1,dragRotate:!1,touchPitch:!1,attributionControl:{},renderWorldCopies:!0})',
    'scrollZoom:!0,dragRotate:!1,touchPitch:!1,attributionControl:{},renderWorldCopies:!0})',
    'scroll zoom',
  ],
  [
    'let p=t,m=n,h=!1,g=new Map;',
    fs.readFileSync(maplibreRuntimePath, 'utf8') + 'let p=t,m=n,h=!1,g=new Map;',
    'scale bar mount',
  ],
  [
    'o=!0,l(),_(),f.off(`load`,S),f.off(`style.load`,x),f.off(`error`,u);',
    'o=!0,l(),_(),f.off(`load`,S),f.off(`style.load`,x),f.off(`error`,u),f.off(`move`,fairyScaleTick),f.off(`zoom`,fairyScaleTick),fairyScale.remove();',
    'scale bar cleanup',
  ],
  [
    'return{update(e,t){p=e,m=t,b()},select:v,',
    'return{getView(){return{center:f.getCenter(),zoom:f.getZoom()}},jumpTo(e,t){!o&&!s&&f.jumpTo({center:e,zoom:t})},update(e,t){p=e,m=t,b()},select:v,',
    'view accessors',
  ],
  [
    'features:(p.routes??[]).filter(e=>e.coordinates.every(BF)).map(e=>({type:`Feature`,properties:{},geometry:{type:`LineString`,coordinates:YF(e.coordinates)}}))',
    'features:(p.routes??[]).filter(e=>e.coordinates.every(BF)).map(e=>({type:`Feature`,properties:e.color?{fairyColor:e.color}:{},geometry:{type:`LineString`,coordinates:YF(e.coordinates)}}))',
    'route colors',
  ],
  [
    'source:HF,paint:{"line-color":`#315fa8`,"line-width":4}',
    'source:HF,paint:{"line-color":["case",["has","fairyColor"],["get","fairyColor"],"#315fa8"],"line-width":4}',
    'route color paint',
  ],
];
for (const [oldText, newText, label] of maplibrePatches) {
  if (maplibre.split(oldText).length - 1 !== 1) {
    failBuild([`[build] MapLibre asset patch target changed (${label}); update the asserted patch before shipping.`]);
  }
  maplibre = maplibre.replace(oldText, newText);
}
fs.writeFileSync(path.join(root, 'lib/maplibre.js'), maplibre);

let genuiClient = fs.readFileSync(genuiClientPath, 'utf8');
// Fairy intentionally removed the input-dock capsule. Keep the legacy panel
// field parseable, but render it inline instead of publishing into a dock that
// does not exist. Apply deterministic, asserted patches to the minified source
// so an upstream rename fails the build rather than silently restoring the bug.
const panelRenderOld = 'function dS(e,t,n){let r=lS(e,n);return r===null?null:r.panel===!0?n!==void 0&&n.sessionId!==void 0&&n.source!==void 0?r.append===!0&&!vs(e)?(0,_.jsx)(m.Fragment,{},t):(0,_.jsx)(cS,{sessionId:n.sessionId,sourceId:n.source.id,order:n.source.order,spec:r,raw:e},t):(0,_.jsx)(m.Fragment,{},t):uS(t,n,r)}';
const panelRenderNew = 'function dS(e,t,n){let r=lS(e,n);return r===null?null:uS(t,n,r)}';
const sidechatPanelSkipOld = 'if(l===null||l.panel===!0)continue;';
const sidechatPanelSkipNew = 'if(l===null)continue;';
if (genuiClient.split(panelRenderOld).length !== 2
  || genuiClient.split(sidechatPanelSkipOld).length !== 2) {
  failBuild(['[build] GenUI panel-inline patch target changed (missing or duplicated); update the asserted patch before shipping.']);
}
genuiClient = genuiClient.replace(panelRenderOld, panelRenderNew).replace(sidechatPanelSkipOld, sidechatPanelSkipNew);

// Never prefetch the heavy Mermaid/Three assets: the old hook downloaded both
// (4.1 MB raw / 1.08 MB gzip) after the first GenUI fence even for plain
// tables. The renderer already loads an asset on demand when a fence needs it.
const genuiPrefetchOld = 'function JE(){if(!(typeof document>`u`))for(let e of[`mermaid.js`,`three.js`])';
const genuiPrefetchNew = 'function JE(){return;if(!(typeof document>`u`))for(let e of[`mermaid.js`,`three.js`])';
if (genuiClient.split(genuiPrefetchOld).length - 1 !== 1) {
  failBuild(['[build] GenUI asset prefetch hook changed; update the asserted low-power patch.']);
}
genuiClient = genuiClient.replace(genuiPrefetchOld, genuiPrefetchNew);

// The map asset is served from the Fairy host, not the GenUI plugin asset
// directory: Fairy's generated copy is the one with wheel zoom and the scale
// bar, so every map (chat card and sidebar page) must mount that copy.
const genuiAssetUrlOld = 'function xd(e){if(Td!==void 0)return new URL(e,Td).href;let t=window.__DSH_BOOT__?.entries?.find(e=>e.id===Cd)?.rev;';
const genuiAssetUrlNew = 'function xd(e){if(Td!==void 0)return new URL(e,Td).href;if(e===`maplibre.js`)return`/fairy-skin/maplibre.js`;let t=window.__DSH_BOOT__?.entries?.find(e=>e.id===Cd)?.rev;';
if (genuiClient.split(genuiAssetUrlOld).length - 1 !== 1) {
  failBuild(['[build] GenUI asset URL patch target changed; update the asserted patch before shipping.']);
}
genuiClient = genuiClient.replace(genuiAssetUrlOld, genuiAssetUrlNew);

// Fairy visual tweaks on vendored GenUI (asserted: upstream rename fails the build).
// 1) Plot canvas is too flat at 480x220 — widen the vertical space to 280 and
//    scale every hardcoded plot coordinate to match (plotH 182 -> 242).
const plotPatches = [
  ['viewBox:`0 0 480 220`', 'viewBox:`0 0 480 280`'],
  ['E=e=>14+(1-(e-S)/(C-S))*182', 'E=e=>14+(1-(e-S)/(C-S))*242'],
  ['y1:14,y2:196', 'y1:14,y2:256'],
  ['y:210,className', 'y:270,className'],
  ['y1:196,y2:196', 'y1:256,y2:256'],
];
// 2) Radar legend sat at bottom:0 with a small font, colliding with the
//    axis names — lift the legend, add item gap, and shrink/recenter the web.
const radarPatchOld = 'tooltip:s({trigger:`item`}),legend:{bottom:0,textStyle:{color:n.labelTertiary,fontSize:n.fontData}},radar:{indicator:';
const radarPatchNew = 'tooltip:s({trigger:`item`}),legend:{bottom:12,itemGap:16,textStyle:{color:n.labelTertiary,fontSize:n.fontData}},radar:{center:[`50%`,`44%`],radius:`60%`,indicator:';
for (const [oldText, newText] of plotPatches) {
  if (!genuiClient.includes(oldText)) {
    failBuild([`[build] GenUI plot patch target changed: ${oldText}; update the asserted patch.`]);
  }
  genuiClient = genuiClient.split(oldText).join(newText);
}
if (!genuiClient.includes(radarPatchOld)) {
  failBuild(['[build] GenUI radar legend patch target changed; update the asserted patch.']);
}
genuiClient = genuiClient.split(radarPatchOld).join(radarPatchNew);

// 3) ReactDOM is required from the Host module table above, not from GenUI's
//    vendored React 18 copy. The old code reads React.__SECRET_INTERNALS...,
//    which is absent in the React 19 Host and used to abort the entire GenUI
//    module. Replacing only its first statements left the full ~125 KB module
//    dead in every client download. Remove exactly the uniquely anchored module
//    body while retaining a lazy alias that resolves the Host's ReactDOM.
const reactDomModuleStart = 'ps=u((t=>{';
const reactDomModuleEnd = '})),ms=';
if (genuiClient.split(reactDomModuleStart).length - 1 !== 1
  || genuiClient.split(reactDomModuleEnd).length - 1 !== 1) {
  failBuild(['[build] GenUI ReactDOM module boundary changed; update the asserted dead-module removal.']);
}
const reactDomStart = genuiClient.indexOf(reactDomModuleStart);
const reactDomEnd = genuiClient.indexOf(reactDomModuleEnd, reactDomStart);
if (reactDomEnd <= reactDomStart) {
  failBuild(['[build] GenUI ReactDOM module end precedes its start; refusing bundle pruning.']);
}
genuiClient = genuiClient.slice(0, reactDomStart)
  + 'ps=u((t=>{t.exports=e("react-dom");return})),'
  + genuiClient.slice(reactDomEnd + reactDomModuleEnd.length - 3);

// 4) Fairy image extension: inline `svg` / `html`. SVG reuses the vendored
// sanitising data-URL path already used by the `svg` component; HTML is
// confined to a script-free sandbox iframe. Every target is asserted.
const fairyImageRuntimePath = path.join(root, 'tools/patches/fairy-image-runtime.js');
if (!fs.existsSync(fairyImageRuntimePath)) {
  failBuild(['[build] missing tools/patches/fairy-image-runtime.js']);
}
const imageAnchor = 'function $o(){return{copy:Y(`label.copy`)';
if (genuiClient.split(imageAnchor).length - 1 !== 1) {
  failBuild(['[build] GenUI image runtime insertion anchor changed; update the asserted patch.']);
}
genuiClient = genuiClient.replace(imageAnchor, fs.readFileSync(fairyImageRuntimePath, 'utf8') + imageAnchor);
const imagePatchPairs = [
  ['image:Q([`src`],{...$,src:`string`,alt:`string`,caption:`string`},{url:`src`,link:`src`})',
    'image:Q([],{...$,src:`string`,svg:`string`,html:`string`,alt:`string`,caption:`string`},{url:`src`,link:`src`})'],
  ['case`image`:{let e=bo(r.src);return e===void 0?null:{type:`image`,src:e,...q(`alt`,G(r.alt,X.maxString)),...q(`caption`,G(r.caption,X.maxString))}}',
    'case`image`:{let e=bo(r.src),t=G(r.svg,X.maxCode),n=G(r.html,X.maxCode);return e===void 0&&t===void 0&&n===void 0?null:{type:`image`,...q(`src`,e),...q(`svg`,t),...q(`html`,n),...q(`alt`,G(r.alt,X.maxString)),...q(`caption`,G(r.caption,X.maxString))}}'],
  ['case`image`:case`audio`:case`video`:typeof a.src!=`string`&&r.push(`${n}: type \'${o}\' requires src (string)`),s(`src`),s(`alt`),o===`video`&&s(`poster`);break;',
    'case`image`:typeof a.src!==`string`&&typeof a.svg!==`string`&&typeof a.html!==`string`&&r.push(`${n}: type \'image\' requires one of src, svg, or html (string)`),s(`src`),s(`svg`),s(`html`),s(`alt`);break;case`audio`:case`video`:typeof a.src!=`string`&&r.push(`${n}: type \'${o}\' requires src (string)`),s(`src`),s(`alt`),o===`video`&&s(`poster`);break;'],
  ['case`image`:return(0,_.jsx)(up,{node:e},`${t}:${e.src}`);',
    'case`image`:return(0,_.jsx)(fairyImageAuto,{node:e},`${t}:${e.src??e.svg??e.html}`);'],
];
for (const [oldText, newText] of imagePatchPairs) {
  if (genuiClient.split(oldText).length - 1 !== 1) {
    failBuild([`[build] GenUI image patch target changed: ${oldText}; update the asserted patch.`]);
  }
  genuiClient = genuiClient.replace(oldText, newText);
}

// 5) `choices` used to render a submit button only when the spec carried
//    `submit`; a model that set `action` but forgot the button label produced a
//    card with selectable rows and no way to send them, and the pick stayed
//    local with no hint at all. Render a default send button whenever an action
//    exists, so a missing label can never strand the card again; an explicit
//    `submit` still wins as the label. Group mode stays with its submit node.
const choicesButtonOld = '!c&&e.submit!==void 0&&e.submit!==``&&(0,_.jsx)(`button`,{type:`button`,className:Tp.submit,disabled:C.length===0||l,onClick:T,children:e.submit})';
const choicesButtonNew = '!c&&(e.submit!==void 0&&e.submit!==``||!l)&&(0,_.jsx)(`button`,{type:`button`,className:Tp.submit,disabled:C.length===0||l,onClick:T,children:e.submit!==void 0&&e.submit!==``?e.submit:r(`block.choices.send`)})';
const choicesLabelOld = {
  en: '"block.choices.sent":`Sent · you can still change it`,',
  zh: '"block.choices.sent":`已发送 · 仍可修改`,',
};
const choicesLabelNew = {
  en: `${choicesLabelOld.en}"block.choices.send":\`Send\`,`,
  zh: `${choicesLabelOld.zh}"block.choices.send":\`发送\`,`,
};
if (genuiClient.split(choicesButtonOld).length - 1 !== 1) {
  failBuild(['[build] GenUI choices submit-button patch target changed; update the asserted patch.']);
}
for (const [locale, oldText] of Object.entries(choicesLabelOld)) {
  if (genuiClient.split(oldText).length - 1 !== 1) {
    failBuild([`[build] GenUI choices label anchor changed (${locale}); update the asserted patch.`]);
  }
  genuiClient = genuiClient.replace(oldText, choicesLabelNew[locale]);
}
genuiClient = genuiClient.replace(choicesButtonOld, choicesButtonNew);

// 6) An action message carries the choice, not a paragraph. The old template
//    named the action twice and wrapped the payload in instructions; the model
//    only needs what was selected. Send a button's `label` alone (the payload is
//    exactly {type,label} there), fall back to the payload JSON for forms, and
//    use the action id only when a component sends no data at all.
const genuiActionTexts = [
  ['en inline',
    '`[genui-action] {action}. The user just triggered this action "{action}" in the interface. Carry it out using the component data, then reply with an updated dsh-ui fence.{payload}`',
    '`{payload}`'],
  ['zh inline',
    '`[genui-action] {action}。用户刚刚在界面中触发了动作 "{action}"，请根据组件数据执行相应操作，并用 dsh-ui 输出更新后的界面。{payload}`',
    '`{payload}`'],
  ['en payload', '` Component data: {json}`', '` {json}`'],
  ['zh payload', '` 组件数据: {json}`', '` {json}`'],
];
for (const [label, oldText, newText] of genuiActionTexts) {
  if (genuiClient.split(oldText).length - 1 !== 1) {
    failBuild([`[build] GenUI action text patch target changed (${label}); update the asserted patch.`]);
  }
  genuiClient = genuiClient.replace(oldText, newText);
}
const genuiActionSendOld = 'let a=Object.keys(r).length===0?``:Y(`action.payload`,{json:JSON.stringify(r)});i.send(Y(`action.inline`,{action:n,payload:a}))';
const genuiActionSendNew = 'let a=Object.keys(r).length===0?n:r.type===`submit`&&typeof r.summary===`string`&&r.summary!==``?r.summary:r.type===`button`&&typeof r.label==`string`&&r.label!==``?r.label:Y(`action.payload`,{json:JSON.stringify(r)});i.send(Y(`action.inline`,{action:n,payload:a}))';
if (genuiClient.split(genuiActionSendOld).length - 1 !== 1) {
  failBuild(['[build] GenUI action send patch target changed; update the asserted patch.']);
}
genuiClient = genuiClient.replace(genuiActionSendOld, genuiActionSendNew);
// The reply bubble after a form submission should read like an answer, not
// raw JSON: summarise the in-scope members as `label：value` in registry order
// and let the action message above use that summary verbatim.
const genuiSubmitPayloadOld = 't(e.action,{type:`submit`,answers:b,...Object.keys(d).length>0?{fields:d}:{},total:h,answered:m})';
const genuiSubmitPayloadNew = 't(e.action,{type:`submit`,answers:b,...Object.keys(d).length>0?{fields:d}:{},total:h,answered:m,summary:p.flatMap(q=>{let t=b[q.key]??d[q.key];return t===void 0||String(t).trim()===``?[]:[`${q.label??q.key}：${t}`]}).join(`；`)})';
if (genuiClient.split(genuiSubmitPayloadOld).length - 1 !== 1) {
  failBuild(['[build] GenUI submit payload patch target changed; update the asserted patch.']);
}
genuiClient = genuiClient.replace(genuiSubmitPayloadOld, genuiSubmitPayloadNew);

// 7) Never hide the stock code block before React has actually committed the
//    GenUI replacement. `root.render()` is asynchronous; the old code set
//    `display:none` immediately, so a slow render left an empty
//    `.genui-dom-fence` and a blank hole in the conversation (a long history
//    with dozens of fences could stay blank for tens of seconds). Keep the
//    block visible until the mount has children, then hide it; on a host
//    re-render/re-attach, apply the same rule instead of hiding unconditionally.
const genuiRevealAnchor = 'function he(e){if(e.hasAttribute(TT))return;';
const genuiRevealHelper = 'function fairyRevealFence(e,t){if(!e.isConnected||!t.isConnected)return;if(t.childElementCount>0){e.style.display=`none`;return}e.style.display=``;let h=window.setTimeout(()=>{n.disconnect()},12e4),n=new MutationObserver(()=>{if(!e.isConnected||!t.isConnected){n.disconnect();window.clearTimeout(h);return}if(t.childElementCount>0){e.style.display=`none`;n.disconnect();window.clearTimeout(h)}});n.observe(t,{childList:!0})}';
const genuiMountHideOld = 'e.style.display=`none`,e.setAttribute(TT,``),r.set(e,{root:h,container:p,block:e,lastRaw:o,lastSettled:n,language:u,lastNode:f,skeleton:d===null}),a.set(p,e),ze(e,p)}';
const genuiMountHideNew = 'e.setAttribute(TT,``),r.set(e,{root:h,container:p,block:e,lastRaw:o,lastSettled:n,language:u,lastNode:f,skeleton:d===null}),a.set(p,e),ze(e,p),fairyRevealFence(e,p)}';
const genuiReattachHideOld = 't.style.display!==`none`&&(t.style.display=`none`),t.hasAttribute(TT)||t.setAttribute(TT,``),ze(t,e.container)';
const genuiReattachHideNew = 't.hasAttribute(TT)||t.setAttribute(TT,``),fairyRevealFence(t,e.container),ze(t,e.container)';
for (const [label, target, count] of [
  ['reveal helper anchor', genuiRevealAnchor, 1],
  ['initial mount hide', genuiMountHideOld, 1],
  ['re-attach hide', genuiReattachHideOld, 1],
]) {
  if (genuiClient.split(target).length - 1 !== count) {
    failBuild([`[build] GenUI fallback-commit patch target changed (${label}); update the asserted patch.`]);
  }
}
genuiClient = genuiClient.replace(genuiRevealAnchor, genuiRevealHelper + genuiRevealAnchor)
  .replace(genuiMountHideOld, genuiMountHideNew)
  .replace(genuiReattachHideOld, genuiReattachHideNew);

// 8) The renderer subscribes to the current chat binding and used to set the
//    "full rescan" flag on every chat snapshot; each streamed token/render
//    tick then re-validated every mounted fence. DOM changes are already
//    handled by the MutationObserver, and `oe()` still sets the full flag on a
//    session switch, so the subscription only needs the pending-set flag.
//    Also slow the periodic fallbacks (5/s selector sweep, 5s text sweep, 15s
//    full validation) without removing the visibilitychange recovery path.
const genuiStreamingPatches = [
  ['subscribe(()=>{k=!0,g=!0,ke()})', 'subscribe(()=>{g=!0,ke()})', 'chat subscription rescan'],
  [
    'let Je=window.setInterval(()=>{document.hidden||je.length===1&&je[0]===document||qe()},200)',
    'let fairyQeTick=0,Je=window.setInterval(()=>{if(document.hidden||je.length===1&&je[0]===document)return;let ok=je.every(e=>e===document||e.isConnected);if(ok&&(++fairyQeTick%5))return;fairyQeTick=0;qe()},200)',
    'root sweep timer',
  ],
  [
    ',Ye=window.setInterval(()=>{document.hidden||Oe(!0)},15e3),Xe=window.setInterval(()=>{document.hidden||(we(performance.now()+8),Se())},5e3),',
    ',Ye=window.setInterval(()=>{document.hidden||Oe(!0)},45e3),Xe=window.setInterval(()=>{document.hidden||(we(performance.now()+8),Se())},15e3),',
    'fallback timers',
  ],
  [
    'for(let t of[...e].reverse()){if(t.removedNodes.length===0||t.target.childNodes.length>0)continue;let e=t.target,n=a.get(e)',
    'for(let fairyRecs=e,i=fairyRecs.length-1;i>=0;--i){let t=fairyRecs[i];if(t.removedNodes.length===0||t.target.childNodes.length>0)continue;let e=t.target,n=a.get(e)',
    'mutation reverse copy',
  ],
];
for (const [oldText, newText, label] of genuiStreamingPatches) {
  if (genuiClient.split(oldText).length - 1 !== 1) {
    failBuild([`[build] GenUI streaming patch target changed (${label}); update the asserted patch before shipping.`]);
  }
  genuiClient = genuiClient.replace(oldText, newText);
}
genuiClient = genuiClient.replace(/\s*$/, '') + '\n';

// The GenUI client ships as a package-local DSH client chunk, not inline in the
// skin bundle. `lib/client.js` is materialised at boot; the ~0.9 MB GenUI client
// (74% of the old bundle before pruning) is loaded with `require.async` the
// first time a conversation is visible. The chunk route serves
// `/plugins/dsh-fairy-skin/client.genui.js?rev=<entry rev>` from this same lib
// directory, so no host change or extra route is needed. Inside the chunk the
// vendored GenUI module registers itself under its own id; a host that ships
// GenUI natively already resolves that id, and the duplicate registration is
// swallowed there.
const genuiChunk = `window.__ModuleLoader__.load({
  id: 'dsh-fairy-skin',
  chunk: 'client.genui.js',
  deps: [],
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    try {
${genuiClient}
    } catch (error) {
      if (!/duplicate factory registration/.test(String(error && error.message))) throw error;
      console.warn('[fairy-skin] host already provides GenUI; vendored copy skipped');
    }
    return module.exports;
  }
});
`;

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
fs.writeFileSync(path.join(root, 'lib/client.genui.js'), genuiChunk);
console.log('built lib/client.js', (bundle.length / 1024).toFixed(1) + 'KB', 'client.genui.js', (genuiChunk.length / 1024).toFixed(1) + 'KB', 'css', (css.length / 1024).toFixed(1) + 'KB');
