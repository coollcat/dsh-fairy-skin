/**
 * GenUI host bridge (vendored under the Fairy skin).
 *
 * Fairy owns the complete host half locally: system-prompt sections, tools,
 * skills and the compatibility asset route. No profile package is resolved at
 * runtime. The browser half remains vendor/genui/lib/client.js. The Host here
 * is the build-generated copy with Fairy's asserted image patch applied; the
 * byte-identical upstream stays under vendor/genui/lib/host.js.
 */
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply as applyGenuiHost } from './genui-host.js';

const GENUI_FULL_SKILL_FILE = fileURLToPath(new URL('../vendor/genui/SKILL.full.md', import.meta.url));
// One map skill, one catalog entry. Vendor detail (Amap/Tencent fields, error codes,
// jump-link parameters) ships as plain reference markdown under fairy-map/, resolved
// from the skill's resourceBase, so it never shows up as its own skill.
const FAIRY_MAP_SKILL_FILE = fileURLToPath(new URL('./fairy-map-skill.md', import.meta.url));
const FAIRY_MAP_BASE_DIR = dirname(FAIRY_MAP_SKILL_FILE);
const FAIRY_DIAGRAM_SKILL_FILE = fileURLToPath(new URL('../skills/fairy-diagram/SKILL.md', import.meta.url));

function loadSkill(file, expectedName) {
  const raw = readFileSync(file, 'utf8');
  const end = raw.indexOf('\n---\n', 4);
  if (!raw.startsWith('---\n') || end < 0) throw new Error(`${file} has invalid frontmatter`);
  const front = raw.slice(4, end);
  const field = (key) => new RegExp(`^\\s*${key}\\s*:\\s*(.+?)\\s*$`, 'mu').exec(front)?.[1]?.replace(/^['"]|['"]$/gu, '');
  const name = field('name');
  const description = field('description');
  if (name !== expectedName) throw new Error(`${file} frontmatter name must be ${expectedName}`);
  if (!description) throw new Error(`${file} frontmatter has no description`);
  return { name, description, content: raw.slice(end + 5) };
}

const FAIRY_MAP_REMINDER = [
  'Fairy owns `fairy_map_*` (route/geocode/poi/util) and the `fairy-map` skill; load it before travel planning, navigation or a map card.',
  'Use `includeGeometry:true` for real GCJ-02 polylines; never draw a straight line as a fake route. No lng/lat in prose; do not search for real photos unless asked.',
  'Read its reference files (fairy-map/travel-plan.md, fairy-map/amap.md, fairy-map/tencent.md, fairy-map/export.md, fairy-map/util.md) only when their fields, error codes or jump-link params are needed.',
].join('\n');

// Only the Fairy-specific delta that the vendored skill does not carry. The
// trigger, load call and component rules live in the Host's fence section and
// in `genui`/`genui-full`; repeating them here made the always-on prompt longer
// without adding information.
const FAIRY_GENUI_REMINDER = 'Fairy 自带 GenUI（宿主模块，不依赖 profile 包）：image 除 src 外可用 svg/html 内联源码（各≤12000 字符，至少一项）；svg 转 data URL、html 进无脚本 sandbox iframe，均在浏览器完成。';

/** Register the vendored host and Fairy-owned skills inside one child scope. */
export function installGenuiHostBridge(ctx) {
  ctx.plugin({
    name: 'fairy-genui-host',
    inject: ['systemPrompt', 'skills'],
    apply(scope) {
      try {
        applyGenuiHost(scope, { fenceSection: 'full', fenceFeedback: false });
      } catch (error) {
        scope.logger?.warn?.('[fairy-skin] vendored genui host failed', error);
      }

      try {
        const genuiFull = loadSkill(GENUI_FULL_SKILL_FILE, 'genui-full');
        const fairyMap = loadSkill(FAIRY_MAP_SKILL_FILE, 'fairy-map');
        const fairyDiagram = loadSkill(FAIRY_DIAGRAM_SKILL_FILE, 'fairy-diagram');
        scope.effect(function* () {
          yield scope.skills.register({
            name: genuiFull.name,
            description: genuiFull.description,
            content: genuiFull.content,
            source: 'custom',
            invocation: { modelInvocable: true, userInvocable: true },
          });
          yield scope.skills.register({
            name: fairyMap.name,
            description: fairyMap.description,
            content: fairyMap.content,
            path: FAIRY_MAP_SKILL_FILE,
            resourceBase: { kind: 'directory', path: FAIRY_MAP_BASE_DIR },
            source: 'custom',
            invocation: { modelInvocable: true, userInvocable: true },
          });
          yield scope.skills.register({
            name: fairyDiagram.name,
            description: fairyDiagram.description,
            content: fairyDiagram.content,
            path: FAIRY_DIAGRAM_SKILL_FILE,
            source: 'custom',
            invocation: { modelInvocable: true, userInvocable: true },
          });
          yield scope.systemPrompt.section({
            name: 'fairy:genui-guidance',
            order: scope.systemPrompt.getSectionOrder('STRUCTURED_OUTPUT'),
            interpolate: false,
            text: () => FAIRY_GENUI_REMINDER,
          });
          yield scope.systemPrompt.section({
            name: 'fairy:map-guidance',
            order: scope.systemPrompt.getSectionOrder('STRUCTURED_OUTPUT'),
            interpolate: false,
            text: () => FAIRY_MAP_REMINDER,
          });
        }, 'fairy-skin: genui skills and guidance');
      } catch (error) {
        scope.logger?.warn?.('[fairy-skin] genui skill registration failed', error);
      }
    },
  });
}
