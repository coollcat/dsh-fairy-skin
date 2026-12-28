
# 多端适配审计报告

> 仓库：`/home/ubuntu/dsh-work/dsh-fairy-skin`（Git `main`，基线 `600bbbd`）  
> 审计角色：多端适配审计子代理（`adapt-auditor`）  
> 写入范围声明：本报告仅写入 `docs/audits/multi-platform-audit.md`；未修改任何源码、构建产物、测试或 `vendor/`；辅助脚本均在 `/tmp`，未在仓库留下临时文件。  
> 审计日期：2026-12-22（Asia/Shanghai）
> 历史快照：基线 0.4.1（600bbbd）；落地状态见 [README.md](README.md)，行号与状态不代表当前 HEAD。

## 1. 摘要

- **问题总数：14 项**；其中 **P0 0 项，P1 2 项，P2 6 项，P3 6 项**。
- 基线验证：`node tools/verify.mjs` 通过；实时宿主 `http://127.0.0.1:3080` 可访问（Chromium headless 实测）。
- **最值得落地的 3 项**：
  1. **A-01**（P1）触屏/横屏/宽屏窄列下待办删除按钮只认 hover、不可见且可误触——直接阻断手机上删除待办。
  2. **A-02**（P1）宿主哈希类名映射表漏登记 4 个家族，且构建只展开 `.class`、不展开 `[class*=...]`/下划线类；Desktop/其它宿主构建存在整块样式与原生菜单隐藏规则失配风险（违反 `MAINTENANCE §4.23`）。
  3. **A-05 + A-04**（P2）iOS 上多处输入框字号 <16px 会触发聚焦自动缩放；同时 header/composer/home/map 多处触控目标只有 15–32px，低于 44px 触控基线。

### 实时探针结果（`/tmp/adapt_probe.mjs`，Chromium headless，真实宿主）

```json
phone-landscape-844x390 {"compact":false,"coarse":true,"hoverNone":true,"del":{"opacity":"0","width":"15px","height":"16px"},"agRowMinH":"30px","agNewH":"30px","smActionsWrap":"nowrap","settingsBack":"none"}
phone-landscape-667x375 {"compact":true,"del":{"opacity":"1","width":"44px","height":"44px"},"agRowMinH":"44px","smActionsWrap":"wrap","settingsBack":"inline-flex"}
ipad-1024x768 (hasTouch) {"compact":false,"coarse":true,"del":{"opacity":"0"},"agRowMinH":"30px","settingsBack":"none"}
desktop-forced-compact-1440 {"compact":true,"mqMax720":false,"smActionsWrap":"nowrap","settingsBack":"none"}
```

这组数据说明：667px 竖屏命中 `@media (max-width:760px)`（删除按钮 44px 可见）与 `@media (max-width:720px)`（管理页/设置返回生效）；844px 横屏与 1024px 触屏平板既不命中这些窗口断点，compact 也没有对应规则，删除按钮保持 `opacity:0`。

## 2. 审计范围、方法与文件核对

### 2.1 逐文件通读

- `src/client/skin.css`（4951 行）
- `src/client/parts/00-core.js`（42 行）、`10-shell.js`（1131 行）、`20-home.js`（1754 行）、`30-map.js`（1164 行）、`35-diagram-interactive.js`（457 行）、`40-apply.js`（4672 行）
- `lib/shared/host-classes.js`（90 行）
- `tools/build.mjs`（853 行）、`tools/parts.mjs`（35 行）
- 首帧注入：`lib/index.js:280-435`（`earlyScript` / `webserver/index-inject` / `early.css`、`early-fx.css` 路由）
- 生成产物：`lib/early.css`（256204 字节，由 `src/client/skin.css` 经 `tools/build.mjs:80,211-213,242-243` 生成）、`lib/early-fx.css`（14822 字节，同源效果拆分）
- 宿主页面模板：仓库内**不存在** `index.html`；宿主 `dist/index.html`（`/home/ubuntu/.npm-global/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/index.html:5`）提供 `<meta name="viewport" content="width=device-width, initial-scale=1" />`，**没有** `viewport-fit=cover`。插件只通过 `webserver/index-inject` 注入 `<link>` 与 `<script>`（`lib/index.js:367-388`）。
- 回归脚本：`tools/verify.mjs`、`tools/test-header-mobile.mjs`、`tools/test-todos-mobile.mjs`、`tools/test-composer-actions.mjs`、`tools/test-shell-performance.mjs`、`tools/visual-baseline.mjs`、`tools/visual-compare.mjs`、`tools/support/browser.mjs` 已逐文件/逐相关段阅读；其余 `test-*.mjs` 以关键字检索覆盖矩阵。

### 2.2 方法

1. 逐文件通读 + `/tmp/adapt_scan.mjs` 全量扫描 `px`、`vw/vh/dvh/svh`、`env(safe-area...)`、`@media`、`@container`、`@supports`、`:has()`、`color-mix`、`backdrop-filter`、`pointer/hover`、`touch-action`、`overscroll`、宿主哈希类名。
2. 复核 `MAINTENANCE.md §4` 硬约定与 `§5` 回归清单。
3. 用真实宿主启动 Chromium（`tools/support/browser.mjs`）在 667×375、844×390、1024×768、1440×900 与强制 compact 下实测样式/几何。
4. 未修改任何仓库源码；所有临时脚本位于 `/tmp/adapt_scan.mjs`、`/tmp/adapt_probe.mjs`、`/tmp/adapt_report/`。

## 3. 硬约定核对（`docs/MAINTENANCE.md §4`）

| 约定 | 核对结果 | 证据 |
| --- | --- | --- |
| §4.1 CSS 只认根标记；手机只认 `data-fairy-compact`，不写 `@media (max-width:600px)` 布局块 | 根标记合规；**未出现** `@media (max-width:600px)`；但仍有 51 个 `@media` 块（其中 43 个尺寸/指针/高度分支）与 7 个 `@container`，部分窗口断点无 compact 孪生 | `src/client/skin.css` 全量；A-01、A-03、A-08 |
| §4.4 看板限高公式 | 客户端 `fit()` 用实测 composerTop 写入 inline maxHeight，符合公式 | `src/client/parts/20-home.js:619-688`；CSS 里的 dvh 仅首帧兜底（A-06） |
| §4.10 compact 阈值 708/732、boot 600 | 客户端 `compactFor` 与 boot 脚本一致 | `src/client/parts/40-apply.js:3796`；`lib/index.js:360-361`；`src/client/parts/20-home.js:601-635` |
| §4.23 宿主哈希只认映射表，构建展开到 `:is(...)`，JS 用 `hostSelector()`/`hasHostClass()` | **违规**：4 个哈希家族未登记；构建只展开 `.class`；存在 `[class*="KE1Ra_menu"]` 与 `._7KE1Ra_triggerLabel` 写死哈希 | `lib/shared/host-classes.js:15-41,81-89`；`src/client/skin.css:431-433,1136-1137,1140-1148,1770`；`src/client/parts/40-apply.js:3482,3940`；A-02 |
| 触控/指针处理 | 使用了 `pointer:coarse`、`hover:none`、`pointer:fine`，但 CSS 与 JS 谓词不一致；多处触控目标 <44px；输入字号 <16px；删除按钮依赖 hover | A-01、A-04、A-05、A-14 |
| 44px/48px 触控 | 待办弹窗/议程部分控件已 44px；header、composer 手机行、首页行、地图站点操作仍是 15–32px | `tools/test-todos-mobile.mjs:418-419,436-437` 只在 mobile≤600 检查；`tools/test-header-mobile.mjs:49` 反而断言 header 按钮 ≥28px；A-04 |
| §4.22 首帧接管 | `early.css` 只由 `src/client/skin.css` 构建；`lib/index.js:342-345` 首帧按 `prefers-color-scheme` 设主题，再由客户端按宿主主题服务纠正（见 §8 风险说明） | `tools/build.mjs:80,242-243`；`lib/index.js:333-362` |
| 无 `index.html` 模板注入 | 宿主页面不在本仓库；插件注入仅 head link/script，不注入 viewport meta | `lib/index.js:367-388`；宿主 `dist/index.html:5`；A-11 |

## 4. 问题详情

### A-01（P1）触屏/横屏/宽屏窄列：待办删除按钮仅 hover 可见（触摸不可见且可误触）

- **精确位置**：
  - `src/client/skin.css:4658-4666`（`.fairy-ag-row` min-height:30px；`.fairy-ag-del{opacity:0}`；仅 `.fairy-ag-row:hover .fairy-ag-del{opacity:1}`）
  - `src/client/skin.css:4708-4710`（`pointer:coarse` 只放大 summary，不管删除按钮/行高）
  - `src/client/skin.css:4720-4742`（`@media (max-width:760px)` 里才 `.fairy-ag-del{opacity:1;width:44px;height:44px}`、`.fairy-ag-row{min-height:44px}`）
  - `src/client/skin.css:4745-4761`（compact 块只做堆叠，不含行高/删除按钮/新建按钮触控尺寸）
  - `src/client/skin.css:4933-4947`（compact 项目区只补了 projname/addstream/addtodo/sadd/quick 等）
  - `src/client/parts/20-home.js:1337-1341`（个人待办删除按钮在 `row.kind === 'todo'` 时渲染）、`:1352-1356`（项目待办删除按钮）
- **问题描述**：删除按钮的可见性只在 `@media (max-width:760px)` 或鼠标 hover 时成立。凡是触摸设备但布局宽度 >760px（iPhone 横屏 844×390、iPad/Android 平板 1024×768、以及宽窗口 + 窄列 compact 的触屏设备），`@media (max-width:760px)` 不命中，`:hover` 不可靠、不持久，按钮保持 `opacity:0`；同时它在 DOM 里仍占位且可点击（`opacity:0` 不阻断 pointer events），存在不可见的删除热区。
- **证据**：
  - CSS 原文：`html[data-fairy-skin="on"] .fairy-ag-del { ... opacity: 0; ... }`（4665）、`html[data-fairy-skin="on"] .fairy-ag-row:hover .fairy-ag-del { opacity: 1; }`（4666）、`@media (max-width: 760px) { ... .fairy-ag-del { opacity: 1; width: 44px; height: 44px; ... } ... }`（4720-4731）。
  - 实测：844×390 触屏下 `getComputedStyle(.fairy-ag-del).opacity === "0"`、尺寸 15×16px、`.fairy-ag-row` min-height 30px；1024×768 触屏同样 `opacity:"0"`、行高 30px；667×375 触屏命中 760px 规则，`opacity:"1"`、44×44px、行高 44px。
- **修复方案**（补丁草案，加在 `skin.css` compact 段之前、4708 附近，并把最后两条 compact 规则放到 4933 之后以免顺序被覆盖）：

```css
/* A-01: hover-only delete is unreachable on touch; give touch and compact
   a visible 44px target without changing fine-pointer desktop. */
@media (pointer: coarse), (hover: none) {
  html[data-fairy-skin="on"] .fairy-ag-row { min-height: 44px; }
  html[data-fairy-skin="on"] .fairy-ag-del {
    opacity: 1; width: 44px; height: 44px; padding: 0; font-size: 20px;
  }
  html[data-fairy-skin="on"] .fairy-ag-new,
  html[data-fairy-skin="on"] .fairy-ag-addstream,
  html[data-fairy-skin="on"] .fairy-ag-addtodo,
  html[data-fairy-skin="on"] .fairy-ag-newstream button { min-height: 44px; }
  html[data-fairy-skin="on"] .fairy-ag-newstream input { min-height: 44px; font-size: 16px; }
}
html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-row { min-height: 44px; }
html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-del {
  opacity: 1; width: 44px; height: 44px; padding: 0; font-size: 20px;
}
html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-new,
html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-addstream,
html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-addtodo,
html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-newstream button { min-height: 44px; }
```

（若希望严格保持 30px 行高，可只加 `.fairy-ag-del` 与按钮的 44px 声明；但触摸行高 44px 与现有 ≤760px/compact 规则一致，建议一并加。）
- **行为不变性论证**：新规则只在 `(pointer: coarse)`/`(hover: none)` 或 `html[data-fairy-compact]` 下生效；桌面鼠标（fine pointer + hover）仍走原 `:hover` 规则，行高/字号/布局不变。`@media (max-width:760px)` 原规则保留，667px 及以下行为与原实现一致。
- **验证步骤**：
  1. `node tools/verify.mjs`（静态断言不回归）。
  2. 现有回归：`WIDTHS=360,393,412,600,900,1440 node tools/test-todos-mobile.mjs /tmp/audit-todos`。
  3. 新增/临时验证：在 Chromium 移动上下文（`viewport:{width:844,height:390}, isMobile:true, hasTouch:true`）打开待办页，断言 `.fairy-ag-del` `opacity === "1"` 且 `44×44`；对 `1440×900` 桌面强制 `data-fairy-compact` 后同样断言；对 1024×768 触屏断言。再执行 `node tools/visual-baseline.mjs /tmp/vb-base` 与改动后 `node tools/visual-baseline.mjs /tmp/vb-after` → `node tools/visual-compare.mjs /tmp/vb-base /tmp/vb-after`，桌面 fine-pointer 截图应 0 diff，触屏/compact 截图仅删除按钮/行高按预期变化。

### A-02（P1）宿主哈希类名映射不完整；构建无法展开属性/下划线类；JS 写死哈希

- **精确位置**：
  - `lib/shared/host-classes.js:4-14`（明确 Web 与 Desktop 前缀不同）、`:15-41`（`HOST_CLASS_FAMILIES` 表）、`:49-62`（token 拆分为最后一个 `_`）、`:81-89`（`hostSelectorText` 只匹配 `\.([A-Za-z0-9]...)`）
  - `src/client/skin.css:431-433`（`.yHnPSG_trigger` / `.yHnPSG_label`）
  - `src/client/skin.css:1136-1137`（`.JObwrW_root`）；`src/client/parts/40-apply.js:3482`（`hostSelector('JObwrW_root')`）
  - `src/client/skin.css:1140-1148`（`.lXshSW_root/header/title/progress`）
  - `src/client/skin.css:1770`（`[class*="KE1Ra_menu"]`）；`src/client/parts/40-apply.js:3940`（`._7KE1Ra_triggerLabel`）
- **问题描述**：按 `MAINTENANCE §4.23`，宿主 CSS module 哈希类名只允许通过映射表展开；但当前有 4 个疑似宿主/宿主插件哈希家族没有登记：`yHnPSG`、`JObwrW`、`lXshSW`、`KE1Ra`（以及 JS 的 `._7KE1Ra_triggerLabel`）。同时构建期 `hostSelectorText()` 只扫描 `.class` 形式，不会展开 `[class*="KE1Ra_menu"]` 这类属性选择器；也不会匹配以下划线开头的类（如 `._7KE1Ra_triggerLabel` 或可能的 `_7KE1Ra_menu`）。这意味着在 Desktop 或另一套宿主构建使用不同前缀时：`JObwrW_root` 上下文环、`lXshSW_root` 输入坞上方待办条、`yHnPSG_trigger` 设置入口、以及“隐藏原生模型菜单”的 `KE1Ra_menu` 规则会失配；原生模型菜单可能与 Fairy 自定义模型面板同时出现或标签读取失败。
  - 说明：`EJGP6G_*`、`V1MMBW_*` 来自随插件分发的 `vendor/genui/lib/client.js`（已实测 grep 到该文件），是 GenUI 自身构建哈希，不是宿主构建哈希，故不列入宿主映射缺失；`lXshSW/JObwrW/yHnPSG/KE1Ra` 不属于本仓库自有 `.fairy-*` / `.sm-*` 类。
- **证据**：
  - `/tmp/adapt_scan.mjs` 输出：`host-like tokens unknown families (25)`，其中非常量类名的未知家族正是 `yHnPSG`、`JObwrW`、`lXshSW`、`KE1Ra`。
  - `hostSelectorText` 正则：`return source.replace(/\.([A-Za-z0-9][A-Za-z0-9_-]*)/g, ...)`（`lib/shared/host-classes.js:84`）；`hostClassNames()` 拆分规则见 51-55、`hostSelectorText` 不处理 `[class*=]`。
  - `skin.css:1770` 的 `[class*="KE1Ra_menu"]` 与 `40-apply.js:3940` 的 `._7KE1Ra_triggerLabel` 都包含构建相关前缀。
  - 仓库 `tools/verify.mjs` 中没有任何针对 `HOST_CLASS_FAMILIES` / `hostSelectorText` 的断言（grep 结果为空）。
- **修复方案**：
  1. 从 Desktop 构建（以及当前 Web 宿主）抓取真实类名，补齐映射表。精确改法示例（`lib/shared/host-classes.js:15-41`）：

```js
  ['yHnPSG', '<desktopPrefix>'],
  ['JObwrW', '<desktopPrefix>'],
  ['lXshSW', '<desktopPrefix>'],
  ['_7KE1Ra', '<desktopPrefix>'], // 以实际抓取到的族名为准；Web 现有 HTML 中确认是 _7KE1Ra 还是 7KE1Ra
```

  2. 扩展 `hostSelectorText` 支持属性子串与下划线开头的 token（`lib/shared/host-classes.js:84`）：

```js
const expand = (token) => {
  const [family, local] = splitHostToken(token);
  const group = local ? FAMILY_ALIASES.get(family) : null;
  return group ? group.map((name) => `.${local ? name + '_' + local : name}`) : null;
};
return source
  .replace(/\[class\*=["']([A-Za-z0-9_][A-Za-z0-9_-]*_[A-Za-z][A-Za-z0-9]*)["']\]/g, (match, token) => {
    const names = hostClassNames(token);
    return names.length === 1 ? match : `:is(${names.map((name) => `[class*="${name}"]`).join(',')})`;
  })
  .replace(/\.([A-Za-z0-9_][A-Za-z0-9_-]*)/g, (match, token) => {
    const names = hostClassNames(token);
    return names.length === 1 ? match : `:is(${names.map((name) => '.' + name).join(',')})`;
  });
```

  3. 将 `skin.css:1770` 与 `40-apply.js:3940` 中的硬编码选择器改为先经映射表得到的等价写法（或在确认实际类名后改用 `.family_local` 源码写法）；`40-apply.js` 用 `hostSelector('_7KE1Ra_triggerLabel').slice(1)` 或 `document.querySelector(hostSelector(...))`。
  4. 在 `tools/verify.mjs` 增加断言：扫描 `skin.css` 与 `src/client/parts/*.js` 中所有 `family_local` token/属性子串，必须能在表中找到；对 `hostSelectorText` 增加“第二前缀模拟”单测。
- **行为不变性论证**：补齐映射行只把未知宿主前缀加入 `:is(...)` 备选；当前 Web 构建匹配的第一个分支不变；在未提供 Desktop 前缀前不会改变任何现有匹配。扩展 `hostSelectorText` 对所有非映射类保持原样（`names.length===1` 返回原 match）。新增属性展开只影响 `[class*="family_local"]` 且只在存在映射时改写。
- **验证步骤**：`node tools/build.mjs`（只可在临时副本或允许构建时执行）→ `node tools/verify.mjs`；用脚本在测试 HTML 上设置第二个前缀类名（例如 `.wSkVaW_*`）验证 `hostSelector('...')` 匹配；`node tools/visual-baseline.mjs /tmp/vb1 && ... /tmp/vb2 && node tools/visual-compare.mjs /tmp/vb1 /tmp/vb2` 当前 Web 截图与测量应为 0 diff；Desktop 实机安装后按 §5 手动回归一次。

### A-03（P2）窗口宽度断点与 compact 双轨：`.sm-page` 与设置导航/返回键没有 compact 孪生

- **精确位置**：`src/client/skin.css:1735-1752`（设置导航横向滚动和 `.fairy-settings-back` 仅 `@media (max-width:720px)`；默认 `display:none`）；`src/client/skin.css:4052-4065`（`.sm-page .sm-rowMain/.sm-rowSecondary/.sm-rowMeta/.sm-rowActions` 仅 `@media (max-width:720px)`；4051 常态 `flex-wrap:nowrap`）；`:4052-4065` 无对应 `html[data-fairy-compact]` 规则。`ensureSettingsBack()` 生成返回按钮在 `src/client/parts/40-apply.js:4549-4563`。
- **问题描述**：`MAINTENANCE §4.1` 规定手机构图只认 `data-fairy-compact`，媒体查询问窗口会和“宽窗口+窄列”分叉。此处实测正是分叉：在 844×390 与 1024×768，`max-width:720px` 不命中；在 1440 桌面强制 compact 后同样不命中。结果 `.sm-page` 仍使用单行 actions（`nowrap`）、主行不换行、设置返回键 `display:none`；而 667×375 命中 720 断点后返回键为 `inline-flex`、actions 换行且 `.sm-rowMain` 设 `flex-basis:100%`。由于重建 compact 时窗口仍宽，窄列里的管理页/设置会回退桌面排布。
- **证据**：CSS 4051、4052-4065、1735-1752；实时探针：`844×390` → `smActionsWrap:"nowrap"`, `settingsBack:"none"`；`667×375` → `"wrap"`, `"inline-flex"`；`1440 强制 compact` → `mqMax720:false`, `smActionsWrap:"nowrap"`, `settingsBack:"none"`。
- **修复方案**（精确改法：把窗口断点块复制为 `html[data-fairy-compact][data-fairy-skin="on"]` 规则；保留原 `@media` 以便真正的窄窗口也生效）：

```css
/* A-03: compact column inside a wide window must get the same phone layout. */
html[data-fairy-compact][data-fairy-skin="on"] .AnXs9G_nav {
  overflow-x: auto !important; overflow-y: hidden !important; -webkit-overflow-scrolling: touch !important;
  touch-action: pan-x !important; scrollbar-width: none !important;
}
html[data-fairy-compact][data-fairy-skin="on"] .AnXs9G_nav::-webkit-scrollbar { width: 0 !important; height: 0 !important; }
html[data-fairy-compact][data-fairy-skin="on"] .AnXs9G_navList {
  display: flex !important; flex-wrap: nowrap !important; width: max-content !important;
}
html[data-fairy-compact][data-fairy-skin="on"] .AnXs9G_navCell { flex: 0 0 auto !important; }
html[data-fairy-compact][data-fairy-skin="on"] .fairy-settings-back {
  display: inline-flex !important; align-items: center !important; justify-content: center !important;
  width: 28px !important; height: 28px !important; margin-right: 6px !important; padding: 0 !important;
  border: 0 !important; border-radius: 50% !important; background: transparent !important;
  color: var(--fairy-text-2) !important; cursor: pointer !important;
}
html[data-fairy-compact][data-fairy-skin="on"] .sm-page .sm-rowMain { flex-basis: 100%; }
html[data-fairy-compact][data-fairy-skin="on"] .sm-page .sm-rowSecondary { align-items: flex-start; gap: 2px 8px; }
html[data-fairy-compact][data-fairy-skin="on"] .sm-page .sm-rowMeta { flex: 1 1 100%; }
html[data-fairy-compact][data-fairy-skin="on"] .sm-page .sm-rowActions {
  width: 100%; flex: 1 1 100%; margin-left: 0; justify-content: flex-start; flex-wrap: wrap; gap: 6px;
}
html[data-fairy-compact][data-fairy-skin="on"] .sm-page .sm-rowActions .sm-rowBtn { min-height: 44px; padding: 0 10px; }
html[data-fairy-compact][data-fairy-skin="on"] .sm-page .sm-rowActions .sm-rowBtn.sm-rowBtnIcon,
html[data-fairy-compact][data-fairy-skin="on"] .sm-page .sm-rowActions .sm-rowBtn.sm-markIcon { width: 44px; min-width: 44px; }
```

（更彻底的做法：把这些规则并入 `@media (max-width:720px), html[data-fairy-compact]` 不可行——媒体查询列表不能包含属性选择器，只能写 compact 副本；或者统一在构建期从 `data-fairy-compact` 生成副本，但目前构建没有该变换，`skin.css:3389-3391` 注释明确要求手写 compact 孪生。）
- **行为不变性论证**：新增规则只匹配 `html[data-fairy-compact]`；非 compact 桌面/平板完全不受影响。对所有原本 `max-width:720px` 的窄窗口，compact 通常也为真，两条规则声明相同，后写的 compact 规则值相同，不改变现有 667px 结果。
- **验证步骤**：Chrome 1440×900 强制 `data-fairy-compact`，检查 `getComputedStyle(.fairy-settings-back).display === 'inline-flex'`、`.sm-rowActions` `flex-wrap === 'wrap'`、宽度 100%；在真实设置页与“会话与工作区”页检查无横向溢出；`node tools/test-todos-mobile.mjs /tmp/audit-todos`（窗口宽度路径）与 `node tools/visual-compare.mjs`（桌面未 compact 应 0 diff）。

### A-04（P2）触控目标普遍低于 44px（header、compact composer、首页行、地图操作）

- **精确位置**：
  - Header：`src/client/skin.css:555-559`（`--fairy-top-toggle-center:28px`，opener 28px）；`:565-570`（hero 右/下 toggle 28px）；`:580`（headerCorner 28px）；`:586-591`（headerUtilities button `flex:0 0 28px; min-width:28px`，compact 也 28px）。
  - Compact composer：`:31`（`--fairy-chip-h:28px`）；`:2559-2598`（compact：primary 30x30、`GRgSLq_primary` 2573、slot/button 32x32 2588/2595、slot height 28 2580-2581）；`:3118-3134`（mobile chips 28px、mobile row 28px、think min 56px、cmd/upload 28px）；`:3348`（mobile team min 44px，是少数 44px 控件）。
  - 首页：`:4124-4126`（`.fairy-home-todo` padding 5px 12px + checkbox 14px）；`:4156`（padding 4px 12px）；`:4427-4430`（仅 addtodo/readall 44px compact）；`:4255`（`.fairy-home-sgroup-head{min-height:22px}`）；`:4166`（addentry 44px compact，但 coarse 的 `fairy-home-newchat` 只在 4183-4186 44px）。
  - 地图：`:3801-3811`（coarse：搜索/路线输入 44px；place-actions 只 32px）；`:3840-3845`（place-actions 22px）；`:3880-3884`（stopactions 22px，无 coarse 放大）；`:3922-3925`（exportrows button 26px；coarse 3804-3808 只覆盖 44px 的按钮列表包含 exportrows 是 3805，但 stopactions 不包含）。
  - 表格输入不走 token：`--fairy-fs-*` 已定义却仍有多处固定 10.5–13.5px 字号（见附录与 A-05）。
- **问题描述**：`44×44` 是移动端触控命中盒的通用基线（文档 `MAINTENANCE.md:170` 与 `test-todos-mobile.mjs:418-419,436-437` 只对 todo 页/弹窗强制）。实际手机 compact 下 header 四按钮 28px、composer 发送 30px/32px、手机两排 chips 28px；首页行高约 27px、checkbox 14px；地图站点操作 22px；844 横屏 `.fairy-ag-new` 30px。手指点击易误触，尤其 header 四按钮间距 6px。
- **证据**：`test-header-mobile.mjs:49` 断言 `button.w >= 28 && button.h >= 28`（说明当前测试基线就是 28px）；实时探针 844×390 `.fairy-ag-new` height 30px；CSS 行号如上。
- **修复方案**（分层，不改变桌面视觉）：
  - 首页/议程/地图粗指针 + compact 触控（可直接测试）：

```css
@media (pointer: coarse) {
  html[data-fairy-skin="on"] .fairy-home-todo { min-height: 44px; padding-block: 8px; }
  html[data-fairy-skin="on"] .fairy-home-todo input { width: 20px; height: 20px; flex-basis: 20px; }
  html[data-fairy-skin="on"] .fairy-home-sgroup-head { min-height: 44px; }
  html[data-fairy-skin="on"] .fairy-map-places .fairy-map-place-actions button,
  html[data-fairy-skin="on"] .fairy-map-stopactions button { width: 44px; height: 44px; min-width: 44px; }
}
html[data-fairy-compact][data-fairy-skin="on"] .fairy-home-todo { min-height: 44px; }
html[data-fairy-compact][data-fairy-skin="on"] .fairy-map-stopactions button { width: 44px; height: 44px; }
```

  - Composer/header：视觉尺寸 28/30/32px 是版式核心，直接放大到 44px 会显著改变三种布局高度；建议分两步：先把可点击热区用伪元素扩到 44px（center 不改变布局），但 header 按钮 gap 仅 6px，会相互重叠，需要同时把 `gap` 调到 12px 或把四按钮整体 44px 等比放大；composer mobile 行若放大到 44px，需同步重算 `--fairy-chip-h`/`--fairy-row-pad-top` 以及 `lockPhoneRows()` 读取的 token（`40-apply.js:954-1011`），不能只改 CSS。该部分不以“立即落地”处理，需单独视觉走查。
- **行为不变性论证**：上面可直接落地的 CSS 仅在 `(pointer: coarse)`/compact 生效；桌面 fine pointer 的行高/checkbox/按钮尺寸保持原值。`lockPhoneRows()` 用 token 写入 inline !important（954-1011），若改 token 则所有手机行同步变化，需按视觉基线确认。
- **验证步骤**：触屏上下文（hasTouch:true）390、667、844、1024 宽度，逐项断言 `getBoundingClientRect()` 宽高 ≥44（todo 既有断言可复用）；`node tools/visual-baseline.mjs` 仅触屏/compact 截图变化、桌面 0 diff；`node tools/verify.mjs` 中若增加 44px 断言需同步调整 `test-header-mobile.mjs:49` 的 28px 契约。

### A-05（P2）iOS Safari 输入框字号 <16px，聚焦触发自动缩放

- **精确位置**：
  - `src/client/skin.css:1332-1337`（`.fairy-set-input` height:30px; font 11px）
  - `src/client/skin.css:2324-2328`（`input.fairy-send-time` height:28px; font 12px）
  - `src/client/skin.css:2662-2665`（`input.fairy-timer-edit-time` height:24px; font 11px）
  - `src/client/skin.css:3893-3900`（`.fairy-map-leg select/input` height:24px; font 10.5px；coarse 规则 3801-3803 只覆盖了搜索/路线输入，不含 leg）
  - `src/client/skin.css:4644`（`.fairy-ag-newstream input` font 11px；仅 `@media (max-width:760px)` 4739 设 16px，compact 4933-4947 未设）
  - `src/client/skin.css:4344-4353`（待办弹窗 input/select/textarea 默认 13px，只有 compact 4407-4408 设 16px；网页/平板非 compact 触屏仍是 13px）
  - 参照：宿主 meta `width=device-width, initial-scale=1`（无 `maximum-scale`，见 §2.1 路径）；iOS Safari 对 `<16px` 输入控件聚焦会自动放大页面。
- **问题描述**：手机竖屏 compact 路径下大部分输入框被单独改成 16px，但设置页、定时发送菜单、地图分段输入、新流水输入、宽平板非 compact 的待办弹窗仍使用 10.5–13px；iOS 用户一点输入框页面就缩放，输入结束视图不恢复。
- **证据**：CSS 行号如上；实测宿主页面缺少 `maximum-scale`；搜索 `(pointer: coarse)` 规则只有 `fairy-map-search input, .fairy-map-route input`（3801-3803）与 `fairy-ag-quick input` compact（4945-4946），其余控件无 16px 例外。
- **修复方案**（加在粗指针/触屏块，统一 16px；不改桌面）：

```css
@media (pointer: coarse) {
  html[data-fairy-skin="on"] .fairy-set-input,
  html[data-fairy-skin="on"] .fairy-send-time,
  html[data-fairy-skin="on"] input.fairy-timer-edit-time,
  html[data-fairy-skin="on"] .fairy-map-leg select,
  html[data-fairy-skin="on"] .fairy-map-leg input,
  html[data-fairy-skin="on"] .fairy-ag-newstream input,
  html[data-fairy-skin="on"] .fairy-todo-field > input,
  html[data-fairy-skin="on"] .fairy-todo-field > select,
  html[data-fairy-skin="on"] .fairy-todo-field > textarea,
  html[data-fairy-skin="on"] .fairy-todo-date-row input { font-size: 16px; }
}
```

（`font-size:16px` 可能让 24px 高的地图 leg/time 输入纵向拥挤，需同步把 coarse 的 `height/min-height` 提到 44px；见 A-04。）
- **行为不变性论证**：仅 `(pointer: coarse)` 生效；桌面 fine pointer 的字体/高度不变。触屏上本来已有多处 16px/44px 规则，此改动是补齐同一策略。
- **验证步骤**：Chromium 触屏上下文（`hasTouch:true`）在 390、844、1024 宽检查上述控件 `getComputedStyle().fontSize === '16px'`；`node tools/test-todos-mobile.mjs /tmp/audit-todos` 不应回退；真机 iOS Safari 手动点一遍设置输入、定时发送时间、地图分段、新增流水、待办弹窗，确认不缩放（当前 CI 仅 Chromium，WebKit 覆盖见 A-09）。

### A-06（P2）`100dvh` 缺少 `vh` 回退，旧内核下弹窗/看板限高失效

- **精确位置**：
  - `src/client/skin.css:4162`（compact 首页 `max-height: calc(100dvh - 300px)`）
  - `:4208`（compact home on `max-height: calc(100dvh - 300px)`）
  - `:4298`（`.fairy-home` 预测量兜底 `max-height: calc(100dvh - 420px)`）
  - `:4321`（`.fairy-todo-dialog` `max-height: calc(100dvh - 40px)`）
  - `:4402`（compact todo dialog `max-height: 92dvh`）
  - `:4773`（compact home `max-height: calc(100dvh - 300px)`）
  - `:1219` / `:2059` 使用 `var(--fairy-vvh, 100dvh)`（有 JS 写入 px 时可用，但无 visualViewport 时降级仍落到 100dvh）。
- **问题描述**：`dvh` 在 iOS Safari <15.4、Android WebView / Chromium <108 不合法；声明整条被丢弃。首页 fit() 会写 inline maxHeight 可部分兜底，但待办弹窗（尤其 compact 底部抽屉 92dvh）没有任何 JS 高度兜底，旧内核下 `max-height` 失效，长内容可能超出可视区且 footer 被推走。
- **证据**：`:4320-4323` 与 `:4401-4402` 只在 `max-height` 使用 `dvh`，没有前一条 `vh` 声明；对比 `:4293` 已示范 `max-height: 30vh; max-height: 30dvh;` 的回退写法。
- **修复方案**：在每条 `dvh` 声明前加 `vh` 回退（现代浏览器后者覆盖前者）：

```css
/* A-06: legacy engines drop dvh; keep the same cap with vh. */
html[data-fairy-skin="on"] .fairy-todo-dialog { max-height: calc(100vh - 40px); max-height: calc(100dvh - 40px); }
html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-dialog { max-height: 92vh; max-height: 92dvh; }
html[data-fairy-compact][data-fairy-skin="on"] .fairy-home { max-height: calc(100vh - 300px); max-height: calc(100dvh - 300px); }
html[data-fairy-skin="on"][data-fairy-compact] .fairy-home { max-height: calc(100vh - 300px); max-height: calc(100dvh - 300px); }
html[data-fairy-skin="on"] .fairy-home { max-height: calc(100vh - 420px); max-height: calc(100dvh - 420px); }
html[data-fairy-skin="on"][data-fairy-home="on"] .fairy-home { max-height: calc(100vh - 300px); max-height: calc(100dvh - 300px); }
```

（保持源码中的原始选择器顺序，只需在原 `max-height` 前插一条同值 `vh`；如使用 `100dvh` 的其它行也按同一方式补。也可先设置 `--fairy-vvh` 的 px 再写 `max-height: calc(var(--fairy-vvh, 100vh) - 40px)`，但 `vh` 回退最小改动。）
- **行为不变性论证**：支持 `dvh` 的 Chromium/Safari 会解析后一条声明并覆盖前一条，计算值不变；不支持 `dvh` 的旧内核回退到 `vh`，只恢复合理限高，不影响现代渲染。
- **验证步骤**：`node tools/build.mjs`（临时副本）→ `node tools/verify.mjs`；`visual-baseline`/`visual-compare` 当前 Chromium 应为 0 diff；可在 Chromium DevTools 强制忽略 dvh 或静态断言源码成对出现 `vh`/`dvh`；真实旧 iOS/WebView 待补。

### A-07（P2）fixed 浮层/Toast 用 `innerWidth/innerHeight`，未跟随 `visualViewport`（软键盘/浏览器工具栏）

- **精确位置**：`src/client/parts/40-apply.js:217-268`（已有 visualViewport 测量、`--fairy-vvh`、IME 抬升）；`:1269-1292`（`placeFloating` 用 `window.innerWidth/innerHeight`，未用 vv）；`:2199-2279`（`openSendMenu` 用 `window.innerWidth/innerHeight` 夹取，2276-2278）；`:2812`、`:2849`、`:3192`、`:2019` 调用 `placeFloating`；`:2285-2291`（`.fairy-toast` 固定 `bottom:180px`，无 safe-area/visualViewport 变量）。
- **问题描述**：键盘弹出时布局视口（`window.innerHeight`）可能不缩小或只部分缩小，而 `visualViewport.height/offsetTop` 才是可见区域；`placeFloating` 按 `innerHeight` 把弹层放到键盘下面/视口外。该文件已为输入坞处理了 `--fairy-vvh`/IME 抬升，但弹层与 Toast 没有复用同一套可见区域。`openTimerPop` 在输入框仍聚焦、软键盘仍开启的路径下打开（`timerBar` 点击不会 blur 输入框），风险最直接；`.fairy-toast` 固定 180px 也不会随键盘上移。
- **证据**：`placeFloating` 第 1274-1275 行直接取 `window.innerWidth || 360`、`window.innerHeight || 640`，1279/1286/1288-1289 都用它夹取；而同一文件 219-265 行明确用 `window.visualViewport` 计算 `visibleHeight/offsetTop/keyboardHeight`。`syncViewport` 也没有把可见区域暴露给 `placeFloating`。
- **修复方案**（精确改法：在 `placeFloating` 顶部计算可见矩形，并用它替换 viewport 值）：

```js
const vv = window.visualViewport;
const visibleLeft = vv ? vv.offsetLeft : 0;
const visibleTop = vv ? vv.offsetTop : 0;
const viewportWidth = vv && vv.width ? vv.width : (window.innerWidth || 360);
const viewportHeight = vv && vv.height ? vv.height : (window.innerHeight || 640);
const minLeft = visibleLeft + margin;
const minTop = visibleTop + margin;
// width 仍以 viewportWidth - 2*margin 为上限
// above/below 使用 safe.top/bottom（rect 为布局视口坐标），但夹取区间改为
// [minTop, visibleTop + viewportHeight - height - margin]
const top = above >= minTop ? above : (below + height <= visibleTop + viewportHeight - margin ? below : minTop);
const left = Math.max(minLeft, Math.min(visibleLeft + viewportWidth - width - margin, safe.left + safe.width / 2 - width / 2));
```

  - `openSendMenu` 2276-2278 同样改用 `visualViewport.offsetLeft/offsetTop/width/height` 夹取；`.fairy-toast` 改为 `bottom: calc(180px + env(safe-area-inset-bottom, 0px))`，或在 `syncViewport` 写一个 `--fairy-vv-bottom` 并在键盘打开时抬升。
  - 无 visualViewport 时变量回退到原 `innerWidth/innerHeight`，行为不变。
- **行为不变性论证**：桌面/无软键盘时 `vv.offsetLeft/Top=0`、`vv.width/height===innerWidth/innerHeight`，计算结果与原逻辑一致；只有可见视口被键盘/浏览器 chrome 缩小时夹取区间变小，保证弹层仍可见。
- **验证步骤**：在 `tools/verify.mjs` 周囲件或新的 VM 用例中注入 `visualViewport={offsetTop:0,width:390,height:300}`、`innerHeight:700`，断言 `placeFloating` 输出 `top+height <= 300-8`；`node tools/verify.mjs`；真机 Android/iOS 打开键盘后点定时/发送菜单检查不被键盘遮挡（当前无模拟 IME 的自动测试，待补）。

### A-08（P3）手机横屏 844×390 落入平板模式；除地图外无高度分支

- **精确位置**：`src/client/parts/40-apply.js:3796`（compact 判据只按列宽 708/732）；`src/client/skin.css:4720-4742`（议程手机布局只在 `max-width:760px`）；`:3950-3958`（只有地图有 `@media (max-height:560px)` 短高分支）；`:2016-2024`、`:4507-4550`（平板/粗指针桌面态 wing 尺寸）；回归脚本 `tools/test-todos-mobile.mjs:20`、`tools/visual-baseline.mjs:28` 高度固定 900。
- **问题描述**：844×390（iPhone 横屏逻辑宽度）下实测 compact=false、coarse=true、hover none：议程用桌面 108px 日期列 + 两栏（单日）布局，三翼 composer 124px 高（占 390px 视口约 32%），而 667×375 会进入 compact 手机布局。只有地图底部面板在高度 ≤560 时缩短；聊天/待办/首页无短高策略。
- **证据**：实时探针 844×390 `compact:false, mq.max760:false, mq.max900:true, coarse:true, hoverNone:true`；667×375 `compact:true, mq.max720:true, mq.max760:true`。CSS 仅 `:3950` 一处 `@media (max-height:560px)`，其余没有高度/横屏分支。
- **修复方案**：不引入新的窗口宽度规则；在 `syncViewport()` 中按可见高度设置根属性（例如 `data-fairy-short`，`visibleHeight < 560`），把 `:3950-3958` 的地图短高规则与新增的 composer/议程短高规则统一挂到 `html[data-fairy-short]`；若要一套完整手机横向布局，应在 `compact` 判据中加入“可见高度 < 520 且 coarse pointer”并同步更新 `MAINTENANCE §4.10` 与测试（这属于契约变更，不建议本迭代顺手做）。当前至少补齐 A-01/A-03 后，844 横向的可操作性与删除功能已恢复；composer 高度可作为后续设计项。
- **行为不变性论证**：`data-fairy-short` 默认不写入；仅在 `visibleHeight < 560` 时写入，桌面高度 >560 时零影响；地图现有 `@media (max-height:560px)` 可保留或改成属性规则，二者条件等价。
- **验证步骤**：667×375 与 844×390 触屏上下文截图对比；检查 `.fairy-ag-del` 可见、`.fairy-ag-row` 44px、composer 不遮住看板（fit 实测）、地图 aside 可滚动；`node tools/test-todos-mobile.mjs /tmp/audit-todos`（当前脚本高度固定 900，需扩展高度参数）。

### A-09（P2）回归覆盖缺口：仅 Chromium、≤600 才启用触摸、无横屏/平板/强制 compact 全表面

- **精确位置**：
  - `tools/support/browser.mjs:52-81,158-174`（只解析/启动 `chromium`，无 WebKit/Firefox）。
  - `tools/test-todos-mobile.mjs:20`（`[360,393,412,600,900,1440]`，高度固定 900）；`:750-754`（mobile 组仅 `width <= 600` 才有 `isMobile/hasTouch`）；`:418-419,436-437`（只有 mobile 组检查 44px）。
  - `tools/test-header-mobile.mjs:17`（`[360,393,412,600,900,1440]`）；`:141-143`（≤600 才 touch）；`:166-177`（强制 compact 只检查 header 的 900/1440）；`:49`（header 按钮只要求 ≥28px）。
  - `tools/test-composer-actions.mjs:15`（1440、1100）；`:23`（桌面上下文，无 compact/coarse/触摸）。
  - `tools/visual-baseline.mjs:28`（7 档宽度，高度固定 900）；`:88-93`（w≤600 才 mobile/touch）；`:135-140`（仅 1440 强制 compact，且 `read()` 只量 composer 节点 74-80）；`:121-131`（hostile CSS 只在 393）。
  - `tools/test-shell-performance.mjs:175`（`coarsePointer: () => false`），`:353,379,406-423`（宽度/compact 场景为 fine pointer 模拟）。
- **问题描述**：现有回归非常好地覆盖了 360–1440 竖屏、桌面 1100/1440 的 composer/header/todo 路径，但无法捕获 A-01/A-03/A-05/A-08：没有 320px、768/820/1024 触屏、667×375/844×390 横屏、强制 compact 下的首页/待办/管理页/地图/设置、WebKit/Safari 或桌面 `viewport-fit=cover`；也没有第二套宿主前缀的 CSS 展开测试。
- **证据**：上述脚本行号；`visual-baseline` 仓库内没有已提交的 baseline 目录（历史截图已清理，不是脚本输入）。
- **修复方案**（测试不是本次可写范围，以下是给实现者的精确增量）：
  1. `test-todos-mobile.mjs`：增加 `HEIGHT` 环境变量/横屏上下文；mobile 组宽度扩为 `[360,393,412,600,667,844]`（844 用 landscape 390 高），desktop 组增加 `[768,820,1024]` 且加 `hasTouch:true`；增加 `forceCompact` 扫描（在每条宽度上同时跑一遍 `data-fairy-compact` 强制态，或至少 1440/1024 强制态），检查 `.fairy-ag-del` 可见、行高 44、无横向溢出。
  2. `test-header-mobile.mjs`：强制 compact 时同时检查 composer/首页/设置返回键/管理页；把 44px 触控契约从 28px 改为可配置断言（视觉未改前分开断言）。
  3. `test-composer-actions.mjs`：增加 390/667/844/1024 touch 上下文与强制 compact 1440，断言发送/语音/右簇不重叠（目前只桌面 1440/1100）。
  4. `visual-baseline.mjs`：增加 `forceCompact` 读取 home 卡片/列/设置/管理页；增加 667×375、844×390、1024×768 touch；至少在 CI 可跑一次 WebKit（如果宿主运行环境允许安装 Playwright WebKit），或在真机 Safari 手动回归。
  5. `verify.mjs`：增加宿主类名覆盖断言 + `hostSelectorText` 双前缀单测。
- **行为不变性论证**：仅测试文件/测试矩阵变更，不改生产代码；现有断言保留并扩展。
- **验证步骤**：`node tools/verify.mjs`；按上述 WIDTHS 运行各 `test-*.mjs`（输出到 `/tmp/...`，勿写仓库 `.tmp`）；`node tools/visual-baseline.mjs /tmp/vb1` + `/tmp/vb2` + `node tools/visual-compare.mjs /tmp/vb1 /tmp/vb2`。

### A-10（P3）其它 CSS 特性无回退：`:has()`、`color-mix()`、`overflow:clip`、无前缀 `backdrop-filter`

- **精确位置**：
  - `:has()` 共 20 处，关键项：`src/client/skin.css:576`（手机抽屉打开时隐藏 opener）、`:2186`（手动输入高度）、`:2769`（自动高度）、`:3520,3529,3534,3538,3599`（GenUI 问卷卡）、`:3965,3994,4003,4009`（GenUI 地图列表/坐标清理）。
  - `color-mix()` 7 处：`:3504-3507`（`--fairy-ask-*` 自定义属性）、`:3515`、`:3594`、`:3615`。
  - `overflow: clip`：`:292`（html 根）、`:1556`（侧栏）。
  - 无 `-webkit-` 前缀的 `backdrop-filter`：`:1204`（菜单/列表框）、`:3654`（地图比例尺）、`:4316`（todo overlay）、`:4394`（light overlay）；全文件仅 `:1263` 与 `:2756` 成对出现。
  - 全仓库唯一 `@supports` 是 `:307-309` 的 Firefox 滚动条检测；`@container` 7 处（2400-2495、4146）无 `@supports` 回退（>`@media` 只对 ≤720 窗口给 wing token 回退）。
- **问题描述**：这些是渐进增强还是关键行为？在旧 Safari（<15.4 不支持 `:has()`，<16.2 不支持 `color-mix()`）/旧 Android WebView 上：`:has()` 规则整条丢弃，`[data-changed-files]` 折叠、手动高度、GenUI 问卷/地图样式失效；`color-mix()` 自定义属性在计算值阶段非法，问卷卡边框/底色回退为 currentColor/透明；`backdrop-filter` 无 -webkit 前缀在 Safari ≤17 无模糊（背景半透明仍可读，非阻断）。`overflow: clip` 旧 Safari 回退为 visible，根横向裁切可能失效。
- **证据**：以上行号；`/tmp/adapt_scan.mjs` 统计 `:has() 20`、`color-mix 7`、`unprefixed backdrop-filter 8`（含变量）、`@supports 1`。
- **修复方案**：
  - 低风险回退：在每个无前缀 `backdrop-filter` 后/前补 `-webkit-backdrop-filter` 同值声明；在 `color-mix()` 声明前补静态 `rgba(...)` 回退（`--fairy-ask-line/--fairy-ask-line-strong/--fairy-ask-wash/--fairy-ask-wash-2` 先写 rgba，再用 color-mix 覆盖；深/浅主题需分别给 set，或用 `@supports (color: color-mix(in srgb, red, blue))` 包 color-mix 版本）。
  - `:has()` 若需兼容旧 Safari/WebView，只能通过 JS 在关键状态处打 `data-*`（例如 `data-fairy-manual-h` 已在元素上，可直接用 `[data-fairy-composer] [data-input-scroll][data-fairy-manual-h]` 替代 `:has`；变更文件折叠需要监听 `aria-expanded` 或保留原生行为）；代价较大，建议先确定宿主支持基线（DSH 当前 Chrome/Safari 版本要求由宿主决定），若基线为 Safari 16+ 则仅补前缀/color-mix 回退即可。
- **行为不变性论证**：前缀/静态回退声明在现代浏览器会被后续原声明覆盖，计算值不变；`@supports` 包裹时支持 color-mix 的浏览器走原分支。`:has()` 替换需保持同一状态语义，不能以纯 CSS 自动等价，需测试。
- **验证步骤**：`node tools/build.mjs`（临时副本）、`node tools/verify.mjs`、visual compare 0 diff；用 Playwright WebKit（若安装）或 BrowserStack/真机 Safari 15.3/16.1 检查问卷卡、输入高度、地图卡片；测试命令可加入 `npx playwright install webkit` 后运行 `visual-baseline`（当前脚本仅导入 chromium，需扩展 `loadWebKit`）。

### A-11（P3）安全区仅用于待办弹窗 footer；当前宿主无 `viewport-fit=cover`

- **精确位置**：`src/client/skin.css:4371`、`:4412`（唯一两处 `env(safe-area-inset-bottom)`）；`:3395-3401`、`:2586-2587`、`:3139`（compact composer 底部 padding/margin 归零）；`:555-570`（hero 固定 toggle 28px 顶部，无 `safe-area-inset-top`）；`:2285-2291`（toast 固定 bottom 180px）。宿主 `dist/index.html:5` 的 viewport meta 没有 `viewport-fit=cover`；`lib/index.js:367-388` 只注入 stylesheet/script，不注入 meta。
- **问题描述**：在当前 Web/PWA（无 viewport-fit=cover）下 `env(safe-area-inset-*)` 为 0，不构成可见缺陷；但如果 Desktop/WebView 壳层、Android edge-to-edge 或宿主未来给页面加 `viewport-fit=cover`，iOS 刘海/底部 Home Indicator 会压在 compact composer 底边、hero 固定按钮与 toast 上，而当前 CSS 没有任何安全区补偿。这是条件性适配风险，不是当前主站阻断项。
- **证据**：宿主 meta 行 5；仓库仅两处 `env(`（scan 输出 `safe-area (2)`）；compact composer `padding-bottom:0!important; margin-bottom:0!important`（2586-2587/3395-3401）；无 `env(safe-area-inset-top)`。
- **修复方案**（当前 env=0，视觉零变化；为 edge-to-edge 预留）：

```css
html[data-fairy-compact][data-fairy-skin="on"] .an3WzG_composerSeat {
  padding-bottom: env(safe-area-inset-bottom, 0px) !important;
}
html[data-fairy-skin="on"] .fairy-toast {
  bottom: calc(180px + env(safe-area-inset-bottom, 0px));
}
html[data-fairy-skin="on"] [data-sidebar-opener],
html[data-fairy-skin="on"][data-fairy-surface="hero"] [data-dsh-bottom-toggle],
html[data-fairy-skin="on"][data-fairy-surface="hero"] [data-sidebar-right-expand] {
  top: calc(var(--fairy-top-toggle-center) + env(safe-area-inset-top, 0px)) !important;
}
```

（若平台给了安全区，仍需把 composer 的 `height`/`fit()` 余量算入；宿主若启用 `viewport-fit=cover`，要同步更新 `lib/index.js` 的 head 注入或宿主模板，超出本仓库范围。）
- **行为不变性论证**：在当前宿主 `viewport-fit` 未覆盖时 `env()` 求值为 0px，`calc(... + 0px)` 等价原值；有安全区时只增加底部/顶部间距，不改变功能逻辑。
- **验证步骤**：`node tools/verify.mjs`；`visual-baseline`/`compare` 当前 Chromium 0 diff；在 iOS 模拟器/真机 Safari 手动加 `viewport-fit=cover`（或临时注入 meta）检查 composer 发送键不被 Home Indicator 遮住（待补，当前无自动安全区测试）。

### A-12（P3）首页待办删除仅绑定 `onDoubleClick`，触摸端缺少明确入口

- **精确位置**：`src/client/parts/20-home.js:817-822`（`onDoubleClick: () => act({ op:'remove', ... })`，行内只有 checkbox、文本、徽标、日期，无删除按钮）；`:823`（点击 label 内的 checkbox 切换 done）；`tools/test-todos-mobile.mjs` 只验证待办页 `.fairy-ag-del`（697-710），未验证首页双击删除。
- **问题描述**：首页个人/项目待办行删除只靠鼠标双击；触屏设备上 `dblclick` 不可靠（多数移动浏览器双击会缩放/被识别为两次 tap，且与 checkbox 点击区重叠），用户没有可见可点的删除入口。`MAINTENANCE.md:170` 要求“Fairy 自建待办可删除”，当前在手机上主要靠待办页（A-01 修复后可用）；首页行本身仍是触控不可发现入口。
- **证据**：`20-home.js:821` 使用 `onDoubleClick`，没有 click 删除按钮；CSS/JS 全文件无首页行删除按钮类名；既有测试只测 agenda 删除。
- **修复方案**：在 `todoRow` 的 `scope === 'personal'`/project 分支给 `item.kind === 'todo' || origin !== ...` 增加一个可选的 `button.fairy-home-del`（`aria-label='删除待办'`），仅在 `(pointer: coarse)`/compact 显示（桌面保持双击），点击 `event.preventDefault(); event.stopPropagation(); act({op:'remove',...})`；或长按菜单。CSS：`html[data-fairy-compact] .fairy-home-del { display:inline-flex; width:44px; height:44px; }`。
- **行为不变性论证**：新增按钮仅在 coarse/compact 显示；桌面原有双击与 checkbox 逻辑不变；新增 button 在 label 内需阻止默认行为避免切换 checkbox。
- **验证步骤**：`test-todos-mobile` 扩展断言手机首页会出现删除按钮且点击后触发 mocked `remove` POST；桌面端不显示且双击删除路径仍通过（现有写测试在 agenda 页，首页需补）；`node tools/verify.mjs`。

### A-13（P3）`visualViewport` 的 scroll/resize 每次触发整页 CSS 变量写入与布局读（iOS 工具栏/软键盘滚动性能）

- **精确位置**：`src/client/parts/40-apply.js:303-311`（无条件监听 `window` resize、document capture scroll、visualViewport resize/scroll）；`:217-268`（`syncViewport` 每次写根 `--fairy-vvh` 223、`--fairy-keyboard-inset` 263，并调用 `viewportSyncHook` 267）；`:4325-4331`（`viewportSyncHook` → rAF `syncComposerInput(true)`）；`:3865-3875`（`syncComposerInput` 调 `syncHeightAffordance` 与 `placeInputGrip`）；`:3383-3396`（`placeInputGrip` 读 card/input 的 `getBoundingClientRect`）。
- **问题描述**：iOS Safari 地址栏/工具栏在滚动时收缩会改变 `visualViewport.height` 并触发 resize/scroll；Android 软键盘与浏览器栏也会触发。当前回调每帧进入 `syncViewport`，即使键盘未打开也会更新根 `--fairy-vvh`（文档 §4.3 已指出写 `<html>` 会令整份文档失效重算，见 `40-apply.js:2294-2298` 的实测注释），随后 `placeInputGrip` 再做两次布局读取。功能正确，但移动端滚动/工具栏动画可能出现重排抖动，属于平台相关性能风险。
- **证据**：监听注册无条件（306-311），没有 `coarse`/keyboard/高度变化阈值过滤；`syncViewport` 每次调用 `viewportSyncHook`（267），`syncComposerInput(true)` 始终执行 `placeInputGrip` 布局读（3385-3386）；`--fairy-vvh` 写到 `ROOT`（223）。
- **修复方案**：仅在 `visualViewport.height` 相对上次变化超过 1px 或 keyboard 状态变化时写根变量；`syncViewport` 只在 `keyboard` 或 `surface==='hero'` 时调用 `viewportSyncHook`；`placeInputGrip` 可复用 `cardRect` 缓存或仅在 card/input 相对几何变化时读取；iOS 工具栏动画期间跳过（`vv.height` 变化但 `innerHeight` 未变时只更新 `--fairy-vvh`，不调用 composer fit）。
- **行为不变性论证**：阈值过滤在高度不变时跳过；键盘显式打开时仍走完整路径；桌面无 visualViewport 变化，行为一致。
- **验证步骤**：`node tools/test-shell-performance.mjs` 的 layout-read 计数需扩展 visualViewport 仿真用例；真机 iOS Safari 滚动页面录 Performance/检查长帧（待补）；`node tools/verify.mjs` 静态/VM 断言不回归。

### A-14（P3）CSS `pointer:coarse` 与 JS `touchPointer()`（含 `maxTouchPoints`）判定不一致

- **精确位置**：`src/client/parts/00-core.js:20-28`（`coarsePointer()` 只 matchMedia；`touchPointer()` 还看 `navigator.maxTouchPoints`）；`src/client/parts/40-apply.js:3737-3740`（`tabletTouch = !compact && window.innerWidth > 720 && touchPointer()`，据此设置 `data-fairy-send-mode`）；`src/client/skin.css:1463-1487`（`.fairy-send` 的显示与原生 primary 隐藏只在 `@media (pointer: coarse) and (min-width:721px)` 下）；`:2573`、`:2579` 等 compact 规则。
- **问题描述**：混合设备（触屏笔记本/带触控的平板接鼠标或触控板）可同时满足 `pointer: fine` 与 `maxTouchPoints > 0`：JS 设 `data-fairy-send-mode="fairy"`，但 CSS 因 `(pointer: coarse)` 不命中而不显示 `.fairy-send`、也不隐藏 `.GRgSLq_primary`；当前正好保留原生发送所以无功能损失，但 JS 属性与 CSS 状态互相矛盾，且任何仅按 `[data-fairy-send-mode="fairy"]` 编写的后续样式都会在混合设备上失配。
- **证据**：`40-apply.js:3738` 使用 `touchPointer()`，`00-core.js:25` 包含 maxTouchPoints；`skin.css:1463-1486` 使用 `@media (pointer: coarse)`；`400-apply` 未在 CSS 中读取 `maxTouchPoints`。
- **修复方案**：二者统一谓词：发送代理的 JS 判定改成 `coarsePointer()`（与 CSS 对齐），保留 `touchPointer()` 仅用于真正需要触摸意图的地方（如焦点/IME）；或 CSS 使用 `@media (pointer: coarse), (any-pointer: coarse)` 并在 JS 中用 `any-pointer` 判据。建议前者，改动最小：`const tabletTouch = !compact && window.innerWidth > 720 && coarsePointer();`（`40-apply.js:3738`）。
- **行为不变性论证**：纯触屏设备 `coarsePointer() === touchPointer()` 为 true，行为不变；纯桌面 maxTouchPoints=0，两者均 false；仅混合设备不再产生虚假的 `data-fairy-send-mode="fairy"`，而原生按钮本来就可见，视觉/功能不变。
- **验证步骤**：`node tools/verify.mjs`（静态断言 `tabletTouch` 行需同步更新，见 `verify.mjs:508-509` 的正则断言！）以及 Playwright 上下文注入 `navigator.maxTouchPoints=5` + fine pointer 时确认 `data-fairy-send-mode` 为 `native` 或与 CSS 一致；桌面 1440 与手机 390 回归。

## 5. 硬编码尺寸、像素值、视口单位与固定定位清单

> 判定原则：`1px` 边框/轮廓、图标与波形条、圆角、阴影模糊色值、`44/48px` 触控最小尺寸属于**合理硬约束**；固定 `width/height/min/max/top/left/right/bottom`、`grid-template`、`flex-basis`、`font-size` px 以及未走 token 的间距，按“是否随列宽/视口/宿主字号变化”判定为**适配风险**或**可接受**。下方按区域归纳；逐行完整索引见附录 A（CSS）与附录 B（JS 内联 px）。

| 区域 | 关键固定值/位置 | 代码位置 | 判定 |
| --- | --- | --- | --- |
| 基础 token | `--fairy-chip-h:28px`、翼宽 `clamp(150px,16vw,196px)`/`clamp(180px,18vw,216px)`；dock 由 token 推导 | `skin.css:10-41`、`1235-1242`、`2016-2024`、`4507-4550` | 设计 token；翼宽在窗口/容器查询中回退；composer 的 28px 触控目标见 A-04 |
| 边框/图标/装饰 | 1px 边框、9–16px 图标、`4px` 波形条、`6px` 圆点、`13–15px` SVG、圆角/阴影 | `skin.css:240,253,336-359,452-454,858-873,909-922,1125,1381-1385,1651-1675,3315-3349` 等 | 合理硬约束 |
| Header / 顶栏 | opener/toggle `height:28px`、`headerCorner 28px`、按钮 `flex:0 0 28px`、fixed `top:28px`、`width:28px` | `skin.css:526,555-591` | 视觉合理但触控风险（A-04）；fixed 顶栏无 safe-area（A-11） |
| Composer（桌面翼） | 三列 `minmax(0,1fr)`、slot 绝对定位 `left:calc(wing-l+12px)`/`right:calc(wing-r+86/50/12px)`、`bottom:8/10px`、发送 30px、mic 30px、输入区 min-height 64/92px | `skin.css:732-815,944-1125,3030-3035,1409-1412,2155-2174,2243-2248` | 中心区用 minmax/相对，左右锚点依赖固定算式；在 721–760px 容器断点下调 wing 宽度，暂可接受；compact 下改为流式（`2561-2598`） |
| Composer（compact） | chip 行 28px、slot 行 28px、发送 30–32px、输入区 min-height 46/52/64/68/74px、`border-radius:10px`、槽 width 28px | `skin.css:31,2559-2598,3118-3139`；JS `40-apply.js:954-1011` 写入 inline px | 28–32px 触控偏小（A-04）；输入区高度由 token/容器查询驱动；`lockPhoneRows` 读 token 后强制 28px，A-04 若改 token 需同步 |
| 首页看板 | 眼睛 `232px/26vh`、coarse `clamp(150px,18vw,200px)`、home compact `112px`/`min(120px,14vh)`、桌面 `min(288px,32vh)`、`min(96px,13vh)`；面板/条 `max-width 1180/120/140`、行 padding、checkbox 14px、mini 26/30px、skeleton 44px | `skin.css:629-633,1213-1217,1243-1250,4069-4186,4205-4223,4241-4275,4435-4536,4612-4618,4768-4786` | vh/clamp 自适应为主；固定 112/96/288px 由断点/compact 覆盖，但多个 `!important` 规则靠顺序覆盖（`4436-4440` 与 `4780` 均 `!important`），后续改动易回归；首页行/checkbox 触控见 A-04；字号 9–13.5px 固定（见 A-05 相关/附录） |
| 待办页/弹窗 | 108px 日期列、12 月格、30px 行、22/28px 按钮、40–46px 表单、日期行 `minmax(150px,1fr) repeat(3,auto)`、compact `minmax(0,1fr) repeat(3,48px)`、`max-height` 92dvh | `skin.css:4319-4415,4559-4761,4828-4947` | 44/48px 触控合理；`@media` 与 compact 双轨（A-01/A-03）；dvh 无回退（A-06）；输入字号 <16（A-05）；固定 108px 仅桌面，窄窗口/compact 用 1fr |
| 地图页面 | stage `minmax(260px,320px)` aside、canvas min-height 240px、compact/≤900 堆叠 `minmax(180px,1.4fr) minmax(120px,1fr)`、短高 `120/110px`、places `max-height:32vh/20vh/14vh/40vh`、stop actions 22px、leg inputs 24px、export 26px | `skin.css:3666-3958` | 视口单位与容器断点组合基本覆盖；22px stop actions/24px leg 触控与 iOS 字号风险（A-04/A-05）；`max-height:560` 仅地图（A-08） |
| 弹层/菜单 | ctx-pop 360px、model-pop 340px、timer-pop 320px、send-menu min-width 184px、popover 定位由 JS 计算、max-height 用 vh | `skin.css:1784-1790,1849-1857,2268-2291,2620-2660`；JS `40-apply.js:1269-1292,2199-2279,2812,2849,3192` | 宽度用 `min(..., calc(100vw - 16px))` 且有 JS 夹取，基本安全；`placeFloating` 未用 visualViewport（A-07）；100vw 含经典滚动条但 JS 覆盖 maxWidth/left |
| 管理页/设置 | `.sm-page` 无固定宽高（100%/100%），行布局断点在 720；设置 200/360px 等由宿主+`fairy-set-copy` `flex:1 1 200px` 控制；`.fairy-set-input` 100%+30px | `skin.css:474-508,1328-1349,4024-4065`；`10-shell.js:621-632`（关闭态 inline minWidth 52/height 28） | 布局流式；但 720 断点无 compact 孪生（A-03）；关闭态开关 28px 触控偏小 |
| 静态背景/图案 | 网格 `52px 52px`、噪点 SVG 120×120、`inset:-18%` 极光、fixed `inset:0` | `skin.css:259-279,2892-2902` | 合理视觉常量（装饰不参与布局） |
| 安全区 | 仅 todo footer `env(safe-area-inset-bottom)`（4371,4412）；其余 0 | `skin.css:4371,4412` | 当前宿主无 viewport-fit=cover，env=0；条件风险见 A-11 |
| JS 内联尺寸 | 关闭态开关 52/28/12/14/16/15/12/3px；phoneRecipe 写 28/6/7/8px 及图标 10/14px；浮动夹取 360/340/148/320/240/460；输入高度 44–340px、git 40px；diagram 自然宽高 px/transform；复制 textarea `left:-9999px` | `10-shell.js:605-632`；`40-apply.js:954-1011,1269-1292,2812,2849,3192,3224-3371`；`35-diagram-interactive.js:80-85,183-193`；`30-map.js:430-438` | 大多与桌面设计宽度绑定并在 JS 中夹取；`phoneRecipe` 由 CSS token 驱动（合理）；diagram 自然尺寸受 stage max-height/clamp 限制；复制 textarea 为离屏常量（合理） |

### 5.1 视口单位逐项判定

| 位置 | 用法 | 判定 |
| --- | --- | --- |
| `skin.css:10-11,1215-1217,1236-1240,2017,3673,3697-3698` | `vw`/`clamp(..., vw, ...)` 翼宽、标题、眼睛、地图 padding | 合理响应式；`vw` 用窗口宽度而非列宽，宽屏窄列时依赖容器查询覆盖；非 compact 下可用 |
| `skin.css:630,1219,1786,1853,2636,2746,3437,3740,3790,3800,3826,3957,3999,4215,4286-4298,4321,4437-4438,4509-4510,4552,4773` | `vh`/`dvh`/`min(...,vh)` | 大多数 vh 合理；`100dvh`/`92dvh` 无 vh 回退见 A-06；固定 `max-height:180px` 等见 A-07 |
| `skin.css:1786,1853,1896,2636` | `calc(100vw - 16px)` | 固定弹层最大宽度，JS `placeFloating` 会覆写 maxWidth/left；Windows 经典滚动条下 100vw 多出滚动条宽度，但 JS 按 `innerWidth` 夹取，接受 |

## 6. 平台/浏览器分支清单（`@media`、`@container`、`@supports`、特性选择器）

- **宽度断点**（窗口，不是列）：`721px`（748, 1903, 2097, 2137, 2230, 2311, 2737, 3197, 3232, 3248 等）、`1180px`（1235）、`940px`（1238）、`720px`（1243, 1423, 1735, 1927, 1937, 2392, 2799, 3015, 3145, 4052 等）、`601px`（2601, 2799, 3015, 3145, 3232, 3248）、`900px`（3781）、`760px`（4712, 4720）、`821px`（4435, 4465, 4507, 4514, 4544）、`1000px`（3164, 3184）、`601–999px`（3232, 3248）；高度 `560px`（3950）、`min-height:1000px`（2519）。
- **指针/悬停**：`pointer:coarse`（1213, 1428, 1463, 1954, 2016, 2025, 2107, 2181, 2499, 2737, 3197, 3801, 4183, 4708）、`pointer:fine`（4507, 4544）、`(pointer:coarse), (hover:none)`（2708）；`prefers-reduced-motion`（1292, 4273）。
- **容器查询**：`@container (max-width:860/760/660/560/450/360px)` 作用于 `[data-fairy-composer-root]` 的 composer 翼宽/字号/内边距（2400-2495）；`@container (max-width:668px)` 作用于首页看板（4146-4151）。
- **特性选择器**：`:has()` 20 处（列于 A-10）；`@supports (-moz-appearance:none)` 仅 Firefox 滚动条（307-309）；`-webkit-` 前缀用于滚动条/mask/appearance/overflow-scrolling/details-marker（250-313、760、943、1255-1264、3561、3912、4681 等），`backdrop-filter` 仅 1263/2756 成对；`color-mix()` 7 处。
- **JS 平台判定**：`matchMedia('(pointer: coarse)')` 在 `00-core.js:20-28`；`visualViewport`（`40-apply.js:219-320, 4485`）；`navigator.webdriver`/`hardwareConcurrency`/`deviceMemory`/`connection.saveData` 决定低特效（`40-apply.js:871,893-898`）；`navigator.maxTouchPoints` 用于 `touchPointer`（`00-core.js:25`）与发送代理（`40-apply.js:3738`）；不存在 UA/平台字符串嗅探，Electron/Desktop 差异仅通过宿主类名映射表（见 A-02）。
- **首帧主题**：`lib/index.js:342-345` 用 `prefers-color-scheme` 设置 `data-fairy-theme`；若用户曾在 DSH 内手动选主题而系统主题相反，首帧 boot 页会短暂用系统主题，随后客户端 `syncTheme()` 按宿主 theme 服务纠正（`40-apply.js:872-891`）。属短期首帧闪色风险（P3 备注，不单列主问题）。

## 7. 测试覆盖矩阵与缺口

| 能力 | 现有覆盖 | 缺口 |
| --- | --- | --- |
| 分辨率 360–1440 竖屏 | `test-todos-mobile`（20）、`test-header-mobile`（17）、`visual-baseline`（28）覆盖 360/393/412/600/900/1440（visual 另有 700） | 无 320px、无 768/820/1024 触屏、无 1920+、无 200% 缩放/大字号 |
| 横竖屏/高度 | 所有脚本固定 `height:900`；只有地图 CSS 有 `max-height:560` | 无 667×375、844×390、1024×768、1366×768 实测；无短高 header/composer/home 断言 |
| 触控/指针 | `test-todos-mobile`、`test-header-mobile` 的 mobile 组（≤600）使用 `isMobile/hasTouch`；`test-shell-performance` VM 用 `coarsePointer:()=>false` | 600–1024 的 coarse tablet 未测；混合指针、hover none、发送代理、iOS 键盘/visualViewport 实机未测 |
| 强制 compact | `test-header-mobile:166-177` 仅 header（900/1440）；`visual-baseline:135-140` 仅 composer 1440 | 强制 compact 下的 home、todo、settings、sm-page、map、popover 未测；A-01/A-03 因此漏网 |
| 浏览器内核 | 全部真实浏览器脚本使用 `launchBrowser()`（Chromium headless，`support/browser.mjs:52-81,158-174`） | 无 WebKit/Safari、Firefox、Android WebView、Desktop Electron；`:has/color-mix/dvh/-webkit-backdrop-filter/-moz` 无真实覆盖 |
| 宿主构建变体 | `addHostClassInit` 只是给测试页暴露 `__hostSel`，实际匹配仍由当前 Web 前缀决定 | 无第二套哈希前缀的 CSS/JS 测试；无 host-class 映射覆盖断言 |
| 安全区/缺口 | 无自动测试；宿主 meta 无 `viewport-fit=cover` | 无 Safari 刘海/Home Indicator、无 PWA standalone 测试 |
| 视觉回归基线 | 脚本可运行（`visual-baseline`/`visual-compare`），本次未修改/未生成仓库内基线 | 仓库无已提交 `visual-baseline/` 目录；截图对比只能临时生成到 `/tmp`；脚本未覆盖所有页面 |
| 触控尺寸断言 | 只在 todo 页/弹窗（≤600）强制 44px；header 断言 28px | composer/header/home/map 触控目标未断言；A-04 漏网 |

## 8. 统一适配规范建议（结合当前技术栈）

1. **唯一断点源**：继续以 `html[data-fairy-compact]`（列宽 <708 进入、>732 退出，`40-apply.js:3796`；boot 600 见 `lib/index.js:360-361`）表达手机/窄列；禁止新增 `@media (max-width:...)` 的布局分叉。窗口宽度媒体查询只允许用于“覆盖整个窗口的独立表面”（设置 overlay 的导航、全屏对话框等），且必须在规则注释中说明；像 `.sm-page`/设置在窄列里的布局必须写 compact 孪生或改为容器查询（`container-type:inline-size` 已在 `[data-fairy-composer-root]`、`.fairy-home` 使用，可推广到 `.sm-page`/`.fairy-ag`）。
2. **无预处理器下的可维护方式**：继续 pure CSS + 源文件手工 compact 规则；建立构建期静态检查（`verify.mjs`）列出所有 `@media` 布局块并要求对应 compact 覆盖，避免双轨漏项。
3. **触控规范**：所有可点击行/按钮在 `(pointer: coarse)` 或 compact 下命中盒 ≥44px；hover-only 的功能（当前 `.fairy-ag-del`、首页双击删除）必须有触摸可见入口；输入控件在 coarse 下 `font-size:16px`；`touch-action` 只加在手势控件；任何 `hover` 样式不能改变功能可用性（用 `@media (hover:hover)` 包裹可选悬停增强，或提供非 hover 同等状态）。
4. **视口与 safe-area**：统一从 `visualViewport` 计算可见矩形（`--fairy-vvh`），`placeFloating`/Toast/弹窗全部复用；关键 `max-height` 用 `vh` 回退 + `dvh`；根节点写入要按变化阈值节流；若宿主未来启用 `viewport-fit=cover`，在 composer 底部、顶部固定按钮、toast 加 `env(safe-area-inset-*)`，不要在未启用时依赖 env 非零。
5. **宿主类名**：所有哈希类族（含插件引用的宿主模块）一律登记 `HOST_CLASS_FAMILIES`，构建展开 `.class`、`[class*="..."]` 与下划线开头的类；JS 用 `hostSelector()`/`hasHostClass()`，禁止 `._hash_*` 与 `querySelector('._...')` 字面量；增加映射覆盖率断言。
6. **视觉与文字缩放**：Fairy 自有 UI 字号优先用 `--fairy-fs-*` 或宿主 `--dsh-content-font-size`；固定 px 只允许用于品牌标题/艺术图形；输入控件在移动端 16px 起；避免用 `!important` 多重覆盖同一尺寸（当前 hero 眼尺寸有多层 `!important`，浏览器顺序一改就变）。
7. **回归矩阵**：Chromium 为必跑，WebKit 至少做冒烟（Safari 15.3/16.2 两档能力差异）；覆盖 320/360/390/412/600/667/768/844/1024/1440，含 667×375/844×390 横屏、触屏平板、强制 compact 1440、fine/coarse 混合指针、`viewport-fit=cover` 安全区模拟、`prefers-reduced-motion`、旧特性降级（无 dvh/无 :has/无 color-mix/无 anchor-name 已有 JS fallback）。
8. **视觉回归基线**：用 `tools/visual-baseline.mjs` + `visual-compare.mjs` 的几何 0.6px/样式/像素比对作为改动门禁；脚本输出到 `/tmp` 或 CI 临时目录，不污染仓库；扩展读取 home/todo/settings 节点，不能只量 composer。

## 9. 需修复代码块清单

| 编号 | 严重度 | 代码块 | 文件与行号 | 立即落地？ |
| --- | --- | --- | --- | --- |
| A-01 | P1 | 待办行删除触控/compact 可见性 | `src/client/skin.css:4658-4666,4708-4710,4720-4742,4745-4761,4933-4947` | 否（需触屏验证） |
| A-02 | P1 | 宿主类名映射/展开/JS 写死 | `lib/shared/host-classes.js:15-41,81-89`；`src/client/skin.css:431-433,1136-1148,1770`；`src/client/parts/40-apply.js:3482,3940` | 部分（映射+展开+测试） |
| A-03 | P2 | 设置导航/返回键、`.sm-page` compact 孪生 | `src/client/skin.css:1735-1752,4051-4065`；`src/client/parts/40-apply.js:4549-4563` | 否（渲染变化需基线） |
| A-04 | P2 | 44px 触控目标 | `skin.css:555-591,2559-2598,3118-3134,4124-4126,4255,4320-4321,3840-3845,3880-3884` | 否（分组分阶段） |
| A-05 | P2 | 粗指针输入 16px | `skin.css:1332-1337,2324-2328,2662-2665,3893-3900,4644,4344-4353` | 否（触屏渲染变化） |
| A-06 | P2 | dvh→vh 回退 | `skin.css:4162,4208,4298,4321,4402,4773`（及 721,723,1219,2059） | **是**（现代渲染不变） |
| A-07 | P2 | visualViewport 浮层/Toast | `40-apply.js:1269-1292,2199-2279,2285-2291`；`skin.css:2285-2291,4371` | 否 |
| A-08 | P3 | 横屏短高策略 | `40-apply.js:3796`；`skin.css:3950-3958,4720-4742` | 否（涉及 compact 契约） |
| A-09 | P2 | 回归矩阵缺口 | `tools/test-todos-mobile.mjs:20,750-764`；`test-header-mobile.mjs:17,141-177`；`test-composer-actions.mjs:15,23`；`visual-baseline.mjs:28,88-93,135-140` | 测试改动，不改生产 |
| A-10 | P3 | 特性回退（:has/color-mix/前缀/clip） | `skin.css:292,307-309,3504-3507,3515,3594,3615,1204,3654,4316,4394,576,2186,2769,3520-3538,3965-4009` | 前后缀/回退部分可立即落地 |
| A-11 | P3 | safe-area 预留 | `skin.css:4371,4412,2285-2291,555-570,3395-3401,2586-2587` | **是**（当前 env=0，渲染不变） |
| A-12 | P3 | 首页删除触控入口 | `20-home.js:817-823` | 否 |
| A-13 | P3 | visualViewport 写入/布局读节流 | `40-apply.js:303-311,217-268,4325-4331,3865-3875,3383-3396` | 否 |
| A-14 | P3 | pointer/touch 判定统一 | `00-core.js:20-28`；`40-apply.js:3737-3740`；`skin.css:1463-1487` | 否（改 JS 并更新 verify 正则） |

## 10. 建议立即落地清单（不改变当前功能逻辑与渲染结果，可用现有测试验证）

| # | 修复项 | 预计改动文件 | 冲突风险 | 验证 |
| --- | --- | --- | --- | --- |
| I-1 | **A-06**：为 `100dvh` 限高补 `vh` 回退；为无前缀 `backdrop-filter` 补 `-webkit-backdrop-filter`；为 `color-mix()` 关键声明补静态回退（A-10 的低风险子集） | `src/client/skin.css`；构建产物 `lib/early.css`（`node tools/build.mjs` 生成）；`lib/early-fx.css` 若受影响 | 低（均追加声明，现代 Chromium 计算值不变；注意 `lib/early.css` 是生成文件，不要手改） | `node tools/build.mjs`（临时副本或授权后）→ `node tools/verify.mjs`；`visual-baseline`/`visual-compare` 应几何 0、像素 0 diff |
| I-2 | **A-11**：为 compact composer 底部、toast bottom、顶部固定按钮加 `env(safe-area-inset-*)` 兜底 | `src/client/skin.css`；`lib/early.css`（构建生成） | 低（当前宿主无 `viewport-fit=cover`，env=0px，视觉严格不变；若宿主未来启用则生效） | 同上；另在测试页临时设置 `viewport-fit=cover` 检查（待补真机） |
| I-3 | **A-02 的构建/测试部分**：扩展 `hostSelectorText` 支持 `[class*="..."]` 与下划线开头类；在 `verify.mjs` 增加映射覆盖断言；从 Desktop 构建抓取并登记 4 个缺失家族的前缀（不改变当前 Web 匹配分支） | `lib/shared/host-classes.js`、`tools/build.mjs`、`tools/verify.mjs`、`src/client/skin.css:1770` 逐步替换 | 中（构建脚本被其他审计/构建任务共用；映射表新增行需准确前缀，否则 `:is(...)` 多一个不匹配分支仍无副作用，但测试需同步） | `node tools/verify.mjs`；`node tools/build.mjs`（临时副本）后当前 Web `visual-compare` 0 diff；新增双前缀单测通过 |

> 说明：A-01/A-03/A-04/A-05 等会改变触屏/compact 的实际渲染或功能，不属于“渲染结果不变”的立即项；A-01 与 A-02 是最高优先级的后续修复。完整补丁与验证见 §4。

## 11. 待补核查点

1. **Desktop 实际哈希前缀**：A-02 的四个家族需从 Desktop 构建真实 DOM/CSS 抓取第二前缀（本次环境只有 Web 宿主，无法读取 Desktop 私有构建）；抓到后补表并用 `hostSelectorText` 双前缀单测验证。
2. **`.sm-page`/设置在真实窄列中的溢出几何**：本次已实测强制 compact 下 `@media (max-width:720px)` 不命中、`settingsBack:none`、`smActionsWrap:nowrap`；但未打开真实管理页/设置窄列量取滚动宽度，需补一条 1440 窄列实测。
3. **WebKit/Safari 真机**：A-05 的 iOS 自动缩放与 A-07/A-13 的 visualViewport 行为、A-10 的 `:has/color-mix` 降级需要在 Safari/WebKit 或真机验证；当前 CI 只装 Chromium。
4. **A-01 在真实待办页的 844×390 删除点击**：本次用真实宿主 CSS + 合成 `.fairy-ag-del` 节点测得 `opacity:0`（页面结构/CSS 路径确定），但尚未在 844×390 打开真实待办页走完 fixture；补测脚本可按 A-01 验证步骤。
5. **A-08 横屏短高方案**：需产品/规范决定是否把高度纳入 compact 判据（会修改 `MAINTENANCE §4.10`），本次只提出 `data-fairy-short` 选项未改代码。
6. **视觉基线目录**：仓库没有提交 `visual-baseline/` 基线；本次未生成仓库内文件，只建议在 CI/`/tmp` 运行。

---

## 附录 A：CSS 硬编码尺寸/视口单位全量索引（自动生成）

> 由 `/tmp/adapt_report/gen.mjs` 扫描 `src/client/skin.css` 生成；仅列出包含 px/vw/vh/dvh/svh 且属于几何/排版/定位/断点相关行的声明（颜色、阴影、纯色值不在表内）。自动分类仅作索引，语义判定以 §5 与问题条目为准。

| 行号 | 声明（截断 220 字符） | 自动分类 |
| --- | --- | --- |
| 10 | `--fairy-wing-l: clamp(150px, 16vw, 196px);` | 间距/其他固定值 |
| 11 | `--fairy-wing-r: clamp(180px, 18vw, 216px);` | 间距/其他固定值 |
| 20 | `--fairy-fs-micro: var(--dsw-font-xxxs-11-font-size, 11px);` | 间距/其他固定值 |
| 21 | `--fairy-fs-meta: var(--dsw-font-xxs-12-font-size, 12px);` | 间距/其他固定值 |
| 22 | `--fairy-fs-ui: var(--dsw-font-xs-13-font-size, 13px);` | 间距/其他固定值 |
| 23 | `--fairy-fs-body: var(--dsh-content-font-size, 14px);` | 间距/其他固定值 |
| 24 | `--fairy-fs-title: var(--dsw-font-base-16-font-size, 16px);` | 间距/其他固定值 |
| 28 | `34px bar (28px control + 6px top padding), so changing the phone row size` | 间距/其他固定值 |
| 31 | `--fairy-chip-h: 28px;` | 间距/其他固定值 |
| 33 | `--fairy-chip-radius: 7px;` | 间距/其他固定值 |
| 34 | `--fairy-chip-pad-x: 8px;` | 间距/其他固定值 |
| 35 | `--fairy-row-pad-top: 6px;` | 固定尺寸/位置（按上下文判定） |
| 38 | `--fairy-row-gap: 10px;` | 间距/其他固定值 |
| 39 | `--fairy-wing-pad-y: 10px;` | 间距/其他固定值 |
| 40 | `--fairy-wing-pad-x: 10px;` | 间距/其他固定值 |
| 42 | `--fairy-radius: 12px;` | 间距/其他固定值 |
| 58 | `--fairy-shadow: 0 22px 60px -22px rgba(0, 0, 0, .94), 0 1px 0 rgba(110, 205, 255, .12) inset;` | 间距/其他固定值 |
| 152 | `--fairy-shadow: 0 20px 50px -24px rgba(20, 50, 74, .45), 0 1px 0 rgba(255, 255, 255, .9) inset;` | 间距/其他固定值 |
| 240 | `--fairy-chip-border: 1px solid var(--fairy-line-2);` | 边框/圆角常量（合理） |
| 250 | `html[data-fairy-skin="on"] ::-webkit-scrollbar { width: 8px; height: 8px; }` | 固定尺寸/位置（按上下文判定） |
| 253 | `background: rgba(90, 208, 255, .18); border-radius: 8px; border: 2px solid transparent; background-clip: padding-box;` | 边框/圆角常量（合理） |
| 324 | `content: ""; position: absolute; right: 0; top: 0; width: 10px; height: 100%; pointer-events: none;` | 固定尺寸/位置（按上下文判定） |
| 326 | `box-shadow: inset 1px 0 0 rgba(255, 255, 255, .04);` | 间距/其他固定值 |
| 330 | `box-shadow: inset 1px 0 0 rgba(255, 255, 255, .7);` | 间距/其他固定值 |
| 333 | `(6px bottom margin) and scrollRegion (4px top margin) before the list's own` | 间距/其他固定值 |
| 334 | `padding, which added 31px of air under FAIRY. Trim each contributor so the` | 间距/其他固定值 |
| 336 | `html[data-fairy-skin="on"] .wtg9ga_logoRow { padding: 13px 10px 4px 12px !important; height: auto !important; min-height: 44px !important; gap: 8px !important; overflow: visible !important; }` | 触控尺寸（合理） |
| 340 | `align-items: center !important; gap: 10px !important; flex: 1 1 auto !important; width: auto !important; min-width: 0 !important;` | 固定尺寸/位置（按上下文判定） |
| 341 | `height: 34px !important; overflow: visible !important;` | 固定尺寸/位置（按上下文判定） |
| 343 | `html[data-fairy-skin="on"] .wtg9ga_brandIdentity { display: flex !important; align-items: center !important; gap: 10px !important; min-width: 0 !important; }` | 固定尺寸/位置（按上下文判定） |
| 347 | `width: 30px; height: 30px; flex: 0 0 30px; display: grid; place-items: center; position: relative;` | 固定尺寸/位置（按上下文判定） |
| 353 | `html[data-fairy-skin="on"] .fairy-brand-txt { display: flex; flex-direction: column; gap: 3px; min-width: 0; text-align: left; }` | 固定尺寸/位置（按上下文判定） |
| 360 | `white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 190px;` | 固定尺寸/位置（按上下文判定） |
| 363 | `border-radius: 6px !important; color: var(--fairy-text-3) !important; transition: background .14s, color .14s;` | 边框/圆角常量（合理） |
| 368 | `height: 38px !important; margin: 3px 0 12px !important; padding: 0 12px !important; justify-content: center !important; gap: 7px !important;` | 固定尺寸/位置（按上下文判定） |
| 369 | `border-radius: 8px !important; border: 1px solid var(--fairy-line) !important;` | 边框/圆角常量（合理） |
| 380 | `html[data-fairy-skin="on"] .wtg9ga_panelList { padding: 2px 2px 8px !important; }` | 间距/其他固定值 |
| 382 | `height: 32px !important; border-radius: 6px !important; padding: 0 8px !important; gap: 9px !important;` | 固定尺寸/位置（按上下文判定） |
| 390 | `html[data-fairy-skin="on"] .wtg9ga_regionArea { padding: 0 2px; }` | 间距/其他固定值 |
| 391 | `html[data-fairy-skin="on"] .GAkraW_sectionHeader { border-top: 1px solid var(--fairy-line-2) !important; padding: 10px 6px 8px 9px !important; gap: 4px !important; }` | 固定尺寸/位置（按上下文判定） |
| 393 | `html[data-fairy-skin="on"] .GAkraW_iconButton { border-radius: 4px !important; color: var(--fairy-text-3) !important; }` | 边框/圆角常量（合理） |
| 395 | `html[data-fairy-skin="on"] .GAkraW_search { background: rgba(90, 208, 255, .05) !important; border: 1px solid var(--fairy-line-2) !important; border-radius: 6px !important; }` | 边框/圆角常量（合理） |
| 400 | `height: 28px !important; border-radius: 5px !important;` | 固定尺寸/位置（按上下文判定） |
| 402 | `padding-inline-start to a fixed 7px, flattening Workspace Tree levels. */` | 间距/其他固定值 |
| 403 | `padding-right: 7px !important;` | 固定尺寸/位置（按上下文判定） |
| 404 | `padding-inline-start: calc(7px + var(--dsh-workspace-indent, 0px)) !important;` | 间距/其他固定值 |
| 405 | `gap: 6px !important;` | 间距/其他固定值 |
| 412 | `height: 28px !important; border-radius: 5px !important;` | 固定尺寸/位置（按上下文判定） |
| 414 | `padding-inline-start: calc(9px + var(--dsh-workspace-indent, 0px)) !important;` | 间距/其他固定值 |
| 415 | `gap: 7px !important;` | 间距/其他固定值 |
| 422 | `content: ""; position: absolute; left: 0; top: 6px; bottom: 6px; width: 2px; border-radius: 2px;` | 固定尺寸/位置（按上下文判定） |
| 428 | `html[data-fairy-skin="on"] .wtg9ga_footArea { border-top: 1px solid var(--fairy-line-2); padding-top: 4px; }` | 固定尺寸/位置（按上下文判定） |
| 431 | `html[data-fairy-skin="on"] .yHnPSG_trigger { border-radius: 6px !important; }` | 边框/圆角常量（合理） |
| 440 | `display: flex; flex-direction: column; width: 100%; box-sizing: border-box; gap: 2px;` | 固定尺寸/位置（按上下文判定） |
| 443 | `display: flex; align-items: center; gap: 7px; width: 100%; box-sizing: border-box;` | 固定尺寸/位置（按上下文判定） |
| 444 | `height: 30px; margin: 0; padding: 0 10px; border-radius: 7px;` | 固定尺寸/位置（按上下文判定） |
| 453 | `width: 13px; height: 13px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.4; color: #57c98a;` | 固定尺寸/位置（按上下文判定） |
| 467 | `width: 36px !important; height: 36px !important; padding: 0 !important; margin: 0 auto !important;` | 固定尺寸/位置（按上下文判定） |
| 474 | `html[data-fairy-skin="on"] .fairy-settings { display: flex; flex-direction: column; gap: 2px; }` | 间距/其他固定值 |
| 476 | `display: flex; align-items: baseline; justify-content: space-between; gap: 10px;` | 间距/其他固定值 |
| 477 | `padding: 4px 2px 8px; border-bottom: 1px solid var(--fairy-line-2); margin-bottom: 6px;` | 固定尺寸/位置（按上下文判定） |
| 482 | `display: flex; align-items: center; justify-content: space-between; gap: 8px 18px;` | 间距/其他固定值 |
| 483 | `flex-wrap: wrap; padding: 10px 2px; border-bottom: 1px solid var(--fairy-line-2);` | 固定尺寸/位置（按上下文判定） |
| 485 | `html[data-fairy-skin="on"] .fairy-set-copy { display: flex; flex: 1 1 200px; flex-direction: column; gap: 3px; min-width: 0; }` | 固定尺寸/位置（按上下文判定） |
| 488 | `html[data-fairy-skin="on"] .fairy-set-seg { display: flex; flex: 0 0 auto; margin-left: auto; gap: 2px; padding: 3px; border-radius: 8px; border: 1px solid var(--fairy-line-2); background: rgba(4, 12, 22, .35); }` | 固定尺寸/位置（按上下文判定） |
| 491 | `font: 400 var(--fairy-fs-micro)/1 var(--fairy-sans); padding: 6px 8px; border-radius: 6px;` | 间距/其他固定值 |
| 495 | `html[data-fairy-skin="on"] .fairy-set-seg-btn[data-on="true"] { color: var(--fairy-text); background: rgba(90, 208, 255, .14); box-shadow: inset 0 -1px 0 var(--fairy-brand); }` | 间距/其他固定值 |
| 497 | `min-width: 44px; height: 24px; border-radius: 6px; cursor: pointer;` | 触控尺寸（合理） |
| 504 | `html[data-fairy-skin="on"] .fairy-set-foot { display: flex; align-items: center; justify-content: space-between; padding: 10px 2px 2px; color: var(--fairy-text-3); font: 400 var(--fairy-fs-micro)/1.4 var(--fairy-sans); }` | 间距/其他固定值 |
| 507 | `border-radius: 6px; cursor: pointer; font: 400 var(--fairy-fs-micro)/1 var(--fairy-sans); padding: 6px 9px;` | 间距/其他固定值 |
| 526 | `html[data-fairy-skin="on"] .an3WzG_titleRow { min-height: 36px; }` | 固定尺寸/位置（按上下文判定） |
| 530 | `and -10px top margin; overriding both keeps the strip on the header baseline` | 间距/其他固定值 |
| 533 | `height: 26px !important; min-height: 26px !important; max-height: 26px !important;` | 固定尺寸/位置（按上下文判定） |
| 534 | `margin: -1px -10px 0 !important; padding: 0 10px !important;` | 间距/其他固定值 |
| 535 | `border-radius: 5px !important; border: 0 !important; background: transparent !important;` | 边框/圆角常量（合理） |
| 542 | `box-shadow: inset 0 -1.5px 0 var(--fairy-brand) !important;` | 间距/其他固定值 |
| 546 | `border-radius: 6px; color: var(--fairy-text-3); transition: background .14s, color .14s;` | 边框/圆角常量（合理） |
| 555 | `html[data-fairy-skin="on"] { --fairy-top-toggle-center: 28px; }` | 间距/其他固定值 |
| 559 | `height: 28px !important; min-height: 28px !important; max-height: 28px !important;` | 固定尺寸/位置（按上下文判定） |
| 569 | `height: 28px !important; min-height: 28px !important; max-height: 28px !important;` | 固定尺寸/位置（按上下文判定） |
| 573 | `html[data-fairy-skin="on"] [data-sidebar-opener] { left: 12px !important; right: auto !important; }` | 固定尺寸/位置（按上下文判定） |
| 577 | `html[data-fairy-skin="on"][data-fairy-surface="hero"] [data-sidebar-right-expand] { right: 12px !important; left: auto !important; }` | 固定尺寸/位置（按上下文判定） |
| 580 | `html[data-fairy-skin="on"] .an3WzG_headerCorner { width: 28px !important; height: 28px !important; flex: 0 0 28px !important; }` | 固定尺寸/位置（按上下文判定） |
| 586 | `html[data-fairy-skin="on"] .an3WzG_headerUtilities button { flex: 0 0 28px !important; min-width: 28px !important; }` | 固定尺寸/位置（按上下文判定） |
| 589 | `html[data-fairy-compact][data-fairy-skin="on"][data-fairy-surface="active"] .an3WzG_headerUtilities { gap: 6px !important; margin-left: 12px !important; }` | 固定尺寸/位置（按上下文判定） |
| 590 | `html[data-fairy-compact][data-fairy-skin="on"][data-fairy-surface="active"] .an3WzG_headerUtilities button { flex: 0 0 28px !important; width: 28px !important; min-width: 28px !important; }` | 固定尺寸/位置（按上下文判定） |
| 591 | `html[data-fairy-compact][data-fairy-skin="on"][data-fairy-surface="active"] .an3WzG_headerCorner { margin-left: 6px !important; margin-right: -12px !important; }` | 固定尺寸/位置（按上下文判定） |
| 603 | `reserved ~210px and left a hole between the third-party chips; the host` | 间距/其他固定值 |
| 627 | `html[data-fairy-skin="on"] .fairy-hero { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 0 24px; max-width: 100%; box-sizing: border-box; }` | 固定尺寸/位置（按上下文判定） |
| 630 | `width: min(232px, 26vh); height: min(232px, 26vh); flex: 0 0 auto;` | 固定尺寸/位置（按上下文判定） |
| 631 | `position: relative; left: var(--fairy-eye-shift-x, 0px);` | 固定尺寸/位置（按上下文判定） |
| 642 | `html[data-fairy-skin="on"] .fairy-lid-shape { transform: translateY(-60px); transform-box: view-box; transform-origin: 80px 60px; transition: transform .3s ease; }` | 间距/其他固定值 |
| 648 | `@keyframes fairy-lid-think { from { transform: translateY(14.5px) scaleY(.55); } to { transform: translateY(15.5px) scaleY(1); } }` | 间距/其他固定值 |
| 649 | `@keyframes fairy-lid-soft { from { transform: translateY(-7px); } to { transform: translateY(1px); } }` | 间距/其他固定值 |
| 650 | `@keyframes fairy-lid-half { from { transform: translateY(-4px); } to { transform: translateY(6px); } }` | 间距/其他固定值 |
| 651 | `html[data-fairy-skin="on"] .fairy-eye[data-lid="close"] .fairy-lid-shape { transform: translateY(16px); transition: transform .45s ease; }` | 间距/其他固定值 |
| 653 | `0% { transform: translateY(-60px) scaleY(1); }` | 间距/其他固定值 |
| 654 | `40% { transform: translateY(16px) scaleY(1); }` | 间距/其他固定值 |
| 655 | `56% { transform: translateY(16px) scaleY(1); }` | 间距/其他固定值 |
| 656 | `100% { transform: translateY(-60px) scaleY(1); }` | 间距/其他固定值 |
| 674 | `html[data-fairy-skin="on"] .fairy-eye-svg #highlight { transform-box: view-box; transform-origin: 80px 80px; }` | 间距/其他固定值 |
| 689 | `margin: 26px 0 0 !important; font: 300 32px/1.28 var(--fairy-sans) !important; letter-spacing: .05em;` | 间距/其他固定值 |
| 694 | `margin: 12px 0 0 !important; font: 400 var(--fairy-fs-meta)/1.6 var(--fairy-sans) !important;` | 间距/其他固定值 |
| 697 | `@keyframes fairy-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-9px); } }` | 间距/其他固定值 |
| 700 | `@keyframes fairy-in { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }` | 间距/其他固定值 |
| 704 | `html[data-fairy-skin="on"] [data-fairy-hero-ws] { justify-content: flex-end !important; gap: 10px !important; padding: 14px 6px 8px 0 !important; box-sizing: border-box !important; max-width: 100% !important; }` | 固定尺寸/位置（按上下文判定） |
| 706 | `shifting the injected git chip 3px inside the composer's right edge. */` | 间距/其他固定值 |
| 710 | `border-radius: 6px !important; border: 1px solid var(--fairy-line-2) !important;` | 边框/圆角常量（合理） |
| 712 | `font: 400 var(--fairy-fs-micro)/1 var(--fairy-sans) !important; padding: 5px 8px !important;` | 间距/其他固定值 |
| 721 | `html[data-fairy-surface="hero"] .an3WzG_scrollBody { display: flex !important; flex-direction: column !important; min-height: calc(100dvh - 40px) !important; }` | 固定尺寸/位置（按上下文判定） |
| 723 | `html[data-fairy-surface="hero"] .an3WzG_composerStack { display: flex !important; flex-direction: column !important; justify-content: flex-end !important; min-height: calc(100dvh - 92px) !important; }` | 固定尺寸/位置（按上下文判定） |
| 724 | `html[data-fairy-surface="hero"] .WOwLGG_root { flex: 1 1 auto !important; display: flex !important; flex-direction: column !important; justify-content: center !important; padding-bottom: 8px !important; }` | 固定尺寸/位置（按上下文判定） |
| 746 | `max-width from `--dsh-chat-content-width + 32px`, leaving two 16px gutters;` | 间距/其他固定值 |
| 757 | `content: ""; position: absolute; inset: -1px; border-radius: inherit; pointer-events: none; z-index: 0;` | 边框/圆角常量（合理） |
| 765 | `scroll 50px above the card bottom), so the old 46px input + 18px container` | 间距/其他固定值 |
| 770 | `min-height: 92px !important; max-height: none !important; height: auto !important;` | 固定尺寸/位置（按上下文判定） |
| 771 | `margin: 0 !important; padding: 15px 10px 6px 4px !important; border: 0 !important;` | 间距/其他固定值 |
| 777 | `caret-color: var(--fairy-brand) !important; padding-right: 8px !important; min-height: 44px !important;` | 触控尺寸（合理） |
| 780 | `font: 400 var(--fairy-fs-body)/1.62 var(--fairy-sans) !important; padding-right: 8px !important;` | 固定尺寸/位置（按上下文判定） |
| 818 | `content: ""; position: absolute; top: 10px; bottom: 10px; width: 1px; pointer-events: none;` | 固定尺寸/位置（按上下文判定） |
| 824 | `display: flex; align-items: center; gap: 8px; min-width: 0; border-radius: 7px; padding: 0 8px;` | 固定尺寸/位置（按上下文判定） |
| 832 | `same 1px border box and row padding as its siblings or its chips start` | 间距/其他固定值 |
| 833 | `9px left of the icons above/below. border-color:transparent hides the` | 间距/其他固定值 |
| 837 | `display: flex !important; gap: 6px !important; align-items: stretch !important;` | 间距/其他固定值 |
| 841 | `display: flex; align-items: center; gap: 4px; padding: 0 6px;` | 间距/其他固定值 |
| 842 | `border-radius: 7px; border: 1px solid var(--fairy-line-2);` | 边框/圆角常量（合理） |
| 858 | `html[data-fairy-skin="on"] .fairy-chip .fairy-ic { width: 12px; height: 12px; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: 1.6; color: var(--fairy-brand); }` | 固定尺寸/位置（按上下文判定） |
| 867 | `html[data-fairy-skin="on"] .fairy-ic { width: 12px; height: 12px; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: 1.6; color: var(--fairy-brand); }` | 固定尺寸/位置（按上下文判定） |
| 868 | `html[data-fairy-skin="on"] .fairy-chev { width: 9px; height: 9px; flex: 0 0 auto; margin-left: auto; fill: none; stroke: currentColor; stroke-width: 1.7; opacity: .5; }` | 固定尺寸/位置（按上下文判定） |
| 873 | `html[data-fairy-skin="on"] .fairy-dot { width: 6px; height: 6px; flex: 0 0 6px; border-radius: 50%; background: #48d18a; box-shadow: 0 0 8px #48d18a; }` | 固定尺寸/位置（按上下文判定） |
| 878 | `display: flex !important; gap: 6px !important; align-items: stretch !important;` | 间距/其他固定值 |
| 886 | `html[data-fairy-skin="on"] .fairy-wing-r .fairy-wrow { background: transparent; border: 0; padding: 0 2px; }` | 间距/其他固定值 |
| 888 | `padding: 0 8px; border-radius: 6px !important;` | 间距/其他固定值 |
| 908 | `html[data-fairy-skin="on"] .fairy-wave i { flex: 1 1 0; max-width: 5px; }` | 固定尺寸/位置（按上下文判定） |
| 910 | `flex: 0 0 4px;  height: 100%;` | 固定尺寸/位置（按上下文判定） |
| 925 | `html[data-fairy-skin="on"] .fairy-think-bar { height: 12px !important; border-radius: 6px !important; }` | 固定尺寸/位置（按上下文判定） |
| 926 | `html[data-fairy-skin="on"] .fairy-think-bar .fairy-bar-knob { height: 18px; }` | 固定尺寸/位置（按上下文判定） |
| 928 | `position: relative; flex: 1 1 auto; height: 17px; min-width: 44px; border-radius: 4px; overflow: hidden; isolation: isolate;` | 触控尺寸（合理） |
| 930 | `box-shadow: inset 0 1px 3px rgba(0, 0, 0, .65), inset 0 0 0 1px rgba(0, 0, 0, .28);` | 间距/其他固定值 |
| 951 | `position: absolute; top: 0; bottom: 0; left: var(--fairy-pct, 0%); width: 2px; transform: translateX(-1px);` | 固定尺寸/位置（按上下文判定） |
| 958 | `position: absolute; top: 50%; left: var(--fairy-pct, 0%); width: 3px; height: 21px; z-index: 5;` | 固定尺寸/位置（按上下文判定） |
| 959 | `transform: translate(-50%, -50%); border-radius: 1px; pointer-events: none;` | 边框/圆角常量（合理） |
| 964 | `html[data-fairy-skin="on"] .fairy-think-bar { height: 17px; }` | 固定尺寸/位置（按上下文判定） |
| 965 | `html[data-fairy-skin="on"] .fairy-think-bar .fairy-bar-knob { height: 23px; }` | 固定尺寸/位置（按上下文判定） |
| 980 | `display: flex !important; align-items: center !important; gap: 6px !important;` | 间距/其他固定值 |
| 981 | `position: absolute !important; left: calc(var(--fairy-wing-l) + 12px) !important; bottom: 10px !important;` | 固定尺寸/位置（按上下文判定） |
| 982 | `height: 30px !important; z-index: 5 !important; pointer-events: auto !important;` | 固定尺寸/位置（按上下文判定） |
| 990 | `display: flex !important; align-items: center !important; gap: 4px !important;` | 间距/其他固定值 |
| 991 | `height: 28px !important; box-sizing: border-box !important;` | 固定尺寸/位置（按上下文判定） |
| 993 | `border-radius: 7px !important; border: 1px solid var(--fairy-line-2) !important;` | 边框/圆角常量（合理） |
| 1006 | `height: 100% !important; padding: 0 8px !important;` | 固定尺寸/位置（按上下文判定） |
| 1013 | `(and paid the row's 6px gap twice). Restore the host's `display: contents`` | 间距/其他固定值 |
| 1037 | `display: flex !important; align-items: center !important; gap: 6px !important;` | 间距/其他固定值 |
| 1038 | `position: absolute !important; right: calc(var(--fairy-wing-r) + 86px) !important; bottom: 10px !important;` | 固定尺寸/位置（按上下文判定） |
| 1039 | `height: 30px !important; z-index: 5 !important; pointer-events: auto !important;` | 固定尺寸/位置（按上下文判定） |
| 1043 | `width: 28px !important; height: 28px !important; border-radius: 7px !important;` | 固定尺寸/位置（按上下文判定） |
| 1047 | `html[data-fairy-skin="on"] .dsh-mcp-quick { width: auto !important; height: 28px !important; }` | 固定尺寸/位置（按上下文判定） |
| 1048 | `html[data-fairy-skin="on"] .dsh-mcp-quick-trigger { width: 28px !important; height: 28px !important; }` | 固定尺寸/位置（按上下文判定） |
| 1076 | `right: calc(var(--fairy-wing-r) + 50px) !important;` | 固定尺寸/位置（按上下文判定） |
| 1077 | `bottom: 10px !important;` | 固定尺寸/位置（按上下文判定） |
| 1081 | `height: 30px !important; z-index: 62 !important; pointer-events: auto !important;` | 固定尺寸/位置（按上下文判定） |
| 1086 | `display: flex !important; align-items: center !important; justify-content: flex-end !important; gap: 6px !important;` | 间距/其他固定值 |
| 1088 | `left: calc(var(--fairy-wing-l) + 12px) !important;` | 固定尺寸/位置（按上下文判定） |
| 1089 | `right: calc(var(--fairy-wing-r) + 52px) !important;` | 固定尺寸/位置（按上下文判定） |
| 1090 | `bottom: 8px !important; height: 34px !important; z-index: 6 !important; pointer-events: auto !important;` | 固定尺寸/位置（按上下文判定） |
| 1113 | `right: calc(var(--fairy-wing-r) + 12px) !important; bottom: 10px !important;` | 固定尺寸/位置（按上下文判定） |
| 1114 | `width: 30px !important; height: 30px !important; min-width: 30px !important; min-height: 30px !important;` | 固定尺寸/位置（按上下文判定） |
| 1117 | `padding: 0 !important; border: 0 !important; border-radius: 9px !important; z-index: 63 !important;` | 间距/其他固定值 |
| 1120 | `box-shadow: 0 4px 14px -4px rgba(57, 189, 245, .8), inset 0 1px 0 rgba(255, 255, 255, .30) !important;` | 间距/其他固定值 |
| 1123 | `html[data-fairy-skin="on"] [data-fairy-composer] .GRgSLq_primary:hover { transform: translateY(-1px); filter: brightness(1.08); }` | 间距/其他固定值 |
| 1125 | `html[data-fairy-skin="on"] [data-fairy-composer] .GRgSLq_primary svg { width: 14px; height: 14px; }` | 固定尺寸/位置（按上下文判定） |
| 1131 | `position: absolute !important; right: 9px !important; top: 11px !important; left: auto !important; bottom: auto !important;` | 固定尺寸/位置（按上下文判定） |
| 1132 | `width: calc(var(--fairy-wing-r) - 18px) !important; height: var(--fairy-row-h) !important;` | 固定尺寸/位置（按上下文判定） |
| 1141 | `border-radius: 10px !important; border: 1px solid var(--fairy-line-2) !important;` | 边框/圆角常量（合理） |
| 1156 | `border-radius: 8px !important; border: 1px solid var(--fairy-line-2) !important;` | 边框/圆角常量（合理） |
| 1160 | `border-radius: 8px !important; border: 1px solid var(--fairy-line-2) !important;` | 边框/圆角常量（合理） |
| 1171 | `border-radius: 8px !important; border: 1px solid var(--fairy-line-2) !important;` | 边框/圆角常量（合理） |
| 1172 | `background: rgba(4, 10, 18, .82) !important; box-shadow: inset 0 1px 0 rgba(110, 205, 255, .06);` | 间距/其他固定值 |
| 1178 | `background: rgba(90, 208, 255, .04) !important; border-radius: 0 6px 6px 0;` | 边框/圆角常量（合理） |
| 1196 | `border-radius: 14px !important; border: 1px solid var(--fairy-card-edge) !important;` | 边框/圆角常量（合理） |
| 1203 | `border-radius: 10px !important; border: 1px solid var(--fairy-card-edge) !important;` | 边框/圆角常量（合理） |
| 1215 | `html[data-fairy-skin="on"] .fairy-hero-eye { width: clamp(150px, 18vw, 200px) !important; height: clamp(150px, 18vw, 200px) !important; }` | 固定尺寸/位置（按上下文判定） |
| 1216 | `html[data-fairy-skin="on"] .fairy-hero-title { font-size: clamp(24px, 2.6vw, 34px) !important; }` | 固定字号（注意宿主缩放） |
| 1217 | `html[data-fairy-skin="on"] .fairy-hero { padding-top: clamp(24px, 6vh, 64px) !important; }` | 固定尺寸/位置（按上下文判定） |
| 1219 | `max-height: calc(var(--fairy-vvh, 100dvh) - 24px) !important;` | 固定尺寸/位置（按上下文判定） |
| 1221 | `html[data-fairy-skin="on"] .AnXs9G_overlay { align-items: flex-start !important; padding-top: 12px !important; }` | 固定尺寸/位置（按上下文判定） |
| 1236 | `html[data-fairy-skin="on"] { --fairy-wing-l: clamp(150px, 15vw, 180px); --fairy-wing-r: clamp(170px, 17vw, 200px); }` | 间距/其他固定值 |
| 1239 | `html[data-fairy-skin="on"] { --fairy-wing-l: clamp(145px, 18vw, 165px); --fairy-wing-r: clamp(170px, 20vw, 190px); }` | 间距/其他固定值 |
| 1240 | `html[data-fairy-skin="on"] .fairy-hero-title { font-size: 26px !important; }` | 固定字号（注意宿主缩放） |
| 1246 | `html[data-fairy-skin="on"] .fairy-hero-eye { width: 112px; height: 112px; }` | 固定尺寸/位置（按上下文判定） |
| 1247 | `html[data-fairy-skin="on"] .fairy-hero-title { font-size: 19px !important; line-height: 1.45 !important; margin-top: 16px !important; padding: 0 8px; }` | 固定字号（注意宿主缩放） |
| 1248 | `html[data-fairy-skin="on"] .fairy-hero-sub { font-size: var(--fairy-fs-micro) !important; margin-top: 8px !important; }` | 固定字号（注意宿主缩放） |
| 1320 | `html[data-fairy-skin="on"] .fairy-set-group { margin-top: 6px; padding-top: 8px; border-top: 1px solid var(--fairy-line-2); }` | 固定尺寸/位置（按上下文判定） |
| 1322 | `html[data-fairy-skin="on"] .fairy-set-plugin-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 0; border-bottom: 1px solid var(--fairy-line-1); }` | 固定尺寸/位置（按上下文判定） |
| 1325 | `html[data-fairy-skin="on"] .fairy-set-showall { margin-top: 6px; }` | 固定尺寸/位置（按上下文判定） |
| 1328 | `html[data-fairy-skin="on"] .fairy-set-textrow { display: flex; flex-direction: column; gap: 4px; padding: 7px 0; }` | 间距/其他固定值 |
| 1330 | `html[data-fairy-skin="on"] .fairy-map-advanced { margin: 2px 0 6px; }` | 间距/其他固定值 |
| 1333 | `width: 100%; box-sizing: border-box; height: 30px; padding: 0 8px;` | 固定尺寸/位置（按上下文判定） |
| 1334 | `border: 1px solid var(--fairy-line-2); border-radius: 6px;` | 边框/圆角常量（合理） |
| 1341 | `html[data-fairy-skin="on"] .fairy-map-config-numbers { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }` | 间距/其他固定值 |
| 1342 | `html[data-fairy-skin="on"] .fairy-map-config-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding-top: 4px; }` | 固定尺寸/位置（按上下文判定） |
| 1344 | `min-height: 28px; padding: 0 10px; border: 1px solid var(--fairy-line-2); border-radius: 6px;` | 固定尺寸/位置（按上下文判定） |
| 1356 | `html[data-fairy-skin="on"][data-fairy-collapsed] .fairy-footer-stack { width: 36px; }` | 固定尺寸/位置（按上下文判定） |
| 1379 | `gap: 2px !important; height: 22px !important; width: 100% !important; margin-left: 0 !important;` | 固定尺寸/位置（按上下文判定） |
| 1382 | `display: block !important; width: 4px !important; height: 22px !important; flex: 0 0 4px !important;` | 固定尺寸/位置（按上下文判定） |
| 1383 | `border-radius: 2px !important; background: linear-gradient(180deg, #c4d8ff, rgba(108, 140, 255, .75)) !important;` | 边框/圆角常量（合理） |
| 1443 | `html[data-fairy-skin="on"] .wtg9ga_panelRow { height: 28px !important; }` | 固定尺寸/位置（按上下文判定） |
| 1445 | `border-top: 1px solid var(--fairy-line-2) !important; padding-top: 4px !important; margin-top: 4px !important;` | 固定尺寸/位置（按上下文判定） |
| 1467 | `never share a pixel. (The old fixed 232px offset landed on top of the` | 间距/其他固定值 |
| 1468 | `right-slot button for every wing between 154px and 210px.) */` | 间距/其他固定值 |
| 1470 | `right: calc(var(--fairy-wing-r) + 12px) !important; bottom: 10px !important;` | 固定尺寸/位置（按上下文判定） |
| 1471 | `width: 30px !important; height: 30px !important; align-items: center !important; justify-content: center !important;` | 固定尺寸/位置（按上下文判定） |
| 1472 | `border-radius: 50% !important; border: 1px solid rgba(110, 205, 255, .45) !important;` | 边框/圆角常量（合理） |
| 1581 | `html[data-fairy-skin="on"] [data-fairy-composer] .fairy-optimize-btn svg { width: 15px !important; height: 15px !important; }` | 固定尺寸/位置（按上下文判定） |
| 1653 | `width: 100% !important; height: 30px !important; padding: 0 9px !important;` | 固定尺寸/位置（按上下文判定） |
| 1654 | `gap: 2px !important; border-radius: 999px !important;` | 间距/其他固定值 |
| 1658 | `width: 7px !important; height: 7px !important; flex: 0 0 7px !important; margin-right: 6px !important;` | 固定尺寸/位置（按上下文判定） |
| 1663 | `display: block !important; width: 2px !important; min-width: 2px !important; flex: 1 1 0 !important; max-width: 3px !important;` | 固定尺寸/位置（按上下文判定） |
| 1664 | `height: var(--h, 10px) !important; max-height: 20px !important; border-radius: 2px !important;` | 固定尺寸/位置（按上下文判定） |
| 1679 | `height: 14px !important; border-radius: 999px !important; overflow: visible !important;` | 固定尺寸/位置（按上下文判定） |
| 1681 | `box-shadow: inset 0 1px 3px rgba(0, 0, 0, .7) !important;` | 间距/其他固定值 |
| 1684 | `inset: 0 !important; border-radius: 999px !important;` | 边框/圆角常量（合理） |
| 1689 | `width: 20px !important; height: 20px !important; border-radius: 50% !important;` | 固定尺寸/位置（按上下文判定） |
| 1707 | `html[data-fairy-skin="on"] [role="menu"] button { min-height: 36px !important; }` | 固定尺寸/位置（按上下文判定） |
| 1711 | `position: absolute; top: 50%; width: 4px; height: 4px; border-radius: 50%;` | 固定尺寸/位置（按上下文判定） |
| 1725 | `box-shadow: inset 0 1px 3px rgba(20, 50, 74, .18) !important;` | 间距/其他固定值 |
| 1747 | `width: 28px !important; height: 28px !important; margin-right: 6px !important; padding: 0 !important;` | 固定尺寸/位置（按上下文判定） |
| 1759 | `position: absolute; top: 0; bottom: 0; width: 1px; transform: translateX(-.5px);` | 固定尺寸/位置（按上下文判定） |
| 1781 | `html[data-fairy-skin="on"] .fairy-wrow-ctx .fairy-wave i { max-width: 2.5px !important; }` | 固定尺寸/位置（按上下文判定） |
| 1786 | `width: min(340px, calc(100vw - 16px)) !important; max-height: min(60vh, 460px) !important;` | 固定尺寸/位置（按上下文判定） |
| 1787 | `box-sizing: border-box; padding: 6px; background: #081422; color: #e6f1fa;` | 间距/其他固定值 |
| 1788 | `border: 1px solid var(--fairy-line); border-radius: 10px; box-shadow: 0 18px 40px rgba(0, 0, 0, .45);` | 边框/圆角常量（合理） |
| 1792 | `padding: 8px 8px 6px; font: 600 var(--fairy-fs-meta)/1 var(--fairy-sans); color: var(--fairy-text-2);` | 间距/其他固定值 |
| 1794 | `html[data-fairy-skin="on"] .fairy-model-pop-list { overflow-y: auto; min-height: 0; display: flex; flex-direction: column; gap: 1px; }` | 固定尺寸/位置（按上下文判定） |
| 1795 | `html[data-fairy-skin="on"] .fairy-model-group { padding: 8px 8px 3px; color: var(--fairy-text-3); font: 500 var(--fairy-fs-micro)/1 var(--fairy-sans); letter-spacing: normal; }` | 间距/其他固定值 |
| 1797 | `width: 100%; min-height: 36px; text-align: left; padding: 0 9px; border: 0; border-radius: 6px;` | 固定尺寸/位置（按上下文判定） |
| 1802 | `html[data-fairy-skin="on"] .fairy-model-empty { padding: 12px 8px; color: var(--fairy-text-3); font-size: var(--fairy-fs-meta); }` | 固定字号（注意宿主缩放） |
| 1814 | `position: fixed; z-index: 3200; display: none; flex-direction: column; padding: 4px;` | 间距/其他固定值 |
| 1816 | `border-radius: 9px; box-shadow: 0 12px 30px rgba(0, 0, 0, .6);` | 边框/圆角常量（合理） |
| 1821 | `height: 34px; padding: 0 12px; border: 0; border-radius: 6px;` | 固定尺寸/位置（按上下文判定） |
| 1852 | `position: fixed; z-index: 3200; display: none; flex-direction: column; gap: 10px;` | 间距/其他固定值 |
| 1853 | `width: 360px; max-width: calc(100vw - 16px); max-height: min(72vh, 580px); overflow-y: auto;` | 固定尺寸/位置（按上下文判定） |
| 1854 | `box-sizing: border-box; padding: 14px 16px 14px; background: #081422; color: #e6f1fa;` | 间距/其他固定值 |
| 1855 | `border: 1px solid var(--fairy-line); border-radius: 12px; box-shadow: 0 18px 44px rgba(0, 0, 0, .5);` | 触控尺寸（合理） |
| 1860 | `html[data-fairy-skin="on"] .fairy-ctx-meter { height: 8px; border-radius: 99px; background: rgba(255, 255, 255, .12); overflow: hidden; }` | 固定尺寸/位置（按上下文判定） |
| 1861 | `html[data-fairy-skin="on"] .fairy-ctx-meter i { display: block; height: 100%; border-radius: 99px; background: linear-gradient(90deg, #5cc8ff, #8a7dff); }` | 固定尺寸/位置（按上下文判定） |
| 1863 | `display: flex; flex-direction: column; gap: 5px;` | 间距/其他固定值 |
| 1864 | `padding: 9px 10px; border: 1px solid var(--fairy-line-2); border-radius: 9px;` | 间距/其他固定值 |
| 1870 | `html[data-fairy-skin="on"] .fairy-ctx-stat { display: flex; align-items: baseline; justify-content: space-between; gap: 14px; }` | 间距/其他固定值 |
| 1874 | `margin: 0; padding: 9px 10px; border-radius: 9px;` | 间距/其他固定值 |
| 1880 | `html[data-fairy-skin="on"] .fairy-ctx-cache-grid { display: grid; grid-template-columns: 1fr; gap: 3px; margin-top: 5px; }` | 固定尺寸/位置（按上下文判定） |
| 1881 | `html[data-fairy-skin="on"] .fairy-ctx-cache-cell { display: flex; align-items: baseline; justify-content: space-between; gap: 14px; padding: 1px 0; }` | 间距/其他固定值 |
| 1885 | `height: 34px; border-radius: 8px; border: 1px solid var(--fairy-line);` | 固定尺寸/位置（按上下文判定） |
| 1896 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ctx-pop { width: min(330px, calc(100vw - 16px)) !important; padding: 12px 13px; gap: 8px; }` | 固定尺寸/位置（按上下文判定） |
| 1905 | `display: block !important; position: absolute !important; left: calc(var(--fairy-wing-l) + 12px) !important;` | 固定尺寸/位置（按上下文判定） |
| 1906 | `bottom: calc(100% + 8px) !important; width: calc(100% - var(--fairy-wing-l) - var(--fairy-wing-r) - 24px) !important;` | 固定尺寸/位置（按上下文判定） |
| 1929 | `content: "记忆"; margin-left: 5px; font: 500 var(--fairy-fs-micro)/1 var(--fairy-sans); color: var(--fairy-text-2);` | 固定尺寸/位置（按上下文判定） |
| 1934 | `content: "记忆"; margin-left: 5px; font: 500 var(--fairy-fs-micro)/1 var(--fairy-sans); color: var(--fairy-text-2);` | 固定尺寸/位置（按上下文判定） |
| 1947 | `height: 24px !important; min-height: 24px !important; margin: 0 !important; padding: 0 6px !important;` | 固定尺寸/位置（按上下文判定） |
| 2010 | `content: ""; position: fixed; left: 0; right: 0; bottom: 0; height: 2px;` | 固定尺寸/位置（按上下文判定） |
| 2017 | `html[data-fairy-skin="on"] { --fairy-wing-l: clamp(150px, 18vw, 200px); --fairy-wing-r: clamp(180px, 20vw, 220px); }` | 间距/其他固定值 |
| 2018 | `html[data-fairy-skin="on"] .fairy-chip { padding: 0 5px !important; gap: 3px !important; }` | 间距/其他固定值 |
| 2059 | `max-height: calc(var(--fairy-vvh, 100dvh) - 32px) !important;` | 固定尺寸/位置（按上下文判定） |
| 2063 | `100dvh keeps the layout height, so the native composer seat sits behind the` | 间距/其他固定值 |
| 2068 | `transform: translateY(calc(-1 * var(--fairy-keyboard-inset, 0px))) !important;` | 间距/其他固定值 |
| 2071 | `(composerStack padding-bottom 32px + dock min-height 22px). When the host` | 间距/其他固定值 |
| 2157 | `max-height: calc(var(--fairy-dock-min, 154px) - 46px) !important;` | 固定尺寸/位置（按上下文判定） |
| 2170 | `height: var(--fairy-input-h, 52px) !important; max-height: none !important; overflow-y: auto !important;` | 固定尺寸/位置（按上下文判定） |
| 2173 | `position: absolute; top: -4px;  width: 64px; height: 10px;` | 固定尺寸/位置（按上下文判定） |
| 2177 | `content: ""; position: absolute; left: 16px; right: 16px; top: 4px; height: 2px; border-radius: 2px;` | 固定尺寸/位置（按上下文判定） |
| 2187 | `min-height: max(var(--fairy-dock-min, 154px), calc(var(--fairy-input-h, 52px) + 40px)) !important;` | 固定尺寸/位置（按上下文判定） |
| 2198 | `color: #0a72ab !important; background: rgba(10, 114, 171, .12) !important; box-shadow: inset 0 -1px 0 #0a72ab !important;` | 间距/其他固定值 |
| 2231 | `min-height: 36px !important; padding: 8px 10px !important; gap: 9px !important;` | 固定尺寸/位置（按上下文判定） |
| 2233 | `html[data-fairy-skin="on"] .wtg9ga_panelEntry + .wtg9ga_panelEntry { margin-top: 3px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2246 | `max-height: calc(var(--fairy-dock-min, 154px) - 50px) !important;` | 固定尺寸/位置（按上下文判定） |
| 2253 | `top: 6px; left: 50%; width: 96px; height: 14px; transform: translateX(-50%);` | 固定尺寸/位置（按上下文判定） |
| 2257 | `content: "拖动调整高度"; position: absolute; bottom: 15px; left: 50%; transform: translateX(-50%);` | 固定尺寸/位置（按上下文判定） |
| 2258 | `padding: 4px 8px; border-radius: 6px; white-space: nowrap;` | 间距/其他固定值 |
| 2264 | `left: 18px; right: 18px; top: 6px; height: 3px; opacity: .65;` | 固定尺寸/位置（按上下文判定） |
| 2270 | `position: fixed; z-index: 10001; min-width: 184px; padding: 6px;` | 固定尺寸/位置（按上下文判定） |
| 2271 | `border-radius: 10px; border: 1px solid var(--fairy-line-2);` | 边框/圆角常量（合理） |
| 2276 | `html[data-fairy-skin="on"] .fairy-send-menu-head { padding: 7px 8px 3px; color: var(--fairy-text-3); font-size: var(--fairy-fs-micro); letter-spacing: normal; }` | 固定字号（注意宿主缩放） |
| 2278 | `display: block; width: 100%; padding: 7px 8px; border: 0; border-radius: 7px;` | 固定尺寸/位置（按上下文判定） |
| 2284 | `html[data-fairy-skin="on"] .fairy-send-times { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; }` | 间距/其他固定值 |
| 2286 | `position: fixed; left: 50%; bottom: 180px; transform: translateX(-50%) translateY(8px);` | 固定尺寸/位置（按上下文判定） |
| 2287 | `z-index: 10002; padding: 8px 14px; border-radius: 999px; border: 1px solid var(--fairy-line-2);` | 间距/其他固定值 |
| 2308 | `html[data-fairy-skin="on"] .fairy-input-grip::before { font-size: var(--fairy-fs-micro); padding: 3px 6px; bottom: 12px; }` | 固定字号（注意宿主缩放） |
| 2323 | `html[data-fairy-skin="on"] .fairy-send-time-row { display: flex; gap: 4px; padding: 2px 4px 4px; }` | 间距/其他固定值 |
| 2325 | `flex: 1 1 auto; min-width: 0; height: 28px; padding: 0 6px;` | 固定尺寸/位置（按上下文判定） |
| 2326 | `border-radius: 7px; border: 1px solid var(--fairy-line-2);` | 边框/圆角常量（合理） |
| 2336 | `padding: 8px 0 !important; justify-content: center !important; gap: 0 !important; overflow: visible !important;` | 间距/其他固定值 |
| 2343 | `width: 28px !important; height: 28px !important; flex-basis: 28px !important; margin: 0 auto !important;` | 固定尺寸/位置（按上下文判定） |
| 2346 | `padding: 0 4px !important; justify-content: center !important;` | 间距/其他固定值 |
| 2349 | `justify-content: center !important; width: 100% !important; padding: 0 !important; gap: 6px !important;` | 固定尺寸/位置（按上下文判定） |
| 2367 | `padding: 8px 0 !important; justify-content: center !important; gap: 0 !important;` | 间距/其他固定值 |
| 2374 | `width: 28px !important; height: 28px !important; flex-basis: 28px !important; margin: 0 auto !important;` | 固定尺寸/位置（按上下文判定） |
| 2376 | `html[data-fairy-skin="on"] .wtg9ga_root.wtg9ga_collapsed .wtg9ga_footArea { padding: 0 4px !important; }` | 间距/其他固定值 |
| 2378 | `justify-content: center !important; width: 100% !important; gap: 6px !important;` | 固定尺寸/位置（按上下文判定） |
| 2394 | `--fairy-wing-l: 96px; --fairy-wing-r: 112px;` | 间距/其他固定值 |
| 2395 | `--fairy-row-h: 30px; --fairy-row-gap: 6px;` | 间距/其他固定值 |
| 2396 | `--fairy-wing-pad-y: 8px; --fairy-wing-pad-x: 6px;` | 间距/其他固定值 |
| 2402 | `--fairy-wing-l: 160px; --fairy-wing-r: 180px;` | 间距/其他固定值 |
| 2407 | `--fairy-wing-l: 148px; --fairy-wing-r: 168px;` | 触控尺寸（合理） |
| 2416 | `html[data-fairy-skin="on"] .fairy-chip { padding: 0 5px !important; gap: 2px !important; }` | 间距/其他固定值 |
| 2421 | `--fairy-wing-l: 132px; --fairy-wing-r: 150px;` | 间距/其他固定值 |
| 2422 | `--fairy-row-h: 34px; --fairy-row-gap: 8px;` | 间距/其他固定值 |
| 2423 | `--fairy-wing-pad-y: 10px; --fairy-wing-pad-x: 8px;` | 间距/其他固定值 |
| 2425 | `html[data-fairy-skin="on"] .fairy-wrow { gap: 5px; padding: 0 5px; font-size: var(--fairy-fs-micro); }` | 固定字号（注意宿主缩放） |
| 2429 | `padding: 12px 10px 6px 6px !important;` | 间距/其他固定值 |
| 2434 | `--fairy-wing-l: 120px; --fairy-wing-r: 138px;` | 间距/其他固定值 |
| 2435 | `--fairy-row-h: 32px; --fairy-row-gap: 7px;` | 间距/其他固定值 |
| 2436 | `--fairy-wing-pad-y: 9px; --fairy-wing-pad-x: 7px;` | 间距/其他固定值 |
| 2438 | `html[data-fairy-skin="on"] .fairy-wrow { gap: 4px; padding: 0 4px; font-size: var(--fairy-fs-micro); }` | 固定字号（注意宿主缩放） |
| 2441 | `html[data-fairy-skin="on"] .fairy-chip { padding: 0 4px !important; gap: 2px !important; font-size: var(--fairy-fs-micro) !important; }` | 固定字号（注意宿主缩放） |
| 2447 | `html[data-fairy-skin="on"] .fairy-wrow-model { padding: 0 5px !important; }` | 间距/其他固定值 |
| 2448 | `html[data-fairy-skin="on"] [data-fairy-composer] .fairy-wave { gap: 1px !important; }` | 间距/其他固定值 |
| 2450 | `flex: 1 1 0 !important; width: auto !important; max-width: none !important; min-width: 1px !important;` | 固定尺寸/位置（按上下文判定） |
| 2453 | `padding: 10px 10px 4px 6px !important; min-height: 74px !important;` | 固定尺寸/位置（按上下文判定） |
| 2456 | `html[data-fairy-skin="on"] [data-fairy-composer] [data-composer-placeholder] { padding-right: 8px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2461 | `--fairy-wing-l: 108px; --fairy-wing-r: 104px;` | 间距/其他固定值 |
| 2462 | `--fairy-row-h: 30px; --fairy-row-gap: 6px;` | 间距/其他固定值 |
| 2463 | `--fairy-wing-pad-y: 8px; --fairy-wing-pad-x: 6px;` | 间距/其他固定值 |
| 2469 | `html[data-fairy-skin="on"] .fairy-chip { padding: 0 3px !important; font-size: var(--fairy-fs-micro) !important; }` | 固定字号（注意宿主缩放） |
| 2476 | `padding: 8px 10px 4px 4px !important; min-height: 68px !important;` | 固定尺寸/位置（按上下文判定） |
| 2479 | `html[data-fairy-skin="on"] [data-fairy-composer] [data-composer-placeholder] { padding-right: 8px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2481 | `html[data-fairy-skin="on"] [data-fairy-composer] .fairy-dot { width: 5px; height: 5px; flex-basis: 5px; }` | 固定尺寸/位置（按上下文判定） |
| 2485 | `--fairy-wing-l: 94px; --fairy-wing-r: 96px;` | 间距/其他固定值 |
| 2486 | `--fairy-row-h: 28px; --fairy-row-gap: 5px;` | 间距/其他固定值 |
| 2487 | `--fairy-wing-pad-y: 7px; --fairy-wing-pad-x: 5px;` | 间距/其他固定值 |
| 2489 | `html[data-fairy-skin="on"] .fairy-wrow { padding: 0 3px; gap: 3px; font-size: var(--fairy-fs-micro); }` | 固定字号（注意宿主缩放） |
| 2490 | `html[data-fairy-skin="on"] .fairy-chip { padding: 0 3px !important; font-size: var(--fairy-fs-micro) !important; }` | 固定字号（注意宿主缩放） |
| 2526 | `height: 36px !important; min-height: 36px !important; display: flex !important;` | 固定尺寸/位置（按上下文判定） |
| 2543 | `transform: translateY(var(--fairy-hero-lift, 0px)) !important;` | 间距/其他固定值 |
| 2561 | `html[data-fairy-compact][data-fairy-skin="on"] { --fairy-wing-l: 0px; --fairy-wing-r: 0px; }` | 间距/其他固定值 |
| 2564 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] { display: flex !important; flex-direction: column !important;  border-radius: 10px !important; }` | 边框/圆角常量（合理） |
| 2565 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] [data-input-scroll] { order: 1; padding: 10px 12px 4px !important; min-height: 52px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2567 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] .GRgSLq_tools { position: static !important; order: 2; display: flex !important; width: auto !important; height: auto !important; opacity: 1 !important` | 固定尺寸/位置（按上下文判定） |
| 2568 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] .GRgSLq_tools .GRgSLq_add { width: 28px !important; height: 28px !important; flex: 0 0 28px; }` | 固定尺寸/位置（按上下文判定） |
| 2570 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] .GRgSLq_trailing { display: flex !important;  align-items: center !important; gap: 6px !important; padding: 0 8px 8px !important; justify-content: flex` | 间距/其他固定值 |
| 2573 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] .GRgSLq_primary { position: static !important; width: 30px !important; height: 30px !important; margin-left: auto !important; }` | 固定尺寸/位置（按上下文判定） |
| 2579 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] .GRgSLq_add { opacity: 1 !important; width: 28px !important; height: 28px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2580 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] [data-slot="conversation.input.left"] { position: static !important; left: auto !important; bottom: auto !important; height: 28px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2581 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] [data-slot="conversation.input.right"] { position: static !important; right: auto !important; bottom: auto !important; height: 28px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2584 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] [data-input-scroll] { min-height: 46px !important; padding: 8px 12px 2px 4px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2585 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] .GRgSLq_tools { padding: 1px 8px 2px !important; }` | 间距/其他固定值 |
| 2588 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] [data-slot="conversation.input.left"] &gt; [data-slot-item] &gt; button, html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] [data-slot="con` | 固定尺寸/位置（按上下文判定） |
| 2589 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] .GRgSLq_tools .GRgSLq_add { width: 32px !important; height: 32px !important; flex: 0 0 32px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2590 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-mthink-pop { position: fixed !important; z-index: 3000 !important; display: none !important; flex-direction: column !important; min-width: 96px !important; padding: 4` | 固定尺寸/位置（按上下文判定） |
| 2592 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-mthink-option { height: 32px !important; padding: 0 10px !important; border: 0 !important; border-radius: 6px !important; background: transparent !important; color: v` | 固定尺寸/位置（按上下文判定） |
| 2595 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] [data-slot="conversation.input.left"] &gt; [data-slot-item] &gt; button, html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] [data-slot="con` | 固定尺寸/位置（按上下文判定） |
| 2596 | `html[data-fairy-compact][data-fairy-skin="on"] [role="menu"] [role="menuitem"], html[data-fairy-compact][data-fairy-skin="on"] [role="menu"] button { min-height: 36px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2597 | `html[data-fairy-compact][data-fairy-skin="on"] [data-fairy-composer] [data-slot="conversation.input.left"] &gt; [data-slot-item] &gt; button { width: auto !important; min-width: 46px !important; padding: 0 8px !important; bord` | 固定尺寸/位置（按上下文判定） |
| 2622 | `z-index: 30; display: flex; align-items: center; flex-wrap: nowrap; gap: 6px; min-height: 30px; padding: 4px 8px;` | 固定尺寸/位置（按上下文判定） |
| 2623 | `border-radius: 8px; border: 1px solid var(--fairy-timer-edge);` | 边框/圆角常量（合理） |
| 2636 | `position: fixed; z-index: 10002; width: min(320px, calc(100vw - 16px)); max-height: min(52vh, 420px);` | 固定尺寸/位置（按上下文判定） |
| 2637 | `display: flex; flex-direction: column; padding: 6px; border-radius: 10px;` | 间距/其他固定值 |
| 2642 | `html[data-fairy-skin="on"] .fairy-timer-pop-head { padding: 6px 6px 8px; color: var(--fairy-text-3); font-size: var(--fairy-fs-micro); letter-spacing: normal; }` | 固定字号（注意宿主缩放） |
| 2643 | `html[data-fairy-skin="on"] .fairy-timer-list { overflow-y: auto; display: flex; flex-direction: column; gap: 4px; }` | 间距/其他固定值 |
| 2645 | `display: flex; align-items: flex-start; gap: 8px; padding: 7px; border-radius: 8px;` | 间距/其他固定值 |
| 2649 | `flex: 0 0 auto; min-width: 44px; height: 24px; padding: 0 5px; border-radius: 6px;` | 触控尺寸（合理） |
| 2655 | `html[data-fairy-skin="on"] .fairy-timer-item-actions { display: flex; gap: 8px; margin-top: 5px; }` | 固定尺寸/位置（按上下文判定） |
| 2657 | `height: 22px; padding: 0 4px; border: 0; background: none; color: var(--fairy-brand);` | 固定尺寸/位置（按上下文判定） |
| 2661 | `html[data-fairy-skin="on"] .fairy-timer-edit { display: flex; gap: 4px; }` | 间距/其他固定值 |
| 2663 | `width: 76px; height: 24px; padding: 0 4px; border-radius: 6px; border: 1px solid var(--fairy-line-2);` | 固定尺寸/位置（按上下文判定） |
| 2669 | `width: 100% !important; justify-content: center !important; padding: 10px 0 8px !important;` | 固定尺寸/位置（按上下文判定） |
| 2680 | `padding-right: 7px !important; padding-block: 0 !important;` | 固定尺寸/位置（按上下文判定） |
| 2681 | `padding-inline-start: calc(4px + var(--dsh-workspace-indent, 0px)) !important;` | 间距/其他固定值 |
| 2682 | `gap: 5px !important;` | 间距/其他固定值 |
| 2684 | `html[data-fairy-skin="on"] .wnFoaW_sessionRow .wnFoaW_slot { width: 14px !important; flex-basis: 14px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2687 | `html[data-fairy-skin="on"] [data-fairy-composer] [data-input-scroll] { padding-right: 6px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2689 | `html[data-fairy-skin="on"] [data-fairy-composer] [data-composer-placeholder] { padding-right: 4px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2696 | `position: absolute; top: 0; bottom: 0; width: 12px; z-index: 60;` | 固定尺寸/位置（按上下文判定） |
| 2699 | `html[data-fairy-skin="on"] .fairy-chat-resizer-left { left: -18px !important; right: auto !important; }` | 固定尺寸/位置（按上下文判定） |
| 2700 | `html[data-fairy-skin="on"] .fairy-chat-resizer-right { right: -18px !important; left: auto !important; }` | 固定尺寸/位置（按上下文判定） |
| 2702 | `content: ""; position: absolute; top: 20%; bottom: 20%; left: 15px; width: 2px;` | 固定尺寸/位置（按上下文判定） |
| 2703 | `border-radius: 2px; background: var(--fairy-line-2); opacity: .18;` | 边框/圆角常量（合理） |
| 2706 | `html[data-fairy-skin="on"] .fairy-chat-resizer-left::after { left: auto !important; right: 15px !important; }` | 固定尺寸/位置（按上下文判定） |
| 2726 | `width: min(300px, calc(100% - 24px)) !important; height: 14px !important;` | 固定尺寸/位置（按上下文判定） |
| 2727 | `top: 0 !important; border: 0 !important; border-radius: 7px !important;` | 固定尺寸/位置（按上下文判定） |
| 2731 | `left: 26% !important; right: 26% !important; top: 6px !important;` | 固定尺寸/位置（按上下文判定） |
| 2732 | `height: 2px !important; opacity: .5 !important; background: var(--fairy-line-2) !important;` | 固定尺寸/位置（按上下文判定） |
| 2739 | `display: block !important; width: min(320px, calc(100% - 24px)) !important;` | 固定尺寸/位置（按上下文判定） |
| 2740 | `height: 26px !important; top: 0 !important; border-radius: 10px !important;` | 固定尺寸/位置（按上下文判定） |
| 2743 | `left: 36% !important; right: 36% !important; top: 10px !important; height: 4px !important; opacity: .55 !important;` | 固定尺寸/位置（按上下文判定） |
| 2746 | `max-height: min(42vh, 300px) !important;` | 固定尺寸/位置（按上下文判定） |
| 2752 | `position: fixed; z-index: 21000; display: none; align-items: center; gap: 4px;` | 间距/其他固定值 |
| 2753 | `height: 24px; padding: 0 9px 0 7px; border-radius: 12px; cursor: pointer;` | 固定尺寸/位置（按上下文判定） |
| 2759 | `html[data-fairy-skin="on"] .fairy-height-chip svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }` | 固定尺寸/位置（按上下文判定） |
| 2764 | `@keyframes fairy-chip-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }` | 间距/其他固定值 |
| 2767 | `height: var(--fairy-input-h, 104px) !important; max-height: none !important; overflow-y: auto !important;` | 固定尺寸/位置（按上下文判定） |
| 2770 | `min-height: max(var(--fairy-dock-min, 154px), calc(var(--fairy-input-h, 52px) + 40px)) !important;` | 固定尺寸/位置（按上下文判定） |
| 2786 | `composition, but the tablet-only send proxy and its 232px right-wing offset` | 间距/其他固定值 |
| 2794 | `display: flex !important; order: 0 !important; gap: 6px !important; padding: 6px 8px 0 !important; align-items: center !important;` | 间距/其他固定值 |
| 2797 | `flex: 1 1 0 !important; min-width: 0 !important; height: 28px !important; padding: 0 8px !important; font-size: var(--fairy-fs-micro) !important;` | 固定字号（注意宿主缩放） |
| 2805 | `border: 0; background: none; padding: 0 2px; color: var(--fairy-text-2);` | 间距/其他固定值 |
| 2808 | `html[data-fairy-skin="on"] .fairy-timer-actions { margin-left: auto; display: flex; align-items: center; gap: 2px; }` | 固定尺寸/位置（按上下文判定） |
| 2810 | `height: 22px; padding: 0 5px; border-radius: 5px; border: 1px solid transparent;` | 固定尺寸/位置（按上下文判定） |
| 2816 | `order: -1 !important; margin: 0 0 6px !important;` | 间距/其他固定值 |
| 2817 | `height: auto !important; min-height: 32px !important;` | 固定尺寸/位置（按上下文判定） |
| 2821 | `html[data-fairy-compact] [data-fairy-composer] .fairy-timer-actions .fairy-timer-act { padding: 0 3px; font-size: var(--fairy-fs-micro); }` | 固定字号（注意宿主缩放） |
| 2834 | `padding: 9px 2px 3px; border-top: 1px solid var(--fairy-line-2);` | 固定尺寸/位置（按上下文判定） |
| 2836 | `html[data-fairy-skin="on"] .fairy-set-sect:first-of-type { border-top: 0; padding-top: 2px; }` | 固定尺寸/位置（按上下文判定） |
| 2838 | `display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 2px 0 3px;` | 间距/其他固定值 |
| 2844 | `html[data-fairy-skin="on"] .fairy-set-sect .fairy-set-row { padding: 9px 2px; border-bottom-color: var(--fairy-line-1); }` | 间距/其他固定值 |
| 2849 | `border-top: 1px solid var(--fairy-line-2); padding: 2px;` | 固定尺寸/位置（按上下文判定） |
| 2852 | `display: flex; align-items: center; justify-content: space-between; gap: 10px;` | 间距/其他固定值 |
| 2853 | `padding: 10px 2px; cursor: pointer; list-style: none; color: var(--fairy-text-2);` | 间距/其他固定值 |
| 2859 | `border: 1px solid var(--fairy-line-2); border-radius: 5px; padding: 3px 6px;` | 间距/其他固定值 |
| 2863 | `html[data-fairy-skin="on"] .fairy-set-details-body { padding: 2px 0 6px; }` | 间距/其他固定值 |
| 2864 | `html[data-fairy-skin="on"] .fairy-set-details .fairy-set-textrow { padding: 6px 0; }` | 间距/其他固定值 |
| 2867 | `@keyframes fairy-set-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }` | 间距/其他固定值 |
| 2910 | `box-shadow: inset 0 -1.5px 0 var(--fairy-brand), 0 2px 12px rgba(90, 208, 255, .22) !important;` | 间距/其他固定值 |
| 2930 | `html[data-fairy-fx="low"] [data-fairy-header] [role="tab"][aria-selected="true"] { box-shadow: inset 0 -1.5px 0 var(--fairy-brand) !important; }` | 间距/其他固定值 |
| 2935 | `from { opacity: 0; transform: translateY(4px); }` | 间距/其他固定值 |
| 2953 | `gap: 4px !important; justify-content: center !important; width: 100% !important;` | 固定尺寸/位置（按上下文判定） |
| 2957 | `width: 36px !important; height: 36px !important; box-shadow: none !important;` | 固定尺寸/位置（按上下文判定） |
| 2962 | `width: 36px !important; min-width: 36px !important; max-width: 36px !important;` | 固定尺寸/位置（按上下文判定） |
| 2963 | `height: 36px !important; padding: 0 !important; margin-left: auto !important; margin-right: auto !important;` | 固定尺寸/位置（按上下文判定） |
| 2964 | `justify-content: center !important; border: 0 !important; border-radius: 8px !important;` | 边框/圆角常量（合理） |
| 2997 | `flex: 1 1 100px; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;` | 固定尺寸/位置（按上下文判定） |
| 3005 | `html[data-fairy-skin="on"] [data-fairy-composer] [data-input-scroll] { padding-bottom: 2px !important; }` | 固定尺寸/位置（按上下文判定） |
| 3030 | `min-height: 64px !important; padding: 10px 10px 4px 4px !important;` | 固定尺寸/位置（按上下文判定） |
| 3032 | `html[data-fairy-skin="on"] [data-fairy-composer] [data-composer-input] { min-height: 38px !important; }` | 固定尺寸/位置（按上下文判定） |
| 3035 | `html[data-fairy-skin="on"] [data-fairy-composer] .GRgSLq_primary { bottom: 8px !important; }` | 固定尺寸/位置（按上下文判定） |
| 3040 | `margin: 0 0 6px !important;` | 间距/其他固定值 |
| 3045 | `width: 5px !important; height: 5px !important;` | 固定尺寸/位置（按上下文判定） |
| 3114 | `the --fairy-chip-* tokens: 28px height, 0 8px padding, 7px radius, the 1px` | 间距/其他固定值 |
| 3115 | `--fairy-line-2 border, one tinted fill and the 11px type step. Both rows` | 间距/其他固定值 |
| 3116 | `are the same 34px bar (28px control + 6px top padding); only the width plan` | 间距/其他固定值 |
| 3118 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-mobile-chips, html[data-fairy-compact][data-fairy-skin="on"] .fairy-mobile-row { display: flex !important; order: 0 !important; align-items: center !important; box-si` | 固定尺寸/位置（按上下文判定） |
| 3120 | `html[data-fairy-compact] /* min/max, html[data-fairy-compact] not just height: a host shell can ship a bare `button { min-height:44px }` | 触控尺寸（合理） |
| 3125 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-mobile-row &gt; .fairy-chip { flex: 0 0 auto !important; gap: 2px !important; }` | 间距/其他固定值 |
| 3127 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-mobile-row &gt; .fairy-mobile-thinkbtn { flex: 0 0 auto !important; width: auto !important; min-width: 56px !important; max-width: 96px !important; display: inline-flex ` | 固定尺寸/位置（按上下文判定） |
| 3132 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-mobile-row .fairy-chev { width: 10px !important; height: 10px !important; flex: 0 0 10px !important; opacity: .5 !important; margin: 0 !important; }` | 固定尺寸/位置（按上下文判定） |
| 3134 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-mobile-row .fairy-mobile-upload svg { width: 14px !important; height: 14px !important; }` | 固定尺寸/位置（按上下文判定） |
| 3146 | `html[data-fairy-skin="on"] .fairy-wing .fairy-chip { padding: 0 6px !important; }` | 间距/其他固定值 |
| 3157 | `2px short of its height. Stretch them to equal halves of the first row; take` | 间距/其他固定值 |
| 3162 | `height: var(--fairy-row-h, 28px) !important;` | 固定尺寸/位置（按上下文判定） |
| 3176 | `before: 76×26 vs perm 84×28 at 1440px. Pin height to --fairy-row-h and, on` | 间距/其他固定值 |
| 3177 | `wide windows, drop the row's 8px inset + flex the two chips to equal halves.` | 间距/其他固定值 |
| 3182 | `height: var(--fairy-row-h, 28px) !important;` | 固定尺寸/位置（按上下文判定） |
| 3193 | `Handle: 26px tall and flush on the top edge read as part of the text box;` | 间距/其他固定值 |
| 3199 | `width: min(280px, calc(100% - 40px)) !important;` | 固定尺寸/位置（按上下文判定） |
| 3200 | `height: 16px !important; top: -19px !important; border-radius: 8px !important;` | 固定尺寸/位置（按上下文判定） |
| 3203 | `left: 38% !important; right: 38% !important; top: 7px !important; height: 3px !important; opacity: .6 !important;` | 固定尺寸/位置（按上下文判定） |
| 3214 | `html[data-fairy-compact][data-fairy-skin="on"] .wtg9ga_panelRow { height: 32px !important; padding: 0 8px !important; gap: 10px !important; border-radius: 8px !important; font-size: var(--fairy-fs-ui) !important; color: ` | 固定字号（注意宿主缩放） |
| 3216 | `html[data-fairy-compact][data-fairy-skin="on"] .wtg9ga_panelRow .wtg9ga_panelGlyph { width: 16px !important; height: 16px !important; color: var(--fairy-brand) !important; opacity: .85; }` | 固定尺寸/位置（按上下文判定） |
| 3217 | `html[data-fairy-compact][data-fairy-skin="on"] .wtg9ga_panelRow .wtg9ga_panelGlyph svg { width: 16px !important; height: 16px !important; }` | 固定尺寸/位置（按上下文判定） |
| 3219 | `html[data-fairy-compact][data-fairy-skin="on"] .wtg9ga_moreAnchor { margin-top: 4px !important; padding-top: 4px !important; border-top: 1px solid var(--fairy-line-2) !important; color: var(--fairy-text-3) !important; }` | 固定尺寸/位置（按上下文判定） |
| 3226 | `wing now measures 124 (was 112). The right-hand model row used a 3px margin` | 间距/其他固定值 |
| 3251 | `html[data-fairy-skin="on"] .fairy-wing .fairy-chip { padding: 0 5px !important; }` | 间距/其他固定值 |
| 3268 | `With the skin's 8px rail padding the right bleed lands 3px past the clipped` | 间距/其他固定值 |
| 3299 | `display: flex !important; gap: 6px !important; align-items: stretch !important;` | 间距/其他固定值 |
| 3303 | `height: var(--fairy-row-h, 28px) !important;` | 固定尺寸/位置（按上下文判定） |
| 3313 | `flex: 0 0 auto !important; min-width: 46px !important;` | 固定尺寸/位置（按上下文判定） |
| 3317 | `justify-content: center !important; gap: 4px !important;` | 间距/其他固定值 |
| 3318 | `height: var(--fairy-row-h, 28px) !important; min-height: var(--fairy-row-h, 28px) !important;` | 固定尺寸/位置（按上下文判定） |
| 3319 | `max-height: var(--fairy-row-h, 28px) !important;` | 固定尺寸/位置（按上下文判定） |
| 3320 | `padding: 0 7px !important; border-radius: 7px !important;` | 间距/其他固定值 |
| 3328 | `width: 6px !important; height: 6px !important; flex: 0 0 6px !important; border-radius: 50% !important;` | 固定尺寸/位置（按上下文判定） |
| 3348 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-mobile-team { flex: 0 0 auto !important; min-width: 44px !important; width: auto !important; height: var(--fairy-chip-h, 28px) !important; min-height: var(--fairy-chi` | 触控尺寸（合理） |
| 3349 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-mobile-team .fairy-team-name { font-size: 10px !important; }` | 固定字号（注意宿主缩放） |
| 3372 | `--fairy-end-inset: var(--dsh-chat-end-inset, 0px);` | 固定尺寸/位置（按上下文判定） |
| 3375 | `width: calc(100% + var(--fairy-end-inset, 0px)) !important;` | 固定尺寸/位置（按上下文判定） |
| 3415 | `border-radius: 50%; box-shadow: 0 1px 4px rgb(0 0 0 / 0.3); color: var(--dsl-g-accent, #315fa8);` | 边框/圆角常量（合理） |
| 3416 | `display: grid; font-size: 0; height: 26px; justify-items: center; line-height: 0;` | 固定字号（注意宿主缩放） |
| 3417 | `place-items: center; width: 26px;` | 固定尺寸/位置（按上下文判定） |
| 3421 | `font-size: 13px; font-variant-numeric: tabular-nums; font-weight: 700; line-height: 1;` | 固定字号（注意宿主缩放） |
| 3434 | `cursor: grab; border-radius: 8px;` | 边框/圆角常量（合理） |
| 3437 | `max-height: min(520px, 62vh);` | 固定尺寸/位置（按上下文判定） |
| 3469 | `position: absolute; right: 8px; bottom: 8px; z-index: 2;` | 固定尺寸/位置（按上下文判定） |
| 3470 | `min-width: 44px; padding: 3px 8px; border-radius: 999px;` | 触控尺寸（合理） |
| 3479 | `position: absolute; left: 8px; bottom: 8px; z-index: 2; max-width: calc(100% - 76px);` | 固定尺寸/位置（按上下文判定） |
| 3480 | `display: flex; gap: 8px; align-items: baseline;` | 间距/其他固定值 |
| 3481 | `padding: 4px 10px; border-radius: 999px;` | 间距/其他固定值 |
| 3485 | `font-size: 11px; line-height: 1.3; pointer-events: none;` | 固定字号（注意宿主缩放） |
| 3514 | `border-radius: 18px;` | 边框/圆角常量（合理） |
| 3516 | `padding: 14px 16px 12px;` | 间距/其他固定值 |
| 3517 | `gap: 8px;` | 间距/其他固定值 |
| 3522 | `border-radius: 18px;` | 边框/圆角常量（合理） |
| 3524 | `padding: 2px 16px 14px;` | 间距/其他固定值 |
| 3530 | `border-radius: 18px !important;` | 边框/圆角常量（合理） |
| 3536 | `padding: 12px 0 10px;` | 间距/其他固定值 |
| 3542 | `font-size: 15px; font-weight: 650; line-height: 1.45; letter-spacing: -.01em;` | 固定字号（注意宿主缩放） |
| 3545 | `html[data-fairy-skin="on"] .EJGP6G_prompt { font-size: 13px; color: var(--fairy-ask-muted); margin: 0; }` | 固定字号（注意宿主缩放） |
| 3547 | `border: 0; border-radius: 0; background: transparent; overflow: visible; gap: 2px;` | 间距/其他固定值 |
| 3550 | `border: 0; border-radius: 10px; padding: 8px 8px;` | 间距/其他固定值 |
| 3551 | `gap: 11px; align-items: center;` | 间距/其他固定值 |
| 3562 | `width: 18px; height: 18px; flex: none; margin: 0;` | 固定尺寸/位置（按上下文判定） |
| 3577 | `html[data-fairy-skin="on"] .EJGP6G_label { font-size: 14px; font-weight: 400; color: var(--fairy-ask-ink); }` | 固定字号（注意宿主缩放） |
| 3578 | `html[data-fairy-skin="on"] .EJGP6G_labelLine { gap: 8px; }` | 间距/其他固定值 |
| 3579 | `html[data-fairy-skin="on"] .EJGP6G_hint { font-size: 12px; color: var(--fairy-ask-faint); }` | 固定字号（注意宿主缩放） |
| 3580 | `html[data-fairy-skin="on"] .EJGP6G_meta { font-size: 11px; color: var(--fairy-ask-faint); }` | 固定字号（注意宿主缩放） |
| 3585 | `flex-direction: column; align-items: stretch; gap: 6px; margin-top: 4px;` | 固定尺寸/位置（按上下文判定） |
| 3588 | `order: 1; width: 100%; height: 40px;` | 固定尺寸/位置（按上下文判定） |
| 3589 | `border: 0; border-radius: 999px;` | 边框/圆角常量（合理） |
| 3591 | `font-size: 14px; font-weight: 600;` | 固定字号（注意宿主缩放） |
| 3597 | `html[data-fairy-skin="on"] .EJGP6G_status { order: 2; font-size: 11px; color: var(--fairy-ask-faint); }` | 固定字号（注意宿主缩放） |
| 3602 | `color: var(--fairy-ask-muted); font-size: 11px;` | 固定字号（注意宿主缩放） |
| 3606 | `flex-direction: column; align-items: stretch; gap: 6px; margin-top: 4px;` | 固定尺寸/位置（按上下文判定） |
| 3609 | `width: 100%; height: 40px; align-self: stretch;` | 固定尺寸/位置（按上下文判定） |
| 3610 | `border: 0; border-radius: 999px;` | 边框/圆角常量（合理） |
| 3612 | `font-size: 14px; font-weight: 600;` | 固定字号（注意宿主缩放） |
| 3619 | `font-size: 11px; color: var(--fairy-ask-faint); text-align: center;` | 固定字号（注意宿主缩放） |
| 3623 | `flex-direction: row; align-items: center; gap: 10px; padding: 10px 8px;` | 间距/其他固定值 |
| 3626 | `flex: none; font-size: 13px; color: var(--fairy-ask-muted);` | 固定字号（注意宿主缩放） |
| 3629 | `flex: 1; min-width: 0; height: 34px;` | 固定尺寸/位置（按上下文判定） |
| 3630 | `border: 1px solid var(--fairy-ask-line); border-radius: 999px;` | 边框/圆角常量（合理） |
| 3632 | `padding: 0 13px; font-size: 13px;` | 固定字号（注意宿主缩放） |
| 3646 | `position: absolute; right: 10px; bottom: 34px; z-index: 4;` | 固定尺寸/位置（按上下文判定） |
| 3647 | `box-sizing: border-box; min-width: 40px; max-width: 140px;` | 固定尺寸/位置（按上下文判定） |
| 3648 | `padding: 2px 5px 3px; border-radius: 4px;` | 间距/其他固定值 |
| 3657 | `content: ''; display: block; height: 5px; margin-top: 2px;` | 固定尺寸/位置（按上下文判定） |
| 3672 | `flex: 0 0 auto; display: flex; align-items: center; gap: 10px; flex-wrap: wrap;` | 间距/其他固定值 |
| 3673 | `padding: 8px clamp(10px, 2vw, 16px);` | 间距/其他固定值 |
| 3677 | `html[data-fairy-skin="on"] .fairy-map-searchcol { flex: 1 1 260px; min-width: 0; display: flex; flex-direction: column; gap: 6px; }` | 固定尺寸/位置（按上下文判定） |
| 3678 | `html[data-fairy-skin="on"] .fairy-map-search { flex: 1 1 auto; min-width: 0; display: flex; gap: 8px; }` | 固定尺寸/位置（按上下文判定） |
| 3680 | `flex: 1 1 auto; min-width: 0; height: 32px; padding: 0 10px;` | 固定尺寸/位置（按上下文判定） |
| 3681 | `border: 1px solid var(--fairy-line); border-radius: 8px;` | 边框/圆角常量（合理） |
| 3692 | `flex: 0 0 auto; height: 32px; min-width: 34px; padding: 0 11px;` | 固定尺寸/位置（按上下文判定） |
| 3693 | `border-radius: 8px; border: 1px solid var(--fairy-line);` | 边框/圆角常量（合理） |
| 3702 | `html[data-fairy-skin="on"] .fairy-map-tools { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }` | 间距/其他固定值 |
| 3704 | `height: 32px; padding: 0 8px; border-radius: 8px;` | 固定尺寸/位置（按上下文判定） |
| 3710 | `grid-template-columns: minmax(0, 1fr) minmax(260px, 320px);` | 间距/其他固定值 |
| 3713 | `position: relative; min-width: 0; min-height: 240px; display: flex;` | 固定尺寸/位置（按上下文判定） |
| 3718 | `position: absolute; left: 10px; top: 10px; z-index: 3;` | 固定尺寸/位置（按上下文判定） |
| 3719 | `padding: 5px 9px; border: 1px solid var(--fairy-line-2); border-radius: 7px;` | 间距/其他固定值 |
| 3724 | `min-width: 0; min-height: 0; overflow-y: auto; padding: 12px;` | 固定尺寸/位置（按上下文判定） |
| 3725 | `display: flex; flex-direction: column; gap: 12px;` | 间距/其他固定值 |
| 3730 | `min-width: 0; padding: 10px 12px 12px;` | 固定尺寸/位置（按上下文判定） |
| 3731 | `border: 1px solid var(--fairy-line-2); border-radius: 12px;` | 边框/圆角常量（合理） |
| 3734 | `html[data-fairy-skin="on"] .fairy-map-cardhead { display: flex; align-items: baseline; gap: 8px; margin-bottom: 6px; }` | 固定尺寸/位置（按上下文判定） |
| 3737 | `html[data-fairy-skin="on"] .fairy-map-hint { padding: 2px 0; color: var(--fairy-text-3); font: 400 11px var(--fairy-sans); }` | 间距/其他固定值 |
| 3739 | `list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px;` | 间距/其他固定值 |
| 3740 | `max-height: 32vh; overflow-y: auto;` | 固定尺寸/位置（按上下文判定） |
| 3743 | `width: 100%; min-width: 0; display: flex; align-items: flex-start; gap: 8px;` | 固定尺寸/位置（按上下文判定） |
| 3744 | `padding: 5px 6px; border: 0; border-radius: 7px; background: none;` | 间距/其他固定值 |
| 3753 | `flex: 0 0 18px; height: 18px; border-radius: 50%;` | 固定尺寸/位置（按上下文判定） |
| 3758 | `html[data-fairy-skin="on"] .fairy-map-places span { min-width: 0; display: flex; flex-direction: column; gap: 1px; }` | 固定尺寸/位置（按上下文判定） |
| 3763 | `font-style: normal; color: var(--fairy-text-3); font-size: 10.5px;` | 固定字号（注意宿主缩放） |
| 3766 | `html[data-fairy-skin="on"] .fairy-map-route { display: flex; flex-direction: column; gap: 6px; }` | 间距/其他固定值 |
| 3768 | `min-width: 0; height: 30px; padding: 0 9px;` | 固定尺寸/位置（按上下文判定） |
| 3769 | `border: 1px solid var(--fairy-line); border-radius: 7px;` | 边框/圆角常量（合理） |
| 3773 | `height: 30px; border-radius: 7px; border: 0; cursor: pointer;` | 固定尺寸/位置（按上下文判定） |
| 3778 | `html[data-fairy-skin="on"] .fairy-map-routemeta { display: flex; align-items: baseline; gap: 8px; padding: 4px 0 2px; }` | 间距/其他固定值 |
| 3784 | `grid-template-rows: minmax(180px, 1.4fr) minmax(120px, 1fr);` | 间距/其他固定值 |
| 3788 | `padding: 10px;` | 间距/其他固定值 |
| 3790 | `html[data-fairy-skin="on"] .fairy-map-places { max-height: 20vh; }` | 固定尺寸/位置（按上下文判定） |
| 3794 | `grid-template-rows: minmax(180px, 1.4fr) minmax(120px, 1fr);` | 间距/其他固定值 |
| 3798 | `padding: 10px;` | 间距/其他固定值 |
| 3800 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-map-places { max-height: 20vh; }` | 固定尺寸/位置（按上下文判定） |
| 3803 | `html[data-fairy-skin="on"] .fairy-map-route input { height: 44px; font-size: 16px; }` | 触控尺寸（合理） |
| 3808 | `html[data-fairy-skin="on"] .fairy-map-go { height: 44px; }` | 触控尺寸（合理） |
| 3809 | `html[data-fairy-skin="on"] .fairy-map-places button { min-height: 44px; }` | 触控尺寸（合理） |
| 3810 | `html[data-fairy-skin="on"] .fairy-map-places .fairy-map-place-actions button { min-height: 32px; width: 32px; }` | 固定尺寸/位置（按上下文判定） |
| 3816 | `html[data-fairy-skin="on"] .fairy-map-page.is-panel .fairy-map-toolbar { padding: 8px 10px; gap: 8px; }` | 间距/其他固定值 |
| 3820 | `grid-template-rows: minmax(200px, 1.5fr) minmax(0, 1fr);` | 间距/其他固定值 |
| 3824 | `padding: 10px; gap: 10px;` | 间距/其他固定值 |
| 3826 | `html[data-fairy-skin="on"] .fairy-map-page.is-panel .fairy-map-places { max-height: 22vh; }` | 固定尺寸/位置（按上下文判定） |
| 3830 | `margin-left: 8px; height: 24px; padding: 0 9px; border-radius: 6px;` | 固定尺寸/位置（按上下文判定） |
| 3837 | `html[data-fairy-skin="on"] .fairy-map-places li { display: flex; align-items: stretch; gap: 2px; min-width: 0; }` | 固定尺寸/位置（按上下文判定） |
| 3839 | `html[data-fairy-skin="on"] .fairy-map-place-actions { flex: 0 0 auto; display: flex; align-items: center; gap: 2px; }` | 间距/其他固定值 |
| 3841 | `width: 22px; min-width: 22px; height: 22px; padding: 0; margin: 0;` | 固定尺寸/位置（按上下文判定） |
| 3842 | `display: grid; place-items: center; border-radius: 5px;` | 边框/圆角常量（合理） |
| 3851 | `html[data-fairy-skin="on"] .fairy-map-chipline { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; margin-bottom: 5px; }` | 固定尺寸/位置（按上下文判定） |
| 3853 | `margin-right: 2px; font-style: normal; color: var(--fairy-text-3); font: 500 10px var(--fairy-sans);` | 固定尺寸/位置（按上下文判定） |
| 3856 | `max-width: 140px; height: 22px; padding: 0 7px; border-radius: 6px;` | 固定尺寸/位置（按上下文判定） |
| 3864 | `html[data-fairy-skin="on"] .fairy-map-stops { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-direction: column; }` | 间距/其他固定值 |
| 3865 | `html[data-fairy-skin="on"] .fairy-map-stop { display: flex; align-items: center; gap: 7px; min-height: 28px; }` | 固定尺寸/位置（按上下文判定） |
| 3867 | `flex: 0 0 18px; height: 18px; border-radius: 50%; display: grid; place-items: center;` | 固定尺寸/位置（按上下文判定） |
| 3876 | `font-style: normal; color: var(--fairy-text-3); font-size: 10px;` | 固定字号（注意宿主缩放） |
| 3879 | `html[data-fairy-skin="on"] .fairy-map-stopactions { flex: 0 0 auto; display: flex; gap: 1px; }` | 间距/其他固定值 |
| 3881 | `width: 22px; height: 22px; padding: 0; display: grid; place-items: center;` | 固定尺寸/位置（按上下文判定） |
| 3882 | `border: 1px solid transparent; border-radius: 5px; background: none;` | 边框/圆角常量（合理） |
| 3890 | `display: flex; align-items: center; gap: 5px;` | 间距/其他固定值 |
| 3891 | `margin: 2px 0; padding: 3px 0 3px 8px; border-left: 1px dashed var(--fairy-line);` | 固定尺寸/位置（按上下文判定） |
| 3895 | `height: 24px; padding: 0 5px; border-radius: 6px;` | 固定尺寸/位置（按上下文判定） |
| 3899 | `html[data-fairy-skin="on"] .fairy-map-leg select { max-width: 66px; }` | 固定尺寸/位置（按上下文判定） |
| 3900 | `html[data-fairy-skin="on"] .fairy-map-leg input { width: 78px; }` | 固定尺寸/位置（按上下文判定） |
| 3902 | `flex: 1 1 auto; min-width: 0; color: var(--fairy-text-3); font: 400 10px var(--fairy-mono);` | 固定尺寸/位置（按上下文判定） |
| 3907 | `html[data-fairy-skin="on"] .fairy-map-stepsbox { margin-top: 8px; border-top: 1px dashed var(--fairy-line-2); padding-top: 4px; }` | 固定尺寸/位置（按上下文判定） |
| 3909 | `min-height: 28px; display: flex; align-items: center; gap: 6px;` | 固定尺寸/位置（按上下文判定） |
| 3915 | `html[data-fairy-skin="on"] .fairy-map-stepleg { padding: 4px 0 6px; border-top: 1px solid var(--fairy-line-2); }` | 固定尺寸/位置（按上下文判定） |
| 3919 | `margin: 3px 0 0; padding-left: 16px; color: var(--fairy-text-3); font: 400 10.5px/1.5 var(--fairy-sans);` | 固定尺寸/位置（按上下文判定） |
| 3921 | `html[data-fairy-skin="on"] .fairy-map-exportrows { display: flex; flex-wrap: wrap; gap: 4px; padding: 2px 0 4px; }` | 间距/其他固定值 |
| 3923 | `height: 26px; padding: 0 9px; border-radius: 6px;` | 固定尺寸/位置（按上下文判定） |
| 3931 | `display: flex; flex-direction: column; gap: 2px; margin: 4px 0 6px; padding: 5px 7px;` | 间距/其他固定值 |
| 3932 | `border: 1px dashed var(--fairy-line); border-radius: 8px; background: rgba(90, 208, 255, .04);` | 边框/圆角常量（合理） |
| 3935 | `display: flex; align-items: center; gap: 6px; min-width: 0;` | 固定尺寸/位置（按上下文判定） |
| 3938 | `html[data-fairy-skin="on"] .fairy-map-legend-row i { flex: 0 0 14px; height: 3px; border-radius: 2px; }` | 固定尺寸/位置（按上下文判定） |
| 3943 | `flex: 0 0 auto; font-style: normal; color: var(--fairy-text-3); font: 400 10px var(--fairy-mono);` | 间距/其他固定值 |
| 3951 | `html[data-fairy-skin="on"] .fairy-map-page .fairy-map-toolbar { padding-block: 5px; }` | 间距/其他固定值 |
| 3952 | `html[data-fairy-skin="on"] .fairy-map-page .fairy-map-canvas-wrap { min-height: 120px; }` | 固定尺寸/位置（按上下文判定） |
| 3955 | `grid-template-rows: minmax(120px, 1fr) minmax(110px, 1fr);` | 间距/其他固定值 |
| 3957 | `html[data-fairy-skin="on"] .fairy-map-page .fairy-map-places { max-height: 14vh; }` | 固定尺寸/位置（按上下文判定） |
| 3975 | `border-radius: 6px; padding: 8px 10px;` | 间距/其他固定值 |
| 3985 | `border-radius: 6px; padding: 8px 10px;` | 间距/其他固定值 |
| 3998 | `gap: 8px;` | 间距/其他固定值 |
| 3999 | `max-height: 40vh;` | 固定尺寸/位置（按上下文判定） |
| 4011 | `max-width: 260px;` | 固定尺寸/位置（按上下文判定） |
| 4028 | `padding: 16px 20px 24px;` | 间距/其他固定值 |
| 4049 | `html[data-fairy-skin="on"] .sm-page .sm-rowSecondary { flex-wrap: wrap; gap: 4px 10px; }` | 间距/其他固定值 |
| 4054 | `html[data-fairy-skin="on"] .sm-page .sm-rowSecondary { align-items: flex-start; gap: 2px 8px; }` | 间距/其他固定值 |
| 4058 | `flex-wrap: wrap; gap: 6px;` | 间距/其他固定值 |
| 4060 | `html[data-fairy-skin="on"] .sm-page .sm-rowActions .sm-rowBtn { min-height: 44px; padding: 0 10px; }` | 触控尺寸（合理） |
| 4063 | `width: 44px; min-width: 44px;` | 触控尺寸（合理） |
| 4072 | `the eye. A percentage board width inside that chain collapsed to 92–288px.` | 间距/其他固定值 |
| 4075 | `width: 100% !important; max-width: 1180px !important;` | 固定尺寸/位置（按上下文判定） |
| 4087 | `width: 100%; max-width: 1180px; margin: 18px auto 0; text-align: left;` | 固定尺寸/位置（按上下文判定） |
| 4091 | `font: 400 10.5px var(--fairy-sans); padding: 3px 8px; border-radius: 6px;` | 间距/其他固定值 |
| 4095 | `html[data-fairy-skin="on"] .fairy-home-projects { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }` | 固定尺寸/位置（按上下文判定） |
| 4096 | `html[data-fairy-skin="on"] .fairy-home-projects button { border-radius: 99px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }` | 固定尺寸/位置（按上下文判定） |
| 4098 | `html[data-fairy-skin="on"] .fairy-home-grid { display: grid; grid-template-columns: 1.04fr .96fr; gap: 12px; align-items: start; }` | 间距/其他固定值 |
| 4099 | `html[data-fairy-skin="on"] .fairy-home-col { display: flex; flex-direction: column; gap: 12px; min-width: 0; }` | 固定尺寸/位置（按上下文判定） |
| 4105 | `border: 1px solid var(--fairy-line-2); border-radius: 14px; background: var(--fairy-card);` | 边框/圆角常量（合理） |
| 4109 | `display: flex; align-items: center; gap: 8px; padding: 8px 12px;` | 间距/其他固定值 |
| 4118 | `display: inline-flex; align-items: center; gap: 2px; white-space: nowrap;` | 间距/其他固定值 |
| 4120 | `html[data-fairy-skin="on"] .fairy-home-sessions { padding: 2px 0 4px; }` | 间距/其他固定值 |
| 4121 | `html[data-fairy-skin="on"] .fairy-home-bar { flex: 1; max-width: 120px; height: 4px; border-radius: 99px; background: var(--fairy-line-2); overflow: hidden; }` | 固定尺寸/位置（按上下文判定） |
| 4122 | `html[data-fairy-skin="on"] .fairy-home-bar i { display: block; height: 100%; border-radius: 99px; background: linear-gradient(90deg, var(--fairy-brand-2), var(--fairy-brand)); }` | 固定尺寸/位置（按上下文判定） |
| 4123 | `html[data-fairy-skin="on"] .fairy-home-todos { padding: 4px 0 3px; }` | 间距/其他固定值 |
| 4124 | `html[data-fairy-skin="on"] .fairy-home-todo { display: flex; align-items: center; gap: 8px; padding: 5px 12px; color: var(--fairy-text-2); font: 400 12px var(--fairy-sans); cursor: pointer; }` | 间距/其他固定值 |
| 4126 | `html[data-fairy-skin="on"] .fairy-home-todo input { width: 14px; height: 14px; accent-color: var(--fairy-brand); flex: 0 0 14px; }` | 固定尺寸/位置（按上下文判定） |
| 4129 | `html[data-fairy-skin="on"] .fairy-home-due { font-size: 9.5px; color: var(--fairy-text-3); }` | 固定字号（注意宿主缩放） |
| 4131 | `display: flex; align-items: center; justify-content: center; gap: 6px;` | 间距/其他固定值 |
| 4132 | `width: calc(100% - 24px); min-height: 34px; margin: 6px 12px 10px; padding: 6px 10px;` | 固定尺寸/位置（按上下文判定） |
| 4133 | `border: 1px dashed var(--fairy-line); border-radius: 9px; background: transparent;` | 边框/圆角常量（合理） |
| 4136 | `html[data-fairy-skin="on"] .fairy-home-addentry span { color: var(--fairy-brand); font-size: 14px; }` | 固定字号（注意宿主缩放） |
| 4138 | `html[data-fairy-skin="on"] .fairy-home-mini { width: 26px; height: 26px; flex: 0 0 26px; border-radius: 50%; position: relative; }` | 固定尺寸/位置（按上下文判定） |
| 4139 | `html[data-fairy-skin="on"] .fairy-home-mini::after { content: ""; position: absolute; inset: 4px; border-radius: 50%; background: var(--fairy-card); }` | 边框/圆角常量（合理） |
| 4153 | `padding: 2px 12px 8px; color: var(--fairy-brand); font: 400 10.5px var(--fairy-sans); cursor: pointer;` | 间距/其他固定值 |
| 4155 | `html[data-fairy-skin="on"] .fairy-home-head { padding: 7px 12px; }` | 间距/其他固定值 |
| 4156 | `html[data-fairy-skin="on"] .fairy-home-todo { padding: 4px 12px; }` | 间距/其他固定值 |
| 4158 | `html[data-fairy-skin="on"] .fairy-home-grid.single .fairy-home-panel { flex: 1 1 300px; }` | 间距/其他固定值 |
| 4162 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-home { margin-top: 2px; max-height: calc(100dvh - 300px); }` | 固定尺寸/位置（按上下文判定） |
| 4163 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-home-panel { border-radius: 12px; }` | 边框/圆角常量（合理） |
| 4164 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-home-head { padding: 7px 10px; }` | 间距/其他固定值 |
| 4165 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-home-todo { padding: 5px 10px; }` | 间距/其他固定值 |
| 4166 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-home-addentry, html[data-fairy-compact][data-fairy-skin="on"] .fairy-home-addtodo { min-height: 44px; }` | 触控尺寸（合理） |
| 4178 | `min-height: 28px; border: 0; border-radius: 6px; background: none; color: var(--fairy-brand); cursor: pointer;` | 固定尺寸/位置（按上下文判定） |
| 4179 | `font: 400 10.5px var(--fairy-sans); padding: 0 6px;` | 间距/其他固定值 |
| 4185 | `html[data-fairy-skin="on"] .fairy-home-newchat { min-height: 44px; margin-block: -8px; }` | 触控尺寸（合理） |
| 4189 | `html[data-fairy-skin="on"] .fairy-todos-syncbox { margin-top: 22px; border: 1px solid var(--fairy-line-2); border-radius: 12px; background: var(--fairy-card); overflow: hidden; }` | 固定尺寸/位置（按上下文判定） |
| 4190 | `html[data-fairy-skin="on"] .fairy-todos-synchead { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 14px; border-bottom: 1px solid var(--fairy-line-2); color: var(--fairy-text-2); font: 500 12.` | 触控尺寸（合理） |
| 4192 | `html[data-fairy-skin="on"] .fairy-todos-syncbody { padding: 6px 14px 14px; }` | 间距/其他固定值 |
| 4193 | `html[data-fairy-skin="on"] .fairy-todos-syncrow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }` | 间距/其他固定值 |
| 4196 | `html[data-fairy-skin="on"] .fairy-home-mini.is-none i { font-size: 8px; letter-spacing: 0; }` | 固定字号（注意宿主缩放） |
| 4206 | `width: calc(100% - 20px);` | 固定尺寸/位置（按上下文判定） |
| 4208 | `max-height: calc(100dvh - 300px);` | 固定尺寸/位置（按上下文判定） |
| 4210 | `padding-bottom: 4px;` | 固定尺寸/位置（按上下文判定） |
| 4215 | `display: block; width: min(120px, 14vh); height: min(120px, 14vh); margin-bottom: 8px;` | 固定尺寸/位置（按上下文判定） |
| 4218 | `justify-content: flex-start !important; padding-top: 10px;` | 固定尺寸/位置（按上下文判定） |
| 4221 | `justify-content: flex-start !important; align-items: center !important; padding-top: 10px;` | 固定尺寸/位置（按上下文判定） |
| 4226 | `html[data-fairy-skin="on"] .fairy-home-sgroup { padding: 4px 12px 2px; }` | 间距/其他固定值 |
| 4227 | `html[data-fairy-skin="on"] .fairy-home-sgroup + .fairy-home-sgroup { border-top: 1px solid var(--fairy-line-2); margin-top: 4px; padding-top: 6px; }` | 固定尺寸/位置（按上下文判定） |
| 4228 | `html[data-fairy-skin="on"] .fairy-home-sgroup-head { display: flex; align-items: center; gap: 7px; cursor: pointer; border-radius: 6px; }` | 间距/其他固定值 |
| 4230 | `html[data-fairy-skin="on"] .fairy-home-sgroup-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 12px var(--fairy-sans); color: var(--fairy-text); }` | 固定尺寸/位置（按上下文判定） |
| 4232 | `html[data-fairy-skin="on"] .fairy-home-leaf { display: flex; align-items: center; gap: 7px; padding: 3px 0 3px 13px; font: 400 11px var(--fairy-sans); color: var(--fairy-text-2); }` | 间距/其他固定值 |
| 4234 | `html[data-fairy-skin="on"] .fairy-home-leaf-dot { width: 5px; height: 5px; border-radius: 50%; flex: 0 0 5px; background: var(--fairy-text-3); }` | 固定尺寸/位置（按上下文判定） |
| 4246 | `width: 7px; height: 7px; flex: 0 0 7px; border-radius: 50%;` | 固定尺寸/位置（按上下文判定） |
| 4252 | `flex: 0 0 auto; padding: 0 5px; border: 1px solid rgba(90, 208, 255, .28); border-radius: 99px;` | 间距/其他固定值 |
| 4253 | `color: var(--fairy-brand); font: 600 9px var(--fairy-sans); line-height: 15px; letter-spacing: .02em;` | 固定尺寸/位置（按上下文判定） |
| 4255 | `html[data-fairy-skin="on"] .fairy-home-sgroup-head { min-height: 22px; }` | 固定尺寸/位置（按上下文判定） |
| 4259 | `html[data-fairy-skin="on"] .fairy-home-loading { padding: 4px 0 2px; }` | 间距/其他固定值 |
| 4260 | `html[data-fairy-skin="on"] .fairy-home-skel { display: flex; flex-direction: column; gap: 8px; }` | 间距/其他固定值 |
| 4262 | `display: flex; align-items: center; gap: 8px; padding: 9px 12px;` | 间距/其他固定值 |
| 4263 | `border: 1px solid var(--fairy-line-2); border-radius: 12px; background: var(--fairy-card);` | 边框/圆角常量（合理） |
| 4266 | `display: block; height: 8px; border-radius: 99px; background: var(--fairy-line-2);` | 固定尺寸/位置（按上下文判定） |
| 4269 | `html[data-fairy-skin="on"] .fairy-home-skel-row i:nth-child(1) { width: 14px; height: 14px; flex: 0 0 14px; border-radius: 50%; }` | 固定尺寸/位置（按上下文判定） |
| 4271 | `html[data-fairy-skin="on"] .fairy-home-skel-row i:nth-child(3) { width: 44px; flex: 0 0 44px; }` | 触控尺寸（合理） |
| 4276 | `html[data-fairy-skin="on"] .fairy-home-error { display: grid; place-items: center; padding: 10px 0 4px; }` | 间距/其他固定值 |
| 4278 | `min-height: 34px; padding: 0 16px; border: 1px solid var(--fairy-line); border-radius: 10px;` | 固定尺寸/位置（按上下文判定） |
| 4286 | `justify-content: flex-start !important; align-items: center !important; padding-top: 2vh;` | 固定尺寸/位置（按上下文判定） |
| 4289 | `justify-content: flex-start !important; padding-top: 2vh;` | 固定尺寸/位置（按上下文判定） |
| 4293 | `max-height: 30vh; max-height: 30dvh; min-height: 0; overflow-x: hidden; overflow-y: auto;` | 固定尺寸/位置（按上下文判定） |
| 4298 | `html[data-fairy-skin="on"] .fairy-home { max-height: calc(100dvh - 420px); overflow-y: auto; padding-bottom: 4px; }` | 固定尺寸/位置（按上下文判定） |
| 4299 | `html[data-fairy-skin="on"] .fairy-home-sgroup-bar { flex: 1 1 auto; max-width: 120px; min-width: 40px; height: 4px; margin: 0 6px; }` | 固定尺寸/位置（按上下文判定） |
| 4301 | `flex: 0 0 auto; padding: 1px 6px; border-radius: 99px; background: rgba(90, 208, 255, .16);` | 间距/其他固定值 |
| 4316 | `padding: 20px; background: rgba(2, 8, 16, .64); backdrop-filter: blur(7px);` | 间距/其他固定值 |
| 4320 | `box-sizing: border-box; display: flex; flex-direction: column; width: min(560px, 100%);` | 固定尺寸/位置（按上下文判定） |
| 4321 | `max-height: calc(100dvh - 40px); overflow: hidden; border: 1px solid var(--fairy-card-edge);` | 固定尺寸/位置（按上下文判定） |
| 4322 | `border-radius: 18px; background: var(--todo-surface); box-shadow: 0 28px 90px rgba(0, 0, 0, .48);` | 边框/圆角常量（合理） |
| 4325 | `html[data-fairy-skin="on"] .fairy-todo-dialog-head { display: flex; align-items: flex-start; gap: 16px; padding: 20px 22px 14px; }` | 间距/其他固定值 |
| 4326 | `html[data-fairy-skin="on"] .fairy-todo-dialog-head h2 { margin: 0; font: 650 19px var(--fairy-sans); }` | 间距/其他固定值 |
| 4327 | `html[data-fairy-skin="on"] .fairy-todo-dialog-head p { margin: 5px 0 0; color: var(--fairy-text-3); font: 400 11.5px var(--fairy-sans); }` | 间距/其他固定值 |
| 4329 | `margin-left: auto; flex: 0 0 32px; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 9px;` | 固定尺寸/位置（按上下文判定） |
| 4333 | `html[data-fairy-skin="on"] .fairy-todo-fields { display: flex; flex-direction: column; gap: 15px; min-width: 0; min-height: 0; margin: 0; border: 0; overflow-y: auto; padding: 0 22px 18px; }` | 固定尺寸/位置（按上下文判定） |
| 4334 | `html[data-fairy-skin="on"] .fairy-todo-field { display: flex; flex-direction: column; gap: 7px; min-width: 0; }` | 固定尺寸/位置（按上下文判定） |
| 4336 | `html[data-fairy-skin="on"] .fairy-todo-scope { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }` | 间距/其他固定值 |
| 4339 | `min-height: 40px; border: 1px solid var(--todo-line); border-radius: 9px; background: var(--todo-control);` | 固定尺寸/位置（按上下文判定） |
| 4348 | `box-sizing: border-box; width: 100%; min-width: 0; border: 1px solid var(--todo-line); border-radius: 10px;` | 固定尺寸/位置（按上下文判定） |
| 4353 | `html[data-fairy-skin="on"] .fairy-todo-field &gt; select { height: 42px; padding: 0 11px; }` | 固定尺寸/位置（按上下文判定） |
| 4354 | `html[data-fairy-skin="on"] .fairy-todo-field &gt; textarea { padding: 10px 11px; line-height: 1.65; resize: vertical; }` | 固定尺寸/位置（按上下文判定） |
| 4355 | `html[data-fairy-skin="on"] .fairy-todo-field &gt; textarea.fairy-todo-content { min-height: 0; max-height: calc(1.65em * 8 + 20px); resize: none; overflow-y: auto; }` | 固定尺寸/位置（按上下文判定） |
| 4362 | `html[data-fairy-skin="on"] .fairy-todo-count { align-self: flex-end; color: var(--fairy-text-3); font: 400 10.5px var(--fairy-sans); }` | 间距/其他固定值 |
| 4364 | `html[data-fairy-skin="on"] .fairy-todo-date-row { display: grid; grid-template-columns: minmax(150px, 1fr) repeat(3, auto); gap: 7px; }` | 间距/其他固定值 |
| 4365 | `html[data-fairy-skin="on"] .fairy-todo-date-row input { height: 40px; padding: 0 9px; color-scheme: inherit; }` | 固定尺寸/位置（按上下文判定） |
| 4366 | `html[data-fairy-skin="on"] .fairy-todo-date-row button { padding: 0 11px; }` | 间距/其他固定值 |
| 4369 | `html[data-fairy-skin="on"] .fairy-todo-error { margin: 0 22px 14px; padding: 9px 11px; border: 1px solid rgba(224, 112, 112, .28); border-radius: 9px; background: rgba(224, 112, 112, .07); color: #e79a9a; font: 400 11.5p` | 间距/其他固定值 |
| 4371 | `html[data-fairy-skin="on"] .fairy-todo-dialog-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 22px calc(16px + env(safe-area-inset-bottom)); border-top: 1px solid var(-` | 固定尺寸/位置（按上下文判定） |
| 4373 | `html[data-fairy-skin="on"] .fairy-todo-dialog-foot &gt; div { display: flex; gap: 8px; }` | 间距/其他固定值 |
| 4375 | `html[data-fairy-skin="on"] .fairy-todo-submit { min-height: 40px; padding: 0 16px; border-radius: 10px; font: 500 12px var(--fairy-sans); cursor: pointer; }` | 固定尺寸/位置（按上下文判定） |
| 4398 | `@keyframes fairy-dialog-in { from { opacity: 0; transform: translateY(8px) scale(.985); } to { opacity: 1; transform: none; } }` | 间距/其他固定值 |
| 4402 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-dialog { width: 100%; max-height: 92dvh; border-radius: 18px 18px 0 0; }` | 固定尺寸/位置（按上下文判定） |
| 4403 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-dialog-head { padding: 18px 18px 12px; }` | 间距/其他固定值 |
| 4404 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-dialog-head h2 { font-size: 20px; }` | 固定字号（注意宿主缩放） |
| 4405 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-close { width: 44px; height: 44px; flex-basis: 44px; }` | 触控尺寸（合理） |
| 4406 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-fields { padding: 0 18px 16px; }` | 间距/其他固定值 |
| 4407 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-field &gt; input, html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-field &gt; select, html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-scope button` | 触控尺寸（合理） |
| 4408 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-field &gt; textarea { font-size: 16px; }` | 固定字号（注意宿主缩放） |
| 4409 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-date-row { grid-template-columns: minmax(0, 1fr) repeat(3, 48px); }` | 触控尺寸（合理） |
| 4410 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-date-row button { padding: 0 4px; font-size: 12px; }` | 固定字号（注意宿主缩放） |
| 4411 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-error { margin: 0 18px 12px; }` | 间距/其他固定值 |
| 4412 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-dialog-foot { padding: 12px 18px calc(14px + env(safe-area-inset-bottom)); }` | 间距/其他固定值 |
| 4415 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-cancel, html[data-fairy-compact][data-fairy-skin="on"] .fairy-todo-submit { flex: 1; min-height: 46px; font-size: 14px; }` | 固定字号（注意宿主缩放） |
| 4420 | `min-height: 28px;` | 固定尺寸/位置（按上下文判定） |
| 4422 | `font: 400 10.5px var(--fairy-sans); padding: 0 7px;` | 间距/其他固定值 |
| 4429 | `min-height: 44px; padding: 0 6px; margin-block: -10px;` | 触控尺寸（合理） |
| 4437 | `width: min(96px, 13vh) !important;` | 固定尺寸/位置（按上下文判定） |
| 4438 | `height: min(96px, 13vh) !important;` | 固定尺寸/位置（按上下文判定） |
| 4439 | `margin-bottom: 4px;` | 固定尺寸/位置（按上下文判定） |
| 4448 | `content: "下一步"; margin-right: 6px; padding: 1px 5px; border-radius: 6px;` | 固定尺寸/位置（按上下文判定） |
| 4454 | `html[data-fairy-skin="on"] .fairy-home-wsgroup { padding: 2px 0 4px; }` | 间距/其他固定值 |
| 4455 | `html[data-fairy-skin="on"] .fairy-home-wsgroup + .fairy-home-wsgroup { border-top: 1px solid var(--fairy-line-2); margin-top: 2px; }` | 固定尺寸/位置（按上下文判定） |
| 4457 | `display: flex; align-items: center; gap: 8px; padding: 7px 12px 3px;` | 间距/其他固定值 |
| 4463 | `html[data-fairy-skin="on"] .fairy-home-sessions-panel .fairy-home-sgroup { padding-left: 14px; }` | 固定尺寸/位置（按上下文判定） |
| 4468 | `margin: 18px auto 0;` | 间距/其他固定值 |
| 4484 | `height: 28px; padding: 0 12px; border-radius: 9px; border: 1px solid var(--fairy-line-2);` | 固定尺寸/位置（按上下文判定） |
| 4492 | `margin: -4px 0 16px; color: var(--fairy-text-3);` | 间距/其他固定值 |
| 4497 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-todos-syncrow .fairy-todos-sync { min-height: 44px; height: auto; padding: 0 14px; }` | 触控尺寸（合理） |
| 4509 | `width: min(288px, 32vh) !important;` | 固定尺寸/位置（按上下文判定） |
| 4510 | `height: min(288px, 32vh) !important;` | 固定尺寸/位置（按上下文判定） |
| 4511 | `margin-bottom: 8px !important;` | 固定尺寸/位置（按上下文判定） |
| 4515 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-head { padding: 10px 16px; font-size: 11.5px; }` | 固定字号（注意宿主缩放） |
| 4516 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-head b { font-size: 14px; }` | 固定字号（注意宿主缩放） |
| 4517 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-bar { max-width: 140px; height: 5px; }` | 固定尺寸/位置（按上下文判定） |
| 4518 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-todo { padding: 6px 16px; font-size: 13.5px; }` | 固定字号（注意宿主缩放） |
| 4519 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-due { font-size: 10.5px; }` | 固定字号（注意宿主缩放） |
| 4520 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-sgroup { padding: 5px 16px 3px; }` | 间距/其他固定值 |
| 4521 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-sgroup-title { font-size: 13.5px; }` | 固定字号（注意宿主缩放） |
| 4522 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-sgroup-pct { font-size: 11.5px; }` | 固定字号（注意宿主缩放） |
| 4523 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-leaf { padding: 4px 0 4px 15px; font-size: 12px; }` | 固定字号（注意宿主缩放） |
| 4524 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-leaf-dot { width: 6px; height: 6px; flex-basis: 6px; }` | 固定尺寸/位置（按上下文判定） |
| 4525 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-wshead { padding: 8px 16px 4px; font-size: 12.5px; }` | 固定字号（注意宿主缩放） |
| 4526 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-more { padding: 3px 16px 9px; font-size: 11.5px; }` | 固定字号（注意宿主缩放） |
| 4527 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-mini { width: 30px; height: 30px; flex-basis: 30px; }` | 固定尺寸/位置（按上下文判定） |
| 4528 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-projects button { font-size: 12px; padding: 4px 10px; }` | 固定字号（注意宿主缩放） |
| 4530 | `width: calc(100% - 32px); min-height: 38px; margin: 7px 16px 11px; font-size: 12.5px;` | 固定字号（注意宿主缩放） |
| 4533 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-mini i { font-size: 9px; }` | 固定字号（注意宿主缩放） |
| 4534 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-todo.is-next .fairy-home-todo-text::before { font-size: 11px; }` | 固定字号（注意宿主缩放） |
| 4535 | `html[data-fairy-skin="on"]:not([data-fairy-compact]) .fairy-home-sgroup-bar { max-width: 140px; height: 5px; }` | 固定尺寸/位置（按上下文判定） |
| 4546 | `--fairy-row-h: 34px;` | 间距/其他固定值 |
| 4547 | `--fairy-row-gap: 12px;` | 间距/其他固定值 |
| 4548 | `--fairy-wing-pad-y: 12px;` | 间距/其他固定值 |
| 4549 | `--fairy-dock-min: 150px;` | 间距/其他固定值 |
| 4552 | `max-height: 38vh; max-height: 38dvh;` | 固定尺寸/位置（按上下文判定） |
| 4559 | `html[data-fairy-skin="on"] .fairy-home-cal { display: flex; flex-direction: column; gap: 10px; padding: 8px 0 3px; }` | 间距/其他固定值 |
| 4560 | `html[data-fairy-skin="on"] .fairy-home-cal-day { border-left: 3px solid var(--fairy-line-2); margin: 0 12px; }` | 固定尺寸/位置（按上下文判定） |
| 4562 | `display: flex; align-items: center; gap: 8px; padding: 3px 8px 4px;` | 间距/其他固定值 |
| 4576 | `html[data-fairy-skin="on"] .fairy-home-cal-day .fairy-home-todos { padding-top: 3px; }` | 固定尺寸/位置（按上下文判定） |
| 4586 | `height: calc(22px + var(--dsh-content-font-delta, 0px));` | 固定尺寸/位置（按上下文判定） |
| 4587 | `padding: 0 8px;` | 间距/其他固定值 |
| 4589 | `border-radius: 999px;` | 边框/圆角常量（合理） |
| 4613 | `box-sizing: border-box; width: 100%; min-width: 0; display: flex; flex-direction: column; gap: 14px;` | 固定尺寸/位置（按上下文判定） |
| 4614 | `padding: 18px 26px 24px; max-width: 1120px; margin: 0 auto;` | 固定尺寸/位置（按上下文判定） |
| 4621 | `height: flex-shrink squeezed the sync box to a 2px sliver at the bottom. */` | 固定尺寸/位置（按上下文判定） |
| 4623 | `html[data-fairy-skin="on"] .fairy-ag-head { display: flex; align-items: flex-end; gap: 12px; }` | 间距/其他固定值 |
| 4625 | `html[data-fairy-skin="on"] .fairy-ag-title h1 { margin: 0; font: 650 22px var(--fairy-sans); letter-spacing: -.01em; }` | 间距/其他固定值 |
| 4626 | `html[data-fairy-skin="on"] .fairy-ag-title span { display: block; margin-top: 4px; color: var(--fairy-text-3); font: 400 11.5px var(--fairy-mono); }` | 固定尺寸/位置（按上下文判定） |
| 4627 | `html[data-fairy-skin="on"] .fairy-ag-new { flex: 0 0 auto; white-space: nowrap; margin-left: auto; height: 30px; padding: 0 12px; border-radius: 8px; border: 0; background: linear-gradient(180deg, #63d6ef, #22a8dd); colo` | 固定尺寸/位置（按上下文判定） |
| 4628 | `html[data-fairy-skin="on"] .fairy-ag-year { border: 1px solid var(--fairy-line-2); border-radius: 11px; padding: 9px 12px 8px; background: rgba(90, 208, 255, .025); }` | 间距/其他固定值 |
| 4630 | `html[data-fairy-skin="on"] .fairy-ag-month { padding: 0 6px; border-left: 1px solid var(--fairy-line-2); min-width: 0; }` | 固定尺寸/位置（按上下文判定） |
| 4632 | `html[data-fairy-skin="on"] .fairy-ag-mlabel { display: flex; align-items: baseline; gap: 4px; font: 400 10px var(--fairy-sans); color: var(--fairy-text-3); }` | 间距/其他固定值 |
| 4634 | `html[data-fairy-skin="on"] .fairy-ag-mlabel i { font-style: normal; margin-left: auto; font: 400 9.5px var(--fairy-mono); color: var(--fairy-text-3); }` | 固定尺寸/位置（按上下文判定） |
| 4635 | `html[data-fairy-skin="on"] .fairy-ag-bars { display: flex; align-items: flex-end; gap: 1px; height: 22px; margin-top: 4px; }` | 固定尺寸/位置（按上下文判定） |
| 4636 | `html[data-fairy-skin="on"] .fairy-ag-bars s { flex: 1; min-width: 0; height: 22%; border-radius: 1px; background: rgba(110, 205, 255, .16); }` | 固定尺寸/位置（按上下文判定） |
| 4640 | `html[data-fairy-skin="on"] .fairy-ag-month.is-now { background: linear-gradient(180deg, rgba(34, 168, 221, .12), transparent); border-radius: 6px; }` | 边框/圆角常量（合理） |
| 4642 | `html[data-fairy-skin="on"] .fairy-ag-addstream { height: 22px; padding: 0 8px; border-radius: 6px; border: 1px dashed var(--fairy-line-2); background: none; color: var(--fairy-text-3); font: 400 11px var(--fairy-sans); c` | 固定尺寸/位置（按上下文判定） |
| 4643 | `html[data-fairy-skin="on"] .fairy-ag-newstream { display: flex; gap: 4px; }` | 间距/其他固定值 |
| 4644 | `html[data-fairy-skin="on"] .fairy-ag-newstream input { width: 96px; height: 22px; padding: 0 6px; border-radius: 6px; border: 1px solid var(--fairy-line); background: var(--fairy-bar-well); color: var(--fairy-text); font` | 固定尺寸/位置（按上下文判定） |
| 4645 | `html[data-fairy-skin="on"] .fairy-ag-newstream button { height: 22px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--fairy-line); background: var(--fairy-wing-fill); color: var(--fairy-text); font: 400 11px ` | 固定尺寸/位置（按上下文判定） |
| 4646 | `html[data-fairy-skin="on"] .fairy-ag-filters { display: flex; gap: 6px; flex-wrap: wrap; }` | 间距/其他固定值 |
| 4647 | `html[data-fairy-skin="on"] .fairy-ag-filters button { height: 26px; padding: 0 10px; border-radius: 7px; border: 1px solid var(--fairy-line-2); background: none; color: var(--fairy-text-3); font: 400 11.5px var(--fairy-s` | 固定尺寸/位置（按上下文判定） |
| 4650 | `html[data-fairy-skin="on"] .fairy-ag-day { display: grid; grid-template-columns: 108px minmax(0, 1fr); gap: 14px; padding: 12px 0; border-top: 1px solid var(--fairy-line-2); }` | 固定尺寸/位置（按上下文判定） |
| 4653 | `html[data-fairy-skin="on"] .fairy-ag-date span { display: block; margin-top: 4px; font: 400 11px var(--fairy-sans); color: var(--fairy-text-3); }` | 固定尺寸/位置（按上下文判定） |
| 4654 | `html[data-fairy-skin="on"] .fairy-ag-date i { display: inline-block; margin-top: 6px; font-style: normal; font: 400 9.5px var(--fairy-sans); color: var(--fairy-text-3); border: 1px solid var(--fairy-line-2); border-radiu` | 固定尺寸/位置（按上下文判定） |
| 4655 | `html[data-fairy-skin="on"] .fairy-ag-lanes { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; min-width: 0; }` | 固定尺寸/位置（按上下文判定） |
| 4656 | `html[data-fairy-skin="on"] .fairy-ag-lanes.is-dual { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }` | 间距/其他固定值 |
| 4657 | `html[data-fairy-skin="on"] .fairy-ag-lanes.is-dual .fairy-ag-lane.is-project { padding-left: 16px; border-left: 1px solid var(--fairy-line-2); }` | 固定尺寸/位置（按上下文判定） |
| 4658 | `html[data-fairy-skin="on"] .fairy-ag-row { display: flex; align-items: center; gap: 8px; padding: 5px 6px; border-radius: 7px; min-height: 30px; }` | 固定尺寸/位置（按上下文判定） |
| 4661 | `html[data-fairy-skin="on"] .fairy-ag-row input { width: 15px; height: 15px; accent-color: var(--fairy-brand); }` | 固定尺寸/位置（按上下文判定） |
| 4662 | `html[data-fairy-skin="on"] .fairy-ag-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 400 13px var(--fairy-sans); color: var(--fairy-text-2); }` | 固定尺寸/位置（按上下文判定） |
| 4665 | `html[data-fairy-skin="on"] .fairy-ag-del { border: 0; background: none; color: var(--fairy-text-3); font-size: 14px; cursor: pointer; opacity: 0; padding: 0 4px; }` | 固定字号（注意宿主缩放） |
| 4673 | `border: 1px solid var(--fairy-line-2); border-radius: 11px; background: rgba(90, 208, 255, .02);` | 边框/圆角常量（合理） |
| 4677 | `display: flex; align-items: center; gap: 8px; min-height: 38px; padding: 0 12px;` | 固定尺寸/位置（按上下文判定） |
| 4695 | `margin-left: auto; font-style: normal; color: var(--fairy-text-3); font-size: 10.5px;` | 固定字号（注意宿主缩放） |
| 4698 | `html[data-fairy-skin="on"] .fairy-ag-year-box .fairy-ag-year { border: 0; border-radius: 0; background: none; padding: 9px 12px 10px; }` | 间距/其他固定值 |
| 4700 | `margin-top: 12px; border-top: 1px dashed var(--fairy-line-2); padding-top: 2px;` | 固定尺寸/位置（按上下文判定） |
| 4702 | `html[data-fairy-skin="on"] .fairy-ag-history-body { padding-top: 2px; }` | 固定尺寸/位置（按上下文判定） |
| 4705 | `flex: 0 0 auto; padding: 0 5px; border: 1px solid var(--fairy-line-2); border-radius: 4px;` | 间距/其他固定值 |
| 4710 | `html[data-fairy-skin="on"] .fairy-ag-history &gt; summary { min-height: 44px; }` | 触控尺寸（合理） |
| 4714 | `html[data-fairy-skin="on"] .fairy-ag-history &gt; summary { min-height: 44px; }` | 触控尺寸（合理） |
| 4717 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-history &gt; summary { min-height: 44px; }` | 触控尺寸（合理） |
| 4718 | `html[data-fairy-skin="on"] .fairy-ag-empty { padding: 20px 2px; color: var(--fairy-text-3); font: 400 12px var(--fairy-sans); }` | 间距/其他固定值 |
| 4719 | `html[data-fairy-skin="on"] .fairy-ag .fairy-todos-syncbox { margin-top: 8px; }` | 固定尺寸/位置（按上下文判定） |
| 4721 | `html[data-fairy-skin="on"] .fairy-ag { padding: 14px 14px 20px; gap: 12px; }` | 间距/其他固定值 |
| 4722 | `html[data-fairy-skin="on"] .fairy-ag-head { align-items: flex-start; gap: 10px; }` | 间距/其他固定值 |
| 4724 | `html[data-fairy-skin="on"] .fairy-ag-day { grid-template-columns: 1fr; gap: 6px; }` | 间距/其他固定值 |
| 4725 | `html[data-fairy-skin="on"] .fairy-ag-date { display: flex; align-items: baseline; gap: 8px; }` | 间距/其他固定值 |
| 4728 | `html[data-fairy-skin="on"] .fairy-ag-lanes.is-dual .fairy-ag-lane.is-project { padding-left: 0; border-left: 0; border-top: 1px solid var(--fairy-line-2); padding-top: 8px; }` | 固定尺寸/位置（按上下文判定） |
| 4729 | `html[data-fairy-skin="on"] .fairy-ag-row { min-height: 44px; }` | 触控尺寸（合理） |
| 4730 | `html[data-fairy-skin="on"] .fairy-ag-del { opacity: 1; width: 44px; height: 44px; font-size: 20px; }` | 触控尺寸（合理） |
| 4732 | `html[data-fairy-skin="on"] .fairy-ag-filters { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }` | 间距/其他固定值 |
| 4733 | `html[data-fairy-skin="on"] .fairy-ag-filters button { height: 44px; padding: 0 4px; }` | 触控尺寸（合理） |
| 4738 | `html[data-fairy-skin="on"] .fairy-ag-newstream button { min-height: 44px; }` | 触控尺寸（合理） |
| 4739 | `html[data-fairy-skin="on"] .fairy-ag-newstream input { min-height: 44px; width: 100%; font-size: 16px; }` | 触控尺寸（合理） |
| 4740 | `html[data-fairy-skin="on"] .fairy-ag-month { padding: 0 4px; }` | 间距/其他固定值 |
| 4745 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag { padding: 14px 14px 20px; gap: 12px; }` | 间距/其他固定值 |
| 4746 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-head { align-items: flex-start; gap: 10px; }` | 间距/其他固定值 |
| 4748 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-day { grid-template-columns: 1fr; gap: 6px; }` | 间距/其他固定值 |
| 4749 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-date { display: flex; align-items: baseline; gap: 8px; }` | 间距/其他固定值 |
| 4754 | `padding-left: 0; border-left: 0; border-top: 1px solid var(--fairy-line-2); padding-top: 8px;` | 固定尺寸/位置（按上下文判定） |
| 4758 | `display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px;` | 间距/其他固定值 |
| 4760 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-filters button { height: 44px; padding: 0 4px; }` | 触控尺寸（合理） |
| 4761 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-month { padding: 0 4px; }` | 间距/其他固定值 |
| 4770 | `width: calc(100% - 20px) !important; margin: 2px auto 0 !important; transform: none !important;` | 固定尺寸/位置（按上下文判定） |
| 4773 | `max-height: calc(100dvh - 300px); overflow-y: auto;` | 固定尺寸/位置（按上下文判定） |
| 4780 | `html[data-fairy-skin="on"][data-fairy-compact] .fairy-hero-eye { width: 112px !important; height: 112px !important; }` | 固定尺寸/位置（按上下文判定） |
| 4782 | `font-size: 19px !important; line-height: 1.45 !important; margin-top: 16px !important; padding: 0 8px;` | 固定字号（注意宿主缩放） |
| 4785 | `font-size: var(--fairy-fs-micro) !important; margin-top: 8px !important;` | 固定字号（注意宿主缩放） |
| 4791 | `width: auto !important; margin: 0 8px 4px !important;` | 固定尺寸/位置（按上下文判定） |
| 4804 | `gap: 6px !important; align-items: center !important; background: none !important;` | 间距/其他固定值 |
| 4810 | `gap: 8px !important; width: auto !important; padding: 0 8px 6px !important;` | 固定尺寸/位置（按上下文判定） |
| 4815 | `gap: 6px !important; height: 28px !important; flex: 0 0 auto !important;` | 固定尺寸/位置（按上下文判定） |
| 4816 | `min-width: 44px !important; overflow: hidden !important;` | 触控尺寸（合理） |
| 4828 | `html[data-fairy-skin="on"] .fairy-ag-projs { display: flex; flex-direction: column; gap: 10px; }` | 间距/其他固定值 |
| 4830 | `display: flex; align-items: baseline; gap: 8px; padding: 2px 0 0;` | 间距/其他固定值 |
| 4838 | `border: 1px solid var(--fairy-line-2); border-radius: 11px;` | 边框/圆角常量（合理） |
| 4843 | `display: flex; align-items: center; gap: 8px; padding: 6px 10px;` | 间距/其他固定值 |
| 4846 | `display: flex; align-items: center; gap: 7px; min-height: 34px; padding: 0;` | 固定尺寸/位置（按上下文判定） |
| 4848 | `font: 600 13px var(--fairy-sans); text-align: left; min-width: 0;` | 固定尺寸/位置（按上下文判定） |
| 4859 | `flex: 0 0 auto; font: 400 10.5px var(--fairy-mono); color: var(--fairy-text-3);` | 间距/其他固定值 |
| 4862 | `flex: 0 1 120px; min-width: 32px; height: 3px; border-radius: 2px;` | 固定尺寸/位置（按上下文判定） |
| 4867 | `flex: 0 0 auto; font: 400 11px var(--fairy-sans); color: var(--fairy-text-3);` | 间距/其他固定值 |
| 4872 | `display: flex; flex-direction: column; gap: 7px; padding: 0 10px 9px;` | 间距/其他固定值 |
| 4874 | `html[data-fairy-skin="on"] .fairy-ag-sgroup { display: flex; flex-direction: column; gap: 1px; min-width: 0; }` | 固定尺寸/位置（按上下文判定） |
| 4876 | `display: flex; align-items: center; gap: 6px; padding: 2px 2px 1px;` | 间距/其他固定值 |
| 4883 | `width: 6px; height: 6px; border-radius: 2px; background: var(--fairy-brand);` | 固定尺寸/位置（按上下文判定） |
| 4890 | `margin-left: 2px; width: 24px; height: 24px; padding: 0;` | 固定尺寸/位置（按上下文判定） |
| 4891 | `border: 1px dashed var(--fairy-line-2); border-radius: 6px;` | 边框/圆角常量（合理） |
| 4897 | `flex: 0 0 auto; display: inline-flex; align-items: center; height: 18px; padding: 0 5px;` | 固定尺寸/位置（按上下文判定） |
| 4898 | `border: 1px solid var(--fairy-line-2); border-radius: 5px;` | 边框/圆角常量（合理） |
| 4906 | `flex: 0 0 auto; padding: 0 4px; border-radius: 4px;` | 间距/其他固定值 |
| 4910 | `html[data-fairy-skin="on"] .fairy-ag-projdones { padding: 2px 0 0; }` | 间距/其他固定值 |
| 4912 | `min-height: 28px; display: flex; align-items: center; gap: 6px;` | 固定尺寸/位置（按上下文判定） |
| 4919 | `html[data-fairy-skin="on"] .fairy-ag-quick { display: flex; gap: 6px; padding: 3px 0 5px; }` | 间距/其他固定值 |
| 4921 | `flex: 1; min-width: 0; height: 32px; padding: 0 9px;` | 固定尺寸/位置（按上下文判定） |
| 4922 | `border: 1px solid var(--fairy-line); border-radius: 7px;` | 边框/圆角常量（合理） |
| 4927 | `flex: 0 0 auto; height: 32px; padding: 0 11px; border-radius: 7px;` | 固定尺寸/位置（按上下文判定） |
| 4931 | `html[data-fairy-skin="on"] .fairy-ag-reminders { display: flex; flex-direction: column; gap: 6px; }` | 间距/其他固定值 |
| 4933 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-projhead { flex-wrap: wrap; row-gap: 6px; }` | 间距/其他固定值 |
| 4934 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-projname { flex: 1 1 auto; min-height: 44px; }` | 触控尺寸（合理） |
| 4935 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-projbar { order: 0; flex: 0 0 72px; }` | 间距/其他固定值 |
| 4940 | `flex: 1 1 46%; min-width: 44px; min-height: 44px;` | 触控尺寸（合理） |
| 4943 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-sadd { width: 44px; height: 44px; }` | 触控尺寸（合理） |
| 4944 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-projdones &gt; summary { min-height: 44px; }` | 触控尺寸（合理） |
| 4946 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-quick button { height: 44px; font-size: 16px; }` | 触控尺寸（合理） |
| 4947 | `html[data-fairy-compact][data-fairy-skin="on"] .fairy-ag-due { height: 20px; font-size: 11px; }` | 固定字号（注意宿主缩放） |
| 4949 | `flex: 0 0 auto; font: 400 10.5px var(--fairy-mono); color: var(--fairy-text-3);` | 间距/其他固定值 |
| 4950 | `padding: 0 4px; border-radius: 4px; background: var(--fairy-bar-well);` | 间距/其他固定值 |

## 附录 B：JS 内联尺寸/坐标索引（自动生成）

> 扫描 `src/client/parts/*.js` 中包含 `px` 或固定尺寸/坐标常量的行；`px` 字符串较多，完整列出几何相关行。

| 文件:行 | 源码（截断 220 字符） | 备注 |
| --- | --- | --- |
| `10-shell.js:575` | `fixedRows.length ? h('div', { className: 'fairy-set-group-title', style: { marginTop: '10px' } }, '固定入口') : null,` | 内联尺寸/坐标 |
| `10-shell.js:608` | `? { display: 'flex', flex: '1 1 200px', flexDirection: 'column', gap: '3px', minWidth: 0 }` | 内联尺寸/坐标 |
| `10-shell.js:611` | `h('b', { style: standalone ? { fontSize: '15px', fontWeight: 600 } : undefined }, 'Fairy'),` | 内联尺寸/坐标 |
| `10-shell.js:612` | `h('span', { style: standalone ? { fontSize: '12px', lineHeight: 1.5, opacity: .75 } : undefined },` | 内联尺寸/坐标 |
| `10-shell.js:622` | `minWidth: '52px', height: '28px', padding: '0 12px', cursor: busy ? 'default' : 'pointer',` | 内联尺寸/坐标 |
| `10-shell.js:623` | `border: '1px solid rgba(90,208,255,.5)', borderRadius: '8px',` | 内联尺寸/坐标 |
| `10-shell.js:631` | `style: standalone ? { display: 'flex', alignItems: 'center', gap: '12px', padding: '14px 16px' } : undefined,` | 内联尺寸/坐标 |
| `30-map.js:433` | `area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';` | 内联尺寸/坐标 |
| `40-apply.js:967` | `font: token('--fairy-chip-font', '11px'),` | 内联尺寸/坐标 |

## 附录 C：`@media` / `@container` / `@supports` 全量索引（自动生成）

| 起始行 | 条件 | 行数 | 含布局属性 | 含效果属性 |
| --- | --- | --- | --- | --- |
| 748 | `@media (min-width: 721px) {` | 5 | 是 | 否 |
| 1213 | `@media (pointer: coarse) {` | 22 | 是 | 否 |
| 1235 | `@media (max-width: 1180px) {` | 3 | 是 | 否 |
| 1238 | `@media (max-width: 940px) {` | 5 | 是 | 否 |
| 1243 | `@media (max-width: 720px) {` | 8 | 是 | 否 |
| 1292 | `@media (prefers-reduced-motion: reduce) {` | 7 | 是 | 是 |
| 1423 | `@media (max-width: 720px) {` | 4 | 是 | 否 |
| 1428 | `@media (pointer: coarse) and (min-width: 721px) {` | 2 | 是 | 否 |
| 1463 | `@media (pointer: coarse) and (min-width: 721px) {` | 25 | 是 | 否 |
| 1735 | `@media (max-width: 720px) {` | 17 | 是 | 否 |
| 1903 | `@media (min-width: 721px) {` | 10 | 是 | 否 |
| 1927 | `@media (max-width: 720px) {` | 5 | 是 | 否 |
| 1937 | `@media (max-width: 720px) {` | 4 | 是 | 否 |
| 1954 | `@media (max-width: 720px), (pointer: coarse) {` | 3 | 是 | 否 |
| 2016 | `@media (pointer: coarse) and (min-width: 721px) {` | 9 | 是 | 否 |
| 2025 | `@media (pointer: coarse) and (min-width: 721px) {` | 5 | 是 | 否 |
| 2097 | `@media (min-width: 721px) {` | 6 | 是 | 否 |
| 2107 | `@media (pointer: coarse) {` | 3 | 是 | 否 |
| 2137 | `@media (min-width: 721px) {` | 17 | 是 | 否 |
| 2181 | `@media (pointer: coarse) {` | 3 | 是 | 否 |
| 2229 | `@media (min-width: 721px) {` | 13 | 是 | 否 |
| 2311 | `@media (min-width: 721px) {` | 3 | 是 | 是 |
| 2392 | `@media (max-width: 720px) {` | 7 | 是 | 否 |
| 2499 | `@media (pointer: coarse) and (min-width: 721px) {` | 8 | 是 | 否 |
| 2509 | `@media (min-width: 721px) and (max-width: 1400px) {` | 4 | 是 | 否 |
| 2519 | `@media (min-width: 721px) and (max-width: 1400px), (min-width: 721px) and (min-height: 1000px) {` | 4 | 是 | 否 |
| 2601 | `@media (min-width: 601px) {` | 4 | 是 | 否 |
| 2708 | `@media (pointer: coarse), (hover: none) {` | 5 | 是 | 否 |
| 2737 | `@media (pointer: coarse) and (min-width: 721px) {` | 12 | 是 | 否 |
| 2799 | `@media (min-width: 601px) {` | 3 | 是 | 否 |
| 3015 | `@media (min-width: 601px) {` | 10 | 是 | 否 |
| 3145 | `@media (min-width: 601px) {` | 7 | 是 | 否 |
| 3164 | `@media (min-width: 1000px) {` | 6 | 是 | 否 |
| 3184 | `@media (min-width: 1000px) {` | 6 | 是 | 否 |
| 3197 | `@media (pointer: coarse) and (min-width: 721px) {` | 10 | 是 | 否 |
| 3232 | `@media (min-width: 601px) and (max-width: 999px) {` | 13 | 是 | 否 |
| 3248 | `@media (min-width: 601px) and (max-width: 999px) {` | 5 | 是 | 否 |
| 3781 | `@media (max-width: 900px) {` | 11 | 是 | 否 |
| 3801 | `@media (pointer: coarse) {` | 11 | 是 | 否 |
| 3950 | `@media (max-height: 560px) {` | 9 | 是 | 否 |
| 4052 | `@media (max-width: 720px) {` | 14 | 是 | 否 |
| 4183 | `@media (pointer: coarse) {` | 4 | 是 | 否 |
| 4273 | `@media (prefers-reduced-motion: reduce) {` | 3 | 否 | 是 |
| 4435 | `@media (min-width: 821px) {` | 7 | 是 | 否 |
| 4465 | `@media (min-width: 821px) {` | 16 | 是 | 否 |
| 4507 | `@media (min-width: 821px) and (pointer: fine) {` | 7 | 是 | 否 |
| 4514 | `@media (min-width: 821px) {` | 23 | 是 | 否 |
| 4544 | `@media (min-width: 821px) and (pointer: fine) {` | 11 | 是 | 否 |
| 4708 | `@media (pointer: coarse) {` | 4 | 是 | 否 |
| 4712 | `@media (max-width: 760px) {` | 4 | 是 | 否 |
| 4720 | `@media (max-width: 760px) {` | 23 | 是 | 否 |
| 2400 | `@container (max-width: 860px) {` | 5 | 是 | 否 |
| 2405 | `@container (max-width: 760px) {` | 14 | 是 | 否 |
| 2419 | `@container (max-width: 660px) {` | 13 | 是 | 否 |
| 2432 | `@container (max-width: 560px) {` | 27 | 是 | 否 |
| 2459 | `@container (max-width: 450px) {` | 24 | 是 | 否 |
| 2483 | `@container (max-width: 360px) {` | 13 | 是 | 否 |
| 4146 | `@container (max-width: 668px) {` | 6 | 是 | 否 |
| 307 | `@supports (-moz-appearance: none) {` | 3 | 否 | 否 |

## 附录 D：宿主风格哈希类名核对（自动生成）

> 从 `src/client/skin.css` 与 `src/client/parts/*.js` 提取 `family_local` 风格 token（JS 仅保留含小写字母、非全大写的哈希候选，排除 `MODE_ICON`/`SEND_SVG` 等常量），并与 `lib/shared/host-classes.js::HOST_CLASS_FAMILIES` 比对。`EJGP6G`/`V1MMBW` 属于 `vendor/genui/lib/client.js` 自带哈希，不列入宿主映射缺失。

| 家族 | 出现位置（前 3 处） | 是否已登记 |
| --- | --- | --- |
| `_7KE1Ra` | 40-apply.js:3940 | 否（A-02） |
| `EJGP6G` | skin.css:3512, skin.css:3520, skin.css:3529 | 否（vendored GenUI，非宿主，不计入 A-02） |
| `JObwrW` | skin.css:1136, skin.css:1137, 40-apply.js:3482 | 否（A-02） |
| `KE1Ra` | skin.css:1770 | 否（A-02） |
| `lXshSW` | skin.css:1140, skin.css:1145, skin.css:1146 | 否（A-02） |
| `V1MMBW` | skin.css:3520, skin.css:3529, skin.css:3534 | 否（vendored GenUI，非宿主，不计入 A-02） |
| `yHnPSG` | skin.css:431, skin.css:432, skin.css:433 | 否（A-02） |

> 说明：`EJGP6G` / `V1MMBW` 是 vendored GenUI 的 vendor 哈希；宿主类名核对仅针对宿主构建，需按 A-02 从 Desktop 抓取替代前缀后补表。
