# Fairy 维护手册

面向改这个插件的人：架构、路由、存储、硬约定、排障与回归。
需求与验收口径见 [REQUIREMENTS.md](REQUIREMENTS.md)，本文件不重复。

## 1. 快速命令

```bash
node tools/build.mjs                # src/client/ 改动必跑；写 lib/client.js + lib/early.css + lib/maplibre.js
node tools/verify.mjs               # 68 项静态/VM 回归，秒级
node tools/test-*.mjs               # 按改动面选跑，清单见 §5
```

- 改 `src/client/parts/*.js` 或 `skin.css`：build 后**刷新页面**即生效（宿主按文件 rev 提供）。
- 改 `lib/*.js`（宿主）：必须**重启 `dsh web`** 才生效；重启前看到旧行为是正常的，不要据此改代码。
- 不要从会话内重启 3080：会杀掉当前 turn。让用户重启，或另开端口验证。

## 2. 结构

| 路径 | 职责 |
| --- | --- |
| `src/client/parts/00-core.js` | React 句柄、Hero 文案常量、`ROOT` |
| `src/client/parts/10-shell.js` | 启动恢复策略、设置串行写与卸载清理、设置卡、侧栏入口、余额、插件列表、composer 基础件 |
| `src/client/parts/20-home.js` | 共享首页请求和页面生命周期、`FairyHome`、看板布局 `fit()`、待办弹窗、Hero、待办页 |
| `src/client/parts/30-map.js` | 工作区视图同步、地图导航链接、瓦片源、右侧栏地图标签页：站点路线（排序/分段方式/时间/导出）、收藏、最近搜索、我的位置、对话地图联动 |
| `src/client/parts/40-apply.js` | `apply(ctx)`、composer 装饰、撤回、已读确认、心跳、发送钩子、清理 |
| `src/client/skin.css` | 全部皮肤样式，只作用于 `html[data-fairy-skin="on"]` |
| `tools/parts.mjs` | 客户端拼接顺序（顺序即依赖，不可乱） |
| `lib/index.js` | 宿主插件入口：设置、路由、余额、地图配置、GenUI 安装 |
| `lib/genui-bridge.js` | 内置 GenUI Host 桥：精简后的常驻提醒、工具、skills（`genui-full` 来自 `vendor/genui/SKILL.full.md`，`fairy-map` 来自 `lib/fairy-map-skill.md` + `lib/fairy-map/`，`fairy-diagram` 来自 `skills/fairy-diagram/SKILL.md`） |
| `lib/genui-host.js` | 构建生成的 GenUI Host（含 Fairy 内联图补丁、精简后的提示/工具描述、assemble 缓存）；上游原件在 `vendor/genui/` |
| `lib/client.genui.js` | 构建生成的 GenUI 懒加载 chunk（由皮肤首次出现会话时 `require.async('./client.genui.js')`）；首屏 `client.js` 不含 GenUI |
| `lib/feishu.js` | 飞书多维表双向镜像、`todos.ics` 导出与 `/feishu-sync` 路由 |
| `lib/session-manager-client.js` | 构建产物：vendored 会话/工作区页面客户端（immutable 长缓存） |
| `lib/session-open-accel.js` | 被动打开会话：读取历史时不激活常驻 Agent |
| `lib/maplibre.js` | 构建产物：vendor MapLibre 资产 + 滚轮缩放/比例尺补丁（锚点断言，上游变更即构建失败） |
| `lib/home.js` | 首页扫描、快照合成、live overlay、已读游标、`fairy_todo` 工具 |
| `lib/feishu-calendar.js` | 飞书 OAuth、日程同步、任务导入与完成回写、冲突合并 |
| `lib/list-accel.js` | 会话列表冷行缓存 / 头部 memo |
| `lib/install-root.js` | 定位运行中的 DSH 安装（`DSH_INSTALL_DIR` → argv 上溯 → Desktop 运行时根），供 `lib/index.js`、地图引擎与 GenUI Host 解析随装模块 |
| `lib/map-engine/` | 4 个 `fairy_map_*` 原生工具与高德/腾讯/OSM 客户端（MIT，见 `NOTICE`）；`clients/cache.js` 是共用的限速、TTL 缓存与可中止 sleep |
| `lib/shared/` | 宿主与客户端共用的纯模块：`read-cursor.js`（已读游标）、`settings.js`（默认值与枚举）、`host-classes.js`（宿主 CSS module 哈希族的等价映射）、`dsh-home.js`（DSH_HOME/存储路径）、`log.js`（stdout）、`ctx.js`（可选服务）。`tools/parts.mjs` 把需要的文件去 `export` 后内联进客户端，宿主直接 import；改一处两端同时生效 |
| `vendor/session-manager`、`vendor/genui` | 逐字节 vendored，构建校验 sha256 |

客户端不写 `index.js`：`tools/build.mjs` 按 `CLIENT_PARTS` 拼接并包一层模块加载器。

## 3. 宿主路由

| 路由 | 方法 | 作用 |
| --- | --- | --- |
| `/fairy-skin/home` | GET/POST | 读快照（含 overlay/排序）；POST 待办增删改、标记已读、`markAll` |
| `/fairy-skin/todos.ics` | GET | 个人待办导出为 iCalendar 附件 |
| `/fairy-skin/settings` | GET/POST | 读写 `settings.json`；未知键丢弃 |
| `/fairy-skin/early.css` | GET | 首帧 boot 样式（内容哈希 `?v=`） |
| `/fairy-skin/balance` | GET | 凭据存在性列表；`?provider=` 返回余额 |
| `/fairy-skin/optimize-prompt` | POST | 宿主侧改写草稿（模型解析在宿主） |
| `/fairy-skin/session-version` | GET | 单个会话最新 `{ms,size}`，供客户端确认已读 |
| `/fairy-skin/workspace-view` | GET/POST | 工作区侧栏视图持久化 |
| `/fairy-skin/map-config` | GET/POST | 地图数据源、超时、QPS；Key 只进凭据 |
| `/fairy-skin/map-export` | GET | 高德/腾讯跳转链接代理 |
| `/fairy-skin/map-static` | GET | GenUI 静态图代理（按需） |
| `/fairy-skin/map-search` | GET | 侧栏地图页地点搜索（POI / 地理编码，Key 宿主侧） |
| `/fairy-skin/map-route` | GET | 多站点分段路线（`stops`+`modes`）或旧 `from`/`to`；驾车/公交/步行/骑行/电动车 |
| `/fairy-skin/maplibre.js` | GET | 构建期生成的 MapLibre 资产（PC 滚轮缩放 + 比例尺），带 ETag |
| `/fairy-skin/session-manager-client.js` | GET | vendored 会话/工作区页面客户端（immutable） |
| `/fairy-skin/session-manager/ready` | GET | 宿主侧 session-manager 就绪探针 |
| `/fairy-skin/feishu-calendar` | GET/POST | 状态 / 显式同步（先回写本地改动，再导入日程与飞书任务） |
| `/fairy-skin/feishu-calendar/pull` | POST | 只导入：读取所有可读日历（按 eventId 去重）与我负责的未完成任务 |
| `/fairy-skin/feishu-sync` | POST | 待办与日历批量同步 |
| `/fairy-skin/feishu-oauth/start`、`/callback` | GET | OAuth；回调成功后主动同步一次 |

存储目录 `~/.dsh/storages/fairy-skin/`：`settings.json`、`home.json`、`home-scan.json`、`feishu.json`、`workspace-view.json`。
地图 Key 存在 DSH credentials（`AMAP_API_KEY` / 腾讯对应键），不写进设置文件、不下发浏览器。飞书令牌同理。

### 从 UI 交互倒查数据

| 用户操作或可见内容 | 权威数据与读取路径 | 刷新或写入触发 |
| --- | --- | --- |
| 首页会话、未读、任务进度 | `GET /home`：宿主会话/Timeline 投影、日志版本、工作区注册表，加 `home.json` 游标 | 首页可见时按运行状态 10/30s；focus、恢复可见、明确刷新；共享同一在途 GET。冷缓存时等侧栏列表首轮扫描完成即开扫，最多等 6s（`listScanReady`） |
| 打开会话、已读全部、观看新输出 | 每行已渲染 `{ms,size}`；`/session-version` 获取当前可见会话的确切大小 | 打开调用 `seen`，批量一次 `markAll`；观看确认使用 `reply:"ack"`，同大小日志不重复写 |
| 个人/项目待办、流水、完成状态 | `home.json`；项目名首先来自真实 `workspaceRegistry`；浏览器与 `fairy_todo` 共用宿主 mutation | UI 写入串行并接收新快照；focus/恢复可见重读；旧 GET、旧写回复和卸载后的回复不能回退 UI |
| 待办历史、全年节奏 | 同一待办快照的派生视图 | 展开后才构造内部节点，默认关闭只渲染摘要 |
| 飞书日历、飞书任务、项目表格 | 日历/任务桥与多维表 API；凭据留在宿主 | 同步区常驻，进入待办页即 GET `/feishu-sync` 的配置状态；明确同步或 OAuth 回调才读写远端；同步后只回放本轮 touched 的映射，保留并发编辑、删除、游标及日历导入（含 pull 删掉的导入行）；并发未推送差异保留至下次同步 |
| 设置、显隐、宽度、动效 | 宿主 `settings.json`；localStorage 只作首帧镜像 | 同值不写；250ms 合并，一个在途 POST；失败保留补丁，旧 GET 不覆盖本地新选择；主开关等保存成功再重载 |
| 侧栏余额 | `/balance` 的凭据存在性与 provider 明细；宿主 30s 缓存/在途请求 | 首次挂载读取可用 provider，切换时读取明细；没有 provider 不画入口 |
| 会话与工作区页面 | 按需加载 vendored manager，再使用宿主 sessions/workspaces | 打开页面才加载，直接等待加载 Promise；失败可重试，不使用常驻导出探针 |
| 模型与思考档、团队、上下文统计 | 当前会话的 model directory 与 `agentTeam`、`contextPressure`、`contextBreakdown`、`tokenUsage`、`sessionStats` 投影 | 当前数据源订阅只触发值同步；切会话取消旧订阅；结构挂卸才重装装饰，输入只做局部适配 |
| 模式 chip（Agent preset） | 当前会话的 `agentPreset` 投影；DSH 自己渲染的预设座（composer / 首页 hero）与会话头部只读标签 | 只从可见座打开原生菜单；预设或会话切换后的宿主 DOM 变动触发值同步；不再用 localStorage 缓存旧标签 |
| 附件、命令、权限、工作区菜单、STOP | 原生按钮及会话动作，Fairy 映射可见入口 | 用户点击才委托原生动作；菜单只绑定本次触发器，保留 STOP 原生优先路径 |
| 提示词优化与撤销 | 当前草稿 → `/optimize-prompt` → 宿主 LLM；模型解析在宿主 | 明确点击；通过宿主 `setDraft` 写回，撤销监听所属编辑器，不用全局 input/600ms 轮询 |
| 延时发送与撤回消息 | 延时项为本标签页 sessionStorage；撤回以宿主 `inbox` 投影为准 | 到期发送固定文本到原会话；pending 行存在且气泡在流里时才显示撤回，由 inbox 订阅、发送后短探测与心跳重算，不另开轮询 |
| 主题、窄列、键盘、拖动布局 | 宿主主题、可见列/composer 的实际几何、visualViewport | 主题事件、ResizeObserver、视口和少数布局按钮；观察器回调按帧合并、只处理相关变动；普通消息/待办点击不触发整套值与结构扫描 |
| 地图与底图切换 | 宿主地图工具返回的数据 + GenUI；底图为两个封闭高德配置 | fence 挂载突发共享一帧及两次有界重试，切换底图只更新 GenUI 配置；不保留不存在的 overlay/WGS84 样式分支。右侧栏地图标签页复用同一资产，搜索/路线只经宿主路由，Key 不下发浏览器；对话卡片通过「侧栏」按钮与 `fairy:map-focus` 事件单向联动 |

### 必要成本与回归边界

保留会话列表缓存与被动打开，是为了避免浏览历史对话时逐个常驻 Agent。保留首页低频轮询，是为了获取其他会话和设备的输出；保留可见 pending 消息的检查，是为了确认 Agent 是否已领取。流式文本、皮肤自己写标签和普通点击不能作为结构重建的信号，投影值变化也不能触发重建。

`tools/test-home-performance.mjs` 用真实 handler/请求函数和隔离 I/O 计数：36 行已读全部为 **1 请求、1 快照、2 次 store 读、1 次写**；稳定 GET 为 1 次读，轻量 seen 为 1 次读、0 次快照，同游标为 0 次写；同 `rev` 的轮询不替换看板对象。冷扫描以侧栏列表首轮完成为开扫信号，最多等 6s；项目进度按项目一次分组，已完成 live 行复用缓存日志大小、不再重复 stat。`tools/test-shell-performance.mjs --baseline` 可对比 Git HEAD 与工作区：100 次输入/皮肤标签/消息 phase 不应产生结构重建；一次 values/heartbeat 只解析一次可见 composer，输入自动适配从每次 6 次布局读取降到 3 次，且高度样式写入后不再读布局；输入高度自适配按视口缓存 padding，列宽由 ResizeObserver 缓存，值同步不每帧强读布局；contenteditable 文本读取不再走 `innerText`；模式 chip / hero 表面 / 可见 composer 在结构未变时不读几何，结构变化由 `invalidateComposerCard()` 失效；图表观察器只在触及图表节点的变动时扫描；1,000 条流式 childList 的目标祖先查询从 2,000 次降到 1,000 次。100 次同模式绘制只落盘一次，100 次宽度协调只创建一个 ResizeObserver。`tools/test-client-data.mjs` 限定 100 个 fence 同时挂载为 3 次地图查询，并验证设置串行、失败重试与晚响应。`tools/test-genui.mjs` 验证 GenUI Host 的提醒/工具描述已精简且 chunk 可独立加载；`tools/test-genui-live.mjs` 在真机新会话里验证懒加载后的围栏渲染。这里计量的是工作次数，不代表真实浏览器帧率或端到端耗时。

## 4. 硬约定

1. **CSS 只认根标记**：所有规则挂在 `html[data-fairy-skin="on"]`（窄列另加 `data-fairy-compact`）。手机构图**只认** `html[data-fairy-compact]`，不要再写 `@media (max-width: 600px)` 布局块：媒体查询问的是窗口，compact 问的是列宽，两套写法必然在「宽窗口 + 窄列」下分叉。compact 选择器自带一个属性（非 `html` 开头的选择器再加一层 `html[data-fairy-compact]` 前缀），特异性高于同选择器的普通规则，所以就地写也能覆盖；要改某条 phone 规则，直接改那条 compact 规则，别另起一段尾部覆盖。
2. **composer 只装饰可见主卡**：`data-fairy-composer` 只打在真实主输入卡；`data-fairy-composer-root` / 嵌入会话不装饰，飞书/子代理聊天不会长出第二套翅膀。
3. **首帧前完成测量**：首页 `fit()` 用 `useLayoutEffect`，在 paint 前写入限高；加载骨架也挂同一个 `ref`。只观察看板根、composer 与窗口 resize，**不要**观察 `document.body` 的子树：任何 toast/流式 token 都会触发一次布局读+样式写，元素就会「自己抖一下」。值不变时不写；数据到达后补两次 settle 测量（160/700ms）以接住 composer 的落位。样式变量只写消费它的子树（`--fairy-hero-lift` / `--fairy-eye-shift-x` 写 `.fairy-hero`）：写 `<html>` 会让整份文档失效重算。启动完成（`data-fairy-perf="ready"`）前沿用首个 compact 判定，避免输入卡瞬时宽度造成开-关反复。
4. **看板限高公式**：`height = max(0, composerTop - boardTop - 14)`；单列让根滚动；双列右列整体限高（用自己的 `top`，因为 compact 下两列是上下叠的），左列只给 `.fairy-home-sessions` 限高（`height - 表头 - 8`），表头保持固定。compact 单列时由看板自己滚动，不再给两列写列高。
5. **撤回在动作行里**：pending 气泡 = 当前主会话 `[data-chat-flow]` 内的 `[data-pending-steering]` 或 `[data-submission-echo]`，动作行 = 该气泡的 `[data-clock="start"]`；按归一化文案与 `inbox` 行匹配，把 `.fairy-recall` 追加在复制按钮之后。没有 `position:fixed`、没有坐标计算，也没有本标签页的 seen 基线：宿主投影里还有这一行就显示，被领取就移除，换设备打开同一会话结果一致。带 image/file 块的队列行不提供撤回。
6. **已读游标只有一份**：`lib/shared/read-cursor.js`（宿主 import，客户端由构建内联）里的 `logIsNewer` 先比 size，size 为 0 视为未知只比 ms；`ackVersion` 必须 `ms = max(now, log.ms)` 前推；`versionKey` 用 size 做去重键。不要在任何一端另写一份比较，也不要用「等于旧值」的方式确认已读。
7. **首页写 store**：任何宿主写路径都用 `updateHomeStore(mutator)`（读-改-写加锁），禁止整份旧 store 覆盖；飞书同步与待办操作并发时尤其如此。
8. **去重**：`composeSnapshot` 按会话 id 去重，保留最新 log；overlay 只追加缺失行，不覆盖已有行。
9. **定时器有主**：客户端所有 `setInterval` / `setTimeout` / observer 都要进 `track()` 清理；飞书模块不许有定时器（只显式同步）。
10. **窄列 = 手机构图**：`data-fairy-compact` 由**可视中列宽**决定（<708 进入，>732 退出，滞回防抖）：取 `.pI_x6G_centerCol` / 主输入卡的最小正值，再减掉覆盖式右栏 `[data-sidebar-right-panel="push"][data-sidebar-right-open]` 占宽（track=false 时主列与 composer 都不缩）。含义是切到手机两排布局，不是性能档。真手机由宿主 head 里的引导脚本先按 `(max-width:600px)` 置位，客户端随后按列宽接管。性能档是 `data-fairy-fx` / `motion=low`，它关大动画、缩间距并停掉所有无限动效（眼睛完全静止，骨架屏不闪），不关功能。
11. **写回草稿**：走宿主 `inputActions.setDraft`（不 focus、不弹 IME）；DOM 路径只在旧宿主回退。写后轮询校验真的落进编辑器。
12. **没有一次性探针**：不给某个 bug 留常驻 `MutationObserver`/定时轮询，除非它是该功能的真实前提（如首页的低频轮询）。
13. **动作行是一条右端铁轨，锚点不依赖插件宽度**：composer 右端顺序固定为 `[conversation.input.right 簇][语音座 .uV2eYG_activity][发送]`，三者都钉在卡片右缘（右簇 `+86px` 向左生长、语音座 `+50px`、发送 `+12px`，间距 8px）。不要用「实测右簇宽度再反推语音座位置」（晚几帧、resize 时追赶），也不要假设右簇只有 28px：dsh-armory 的快捷调用会把它撑到 62px 以上，armory 与语音按钮就是这么重合的。紧凑语音座只允许过渡 `opacity`，`right/bottom/height` 一旦加 transition，窗口缩放时它会一路追着别人跑。
14. **空槽位不占位**：`conversation.input.left/right` 里插件当前无内容时仍会挂一个空的 `[data-slot-item]`（宿主给的是 `display:contents`）。chip 外壳规则 `> *` 会把它画成 2px 边框竖杠并多付两段 6px gap，所以 `> :empty` 必须恢复 `display:contents` 并清掉边框/底色；记忆开关左侧的竖杠即此。
15. **个人行分三类**：日程行（`kind:"schedule"`，id `cal:`）只能本地勾选完成，不能删除/改文案/改日期；飞书任务行（`kind:"task"`，id `task:`）勾选先 PATCH 飞书任务再改本地；Fairy 自建待办（`kind:"todo"`）可完整编辑删除。同步保留日程行的 `done` 且不推送；HTTP `/fairy-skin/home` 不接受 `origin:"agent"`，只有 `fairy_todo` 工具能写入 Agent 来源。
15b. **日历是导入行的权威**：pull 收尾删掉「`imported` 且本轮 live 集合里没有」的行（cancelled 也算消失），但只在 due 落在拉取窗口、映射日历属于本轮扫到的日历、且本轮列表完整时删；不完整就标 `incomplete` 一条不删。重复日程走 instances 接口展开（≤700 天分段），主事件本身不建行。定时事件保留 `at:"HH:mm"`，`readStore` 的字段白名单必须放行 `at`，否则下一轮会判成「变了」并每轮重写。
16. **快照与写入有顺序**：异步扫描/overlay 结束后才读 store；批量已读提交行版本，不取一份新快照盲清。设置和首页的在途读取共享，写入串行，卸载和较旧请求都不能发布过期状态。Bitable 同步只合并本轮差异，不能把 await 前的整份 store 写回。
17. **启停对称**：恢复策略只在皮肤启用时安装；`/fairy-skin/settings` 写入 `enabled` 或 `passiveSessionOpen` 后，宿主必须销毁/重建列表与被动打开子 fiber。关闭皮肤不得保留 `activate:false`、多会话不恢复或皮肤样式。
18. **撤回只认当前流**：匹配只查当前主会话 `[data-chat-flow]` 的 pending/echo 气泡；右栏嵌入聊天与保留会话不参与。按钮位置交给动作行，不再写任何按设备/宽度分叉的定位。
19. **附件链路**：编辑器附件以 `[data-slot="conversation.input.attachments"]` 的非空子节点为准；排队/定时只支持文字，附件存在时提示先移除，绝不回落成原生立即发送。
20. **嵌入会话隔离**：`[data-sidebar-chat]` 内的发送键、输入与菜单保持原生；Fairy 的右键菜单只接管已装饰的主 composer 卡片。
   子代理页（右侧边栏对话）同时被排除在宽度体系之外：`isEmbeddedConversation()` 剔除 `[data-sidebar-chat]` 内的列和 `data-conversation-variant="embedded"` 的 body，宽度列、把手、`--fairy-chat-width` 覆盖与 `columnWidth()` 的 compact 判据都不读它们，避免中列没有对话时把子代理对话当成主列。

21. **侧栏只有一个滚动面**：侧栏的 `_scrollArea`（两套构建的名字见 `host-classes.js`）是唯一滚动容器，工作区树（`_root` / `listArea`）必须展开到它里面（`max-height:none`、`overflow:visible`），不要与宿主的两级滚动抢手势。宿主用 `scroll-state(scrollable:bottom)` 在内层还能滚时把它的 `overflow` 改成 hidden，触摸手势会锁在外层：表现就是「滑到插件栏消失就卡住」和「下拉到顶直接刷新页面」。侧栏与文档层都要 `overscroll-behavior` 兜底（侧栏 `contain`、`html/body` `none`），固定高度壳不需要下拉刷新。
22. **首帧就是 Fairy**：内核 boot 页由 `early.css` 在 `<head>` 接管 —— `html` 画布、boot 卡背景、`FAIRY` 字样、spinner 与提示色全部在客户端 bundle 之前生效；宿主的产品名用结构选择器换掉（卡片首个子元素），不靠会随构建变化的哈希类名。失败列表不得被隐藏。真·换壳（换 React 外壳/入口）不是插件能力：宿主固定服务 `@deepseek-ai/dsh-web-frontend/dist`，完整替换是 fork 前端包并在组合层换 `frontend-static` 的 `distIndex`，或直接替换 nginx 静态目录，升级需自维护。
23. **宿主哈希类名只认映射表**：DSH 的 CSS module 前缀是构建产物，Web 与 Desktop 不是同一套哈希（同一个 header 可能是 `an3WzG_header` 或 `wSkVaW_header`）。源码里可以继续写可读的 `family_local`，但等价族必须登记在 `lib/shared/host-classes.js`：构建期把 skin.css 的 `.family_local` 统一展开成 `:is(.a_local,.b_local)`（`client.js`、`early.css`、`early-fx.css` 同一来源），客户端代码用 `hostSelector()` / `hasHostClass()`，不要写死某一套前缀，也不要另写一份映射。升级或新增宿主时先补表、再改选择器，并跑一遍 live 布局回归。
24. **GenUI 客户端是包内懒加载 chunk**：`tools/build.mjs` 产出 `lib/client.genui.js`（注册为 `dsh-fairy-skin` 的 `client.genui.js` chunk），皮肤在首次出现会话（`[data-chat-flow]` / `[data-conversation-session]` / `[data-genui-tool]`）时用 `require.async('./client.genui.js')` 加载并调用 `apply`；不要在 `lib/client.js` 里重新内联 GenUI。宿主已内置 GenUI 时优先用宿主模块；chunk 内重复注册只吞 `duplicate factory registration`。首个围栏不再预取 mermaid/three；会话投影更新不再触发全量围栏重扫，周期兜底保持低频（1s 根 / 15s 文本 / 45s 全量）。
25. **常驻提示只写触发与硬约束**：GenUI 的常驻段只保留「何时用 + 先加载 `genui` + 语言/合法 JSON/校验/规模/秘密/围栏位置」，组件词汇、字段、范例和问卷配方都在 `genui` / `genui-full` skill 里，不在系统提示重复。基础版 skill 的组件词汇必须与宿主 `RAW_COMPONENT_SCHEMAS` 对齐（测试用 `genui-full` 的词汇表校验，当前 60 种），不要漏 `card` / `callout` / `text` 这类核心类型。Fairy 桥（`lib/genui-bridge.js`）只留宿主没有的扩展（image 的 svg/html 内联）。宿主 `system-prompt/assemble` 对 `componentReference` 按 skill 内容缓存。改提示词时同步 `tools/test-genui.mjs` / `tools/test-map-skill.mjs` 的断言，不要恢复与 skill 重复的长段。
26. **values/heartbeat 不读几何**：composer 的 rAF 值同步和 2s 心跳只在结构/会话/尺寸变化（`surfaceDirty` / `composerLookupDirty` / 卡片失效）时调用 `getBoundingClientRect` / `getClientRects`；`composerInputText` 不得回退到 `innerText`；`findVisibleConversationId` 复用已解析卡片，结构变化用 `invalidateComposerCard()` 失效。结构观察器已覆盖列替换，不要恢复第二个列子树观察者；`30-map.js` 只在 `genui:fence-mounted` 后装饰，点击先用廉价条件过滤再查地图。
27. **触屏 / compact 适配底线**：悬停才出现的操作（议程删除等）必须在 `(pointer: coarse)` 与 `[data-fairy-compact]` 下有可见入口，触控行高/命中盒 ≥44px；coarse 输入控件字号 ≥16px（避免 iOS 聚焦缩放）。窗口宽度断点写出的窄布局（设置导航/返回键、`.sm-page` 行）必须有 `html[data-fairy-compact]` 孪生，不能只靠 `@media (max-width:720px)`。关键 `max-height` 先写 `vh` 回退再写 `dvh`；fixed 顶栏/Toast 用 `env(safe-area-inset-*, 0px)` 兜底。
28. **跨请求复用与单次序列化**：`/fairy-skin/map-search`、`/fairy-skin/map-route` 复用同一 `mapLookupClients`（配置/凭据变更时 `closeMapLookupClients()` 重建），不要每请求新建再 `dispose` 清空 TTL 缓存与限速器；`/fairy-skin/home` 快照只序列化一次（`rev` 仍按无请求字段的基础体计算）；`list-accel` 头部缓存每个条目只序列化一次；GenUI `system-prompt/assemble` 的工具清单只扫描一次。
29. **首屏链路**：设置以 head 内联种子（`window.__fairySettingsSeed`）为准，客户端采用后跳过设置 hydration GET；旧宿主无种子时仍走后台 GET。工作区视图种子同时带 `window.__fairyWorkspaceViewSeed`，客户端按规范化内容去重，回显/相同值不 POST，宿主路由对相同视图不重写文件；仅首次迁移或真实变化才写。`/fairy-skin/home` 在客户端 apply 时预取并仅交给首个看板挂载，失败保留正常重试；会话管理器块只在打开页面时加载。`early-fx.css` 与 `fx.js` 在 `data-fairy-perf="ready"` 后由客户端按档加载，宿主 head 不再注入；低功耗不请求。这些路径都要保留「旧宿主/旧客户端」兼容分支。
30. **眼睛动效层**：`.fairy-hero-eye` 外框只做定位（`left`/hero translate），浮动只放内层 `.fairy-eye-motion`；定位先读完所有 rect/transform 再写，水平目标相对 hero 中心而不是已偏移的眼睛 rect。常驻 SVG 子元素不得有无限动画，眨眼/瞥视/闭眼只在状态属性驱动时播放；无全效档或低功耗/减弱动效时眼睛静止。hero lift 过渡时必须按 `getComputedStyle(hero).transform` 的实际位移补偿测量。
31. **高特效按需包**：所有高特效专属 CSS/JS 只写 `src/client/fx/high-fx.css` / `high-fx.js`（构建并入 `lib/early-fx.css`、产出 `lib/fx.js`，宿主路由 `/fairy-skin/fx.js`）；不要放回 `skin.css` 基础表或 `lib/client.js`，否则低特效也会下载。`syncFxSheet` 是全效档唯一入口：先判 `level!=='full'` 清理并 `deactivate`，再等 `data-fairy-perf="ready"`，才加载 link/script；角色定位用 `data-fairy-fx-pkg`（`off|loading|ready|error`），错误态只在用户点重试时复位，别在每次 values 帧重试。运行时无 idle rAF/定时器（指针更新合并到 rAF），`deactivate` 必须移除全部注入节点、监听器、root 属性并清 inline CSS 变量。宿主全局 `corner-shape: superellipse(1.5)`，圆形轨道/涟漪/光斑必须显式 `corner-shape: round`，否则渲染成圆角方形。改高特效后跑 `node tools/test-high-fx.mjs` 与 live 低档零请求核对。

## 5. 回归清单

自动（每次 build 后至少跑前两项）：

```bash
node tools/verify.mjs                  # 68 项：调度、STOP、面板、召回、样式 token、侧栏单滚动、首帧接管、设置、飞书契约
node tools/test-home-workspaces.mjs    # 29 项：真实工作区、空工作区、overlay、去重、legacy size:0、session-version、组百分比口径、个人行语义、origin 防伪
node tools/test-feishu-calendar.mjs    # 28 项：OAuth、显式同步、冲突、并发写、任务导入与回写
node tools/test-home-performance.mjs   # 请求合并、精确批量已读、单读快照、冷扫描、活跃行更新
node tools/test-feishu-sync.mjs        # 多维表差异合并、连续同步竞争、显式清空与失败保留
node tools/test-feishu-pull-live.mjs   # 真机沙箱只拉取：删除清理、重复日程展开、at 保真（需 /tmp/grant.json，不在 verify 里）
node tools/test-shell-performance.mjs  # 输入/流式/点击隔离、观察器复用、投影订阅与卸载
node tools/test-client-data.mjs        # 设置串行、失败补丁、晚响应、地图装饰有界重试
node tools/test-compat-fixes.mjs       # 启停对称、侧栏隔离、附件与撤回、缓存取消/销毁
node tools/test-composer-actions.mjs   # 动作行：右簇/语音/发送不重叠、空槽位不占位、resize 立即到位
node tools/test-todos-mobile.mjs       # 360–1440 六档：弹窗、归属、触控、保存失败
node tools/test-header-mobile.mjs      # 顶部四按钮单行
node tools/test-settings.mjs           # 设置写路由
node tools/test-balance.mjs            # 余额路由（mock 凭据）
node tools/test-optimize.mjs           # 优化路由
node tools/test-genui.mjs              # 内置 GenUI
node tools/test-diagram-interactive.mjs # 流程图交互契约（Mermaid 平移/缩放/节点聚焦，纯单测）
node tools/test-map-engine.mjs         # 地图工具/降级/reload
node tools/test-map-skill.mjs          # 地图 skill 与卡牌
node tools/test-map-page.mjs           # 地图资产路由 + 搜索/路线查询 + Key 不下发
node tools/test-audit-fixes.mjs        # 审计修复：地图客户端复用 / 首页快照单次序列化 / 触屏与 compact 适配
node tools/test-eye-load.mjs           # 眼睛定位/无常驻重绘 + 首屏链路（设置种子/特效延迟/看板预取/工作区去重）
node tools/test-image-svg-html.mjs     # GenUI 内联图
node tools/test-list-accel.mjs         # 列表加速
node tools/test-menu-position.mjs      # 原生菜单定位
node tools/test-session-open-accel.mjs # 被动打开会话：只读历史不激活 Agent
node tools/test-genui-live.mjs         # 新会话 GenUI 真机冒烟（需 TOKEN，发一次真实模型请求，不在 verify 里）
node tools/test-restore-policy.mjs     # 启动恢复策略
node tools/bench-list.mjs              # 列表耗时（可选）
```

手动：

- **首页** 360 / 390 / 834 / 900 / 1024 / 1254：看板不压输入框注入行；双列时滚动会话列表表头不动（compact 单列由看板滚动）；打开右栏后看板自动单列、不压右栏；空态只留 Hero；已读会话立即消失且刷新不回。
- **会话**：正在跑时发第二条（插话）→ 消息动作行里、复制旁边出现「撤回」；换个宽度或换台设备打开同一会话仍然出现；点撤回 → 行消失、草稿恢复、toast「已撤回」；等 Agent 读取 → 自动消失。
- **待办**：首页个人区只显示今天/明天，逾期不展示；待办页今天在最上、已完成收进「历史」；日程与任务行可勾选，导入行无删除按钮；Fairy 自建待办可删除；手机弹窗底部抽屉与 44px 触控。
- **设置**：单开关；余额无 `off`、单 provider 不切换；地图配置保存后刷新仍在。
- **飞书**：点同步才请求；事件删除后本地按规则删除/重建一次；不出现重复事件；任务完成状态能回写并在下一轮消失。
- **亮色**：切换宿主主题，面板、撤回按钮、弹窗都保持可读。

## 6. 常见故障

| 现象 | 根因 | 处理 |
| --- | --- | --- |
| 已读过的会话一直在首页 | 客户端用旧 `ms` 确认已读，宿主游标不前进 | 确认 `versionOf` 前推 `max(now, log.ms)`；宿主重启后生效 |
| 首页出现 3 条同一会话 | 并发 `/home` 各读旧 store，overlay 重复追加 | 按 id 去重取最新 log；overlay 只补缺 |
| 灰点当未读 | 灰点是任务状态（active），不是未读 | 未读在行标题前画圆点并加粗；灰点不表示未读 |
| 刚结束的两条未读对话在首页看不到（执行时反而有进度条） | 扫描阶段按「每工作区 4 行 + 未完成优先」裁剪，刚完成（`baseStatus: done`）的会话在同项目里排最后、直接被剪掉，看板拿不到行 | 上限只在上板时裁（`capBoardRows`，按 rank 裁尾）；扫描保留全部近期行，见 R4 上板上限 |
| 后台对话结束就被标已读，首页从不显示 | 自动 `seen` 只凭「主视图仍保留该会话」，人其实在看板 | 只确认早于看板打开时刻（`homeOpenedAt`）的输出；看板打开后产生的新输出保持未读 |
| 工作区百分比停在 8x% 上不去 | 旧口径把已读历史会话的叶子和手工待办混进分母 | 组百分比只算上板会话（未读/在跑）的树叶；见 R4 |
| 新会话显示「未命名会话」 | overlay 在扫描缓存窗口内补行，标题服务尚未 fold 出标题 | 用首条用户输入兜底；blank 会话不上板；见 `firstPromptOf` |
| 窄屏输入坞被注入撑成多排 | `conversation.input.left` 里的插件注入在 Host 流里独占一行，与 trailing 分开 | compact 下把 `.uV2eYG_row` 变成一行 flex（注入左、trailing 右），空 tools 隐藏；见样式表末尾 compact 块 |
| 平板看板盖住 `main / 新建工作树` | 只限高右列/宽屏规则清掉 `max-height`，或最小高度过大 | 每宽度实测 composerTop；单列根滚动、双列左 body 限高；禁止最小高度 |
| 撤回按钮浮在输入框上方或压在正文上 | 旧实现用固定坐标跟随气泡，窄列/平板/手机各要一套分叉 | 撤回改到消息动作行里、复制旁边；见 §4.5 |
| 撤回只在发消息的那台设备出现 | 旧实现按本标签页「见过」的行做基线 | 可见性只读宿主 `inbox` 投影，不再保留本地基线 |
| `choices` 卡片能点选却没有提交按钮 | spec 只给了 `action`、漏了 `submit`（按钮文案） | 客户端已兜底：有 `action` 就渲染「发送/Send」；模型侧仍要求成对给出，规则写在生成副本 `lib/genui-SKILL.md` |
| dsh-armory 快捷调用压住语音按钮 | 右簇宽度随插件增长（28→62px），语音座却锚在固定 `+84px`、假设簇只有 28px | 轨道顺序改成 `[右簇][语音][发送]`：右簇 `+86px` 向左生长，语音座 `+50px`；见 §4.13 |
| 记忆开关左侧多出一根竖杠 | 空的 `[data-slot-item]`（auto-continue 空闲态）被 `input.left > *` 外壳画成 2px 边框条 | `> :empty` 恢复 `display:contents` 并清边框/底色；见 §4.14 |
| 缩放窗口后语音按钮还在往位里挪 | 紧凑语音座给 `right/bottom/height` 加了 transition，几何变化被动画化 | 几何不做过渡，只留 `opacity`；回归项 `test-composer-actions.mjs` |
| 飞书同步覆盖掉刚写的待办 | 整份旧 store 回写 | 一律 `updateHomeStore` |
| 飞书新增/修改的日程不进 Fairy | 同步只回写、导入只读主日历 | 同步改为先推后导；导入遍历所有可读日历；最终持久化用合并而非覆盖 |
| 旧数据永远未读 | `size:0` 被当成 0 字节 | size 0 视为未知，只比时间戳 |
| 热更新后设置卡消失 | HMR 重挂后拿不到 ctx | 设置组件经 `fairyCtx` 句柄取服务，不闭包 `apply` 参数 |
| 手机输入框整块消失 | React 卸载后旧节点被继续装饰 | 结构变更走 MutationObserver + 重新查询；节点 `isConnected` 再写 |
| 文案/入口重复 | 设置键删了但迁移逻辑还在 | 只保留代码常量；未知键由宿主 normalize 丢弃 |
| 首页看板压在右栏上/两边挤成两列 | 看板宽度用了 `100vw`，或 compact 只看主列宽（覆盖式右栏不缩主列） | 看板 `width:100%`；compact 用可视中列宽减覆盖面板占宽；窄列单列 |
| 加载后某些元素一直抖/位置跳 | `fit()` 观察了 `document.body` 或在每次轮询重复写入；低功耗档仍跑缩放动画 | 只看看板/composer；写前比对；`fx=low` 停掉无限动效与骨架闪 |
| 个人提醒勾选没反应 | 宿主把 personal 全判为只读（旧版）或客户端未提交 `scope:'personal'` | 导入行允许本地 done；Fairy 行允许编辑删除；HTTP 不可伪造 origin |
| 侧栏滑到插件栏消失就停住，第二下才继续 | 宿主两级滚动 + scroll-state 把内层 overflow 改成 hidden，触摸手势锁在外层 | 把树展开进 `.hHd-Xa_scrollArea`（`max-height:none`、`overflow:visible`），见 §4.21 |
| 侧栏下拉变成整页刷新 | 侧栏 `overscroll-behavior` 是 auto，越界后链到文档层 | 侧栏 `contain` + `html/body` `none`；见 §4.21 |
| 打开先闪 HARNESS 原版 boot 页/白屏 | boot 页样式只在客户端 bundle 里，首帧还是宿主默认 | boot 接管写进 `early.css`（宽高、FAIRY 字样、spinner、画布背景）；见 §4.22 |
| 老提醒越积越多、今天要翻很久 | 过去日期按天平铺且 `done` 被强制为 false | 今天优先；未完成的逾期行不展示，已完成收进「历史」；个人行读取真实 done |
| 旧会话加载后 GenUI 预览先空白、几十秒后才出现 | `root.render()` 异步提交前就把原生代码块藏了；旧历史围栏还要排进 GenUI 的延迟扫描队列 | 构建补丁 `fairyRevealFence` 等 `.genui-dom-fence` 真的有子节点后才隐藏原代码块；未提交时保留原文，不再留白洞 |
| 首页看板标题行换行，手机上“＋ 待办 / 已读全部”竖排、眼睛顶进页头 | `.r` 是普通行内 span 可被折行；hero lift 没有页头下限 | `.r` 改为不折行的 inline-flex、窄列按钮保留 44px 命中盒并用负外边距；`centerHeroEye()` 的 lift 夹在内容视口顶部以下 |
| 会话与工作区管理页徽标被甩到最右、操作在手机挤成错位两行 | 独页沿用了 680px 浮窗样式：标题首个 span 撑满整行、空 `.sm-rowBadges` 吃掉弹性空间、`.sm-rowSecondary` 不换行 | `skin.css` 以 `.sm-page` 作用域覆盖：徽标随标题、元数据回左、≤720px 操作独立成行并保持 44px 触控高度 |
| 1024px 窗口下面板“标准模式 / 完全权限”被截成“标… / 完…” | composer 容器 661–760px 时左翼仅 148px，却仍保留图标、权限圆点和 8px 内边距 | `@container (max-width: 760px)` 隐藏左翼装饰图标与权限圆点并收紧内边距，与 ≤660px 规则一致 |

## 7. 文档规则

- `docs/` 只保留本文件、`REQUIREMENTS.md`、`audits/` 专项审计历史快照与 `demo-diagram-interactive.html`；不提交临时截图（视觉回归输出到已忽略的 `visual-baseline/` / `visual-after/` 或命令行指定目录）。
- 需求变更改 REQUIREMENTS 的对应 R 段与验收；实现/路由/排障改本文件。
- 不写轮次流水账（git 历史里已有）；只写**现在成立**的约定与判据。
- 数字（68 项、29 项等）与代码同步：改测试后同时更新 §5 与 REQUIREMENTS §3。
