// Diagram interactivity contract: Mermaid renders a sanitized static SVG, so
// Fairy adds inline pan/zoom and node focus at the DOM level. The hash-locked
// GenUI vendor bundle must stay untouched; the pure helpers are exercised here
// without a browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const parts = read('tools/parts.mjs');
const source = read('src/client/parts/35-diagram-interactive.js');
const applySource = read('src/client/parts/40-apply.js');
const client = read('lib/client.js');
const css = read('src/client/skin.css');

// The part is concatenated in order, before `apply`, and the built bundle ships it.
assert.match(parts, /'src\/client\/parts\/30-map\.js',\n\s*'src\/client\/parts\/35-diagram-interactive\.js',\n\s*'src\/client\/parts\/40-apply\.js'/);
assert.match(client, /function installDiagramInteractivity\(\)/);
assert.match(client, /function fairyDiagramEnhance\(svg\)/);
assert.match(applySource, /track\(installDiagramInteractivity\(\)\)/);

// No vendor patch: the interaction lives in our own bundle.
assert.doesNotMatch(read('vendor/genui/lib/client.js'), /fairyDiagram/);

// A wheel zoom that does not preventDefault would scroll the conversation instead.
assert.match(source, /'wheel', \(event\) => \{[\s\S]{0,400}?event\.preventDefault\(\)/);
assert.match(source, /\{ passive: false \}/);
// Node focus must not open GenUI's preview dialog.
assert.match(source, /event\.stopPropagation\(\);/);
// Listeners are torn down with the client, and replaced SVGs are pruned.
assert.match(source, /svg\.isConnected/);
assert.match(source, /cleanups\.forEach\(\(fn\) => fn\(\)\)/);

// Styles are not gated behind html[data-fairy-skin]: GenUI stays on with the skin off.
assert.match(css, /\.fairy-diagram-stage \{/);
assert.match(css, /\.fairy-diagram-stage \{[\s\S]{0,260}?max-height: min\(520px, 62vh\);/);
assert.match(css, /\[data-genui-mermaid-stage\] \[data-genui-mermaid-surface\] \{\n\s+display: flex; align-items: center; justify-content: center;\n\}/);
assert.match(css, /\.fairy-diagram-has-selection g\.node\[data-fairy-focus=""\] \{ opacity: \.22; \}/);
assert.match(css, /\.fairy-diagram-zoom\[hidden\], \.fairy-diagram-chip\[hidden\] \{ display: none; \}/);
// The layout box is pinned to the natural size; the host stylesheet must not win.
assert.match(source, /svg\.style\.maxWidth = 'none';/);
assert.match(source, /svg\.style\.maxHeight = 'none';/);
assert.match(source, /if \(originalStyle === null\) svg\.removeAttribute\('style'\);/);

// Pure helpers, sliced out of the real source (no stubs).
const helpers = source.slice(
  source.indexOf('    function fairyDiagramClamp'),
  source.indexOf('    // Enhance one rendered Mermaid SVG'),
);
const context = vm.createContext({});
vm.runInContext(helpers, context);
const { fairyDiagramClamp, fairyDiagramFit, fairyDiagramNaturalSize, fairyDiagramNodeKey, fairyDiagramEdgeEnds } = context;

assert.equal(fairyDiagramClamp(5, 0, 3), 3);
assert.equal(fairyDiagramClamp(-1, 0, 3), 0);

// Fit: never enlarge past the drawing's own size, shrink to the stage.
assert.equal(fairyDiagramFit(1100, 520, 374, 66), 1);
assert.equal(fairyDiagramFit(1100, 520, 1400, 400), 1100 / 1400);
assert.equal(fairyDiagramFit(1100, 520, 179, 1259), 520 / 1259);
assert.equal(fairyDiagramFit(0, 520, 179, 1259), 1);
assert.equal(fairyDiagramFit(1100, 520, 0, 0), 1);

const svgStub = (viewBox, attrs) => ({
  viewBox: { baseVal: viewBox },
  getAttribute: (name) => attrs[name] ?? null,
});
// Objects cross the vm realm boundary, so compare fields, not prototypes.
const fromViewBox = fairyDiagramNaturalSize(svgStub({ width: 10, height: 20 }, {}));
assert.equal(fromViewBox.width, 10);
assert.equal(fromViewBox.height, 20);
const fromAttrs = fairyDiagramNaturalSize(svgStub({ width: 0, height: 0 }, { width: '30', height: '40' }));
assert.equal(fromAttrs.width, 30);
assert.equal(fromAttrs.height, 40);
assert.equal(fairyDiagramNaturalSize(svgStub({ width: 0, height: 0 }, {})), null);

const svgId = 'genui-mermaid-0';
assert.equal(fairyDiagramNodeKey({ id: `${svgId}-flowchart-A-0` }, svgId), 'A');
assert.equal(fairyDiagramNodeKey({ id: `${svgId}-flowchart-my-node-12` }, svgId), 'my-node');
assert.equal(fairyDiagramNodeKey({ id: `${svgId}-flowchart-x_y-3` }, svgId), 'x_y');
assert.equal(fairyDiagramNodeKey({ id: '' }, svgId), null);

const keys = new Set(['A', 'B', 'a_b']);
const edge = (id) => ({ getAttribute: (name) => (name === 'data-id' ? id : null) });
assert.equal(fairyDiagramEdgeEnds(edge('L_A_B_0'), keys).join('>'), 'A>B');
// Underscore-bearing node ids resolve by longest known prefix, not by splitting.
assert.equal(fairyDiagramEdgeEnds(edge('L_a_b_B_2'), keys).join('>'), 'a_b>B');
// Edges to a subgraph have no node endpoint and are left unhighlighted.
assert.equal(fairyDiagramEdgeEnds(edge('L_S1_C_0'), keys), null);

console.log('diagram interactive: ok');
