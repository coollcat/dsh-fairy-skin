# 皮肤模块代码精简审计报告

- 审计对象：`/home/ubuntu/dsh-work/dsh-fairy-skin`（Git `main`，基线 `600bbbd`）。
- 范围：`src/client/parts/*.js`、`src/client/skin.css`、`lib/index.js`、`lib/home.js`、`lib/list-accel.js`、`lib/install-root.js`、`lib/shared/*`、`lib/map-engine/**`、`lib/genui-bridge.js`、`lib/feishu*.js`、`lib/session-open-accel.js`、`tools/` 构建/测试脚本；`lib/client.js` 仅用于核对映射。
- 方法：Node + 全局 DSH 自带的 `acorn` / `acorn-walk` 与本机 `eslint-scope` 做作用域引用扫描（临时脚本在 `/tmp/slim-audit/`，未安装依赖）；全仓 `grep` 核对引用；`node tools/verify.mjs` 基线实测通过（exit=0）。未修改任何源码、构建产物、测试或 vendor，未提交。
- 结论：共 **18 项**（P0 0 项、P1 1 项、P2 4 项、P3 13 项）。P1 为 `installMapNavLinks` 已从客户端接线中移除，导致 30-map 的地图卡装饰逻辑成为死代码并回归文档约定功能。

> 历史快照：基线 0.4.1（600bbbd）；落地状态见 [README.md](README.md)，行号与状态不代表当前 HEAD。

## 问题总览

| 编号 | 级别 | 类型 | 位置 | 结论 |
| --- | --- | --- | --- | --- |
| A1 | P1 | 死代码/功能回归 | `src/client/parts/30-map.js:120-202`、`src/client/parts/40-apply.js:665-669` | `installMapNavLinks` 全客户端无调用，地图卡底图切换/侧栏按钮/点击联动失效 |
| A2 | P3 | 死常量 | `lib/shared/host-classes.js:49` | `HOST_TOKEN` 零引用 |
| A3 | P3 | 未用导入 | `lib/feishu-calendar.js:12`、`lib/map-engine/clients/amap.js:4` | `readFileSync`、`finiteNumber` 未使用 |
| A4 | P3 | 死代码/重复 | `lib/home.js:1403`、`lib/home.js:1217-1221`、`lib/home.js:1373-1377` | 无操作赋值；项目数组创建块重复 |
| A5 | P2 | 重复代码 | `lib/index.js:395-430` | early.css / early-fx.css 两个路由处理块近乎复制 |
| A6 | P2 | 重复代码 | `lib/feishu.js:94-109`、`lib/feishu-calendar.js:132-146` | 飞书 JSON 调用封装重复且超时语义不一致 |
| A7 | P2 | 重复/不一致 | `lib/feishu-calendar.js:1134`、`:1141`、`:1281` | OAuth 默认回调地址三处硬编码，配置优先级不一致 |
| A8 | P2 | 重复代码 | `lib/map-engine/clients/{amap,tencent,nominatim,photon}.js` | URL/query 拼装重复；Tencent 手写限速/TTL 缓存与共享模块重复 |
| A9 | P3 | 过度封装/重复 | `lib/index.js:1191-1198`、`:1208-1210` | 两个归一化 lambda 完全相同；`writeWorkspaceView` 仅一处调用 |
| A10 | P3 | 重复代码 | `lib/index.js:994-1007`、`:1028-1038` | 路线结果字段拼装两处重复 |
| A11 | P3 | 冗余校验/重复解析 | `lib/map-engine/tools/consolidated.js:16-20`、`:75-76`、`:106-107`、`:275-279` | `parseLngLat` 已校验坐标，外层 `isValidLngLat` 冗余；同名入参重复解析 |
| A12 | P3 | 重复代码 | `lib/genui-bridge.js:65-88` | 三个 skill 注册对象字段重复 |
| A13 | P3 | 重复表达式 | `lib/feishu-calendar.js:1117-1118` | `authorized`/`reauthRequired` 重复计算同一长表达式 |
| A14 | P3 | 重复代码 | `src/client/parts/10-shell.js:686-695`、`40-apply.js:2792-2796`、`20-home.js:100-116`、`40-apply.js:1243-1263` | 4 处局部重复分支/表达式 |
| A15 | P3 | 多余导出 | `lib/map-engine/clients/amap.js:11`、`lib/map-engine/config.js:4-5`、`lib/map-engine/geo.js:9`、`lib/shared/host-classes.js:58` | 无外部消费者的 export/再导出 |
| A16 | P3 | 测试脚本冗余 | `tools/support/dsh.mjs:4,6`、`tools/test-restore-policy.mjs:4`、`tools/test-header-mobile.mjs:34`、`tools/test-todos-mobile.mjs:37-38` | 未用导入/常量（不要求改测试，仅记录） |
| A17 | P3 | 未用 catch 绑定 | 客户端合计 97 处、`lib/index.js` 2 处、`lib/feishu-calendar.js` 2 处 | `catch (error)` 绑定未读，可统一为 `catch {}`（噪声大，建议单列） |
| A18 | P3 | CSS 死动画 | `src/client/skin.css:699`、`src/client/skin.css:2934` | `fairy-blink`、`fairy-low-enter` 在 skin.css 内无 `animation` 引用 |

## 详细发现

### A1（P1）`installMapNavLinks` 未接线，地图卡装饰成为死代码并回归文档功能
- 精确位置：`src/client/parts/30-map.js:120-202`（定义），`src/client/parts/40-apply.js:665-669`（当前仅安装 `installDiagramInteractivity`）。
- 问题描述：`installMapNavLinks()` 负责给对话地图卡添加底图切换 `<select>` 与「侧栏」按钮，并监听 `genui:fence-mounted` 与点击事件把选点镜像到右侧栏地图。当前客户端没有任何调用点，函数体从未执行；`lib/client.js:3282` 也只有定义没有调用，映射与源码一致。
- 证据：
  - 全仓 `grep -rn 'installMapNavLinks' src lib tools --exclude='client.genui.js' --exclude='maplibre.js' --exclude='session-manager-client.js'` 仅命中定义、`tools/verify.mjs:470`（作为切片边界）与 `tools/test-client-data.mjs:148`（测试里手动 `globalThis.install = installMapNavLinks` 调用）。
  - `git show ce86607 -- src/client/parts/40-apply.js` 显示该提交在 GenUI 懒加载重构时删除了 `const stopMapNav = installMapNavLinks(); ctx.effect(() => stopMapNav, ...)` 调用，之后未补回。
  - `docs/MAINTENANCE.md:93` 仍约定「对话卡片通过『侧栏』按钮与 `fairy:map-focus` 事件单向联动」；`30-map.js:191` 的 `fairy:map-focus` 分发与 `30-map.js:745-746` 的监听因此也永远收不到对话卡事件。
- 修复方案（恢复接线，补丁草案）：在 `src/client/parts/40-apply.js:665-669` 的 `installDiagramInteractivity` 调用之后加入：
  ```js
  try {
    track(installMapNavLinks());
  } catch (error) {
    console.warn('[fairy-skin] map nav links failed', error);
  }
  ```
  若确认该功能已被产品下线，则应删除 `30-map.js:120-202` 的整段函数并同步清理 `skin.css` 的 `.fairy-map-open`/`.fairy-tile-select`、`MAINTENANCE.md:93` 与 `test-client-data.mjs` 的 mapHarness；但现有文档与测试均指向保留，优先恢复接线。
- 行为不变性论证：本项是恢复已文档化交互，不属于「行为不变」精简；不恢复接线时现有自动测试仍通过（因为测试直接调用函数），这正是漏检原因。
- 验证步骤：`node tools/verify.mjs`；`node tools/test-client-data.mjs`；人工打开含 `maplibregl-map` 的对话地图卡，确认出现底图选择与「侧栏」按钮，点击地点后右侧栏地图跟随。建议后续在 `test-client-data.mjs` 增加「apply 后监听器已安装」断言（本次不改测试）。

### A2（P3）`HOST_TOKEN` 为确定死常量
- 精确位置：`lib/shared/host-classes.js:49`。
- 问题描述：`const HOST_TOKEN = /([A-Za-z0-9-]+)_([A-Za-z][A-Za-z0-9]*)/g;` 在模块内从未被读取；`hostSelectorText` 在 `lib/shared/host-classes.js:84` 自行内联了同款正则字面量。
- 证据：作用域扫描 `HOST_TOKEN` 读引用 0、写引用 1；全仓 `grep -rn -w HOST_TOKEN src lib tools` 仅命中定义行。
- 修复方案：删除 `lib/shared/host-classes.js:49` 一行。
- 行为不变性论证：无任何读取点，删除不改变 `hostClassNames`/`hostSelector`/`hasHostClass`/`hostSelectorText` 的输出；构建后 `lib/client.js` 仅少一个未执行常量。
- 验证步骤：`node tools/build.mjs && node tools/verify.mjs`（构建会校验 vendor 与 host-classes 展开结果）。

### A3（P3）两处未使用导入
- 精确位置：`lib/feishu-calendar.js:12`（`import { readFileSync } from 'node:fs';`）、`lib/map-engine/clients/amap.js:4`（`finiteNumber`）。
- 问题描述：`feishu-calendar.js` 全文没有 `readFileSync` 调用；`amap.js` 的 `finiteNumber` 导入未被使用（该文件使用 `nonNegativeNumber`/`optionalNonNegativeNumber`）。
- 证据：作用域扫描两文件 `ImportBinding` 读引用均为 0；`grep -n 'readFileSync' lib/feishu-calendar.js` 仅第 12 行；`grep -n 'finiteNumber' lib/map-engine/clients/amap.js` 仅第 4 行。
- 修复方案：`lib/feishu-calendar.js:12` 删除整行；`lib/map-engine/clients/amap.js:4` 改为 `import { nonNegativeNumber, optionalNonNegativeNumber, stringValue } from '../json.js';`。
- 行为不变性论证：仅删除未绑定到任何引用的导入，不改变模块求值或运行时逻辑。
- 验证步骤：`node tools/verify.mjs`；`node tools/test-feishu-calendar.mjs`；`node tools/test-map-engine.mjs`。

### A4（P3）`home.js` 无操作赋值与重复项目数组创建
- 精确位置：`lib/home.js:1403`（无操作赋值），`lib/home.js:1217-1221` 与 `lib/home.js:1373-1377`（重复块）。
- 问题描述：`mutate` 末尾 `if (scope === 'project' && op === 'add') store.projects[project] = store.projects[project] || [];` 在 `op === 'add'` 时 `listOf()`（1215-1223）已经创建并 push 了项目数组，且 1400-1402 只在空数组时删除，因此该行永远只把已存在的数组赋回自身。另两处 `if (!Object.hasOwn(store.projects, project)) Object.defineProperty(...)` 完全重复。
- 证据：`listOf()` 在 `add` 分支 1253 行调用 `push`，此时 `store.projects[project]` 必存在且非空；`grep -n 'store.projects\[project\] = store.projects\[project\]' lib/home.js` 仅 1403 行。重复块见 1217-1221 与 1373-1377 源码。
- 修复方案：删除 `lib/home.js:1403`；抽取 `function ensureProjectList(store, project) { if (!Object.hasOwn(store.projects, project)) Object.defineProperty(store.projects, project, { value: [], enumerable: true, writable: true, configurable: true }); return store.projects[project]; }`，让 1217-1222、1373-1378 复用。
- 行为不变性论证：删除的行在成功路径上不改变对象状态；`ensureProjectList` 与两处原逻辑逐字等价（包括 `__proto__` 等键使用 `defineProperty` 的保护）。
- 验证步骤：`node tools/verify.mjs`；`node tools/test-home-workspaces.mjs`（覆盖 todo 增删改、move、项目创建/清理）。

### A5（P2）early.css 与 early-fx.css 路由处理块重复
- 精确位置：`lib/index.js:395-412` 与 `lib/index.js:413-430`。
- 问题描述：两个 `ctx.webServer.register` 回调除 path、读取函数、404 文案外完全相同（同样的 404 头、200 头、content-type、immutable 缓存、content-length 计算与 `res.end`）。
- 证据：`lib/index.js:398-411` 与 `:416-429` 逐行对照，仅 `early`/`earlyFx`、`readEarly`/`readEarlyFx`、`'fairy early stylesheet unavailable'`/`'fairy effect stylesheet unavailable'` 不同。
- 修复方案：在 `installEarly` 内新增局部函数 `const registerCssRoute = (path, read, unavailable) => { ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path, handler: (req, res) => { const asset = read(); if (!asset.text) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end(unavailable); return; } res.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable', 'content-length': String(Buffer.byteLength(asset.text)) }); res.end(asset.text); } })); }; registerCssRoute('/fairy-skin/early.css', readEarly, 'fairy early stylesheet unavailable'); registerCssRoute('/fairy-skin/early-fx.css', readEarlyFx, 'fairy effect stylesheet unavailable');`
- 行为不变性论证：路径、状态码、响应头、响应体逐项保持；仅去掉重复代码，不改变任何路由契约。
- 验证步骤：`node tools/verify.mjs`；`node tools/test-settings.mjs`；手动请求 `/fairy-skin/early.css`、`/fairy-skin/early-fx.css` 核对 200/404 响应头。

### A6（P2）飞书 JSON 请求封装重复，超时语义不一致
- 精确位置：`lib/feishu.js:94-109`（`call`）、`lib/feishu-calendar.js:132-146`（`calendarCall`）。
- 问题描述：两者都做 `fetch(base + path, { method, authorization: Bearer, content-type: application/json, body?: JSON.stringify, JSON 解析, code !== 0 抛错, 返回 data || {} })`。差异：`call` 固定飞书域名、`AbortSignal.timeout(15000)`、抛 `Error`；`calendarCall` 先 `readGrant` 取品牌域名、无超时、抛 `FeishuError(code)`。
- 证据：`lib/feishu.js:95-108` 与 `lib/feishu-calendar.js:135-145` 结构一致；`calendarCall` 的 fetch 选项没有 `signal`。
- 修复方案：在 `lib/feishu.js` 导出 `export async function feishuJson({ base, token, method, path, body, timeoutMs, errorFactory })`，`call` 以 `{ base: API, timeoutMs: REQUEST_TIMEOUT_MS }` 调用，`calendarCall` 以 `{ base: brandBase(...).api, errorFactory: (message, code) => new FeishuError(message, code) }` 调用（保持 calendar 当前无超时；若要补超时需单列行为变更）。
- 行为不变性论证：按上述参数分别保留现有 base/错误类型/超时/错误文案；需注意 `calendarCall` 的 `readGrant` 仍在调用方读取，抽取后不改变授权读取次数。
- 验证步骤：`node tools/verify.mjs`；`node tools/test-feishu-sync.mjs`；`node tools/test-feishu-calendar.mjs`。

### A7（P2）OAuth 默认回调地址三处硬编码且优先级不一致
- 精确位置：`lib/feishu-calendar.js:1134`（`calendarStatus` 只读 env）、`:1141`（`beginCalendarOAuth` 读 env || config.oauthRedirectUri）、`:1281`（callback 读 env || config.oauthRedirectUri）。
- 问题描述：默认值 `'https://deeplab.icu/ds/fairy-skin/feishu-oauth/callback'` 在 3 处重复；`calendarStatus` 返回的 `redirectUri` 与真正发起授权时使用的地址可能不同。
- 证据：三行源码均含同一 URL；1134 行无 `config.oauthRedirectUri` 回退，1141/1281 行有。
- 修复方案：抽 `const DEFAULT_OAUTH_REDIRECT_URI = 'https://deeplab.icu/ds/fairy-skin/feishu-oauth/callback';` 与 `function oauthRedirectUri(config) { return process.env.FAIRY_FEISHU_REDIRECT_URI || config?.oauthRedirectUri || DEFAULT_OAUTH_REDIRECT_URI; }`，三处复用。若要求严格行为不变，`calendarStatus` 可保留 `process.env.FAIRY_FEISHU_REDIRECT_URI || DEFAULT_OAUTH_REDIRECT_URI` 的旧优先级，仅共享常量；推荐统一为同一函数并补测试。
- 行为不变性论证：共享常量无行为变化；统一 `calendarStatus` 回退到 config 会改变未设 env 且配置了 oauthRedirectUri 时的状态展示（更正确），需在测试中明确。
- 验证步骤：`node tools/test-feishu-calendar.mjs`；`node tools/verify.mjs`。

### A8（P2）地图客户端 URL 拼装与缓存/限速逻辑重复
- 精确位置：`lib/map-engine/clients/amap.js:176-181`、`tencent.js:104-109`、`nominatim.js:13-17`、`photon.js:12-16`；`tencent.js:141-146`、`:149-151`、`:183-185` 与 `lib/map-engine/clients/cache.js:28-45`、`:48-74`。
- 问题描述：四个客户端各自重复 `new URL(base + path)` + `for (Object.entries(params)) if (value !== undefined && value !== '') set`；Tencent 又手写 `throttle` 和 `geoCache.get/set`、`routeCache.get/set`，与共享 `RateLimiter`/`TtlCache` 的职责重复。
- 证据：`amap.js:177-181` 与 `tencent.js:105-109` 逐行同构；`nominatim.js:14-17` 与 `photon.js:13-16` 同构；`tencent.js:141-146` 手写间隔与 `cache.js:36-44` 的 `RateLimiter.acquire` 同类；`tencent.js:148-151`、`184-185` 手写缓存读取/写入。
- 修复方案：先在 `lib/map-engine/clients/http.js` 增加 `export function buildUrl(base, path, params) { const url = new URL(base + path); for (const [key, value] of Object.entries(params || {})) { if (value !== undefined && value !== '') url.searchParams.set(key, String(value)); } return url; }`，替换四处拼装（保留各客户端原有 base 与参数过滤规则）。Tencent 的限速/缓存改造涉及并发串行化语义变化，建议单独一轮：把 `TencentClient` 改为持有 `new RateLimiter(1000 / clamp(maxQps), options.now)` 并复用统一缓存助手，先跑 `test-map-engine.mjs` 核对请求次数与顺序。
- 行为不变性论证：`buildUrl` 严格等价于四处循环；Tencent 限速/缓存抽取属于 P2 后续，需逐项验证并发请求时序与缓存键，不与 URL 抽取同批上线。
- 验证步骤：`node tools/test-map-engine.mjs`；`node tools/verify.mjs`。

### A9（P3）`writeWorkspaceView` 单次包装与相同归一化 lambda
- 精确位置：`lib/index.js:1191-1198`、`:1208-1210`（唯一调用点 `:1244`）。
- 问题描述：`workspaceViewStore` 的 `normalizeRead` 与 `normalizeWrite` 是两个完全相同的函数表达式；`writeWorkspaceView` 只被 1244 行调用一次，仅转调 `workspaceViewStore.write(raw)`。
- 证据：`grep -n 'writeWorkspaceView' lib/index.js` 仅 1208 定义与 1244 调用；1191-1198 两段 lambda 源码逐字相同（`normalizeRead` 多一层 `raw && (raw.view ?? raw)` 解包，需保留该差异，不能直接合并！）。
- 注意：`normalizeRead` 对磁盘旧格式有 `raw.view ?? raw` 解包，`normalizeWrite` 直接接收 `raw`；两者并不完全相同，**不可**合并这两个 lambda。仅建议内联 `writeWorkspaceView`：把 1244 行改为 `const view = workspaceViewStore.write(body && (body.view ?? body));` 并删除 1208-1210。
- 修复方案：仅删除 `writeWorkspaceView` 包装（1208-1210），1244 直接调用 `workspaceViewStore.write`；保留两个 lambda 差异。
- 行为不变性论证：单次转调内联，输入输出完全一致。
- 验证步骤：`node tools/verify.mjs`；`node tools/test-compat-fixes.mjs`（含 workspace-view 相关回归）。

### A10（P3）`map-route` 路线响应字段两处重复拼装
- 精确位置：`lib/index.js:994-1007`（多站点 leg）与 `lib/index.js:1028-1038`（旧 from/to 响应）。
- 问题描述：两处都重复 `provider: typeof value.provider === 'string' ? value.provider : ''`、`distanceM: Number(value.distanceM) || 0`、`durationS: Number(value.durationS) || 0`、`geometry: mapLegGeometry(value)`、`steps: mapLegSteps(value)`。
- 证据：`lib/index.js:1000-1006` 与 `:1030-1037` 字段表达式一致。
- 修复方案：新增 `function mapLegView(value) { return { provider: typeof value.provider === 'string' ? value.provider : '', distanceM: Number(value.distanceM) || 0, durationS: Number(value.durationS) || 0, geometry: mapLegGeometry(value), steps: mapLegSteps(value) }; }`；leg 对象用 `{ mode, from, to, ...mapLegView(value) }`，旧响应解构 `...mapLegView(value)` 后保留 `ok/mode/from/to`。
- 行为不变性论证：字段名与取值表达式逐项相同，仅消除复制。
- 验证步骤：`node tools/test-map-page.mjs`；`node tools/verify.mjs`。

### A11（P3）地图工具坐标校验冗余与重复解析
- 精确位置：`lib/map-engine/tools/consolidated.js:16-20`、`:75-76`、`:106-107`、`:275-279`。
- 问题描述：`parseLngLat`（`lib/map-engine/types.js:13-19`）内部已调用 `isValidLngLat` 并返回 `null` 或合法点；`parsePoint` 中 `!isValidLngLat(coordinate)` 与 traffic 分支 `!isValidLngLat(parseLngLat(parts[0]))` 属于重复校验。路线 execute 中 `parseLngLat(args.origin)`/`parseLngLat(args.destination)` 在 75-76 行解析一次，106-107 行又各解析一次。
- 证据：`types.js:18` `return isValidLngLat(point) ? point : null;`；`consolidated.js:18` 在 `parseLngLat` 返回后再次 `isValidLngLat`；`consolidated.js:75-76` 与 `:106-107` 同参重复调用。
- 修复方案：`parsePoint` 改为 `if (!coordinate) throw ...`；traffic 改为 `if (parts.length !== 2 || !parseLngLat(parts[0]) || !parseLngLat(parts[1])) throw ...`；execute 中先保存 `const originInput = parseLngLat(args.origin); const destInput = parseLngLat(args.destination);`，用 `originInput ?? await clients.resolve(...)`，106-107 行改用 `originInput`/`destInput` 判空。
- 行为不变性论证：`parseLngLat` 返回非空即通过 `isValidLngLat`，因此校验结果等价；重复解析同字符串结果相同，无副作用。
- 验证步骤：`node tools/test-map-engine.mjs`；`node tools/verify.mjs`。

### A12（P3）GenUI 三个 skill 注册块重复
- 精确位置：`lib/genui-bridge.js:65-88`。
- 问题描述：三个 `scope.skills.register({...})` 都重复 `name/description/content/source: 'custom'/invocation: { modelInvocable: true, userInvocable: true }`，仅 path/resourceBase 可选。
- 证据：`genui-bridge.js:65-71`、`:72-80`、`:81-88`。
- 修复方案：局部 helper `const registerSkill = (skill, extra = {}) => scope.skills.register({ name: skill.name, description: skill.description, content: skill.content, source: 'custom', invocation: { modelInvocable: true, userInvocable: true }, ...extra });`，三个调用分别为 `registerSkill(genuiFull)`、`registerSkill(fairyMap, { path: FAIRY_MAP_SKILL_FILE, resourceBase: { kind: 'directory', path: FAIRY_MAP_BASE_DIR } })`、`registerSkill(fairyDiagram, { path: FAIRY_DIAGRAM_SKILL_FILE })`。
- 行为不变性论证：对象字段与顺序等价（spread 不覆盖已有 name/description/content；extra 仅 path/resourceBase）。
- 验证步骤：`node tools/test-genui.mjs`；`node tools/test-map-skill.mjs`；`node tools/verify.mjs`。

### A13（P3）`calendarStatus` 重复计算授权是否有效
- 精确位置：`lib/feishu-calendar.js:1117-1118`。
- 问题描述：`authorized` 与 `reauthRequired` 两行重复同一长表达式 `Boolean(grant && ((grant.accessToken && Number(grant.expiresAt) > Date.now()) || (grant.refreshToken && Number(grant.refreshExpiresAt) > Date.now())))`，且两次 `Date.now()` 可能跨毫秒不一致。
- 证据：`feishu-calendar.js:1117-1118` 源码。
- 修复方案：`const alive = Boolean(grant && ((grant.accessToken && Number(grant.expiresAt) > Date.now()) || (grant.refreshToken && Number(grant.refreshExpiresAt) > Date.now())));`，随后 `authorized: alive, reauthRequired: Boolean(grant && !alive)`。
- 行为不变性论证：除极端跨毫秒边界外结果一致，且消除了同响应内 `authorized` 与 `reauthRequired` 同时为真/假的潜在不一致。
- 验证步骤：`node tools/test-feishu-calendar.mjs`；`node tools/verify.mjs`。

### A14（P3）客户端四处局部重复分支/表达式
- 精确位置：`src/client/parts/10-shell.js:686-695`、`src/client/parts/40-apply.js:2792-2796`、`src/client/parts/20-home.js:100-116`、`src/client/parts/40-apply.js:1243-1263`。
- 问题描述与证据：
  1. `10-shell.js:686-687` 与 `:694-695` 重复 `card.closest('[data-conversation-session]')?.getAttribute('data-conversation-session') === sessionId`（两个函数内相同判断），可抽 `const isSessionCard = (card, sessionId) => ...`。
  2. `40-apply.js:2792-2796` 在两个分支重复 `compress.textContent = '压缩上下文'; compress.disabled = false; compress.removeAttribute('data-busy');`，可合并为 `resetCompress()`。
  3. `20-home.js:100-103` 与 `:113-116` 重复 `.then((response) => (response.ok ? response.json() : null)).catch(() => null)`，可抽 `const jsonOrNull = (response) => ...` 或 `fetchJsonOrNull`。
  4. `40-apply.js:1243-1246`、`:1254-1257`、`:1260-1263` 三个菜单入口都重复 `if (!trigger) return false;` 的前置校验；可抽 `const openMenuFor = (trigger, fn) => { if (!trigger) return false; fn(); return true; }` 或合并入口参数。
- 修复方案：按上述局部 helper 收敛，不改动事件监听注册与触发条件。
- 行为不变性论证：均为同表达式/同语句序列提取；但 `tools/test-shell-performance.mjs`、`tools/verify.mjs` 会按源码标记切片，改动后必须确认切片边界（如 `between(...)`）仍存在。
- 验证步骤：`node tools/verify.mjs`；`node tools/test-shell-performance.mjs`；`node tools/test-compat-fixes.mjs`。

### A15（P3）无外部消费者的导出/再导出
- 精确位置：`lib/map-engine/clients/amap.js:11`（再导出 `RateLimiter, TtlCache`）、`lib/map-engine/config.js:4-5`（`DEFAULT_TIMEOUT_MS`/`DEFAULT_MAX_QPS`）、`lib/map-engine/geo.js:9`（再导出 `isValidLngLat, parseLngLat`）、`lib/shared/host-classes.js:58`（`hostClassNames` 的 `export`）。
- 问题描述：这些名字在本模块内有使用或仅为历史兼容再导出，但全仓没有外部模块/测试导入它们；`DEFAULT_TIMEOUT_MS`/`DEFAULT_MAX_QPS` 仅在 `config.js` 内部读取，`hostClassNames` 仅在 `host-classes.js` 内部被 `hostSelector`/`hasHostClass` 调用。
- 证据：静态导入图 + `grep -rn -w 'DEFAULT_TIMEOUT_MS\|DEFAULT_MAX_QPS\|hostClassNames' lib tools` 仅命中定义/内部调用；`grep -rn "from '.*geo\.js'" lib tools` 未导入 `isValidLngLat`/`parseLngLat`；`grep -rn 'RateLimiter' lib/map-engine/clients/amap.js` 仅第 7、11、147 行（内部使用与再导出）。
- 修复方案：`amap.js:11` 删除整行再导出；`config.js:4-5` 去掉 `export`（保留 `const`）；`geo.js:9` 删除整行再导出；`host-classes.js:58` 去掉 `export`。注意：`tools/test-map-engine.mjs:6` 从 `geo.js` 导入的是 `gcj02ToWgs84, wgs84ToGcj02`，不涉及被删的两个名字；`createMapToolDefinitions` 被 `tools/test-map-engine.mjs` 导入，**不能**删。
- 行为不变性论证：只移除未被任何模块读取的导出绑定，模块内部函数/常量保留，运行时行为不变。
- 验证步骤：`node tools/verify.mjs`；`node tools/test-map-engine.mjs`；`node tools/test-genui.mjs`（host-classes 被构建内联）。

### A16（P3）测试脚本中的未用导入/常量（仅记录，不要求改测试）
- 精确位置：`tools/support/dsh.mjs:4`（`existsSync`）、`:6`（`isAbsolute`）；`tools/test-restore-policy.mjs:4`（`readFileSync`）；`tools/test-header-mobile.mjs:34`（`HEADER_UTILITIES`）；`tools/test-todos-mobile.mjs:37-38`（`BASE_PERSONAL`、`BASE_TOTAL`）。
- 证据：对 `tools/` 的作用域扫描读引用均为 0；`grep -n` 仅命中声明行。
- 修复方案：按需删除对应导入/常量；测试文件改动不属于本次源码精简范围，可与测试清理单列。
- 行为不变性论证：未读取的导入/常量不参与断言与浏览器注入；删除不改变测试逻辑。
- 验证步骤：改动后跑 `node tools/verify.mjs` 与对应 `node tools/test-*.mjs`。

### A17（P3）未使用的 `catch (error)` 绑定
- 精确位置：客户端拼接体共 97 处（分布在 `10-shell.js`、`20-home.js`、`30-map.js`、`35-diagram-interactive.js`、`40-apply.js`），`lib/index.js:319`、`:1621`，`lib/feishu-calendar.js:441`、`:760`。
- 证据：作用域扫描 `CatchClause` 绑定读引用均为 0；这些位置全部写作 `catch (error) { /* ... */ }`。
- 修复方案：逐文件替换为可选 catch 绑定 `catch { ... }`（ES2019+，Node 26 与浏览器均支持）；不建议与功能改动混在同一提交。
- 行为不变性论证：catch 绑定未被读取，省略绑定不改变控制流。
- 验证步骤：`node tools/verify.mjs` + 对应测试；改动面大，需逐文件确认无测试用源码正则匹配 `catch (error)`（`verify.mjs` 中确有源码断言，批量改前先 grep）。

### A18（P3）skin.css 中未被引用的 keyframes
- 精确位置：`src/client/skin.css:699`（`@keyframes fairy-blink`）、`src/client/skin.css:2934`（`@keyframes fairy-low-enter`）。
- 问题描述：自动扫描 `skin.css` 的 30 个 `@keyframes`，在 `animation`/`animation-name` 声明中未找到 `fairy-blink` 与 `fairy-low-enter` 的引用；`fairy-low-enter` 仅在 `lib/early-fx.css` 构建产物中出现定义（未核实是否有消费规则）。
- 证据：Node 扫描脚本输出 `unused keyframes: fairy-blink,fairy-low-enter`；`grep -n 'fairy-blink\|fairy-low-enter' src/client/skin.css` 仅命中两个定义行。
- 修复方案：确认 `lib/early-fx.css` 与 JS 内联样式均无引用后，删除 `skin.css:699` 与 `skin.css:2934` 起对应 keyframes 块，并重跑 build 核对 `early-fx.css` 无残留引用。
- 行为不变性论证：无规则引用时 keyframes 不参与渲染；删除后 CSS 体积减小。
- 验证步骤：`node tools/build.mjs`；`node tools/verify.mjs`；`node tools/visual-compare.mjs`（如基线可用）或人工检查低特效进入动画。

## 建议立即落地清单（不改变功能逻辑与渲染结果，可用现有测试验证）

| 顺序 | 编号 | 修复项 | 预计改动文件 | 冲突风险 | 验证命令 |
| --- | --- | --- | --- | --- | --- |
| 1 | A2 | 删除 `HOST_TOKEN` | `lib/shared/host-classes.js` | 低 | `node tools/build.mjs && node tools/verify.mjs` |
| 2 | A3 | 删除未用导入 `readFileSync`、`finiteNumber` | `lib/feishu-calendar.js`、`lib/map-engine/clients/amap.js` | 低 | `node tools/verify.mjs && node tools/test-feishu-calendar.mjs && node tools/test-map-engine.mjs` |
| 3 | A5 | 合并 early.css / early-fx.css 路由处理块 | `lib/index.js` | 低-中（`index.js` 高频改动文件） | `node tools/verify.mjs && node tools/test-settings.mjs` |
| 4 | A4 | 删除 `home.js:1403` 无操作赋值；抽取项目数组创建 helper | `lib/home.js` | 中（home.js 写路径，需完整回归） | `node tools/verify.mjs && node tools/test-home-workspaces.mjs && node tools/test-home-performance.mjs` |
| 5 | A9 | 内联 `writeWorkspaceView`（保留两个 normalize lambda 差异） | `lib/index.js` | 低 | `node tools/verify.mjs && node tools/test-compat-fixes.mjs` |
| 6 | A10 | 抽取 `mapLegView` 统一 route 响应字段 | `lib/index.js` | 低 | `node tools/test-map-page.mjs && node tools/verify.mjs` |
| 7 | A11 | 去掉重复 `isValidLngLat` 校验与重复 `parseLngLat` | `lib/map-engine/tools/consolidated.js` | 低 | `node tools/test-map-engine.mjs && node tools/verify.mjs` |
| 8 | A12 | 抽取 skill 注册 helper | `lib/genui-bridge.js` | 低 | `node tools/test-genui.mjs && node tools/test-map-skill.mjs && node tools/verify.mjs` |
| 9 | A13 | 合并 `calendarStatus` 的授权有效性计算 | `lib/feishu-calendar.js` | 低 | `node tools/test-feishu-calendar.mjs && node tools/verify.mjs` |
| 10 | A15 | 去掉无外部消费者的 `export`/再导出（保留 `createMapToolDefinitions`） | `lib/map-engine/clients/amap.js`、`lib/map-engine/config.js`、`lib/map-engine/geo.js`、`lib/shared/host-classes.js` | 低-中（需确认无动态导入） | `node tools/verify.mjs && node tools/test-map-engine.mjs && node tools/test-genui.mjs` |
| 11 | A16 | 删除测试脚本未用导入/常量（可选） | `tools/support/dsh.mjs`、`tools/test-restore-policy.mjs`、`tools/test-header-mobile.mjs`、`tools/test-todos-mobile.mjs` | 低 | `node tools/verify.mjs` + 对应测试 |

不建议进入本轮立即清单：A1（需恢复功能接线，改变运行时行为）、A6/A7（涉及网络超时与 OAuth 优先级，需明确行为口径）、A8 的 Tencent 限速/缓存改造（并发语义变化）、A14（触碰测试切片边界）、A17（大范围 diff，需逐文件核对源码正则断言）、A18（需先核实 `lib/early-fx.css` 引用）。

## 最值得落地的 3 项
1. **A1（P1）**：恢复 `track(installMapNavLinks())` 接线（或确认下线后完整删除并同步文档/测试）；当前是唯一影响真实用户功能的问题。
2. **A5（P2）**：合并 early CSS 双路由处理块，改动局部、无行为变化，减少 `index.js` 重复。
3. **A2 + A3（P3）**：删除 `HOST_TOKEN` 死常量与两处未用导入，零行为变化、最低风险，适合作为首批清理。

## 待补（本轮未完成核查点）
- `src/client/skin.css` 仅做了 keyframes/变量/完全相同规则块的自动扫描；重复选择器（如 `.fairy-chip` 的相同声明出现两次）与未消费 CSS 变量的逐条核对尚未完成，需精确行号后再立项。
- `tools/test-*.mjs` 未逐文件审计重复 harness；本轮只记录作用域扫描命中的未用导入/常量。
- 本机未安装 eslint，未跑 ESLint 规则；使用的是 acorn/eslint-scope 自写扫描，未覆盖“对象属性只写不读”等语义级死代码。
- `lib/genui-host.js`、`lib/client.genui.js` 等构建产物未纳入精简审计（仅核对映射）。
