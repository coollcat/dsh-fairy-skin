// GenUI independence contract: the vendored Host must work without the
// @changfenhuang/dsh-genui profile package. No DSH boot, browser or network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installGenuiHostBridge } from '../lib/genui-bridge.js';
import { GENUI_SECTION_TEXT as BUILT_GENUI_SECTION_TEXT } from '../lib/genui-host.js';
import { GENUI_SECTION_TEXT, serveGenuiAsset } from '../vendor/genui/lib/host.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hostPath = path.join(root, 'vendor/genui/lib/host.js');
const hostSource = fs.readFileSync(hostPath, 'utf8');
assert.doesNotMatch(hostSource, /^import .*from ["'](?!node:)[^"']+["']/mu, 'Host has no external bare imports');
assert.doesNotMatch(hostSource, /import\(["']@deepseek-ai\//, 'Host has no unresolved dynamic DSH imports');
assert.match(hostSource, /async function importDshPackage/);
assert.match(hostSource, /if \(config\?\.fenceFeedback !== false\) installFenceFeedback/);
assert.match(GENUI_SECTION_TEXT, /SHOULD 优先直接用最小的合适组件/);
assert.doesNotMatch(GENUI_SECTION_TEXT, /Panel:|panel["']?:\s*true 只渲染/);
// The shipped section is the slimmed rewrite: trigger + load call + hard rules.
assert.match(BUILT_GENUI_SECTION_TEXT, /Before emitting UI, MUST call the skill tool to load `genui`/);
assert.match(BUILT_GENUI_SECTION_TEXT, /validate_dsh_ui/);
assert.match(BUILT_GENUI_SECTION_TEXT, /table\/choices/);
assert.ok(BUILT_GENUI_SECTION_TEXT.length < GENUI_SECTION_TEXT.length * 0.7, 'fence section is slimmed');
assert.doesNotMatch(BUILT_GENUI_SECTION_TEXT, /LOCAL-FIRST|RFC2119|Fairy delivery/);

const customSkills = new Map();
const sections = [];
const routes = [];
const injects = [];
const listeners = [];
const cleanups = [];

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

const baseScope = {
  logger: { warn() {} },
  on(name, fn) { listeners.push({ name, fn }); return () => {}; },
  inject(names, callback) { injects.push({ names, callback }); return () => {}; },
  reflect: { get() { return undefined; } },
  get() { return undefined; },
  effect: runEffect,
  skills: {
    register(skill) {
      customSkills.set(skill.name, skill);
      return () => customSkills.delete(skill.name);
    },
  },
  systemPrompt: {
    // DSH 0.4.1 dropped STRUCTURED_OUTPUT, so the lookup yields undefined.
    getSectionOrder: () => undefined,
    section(section) {
      sections.push(section);
      return () => {
        const index = sections.indexOf(section);
        if (index >= 0) sections.splice(index, 1);
      };
    },
  },
};

let plugin;
await installGenuiHostBridge({ plugin(value) { plugin = value; return value; } });
assert.equal(plugin.name, 'fairy-genui-host');
assert.deepEqual(plugin.inject, ['systemPrompt', 'skills']);
plugin.apply(baseScope);
assert.ok(!listeners.some((entry) => entry.name === 'llm/stream'), 'disabled fence feedback must not register an LLM stream listener');

assert.ok(customSkills.has('genui-full'), 'vendored genui-full registered');
assert.ok(customSkills.has('fairy-map'), 'Fairy map skill registered');
assert.ok(!customSkills.get('genui-full').content.includes('### Panel'));
assert.ok(!customSkills.get('genui-full').content.includes('持续更新的会话面板使用'));
assert.ok(customSkills.get('genui-full').content.includes('## 组件词汇'));
assert.ok(customSkills.get('genui-full').content.includes('scene3d'));
for (const name of ['genui:fence', 'genui:reference', 'fairy:genui-guidance', 'fairy:map-guidance']) {
  assert.ok(sections.some((section) => section.name === name), `${name} registered`);
}
for (const section of sections) {
  assert.ok(Number.isFinite(section.order), `${section.name} has a finite order when STRUCTURED_OUTPUT is absent`);
}
const genuiGuidance = sections.find((section) => section.name === 'fairy:genui-guidance').text();
assert.match(genuiGuidance, /svg\/html/);
assert.doesNotMatch(genuiGuidance, /genui-full|先加载 `genui` skill|问卷/, 'bridge keeps only the Fairy-specific delta');
assert.doesNotMatch(genuiGuidance, /不要设置 panel/, 'channel rules live in the fence section only');

const tools = [];
const toolsInjection = injects.find((entry) => entry.names.includes('tools'));
assert.ok(toolsInjection, 'tools dependency fiber registered');
toolsInjection.callback({
  ...baseScope,
  tools: {
    register(definition) { tools.push(definition); return () => {}; },
  },
});
assert.deepEqual(tools.map((tool) => tool.name).sort(), ['render_ui', 'validate_dsh_ui']);
const renderUi = tools.find((tool) => tool.name === 'render_ui');
const validate = tools.find((tool) => tool.name === 'validate_dsh_ui');
const spec = { title: 'Fairy GenUI', items: [{ type: 'text', content: '独立运行' }] };
const renderResult = await renderUi.execute({ spec });
assert.match(renderResult, /^\[genui-render\]/);
assert.match(renderResult, /status=rendered/);
const meta = renderUi.output.presentationMeta({ spec });
assert.equal(meta.title, spec.title);
assert.deepEqual(meta.items, spec.items);
assert.equal(meta['dsh-go/view'].type, 'stack');
const validation = await validate.execute({ spec: JSON.stringify(spec) });
assert.match(validation, /^\[genui-validation\]/);
assert.match(validation, /next=emit_fence/);

let provider;
const skillsInjection = injects.find((entry) => entry.names.includes('skills'));
assert.ok(skillsInjection, 'skills dependency fiber registered');
skillsInjection.callback({
  ...baseScope,
  skills: {
    registerProvider(value) { provider = typeof value === 'function' ? value() : value; return () => { provider = undefined; }; },
  },
});
assert.ok(provider, 'bundled genui skill provider registered');
const summaries = await provider.list();
assert.equal(summaries[0].name, 'genui');
const genuiSkill = await provider.get();
assert.equal(genuiSkill.name, 'genui');
assert.match(genuiSkill.content, /通道有两条/);
assert.doesNotMatch(genuiSkill.content, /### Panel/);
assert.match(genuiSkill.description, /先加载/);
// The basic skill is the only spec after loading `genui`; its vocabulary must
// match the full reference (and therefore the Host schema), not omit card /
// callout / text while the system prompt uses them.
const fullSkill = fs.readFileSync(path.join(root, 'vendor/genui/SKILL.full.md'), 'utf8');
const vocabularyTypes = (raw) => new Set([...raw.split('\n')
  .filter((line) => /^(布局|展示|图表|交互|高级)：/.test(line))
  .join('\n')
  .matchAll(/`([a-z0-9-]+)`/g)].map((match) => match[1]));
assert.deepEqual(
  [...vocabularyTypes(genuiSkill.content)].sort(),
  [...vocabularyTypes(fullSkill)].sort(),
  'basic vocabulary equals the full reference',
);
// A `choices` card is only usable when the model sends both halves: `action`
// without `submit` used to render rows with no send button at all.
assert.match(genuiSkill.content, /`submit`（提交按钮文案）与 `action` 必须成对给出/);
// The ask card is a composition, not a new type: grouped choices (4 options),
// one free-text input as the fifth row, and one submit for the whole card.
assert.match(genuiSkill.content, /## 问卷：一卡多题 \+ 第 5 个输入框/);
assert.match(genuiSkill.content, /`groups` 只列问题组的 `group` id/);
assert.match(genuiSkill.content, /"type":"submit","label":"确定","action":"questionnaire"/);
const questionnaire = {
  items: [{
    type: 'card',
    items: [
      { type: 'choices', group: 'seen', title: '你在哪里看到舒曼波天线的？', items: [
        { label: '人体保健、助眠类舒曼波天线' },
        { label: '自己制作的 7.83Hz 发射天线' },
        { label: '检测地球舒曼共振的专业设备' },
        { label: '宣称能量场、地球频率、人体共振的产品' },
      ] },
      { type: 'input', id: 'seen_other', label: '其他', placeholder: '补充你看到的具体产品…' },
      { type: 'choices', group: 'goal', title: '你主要想了解什么？', items: [
        { label: '改善睡眠、人体健康' },
        { label: '天线工作原理和电路设计' },
        { label: '实际效果和科学真实性' },
        { label: '自己制作一套设备' },
      ] },
      { type: 'submit', label: '确定', action: 'questionnaire', groups: ['seen', 'goal'] },
    ],
  }],
};
const questionnaireValidation = await validate.execute({ spec: JSON.stringify(questionnaire) });
assert.match(questionnaireValidation, /status=valid/);
assert.match(questionnaireValidation, /next=emit_fence/);
const skinCss = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
for (const selector of ['.EJGP6G_submit', '.EJGP6G_control', '.V1MMBW_submitRow .V1MMBW_button.V1MMBW_submit', '.V1MMBW_card > .V1MMBW_field']) {
  assert.ok(skinCss.includes(selector), `questionnaire style for ${selector}`);
}

const webInjection = injects.find((entry) => entry.names.includes('webServer'));
assert.ok(webInjection, 'asset route dependency fiber registered');
webInjection.callback({
  ...baseScope,
  reflect: { get: (name) => (name === 'webServer' ? { register(route) { routes.push(route); return () => {}; } } : undefined) },
});
const assetRoute = routes.find((route) => route.path === '/plugins/@changfenhuang/dsh-genui/assets');
assert.ok(assetRoute, 'compatibility asset route registered');
const response = {
  statusCode: 0,
  headers: {},
  body: null,
  writeHead(status, headers) { this.statusCode = status; this.headers = headers; },
  end(body) { this.body = body; },
};
await assetRoute.handler(
  { method: 'GET', url: '/plugins/@changfenhuang/dsh-genui/assets/maplibre.js?rev=test', headers: {} },
  response,
);
assert.equal(response.statusCode, 200);
assert.match(response.headers['content-type'], /javascript/);
assert.ok(response.body.length > 1_000_000, 'MapLibre asset served from vendor directory');

// The exported route and local Host agree on the same flat-file policy.
const traversal = {
  statusCode: 0,
  headers: {},
  writeHead(status, headers) { this.statusCode = status; this.headers = headers; },
  end() {},
};
await serveGenuiAsset(
  { method: 'GET', url: '/plugins/@changfenhuang/dsh-genui/assets/../index.js', headers: {} },
  traversal,
);
assert.equal(traversal.statusCode, 404);

// system-prompt/assemble must not add a second copy of what the skill already
// carries: when the loaded content covers the component reference, the
// genui:reference section is empty and the fence section keeps one load call.
const assemble = listeners.find((entry) => entry.name === 'system-prompt/assemble');
assert.ok(assemble, 'assemble listener registered');
baseScope.reflect = {
  get(name) {
    if (name === 'skills') return {
      list: async () => [{ name: 'genui', invocation: { modelInvocable: true } }],
      get: async () => ({ name: 'genui', invocation: { modelInvocable: true }, content: genuiSkill.content }),
    };
    if (name === 'tools') return {
      get: () => ({ parameters: { properties: { name: { type: 'string' } } }, output: { schema: { properties: { content: { type: 'string' } } } } }),
      getAll: () => [{ name: 'skill' }],
    };
    if (name === 'workingDirectory') return { ensure: async () => '/tmp' };
    return undefined;
  },
};
const assembly = { sections: [
  { name: 'genui:reference', text: 'dsh-genui:component-reference' },
  { name: 'genui:fence', text: BUILT_GENUI_SECTION_TEXT },
] };
const assembled = await assemble.fn(assembly, { scope: {}, signal: undefined }, async () => assembly);
assert.equal(assembled.sections[0].text, '', 'skill content satisfies the component reference');
assert.equal(assembled.sections[1].text, BUILT_GENUI_SECTION_TEXT, 'fence section is not duplicated at assemble time');

console.log('[fairy-skin] GenUI independence: host tools, skills, prompts, assets and validation ok');
