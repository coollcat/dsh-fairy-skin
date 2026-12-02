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

1. **CSS 只认根标记**：所有规则挂在 `html[data-fairy-skin="on"]`（手机另加 `data-fairy-compact`）；compact 覆盖必须放在样式表末尾，否则被前文同权重规则盖掉。
2. **composer 只装饰可见主卡**：`data-fairy-composer` 只打在真实主输入卡；`data-fairy-composer-root` / 嵌入会话不装饰，飞书/子代理聊天不会长出第二套翅膀。
3. **首帧前完成测量**：首页 `fit()` 用 `useLayoutEffect`，在 paint 前写入限高；加载骨架也挂同一个 `ref`，骨架不能盖住 composer。
4. **看板限高公式**：`height = max(0, composerTop - boardTop - 14)`；单列让根滚动；双列右列整体限高，左列只给 `.fairy-home-sessions` 限高（`height - 表头 - 8`），表头保持固定。
5. **撤回锚点**：用户消息气泡 = `[data-chat-flow-kind="user"] [data-message-bubble]`；按文案匹配最后一条（分页进来的旧消息不能抢锚点）。按钮 `position:fixed`，`left = bubble.left - 8 - width`，`top` 取气泡垂直中心；`scroll`（document 捕获）/`resize`/`ResizeObserver(chat column)`/400ms 轮询都重新定位；气泡滚出 `[data-chat-flow]` 视口时 `visibility:hidden`。
6. **已读游标**：客户端 `versionOf` 必须 `ms = max(now, log.ms)` 前推；宿主 `logIsNewer` 先比 size，size 为 0 视为未知只比 ms。不要用「等于旧值」的方式确认已读。
7. **首页写 store**：任何宿主写路径都用 `updateHomeStore(mutator)`（读-改-写加锁），禁止整份旧 store 覆盖；飞书同步与待办操作并发时尤其如此。
8. **去重**：`composeSnapshot` 按会话 id 去重，保留最新 log；overlay 只追加缺失行，不覆盖已有行。
9. **定时器有主**：客户端所有 `setInterval` / `setTimeout` / observer 都要进 `track()` 清理；飞书模块不许有定时器（只显式同步）。
10. **性能模式**：`data-fairy-compact` 只关大动画、缩间距、隐藏装饰把手，不关功能；`motion=low` 下保留轻量可见动画（呼吸/眨眼降频，不出现完全静止）。
11. **写回草稿**：走宿主 `inputActions.setDraft`（不 focus、不弹 IME）；DOM 路径只在旧宿主回退。写后轮询校验真的落进编辑器。
12. **没有一次性探针**：不给某个 bug 留常驻 `MutationObserver`/定时轮询，除非它是该功能的真实前提（如撤回的 pending 轮询）。

## 5. 回归清单

自动（每次 build 后至少跑前两项）：

```bash
node tools/verify.mjs                  # 58 项：调度、STOP、面板、召回、样式 token、设置、飞书契约
node tools/test-home-workspaces.mjs    # 22 项：真实工作区、空工作区、overlay、去重、legacy size:0、session-version
node tools/test-feishu-calendar.mjs    # 23 项：OAuth、显式同步、冲突、并发写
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

- **首页** 360 / 390 / 834 / 900 / 1024 / 1254：看板不压输入框注入行；滚动会话列表表头不动；空态只留 Hero；已读会话立即消失且刷新不回。
- **会话**：正在跑时发第二条 → 气泡左侧出现「撤回」；滚动/缩放跟随；点撤回 → 行消失、草稿恢复、toast「已撤回」；等 Agent 读取 → 自动消失。
- **待办**：首页三桶只显示昨天/今天/明天未完成；完成/删除；手机弹窗底部抽屉与 44px 触控。
- **设置**：单开关；余额无 `off`、单 provider 不切换；地图配置保存后刷新仍在。
- **飞书**：点同步才请求；事件删除后本地按规则删除/重建一次；不出现重复事件。
- **亮色**：切换宿主主题，面板、撤回按钮、弹窗都保持可读。

## 6. 常见故障

| 现象 | 根因 | 处理 |
| --- | --- | --- |
| 已读过的会话一直在首页 | 客户端用旧 `ms` 确认已读，宿主游标不前进 | 确认 `versionOf` 前推 `max(now, log.ms)`；宿主重启后生效 |
| 首页出现 3 条同一会话 | 并发 `/home` 各读旧 store，overlay 重复追加 | 按 id 去重取最新 log；overlay 只补缺 |
| 灰点当未读 | 灰点是任务状态（active），不是未读 | 已删除会话节点状态点；未读只看计数/上板 |
| 平板看板盖住 `main / 新建工作树` | 只限高右列/宽屏规则清掉 `max-height`，或最小高度过大 | 每宽度实测 composerTop；单列根滚动、双列左 body 限高；禁止最小高度 |
| 撤回按钮浮在输入框上方 | 旧实现固定 `bottom` 居中 | 锚定气泡左侧；见 §4.5 |
| 撤回闪一下就消失 | 心跳把 `debug-session` 当别的会话 / 轮询行被读走 | 只在同一 session 显示；轮询以 inbox 行为准 |
| 飞书同步覆盖掉刚写的待办 | 整份旧 store 回写 | 一律 `updateHomeStore` |
| 飞书新增/修改的日程不进 Fairy | 同步只回写、导入只读主日历 | 同步改为先推后导；导入遍历所有可读日历；最终持久化用合并而非覆盖 |
| 旧数据永远未读 | `size:0` 被当成 0 字节 | size 0 视为未知，只比时间戳 |
| 热更新后设置卡消失 | HMR 重挂后拿不到 ctx | 设置组件经 `fairyCtx` 句柄取服务，不闭包 `apply` 参数 |
| 手机输入框整块消失 | React 卸载后旧节点被继续装饰 | 结构变更走 MutationObserver + 重新查询；节点 `isConnected` 再写 |
| 文案/入口重复 | 设置键删了但迁移逻辑还在 | 只保留代码常量；未知键由宿主 normalize 丢弃 |

## 7. 文档规则

- `docs/` 只保留本文件与 `REQUIREMENTS.md`（另有 `screenshots/` 视觉基线）。
- 需求变更改 REQUIREMENTS 的对应 R 段与验收；实现/路由/排障改本文件。
- 不写轮次流水账（git 历史里已有）；只写**现在成立**的约定与判据。
- 数字（58 项、22 项等）与代码同步：改测试后同时更新 §5 与 REQUIREMENTS §3。
