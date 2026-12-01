# 维护规则

同类规则只保留一个写入点。下面三条是硬约定；改其中任何一条，只改一处，不要在多处复制。

## 1. 手机行几何 = CSS 自定义属性

`html[data-fairy-skin="on"]` 上的 token 是手机两排（chips 行 / 四控件行）的唯一尺寸来源：

- `--fairy-chip-h`、`--fairy-chip-font`、`--fairy-chip-radius`、`--fairy-chip-pad-x`：chip 与控件的尺寸、字号、圆角、横向内边距
- `--fairy-row-pad-top`：两排容器的上内边距；行高 = `--fairy-chip-h` + 它
- `--fairy-row-h`：桌面翼行高，派生自 `--fairy-chip-h`

`src/client/index.js` 的 inline lock（`lockPhoneRows` / `lockPhoneControl`）不写死数字：每次调用用 `getComputedStyle(document.documentElement)` 读同一组 token，回退值 28px / 11px / 7px / 8px / 6px（样式表落地前才用得上）。

- **改手机行大小 = 只改 token**。选择器、JS、inline `!important` 锁都不用碰，两排一起变。
- 行与 chip 规则里不再写裸 px 的高度/字号；宿主外壳注入 `button{min-height:44px}` 时，靠 token 算出的 `height/min-height/max-height` 三件套顶住。
- token 只在 `html[data-fairy-skin="on"]` 定义一次；`@media` 块里不要再覆盖行高类 token（旧覆盖已删）。
- **token 若要按断点变化**：CSS 会跟着媒体查询换档，inline lock 不会——它在组件挂载时读一次 token。必须同时让 lock 在宽度 / compact 变化时重跑（重新调用 `lockPhoneRows` / `lockPhoneControl`），否则样式表已换档、内联锁还停在旧值，两排高度对不上。

## 2. compact 标记必须在样式表末尾

compact 由**对话列宽度**触发：`src/client/index.js` 的 `syncCompact` 读聊天主列宽度（当前选择器 `.pI_x6G_mainPanel`），`width > 0 && width < 720` 时给 `<html>` 加 `data-fairy-compact`。触发条件是列宽、不是视口宽，所以只有「宽窗口 + 窄对话列」（两侧栏全开）才会进 compact。

`/* __FAIRY_COMPACT_CSS__ */` 必须留在 `src/client/skin.css` 的最后一个非空行；它后面只能有空行。

- 构建把它替换成「标记之前所有 `@media (max-width: 600px)` 块的 `html[data-fairy-compact]` 副本」：标记前有多少个手机块，就有多少份副本。
- 标记上移 → 其后的手机块没有 compact 副本：列宽低于 720px 时退回桌面布局（三翼挤在窄列里）。
- 标记缺失 → 构建直接报 `compact CSS marker missing`。
- 不要改 `tools/build.mjs` 的复制逻辑来替代位置约束。

## 3. vendored session-manager 有哈希校验

`vendor/session-manager/lib/client.js` 是 `dsh-session-manager` 客户端的逐字节拷贝，构建把它塞进本包 bundle；同一个插件又以 profile 依赖独立运行。两份不同步时，我们测的和发出去的就不是同一份代码。

- `vendor/session-manager/UPSTREAM.json` 记 `package` / `version` / `sha256`。
- 构建**先**校验 vendored 文件与 `UPSTREAM.json` 的 sha256，不一致就非零退出，不产出 `lib/`。
- `~/.dsh/profiles/web/node_modules/dsh-session-manager/lib/client.js` 存在且与 vendored 不同时只打印警告（构建要能在没装插件的机器上跑）；看到那条警告就意味着正在发的不是 profile 里的版本。

刷新（只拷 `lib/client.js`；版本号取自安装包的 `package.json`，sha256 取自新副本）：

```bash
node tools/vendor-refresh.mjs
node tools/build.mjs          # 由主构建者执行
```

## 4. 验证配方

采集与对比都用仓库里的脚本，不留一次性命令。参数：`BASE_URL`（默认 `http://127.0.0.1:3080`）、`TOKEN`（默认读 `~/.dsh-app-remote/web.token`）；输出目录用 argv 给。

1. `node --check tools/build.mjs && node --check tools/vendor-refresh.mjs && node --check tools/visual-baseline.mjs && node --check tools/visual-compare.mjs`
2. 改代码**之前**截基线：`node tools/visual-baseline.mjs baseline`（目录名自定义，省略时默认 `visual-baseline/`；基线目录不要就地覆盖）
3. 改完构建（由主构建者跑 `node tools/build.mjs`）
4. 同条件复测：`node tools/visual-baseline.mjs after`（默认目录 `visual-after/`）
5. 对比：`node tools/visual-compare.mjs baseline after` → `after/compare.json` + 像素差图 `after/diff-*.png`

采集口径：7 档 360 / 393 / 412 / 600 / 700 / 900 / 1440，light 主题，≤600 走 mobile，motion=low；每档等 `document.fonts` 加载完且 `.fairy-mobile-model` 文本非空（footer 晚挂载会让卡片高度差 28px，变成假差异）；每档把 rect / computed 属性 / token / a11y 写进 `measure.json`，截图 `w-<宽>.png`、`card-<宽>.png`；393 额外拍一次敌意注入（`button{min-height:44px !important;height:40px !important;font-size:14px !important;padding:8px 12px !important}` + `.fairy-mchip{min-height:26px !important}`），1440 额外同步强制 `data-fairy-compact` 采一组。

判定：`compare.json` 的 `geometry` 为空、`pixel` 每项 `diffRatio` / `hardRatio` 为 0（全页整图允许 ≤0.05% 的抗锯齿噪声；尺寸不一致会报 `sizeMismatch`）、`a11y` 每档 `same: true`、`errors` 里没有 pageerror。唯一已知例外是 **700px 档**：它走 compact 分支，而 compact 现在共用手机配方，卡片整体上移 10px（`margin-bottom` 10→0）并收窄 gap 与边框——这是预期差异，逐条核对后记进回归记录。

## 5. 手机上改动看不到时

宿主把 `early.css` 与客户端 bundle 都当静态资产缓存，不整页重载就会继续跑旧样式/旧 JS。手机上先**整页重载**（地址栏重载或关掉标签页重开，下拉刷新不算），再判断改动有没有生效。

## 6. 设置写路由的 origin 判断（跨设备同步的前提）

`lib/index.js` 的 `/fairy-skin/settings` 是**写**路由，靠 `sameOrigin()` 防 CSRF。它**绝不能**再退回「`origin === ctx.webServer.getOrigin()` 精确匹配」：

- `getOrigin()` 只返回绑定地址 `http://127.0.0.1:3080`。用户从 `localhost:3080`、手机隧道域名、其它端口打开 GUI 时，POST 的 `Origin` 都不是这个值 → 403（GET 不受限，所以症状是「读得到、写不进」，换设备全显示默认插件）。
- 现在的实现：先看浏览器自动带的 `Sec-Fetch-Site`（`same-origin`/`same-site` 放行、`cross-site` 拒绝），缺失时才回退到 loopback 主机名或精确 `getOrigin()` 匹配。`tools/test-settings.mjs` 里「same-origin fetch from tunnel origin accepted」与「cross-site write still rejected」两条守住这两个方向，改这个函数必须让单测全绿。
- 客户端 `SETTINGS_ENDPOINT` 用相对路径 `/fairy-skin/settings` + `credentials: 'same-origin'`，会带上 `Sec-Fetch-Site`；不要改成绝对 URL 或跨域，否则这条判断失效。

服务端改动需要宿主重新加载插件才生效；白天不动在用的 3080 实例，改完先跑 `node tools/test-settings.mjs`（route 级、无需重启），重启排维护窗口。

## 7. 皮肤开关只关装饰，不关 GenUI / 地图能力

`enabled`（宿主 `settings.json`，默认 true）是唯一持久化的皮肤装饰开关。关掉它时：
- 宿主 `webserver/index-inject` **不注入 early.css、不注入 workspace-view 种子**，
  只注入 `earlyScript(false)` 标记脚本（必须保留，否则全新设备读不到开关、会闪一下皮肤）；
- 客户端先应用 GenUI 并注册其 disposer，再在 `if (!enabled)` 处提前 return；之后所有 skin
  逻辑（翼、观察器、心跳、manager 预取、视图同步）都在 return 之后；
- 只挂 `FairyDisabledCard` 到 settings.section（内联样式，因为此时没有 early.css）。
- GenUI Host/Client、`fairy_map_*` 工具、`genui` / `genui-full` / `fairy-map` skill 与常驻提示
  仍可用；设置文案必须明确这一点，不能宣称“全部关闭”。
- 旧的 `localStorage.dsh-fairy-skin=off` 已废弃，不要再读；`?fairy=on|off` 只是单标签
  排障覆盖，不写宿主。要跨设备的开关一律走 `/fairy-skin/settings` 的 `enabled`。

## 8. 发送键显示权 = CSS mode marker

`data-fairy-compact`（聊天列 <720px，典型是平板同时开右侧栏）必须按手机组合走：隐藏
`.fairy-send` 代理，恢复原生 `.uV2eYG_primary`。宽列触屏平板用代理，桌面/手机用原生键。

`updateRunningFlag` 只在 card 上写 `data-fairy-send-mode="fairy|native"`，**不再写 inline
`display`**。宿主 React 会在 Send/STOP/发送中之间替换 `.uV2eYG_primary` 节点；旧的
`sendDisplayCard/mode` 缓存只认 card 和布局，节点替换后不会重新隐藏/恢复，曾导致原生键消失、
代理继承不到平板定位而落到卡片左上角。CSS 按 mode marker 控制显示，新节点自动命中。
`syncCompact` 切换标记后立即调用 `updateRunningFlag`，不能等 1.5s 心跳。

## 9. 命令 chip 只点原生 `+`，不写字

`src/client/index.js` 的 `openCommandMenu` 是唯一入口：优先 `button.uV2eYG_add.click()`（宿主
`toggleCommandMenu` → 在 caret 处开菜单，草稿不动）；只有输入框为空时才 `writeComposerText('/')`。
`writeComposerText` 在 Lexical 里是「全选后 insertText」，拿它切命令会把用户已输入的内容替换掉
（0.3.12 前桌面翼和手机 `/` 两处都是这个 bug）。改这两处时不要直接调 `writeComposerText('/')`。

## 10. 工作区侧栏视图：宿主权威 + head 种子

原生 `dsh.workspace.view.v5` 仍是 localStorage store，不能改宿主的 store 实现。跨设备真源是
`~/.dsh/storages/fairy-skin/workspace-view.json`：

1. `lib/index.js` 在 `webserver/index-inject` 里把该文件序列化成一个 `<head>` 内联脚本
   （`workspaceViewScript`，已转义 `<` / U+2028 / U+2029），在原生 store hydrate 前覆盖
   localStorage——这是唯一能避免「先按默认渲染再跳变」的时机。
2. 客户端包 `Storage.prototype.setItem`，只拦这个 key，debounce 500ms 同源 POST 回
   `/fairy-skin/workspace-view`；启动时把本地现值再 POST 一次，用于首次种子和失败重试。
3. 方向是「宿主 → 本地」，不要反过来做「本地先赢」：否则两台设备会拿各自的旧快照互相回滚。
4. 路由只收 `groupBy/orderBy/archivedFilter/groupExpansion/sessionOrderByAccount`，有大小上限
   和 0600 文件权限；`tools/test-settings.mjs` 覆盖读回、跨站 403、脏形状拒绝与种子脚本注入。
5. **种子必须补齐全部字段**：原生 store 的 rehydrate 是 `setState(JSON.parse(...))` **替换**，
   不是与 `init()` 合并。只写 `groupBy/orderBy` 会让 `sessionOrderByAccount` 变成 undefined，
   侧栏 `retainAccountKeys` 立刻 `Object.entries(undefined)` 抛错，整个 `sidebar.workspaces` 槽崩溃
   （工作区树消失）。`completeWorkspaceView()` 负责补齐，读/写/种子三处共用；不要绕过它直接
   `JSON.stringify(view)`。0.3.12 首次上线时踩过这个坑，修好后在 route 测试里锁住字段全集。

## 12. 原生菜单定位：anchor 为主，JS 兜底为辅

三种宿主菜单（workspace / preset / permission）的 portal 都是 BODY 下
`[role="menu"][class*="_portal_"]`。`src/client/index.js` 有两条互斥路径：

1. `anchorSupported`（`CSS.supports('anchor-name', ...)`）：把宿主 portal 的 `position-anchor`
   名字镜像到可见 chip，让宿主 CSS 贴着 chip 摆——无坐标、无计时器。
2. `!anchorSupported`（部分 App WebView）：`MutationObserver` 捕获新挂载的原生 portal，复用
   `placeFloating(portal, chip)` 定位；portal 打开期间用 `ResizeObserver` 跟踪 portal/chip
   尺寸变化，并监听 window/visualViewport resize/scroll，rAF 重定位。关闭/替换时断开跟踪。

硬约定：只有 `!anchorSupported` 分支安装坐标跟踪；两条路径共用一次性 pending anchor 归属校验。
只匹配新加的原生 portal，别碰 Fairy 自绘浮层（无 `_portal_` 类）；`tool` 命令菜单仍走原生 `+`
（见 §9），不受此处影响。`openNativeMenu` 设置 1.2s 过期的一次性 pending anchor，并记录被点
trigger；portal 的 `position-anchor` 必须与 trigger 父链的 `anchor-name` 一致才消费，无关 body
portal 不会被吸到上次 chip。浏览器能力检测是唯一开关，不要改成按 UA / 设备判断。验证用覆写
`CSS.supports` 模拟无 anchor，跟有 anchor 的落点逐档对比。

## 11. 会话列表加速（宿主侧，`lib/list-accel.js`）

`/api/session/list` 是每次开页都要走的一次宿主扫描，成本与「存档会话数 × 每个会话的头部解析 + 投影视图」
线性相关。578 个会话时实测 3–4.6s（宿主同时在跑 Agent 时更慢），侧栏工作区行先出来、会话行要等。
fairy 把工作区树用 `<head>` 种子先画出来，所以这个等待被放大了——但慢本身是 DSH 默认行为
（客户端 `refreshList()` 每次整页都重新拉全量，宿主没有列表缓存；SQLite 索引只服务 `search`，
`listSessions` 仍走 persistence 全量扫描）。所以加速放在宿主侧、随 skin 一起发。

两个补丁都打在实时服务的原型上（`installListAccel`），不改进 DSH 安装目录：

1. **冷行缓存**：包住 `sessionController.listState.list()`（`ApiSessionList`）。实时会话永远现场
   `summaryFor()`，只有「冷」行（存档日志）进缓存；缓存按 120s TTL + `session/disposed` 事件做
   stale-while-revalidate。`session/created` 不扫冷库（新会话已在 live registry），3 秒 warm 只在
   冷缓存仍为空时执行；`disposed` 时先把最后一份 summary 插入有序冷表，避免「代理刚休眠、侧栏就少一行」。
2. **头部 memo**：包住 `sessionPersistence.readGenerationHeader()`（仅列表路径，`expectedId` 非空
   的开页路径绕过），按 `size:mtimeNs:ino` 校验，追加/替换都会 miss；同一 path+revision 的并发解析合并。

硬约定：

- **不要把实时行放进缓存**。实时行的 `running/updatedAt/blank/标题` 来自内存投影，缓存住会直接
  让侧栏状态停在上一秒；`compose()` 每次都重算它们。
- **`_request`/`remoteAccess` 过滤不在这层**：控制器在 `list()` 之后按 peer 过滤，别把过滤后的
  结果缓存起来——那会把一个 peer 的可见集合泄漏给另一个。
- **失效键是事件 + TTL，不是「每次请求都重扫」**：`session/disposed` 触发后台重扫（5s 节流），
  刷新期间发生的事件置 dirty 并补一次扫描；外部进程往同目录写日志不在覆盖范围内，靠 TTL。
- **失败不改变原生语义**：首次前台扫描失败/取消继续抛错；live summary 失败回退原生 `list()`；
  后台刷新失败才保留旧冷行。补丁注册 `ctx.effect()` 清理，卸载时恢复原型和事件监听。
- **总开关关闭时不安装补丁**；`FAIRY_SKIN_LIST_ACCEL=off` 也可整体关掉，用于对照实验与排障。
- 形状不对（方法改名/换实现）时补丁自动退回原方法并打一行 `[fairy-skin] list accel ...` 到 stdout
  （插件 logger 的 info 可能被级别过滤，排查看 stdout）。
- 宿主只会在**启动时**加载 `lib/index.js`；改完这篇代码要重启宿主（维护窗口）才生效，热挂载只在
  验证时用临时行，验证完删掉（本仓库不留一次性探针行）。
- 验收：`node tools/test-list-accel.mjs`（纯单测，无需宿主）；改代码前后用
  `node tools/bench-list.mjs` 量 `list()` 的耗时与 miss 数。

## 12. 订阅余额：key 不出宿主，provider 配置单一真源

左下角余额按钮只发 `GET /fairy-skin/balance?provider=<id>`。宿主 `lib/index.js` 的 `BALANCE_PROVIDERS`
是 provider → `{ref, url, kind, browserUa}` 的唯一写入点；加一家就在这里加一条，客户端 `BALANCE_CYCLE`
只写循环顺序，不写 URL / 凭据名。

- **绝不把 key 送到浏览器**：宿主用 `ctx.get('credentials').resolve(ref)` 解析
  `OPENCODEGO_API_KEY` / `DEEPSEEK_API_KEY`，route 只回传派生数值（余额金额或额度百分比）。
  `tools/test-balance.mjs` 断言响应串里不含 key。缺 key 回 `{ok:false}`，不要编造 0。
- **opencode.ai 必须带浏览器 UA**：默认 fetch 签名被 Cloudflare 1010 拒；`browserUa:true` 的 provider
  才加 `BALANCE_UA`，DeepSeek 直连不需要。改 UA 前先用真实 key 打一次 `/zen/go/v1/usage` 验证。
- **opencodego 没有金额余额接口**：只有 `/zen/go/v1/usage` 的 rolling/weekly/monthly 用量百分比；
  显示的是剩余额度（100−used），不是钱。DeepSeek 官方才有 `/user/balance` 的 CNY/USD 金额。
- **限流**：30s TTL + in-flight promise 去重，别让循环点击每次都打上游；这是读接口，不做轮询。
- **当前选项**：`balanceProvider` 走 Fairy settings（`oneOf off/opencodego/deepseek`），
  与工作区视图同一套 host 持久化 + localStorage 首屏镜像；不要另起 localStorage-only store。
- **布局**：`sidebar.footer.action` 是 flex **row** slot。余额按钮必须和工作区按钮装进同一个
  `fairy-footer-stack`（flex column）里注册成一个 slot entry，`order:28` 那种独立注册会被排到左边。
- 验收：`node tools/test-balance.mjs`（route 级，mock 凭据 + fetch，无需重启）；改宿主代码要重启
  3080 才生效（维护窗口），客户端 bundle 重 build + 整页重载即可。

## 13. 提示词优化：按钮在原生发送键左侧，模型调用只在宿主

输入框右下角（发送键左边）的「优化提示词」按钮注册在
`conversation.input.right` slot（`id: fairy-optimize`），CSS 给它 `order:1` 才能排在
MCP 快速调用之后、紧贴发送键。不要用 DOM 探测别的插件按钮来定位；slot 的绝对定位
已按断点分好，新增按钮只是让 slot 向左变宽。

- 浏览器把 `{text, sessionId, model}` POST 到 `/fairy-skin/optimize-prompt`；
  `model` 是输入框当前选中的 `{provider, model}`（来自
  `modelDirectories.directoryFor(sessionId).store...current`），只是 UI 上已经可见的
  标识，没有 key / 连接信息。宿主按 **Fairy 设置 `optimizeProvider`+`optimizeModel`
  > 浏览器送来的当前模型 > `agentDefaultModel.currentSelection()`** 解析，经
  `ctx.llm.prepareCall(stream)` 完成改写。设置面板「提示词优化」里的下拉框指定固定模型，
  留空即跟随输入框当前模型。`cleanModelId` 对浏览器送来的 id 做空白/控制字符过滤。
- 优化成功后同一个按钮切成 **撤回**（绿色回退箭头）：点它会把原文写回输入框。
  之后用户继续编辑，字符多重集 Dice 距离超过 0.35 就把按钮还原为「优化提示词」，
  避免撤回覆盖已改写的内容。我们自己写回时文本等于快照，不会误触发。
- 插件目录不在 DSH 安装树里，`@deepseek-ai/dsh-llm` 不能从插件自身目录解析。
  `loadLlmHelpers()` 用 `process.argv[1]` 的 realpath 定位 `<install>/lib/bin.js`，
  再从那个锚点动态 import。不要改成静态 import（会 ERR_MODULE_NOT_FOUND）。
- **opencodego 必须带 sessionId**：它把 `x-opencode-session` 当路由键，缺了会 400
  `MissingSessionID`。客户端优先取 `[data-conversation-session]`，新对话用
  localStorage 里的稳定 `dsh-fairy-optimize-sid` 兜底；`sessionId` 走
  `/^[A-Za-z0-9_-]{1,128}$/` 白名单后再进 stream options。
- `OPTIMIZE_MAX_CHARS` / `OPTIMIZE_BODY_LIMIT` / 45s 超时是硬上限。系统提示词
  (`OPTIMIZE_SYSTEM`) 要求：整理格式与结构；把含糊/不准确的描述改成确定性表述
  （去除「可能/大概/适当」等模糊语，给出明确条件与验收标准，不臆造事实，无法证实
  的断言改写成「检查/确认…」指令）；把模糊内容展开为具体描述（明确范围、输入输出、
  步骤、格式、边界与成功标准，结果允许比原文长）。只输出改写后的提示词，不回答问题、
  不加包裹用的 markdown 围栏或前言。流式结果用 `BlockAssembler.blocks()` 取 text 块拼回；
  空结果带 finish reason 报错，便于排障。
- 路由是宿主代码：改完要重载宿主（改 profile 的 cordis.patch.yml 触发，或重启），
  客户端 bundle 仍要整页重载。验收：`node tools/test-optimize.mjs`（校验路径 + 模型解析顺序）。
- **设置卡里的「提示词优化模型」下拉必须不依赖会话**（2026-11-24）。设置卡的组件定义在
  `apply(ctx)` 之外（组件在 852 行之前），那个作用域里既没有 `ctx` 也没有
  `activeSessionId()`，原先的取列表代码被 `try/catch` 吞掉，下拉只剩「跟随输入框当前模型」，
  在首页/新对话打开设置时永远选不到供应商。现在通过模块级 `fairyCtx`（`apply` 里赋值）
  先走 `modelDirectories`（有会话时带出 provider 失败态），没有再走
  `remote.session.modelCatalog()` 全量目录；已存但不在目录里的组合显示为「不可用」项，
  而不是悄悄变回「跟随」。改这两条链路时保持「无会话也能列出全部供应商」这个验收点。
- 写回输入框要**校验**：`document.execCommand('insertText')` 即使编辑器没接收也返回 true，
  而 Lexical 要到 100–300ms 后才把草稿提交成文本。`writeComposerTextVerified()` 轮询
  约 600ms（忽略空白差异）再判定，失败才重试一次；未落地就说「写回失败」，不再假报成功。
  成功 toast 带上实际使用的 `provider · model`（固定设置 > 输入框当前模型 > 宿主默认），
  供应商用错时可以当场看出来。

## 14. Composer skin is scoped to the decorated card, not to every host card

Fairy's JS decorates exactly ONE composer — the **visible primary** `[data-composer-card]`
(`findComposerCard()` / `composerCardNode()` / `syncComposerStructure()`). The selector rejects
undisplayed, `visibility:hidden`, zero-size and offscreen cards, restricts active-session
matching to the main panel/seat, and always prefers that primary card (including a
sessionless new-chat hero) over embedded `[data-sidebar-chat]` composers. It is the only
card that gets wings, mobile chips, `fairy-send`, and the placeholder override, and it is
the only card marked `data-fairy-composer` (`COMPOSER_ATTR`). Session identity comes only
from that selected card; a sessionless hero returns an empty id instead of borrowing an
embedded child's `[data-conversation-session]`. Prompt optimization uses the same helper.

Therefore **every composer layout rule in `src/client/skin.css` must key on
`[data-fairy-composer]`**, never on bare `[data-composer-card]`. A second/embedded
composer (agent-team chat, subagent sidebar chat `data-sidebar-chat`) has no wings;
applying the wing-width grid (`grid-template-columns: var(--fairy-wing-l) … var(--fairy-wing-r)`)
to it reserves ~410px of empty wing columns in a ~499px card, squeezing the input to
a few px — the placeholder clipped to `发…`, send floating mid-card. Scoped rules let
such cards fall back to stock DSH, which is fully functional.

The one intentional exception is the boot visibility gate
`html[data-fairy-skin="on"]:not([data-fairy-ready]) [data-composer-card]{visibility:hidden}`:
it must stay global so no undecorated card flashes before the first skinned card is
ready. `syncComposerStructure()` calls `revealGate()` **before** computed-visibility
selection, and decoration runs after the gate is released; a wing failure must leave the
native composer usable. HMR cleanup keeps `data-fairy-ready` while the host-served
`early.css` remains, otherwise the old apply would re-hide the composer before the next
apply. New composer rules must not weaken it. Build duplicates `@media (max-width:600px)`
blocks under `html[data-fairy-compact]`; keep selectors keyed on the marker there too.
`data-phase` / `data-content-phase` changes on the main panel or composer seat queue a
structural pass immediately, so settling→visible does not wait for the heartbeat.
Outer composer gutters are zero on left, right and bottom: the canonical rule at the
end of `skin.css` resets bottom padding/margin on seat, stack, root and card after all
responsive overrides; do not reintroduce per-breakpoint bottom spacing.
`tools/verify.mjs` ("Composer skin scoped to the decorated card…") fails the build if a
global composer-card layout rule reappears. Live check: on agent-team/subagent chat the
embedded composer shows the full placeholder and native controls, not `发…`.

## 15. 公共层与对话宽度把手

同类实现只保留一个写入点：

- 宿主 JSON 持久化统一走 `createJsonStore` / `writeAtomicJson`；settings 与 workspace-view 只保留各自的 normalization 和响应形状。
- `/fairy-skin/*` JSON 路由统一走 `registerJsonRoute` / `readJsonBody`；方法白名单、CSRF、体积上限和 JSON 解析不要复制到各 handler。
- 客户端可见会话与当前模型读取统一走 `findVisibleConversationId` / `readCurrentModel`；上传附件、定时操作按钮、时间解析、输入框展开分别走 `openAttachmentPicker` / `makeTimerActions` / `nextTimeAt` / `toggleExpanded`。
- 测试桩与浏览器启动分别走 `tools/support/host-test.mjs`、`tools/support/browser.mjs` / `dsh.mjs`；不要重新写死本机绝对路径。

对话宽度把手只能属于**当前可见的** `.EvIC1a_column`。宿主会保留隐藏/历史对话列，旧实现取第一个列，偶尔把把手挂到错误列上，看起来就像跑进文字区。现在 `ensureChatResizer` 按可见 session 选列、打 `data-fairy-chat-column` 标记、删除其它列的旧把手，并监听父容器变化；CSS 只保留一套 canonical 规则，12px 命中区完全位于列外 18px gutter，左侧发丝线镜像。改这里必须让 `tools/verify.mjs` 的 “Width grips belong only…” 通过。

## 16. 客户端热路径

- 输入事件只走 `queueComposerInput` → `syncComposerInput`（空状态、输入框高度、把手位置），不再触发整页 `runValues()`；完整同步仍由结构、chrome、设置和会话变化驱动。
- 主 Observer 只在 `structural || relevant` 时置 `pendingValues`；会话流式文本、无关 body portal 不排队全量同步。原生菜单 Observer 没有 pending 菜单时不探测新 portal。
- `runValues()` 内 `activeSessionId()` 使用帧级缓存；宽度列只在会话切换、结构变化或断连时重扫，不在 1.5s 心跳里每次遍历所有列。
- 所有重复样式/属性写入先比较；hero lift 用上一次平移值算术还原，避免写 0 → 强制布局 → 读；toast 与 composer popup 复用/在 `clearWings()` 移除。
- `will-change` 仅保留给 full + eye-on 动画层；已无 JS 引用的旧 CSS 类不要恢复。

## 17. 平板 IME 上浮与 hero 原生注入

**IME**：平板/WebView 弹键盘时缩小的是 `visualViewport`，`100dvh` 布局高度不变，原生
composer seat 会留在键盘后面。`syncViewport()` 因此同时写两个根状态：

- `--fairy-vvh`：可视高度（弹窗/hero 用）。
- `--fairy-keyboard-inset` + `data-fairy-keyboard`：**仍需上浮的剩余高度**；CSS 只对
  `[data-composer-seat]` 做 `translateY(-inset)`。

判定条件只有一个写入点：`pointer: coarse`、`layoutHeight - visibleHeight > 120`、`scale ≈ 1`
（排除浏览器工具栏与双指缩放）。**不要把 `offsetTop` 从高度差里减掉**：宿主把 visual viewport
平移到键盘位置时会让差值归零，键盘被误判成"没打开"，卡片停在键盘上沿之上，宿主预留的
上下文行（`composerStack padding-bottom 32px` + dock 22px）就露成空隙。键盘高度只用于识别，
实际位移取「**composer card** 未变换底边 − (`visualViewport.height + offsetTop`)」的**带符号**
差值：正值上抬、负值下移，卡片底边始终贴齐键盘上沿；不要测 seat 底边，seat 可能含有卡片下方的
隐藏原生行。IME 期间 CSS 同时清零 `composerStack` 底部 padding 并隐藏 `[data-composer-dock]`。
测量时加回上一次 `--fairy-keyboard-inset`，保证键盘动画多帧内收敛。`visualViewport.resize/scroll`
走 rAF 复测；键盘打开期间还 capture 内部 `scroll`，因为宿主可能在 viewport 发布后异步滚动输入框。
键盘首次打开后最多再复测 3 帧，心跳在键盘期间再次校正，覆盖宿主不派发 viewport/scroll 的布局调整。
**不要在会话/工作区节点上记状态**——换工作区后新挂载的 seat 必须靠根属性首帧生效；也不要改成改布局
高度，键盘动画会每次都触发 reflow。`viewportSyncHook` 会重跑输入框高度与高度手柄定位，否则键盘弹起后
仍要等一次输入事件。

**hero 原生注入**：`.wSkVaW_heroWorkspaceRow` 只允许隐藏 fairy 自己替代的两项——原生
`.pXSMma_workspace` 与 `[data-slot="conversation.hero.agentPreset"]`，用 `visibility:hidden`
（agentPreset 的 slot 是 `display:contents`，`opacity` 不生效，会把原生模式 chip 放出来）。
`conversation.hero.options` 是第三方注入点（forge 的 Git 分支 chip / New worktree），必须保持
可见且 `pointer-events:auto`；不允许再对整行写 `opacity:0`。

**进入会话/发送后不拉起 IME**：宿主会在 composer 挂载、发送清稿或运行结束时自动聚焦，
触屏上可能反复弹出输入法。`userInteracted` 表示“当前这次输入意图”的焦点许可，不是永久授权：
只有直接点 `[data-composer-input]` 或输入卡空白区才置位；其他 `pointerdown`、输入框
`focusout` 和工具栏 `blurComposer` 都会撤销。fresh 判定同时记录时间与具体 input 节点，避免
旧会话授权漏给新卡；会话复位比较 active / visible session，`syncComposerStructure` 换卡时
也复位，但保留用户已抢在 rAF 前完成的真实输入点击。`focusin` 只 blur 可文本输入节点，不碰
宿主用于维持键盘位置的非编辑 card 焦点。发送键 `click`、排队成功和定时建档清稿都立即撤销
许可并 blur；排队清稿前还要校验 active / visible session 与原文未变，避免 await 期间切会话
误删新草稿。非组合 `Enter` 用 50ms 轮询（最多 15s）等宿主出现 `data-sending` / `aria-busy`
或清稿后再撤销，避免把异步发送或“Enter 换行”误判。命令菜单是唯一 scoped 例外：原生 launcher
需要 editor 焦点，`commandFocusActive` 在可见 `role=listbox` 期间保留焦点；手机命令键不参与
blanket blur。菜单选项 `pointerdown` 不算离开输入，`Enter` 选择也会标记 pick；pick 导致菜单
关闭时转为正常 `userInteracted`，让 `/goal` 等命令继续填参数。Esc / 菜单外点击仍立即撤销并
blur。用户下一次真实点输入框再恢复。新建会话同样不自动拉起，保留“点一下再弹”的语义。

## 18. 输入框宽度 / hero 第三方注入

- `composerWidth` 默认值 `match`：输入框卡片 `max-width` 取 `--dsh-chat-content-width`，与对话列同宽；`full` 走无侧边距的整行占满。两个值都经 `/fairy-skin/settings` 宿主持久化，客户端只在 `<html>` 写 `data-fairy-composer-width`。
- 默认对齐不能靠宿主 token `--dsh-composer-card-max-width`（= 对话宽度 + 32px），那会留下左右各 16px 缝隙。`match` 规则必须限定桌面且排除 `data-fairy-compact`，手机/平板布局沿用原来的满宽配方；`full` 的清边距规则放在样式表末尾，避免响应式块把缝隙加回来。
- forge 的 Git 分支 chip / New worktree 注册在 `conversation.hero.options`，落在 `.wSkVaW_heroOptions`。该行横跨整个主面板，所以让 `.wSkVaW_heroWorkspaceRow` 共用输入框宽度轴，chip 默认就在输入框右缘；`full` 时恢复整行。不要隐藏整行，模式/权限 chip 的菜单锚点还挂在里面（见 §17）。
- 验收：`node tools/verify.mjs` 的新断言 + `node tools/test-settings.mjs`（枚举值往返与非法值拒绝）；浏览器量 `card.right` 与 hero chip 的右缘，`full` 时 card 左右与 `.pI_x6G_mainPanel` 贴合。

## 19. 提示词优化写回 = 宿主 `inputActions.setDraft`，不 focus

优化按钮注册在 `conversation.input.right`（session 级 slot），宿主 `uiSession.provide`
给它注入 `inputActions: shell.actions`。写回走 `inputActions.setDraft(value)`：这是对
Lexical 的 discrete update，改的是编辑器真源、不触碰 DOM 焦点，因此新对话（hero 阶段
输入框本就失焦）与触屏都不会拉起 IME，也不会被 §17 的 `composerFocusGuard` 在下一拍
blur 掉导致「显示已优化但草稿没变」。`hostDraftWriter(props)` 只在
`setDraft` 存在时用它，缺失才回退 `writeComposerText`（focus + execCommand）。
回退路径保留给老宿主，但凡有 `inputActions` 就**禁止**再 `input.focus()`。
验收：`tools/verify.mjs` 的 writer 选择/无 focus VM 断言；新对话触屏点优化 → 草稿落地、
`activeElement` 不是输入框、无 `data-fairy-keyboard`。

## 20. GenUI / fairy-map skill：单一真源都在插件 bundle

`vendor/genui/lib/host.js` 提供 GenUI Host 工具、提示与资产路由；`vendor/genui/SKILL.md` 和
`SKILL.full.md` 提供基础/完整 skill；Client 由 `vendor/genui/lib/client.js` 内联进 Fairy bundle。
Host/Client/skill/assets 的 sha256 全部记录在 `vendor/genui/UPSTREAM.json`，构建不一致即失败。
Fairy 不再运行时解析或依赖 profile 的 `@changfenhuang/dsh-genui`。可选的 DSH 核心集成由
`importDshPackage()` 从 `process.argv[1]` 的运行安装根解析，禁止在 link 工作区里裸 import
`@deepseek-ai/*`；构建与 `test-genui.mjs` 会拒绝未锚定的动态 import。

路径规划规范仍由 `lib/fairy-map-skill.md` 单一写入。`lib/genui-bridge.js` 的 `fairy-genui-host`
子插件注入 `skills` + `systemPrompt`，注册 `genui-full` / `fairy-map`，并加入常驻
`fairy:genui-guidance` / `fairy:map-guidance`。GenUI 使用 full 档以让新会话主动使用 UI，
但关闭 fence feedback，避免额外模型轮次。Fairy 不支持 capsule panel；遗留 `panel:true`
在构建时确定性降级为 inline。验收：`node tools/test-genui.mjs`、`node tools/test-map-skill.mjs`。

`image` 的 `svg` / `html` 内联源码扩展由构建生成 `lib/genui-host.js`（Host 校验/规范化补丁，含
skill 与资产路径重定向）和 `lib/client.js`（Client 渲染补丁，源码在 `tools/patches/fairy-image-runtime.js`）。
vendor 原件保持逐字节不变，所有补丁目标字符串都断言唯一，上游改名即构建失败。转换在浏览器完成：
SVG 复用 `svg` 组件的 DOMParser 净化 + data URL；HTML 进 `sandbox=""` iframe，剥离脚本/事件属性。
验收：`node tools/test-image-svg-html.mjs`、`node tools/verify.mjs`。

## 21. Fairy 地图引擎：只移植数据能力，不移植固定卡片

- `lib/map-engine/` 是 Host-only 引擎，工具名统一 `fairy_map_*`，避免与已安装的 dsh-map-tools 冲突。
- 配置分两层：`mapProvider/mapTimeoutMs/mapMaxQps` 进 Fairy settings；`AMAP_API_KEY` 只进 DSH
  credentials。`/fairy-skin/map-config` 永不回显 Key，保存后立即 reload 工具实例。
- 所有模型可见输出必须 lossless JSON：省略 `undefined`，高德空数组字段归一，无效坐标记录过滤。
- OSRM/Photon/Nominatim 的 WGS84 坐标必须在宿主转 GCJ-02；高德坐标保持原样。转换只发生在中国范围。
- transit 缺真实折线时返回空几何，不用起终点直线伪造；`includeGeometry` 默认关闭，≤200 点按需返回。
- 不注册旧 `settings.installSection`，不读 `~/.dsh-map-tools/config.json`，不注册 staticmap 回环，
  不注册 `tool.call.toolview` / `conversation.chat.turnTail` 固定卡。展示统一由 skill + GenUI 自由组合。

## 22. 首页会话已读 = 客户端版本确认 + 有界重试

- 工作区/侧栏打开会话不经过首页行点击，所以 Fairy 订阅宿主 `sessions.list` 的 `mainView` retention
  写自己的 `seen`；不要改回「只在首页行点击时 mark」。`mainView` 是公开信号，宿主切换会短暂同时
  保留新旧两个会话，`homeSeenPending` 必须收集所有观察到的 id，冷读完成后统一处理，不能只取第一个。
- seen 必须携带客户端实际渲染的 `updatedAt`（`POST {op:'seen',sessionId,updatedAt}`）。宿主
  `lib/home.js` 的 `seen` 分支用 `Math.max(旧值, observedAt)`，旧客户端省略版本时才回退 `Date.now()`。
  **绝不能**用请求到达时刻当已读版本——那会把在途完成的任务更新吞成已读（P1 竞态）。
- 宿主冷扫描延迟 6s，而 `/fairy-skin/home` 的 GET 只等 1.2s，会先返回空 `sessions`。空/失败响应
  不是权威看板：不要写 `homeCache`，保留 pending id，用 `scheduleHomeSeenRetry` 有界退避重试
  （1500ms × 最多 8 次）。行出现后清零重试并取消定时器。
- 会话正文滚动只由 `.fairy-home-sessions`（`max-height:30dvh` + `overflow-y:auto` +
  `overscroll-behavior:contain`）拥有；标题是它的兄弟节点，滚动不带动面板。不要再给左栏叠加
  第二个滚动所有者造成边界链式滚动。
- 验收：`node tools/verify.mjs`（竞态 / 冷空响应 / 滚动）、`node --test tools/test-home-workspaces.mjs`
  （版本 CAS）、实时 `HOME_SCROLL_ONLY=1 node tools/test-todos-mobile.mjs`，360/900/1254 三档。
- 上游来源与 MIT 许可见 `NOTICE`；改引擎必须同步 `tools/test-map-engine.mjs`，网络测试一律 mock。

## 22. 设置项：能合并不新增；空文案就是开关

设置页曾经的写法是「先给装饰加一个布尔开关，再配一个文案字段」。现在反过来，硬约定：

- **文案即开关**：`brandSubText` / `heroTitleA-C` / `heroSub` / `footerLabel` 留空即隐藏。`applyFairySettings` 把 `hasText()` 的结果写进 `data-fairy-brandsub` / `data-fairy-herot` / `data-fairy-heros` / `data-fairy-footer`，CSS 只认这些属性。不要在设置页重新加回 `row('brandSub')` 之类开关，`tools/verify.mjs` 的 “Settings stay slim” 会失败。
- **旧值只迁移一次**：`migrateFairySettings()` 把旧的 `brandSub:false` 等转成空文案并从对象里删键；`SETTINGS_SPEC` 不再声明这四个键，宿主 `normalizeSettings` 会自然丢弃。
- **同类选项合并成一个控件**：网格与颗粒是「背景质感」四选一（`setBackdrop` 同时写两个布尔）；首页三个面板是一行 chips；地图两家 Key 按当前数据源只渲染一个，清除按钮按数据源发 `clearAmapKey` / `clearTencentKey`。
- **`showSessions` 必须真的门控**：`FairyHome` 的 `showSessions` 决定会话列是否挂载，单列时给 `.fairy-home-grid` 加 `single`；设置写入后派发 `fairy-home-refresh`，看板立即重取，不要等 30s 轮询。
- **死配置不留**：`showProgress` 已从 `DEFAULT_PREFS` 删除；`normalizePrefs()` 只回传已知字段，旧文件里多出来的键不会再出现在 API 响应里。加新偏好必须同时加默认值，否则不会回传。
- 设置行在窄屏用 `flex-wrap` 换行（`.fairy-set-copy` 有 `flex: 1 1 200px`），不要在 `@media` 里把 chips 压成竖排。
