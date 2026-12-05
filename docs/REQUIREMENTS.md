# Fairy 需求与数据契约

当前版本 0.3.23。本文件是**需求唯一真源**：用户看到什么、不能出现什么、验收怎么判。
实现细节、路由、存储和回归操作见 [MAINTENANCE.md](MAINTENANCE.md)。

## 0. 不变量

1. **造型不变**：配色、圆角、间距、Fairy 眼徽、三翼输入坞、手机两排、看板骨架都按现有截图。
2. **宿主交互树不动**：只叠加图层与重排装饰，不改写原生按钮的事件；停用/卸载后界面回到原生。
3. **数据不丢**：`~/.dsh/storages/fairy-skin/*` 旧键可读；删掉的设置键在读取时被忽略，不做破坏性清空。
4. **上游不碰**：`vendor/`、`lib/genui-host.js`、`lib/session-manager-client.js`、`lib/map-engine/` 内逻辑不改，只改调用面。
5. **每个阶段**：`node tools/build.mjs` → `node tools/verify.mjs` → 相关 `tools/test-*.mjs` 全过。

## 1. 交互需求

### R1 启用 / 停用合并

- 设置里只有一个「Fairy」开关，一个 `enabled` 状态；开态显示「Fairy · 开」，关态同一行显示「Fairy · 关」。
- 点击后写设置，400ms 后整页重载；没有独立「启用皮肤」卡，也不出现两份导航图标。
- 验收：设置页只有一个 Fairy 开关；两态往返各只触发一次重载。

### R2 侧栏入口与余额

- 侧栏「会话与工作区」「待办」共用 `registerPanelEntry({id,label,order,icon,page})` 与一个 16px 共享图标组件。
- 余额按钮不显示悬停说明、没有 `off` 档；宿主 `GET /fairy-skin/balance` 返回已配置凭据的 provider：
  - 两家可用 → 点击在 GO ↔ DeepSeek 间切换；
  - 只有一家 → 固定显示，不切换；
  - 一家都没有 → 整个按钮不渲染。
- 验收：无 title 提示；无 `off`；无凭据时按钮消失；单 provider 时不循环。

### R3 文案固定

- 品牌副标题、Hero 三段与副标题、输入框占位、会话入口文案都是代码常量。
- 设置页没有「高级 · 文案」；`data-fairy-brandsub/herot/heros/footer` 与迁移逻辑已删除。

### R4 首页看板

- **上板口径**：只显示 `unread || running` 的会话；已读且不在跑的会话不出现。
- **排序**：组内按宿主 `rank` 升序 —— 已完成且未读在前（按完成时间倒序），运行中/未完成在后（按最近活动倒序）；同 rank 以 id 稳定排序。
- **打开即读**：点会话行先本地移除（记 `seenFloor`），POST `seen`；失败把行加回并提示。
- **进度**：有任务树显示实测百分比与三段条；无树用平条表示状态（在跑 0%、已结束 100%），旁标「无任务树」，不伪造测量值。
- **工作区百分比**：只统计上板会话（未读/在跑）的任务树叶，不含已读历史会话，也不含手工待办（后者归项目面板）。
- **个人待办**：只放「昨天逾期 / 今天 / 明天」三桶，只显示未完成且有日期的条目；每桶 4 条，超出「还有 N 项」；更早逾期与已完成只在待办页。
- **个人提醒可处理**：个人行可本地勾选完成（导入的飞书日历事件只标记完成、不删除不改造；Fairy 自建提醒可完整编辑与删除）；已完成的提醒不再算逾期，也不进「未完成」。
- **个人完成度**：圆环与 `完成/总数` 只统计截止日期为**今天或明天**的条目；更早（逾期）与更晚（后天及以后）、无日期的条目都不进入分母。
- **项目待办**：仅当该项目 `todosTotal > 0` 时出现；`origin=agent` 行带「Agent」徽标。人也能完成同一批条目；冲突以 `updatedAt` 最新为准。
- **空态**：三块都空时只留眼徽、固定文案与输入坞（不渲染空看板）；有会话但没有项目待办 → 隐藏项目面板，会话区单列占满。
- **加载/失败**：首屏骨架，不拿旧项目冒充新数据；失败显示「加载失败，重试」；缓存过期显示 stale 提示与重试。
- **高度**：看板底边必须在输入框上方，绝不盖住输入框右上角的原生注入行（`main / 新建工作树`）。每个宽度实测间距；单列时看板自身滚动，双列时右列整体限高、左列只让会话 body 滚动（表头固定）。
- 验收：四档宽度下开启首页，看板与输入框注入行不重叠；滚动会话列表时表头不动；已读会话立即消失且刷新后不回来。

### R5 项目待办与 Agent

- 宿主工具 `fairy_todo`：`action: add | complete | list`。
  - `add(text, due?)` 写入当前工作区项目，`origin:"agent"`，text 1–200 字，due 可空 `YYYY-MM-DD`；
  - `complete(id)` 只完成当前项目条目，可重复调用；
  - `list` 返回当前项目全部条目（含 done / origin）。
- 项目只能由 `exec.agent.session.header.cwd` 归一得到，不能跨项目；项目不匹配时拒绝并回显允许项目。

### R6 新建待办弹窗

- 单表单：内容 textarea（3–8 行自适应，一行一条）、归属（个人 / 项目 + 工作区）、截止日期（一个，作用于本批）、取消 / 保存。
- 删除页签与行首日期解析；保留 200 条 / 单条 200 字校验。
- 失败保留草稿；提交中禁用；桌面居中弹窗、手机底部抽屉，滚动区与固定头尾分离。

### R7 飞书个人日历

- **只显式同步**：只有用户点同步按钮（`POST /fairy-skin/feishu-calendar`）或 OAuth 回调成功才执行；模块内没有定时器，页面加载/保存待办不推送。
- **一次同步 = 先推送，再导入**：先把本地 Fairy 自建事件回写飞书（避免未同步改动被覆盖），再拉取飞书日历里新增/修改的日程为个人待办；导入范围是主日历 + 用户可读的其他日历（课程/共享），按 `eventId` 去重，写回目标仍是主日历。
- 飞书「获取日程」只返回 `create_time`（秒级），没有 `update_time`；`create_time` 只作诊断，不参与冲突比较。
- 比对基线是映射里的 `pushedAt`（上次一致）+ 内容 hash（summary / 日期等 Fairy 自有字段），容差 3 秒：
  - 远端变、本地 `updatedAt` 未超过 `pushedAt+3s` → 拉取远端；
  - 本地变、远端 hash 未变 → PATCH；
  - 两侧都变且无远端时间 → 本地胜，PATCH 到飞书（已知限制）；
  - 将来若返回 `update_time`，按毫秒比较。
- 删除：远端事件被删/取消且本地未在 `pushedAt` 后修改 → 删本地；本地改得更晚 → 重建一次（generation+1、新 `pushedAt`），不无限重建。
- 只处理差异；映射按 eventId 去重；`imported` 事件不回写、不改格式；密钥只存在宿主。
- **本地完成与删除**：导入行（`imported:true` 或 `cal:` 前缀）允许本地勾选完成，同步保留该状态且不推送；不允许删除/改文案/改日期。Fairy 自建提醒可完整编辑与删除。HTTP 路由不可伪造 `origin:"agent"`。

### R7b 待办页历史收纳

- 议程按「今天 → 未来 → 未排期 → 历史」排序，今天永远是第一条。
- 所有 `due < today` 的条目收进页面底部折叠块「历史 · N 条」，默认关闭；「已完成」筛选保持平铺时间线。
- 全年节奏收进折叠摘要，默认关闭；头部显示「项目 done/total · 今天 N 条 · 逾期 N 条 · 提醒 N」。

### R8 发送后撤回（Agent 尚未读取）

- 消息发出后仍是宿主 pending occurrence（`inbox` 投影的 `next-turn` 排队项或 `next-step` 插话项）时，在**这条用户消息气泡左侧**（8px 间距、垂直居中）出现「撤回」小按钮。
- 小条跟随滚动 / 窗口缩放 / 列宽拖动重新定位；气泡滚出视口时隐藏，滚回再出现；行被宿主读取后自动消失。
- 点击 → `session.updateQueue(id,{kind:'remove'})`；成功提示「已撤回」，输入框为空时把原文写回草稿（不 focus、不弹输入法）；`queue-item-not-found` 提示「已被读取，无法撤回」，其它失败「撤回失败」。
- 只显示最新一条；子代理（one-shot）不显示；发送正在运行的 STOP 点击不触发。

### R9 已读与未读

- 宿主读模型是 `{ms,size}` 游标：
  - size 已知时**先比 size**（size 变大即未读），size 相同再比 ms；
  - `size:0` 视作未知，只比时间戳（兼容旧数据）。
- 客户端确认已读必须把 `ms` 前推（`max(Date.now(), log.ms)`），否则宿主 `laterCursor` 不前进，行会永远未读。
- 打开会话、从工作区入口进入、滚动到底都算读过；「已读全部」只清 `unread === true` 的行。
- 灰点不是未读：会话任务的状态点（灰=active、绿=done）与未读无关；未读只由首页计数和行本身表达。
- 未读必须在行上可见：标题前圆点 + 标题加粗，顶部计数只做汇总。

### R10 布局适配

- 手机（360–430）：两排输入坞、chip 单行不溢出、弹窗底部抽屉、触控目标 ≥44px；IME 上浮时头部不被顶出。
- 窄列：插件注入（如记忆）与语音/发送同处输入坞底部一行；注入不得独占一行把输入坞撑成三排。
- 平板 / 桌面：首页双列、输入框宽度把手、头部四按钮单行、右上原生注入行不被覆盖。
- 中列宽度是唯一判据：`compact` 取中列可视宽（`.pI_x6G_centerCol` / 主输入卡），减掉覆盖式右栏占宽；不按窗口宽度判断。首页看板宽度用所在列的 `100%`，不得用 `100vw`；窄列（含覆盖式右栏）自动单列。
- 看板高度按每个宽度的真实间距计算，不设会压回输入框的最小高度；布局在首帧前完成，不闪一下。

## 2. 数据契约

### 2.1 首页快照（`lib/home.js`，`SCAN_SCHEMA = 3`）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `hasTree` | boolean | 本轮扫描是否命中任务树 |
| `phase` | `running` \| `finished` | 是否生成中 |
| `finishedAt` | number \| null | 观测到 running→false 时写入 `store.turns[id]`；无观测回退 `log.ms` |
| `unread` | boolean | `logIsNewer(log, read[id])` |
| `rank` | number | 升序；已完成未读按 `finishedAt` 倒序，其余按 `log.ms` 倒序 |
| `progress` | number \| null | 有树为 0–100 实测；无树为 null |
| `percent` | number | `progress` 整数；null 时按 running 0 / finished 100 |

- 扫描缓存 TTL 300s；每次请求刷新 running 标志；客户端运行中 10s、否则 30s 轮询。
- 缓存外的新会话 / 新标题通过 live overlay 合并（`agents.list()` + `sessionPersistence` + `sessionTitle`）；按 id 去重，保留最新日志。
- 设置键见 `SETTINGS_SPEC`（`lib/index.js`）：`enabled`、`restoreManySessions`、`passiveSessionOpen`、`motion`、`eye`、`wave`、`grain`、`grid`、`optimizeProvider/Model`、`mapProvider/TimeoutMs/MaxQps`、`hiddenPlugins`、`chatWidth/Px`、`composerWidth`。

### 2.2 持久层

| 文件 | 内容 |
| --- | --- |
| `settings.json` | 上述设置键（跨设备） |
| `home.json` | 待办、已读游标、turn 完成时间、feishu 映射（部分） |
| `home-scan.json` | 首页扫描缓存（schema 3，旧版丢弃） |
| `feishu.json` | 飞书 OAuth 令牌与日历映射 |
| `workspace-view.json` | 工作区侧栏视图（宿主权威 + head 种子） |

### 2.3 宿主路由

`/fairy-skin/{home, settings, balance, optimize-prompt, session-version, workspace-view, map-config, map-export, map-static, feishu-calendar, feishu-sync, feishu-oauth/start, feishu-oauth/callback}`。
详细职责见 [MAINTENANCE.md](MAINTENANCE.md) §2。

## 3. 验收基线

- 自动：`node tools/build.mjs` 两次字节一致；`node tools/verify.mjs` 60 项全过；`tools/test-*.mjs` 全过（清单见 MAINTENANCE §5）。
- 手动：360 / 390 / 834 / 900 / 1024 / 1254 / 1440 七档宽度；暗色 + 亮色；触控 + 鼠标；首页、会话、待办页、设置页、地图卡。
- 每次改动只动一个面：客户端 CSS/JS 刷新页面即可；宿主 `lib/*.js` 必须重启 `dsh web` 才生效，重启前不要下结论。

## 4. 术语

- **上板**：进入首页会话任务列表。
- **pending occurrence**：宿主 `inbox` 投影里尚未被 Agent 取走的发送项。
- **compact**：窄列构图（`data-fairy-compact`，主列宽 <708 进入 / >732 退出），切手机两排输入坞；手机构图只由这一个属性表达，真手机在 head 引导脚本里按 `(max-width:600px)` 先置位。性能档另由 `data-fairy-fx` 表达。
- **Fairy 眼**：首页中央的眼睛徽记（旧文档称 hero eye）。
