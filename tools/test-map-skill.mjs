// Route-level test for the plugin-owned fairy-map skill and its always-on
// reminder. Runs the real installGenuiHostBridge with a fake cordis scope:
// no DSH boot, no genui package, no network. Run: node tools/test-map-skill.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installGenuiHostBridge } from '../lib/genui-bridge.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillPath = path.join(root, 'lib', 'fairy-map-skill.md');
const raw = fs.readFileSync(skillPath, 'utf8');
assert.ok(raw.startsWith('---\n'), 'skill file has frontmatter');
assert.match(raw, /^name: fairy-map$/mu);
assert.match(raw, /^description:\s*\S/mu, 'description is present for the model catalog');

let definition = null;
const registered = [];
let plugin = null;
const sections = [];
const effects = [];
const scope = {
  logger: { warn() {} },
  skills: {
    register(skill) {
      definition = skill;
      registered.push(skill);
      return () => { definition = null; };
    },
  },
  systemPrompt: {
    // DSH 0.4.1 dropped STRUCTURED_OUTPUT, so the lookup yields undefined.
    getSectionOrder: () => undefined,
    section(section) { sections.push(section); return () => {}; },
  },
  effect(fn, label) {
    effects.push(label);
    const value = fn();
    if (value && typeof value.next === 'function') {
      let step = value.next();
      while (!step.done) step = value.next();
    }
    return () => {};
  },
};
const ctx = {
  plugin(value) { plugin = value; return value; },
};

installGenuiHostBridge(ctx);
assert.ok(plugin, 'child plugin declared');
assert.equal(plugin.name, 'fairy-genui-host');
assert.ok(plugin.inject.includes('skills'), 'skills injection declared');
assert.ok(plugin.inject.includes('systemPrompt'), 'systemPrompt injection declared');

await plugin.apply(scope);
// genui itself may be absent in this harness; the map skill must still land.
assert.ok(definition, 'fairy-map skill registered independently of genui');
assert.deepEqual(
  registered.map((skill) => skill.name),
  ['genui-full', 'fairy-map', 'fairy-diagram'],
  'one map skill only; vendor detail is plain reference markdown',
);
definition = registered.find((skill) => skill.name === 'fairy-map');
assert.equal(definition.name, 'fairy-map');
assert.ok(definition.content.length < 8000, 'core skill stays small');
assert.equal(definition.source, 'custom');
assert.deepEqual(definition.invocation, { modelInvocable: true, userInvocable: true });
assert.equal(definition.path, skillPath, 'skill reports its own file');
assert.equal(definition.resourceBase?.kind, 'directory', 'reference files need a base directory');
assert.equal(definition.resourceBase.path, path.join(root, 'lib'), 'base directory is lib/');

for (const ref of ['amap.md', 'tencent.md', 'export.md', 'util.md', 'travel-plan.md']) {
  const file = path.join(root, 'lib', 'fairy-map', ref);
  assert.ok(fs.existsSync(file), `reference document exists: fairy-map/${ref}`);
  const body = fs.readFileSync(file, 'utf8');
  assert.ok(!body.startsWith('---\n'), `reference ${ref} is plain markdown, no skill frontmatter`);
}

// Travel planning must route to the acceptance checklist, not to a POI dump.
const travelPlan = fs.readFileSync(path.join(root, 'lib', 'fairy-map', 'travel-plan.md'), 'utf8');
assert.match(travelPlan, /13 项验收单/, 'checklist is the core of the travel-plan doc');
assert.match(travelPlan, /闭环校验/, 'closed-loop verification documented');
assert.match(travelPlan, /Plan B/, 'fallback triggers documented');
assert.match(
  definition.content,
  /fairy-map\/travel-plan\.md/,
  'core skill routes itineraries to the travel-plan doc',
);

assert.ok(definition.description.length > 10, 'routing description is informative');
assert.ok(definition.content.trimStart().startsWith('# Fairy'), 'frontmatter stripped from body');
assert.ok(!definition.content.includes('name: fairy-map'), 'frontmatter not leaked into body');
for (const must of [
  'fairy_map_route', 'fairy_map_geocode', 'fairy_map_poi', 'fairy_map_util',
  'includeGeometry', 'GCJ-02', 'maps_around_search', 'maps_search_detail',
  '停车', '车位', '每种方式', '独立', '待确认',
  '默认不找实拍', '行程', '缓冲',
  'uri.amap.com/navigation', 'callnative=1',
  'grid', '自由地图卡牌', '固定 RouteCard', 'turnTail',
  'fairy-map/amap.md', 'fairy-map/tencent.md', 'fairy-map/export.md', 'fairy-map/util.md',
  'card: true', '不是 skill',
  '绝不', '直线', 'routes',
]) assert.ok(definition.content.includes(must), `skill guidance contains ${must}`);

for (const gone of ['fairy-map-amap', 'fairy-map-tencent', 'fairy-map-export', 'fairy-map-util']) {
  assert.ok(!definition.content.includes(gone), `no dangling sub-skill name ${gone}`);
  assert.ok(!definition.description.includes(gone), `description has no sub-skill name ${gone}`);
}

assert.equal(sections.length, 2, 'GenUI and map always-on reminder sections');
const mapSection = sections.find((section) => section.name === 'fairy:map-guidance');
const genuiSection = sections.find((section) => section.name === 'fairy:genui-guidance');
assert.ok(mapSection, 'map reminder registered');
assert.ok(genuiSection, 'GenUI reminder registered');
// DSH 0.4.1 returns undefined for STRUCTURED_OUTPUT; the bridge falls back to
// the finite slot before output-spec (10150).
assert.ok(Number.isFinite(mapSection.order), 'map reminder has a finite order');
assert.ok(Number.isFinite(genuiSection.order), 'GenUI reminder has a finite order');
assert.equal(mapSection.order, 10140);
assert.match(mapSection.text(), /skill/);
assert.match(mapSection.text(), /fairy-map/);
assert.match(mapSection.text(), /fairy_map_\*/);
assert.match(mapSection.text(), /includeGeometry:true/);
assert.match(mapSection.text(), /do not search for real photos unless asked/i);
assert.match(mapSection.text(), /fairy-map\/amap\.md/, 'reminder points at reference files');
assert.match(mapSection.text(), /travel-plan\.md/, 'reminder points at the travel-plan checklist');
assert.doesNotMatch(mapSection.text(), /Load fairy-map-amap/, 'reminder never asks for sub-skills');
const genuiGuidance = genuiSection.text();
assert.match(genuiGuidance, /svg\/html/);
assert.doesNotMatch(genuiGuidance, /genui-full|先加载 `genui` skill/, 'load call lives in the fence section');
assert.doesNotMatch(genuiGuidance, /不要设置 panel/, 'channel rules live in the fence section only');
assert.ok(effects.includes('fairy-skin: genui skills and guidance'));

console.log('[fairy-skin] fairy-map skill: registration + guidance ok');
