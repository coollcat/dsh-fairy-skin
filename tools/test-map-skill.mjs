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
    getSectionOrder: (name) => (name === 'STRUCTURED_OUTPUT' ? 9900 : 0),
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
assert.equal(definition.name, 'fairy-map-util', 'detail skills register after the core one');
assert.deepEqual(
  registered.map((skill) => skill.name),
  ['genui-full', 'fairy-map', 'fairy-map-amap', 'fairy-map-tencent', 'fairy-map-export', 'fairy-map-util'],
  'core skill plus three on-demand detail skills',
);
definition = registered[1];
assert.equal(definition.name, 'fairy-map');
assert.ok(definition.content.length < 8000, 'core skill stays small');
assert.equal(definition.source, 'custom');
assert.deepEqual(definition.invocation, { modelInvocable: true, userInvocable: true });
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
  'fairy-map-amap', 'fairy-map-tencent', 'fairy-map-export', 'fairy-map-util', 'card: true',
  '绝不', '直线', 'routes',
]) assert.ok(definition.content.includes(must), `skill guidance contains ${must}`);

assert.equal(sections.length, 2, 'GenUI and map always-on reminder sections');
const mapSection = sections.find((section) => section.name === 'fairy:map-guidance');
const genuiSection = sections.find((section) => section.name === 'fairy:genui-guidance');
assert.ok(mapSection, 'map reminder registered');
assert.ok(genuiSection, 'GenUI reminder registered');
assert.equal(mapSection.order, 9900);
assert.match(mapSection.text(), /skill/);
assert.match(mapSection.text(), /fairy-map/);
assert.match(mapSection.text(), /fairy_map_\*/);
assert.match(mapSection.text(), /includeGeometry:true/);
assert.match(mapSection.text(), /free GenUI compositions/);
assert.match(mapSection.text(), /not fixed dsh-map-tools RouteCard\/turnTail cards/);
assert.match(mapSection.text(), /Do not search for real photos unless asked/);
assert.match(genuiSection.text(), /主动使用/);
assert.match(genuiSection.text(), /render_ui/);
assert.ok(effects.includes('fairy-skin: genui skills and guidance'));

console.log('[fairy-skin] fairy-map skill: registration + guidance ok');
