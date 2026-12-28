# 皮肤模块性能审计报告（冗余计算专项）

> 对象：/home/ubuntu/dsh-work/dsh-fairy-skin，main 分支基线 600bbbd（基线构建与 node tools/verify.mjs 已确认通过）。
> 角色：性能审计子代理（冗余计算专项）；tree=tree-9cf240e6aec7f4cd，task=audit-perf。
> 约束：未修改源码、构建产物、测试、vendor；未 commit/push；本文件为唯一写入。
> 结论：共 26 个问题（P0 0 / P1 1 / P2 13 / P3 12）；文末为“建议立即落地清单”与“待补”。
> 历史快照：基线 0.4.1（600bbbd）；落地状态见 [README.md](README.md)，行号与状态不代表当前 HEAD。

## 覆盖范围与方法

逐文件通读：src/client/parts/00-core.js、10-shell.js、20-home.js、30-map.js、35-diagram-interactive.js、40-apply.js；lib/home.js、lib/list-accel.js、lib/index.js、lib/shared/*、lib/map-engine/**（含 clients/cache.js、clients/http.js）、lib/genui-bridge.js、lib/genui-host.js（装配/注入/路由热路径）、lib/feishu.js、lib/feishu-calendar.js、lib/session-open-accel.js、tools/patches/*、tools/build.mjs 相关补丁段、tools/parts.mjs；src/client/skin.css 按选择器成本、动画、过渡、:has、[class*=] 与效果分层定向通读；核对 lib/maplibre.js、lib/client.genui.js 的构建来源与 vendor/session-manager 的复制方式。

方法：源码通读 + 调用链/触发条件（循环、事件监听、observer、rAF、定时器、请求路径、同步循环）+ 现有性能测试断言对齐（tools/test-shell-performance.mjs、test-home-performance.mjs、test-list-accel.mjs 等）。位置均为真实存在的 file:line 区间。

---

## P0 / P1

### P-01 [P1] 侧栏地图查询/路线路由每次请求新建客户端，TTL 缓存与限速器被丢弃

- **位置**：lib/index.js:919-1046（搜索 lib/index.js:934-937、964-966；路线 lib/index.js:979-982、1041-1043）；客户端构造 lib/map-engine/clients/index.js:42-68；缓存/限速 lib/map-engine/clients/amap.js:143-151、lib/map-engine/clients/cache.js:28-76；dispose 清缓存 lib/map-engine/clients/amap.js:405-409；浏览器触发 src/client/parts/30-map.js:843-875（搜索）、877-908（规划路线）。
- **问题**：/fairy-skin/map-search 与 /fairy-skin/map-route 每次 HTTP 请求都 createMapClients(await readMapConfig(ctx))，并在 finally 里 clients.dispose()。AmapClient/TencentClient 构造器每次新建 RateLimiter 与 TtlCache（geo 24h / route 1h / poi 1h），dispose 又清空缓存。同一地点重复搜索、同一站点对重复规划永远不命中缓存，每次重新请求上游（消耗付费配额）；跨请求 QPS 限速状态也归零。
- **证据**（lib/index.js:934-937、964-966）：
```js
let clients;
try {
  clients = createMapClients(await readMapConfig(ctx));
  ...
} finally {
  clients?.dispose();
}
```
  lib/map-engine/clients/index.js:47-52 每次 new AmapClient/new TencentClient；amap.js:147-150 构造器内 new RateLimiter/new TtlCache；amap.js:158-165 命中缓存直接返回；amap.js:405-409 dispose 清空 geoCache/routeCache/poiCache。lib/map-engine/index.js:28-30 的常驻地图引擎复用同一 createMapClients 结果，说明缓存本意是跨调用复用。
- **修复方案**：模块级复用客户端，配置/凭据变更时重建：
```js
let lookupClients = null;
let lookupClientsKey = '';
let lookupDisposed = false;
let mapLookupEpoch = 0;
function closeLookupClients() { try { lookupClients?.dispose(); } catch (e) {} lookupClients = null; lookupClientsKey = ''; }
async function lookupClientsFor(ctx) {
  if (lookupDisposed) throw new Error('map lookup disposed');
  const config = await readMapConfig(ctx);
  const key = [config.provider, config.timeoutMs, config.maxQps, config.amapKey ? 1 : 0, config.tencentKey ? 1 : 0, mapLookupEpoch].join('|');
  if (lookupClients && lookupClientsKey === key) return lookupClients;
  closeLookupClients();
  lookupClients = createMapClients(config);
  lookupClientsKey = key;
  return lookupClients;
}
```
  /map-search 与 /map-route 改为 const clients = await lookupClientsFor(ctx)，删除 finally 的 clients?.dispose()；在 reloadFairyMapEngine 的包装处（lib/index.js:1103-1106）与凭据写入路径递增 mapLookupEpoch 并 closeLookupClients；installMapLookup 内注册 ctx.effect teardown（lookupDisposed=true; closeLookupClients()）。凭据内容不进 key，仅用是否存在 + epoch 失效。
- **行为不变性论证**：首次请求构造参数、provider 选择、timeout、maxQps 完全相同；重复请求命中 TtlCache 时返回该 provider 此前归一化结果（amap.js:232/258/281/298/331/340、tencent.js:149/183 的缓存键与路由入参一一对应）。TTL 内响应体一致；限速器恢复跨请求排队只减少超配额报错与上游调用，单请求内仍按原顺序 await，返回结构未变。
- **验证步骤**：node tools/test-map-page.mjs、test-map-engine.mjs、test-map-skill.mjs、node tools/verify.mjs。新增 mock fetch 计数：连续两次相同 /fairy-skin/map-search?q=... 只发生 1 次上游 fetch；修改 map-provider/timeoutMs/maxQps 或 Key 后重新请求；/map-route 重复同一 stops 同理。若 test-map-page.mjs 以 fetch 桩断言每次调用次数，需同步核对缓存命中会减少桩调用。

---

## P2

### P-02 [P2] runValues 每次值同步重复执行文档级查询与页面扫描

- **位置**：src/client/parts/40-apply.js:4245-4306（runValues）、4173-4208（attachObservers 每次 3 次 q(...)）、3877-3982（syncComposerValues）、1012-1014（workspaceTrigger 两次 document.querySelector）、3423-3434（readWorkspaceName 4 次查询）、4549-4552（ensureSettingsBack 查询）、4211-4241（syncEye 全文档扫描 phase 节点）、3986-3990（syncPluginChrome）。
- **问题**：queueValues()（4308-4315）把 runValues 合帧，但每次 runValues 仍：attachObservers() 每次查询 wtg9ga_root、mP3x-q_mainPanel、[data-composer-seat]（4174/4186/4197）；syncComposerValues() 每次 readWorkspaceName()（4 个选择器）、workspaceTrigger()（2 次查询，见 3889）、document.querySelectorAll(hostSelector('m2hUqa_seat')) 全量扫描并 filter（3901-3902）、header preset（3911）、permission（3924）、model 按钮/标签（3936-3937）、placeholder（3976）；syncEye() 在 hero 全文档扫描 [data-phase],[data-content-phase]（4219）；ensureSettingsBack() 查设置面板（4550-4552）。触发源含投影订阅（3566-3581）、MutationObserver 的 relevant 分支（4405-4408）、resize（4540-4545）、settings（4512-4515）。
- **证据**（40-apply.js:4173-4208）：
```js
const attachObservers = () => {
  const side = q(hostSelector('wtg9ga_root'));
  ...
  const center = q(hostSelector('mP3x-q_mainPanel'));
  ...
  const seat = q('[data-composer-seat]');
  ...
};
```
  runValues 在 4274 无条件调用 attachObservers；4282 syncComposerValues；4285 syncPluginChrome（有插件面板时内部两次全文档扫描，见 P-08）；4291 ensureSettingsBack。
- **修复方案**：（a）在 beginCardPass/endCardPass 维护 pass 级查询缓存，q() 对同一选择器/上下文在 pass 内只查一次；attachObservers 与 refreshChromeRoots（3638-3646）共用。（b）把稳定节点（workspace 标签、seats、header preset、permission、model、placeholder、输入框）缓存到闭包变量，以 composerLookupDirty/surfaceDirty/invalidateComposerCard() 及 isConnected 校验失效；文本与属性仍每次读取，不缓存值。（c）attachObservers 先检查已观察节点仍连接且等于目标，不相等才查询/重建，旧节点仍连接时保留 ResizeObserver。（d）syncEye、ensureSettingsBack 用 observer 标记的 dirty（surface/panel 结构变化）门控，静止时跳过。
- **行为不变性论证**：缓存读取在同一同步 pass 内，DOM 不会在同步 JS 中变化；跨 pass 复用节点以 isConnected + 结构 observer 失效为条件；所有值读取（textContent、aria-label、dataset）保持每次执行，标签/模式/权限/模型/占位文案更新时机不变；结构替换仍由 invalidateComposerCard()/composerLookupDirty 在观察器回调中置位，下一帧重新解析。dirty 位由同一个 surfaceDirty 与 shellChrome observer（4310/4405/4406）驱动。
- **验证步骤**：node tools/test-shell-performance.mjs（现有“一次 values pass 只解析一次可见 composer”“100 次输入/标签/消息 phase 不结构重建”断言保持通过；新增计数器断言一次 runValues 的 document.querySelector 调用次数下降）、test-composer-actions.mjs、test-menu-position.mjs、test-header-mobile.mjs、verify.mjs。

### P-03 [P2] values 每轮重复读取投影并 JSON.stringify 生成 reasoning 键

- **位置**：src/client/parts/40-apply.js:3459-3468（projectionValue）、3470-3488（readContextInfo 调用 3 次）、3503-3521（readTeamMode）、3525-3544（readReasoning，3543 构造 key）、3908-3916、3946-3955（每轮调用）。
- **问题**：每次 runValues 都会：readReasoning() 中 ctx.get('modelDirectories').directoryFor(sessionId)、store.getSnapshot()、遍历 groups/models、levels.filter 生成新数组、JSON.stringify(levels.map(...)) 生成 key；readTeamMode() 读 sessions.list 快照再 projectionValue('agentTeam')；readContext() 对 contextPressure/contextBreakdown/tokenUsage 各做一次 sessions.binding + faceOf().getSnapshot()。projectionValue 每次重新 ctx.get('sessions') 与 sessions.binding(sessionId)。其中推理 key 的 JSON.stringify 与 filter 是纯重复计算。
- **证据**（40-apply.js:3541-3543）：
```js
const levels = Array.isArray(model?.reasoning?.efforts) ? model.reasoning.efforts.filter((level) => typeof level.id === 'string') : [];
return { sessionId, current, levels, busy: ..., selectedId: ...,
  key: JSON.stringify(levels.map(({ id, name, description }) => [id, name, description])) };
```
  3946 每轮 inputs.syncReasoning(readReasoning())；3948 readTeamMode()；3955 readContext()。
- **修复方案**：（a）pass 级缓存 sessions = ctx.get('sessions') 与 binding(sessionId)（beginCardPass/endCardPass 清空），projectionValue 复用同一 binding 与 face；readContextInfo 三个 key 复用一次 sessions/binding。（b）readReasoning 保留上次 { levels, key }，先与上次 levels 逐项浅比较（id/name/description 与长度），未变返回上次 key 与上次数组，不再 JSON.stringify/filter；变化时才重建 key（字符串内容与旧算法一致）。（c）syncReasoning 只在 key 变化时重建 DOM（3042 已做），状态写入按 P-06 缓存优化。
- **行为不变性论证**：同一同步 pass 内 sessions 服务与 binding 不变，pass 级缓存等价于逐次读取；跨 pass 不缓存投影值，订阅触发 queueValues 仍在下一帧读到新值。key 只在 [id,name,description] 序列变化时改变，格式不变，thinkBar.dataset.levels 与重建条件不变；levels 相同则返回的旧数组内容与新 filter 结果一致（只读消费）。
- **验证步骤**：node tools/test-shell-performance.mjs（投影订阅与单次 values 断言）、verify.mjs；新增：同一 levels 连续 100 次 runValues 不触发 JSON.stringify/不重建 think 档位节点，切换模型后档位更新一次。

### P-04 [P2] 高度芯片 data-show/data-expanded 在每次 values/输入帧无条件重写

- **位置**：src/client/parts/40-apply.js:3373-3382（syncHeightAffordance）；调用点 3865-3875（syncComposerInput，由 3967 每轮 values 及 4317-4332 每次输入帧/视口帧调用）。
- **问题**：syncHeightAffordance 每次调用都执行 if (show) heightChip.setAttribute('data-show', '1'); else heightChip.removeAttribute('data-show');（3379），expanded 时也无条件 setAttribute('data-expanded', '1')（3380）。输入 ≥96 字（或 overflow）时 data-show 常驻 '1'，于是每次 values pass、每个输入 rAF 都对同属性写同值：产生 MutationRecord 并触发该元素样式失效，违背同文件 3855-3856 的写前比较约定；该元素还有 [data-show='1'] 入场动画（skin.css:2763）。
- **证据**（40-apply.js:3375-3381）：
```js
const heightChanged = syncFit(rawText || '');
const long = (rawText || '').length >= 96;
const overflow = card.getAttribute('data-fairy-overflow');
const show = long || overflow;
if (show) heightChip.setAttribute('data-show', '1'); else heightChip.removeAttribute('data-show');
if (expanded) heightChip.setAttribute('data-expanded', '1');
```
- **修复方案**：写前比较：
```js
const showNow = heightChip.getAttribute('data-show') === '1';
if (show !== showNow) { if (show) heightChip.setAttribute('data-show', '1'); else heightChip.removeAttribute('data-show'); }
if (expanded) { if (heightChip.getAttribute('data-expanded') !== '1') heightChip.setAttribute('data-expanded', '1'); }
else if (heightChip.hasAttribute('data-expanded')) heightChip.removeAttribute('data-expanded');
```
- **行为不变性论证**：写入条件从每次赋值改为值与现有属性不同才写，最终 data-show/data-expanded 取值与元素状态一致；show/expanded 计算与 syncFit 返回值未变；无属性时 removeAttribute 原实现同样为空操作。高度计算、grip 定位、overflow 属性路径不受影响。
- **验证步骤**：node tools/test-composer-actions.mjs、test-shell-performance.mjs、verify.mjs；建议新增：长文本（>96 字）连续 100 次 runValues/输入帧，用桩计数断言 .fairy-height-chip 无重复 setAttribute 或 data-show 仍为 '1'。

### P-05 [P2] 每次页面 pointerdown 都做 3 次全文档弹层查询

- **位置**：src/client/parts/40-apply.js:4569-4575（closeOnOutside 监听 pointerdown capture）、2280-2286（closeFairyPopovers）；同一事件还有 1171-1172 cancelPendingNativeMenu、395 markInteraction，但只有 closeFairyPopovers 做全文档查询。
- **问题**：closeOnOutside 在每次非弹层内 pointerdown 时都会调用 closeFairyPopovers()，即使当前没有任何 Fairy 弹层/菜单打开；closeFairyPopovers 无条件执行 3 次全文档 document.querySelectorAll 并遍历空 NodeList。全应用每次点击/触摸（消息、侧栏、地图、待办）都付此成本。
- **证据**（40-apply.js:2280-2286）：
```js
const closeFairyPopovers = () => {
  document.querySelectorAll('.fairy-model-pop[data-open], .fairy-ctx-pop[data-open], .fairy-mthink-pop[data-open]')
    .forEach((node) => node.removeAttribute('data-open'));
  document.querySelectorAll('.fairy-send-menu').forEach((node) => node.remove());
  document.querySelectorAll('.fairy-timer-pop').forEach((node) => node.remove());
  timerPop = null;
};
```
- **修复方案**：合并为一次扫描按节点种类分支（保持只移除 data-open 与直接删除两种语义）：
```js
const closeFairyPopovers = () => {
  const nodes = document.querySelectorAll('.fairy-model-pop[data-open], .fairy-ctx-pop[data-open], .fairy-mthink-pop[data-open], .fairy-send-menu, .fairy-timer-pop');
  for (const node of nodes) {
    if (node.matches('.fairy-send-menu, .fairy-timer-pop')) node.remove();
    else node.removeAttribute('data-open');
  }
  timerPop = null;
};
```
  进阶：openModelPop/openCtxPop/mobileThinkPop/openSendMenu/openTimerPop 打开时置模块级计数，closeOnOutside 判空返回（需覆盖所有打开/关闭路径，风险更高，可二期）。
- **行为不变性论证**：合并后选择器是原三个查询结果并集；发送菜单/定时弹层 remove()、三类弹层移除 data-open 的最终 DOM 状态与原实现一致；timerPop = null 保持无条件赋值。
- **验证步骤**：node tools/test-composer-actions.mjs、test-menu-position.mjs、verify.mjs；新增 test-shell-performance 用例：无弹层时 emit 100 次 pointerdown，querySelectorAll 次数从 300 降到 100（或标志位下为 0）。

### P-06 [P3] syncReasoning 每轮 values 重新查询 think 档位点并全量写属性

- **位置**：src/client/parts/40-apply.js:3038-3086（syncReasoning；3081-3085 每轮遍历 mobileThinkBtns 与 thinkBar.querySelectorAll('.fairy-think-dot')；3042-3067 在 key 变化时创建节点）。
- **问题**：每轮 values 都 querySelectorAll('.fairy-think-dot')（3085）逐点 setAttrIf，并遍历 mobileThinkBtns 每个 setAttrIf 两次（3081-3084）；档位集合不变时节点集合完全不变。setAttrIf 虽避免写入，但每轮仍付查询+遍历+getAttribute 成本。
- **修复方案**：同步缓存 let thinkDots = []；3042 的 key 变化分支创建 dot 时同步 thinkDots.push(dot)（或创建后一次性 Array.from(thinkBar.querySelectorAll('.fairy-think-dot'))）；3085 改遍历 thinkDots。可再记录 lastReasoningPaint = { selectedId, disabled, label, title }，未变时跳过 3081-3085 的循环。
- **行为不变性论证**：dots 创建/移除只发生在 thinkBar.dataset.levels !== key 分支（3042-3054），缓存数组与查询结果一致；data-on 等仍以 selectedId 为准，最终 DOM 相同。
- **验证步骤**：node tools/verify.mjs、test-shell-performance.mjs；新增断言：档位稳定时连续 100 次 values 的 .fairy-think-dot 查询/写入为 0，切换档位后 data-on 更新一次。

### P-07 [P3] 2s 心跳每拍都做 recall 流程/气泡 DOM 查询

- **位置**：src/client/parts/40-apply.js:4464-4505（heartbeat，4500 无条件 reconcileRecall()）、1694-1709（reconcileRecall 先查 recallBubbles() 再判空返回）、1633-1637（recallBubbles 内 flow.querySelectorAll('[data-pending-steering], [data-submission-echo]')）、1577-1583（recallFlow 做 closest/document.querySelector）。
- **问题**：无待撤回气泡时 heartbeat 每 2s 仍调用 reconcileRecall()：recallFlow() 经 composerCardNode()（pass 内已缓存）再执行 card.closest(...)、可能的 document.querySelector('[data-chat-flow]') 回退，然后 flow.querySelectorAll(...) 全量子树扫描。若存在 pending 气泡 DOM 还会进入 recallSessionBinding()/recallRowsOf()（sessions.binding、inbox face 读取）并对每个气泡 textContent 与匹配。
- **修复方案**：（a）缓存 recallFlow 元素及所属 composerCard/session，结构变化（invalidateComposerCard()、displayedSessionId 变化、queueStructure）时清空；命中缓存且 isConnected 时不再做 closest/document.querySelector。（b）维护 let recallHasBubbles = false，recallBubbles() 记录是否非空；心跳仅当 recallHasBubbles 或 inbox 订阅置 dirty 时才调 reconcileRecall()；inbox 订阅（3575-3578）与发送后短探测（1710-1720）仍负责首次/关闭更新，心跳回落时 recallHasBubbles=false 直接跳过。
- **行为不变性论证**：撤回按钮显隐由 inbox 订阅（3575-3578）、发送后探测（1717-1719）与心跳驱动；缓存 flow 在结构变化处失效并重新解析；recallHasBubbles 为 false 表示上次 reconcile 已确认无 pending 气泡，新气泡由发送钩子/queueRecallProbe 或 inbox 订阅再次触发（1710-1720、3575-3578）。
- **验证步骤**：node tools/verify.mjs、test-composer-actions.mjs；补充固定时钟测试：无 pending 气泡时 100 次 heartbeat 的 querySelectorAll 计数明显下降，发送后 180/450/900/1500ms 探测仍能挂上/移除撤回按钮。

### P-08 [P2] 插件显隐扫描在侧栏 observer 与每次 values 中重复全文档查询

- **位置**：src/client/parts/10-shell.js:526-544（FairyPluginVisibility 的 MutationObserver 与 refresh）、517-524（readPluginRows）、243-250（panelLabel/panelRows/panelLabels）、252-273（applyPluginVisibility）、258-259/266-267（逐行 hasHostClass/closest/querySelector(hostSelector(...))）；src/client/parts/40-apply.js:3986-3990（syncPluginChrome）、4285（每轮 runValues 调用）。
- **问题**：（1）FairyPluginVisibility 挂载时若侧栏未出现，root 取 document.body 并一直观察整个 body；侧栏出现后不改挂。只要回调中任一 record 的 target 在侧栏根内（538-539 的 record.target.closest?.(hostSelector('wtg9ga_root')) 为真），就 refresh() → readPluginRows() → panelLabels() → document.querySelectorAll(PANEL_ROWS) + 每行属性/文本正则归一 + setRows(prev.join('|') === next.join('|') ? prev : next)。侧栏内部任何会话/工作区/aria-label 变动都触发全量重扫。（2）runValues 每轮调用 syncPluginChrome()：先查 panelTitle/panelRow，有插件面板时 rememberPluginRows()（默认 panelLabels()）与 applyPluginVisibility()（再 panelRows()，逐行 panelLabel + hostSelector + closest/querySelector），一次 values 付两次全文档扫描与逐行选择器构建。
- **证据**：10-shell.js:534-542 observer 回调无条件 refresh()（仅 root === document.body 时对非侧栏变动有 gate）；10-shell.js:249-250 panelRows()/panelLabels() 每次 document.querySelectorAll；40-apply.js:3986-3990：
```js
const syncPluginChrome = () => {
  if (!q(`${hostSelector('wtg9ga_panelTitle')}, ${hostSelector('wtg9ga_panelRow')}`)) return;
  rememberPluginRows();
  applyPluginVisibility();
};
```
- **修复方案**：（a）FairyPluginVisibility observer 回调加 gate：只处理 target 命中 PANEL_ROWS/包含新增 PANEL_ROWS 的 record（attributes 只处理 record.target.matches?.(PANEL_ROWS)），rAF 合并突发；gate 检测到 hostSelector('wtg9ga_root') 出现且 root === document.body 时 disconnect 并改挂侧栏根。（b）applyPluginVisibility(rows = panelRows()) 接收已取到的行并返回 labels；syncPluginChrome 改单次 const rows = panelRows(); if (!rows.length) return; rememberPluginRows(rows.map(panelLabel).filter(Boolean)); applyPluginVisibility(rows);。（c）syncPluginChrome 仅在面板行变化时写属性（可复用 rows 的长度/aria 签名，类似 appliedHiddenKey）。
- **行为不变性论证**：gate 只跳过不含/不涉及 PANEL_ROWS 的变动（原实现 refresh 后 setRows 比较相等无副作用）；改挂侧栏根后仍观察 childList+subtree+attributes(aria-label)，侧栏挂载由 gate 处理不丢更新。applyPluginVisibility 只按 PANEL_ROWS 节点写 data-fairy-plugin-hidden/data-fairy-plugin-fixed，单次取行与两次取行在同步执行下结果相同；labels 去重/去空/顺序保持。
- **验证步骤**：node tools/verify.mjs、test-settings.mjs、test-shell-performance.mjs；新增：100 次侧栏非 panel 行变动不调用 querySelectorAll(PANEL_ROWS)；panel 行 aria-label 变化时插件列表更新一次；syncPluginChrome 一次 values 只做一次全文档查询。

### P-09 [P2] coarsePointer/noHoverPointer 每次调用都新建并求值 MediaQueryList

- **位置**：src/client/parts/00-core.js:20-28；热调用点：src/client/parts/40-apply.js:400（closeIdleComposerFocus，每轮 values 至少一次：4265/4275/4279）、229（syncViewport，resize/scroll/IME）、2391（chatWidthGripsAllowed）、3224-3229（coarseWide/maxHeight：每次输入触发 syncFit → fitHeight → maxHeight；键盘输入可达每键 2-4 次 matchMedia）、3738（updateRunningFlag 每轮 values）、4292（每轮 values 判断 composerKick）；00-core.js:25 touchPointer 每次再调 coarsePointer。
- **问题**：coarsePointer()、noHoverPointer() 每次调用 window.matchMedia('(pointer: coarse)')/('(hover: none)')，创建新 MediaQueryList 并求值，再进入 try/catch。MediaQueryList.matches 本身是实时属性，重复创建无意义，却发生在 values、输入、resize、IME 滚动等热路径。
- **证据**（00-core.js:20-28）：
```js
const coarsePointer = () => {
  try { return window.matchMedia('(pointer: coarse)').matches; } catch (error) { return false; }
};
const touchPointer = () => coarsePointer() || (navigator.maxTouchPoints || 0) > 0;
const noHoverPointer = () => {
  try { return window.matchMedia('(hover: none)').matches; } catch (error) { return false; }
};
```
- **修复方案**：
```js
let coarseMq = null;
let noHoverMq = null;
const coarsePointer = () => {
  try { if (!coarseMq) coarseMq = window.matchMedia('(pointer: coarse)'); return coarseMq.matches; }
  catch (error) { return false; }
};
const noHoverPointer = () => {
  try { if (!noHoverMq) noHoverMq = window.matchMedia('(hover: none)'); return noHoverMq.matches; }
  catch (error) { return false; }
};
```
  若 matchMedia 构造抛错，保持 null 并返回 false，异常路径与现在一致。
- **行为不变性论证**：同一 MediaQueryList 的 .matches 随媒体特性实时变化，与每次新建读取一致；navigator.maxTouchPoints 每次实时读取。唯一风险是单测每次替换 window.matchMedia 函数桩模拟切换的场景，需检查并改为替换同一 MQL 对象的 matches（或测试里重置模块状态）。
- **验证步骤**：node tools/test-shell-performance.mjs、test-composer-actions.mjs、test-header-mobile.mjs、test-todos-mobile.mjs、verify.mjs；补充计数断言：100 次 values 中 matchMedia 调用不超过 2 次。

### P-10 [P2] hostSelector/hasHostClass 每次调用重建数组并 map+join

- **位置**：lib/shared/host-classes.js:43-74（FAMILY_ALIASES、hostClassNames、hostSelector、hasHostClass）；热调用方：src/client/parts/40-apply.js:3767（columnWidth）、4362-4363（shellBoundaries/shellChrome 构造）、3897/3901/3911/3924/3936/3937/4549-4550（每轮 values 查询）、src/client/parts/10-shell.js:242/258-259/266（插件面板逐行）、533；其它 40-apply.js 调用共 40 处。
- **问题**：hostClassNames(token) 每次执行 splitHostToken（lastIndexOf + slice）两次、FAMILY_ALIASES.get、group.map(...) 生成新数组；hostSelector 再 map+join 生成新字符串；hasHostClass 在 some 中反复生成数组并 classList.contains。token 集合是构建期固定常量（HOST_CLASS_FAMILIES），每次 values/输入/查询都在重新拼接选择器与分配数组，属于重复字符串拼接/规范化。
- **证据**（host-classes.js:58-68）：
```js
export function hostClassNames(token) {
  const [family, local] = splitHostToken(token);
  const group = local ? FAMILY_ALIASES.get(family) : null;
  return group ? group.map((name) => `${name}_${local}`) : [token];
}
export function hostSelector(token) {
  const names = hostClassNames(token);
  return names.length === 1 ? `.${names[0]}` : `:is(${names.map((name) => `.${name}`).join(',')})`;
}
```
- **修复方案**：按 token 记忆化，返回值内容不变：
```js
const NAMES_CACHE = new Map();
const SELECTOR_CACHE = new Map();
export function hostClassNames(token) {
  let names = NAMES_CACHE.get(token);
  if (names === undefined) {
    const [family, local] = splitHostToken(token);
    const group = local ? FAMILY_ALIASES.get(family) : null;
    names = group ? group.map((name) => `${name}_${local}`) : [token];
    NAMES_CACHE.set(token, names);
  }
  return names;
}
export function hostSelector(token) {
  let selector = SELECTOR_CACHE.get(token);
  if (selector === undefined) {
    const names = hostClassNames(token);
    selector = names.length === 1 ? `.${names[0]}` : `:is(${names.map((name) => `.${name}`).join(',')})`;
    SELECTOR_CACHE.set(token, selector);
  }
  return selector;
}
```
  若担心外部修改 hostClassNames 返回数组，可 Object.freeze(names)（本仓库调用方只读）。hasHostClass 自动受益。
- **行为不变性论证**：token → family/local → 名字数组/选择器字符串是纯函数，缓存后返回相同值；hostSelectorText 仍只用于构建期；无状态、无 DOM 依赖。
- **验证步骤**：node tools/verify.mjs、test-shell-performance.mjs、test-map-page.mjs；补充单元测试断言 hostSelector('GRgSLq_primary') 两次返回相同字符串且与 hostClassNames 一致，hasHostClass 对两套前缀均正确。

### P-11 [P2] 首页 fit() effect 依赖整个 data，每次轮询重建两个 ResizeObserver 并重排三次测量

- **位置**：src/client/parts/20-home.js:606-721（useLayoutEffect 依赖 [data]；观察器创建 702-711，settle 定时器 700-701，清理 713-720）、619-688（fit 内 document.querySelector 两次、getComputedStyle(grid).gridTemplateColumns 与多个 getBoundingClientRect）；数据更新 524-531（setData）与轮询 726-732。
- **问题**：看板数据内容变化（在跑时 10s 轮询且 rev 变化时 20-home.js:528-530 替换对象）都会触发该 layout effect 清理并重跑：断开/新建 2 个 ResizeObserver（看板根、composer 节点），移除/重新注册 window.resize，并重新设置 rAF + 160ms + 700ms 三次 fit() 定时器。即使布局没变也重建观察器；fit() 每次还 document.querySelector('[data-fairy-composer]')（回退 [data-slot=...]）、getComputedStyle(grid).gridTemplateColumns.trim().split(...)（读计算样式触发样式计算）与 2-4 次 getBoundingClientRect。
- **证据**（20-home.js:692-721）：
```js
const schedule = () => { if (frame) return; frame = window.requestAnimationFrame(() => { frame = 0; fit(); }); };
schedule();
settleA = window.setTimeout(schedule, 160);
settleB = window.setTimeout(schedule, 700);
const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
if (observer) observer.observe(root);
const composerNode = document.querySelector('[data-fairy-composer]');
const composerObserver = typeof ResizeObserver === 'function' && composerNode ? new ResizeObserver(schedule) : null;
if (composerObserver) composerObserver.observe(composerNode);
window.addEventListener('resize', schedule);
return () => { if (frame) window.cancelAnimationFrame(frame); clearTimeout(settleA); clearTimeout(settleB); observer.disconnect(); composerObserver.disconnect(); removeEventListener('resize', schedule); };
}, [data]);
```
- **修复方案**：观察器/监听器生命周期与数据变化解耦，但保留“数据变化后立即 + 两次 settle 测量”行为：用 useRef 持有 { root, composerNode, rootObserver, composerObserver, frame, settleA, settleB }；挂载 [] effect 绑定 root、window.resize、ResizeObserver(root)，提供 refreshComposerTarget()（挂载、每次 data 变化与 fit 前检查当前 [data-fairy-composer] 是否与已观察节点相同/连接，不同则断开旧 composer observer 并观察新节点；相同不重建）；第二 useEffect（依赖 [data]）只执行 schedule() 并重置 160/700ms 定时器；卸载 effect 统一清理。fit 测量与写入逻辑不变（writeStyle/clearStyle 写前比较保留）。
- **行为不变性论证**：每次 data 变化仍执行一次 rAF 立即测量与 160/700ms 两次 settle，写入条件与数值算法不变；观察器仍观察同一看板根与 composer 节点（composer 挂载/替换经 refreshComposerTarget 在挂载与数据变化时重新绑定，与原 effect 重跑时机一致）；省去的是节点未变时的 disconnect/re-observe。
- **验证步骤**：node tools/test-home-performance.mjs、tools/visual-baseline.mjs / visual-compare.mjs（看板高度与滚动）、verify.mjs；手动在 1024/1254 宽度打开右栏验证看板单列/双列限高。建议新增：连续两次不同 rev 的 setData 不增加 ResizeObserver 构造次数，且 160/700ms settle 各触发一次。

### P-12 [P2] /fairy-skin/home 每次 GET 把整份快照序列化两次

- **位置**：lib/home.js:850-867（composeSnapshot 构建 snapshot；865 snapshot.rev = contentRev(JSON.stringify(snapshot))）、lib/home.js:1165-1183（snapshot() 追加 pending/stale/scanAt）、lib/home.js:1670-1672（路由 JSON.stringify(await snapshot(ctx)) 再序列化一次）。
- **问题**：composeSnapshot 为算 rev 先对整份快照（sessions 最多 36 行 + 全部 projectsInfo + 全部 todos.personal/todos.projects + workspaces 等）做一次 JSON.stringify 并逐字符哈希（contentRev 871-882），路由随后把同一份对象（多出 4 个字段）完整 JSON.stringify 一次用于响应。/home 被首页 10s/30s 轮询、每个待办写入后的回读、focus/visibility、设置卡、待办页等请求（20-home.js:550-560、726-732、1670）。数据大时每次请求两份完整字符串分配与遍历。
- **证据**：
```js
// lib/home.js:865-866
snapshot.rev = contentRev(JSON.stringify(snapshot));
snapshot.updatedAt = Date.now();
// lib/home.js:1670
const text = JSON.stringify(await snapshot(ctx));
```
- **修复方案**：只序列化一次并在尾部拼接追加字段（属性顺序与现在一致：先 base 字段，再 rev、updatedAt，最后 pending/stale/scanAt）：
```js
// composeSnapshot 末尾
const snapshot = { ok: true, workspaces: workspaceList, today: todayKey(), sessions, todos: { personal: store.personal, projects: store.projects, streams: store.streams || {} }, prefs: { ...store.prefs, defaultProject: current }, projects, projectsInfo, progress };
const base = JSON.stringify(snapshot);
snapshot.rev = contentRev(base);
snapshot.updatedAt = Date.now();
Object.defineProperty(snapshot, '__baseJson', { value: base, enumerable: false });
return snapshot;
// snapshot() 末尾
const data = composeSnapshot(ctx, scan, store);
data.pending = !scan.at;
data.stale = scanStale();
data.scanAt = Number(scan && scan.at) || 0;
if (typeof data.__baseJson === 'string') {
  const suffix = ',"rev":' + JSON.stringify(data.rev) + ',"updatedAt":' + JSON.stringify(data.updatedAt) + ',"pending":' + JSON.stringify(data.pending) + ',"stale":' + JSON.stringify(data.stale) + ',"scanAt":' + JSON.stringify(data.scanAt) + '}';
  Object.defineProperty(data, '__text', { enumerable: false, value: data.__baseJson.slice(0, -1) + suffix });
}
return data;
// 路由 lib/home.js:1670
const result = await snapshot(ctx);
const text = typeof result.__text === 'string' ? result.__text : JSON.stringify(result);
```
  注意：pending/stale/scanAt 是 snapshot() 才加入的，rev 仍按旧算法只覆盖无这四字段的 base（与现状一致）；若测试或调用方在 snapshot() 返回对象上增删字段，则回退 JSON.stringify（可在返回前校验 Object.keys 集合）。
- **行为不变性论证**：响应文本的字段、字段顺序与 JSON 转义与 JSON.stringify(result) 逐字节一致（base 由同一 JSON.stringify 生成；追加字段均为 number/boolean，JSON.stringify 输出与对象序列化相同）；rev 算法与输入不变，rev 值不变；__baseJson/__text 不可枚举，不影响 deepEqual、Object.keys 与其他序列化。composeSnapshot 直接调用方行为不变。
- **验证步骤**：node tools/test-home-performance.mjs、test-home-workspaces.mjs、verify.mjs；新增断言：同一 snapshot 的 JSON.stringify(result) 与 result.__text 字符串相等，且 rev 与改造前算法一致。

### P-13 [P3] /fairy-skin/home 一次请求重复读工作区注册表

- **位置**：lib/home.js:400-429（normalizeWorkspaces/workspaceTable）、1082（overlayLiveSessions 内 normalizeWorkspaces(workspaceTable(ctx))）、805（composeSnapshot 内 workspaceTable(ctx)）、1662（POST 后 workspaceTable(ctx) 传 mutate，随后 snapshot() 还会再读两次）。
- **问题**：每次 GET /home 在 overlayLiveSessions 与 composeSnapshot 各调用一次 workspaceTable(ctx)（workspaceRegistry.list() + normalizeWorkspaces 过滤去重）；POST 请求在 mutate 前额外再读一次，同一请求共 3 次注册表读取与归一化。
- **修复方案**：snapshot(ctx) 开头 const workspaces = workspaceTable(ctx); 把 workspaces 作为可选参数传给 overlayLiveSessions(ctx, scan, workspaces) 与 composeSnapshot(ctx, scan, store, workspaces)（默认参数保留原行为，兼容导出的测试调用）；POST 分支把同一 workspaces 同时传给 mutate 与 snapshot。
- **行为不变性论证**：注册表在一次请求的短时间内不变，缓存同一请求内的一次快照与重复读取等价；normalizeWorkspaces 是纯函数；默认参数保证现有导出函数签名与单测行为不变（不传时照旧读取）。仅极端并发下注册表在请求内被修改时响应使用同一时刻快照，避免同一响应内两处 workspaces 不一致。
- **验证步骤**：node tools/test-home-performance.mjs（现有“稳定 GET 1 次读/轻量 seen 1 次读”计数保持）、test-home-workspaces.mjs、verify.mjs；新增：mock workspaceRegistry.list 计数，一次 GET /home 调用 1 次。

### P-14 [P2] 列表头磁盘缓存每次保存对每个条目 JSON.stringify + JSON.parse 后再整体序列化

- **位置**：lib/list-accel.js:219-241（saveHeaderCache；226 逐条 JSON.parse(JSON.stringify(entry.value))、236 整对象再 JSON.stringify）、121-131（scheduleSave 4s 防抖；150-155 磁盘命中、168-169 未命中都会排一次保存）；HEADER_DISK_LIMIT = 20000（55）。
- **问题**：saveHeaderCache 对最多 20000 个缓存头逐条 JSON.stringify 再解析回对象（验证可序列化），然后把整个 entries 对象重新 JSON.stringify 写盘。每条 header 被序列化两次（226 与 236 的整体序列化），226 还做一次完整解析与临时对象分配；启动后磁盘缓存全部命中的路径会把所有条目标记 fromDisk=false 并 scheduleSave()（150-154），4 秒后执行这次全量重写。大语料下这是宿主事件循环上的同步开销。
- **证据**（lib/list-accel.js:221-237）：
```js
for (const [path, entry] of cache) {
  if (count >= HEADER_DISK_LIMIT) break;
  try {
    const value = JSON.parse(JSON.stringify(entry.value));
    entries[path] = { k: entry.key, v: value };
    count += 1;
  } catch { /* non-JSON header stays memory-only */ }
}
mkdirSync(dirname(headerCacheFile()), { recursive: true });
const temp = `${headerCacheFile()}.tmp`;
writeFileSync(temp, JSON.stringify({ version: 1, at: Date.now(), entries }));
renameSync(temp, headerCacheFile());
```
- **修复方案**：单次序列化、零解析，拼出与旧实现字节等价的 JSON 文本：
```js
function saveHeaderCache(cache) {
  const parts = [];
  let count = 0;
  for (const [path, entry] of cache) {
    if (count >= HEADER_DISK_LIMIT) break;
    let valueText;
    try { valueText = JSON.stringify(entry.value); } catch { continue; }
    if (valueText === undefined) continue;
    parts.push(JSON.stringify(path) + ':{"k":' + JSON.stringify(entry.key) + ',"v":' + valueText + '}');
    count += 1;
  }
  try {
    mkdirSync(dirname(headerCacheFile()), { recursive: true });
    const temp = headerCacheFile() + '.tmp';
    writeFileSync(temp, '{"version":1,"at":' + Date.now() + ',"entries":{' + parts.join(',') + '}}');
    renameSync(temp, headerCacheFile());
  } catch { /* a failed write only costs the next boot one cold scan */ }
}
```
  旧实现对每个 entry.value 先 JSON.stringify（遇 BigInt/循环抛错则跳过该条）再 JSON.parse，最终写入的 v 等价于这一次 JSON.stringify 的结果；新实现用一次 JSON.stringify 得到该值并直接嵌入。entry.key/path 均为字符串，输出一致。
- **行为不变性论证**：写出的 list-headers.json 语义与字节结构（version:1、at、entries[path]={k,v}）一致；旧实现跳过无法序列化的条目，新实现同样在抛错或返回 undefined 时跳过；Map 迭代顺序不变，宿主读取逻辑未变。
- **验证步骤**：node tools/test-list-accel.mjs、verify.mjs；新增：3 条 header（含 1 条 BigInt）落盘 JSON 解析后与旧实现结果相同，且不包含被跳过条目。

### P-15 [P2] 飞书同步循环逐条重写整个 home.json / feishu.json

- **位置**：lib/feishu-calendar.js:819-830（pull 更新每条 todo 调 updateHomeStore）、848-852（pull 新增每条）、876-882（pull 清理每条）、915-917（轮末写 config）；1016-1020、1027-1041、1056-1062、1070（任务 pull 逐条 updateHomeStore）；476-480（persist()）及 492/505/556/573/603/633/664（sync 循环逐条落 feishu.json）；底层 lib/home.js:127-133（readStore 同步读+解析整份 home.json）、231-237（writeStore 序列化整份并落盘）、lib/feishu.js:30-43（readJson/writeJson）、548-555（updateFeishuConfig 串行读-改-写）。
- **问题**：pullCalendarNow/pullTasksNow 对每个新增或变更的日程/任务单独调用 updateHomeStore，每次同步读整份 home.json、解析、clean 所有列表、修改一条、pretty-stringify 整份、写临时文件并 rename。拉取 50 条日程/任务即 50 次整文件读+写+JSON 解析/序列化；syncCalendarNow 每条变更 persist() 通过 updateFeishuConfig 整份读写 feishu.json。显式同步（用户点同步/授权回调）触发，但单次同步内是明确的 O(N) 重复全量 I/O 与 JSON 往返，且期间阻塞宿主事件循环。
- **证据**（lib/feishu-calendar.js:819-830、848-852）：
```js
const applied = updateHomeStore((current) => {
  const target = (current.personal || []).find((entry) => entry.id === id);
  if (!target || Number(target.updatedAt) > Number(item.updatedAt)) return false;
  target.text = text; ... return true;
});
...
const applied = updateHomeStore((current) => {
  if (Array.isArray(current.personal) && current.personal.some((entry) => entry.id === id)) return false;
  current.personal.push(next); return true;
});
```
- **修复方案**：按“一轮同步一次写”批量提交，并保留每条的新旧保护条件与失败路径语义：
  - pullCalendarNow：循环内只把 { kind: update/create/remove, id, payload, itemUpdatedAt, expected } 收集到 homeOps（以及内存 events/byId），循环后用一次 updateHomeStore((current) => { let changed=false; for (const op of homeOps) { 原 819-830/848-852/876-882 的 current 分支原样搬入 } return changed; }) 应用；每条 updatedAt 保护（target.updatedAt > item.updatedAt）仍以 current 最新数据判断，并发编辑不被覆盖；成功后更新 byId 计数。complete=false 时不收集 remove。
  - pullTasksNow：同样收集 creates/updates/removes，一次 updateHomeStore 顺序应用（先 updates/creates 再 removals，与原顺序一致），complete=false 时不含 removals；保留“已存在则跳过创建”“updatedAt 更新”语义。
  - syncCalendarNow 的 persist()：保留内存 events + touched 重放设计，把 lastCalendarResult 中间态写入 feishu.json 的频率降为每轮一次（或仅在 createEvent 返回 eventId 后与轮末落盘）；若担心中途失败丢 mapping，可让 persist 只更新内存 events，在 fail() 的 catch 路径与轮末各落盘一次（当前实现中途已持久化的 mapping 在失败时仍保留，改造后需在 fail() 前补一次落盘以保持失败后保留已提交 mapping 的行为）。
- **行为不变性论证**：成功路径下每条记录的目标值、跳过/应用判定、updatedAt 写入时间与最终 home.json/feishu.json 内容一致；并发保护用 current 重新求值，等价于原逐条 updateHomeStore 的串行语义（批量 mutator 本身是一次原子读-改-写）；complete=false/失败分支保留不删与计数语义。权衡点：中途进程崩溃时落盘粒度变粗（每条变每轮/catch），正常完成后的数据与渲染不变。
- **验证步骤**：node tools/test-feishu-calendar.mjs（OAuth、显式同步、冲突、并发写、任务导入与回写）、test-feishu-sync.mjs、verify.mjs；新增：mock home.json 读写计数，拉取 20 条仅 1 次读 + 1 次写；两次网络 await 之间的本地编辑不被覆盖；complete=false 不删除。

### P-16 [P3] 飞书 API 调用每次都重读授权记录

- **位置**：lib/feishu-calendar.js:132-146（calendarCall 首行 await readGrant(ctx) 仅用于取 domain）、60-65（readGrant 调 credentials.readRecord）；调用点覆盖 pull 分页循环 734、实例展开 405-406、sync 循环逐条 GET/PATCH/DELETE 527/548/657、任务分页 972 及 OAuth token 刷新 110。
- **问题**：calendarCall 每次 HTTP 请求前都 await readGrant(ctx)，通过宿主 credentials 服务读取一次授权记录，只为决定 brandBase(grant.domain)；一轮同步可发出几十到上百次 HTTP 请求，即同样次数的凭证读取与对象分配。
- **修复方案**：每轮同步入口（syncCalendarNow/pullCalendarNow/pullTasksNow/completeFeishuTask）读取一次 grant，把 domain 或 grant 作为参数传入内部 helper（const call = (method, path, body) => calendarCall(ctx, token, method, path, body, domain)），calendarCall 增加带默认值的可选 domain 参数：const base = brandBase(domain ?? (await readGrant(ctx))?.domain)，保持其它直接调用点兼容。
- **行为不变性论证**：一次同步内 domain 来自同一授权记录，不在请求间变化；refresh_token 轮换不影响 domain（grantFromToken 89-101 保留 identity.domain）。calendarCall 的错误处理、URL、headers 不变。
- **验证步骤**：node tools/test-feishu-calendar.mjs（可选 test-feishu-pull-live.mjs）；新增 mock credentials.readRecord 计数：5 个日程的 pull 只读 1 次 grant。

### P-17 [P3] 创建日程时同一 todo 的 fingerprint 重复计算 3 次

- **位置**：lib/feishu-calendar.js:509-511（循环内为每个 wanted 计算 nextHash = fingerprint(item, scope)）、490（createEvent 无 pendingKey 时 idempotencyKey(...)）、168-172（idempotencyKey 内再次 fingerprint(item, scope)）、502（创建成功后再次 fingerprint(item, scope)）。
- **问题**：fingerprint 每次执行 JSON.stringify(eventBody(item, scope)) + SHA-256（161-163）；新建日程一路算：循环开头一次、idempotency key 内部一次、创建成功落 mapping 一次（共 3 次相同输入）。
- **修复方案**：createEvent(item, scope, generation, pendingKey, hashValue) 接收循环已算好的 nextHash；idempotencyKey(grant, calendarId, item, scope, generation = 0, hashValue = fingerprint(item, scope)) 使用传入 hash；createEvent 内 key = pendingKey || idempotencyKey(grant, calendarId, item, scope, generation, nextHash)，502 直接用 nextHash；rebuild 分支（613）调用时同样传 nextHash；pull 分支 597 因 item 内容已更新需保留重新计算。
- **行为不变性论证**：同一轮中 item 在 509-511 后未被修改直到 createEvent（rebuild 分支同样未改），三处输入相同；JSON.stringify 键顺序由 eventBody 固定，hash 值完全一致，省两次 SHA-256 与字符串构建。
- **验证步骤**：node tools/test-feishu-calendar.mjs、verify.mjs；新增：统计 fingerprint/createHash 调用，创建一条日程从 3 次降为 1 次且 idempotency_key 不变。

### P-18 [P3] Bitable 同步循环重复 flatten 与逐行 JSON.stringify

- **位置**：lib/feishu.js:211（flatten(store).filter）、216（ownerBefore = new Map(flatten(store).map(...))）、372（轮末 flatten(store)）、358/376（updateHomeStore 内 flatten(current)）、363/379/404/406（循环中对每行反复 JSON.stringify(row.item)）。
- **问题**：flatten(store) 构造全部 todo 的 {item, scope} 数组并展开，一次同步至少调用 3 次（211/216/372），216 的 ownerBefore 还把全部行浅拷贝一遍；updateHomeStore 的两个 mutator 内又调用 flatten(current)，并在 for (const [id, before] of baseline) 循环中对相同行多次 JSON.stringify（sameRow 两次、next.item 一次），行数大时是重复对象遍历与字符串分配。
- **修复方案**：const allRows = flatten(store); const rows = allRows.filter((row) => row.scope !== '个人');，ownerBefore 从 allRows 生成；baseline/ownerBefore 生成时同时保存该行序列化串（json: JSON.stringify(item)），sameRow 改为 left && right && left.scope === right.scope && currentJson(left.item) === right.json；在 updateHomeStore mutator 开头一次性构建 const currentJsonById = new Map(flatten(current).map(({item}) => [item.id, JSON.stringify(item)]))，循环内复用。
- **行为不变性论证**：JSON.stringify 结果由对象属性与值决定，在同一 mutator 的同步执行内 current 不变，预计算与循环内计算字符串相等；sameRow 的比较维度（scope + 整 item 结构）保持；211 到 216 之间没有对 store 的修改，两次 flatten 结果相同。
- **验证步骤**：node tools/test-feishu-sync.mjs、test-feishu-calendar.mjs、verify.mjs；可加计数断言改写后 flatten/JSON.stringify 调用次数下降，冲突/失败保留测试保持通过。

### P-19 [P3] 设置写入时 jsonRevision 对同一对象计算两次

- **位置**：lib/index.js:526-528（jsonRevision = sha256(JSON.stringify(value))）、563-575（createJsonStore.write 在 573 计算并缓存 rev）、595-599（writeSettings 在 598 又对 next 调 jsonRevision）、530-536（writeAtomicJson 已做过一次 pretty JSON.stringify）。
- **问题**：每次设置写入（用户切设置、地图配置等）：writeAtomicJson 一次 pretty stringify + jsonRevision 两次（563-575 与 598）各带一次紧凑 stringify。next 与 cache.value 是同一对象，rev 必然相同。
- **修复方案**：让 createJsonStore.write 返回 { value, rev }：
```js
// createJsonStore
const write = (raw) => {
  const value = options.normalizeWrite(raw);
  if (!options.accept(value)) return null;
  const file = getFile();
  writeAtomicJson(file, options.serialize(value));
  const stats = statSync(file);
  const rev = jsonRevision(value);
  cache = { file, key: stats.mtimeMs + ':' + stats.size, value, rev };
  return { value, rev };
};
// writeSettings
const written = settingsStore.write({ ...current, ...normalizeSettings(patch) });
return { settings: written.value, rev: written.rev };
// writeWorkspaceView (lib/index.js:1208-1210)
return workspaceViewStore.write(raw)?.value ?? null;
```
- **行为不变性论证**：rev 仍由同一个 normalizeWrite 后的 value 经相同 jsonRevision 计算，返回值与原先第二次计算相同；writeWorkspaceView 原返回 view/null，改取 .value 保持类型与值；writeAtomicJson、cache key 计算不变。
- **验证步骤**：node tools/test-settings.mjs、verify.mjs、test-client-data.mjs；新增：一次 writeSettings 只调用 1 次 jsonRevision 且 rev 与前后读一致。

### P-20 [P2] 图表拖拽/滚轮每个事件都写 DOM，未按帧合并

- **位置**：src/client/parts/35-diagram-interactive.js:183-188（applyView 每次写 transformOrigin、transform、zoomChip.hidden、textContent）、208-225（wheel 每事件调用）、259-289（pointermove 每事件调用；pinch 分支 263 还 Array.from(pointers.values()).slice(0, 2) 分配）、291-300（结束/取消）。
- **问题**：pointermove（拖拽与双指缩放）与 wheel 每事件都同步执行 applyView()：写入 svg.style.transformOrigin = '0 0'（常量却每次写）、svg.style.transform = translate(...) scale(...)（每次字符串拼接）、zoomChip.hidden = sameAsFit()、zoomChip.textContent = Math.round(...) + '%'（拖拽时百分比不变也重写）。高刷新率指针/触控板滚轮下每秒数十到上百次 DOM 写入，未合帧，可能每事件一次样式重算；transformOrigin 恒为 0 0 可只写一次。
- **证据**（35-diagram-interactive.js:183-188）：
```js
const applyView = () => {
  svg.style.transformOrigin = '0 0';
  svg.style.transform = 'translate(' + view.x + 'px, ' + view.y + 'px) scale(' + view.scale + ')';
  zoomChip.hidden = sameAsFit();
  zoomChip.textContent = Math.round(view.scale / fit.scale * 100) + '%';
};
```
- **修复方案**：（a）transformOrigin 移到 enhance 初始化或样式表一次性设置；清理时 resetView/dispose 保持不变。（b）拆分状态更新与 DOM 呈现：view/touched 在事件里同步更新（保持 sameAsFit 逻辑），DOM 写入通过局部 let viewFrame = 0 的 paintView() 合并到 rAF；wheel/pointermove 调 schedulePaint()；resetView() 仍同步 paintView()（或取消待处理帧后立即执行）；endPointer/click 在读取前先 flush（或同步 paint）保证点击判断 sameAsFit 与最终视觉一致。（c）zoomChip.textContent 用上次值比较后再写，拖拽/平移时保持原文本。（d）pinch 分支避免 Array.from().slice()，改用 for (const p of pointers.values()) 取前两个并提前 break。
- **行为不变性论证**：最终 view（scale/x/y）、fit、touched、selectedKey 数值与事件处理逻辑不变；paintView 写入的 transform 字符串格式、zoomChip.hidden/文本规则不变，只是同一事件循环内合并为最后一帧的值，视觉结果相同；resetView 与结束/点击前 flush 保证同步读取（click 中 sameAsFit()、Escape 的 resetView）不受延迟影响；will-change: transform 仍在（skin.css:3440），不增加合成层数量。
- **验证步骤**：node tools/test-diagram-interactive.mjs（拖拽/点击/缩放/节点聚焦/清理）；新增：dispatch 10 次连续 pointermove 后只触发 1 次 rAF 内的 style.transform 写入，pointerup 后 transform 与最终 view 一致；wheel 合并后 zoomChip.textContent 正确。

### P-21 [P2] 地图比例尺同时监听 move 与 zoom，缩放每帧双倍执行且无条件写样式

- **位置**：补丁源 tools/patches/fairy-map-runtime.js:11-33（fairyScaleTick 15-30，f.on('move', fairyScaleTick) 31、f.on('zoom', fairyScaleTick) 32）；构建产物 lib/maplibre.js:829-851（对应 833-849，监听 849-850）；清理补丁 tools/build.mjs:550-553。
- **问题**：MapLibre 的 zoom 事件是 move 事件的子集——任何缩放都同时派发 zoom 与 move（每次相机变化 move 都会触发）。当前对两个事件注册同一个 fairyScaleTick，一次滚轮/缩放手势每帧比例尺计算与 DOM 写入执行两次；且 fairyScaleTick 每次无条件写 fairyScale.style.width 与 fairyScale.textContent（844-848），平移（不改变比例尺）也每帧重写样式与文本。lib/maplibre.js 是构建产物，改源后需重新构建；vendor 不改。
- **证据**（tools/patches/fairy-map-runtime.js:31-32）：
```js
f.on('move', fairyScaleTick);
f.on('zoom', fairyScaleTick);
```
  lib/maplibre.js:849-850 同样两条监听；fairyScaleTick 第 26 行写 style.width、27-29 行写 textContent，无写前比较。
- **修复方案**：tools/patches/fairy-map-runtime.js 只保留 f.on('move', fairyScaleTick)（move 覆盖 pan/zoom/resize 等所有相机变化；MapLibre 语义为 view 变化即触发 move）；tools/build.mjs 清理补丁中的 f.off('zoom', fairyScaleTick) 可保留（未注册监听的 off 无害）或同步移除。fairyScaleTick 增加上次值缓存：
```js
let fairyScaleWidth = '';
let fairyScaleText = '';
let fairyScaleTick = () => {
  ...
  let width = Math.round(Math.min(140, meters / metersPerPx)) + 'px';
  if (width !== fairyScaleWidth) { fairyScale.style.width = width; fairyScaleWidth = width; }
  let label = meters >= 1000 ? (+(meters / 1000).toFixed(meters >= 10000 ? 0 : 1) + ' km') : (Math.round(meters) + ' m');
  if (label !== fairyScaleText) { fairyScale.textContent = label; fairyScaleText = label; }
};
```
  修改后运行 node tools/build.mjs 重新生成 lib/maplibre.js（构建校验 sha256 锚点，vendor 不改）。
- **行为不变性论证**：move 在每次缩放/平移/尺寸变化时都触发，比例尺在相同事件帧内由最近一次相机状态决定，最终宽度与文本与原先两次调用中的最后一次一致；style.width/textContent 写前比较只跳过相等值重复写，值未变时 DOM 相同；清理逻辑仍移除节点与监听。fairyScaleWidth/Text 在 mountMap 闭包内，每次挂载独立。
- **验证步骤**：node tools/build.mjs、node tools/verify.mjs、node tools/test-map-engine.mjs、node tools/test-genui.mjs；手动/Playwright：缩放时比例尺文本与宽度正确、平移时不重写文本（MutationObserver 计数），切换底图/销毁后 .fairy-map-scale 被移除且无残留监听。

---

## P3（续）

### P-22 [P3] 地图页 fairyTileKey() 每次调用重新解析 URL 与 localStorage

- **位置**：src/client/parts/30-map.js:222-234（fairyTileKey：每次 new URLSearchParams(window.location.search).get(...) + localStorage.getItem）、调用点 30-map.js:145（decorate 每张地图卡每次 settle 都调用 select.value = fairyTileKey()）、236（fairyMapStyle 每次建图/切图）、448（FairyMapSurface 初始 state）。
- **问题**：decorate() 每轮（栅栏挂载后 rAF + 450ms + 1400ms 三次）对每张地图卡都调用 fairyTileKey()，每次构造 URLSearchParams（解析查询串）并在有 ?fairy-tile= 时再次读取；fairyMapStyle 也在 mountMap 的 effect 中调用。URL 查询通常不变，可缓存查询解析结果。
- **修复方案**：只缓存 URL 查询部分，仍每次读取 localStorage（保持跨标签页/写后可见性）：
```js
let tileQuerySearch = null;
let tileQueryPick = null;
const tileFromQuery = () => {
  const search = window.location.search;
  if (search !== tileQuerySearch) {
    tileQuerySearch = search;
    let value = null;
    try { value = pick(new URLSearchParams(search).get('fairy-tile')); } catch (error) { value = null; }
    tileQueryPick = value;
  }
  return tileQueryPick;
};
function fairyTileKey() {
  try {
    const fromQuery = tileFromQuery();
    if (fromQuery !== null) { try { window.localStorage.setItem(FAIRY_TILE_STORAGE, fromQuery); } catch (error) {} return fromQuery; }
    return pick(window.localStorage.getItem(FAIRY_TILE_STORAGE)) ?? 'vector';
  } catch (error) { return 'vector'; }
}
```
  （pick 定义保留在外层闭包。）
- **行为不变性论证**：window.location.search 未变时查询参数解析结果相同，否则重新解析；localStorage 分支与异常回退不变；pick 只接受 FAIRY_TILE_SETS 的键，返回字符串一致。差异仅是 URLSearchParams 构造次数减少。
- **验证步骤**：node tools/test-map-page.mjs、test-map-skill.mjs、verify.mjs；新增：?fairy-tile=satellite 下连续两次 fairyTileKey() 返回 satellite 且 URLSearchParams 构造 1 次；切换 ?fairy-tile=vector 重新解析。

### P-23 [P3] GenUI 装配钩子每次模型请求把工具清单扫描两次

- **位置**：lib/genui-host.js:9507-9557（system-prompt/assemble；9512-9514 取 tools.getAll(context.scope) 并 some(skill)；9538 再 schemas.some(render_ui)）；补丁源 tools/build.mjs:322-356（genuiHost 断言替换列表）；上游 vendor/genui/lib/host.js。
- **问题**：system-prompt/assemble 每次模型请求先 const schemas = tools?.getAll(context.scope) ?? []; 得到全部工具定义数组，9514 线性扫一次找 skill，9538 又线性扫一次找 render_ui（条件表达式先算 schemas.some(...)），工具数量较多时每次请求多一次完整遍历。reference 的 componentReference 已有内容缓存（9531-9534，hostRefCompute 补丁），无重复问题；问题只在两次 .some。
- **修复方案**（修改 tools/build.mjs 的断言补丁，构建生成 lib/genui-host.js，不改 vendor）：在 338-356 的补丁数组新增两条断言替换：
```js
const hostRenderVisibleOld = 'const skillSchemaVisible = schemas.some((tool) => tool.name === "skill");';
const hostRenderVisibleNew = 'const skillSchemaVisible = schemas.some((tool) => tool.name === "skill");' + '\n' + '\t\tconst renderUiSchemaVisible = schemas.some((tool) => tool.name === "render_ui");';
const hostRenderRefOld = 'const referenceText = !(config?.fenceSection !== false || renderUiToolEnabled && schemas.some((tool) => tool.name === "render_ui")) ? "" : skillAvailable ? referenceUpdate : GENUI_QUICK_REFERENCE;';
const hostRenderRefNew = 'const referenceText = !(config?.fenceSection !== false || renderUiToolEnabled && renderUiSchemaVisible) ? "" : skillAvailable ? referenceUpdate : GENUI_QUICK_REFERENCE;';
```
  构建后 node tools/build.mjs 更新 lib/genui-host.js；tools/test-genui.mjs 对提醒/工具描述/chunk 的断言不受影响。
- **行为不变性论证**：schemas 在本次 assemble 调用内是同一数组，两次 .some 的布尔结果不变；返回的 sections.map 与 referenceText 文本完全一致，仅省一次数组遍历。
- **验证步骤**：node tools/build.mjs、node tools/test-genui.mjs、node tools/verify.mjs；建议新增 host 侧桩测试：getAll 返回 100 个工具，assemble 输出文本完全一致。

### P-24 [P3] GenUI 资源路由每次请求都从磁盘读文件并计算 SHA-1

- **位置**：lib/genui-host.js:9290-9346（serveGenuiAsset；9333 await readFile(join(dir, file))、9334 assetEtag(body) = createHash('sha1')，9292-9294）、注册 9568-9575；对照 lib/index.js:1051-1060 的 readMapAsset 已有 mtime+size 缓存。
- **问题**：每次请求 maplibre.js / mermaid / three 等 GenUI 资产都会 readFile 并计算整文件 SHA-1；响应虽带 immutable（带 ?rev 时）与 ETag/304（9337-9343），但浏览器重新验证（无 rev 请求或新页面加载）时仍要完整读盘+哈希，且读取无缓存。
- **修复方案**（经 tools/build.mjs 断言补丁修改生成的 lib/genui-host.js，不改 vendor）：在生成副本中把 serveGenuiAsset 改为按 file 维护 Map<file, { mtimeMs, size, body, etag }>，用 stat(join(dir,file)) 先校验 mtime/size，命中复用 body 与 etag，否则读取并更新（与 lib/index.js:1051-1059 相同模式）；或修改上游补丁源并在 build.mjs 加锚点断言。body 为 Buffer，res.end(body) 语义不变。
- **行为不变性论证**：etag 仍是 body 的 SHA-1 前 20 位，命中 if-none-match 的 304 分支与 200 响应头/内容字节一致；仅当文件 mtime/size 变化时重新读取，与 readMapAsset 行为一致；?rev/immutable/404 分支（9306-9330、9337-9349）保持不变。
- **验证步骤**：node tools/build.mjs、test-genui.mjs、test-image-svg-html.mjs、verify.mjs；新增：连续两次请求同一资产，readFile 只发生 1 次且 ETag 相同，touch 文件后重新读取。

### P-25 [P3] 会话管理器客户端没有补丁脚本，vendored 客户端内含 100ms 轮询并观察 document.body

- **位置**：tools/build.mjs:221-238（从 vendor/session-manager/lib/client.js 提取 factory 原样写入 lib/session-manager-client.js，无内容替换）；lib/session-manager-client.js 对应构建产物；vendor/session-manager/lib/client.js:1374（const pollTimer = setInterval(update, 100);）、1386-1390（ResizeObserver 观察 anchor、parent、panel、document.body）、1350-1360（rAF 调 computeFloatingCoords 并 setState）。
- **问题**：当前 lib/session-manager-client.js 是 vendored 客户端逐字拷贝（仅包一层 factory），没有 tools/patches 补丁源。vendored 客户端在浮动对话框/菜单打开的 effect 中每 100ms 轮询锚点位置并调度 rAF，同时用 ResizeObserver 观察 document.body（流式输出/输入都会触发 body 变更），在会话管理器页面打开期间造成持续布局读取与不必要的 setState 计算。由于 vendor 逐字节锁定，只能通过新增断言补丁处理。
- **修复方案**（建议，非本次立即项）：在 tools/build.mjs 写 lib/session-manager-client.js 前对 smBody 增加带锚点校验的替换：将 const pollTimer = setInterval(update, 100); 改为 500ms（或配合 document.hidden 暂停、visibilitychange 恢复），保持 scroll/resize/visualViewport/ResizeObserver 触发路径不变；将 if (document.body) ro.observe(document.body); 去掉或改为观察 document.documentElement 尺寸。若上游升级导致锚点不匹配，build 应像其它补丁一样 failBuild。
- **行为不变性论证**：观察器/事件路径仍覆盖窗口 resize、滚动、visualViewport、锚点与面板尺寸变化，浮层定位在静止时一致；仅锚点因外部异步内容变化的追踪间隔从 100ms 放宽，极端情况下浮层补位最多延迟一个间隔（因此不列入立即落地，需视觉/交互回归）。
- **验证步骤**：node tools/build.mjs、verify.mjs、test-compat-fixes.mjs；手动打开会话管理器对话框与菜单，检查滚动/缩放/内容变化时浮层不偏移，并统计 5s 内 computeFloatingCoords 调用次数下降。

### P-26 [P3] 待办弹窗每次按键重复 split 换行符三次

- **位置**：src/client/parts/20-home.js:322-326（const lines = text.split(换行)...；const chars = ...；const rows = ... text.split(换行).length）、391（submit 内再次 text.split(换行)）。
- **问题**：FairyTodoDialog 每次输入（受控 textarea onChange -> setText 触发重渲染）执行两次 text.split 换行（322 与 326，后者只为取行数）再 map/filter/reduce；只影响弹窗打开时的输入帧、成本很小，但属于同帧重复字符串切分与临时数组分配。
- **修复方案**：
```js
const rawLines = text.split('\n');
const lines = rawLines.map((line) => line.trim()).filter(Boolean);
const chars = lines.reduce((sum, line) => sum + line.length, 0);
const rows = Math.min(8, Math.max(3, rawLines.length));
```
  submit 内 391 的 values 为提交时一次性计算，可保留（或复用闭包变量）。
- **行为不变性论证**：rawLines.length 与原第二次 split 换行后的 length 完全相同；lines/chars/rows 计算方式不变；仅减少一次重复切分与临时数组。
- **验证步骤**：node tools/test-todos-mobile.mjs、test-home-workspaces.mjs、verify.mjs；手动输入多行待办确认行数（3-8）、条数与字数显示不变。

---

## 已核实、判定为必要成本或无需改动的路径（非问题）

- lib/map-engine/clients/cache.js（TtlCache.get 过期删除 + LRU 刷新、RateLimiter.acquire 串行链）与 clients/http.js（combineTimeout 每次请求一个 AbortController + 清理监听）：均为单次请求成本，未见循环/热路径重复；P-01 的问题在调用方每次新建客户端。
- lib/genui-bridge.js:23-47、60-101：skill 文件只在插件 apply 读取一次，提示词为常量，无热路径。lib/genui-host.js 的 componentReference 已按 skill 内容缓存（9495、9531-9534）；bundledSkillProvider 由 skills.registerProvider 在注册时调用一次（已核对 DSH 安装包 dsh-skill/src/index.ts:411-449 的 create(control) 只执行一次）。
- src/client/parts/40-apply.js:4430-4462 的 ackLiveRead 每 7s 一次 GET /fairy-skin/session-version，及宿主 lib/home.js:1611-1634 的 persistence.stat：这是“观看中输出”的已读确认探测，当前没有更细粒度输出事件可替代（syncSessionSignals 仅订阅 running/admission/restored 生命周期与聚合投影），属于已声明的必要低频成本，未列为问题。
- src/client/parts/40-apply.js:4368-4410 的 shell MutationObserver：流式 transcript 节点在 4378 通过 target.closest('[data-chat-flow]') 提前跳过，tools/test-shell-performance.mjs:124-134 已断言 1000 条流式记录只做 1000 次祖先查询、0 次结构/值同步；fairyOwns 跳过 fairyChrome 自身写入，避免自激。
- src/client/parts/30-map.js:165-169 的 installMapNavLinks 栅栏挂载突发：3 次扫描共享 rAF + 450ms + 1400ms，已有“已装饰跳过”（132）与 map 卡数据缓存（150-158）；fairyDropCoordinates 对已隐藏 details 直接跳过（84）。属于有界成本，未单列问题（可再将 fairyDropCoordinates 移到“未装饰”分支之后并仅为该卡首次装饰执行）。
- src/client/parts/35-diagram-interactive.js:391-447 的图表观察器：只在记录触及 [data-genui-mermaid] 或增强 SVG 断开时 rAF 合并扫描；touchesDiagrams 对普通流式/点击不调度扫描，已避免全文档逐帧扫描。
- lib/list-accel.js:132-178 的 header memo：每个会话一次 statSync 是本模块设计前提（一次 stat 换掉重复解压/解析）；382-413 的 cold 列表合并与 compose 是每次列表请求的线性合并，未见重复排序/重复全量扫描（除 P-14 的保存路径）。
- src/client/skin.css：效果声明已由 tools/build.mjs:113-213 拆到仅全特效加载的 early-fx.css（animation/transition/will-change/backdrop-filter 及 keyframes）；低特效有 off/paused 规则（514-516、1274-1291、1668-1675）；[data-fairy-fx=low] 规则保留在基础表；prefers-reduced-motion 将过渡降到 .01ms（1292-1298）。#fairy-bg 静态；fairy-todo-overlay 的 backdrop-filter 仅弹窗打开时存在且低特效关闭。section:has(.maplibregl-map)（3965/3994/4003/4009）与 [data-fairy-composer]:has(...)（2186/2769/3205）属于可进一步降低样式失效面的候选，但当前 DOM 规模下未测出显著开销，且改写 :has 需要 JS 同步标记与行为等价验证，暂列观察项。

---

## 建议立即落地清单

> 仅列不改变功能逻辑与渲染结果、且可用现有测试直接验证的修复项；按预估冲突风险从低到高排序。

| 顺序 | 问题 | 修复项 | 预计改动文件 | 冲突风险 | 现有验证 |
| --- | --- | --- | --- | --- | --- |
| 1 | P-10 | hostSelector/hostClassNames 按 token 记忆化（返回值不变） | lib/shared/host-classes.js | 极低（纯函数缓存；注意返回数组只读） | verify.mjs、test-shell-performance.mjs、test-map-page.mjs |
| 2 | P-04 | 高度芯片 data-show/data-expanded 写前比较 | src/client/parts/40-apply.js | 低（仅延迟同值写入） | test-composer-actions.mjs、test-shell-performance.mjs、verify.mjs |
| 3 | P-09 | 缓存 (pointer: coarse)/(hover: none) 的 MediaQueryList | src/client/parts/00-core.js | 低（测试若每次换 matchMedia 桩需改断言） | test-shell-performance.mjs、test-composer-actions.mjs、test-header-mobile.mjs、test-todos-mobile.mjs |
| 4 | P-05 | closeFairyPopovers 合并为一次 querySelectorAll | src/client/parts/40-apply.js | 低（节点操作语义一致） | test-composer-actions.mjs、test-menu-position.mjs、verify.mjs |
| 5 | P-19 | createJsonStore.write 返回 {value, rev}，去掉 writeSettings 第二次 jsonRevision | lib/index.js（writeSettings、writeWorkspaceView 调用点） | 低（返回值结构内部调整，对外路由不变） | test-settings.mjs、test-client-data.mjs、verify.mjs |
| 6 | P-26 | 待办弹窗 split 换行只做一次 | src/client/parts/20-home.js | 极低 | test-todos-mobile.mjs、test-home-workspaces.mjs、verify.mjs |
| 7 | P-14 | 列表头缓存单次序列化拼装（不做解析回环） | lib/list-accel.js（仅 saveHeaderCache） | 中低（需断言落盘字节/解析结果一致，补字节对比用例） | test-list-accel.mjs、verify.mjs |
| 8 | P-22 | fairyTileKey 缓存 URL 查询解析结果 | src/client/parts/30-map.js | 低 | test-map-page.mjs、test-map-skill.mjs、verify.mjs |
| 9 | P-12 | /home 快照只序列化一次并追加 rev 字段 | lib/home.js（composeSnapshot、snapshot、路由） | 中（需保证响应字节/字段顺序一致，建议加字符串相等断言） | test-home-performance.mjs、test-home-workspaces.mjs、verify.mjs |
| 10 | P-23 | GenUI assemble 工具清单只扫描一次（经 build 补丁生成） | tools/build.mjs + 构建产物 lib/genui-host.js | 中（构建锚点断言；需先 build） | node tools/build.mjs、test-genui.mjs、verify.mjs |

说明：P-01（地图路由复用客户端）与 P-02/P-03（values pass 节点/投影缓存）收益最大，但涉及跨请求缓存语义或较长的 values 热路径改造，建议单独排期并用新增计数测试锁定后再落地；P-15（飞书批量写）涉及失败/并发语义，需在 test-feishu-calendar.mjs 补充“轮次中途本地编辑不被覆盖”的用例。

## 待补 / 未完成核查点

- 未运行真实浏览器性能剖析（Chrome Performance/Trace）量化各问题实际毫秒数；频率判断基于代码触发路径与现有测试计数断言，未给出端到端耗时数字。
- src/client/skin.css 未逐行通读全部 4951 行：已做选择器/动画/过渡/:has/[class*=]/效果分层与关键片段定向审查，但未逐规则验证是否与宿主新构建类名冲突或存在冗余重复声明；:has 与 [class*=] 的实际失效成本未测，仅列观察项。
- lib/session-manager-client.js 仅核对生成方式（tools/build.mjs:221-236 无内容补丁）与 vendored 客户端中的明显定时器/observer 热点（vendor/session-manager/lib/client.js:1372-1390），未通读 vendored 客户端全部状态/渲染逻辑；P-25 为待评估的补丁建议，未实测。
- lib/genui-host.js 为构建产物，仅定向审阅装配钩子、资产路由、dsh-go native 面板与 fence feedback 注册路径；未逐行审阅其上游 fromMarkdown、spec 处理等大段代码（由 vendor/genui/lib/host.js 构建而来）。lib/client.genui.js 仅核对构建/补丁来源（tools/build.mjs:579-853），未逐行通读压缩代码。
- P-11、P-15、P-20、P-21 的补丁草案尚未应用（受不得改源码约束），其行为不变性为静态论证，落地后仍需按各节验证步骤复测。
