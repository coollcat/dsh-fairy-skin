// Regenerate docs/demo-diagram-interactive.html from the real sources:
//   node tools/build-demo.mjs
//
// The demo is opened through the GUI's file route, so its own URL has no useful
// directory: relative asset paths resolve against /api/ and 404. Mermaid is
// therefore requested from the running GenUI plugin first and falls back to the
// repo-relative copy when the file is served from the repository root. The
// interaction layer and its styles are inlined from the shipping sources so the
// demo cannot drift from the feature it demonstrates.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const partSource = fs.readFileSync(path.join(root, 'src/client/parts/35-diagram-interactive.js'), 'utf8');
const skinCss = fs.readFileSync(path.join(root, 'src/client/skin.css'), 'utf8');
const cssStart = skinCss.indexOf('/* ── GenUI diagrams');
const cssEnd = skinCss.indexOf('/* PC 地图', cssStart);
if (cssStart < 0 || cssEnd < 0) throw new Error('diagram CSS block not found in skin.css');
const diagramCss = skinCss.slice(cssStart, cssEnd).trim();

const page = `<!doctype html>
<html lang="zh-CN" data-fairy-skin="on" data-fairy-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GenUI 流程图交互示范</title>
<style>
  :root { color-scheme: dark; }
  body {
    margin: 0; padding: 28px clamp(16px, 4vw, 48px) 64px;
    background: radial-gradient(1200px 600px at 20% -10%, #0d2140 0%, #060d18 55%, #04090f 100%);
    color: #e6f1fa; font: 14px/1.7 system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    min-height: 100dvh;
  }
  h1 { font-size: 22px; margin: 0 0 6px; letter-spacing: -.01em; }
  .lead { color: #9db0c2; margin: 0 0 26px; max-width: 68ch; }
  .tips { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 26px; padding: 0; list-style: none; }
  .tips li {
    padding: 4px 10px; border: 1px solid rgba(110, 205, 255, .22); border-radius: 999px;
    background: rgba(90, 208, 255, .06); color: #c7dcea; font-size: 12px;
  }
  section {
    max-width: 860px; margin: 0 0 26px; padding: 16px 18px 20px;
    border: 1px solid rgba(110, 205, 255, .18); border-radius: 14px;
    background: rgba(9, 22, 38, .72);
  }
  h2 { font-size: 13px; font-weight: 600; color: #9db0c2; margin: 0 0 12px; letter-spacing: .02em; }
  .note { color: #657b90; font-size: 12px; margin-top: 8px; }
  body[data-demo-error]::before {
    content: "Mermaid 资源加载失败：请从运行中的应用里打开本页，或把仓库根目录作为静态站点访问。";
    display: block; margin-bottom: 16px; padding: 10px 12px; border-radius: 8px;
    background: rgba(212, 87, 78, .16); color: #ffb4ad; font-size: 13px;
  }

${diagramCss}
</style>
</head>
<body>
<h1>GenUI 流程图交互示范</h1>
<p class="lead">这是 Fairy 在 Mermaid 渲染结果上做的一层 DOM 增强：不修改 GenUI 本体，图表渲染完就能直接操作。</p>
<ul class="tips">
  <li>点击节点：高亮上下游</li>
  <li>拖拽：平移</li>
  <li>滚轮 / 双指：缩放</li>
  <li>右下角百分比：重置</li>
  <li>Esc：复位</li>
</ul>

<section>
  <h2>流程图 · 点「判断」看上下游</h2>
  <div data-genui-mermaid><div id="flow"></div></div>
  <p class="note">节点、连线、边标签会一起淡出，底部胶囊显示节点说明和直接关联数量。</p>
</section>

<section>
  <h2>时序图 · 同样可以拖拽与缩放</h2>
  <div data-genui-mermaid><div id="seq"></div></div>
  <p class="note">非流程图没有节点语义，但平移 / 缩放照常可用。</p>
</section>

<script>
// ---- inlined from src/client/parts/35-diagram-interactive.js ----------------
${partSource}
// ---- demo bootstrap --------------------------------------------------------
(async () => {
  const sources = [
    '/plugins/@changfenhuang/dsh-genui/assets/mermaid.js',
    '../vendor/genui/lib/assets/mermaid.js',
  ];
  const load = (src) => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => { script.remove(); reject(new Error(src)); };
    document.head.append(script);
  });
  for (const src of sources) {
    try { await load(src); break; } catch (error) { /* next source */ }
  }
  const assets = window.__GenuiAssets__;
  if (!assets || !assets.mermaid) { document.body.setAttribute('data-demo-error', ''); return; }
  const render = async (target, code) => {
    target.innerHTML = await assets.mermaid.renderMermaid(code, target);
  };
  await render(document.getElementById('flow'), [
    'flowchart TD',
    '  A[收到 dsh-ui 围栏] --> B{含 mermaid 节点?}',
    '  B -->|是| C[渲染静态 SVG]',
    '  B -->|否| D[其他组件]',
    '  C --> E[Fairy 挂载交互层]',
    '  E --> F[拖拽 / 缩放 / 节点聚焦]',
    '  D --> F',
    '  F --> G[MutationObserver 监听后续图表]',
  ].join('\\n'));
  await render(document.getElementById('seq'), [
    'sequenceDiagram',
    '  participant U as 用户',
    '  participant C as 客户端',
    '  participant F as Fairy 交互层',
    '  U->>C: 点击节点',
    '  C->>F: click (capture)',
    '  F-->>C: 高亮邻居 + 更新胶囊',
    '  U->>C: 滚轮缩放',
    '  C->>F: wheel (passive: false)',
    '  F-->>C: transform: translate() scale()',
  ].join('\\n'));
  installDiagramInteractivity();
})();
</script>
</body>
</html>
`;

fs.writeFileSync(path.join(root, 'docs/demo-diagram-interactive.html'), page);
console.log('wrote docs/demo-diagram-interactive.html', (page.length / 1024).toFixed(1) + 'KB');
