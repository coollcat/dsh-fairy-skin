# Fairy 维护手册

面向改这个插件的人：架构、路由、存储、硬约定、排障与回归。
需求与验收口径见 [REQUIREMENTS.md](REQUIREMENTS.md)，本文件不重复。

## 1. 快速命令

```bash
node tools/build.mjs                # src/client/ 改动必跑；写 lib/client.js + lib/early.css
node tools/verify.mjs               # 58 项静态/VM 回归，秒级
node tools/test-*.mjs               # 按改动面选跑，清单见 §5
```

- 改 `src/client/parts/*.js` 或 `skin.css`：build 后**刷新页面**即生效（宿主按文件 rev 提供）。
- 改 `lib/*.js`（宿主）：必须**重启 `dsh web`** 才生效；重启前看到旧行为是正常的，不要据此改代码。
- 不要从会话内重启 3080：会杀掉当前 turn。让用户重启，或另开端口验证。

## 2. 结构

| 路径 | 职责 |
| --- | --- |
| `src/client/parts/00-core.js` | React 句柄、Hero 文案常量、`ROOT` |
| `src/client/parts/10-shell.js` | 启动恢复策略、设置存储/设置卡、侧栏入口、余额、插件列表、composer 基础件 |
| `src/client/parts/20-home.js` | 首页数据、`FairyHome`、看板布局 `fit()`、待办弹窗、Hero、待办页 |
| `src/client/parts/30-map.js` | 工作区视图同步、地图导航链接、瓦片源 |
| `src/client/parts/40-apply.js` | `apply(ctx)`、composer 装饰、撤回、已读确认、心跳、发送钩子、清理 |
| `src/client/skin.css` | 全部皮肤样式，只作用于 `html[data-fairy-skin="on"]` |
| `tools/parts.mjs` | 客户端拼接顺序（顺序即依赖，不可乱） |
| `lib/index.js` | 宿主插件入口：设置、路由、余额、地图配置、GenUI 安装 |
| `lib/home.js` | 首页扫描、快照合成、live overlay、已读游标、`fairy_todo` 工具 |
| `lib/feishu-calendar.js` | 飞书 OAuth、同步、冲突合并 |
| `lib/list-accel.js` | 会话列表冷行缓存 / 头部 memo |
| `lib/map-engine/` | 4 个 `fairy_map_*` 原生工具与高德/OSM 客户端（MIT，见 `NOTICE`） |
| `vendor/session-manager`、`vendor/genui` | 逐字节 vendored，构建校验 sha256 |

客户端不写 `index.js`：`tools/build.mjs` 按 `CLIENT_PARTS` 拼接并包一层模块加载器。

## 3. 宿主路由

| 路由 | 方法 | 作用 |
| --- | --- | --- |
| `/fairy-skin/home` | GET/POST | 读快照（含 overlay/排序）；POST 待办增删改、标记已读、`markAll` |
| `/fairy-skin/settings` | GET/POST | 读写 `settings.json`；未知键丢弃 |
| `/fairy-skin/balance` | GET | 凭据存在性列表；`?provider=` 返回余额 |
| `/fairy-skin/optimize-prompt` | POST | 宿主侧改写草稿（模型解析在宿主） |
| `/fairy-skin/session-version` | GET | 单个会话最新 `{ms,size}`，供客户端确认已读 |
| `/fairy-skin/workspace-view` | GET/POST | 工作区侧栏视图持久化 |
| `/fairy-skin/map-config` | GET/POST | 地图数据源、超时、QPS；Key 只进凭据 |
| `/fairy-skin/map-export` | GET | 高德/腾讯跳转链接代理 |
| `/fairy-skin/map-static` | GET | GenUI 静态图代理（按需） |
| `/fairy-skin/feishu-calendar` | GET/POST | 状态 / 显式同步（先回写本地改动，再导入日历新增与修改） |
| `/fairy-skin/feishu-calendar/pull` | POST | 只导入：读取所有可读日历，按 eventId 去重 |
| `/fairy-skin/feishu-sync` | POST | 待办与日历批量同步 |
| `/fairy-skin/feishu-oauth/start`、`/callback` | GET | OAuth；回调成功后主动同步一次 |

存储目录 `~/.dsh/storages/fairy-skin/`：`settings.json`、`home.json`、`home-scan.json`、`feishu.json`、`workspace-view.json`。
地图 Key 存在 DSH credentials（`AMAP_API_KEY` / 腾讯对应键），不写进设置文件、不下发浏览器。飞书令牌同理。

## 4. 硬约定

1. **CSS 只认根标记**：所有规则挂在 `html[data-fairy-skin="on"]`（窄列另加 `data-fairy-compact`）。手机构图**只认** `html[data-fairy-compact]`，不要再写 `@media (max-width: 600px)` 布局块：媒体查询问的是窗口，compact 问的是列宽，两套写法必然在「宽窗口 + 窄列」下分叉。compact 选择器自带一个属性（非 `html` 开头的选择器再加一层 `html[data-fairy-compact]` 前缀），特异性高于同选择器的普通规则，所以就地写也能覆盖；要改某条 phone 规则，直接改那条 compact 规则，别另起一段尾部覆盖。
2. **composer 只装饰可见主卡**：`data-fairy-composer` 只打在真实主输入卡；`data-fairy-composer-root` / 嵌入会话不装饰，飞书/子代理聊天不会长出第二套翅膀。
3. **首帧前完成测量**：首页 `fit()` 用 `useLayoutEffect`，在 paint 前写入限高；加载骨架也挂同一个 `ref`。只观察看板根、composer 与窗口 resize，**不要**观察 `document.body` 的子树：任何 toast/流式 token 都会触发一次布局读+样式写，元素就会「自己抖一下」。值不变时不写；数据到达后补两次 settle 测量（160/700ms）以接住 composer 的落位。
4. **看板限高公式**：`height = max(0, composerTop - boardTop - 14)`；单列让根滚动；双列右列整体限高（用自己的 `top`，因为 compact 下两列是上下叠的），左列只给 `.fairy-home-sessions` 限高（`height - 表头 - 8`），表头保持固定。compact 单列时由看板自己滚动，不再给两列写列高。
5. **撤回锚点**：用户消息气泡 = `[data-chat-flow-kind="user"] [data-message-bubble]`；按文案匹配最后一条（分页进来的旧消息不能抢锚点）。按钮 `position:fixed`，`left = bubble.left - 8 - width`，`top` 取气泡垂直中心；`scroll`（document 捕获）/`resize`/`ResizeObserver(chat column)`/400ms 轮询都重新定位；气泡滚出 `[data-chat-flow]` 视口时 `visibility:hidden`。
6. **已读游标**：客户端 `versionOf` 必须 `ms = max(now, log.ms)` 前推；宿主 `logIsNewer` 先比 size，size 为 0 视为未知只比 ms。不要用「等于旧值」的方式确认已读。
7. **首页写 store**：任何宿主写路径都用 `updateHomeStore(mutator)`（读-改-写加锁），禁止整份旧 store 覆盖；飞书同步与待办操作并发时尤其如此。
8. **去重**：`composeSnapshot` 按会话 id 去重，保留最新 log；overlay 只追加缺失行，不覆盖已有行。
9. **定时器有主**：客户端所有 `setInterval` / `setTimeout` / observer 都要进 `track()` 清理；飞书模块不许有定时器（只显式同步）。
10. **窄列 = 手机构图**：`data-fairy-compact` 由**可视中列宽**决定（<708 进入，>732 退出，滞回防抖）：取 `.pI_x6G_centerCol` / 主输入卡的最小正值，再减掉覆盖式右栏 `[data-sidebar-right-panel="push"][data-sidebar-right-open]` 占宽（track=false 时主列与 composer 都不缩）。含义是切到手机两排布局，不是性能档。真手机由宿主 head 里的引导脚本先按 `(max-width:600px)` 置位，客户端随后按列宽接管。性能档是 `data-fairy-fx` / `motion=low`，它关大动画、缩间距并停掉无限动效（眼睛只留透明度，骨架屏不闪），不关功能。
11. **写回草稿**：走宿主 `inputActions.setDraft`（不 focus、不弹 IME）；DOM 路径只在旧宿主回退。写后轮询校验真的落进编辑器。
12. **没有一次性探针**：不给某个 bug 留常驻 `MutationObserver`/定时轮询，除非它是该功能的真实前提（如撤回的 pending 轮询）。
13. **动作行是一条右端铁轨，锚点不依赖插件宽度**：composer 右端顺序固定为 `[conversation.input.right 簇][语音座 .uV2eYG_activity][发送]`，三者都钉在卡片右缘（右簇 `+86px` 向左生长、语音座 `+50px`、发送 `+12px`，间距 8px）。不要用「实测右簇宽度再反推语音座位置」（晚几帧、resize 时追赶），也不要假设右簇只有 28px：dsh-armory 的快捷调用会把它撑到 62px 以上，armory 与语音按钮就是这么重合的。紧凑语音座只允许过渡 `opacity`，`right/bottom/height` 一旦加 transition，窗口缩放时它会一路追着别人跑。
14. **空槽位不占位**：`conversation.input.left/right` 里插件当前无内容时仍会挂一个空的 `[data-slot-item]`（宿主给的是 `display:contents`）。chip 外壳规则 `> *` 会把它画成 2px 边框竖杠并多付两段 6px gap，所以 `> :empty` 必须恢复 `display:contents` 并清掉边框/底色；记忆开关左侧的竖杠即此。
15. **个人待办分两类**：导入的日历行（`imported:true` 或 id 以 `cal:` 开头）只能本地勾选完成，不能删除/改文案/改日期；Fairy 自建提醒可完整编辑删除。同步保留导入行的 `done` 且不推送；HTTP `/fairy-skin/home` 不接受 `origin:"agent"`，只有 `fairy_todo` 工具能写入 Agent 来源。

## 5. 回归清单

自动（每次 build 后至少跑前两项）：

```bash
node tools/verify.mjs                  # 60 项：调度、STOP、面板、召回、样式 token、设置、飞书契约
node tools/test-home-workspaces.mjs    # 26 项：真实工作区、空工作区、overlay、去重、legacy size:0、session-version、组百分比口径、个人行语义、origin 防伪
node tools/test-feishu-calendar.mjs    # 23 项：OAuth、显式同步、冲突、并发写
node tools/test-composer-actions.mjs   # 动作行：右簇/语音/发送不重叠、空槽位不占位、resize 立即到位
node tools/test-todos-mobile.mjs       # 360–1440 六档：弹窗、归属、触控、保存失败
node tools/test-header-mobile.mjs      # 顶部四按钮单行
node tools/test-settings.mjs           # 设置写路由
node tools/test-balance.mjs            # 余额路由（mock 凭据）
node tools/test-optimize.mjs           # 优化路由
node tools/test-genui.mjs              # 内置 GenUI
node tools/test-map-engine.mjs         # 地图工具/降级/reload
node tools/test-map-skill.mjs          # 地图 skill 与卡牌
node tools/test-image-svg-html.mjs     # GenUI 内联图
node tools/test-list-accel.mjs         # 列表加速
node tools/test-menu-position.mjs      # 原生菜单定位
node tools/test-restore-policy.mjs     # 启动恢复策略
node tools/bench-list.mjs              # 列表耗时（可选）
```

手动：

- **首页** 360 / 390 / 834 / 900 / 1024 / 1254：看板不压输入框注入行；双列时滚动会话列表表头不动（compact 单列由看板滚动）；打开右栏后看板自动单列、不压右栏；空态只留 Hero；已读会话立即消失且刷新不回。
- **会话**：正在跑时发第二条 → 气泡左侧出现「撤回」；滚动/缩放跟随；点撤回 → 行消失、草稿恢复、toast「已撤回」；等 Agent 读取 → 自动消失。
- **待办**：首页三桶只显示昨天/今天/明天未完成；待办页今天在最上、过去收进「历史」；个人提醒可勾选，导入行无删除按钮；Fairy 自建提醒可删除；手机弹窗底部抽屉与 44px 触控。
- **设置**：单开关；余额无 `off`、单 provider 不切换；地图配置保存后刷新仍在。
- **飞书**：点同步才请求；事件删除后本地按规则删除/重建一次；不出现重复事件。
- **亮色**：切换宿主主题，面板、撤回按钮、弹窗都保持可读。

## 6. 常见故障

| 现象 | 根因 | 处理 |
| --- | --- | --- |
| 已读过的会话一直在首页 | 客户端用旧 `ms` 确认已读，宿主游标不前进 | 确认 `versionOf` 前推 `max(now, log.ms)`；宿主重启后生效 |
| 首页出现 3 条同一会话 | 并发 `/home` 各读旧 store，overlay 重复追加 | 按 id 去重取最新 log；overlay 只补缺 |
| 灰点当未读 | 灰点是任务状态（active），不是未读 | 未读在行标题前画圆点并加粗；灰点不表示未读 |
| 工作区百分比停在 8x% 上不去 | 旧口径把已读历史会话的叶子和手工待办混进分母 | 组百分比只算上板会话（未读/在跑）的树叶；见 R4 |
| 新会话显示「未命名会话」 | overlay 在扫描缓存窗口内补行，标题服务尚未 fold 出标题 | 用首条用户输入兜底；blank 会话不上板；见 `firstPromptOf` |
| 窄屏输入坞被注入撑成多排 | `conversation.input.left` 里的插件注入在 Host 流里独占一行，与 trailing 分开 | compact 下把 `.uV2eYG_row` 变成一行 flex（注入左、trailing 右），空 tools 隐藏；见样式表末尾 compact 块 |
| 平板看板盖住 `main / 新建工作树` | 只限高右列/宽屏规则清掉 `max-height`，或最小高度过大 | 每宽度实测 composerTop；单列根滚动、双列左 body 限高；禁止最小高度 |
| 撤回按钮浮在输入框上方 | 旧实现固定 `bottom` 居中 | 锚定气泡左侧；见 §4.5 |
| 撤回闪一下就消失 | 心跳把 `debug-session` 当别的会话 / 轮询行被读走 | 只在同一 session 显示；轮询以 inbox 行为准 |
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
| 老提醒越积越多、今天要翻很久 | 过去日期按天平铺且 `done` 被强制为 false | 今天优先；`due<today` 收进「历史」折叠；个人行读取真实 done |

## 7. 文档规则

- `docs/` 只保留本文件与 `REQUIREMENTS.md`（另有 `screenshots/` 视觉基线）。
- 需求变更改 REQUIREMENTS 的对应 R 段与验收；实现/路由/排障改本文件。
- 不写轮次流水账（git 历史里已有）；只写**现在成立**的约定与判据。
- 数字（58 项、22 项等）与代码同步：改测试后同时更新 §5 与 REQUIREMENTS §3。
