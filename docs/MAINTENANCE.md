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

## 7. 总开关是唯一的「关」

`enabled`（宿主 `settings.json`，默认 true）是唯一持久化的皮肤开关。关掉它时：
- 宿主 `webserver/index-inject` **不注入 early.css、不注入 workspace-view 种子**，
  只注入 `earlyScript(false)` 标记脚本（必须保留，否则全新设备读不到开关、会闪一下皮肤）；
- 客户端 `apply` 在 `if (!enabled)` 处提前 return，之后所有 skin 逻辑（翼、观察器、心跳、
  manager 预取、视图同步）都在 return 之后，不要往 return 之前搬；
- 只挂 `FairyDisabledCard` 到 settings.section（内联样式，因为此时没有 early.css）。
- 旧的 `localStorage.dsh-fairy-skin=off` 已废弃，不要再读；`?fairy=on|off` 只是单标签
  排障覆盖，不写宿主。要跨设备的开关一律走 `/fairy-skin/settings` 的 `enabled`。

## 8. 紧凑列发送键 = 原生 primary

`data-fairy-compact`（聊天列 <720px，典型是平板同时开右侧栏）必须按手机组合走：隐藏
`.fairy-send` 代理，恢复原生 `.uV2eYG_primary`。平板媒体查询给代理的 `right:232px` 是给右翼
留的位置，紧凑列里右翼已隐藏，照搬会把发送键停在「记忆开」旁边。原生按钮被平板样式
`display:none !important` 藏着，只有 `style.setProperty('display','inline-flex','important')`
能压过——这段在 `updateRunningFlag` 的 compact 分支，不要只改 CSS。宽列平板仍用代理。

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
   `placeFloating(portal, chip)` 定位，rAF 校正一次，`track` 中断开。

硬约定：兜底只在 `!anchorSupported` 分支安装，绝不动路径 1；只匹配新加的原生 portal，别碰
Fairy 自绘浮层（无 `_portal_` 类）；`tool` 命令菜单仍走原生 `+`（见 §9），不受此处影响。
浏览器能力检测是唯一开关，不要改成按 UA / 设备判断。验证用覆写 `CSS.supports` 模拟无 anchor，
跟有 anchor 的落点逐档对比。

## 11. 会话列表加速（宿主侧，`lib/list-accel.js`）

`/api/session/list` 是每次开页都要走的一次宿主扫描，成本与「存档会话数 × 每个会话的头部解析 + 投影视图」
线性相关。578 个会话时实测 3–4.6s（宿主同时在跑 Agent 时更慢），侧栏工作区行先出来、会话行要等。
fairy 把工作区树用 `<head>` 种子先画出来，所以这个等待被放大了——但慢本身是 DSH 默认行为
（客户端 `refreshList()` 每次整页都重新拉全量，宿主没有列表缓存；SQLite 索引只服务 `search`，
`listSessions` 仍走 persistence 全量扫描）。所以加速放在宿主侧、随 skin 一起发。

两个补丁都打在实时服务的原型上（`installListAccel`），不改进 DSH 安装目录：

1. **冷行缓存**：包住 `sessionController.listState.list()`（`ApiSessionList`）。实时会话永远现场
   `summaryFor()`，只有「冷」行（存档日志）进缓存；缓存按 120s TTL + `session/created`/
   `session/disposed` 事件做 stale-while-revalidate，`disposed` 时先把该会话的最后一份 summary
   塞进冷表，避免「代理刚休眠、侧栏就少一行」。
2. **头部 memo**：包住 `sessionPersistence.readGenerationHeader()`（仅列表路径，`expectedId` 非空
   的开页路径绕过），按 `size:mtimeNs:ino` 校验，追加/替换都会 miss。

硬约定：

- **不要把实时行放进缓存**。实时行的 `running/updatedAt/blank/标题` 来自内存投影，缓存住会直接
  让侧栏状态停在上一秒；`compose()` 每次都重算它们。
- **`_request`/`remoteAccess` 过滤不在这层**：控制器在 `list()` 之后按 peer 过滤，别把过滤后的
  结果缓存起来——那会把一个 peer 的可见集合泄漏给另一个。
- **失效键是事件 + TTL，不是「每次请求都重扫」**：`session/created`、`session/disposed` 触发
  后台重扫（5s 节流）；外部进程往同目录写日志不在覆盖范围内，靠 TTL。
- **可以整体关掉**：`FAIRY_SKIN_LIST_ACCEL=off` 环境变量跳过安装，用于对照实验与排障。
- 形状不对（方法改名/换实现）时补丁自动退回原方法并打一行 `[fairy-skin] list accel ...` 到 stdout
  （插件 logger 的 info 可能被级别过滤，排查看 stdout）。
- 宿主只会在**启动时**加载 `lib/index.js`；改完这篇代码要重启宿主（维护窗口）才生效，热挂载只在
  验证时用临时行，验证完删掉（本仓库不留一次性探针行）。
- 验收：`node tools/test-list-accel.mjs`（纯单测，无需宿主）；改代码前后用
  `node tools/bench-list.mjs` 量 `list()` 的耗时与 miss 数。
