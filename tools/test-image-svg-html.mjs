// Fairy image extension contract: validate_dsh_ui accepts inline svg/html on
// `image`, and the built client carries the asserted renderer patch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installGenuiHostBridge } from '../lib/genui-bridge.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// GenUI renderer assertions live in the lazy GenUI chunk.
const client = fs.readFileSync(path.join(root, 'lib/client.genui.js'), 'utf8');
const host = fs.readFileSync(path.join(root, 'lib/genui-host.js'), 'utf8');
const vendorHost = fs.readFileSync(path.join(root, 'vendor/genui/lib/host.js'), 'utf8');

assert.ok(!vendorHost.includes('svg: "string",\n\t\thtml: "string"'), 'upstream host stays byte-identical');
assert.match(host, /image: schema\(\[\], \{[\s\S]{0,120}svg: "string",[\s\S]{0,60}html: "string"/);
assert.match(host, /type 'image' requires one of src, svg, or html \(string\)/);
assert.match(client, /function fairyHtmlDoc\(e\)/);
assert.match(client, /function fairyImageAuto\(\{ node: e \}\)/);
assert.match(client, /fairyImageAuto,\{node:e\},`\$\{t\}:\$\{e\.src\?\?e\.svg\?\?e\.html\}`/);
assert.doesNotMatch(client, /case`image`:return\(0,_.jsx\)\(up,\{node:e\},`\$\{t\}:\$\{e\.src\}`\);/);

const cleanups = [];
const tools = [];
const injections = [];
function runEffect(fn, label) {
  if (label) cleanups.push(label);
  const value = fn();
  if (value && typeof value.next === 'function') {
    let step = value.next();
    while (!step.done) {
      if (typeof step.value === 'function') cleanups.push(step.value);
      step = value.next();
    }
  }
  return () => {};
}
const scope = {
  logger: { warn() {} },
  on() { return () => {}; },
  inject(names, callback) {
    injections.push({ names, callback });
    return () => {};
  },
  reflect: { get() { return undefined; } },
  get() { return undefined; },
  effect: runEffect,
  skills: { register() { return () => {}; }, registerProvider() { return () => {}; } },
  systemPrompt: {
    getSectionOrder: () => 0,
    section() { return () => {}; },
  },
};
let plugin;
await installGenuiHostBridge({ plugin(value) { plugin = value; return value; } });
plugin.apply(scope);
for (const entry of injections) {
  if (!entry.names.includes('tools') && !entry.names.includes('skills')) continue;
  entry.callback({
    ...scope,
    tools: { register(definition) { tools.push(definition); return () => {}; } },
  });
}
const validate = tools.find((tool) => tool.name === 'validate_dsh_ui');
assert.ok(validate, 'validate_dsh_ui registered');

async function check(item) {
  return validate.execute({ spec: JSON.stringify({ items: [item] }) });
}
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle cx="6" cy="6" r="5"/></svg>';
const svgResult = await check({ type: 'image', svg, alt: '圆' });
assert.match(svgResult, /status=valid/);
assert.match(svgResult, /next=emit_fence/);
const htmlResult = await check({ type: 'image', html: '<p>你好</p>', caption: 'HTML' });
assert.match(htmlResult, /status=valid/);
const bothResult = await check({ type: 'image', src: 'https://example.test/a.png', svg, html: '<p>x</p>' });
assert.match(bothResult, /status=valid/);
const emptyResult = await check({ type: 'image', alt: '无来源' });
assert.match(emptyResult, /status=invalid/);
assert.match(emptyResult, /requires one of src, svg, or html/);
const badTypeResult = await check({ type: 'image', svg: 42 });
assert.match(badTypeResult, /status=invalid/);

for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup();
console.log('[fairy-skin] image svg/html: host validation and client patch ok');
