# Fairy 需求与数据契约

版本以 `package.json` 为准（当前 0.4.6）。本文件是**需求唯一真源**：用户看到什么、不能出现什么、验收怎么判。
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
- 点击后等待设置保存成功，再于 400ms 后整页重载；失败保留开关并显示重试。没有独立「启用皮肤」卡，也不出现两份导航图标。
- 关闭皮肤后必须回到原生启动恢复、原生会话打开语义和原生滚动条；宿主加速补丁随开关创建与销毁，不能只在插件启动时读取一次。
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
- **上板上限**：每个工作区最多 4 行、总计 36 行，且只裁剪**展示**（按宿主 rank 顺序裁尾）；扫描本身不裁剪，刚结束的未读会话不会被同项目里更旧的未完成行挤掉。
- **排序**：组内按宿主 `rank` 升序 —— 已完成且未读在前（按完成时间倒序），运行中/未完成在后（按最近活动倒序）；同 rank 以 id 稳定排序。
- **打开即读**：点会话行先本地移除（记 `seenFloor`），POST `seen`；失败把行加回并提示。
- **已读全部**：一次提交当前未读行的精确版本，原子更新游标；请求期间新产生的输出继续保持未读。失败撤销本地过滤并提示重试。
- **进度**：有任务树显示实测百分比与三段条；无树用平条表示状态（在跑 0%、已结束 100%），不写任何「无任务树」字样，也不伪造测量值；工作区组头在没有实测树时省略百分比。
- **工作区百分比**：只统计上板会话（未读/在跑）的任务树叶，不含已读历史会话，也不含手工待办（后者归项目面板）。
- **个人区**：只放「今天 / 明天」两桶，只显示未完成且有日期的条目；**逾期（未完成且 due 早于今天）一律不展示**，不占桶、不计数；每桶 4 条，超出「还有 N 项」；已完成只在待办页。
- **个人行来源**：一行可能是时间安排（飞书日历导入，`kind:"schedule"`，id `cal:`）、飞书任务（`kind:"task"`，id `task:`）或 Fairy 自建待办（`kind:"todo"`）。日程行可本地勾选完成（只标记、不删除不改造日历事件）；飞书任务勾选把完成状态回写飞书；Fairy 自建待办可完整编辑与删除。
- **个人完成度**：个人面板不画圆环、不报 `完成/总数`；只报可见条目数。
- **项目待办**：仅当该项目 `todosTotal > 0` 且还有未完成条目（`todosDone < todosTotal`）时出现；全部完成的项目不再占一张 100% 卡。`origin=agent` 行带「Agent」徽标。人也能完成同一批条目；冲突以 `updatedAt` 最新为准。
- **空态**：三块都空时只留眼徽、固定文案与输入坞（不渲染空看板）；有会话但没有项目待办 → 隐藏项目面板，会话区单列占满。
- **加载/失败**：首屏骨架，不拿旧项目冒充新数据；失败显示「加载失败，重试」；扫描缓存过期不提示，客户端按退避自动重拉直到数据新鲜（页面隐藏时等可见再拉）。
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

### R7 飞书时间安排与任务

- **只显式同步**：只有用户点同步按钮（`POST /fairy-skin/feishu-calendar`）或 OAuth 回调成功才执行；模块内没有定时器，页面加载/保存待办不推送。
- **一次同步 = 先推送，再导入**：先把本地 Fairy 自建事件回写飞书（避免未同步改动被覆盖），再拉取飞书日历里新增/修改的日程为个人待办；导入范围是主日历 + 用户可读的其他日历（课程/共享），按 `eventId` 去重，写回目标仍是主日历。
- 飞书「获取日程」只返回 `create_time`（秒级），没有 `update_time`；`create_time` 只作诊断，不参与冲突比较。
- 比对基线是映射里的 `pushedAt`（上次一致）+ 内容 hash（summary / 日期等 Fairy 自有字段），容差 3 秒：
  - 远端变、本地 `updatedAt` 未超过 `pushedAt+3s` → 拉取远端；
  - 本地变、远端 hash 未变 → PATCH；
  - 两侧都变且无远端时间 → 本地胜，PATCH 到飞书（已知限制）；
  - 将来若返回 `update_time`，按毫秒比较。
- 删除：远端事件被删/取消且本地未在 `pushedAt` 后修改 → 删本地；本地改得更晚 → 重建一次（generation+1、新 `pushedAt`），不无限重建。
- **导入行随日历消失**：pull 收尾按 `imported===true` 的映射核对本轮 live 事件集合（cancelled 视为消失），消失即删本地行与映射，结果返回 `removed`/`cleaned`；只在 due 落在拉取窗口内、映射日历属于本轮扫到的日历、且本轮列表完整（`has_more` 有游标、未命中 2000 上限、实例全部抓取成功）时执行，否则标 `incomplete:true` 且一条不删。
- **重复日程展开**：list 只返回主事件，主事件不建行；用 `GET /calendar/v4/calendars/{id}/events/{event_id}/instances` 按 ≤700 天分段展开（区间上限 732 天，超了飞书报 400/190014），每个实例一行（id 为 `cal:<实例 event_id>`），`is_exception` 实例跳过（list 已单独返回），全局按 event_id 去重，实例总数上限 2000。
- **时间保真**：定时事件写入可选 `at:"HH:mm"`（Asia/Shanghai 换算），全天事件写 `delete at`；判等用 text+due+at，`fingerprint` 仍只按 text/due，推送方向不写 at。没有 at 时改时间视为无变化。
- 只处理差异；映射按 eventId 去重；`imported` 事件不回写、不改格式；密钥只存在宿主。
- **本地完成与删除**：导入行（`imported:true` 或 `cal:` 前缀）允许本地勾选完成，同步保留该状态且不推送；不允许删除/改文案/改日期。Fairy 自建提醒可完整编辑与删除。HTTP 路由不可伪造 `origin:"agent"`。
- **任务即真正的待办**：同一 OAuth 授权额外申请 `task:task:read` / `task:task:write`，从 `GET /task/v2/tasks?completed=false&type=my_tasks` 分页拉取我负责的未完成任务，映射为 `task:<guid>` 行（`kind:"task"`、`imported:true`），标题、截止日期与时刻（`at`）随任务更新；远端完成或删除的任务在列表完整时从本地移除。
- **任务完成回写**：勾选 `task:` 行先 `PATCH /task/v2/tasks/{guid}`（`completed_at` 为毫秒时间戳，取消完成为 `"0"`），成功后才改本地；缺少 `task:task:write` 时保持本地勾选。任务授权缺失不阻塞日历导入，状态接口分别报告 `taskScope` / `taskWriteScope`。

### R7b 待办页：项目分块 + 个人议程

- **项目区在上，一项目一块**：每块含项目名、`已完成/总数`、进度条与「＋ 流水」「＋ 待办」；默认只展开「最早有未完成节点」的那个项目，其余折叠并显示 `今天 N · 逾期 M` 摘要。块内按流水（`todos.streams`）分组，未归类兜底；组内按逾期 → 今天 → 未来 → 未排期排序，已完成折叠在同块「已完成 N」里。
- **行内一眼可读**：每行复选框、正文、`Agent` 徽标、日期胶囊（`逾期 N 天` / `今天` / `明天` / `MM/DD` / `未排期`）与删除；定时导入的提醒在正文前显示 `HH:mm`。
- **一次点击录入**：流水头的「＋」就地开一行输入框，回车写入该流水，Esc 关闭；不必再开弹窗。项目级录入仍走共享弹窗。
- **全部完成（100%）的项目不再显示**；仅「已完成」筛选能看到它的历史条目。
- **个人议程在下**：承载时间安排（飞书日程）与个人待办（飞书任务 / Fairy 自建），按「今天 → 未来 → 未排期 → 已完成历史」排序；**逾期行不渲染**，历史与全年节奏默认折叠；全年节奏只统计当年且不含隐藏的逾期行。
- 五个筛选取并集口径作用于两块：全部 / 今天 / 未完成 / 已完成 / 无日期。头部仍分别报「项目 done/total · 今天 N 条 · 时间安排 N 条 · 待办 N 条」，不再报逾期。
- 历史与全年节奏关闭时不构造内部列表；页面加载失败提供重试，重新聚焦页面或恢复可见时刷新数据。
- **同步区不折叠**：只保留「同步飞书」（一次完成写回 + 导入日程/任务）与「同步项目表格」两个动作，不再提供单独的导入按钮和 `.ics` 下载入口。
- 全年节奏的摘要与日条只统计当前展示年份；同步区常驻，进入页面即读取项目表格配置，区分读取中、未配置、已配置和读取失败，不能把配置存在称为连接成功。日历状态未返回前不得默认判为未授权。

### R8 发送后撤回（Agent 尚未读取）

- 消息发出后仍是宿主 pending occurrence（`inbox` 投影的 `next-turn` 排队项或 `next-step` 插话项）时，在**这条用户消息自己的动作行里、复制按钮旁边**出现「撤回」小按钮；不再使用悬浮定位。
- 动作行由气泡自身的 flex 布局排列：桌面、平板、手机与窄列同一套规则，没有按设备重算的坐标；气泡滚出视口时按钮随气泡消失，滚回自然出现。
- 可见性只由宿主 `inbox` 投影决定：同一会话在任意设备打开都得到同一枚按钮，不依赖本标签页是否「见过」这条消息；行被宿主领取后自动消失。
- 匹配限定当前主会话的消息流：右栏嵌入聊天与保留会话的气泡不参与。
- 撤回只提供可安全恢复的纯文本消息；含图片/文件块的队列行不显示按钮，避免删除后无法恢复附件。
- 点击 → `session.updateQueue(id,{kind:'remove'})`；成功提示「已撤回」，输入框为空时把原文写回草稿（不 focus、不弹输入法）；`queue-item-not-found` 提示「已被读取，无法撤回」，其它失败「撤回失败」。
- 子代理（one-shot）不显示；发送正在运行的 STOP 点击不触发。

### R9 已读与未读

- 宿主读模型是 `{ms,size}` 游标：
  - size 已知时**按 size 判断**（size 变大即未读）；size 相同或变小时不因 mtime 变化而恢复未读；
  - `size:0` 视作未知，只比时间戳（兼容旧数据）。
- 客户端确认已读必须把 `ms` 前推（`max(Date.now(), log.ms)`），否则宿主 `laterCursor` 不前进，行会永远未读。
- 打开会话、从工作区入口进入、滚动到底都算读过；「已读全部」只清 `unread === true` 的行。
- 灰点不是未读：会话任务的状态点（灰=active、绿=done）与未读无关；未读只由首页计数和行本身表达。
- 未读必须在行上可见：标题前圆点 + 标题加粗，顶部计数只做汇总。

### R10 布局适配

- 手机（360–430）：两排输入坞、chip 单行不溢出、弹窗底部抽屉、触控目标 ≥44px；IME 上浮时头部不被顶出。
- 窄列：插件注入（如记忆）与语音/发送同处输入坞底部一行；注入不得独占一行把输入坞撑成三排。
- 平板 / 桌面：首页双列、输入框宽度把手、头部四按钮单行、右上原生注入行不被覆盖。
- 宽度把手只在两侧留有余量时出现：`[data-conversation-content]` 可视宽减去当前列宽不足 176px（宿主给原生把手预留的边缘预算）时不添加并移除把手；手机、平板和窄窗口与手机构图一致，不因设备类型例外。
- 对话宽度默认满宽（`full`）：没有右侧停靠面板时铺满真实滚动口（扣掉滚动条宽度）；标准 880 / 宽 1080 仅在用户显式选择或拖动后使用。可用宽度不足时任何预设都收敛到当前可用宽，不撑破容器。
- 右侧 SessionPanel 置顶（`data-session-panel-reserve`）时，`full` 先为宿主停靠探针留 380px（外加 1px 取整余量）；只有剩余对话宽仍 ≥360 才预留，否则不预留、允许面板以浮层出现，对话继续铺满。面板挂载/卸载/停靠状态切换后，内联 `--dsh-chat-end-inset` 必须重算，不能残留 0 或旧留白。
- 拖拽提交：`pointercancel` / `lostpointercapture` 与未移动的按下不落盘；拖到当前最大宽（或满宽模式的更宽方向）保持 `full`，不写成 `custom`；`custom` 像素先 clamp 到 320–2400 再保存并随宿主种子同步。
- 旧浏览器镜像里沿用的默认 `chatWidth:"standard"` 由客户端一次性升级为 `full` 并写回 localStorage；宿主显式设置、`wide`、`custom` 与之后再次选择的 `standard` 不被覆盖；非法 `chatWidth` 或缺少像素值的 `custom` 回退到默认 `full`。
- 宿主的额外设置键（`chatWidthPx`、`passiveSessionOpen`）也随 head 种子合并；不能因为 `DEFAULT_SETTINGS` 没有该键就丢掉。
- 子代理页（右侧边栏对话）不参与宽度体系：嵌入会话的列不得被标成宽度列、不长把手、不写 `--fairy-chat-width`，也不进 `compact` 判据；主对话切到首页或页面后，侧栏对话不会被当成主列接管宽度状态。
- 中列宽度是唯一判据：`compact` 取中列可视宽（`.pI_x6G_centerCol` / 主输入卡），减掉覆盖式右栏占宽；不按窗口宽度判断。首页看板宽度用所在列的 `100%`，不得用 `100vw`；窄列（含覆盖式右栏）自动单列。
- 看板高度按每个宽度的真实间距计算，不设会压回输入框的最小高度；布局在首帧前完成，不闪一下。
- 触屏/窄列：悬停才出现的操作（议程删除等）在 `(pointer: coarse)` 与 `[data-fairy-compact]` 下必须可见可点，行高与命中盒 ≥44px；coarse 输入控件字号 ≥16px，避免 iOS 聚焦缩放；窗口断点的窄布局（设置导航/返回键、`.sm-page` 行）提供 compact 孪生。关键 `max-height` 先写 `vh` 再写 `dvh`；fixed 顶栏/Toast/底部弹层为 `env(safe-area-inset-*)` 留出兜底，当前宿主未启用 `viewport-fit=cover` 时为零。

### R11 侧栏滚动与首帧

- **一次手势一个滚动面**：手机抽屉与桌面侧栏都只滚 `.hHd-Xa_scrollArea`；插件栏 → 工作区表头 → 会话连续滚动，不出现「插件栏消失后要松手再拉一次」的两段式卡顿。
- **越界不换页**：滚到顶部/底部只停在侧栏，文档层不滚动、不触发浏览器下拉刷新；侧栏保留自身回弹（`contain`），根元素关闭文档级 overscroll。
- **首帧即 Fairy**：`<html>` 画布、内核 boot 卡（FAIRY 字样、品牌色 spinner、Fairy 渐变、可读提示与失败列表）在客户端 bundle 运行前就成立；不出现 HARNESS 原版 boot 页或白屏。
- **只做样式接管**：boot 接管只覆盖 CSS 与结构选择器，不替换宿主 index、入口 JS 或应用根；需要真正换壳时按 MAINTENANCE §4.22 的 fork 路径处理，不在插件里伪装。
- 验收：抽屉里一次上滑可直接滚到会话列表底；到顶继续下拉不刷新；冷启动录屏首帧为 Fairy 背景与 FAIRY 字样。

### R12 性能与注入边界

- **GenUI 客户端按需加载**：`lib/client.js` 不再内联 GenUI 渲染器；它作为同目录的包内 chunk `lib/client.genui.js`，在首次出现会话（`[data-chat-flow]` / `[data-conversation-session]` / `[data-genui-tool]`）时通过 `require.async` 加载并注册。首页/新建任务首屏不下载、不解析、不执行 GenUI；宿主已内置 GenUI 时直接使用宿主实现。卸载/重建时释放已应用的 GenUI 实例。
- **不预取重型资产**：首个 GenUI 围栏不再自动预取 `mermaid.js` / `three.js`；只有真正需要对应组件时才按需加载。
- **扫描有主**：GenUI 客户端在会话投影更新时不再对全部已挂载围栏做全量重扫（由 DOM 观察与挂载事件处理，保留低频兜底）；200ms 根扫描退到 1s 兜底（根断开时仍立即恢复）；5s/15s 兜底放宽到 15s/45s。
- **常驻提示不重复**：Fairy 只向 system prompt 注入精简后的 GenUI/地图提醒；GenUI 常驻段只保留触发、先加载 `genui` 的指令与硬约束（语言、合法 JSON、校验、规模、秘密、围栏位置），组件词汇、字段、范例与问卷配方只在 skill 中说一次；Fairy 桥只留宿主没有的扩展（image 的 svg/html 内联）。基础版 skill 词汇与宿主 schema 对齐。宿主 `system-prompt/assemble` 对 `componentReference` 按 skill 内容缓存，不再每轮解析 skill 文档。
- **问卷一卡多题**：交互问卷用 `card` 包多组 `choices(group)`（每组 4 项）+ 每组第 5 行 `input` + 一个带 `action` 的 `submit`（`groups` 只列问题组）；卡片为描边圆角、圆形单选、全宽实心「确定」，提交后的回复气泡显示「问题：答案」摘要而不是原始 JSON。
- **显示热路径无强制布局**：composer 的 values/heartbeat 轮询只在结构或尺寸变化时读几何；模式 chip、hero 表面、可见 composer 都复用结构期结果；contenteditable 文本读取不调用 `innerText`；每个会话的 `findVisibleConversationId` 复用已解析的 composer 卡片，结构变动才失效。
- **跨请求复用与单次序列化**：侧栏地图 `map-search` / `map-route` 路由复用同一批地图客户端（TTL 缓存与限速器跨请求生效，配置或凭据变化时重建，卸载时释放）；`/home` 快照每个请求只序列化一次；列表头磁盘缓存每条只序列化一次；GenUI `system-prompt/assemble` 每次只扫描一次工具清单；`hostSelector` / `hostClassNames` 按 token 记忆化。
- **首屏链路**：宿主 `<head>` 注入当前设置快照（`__fairySettingsSeed`），客户端首帧直接采用并跳过 hydration GET；工作区视图带 `__fairyWorkspaceViewSeed`，规范化后相同/回显值不 POST，宿主相同视图不写盘；客户端 apply 即预取 `/fairy-skin/home`，首个看板挂载直接消费；会话管理器客户端只在打开「会话与工作区」页时加载，空闲不预取、不触发更新检查；装饰样式 `early-fx.css` 与交互运行时 `fx.js` 组成高特效按需包，只在 boot ready 后、实际为全效档时加载（低功耗/自动判低不请求；切低档移除 link/script 并卸载运行时）。兼容旧宿主/旧客户端的回退路径保留。
- **眼睛定位与重绘**：浮动只在内层 `.fairy-eye-motion`，外框定位测量不受动画相位影响；先读完再写，水平中心相对 hero 计算；常驻 SVG 缩放/旋转与光晕呼吸取消，只留事件驱动眨眼/瞥视；低功耗/减弱动效完全静止；hero lift 过渡期间按计算后的实际 transform 补偿。验收：`node tools/test-eye-load.mjs`、headless 全效档闲置主线程任务下降且眼睛外框位置在采样期不变。
- **高特效按需包**：`src/client/fx/high-fx.css` 进 `lib/early-fx.css`，`src/client/fx/high-fx.js` 构建为 `lib/fx.js`（宿主路由 `/fairy-skin/fx.js`，immutable + 内容 hash）；只有 `motion=full` 且 `data-fairy-perf="ready"` 才请求，低档页面零请求；切低档立即移除 link/script、调用 `deactivate()` 清注入节点/监听器/root 属性。状态 `data-fairy-fx-pkg`（`off|loading|ready|error`）写入 root，设置页「高特效包 · 按需下载」显示并支持预览与失败重试；脚本失败不随 values 帧重试。高特效内容：三层极光/星尘/指针光场/网格视差/扫描线；眼徽轨道环、指针注视与倾斜、输入/发送瞳孔反馈、点击冲击波+火花、发送眨眼；看板面板指针倾斜+高光、行扫光、运行/未读/进度条动效；输入坞聚焦与运行光带、输入频谱、发送脉冲；侧栏/页签/对话/弹窗/提示细节动效。`prefers-reduced-motion` 关闭新增动画，隐藏标签暂停；圆形轨道/涟漪/光斑显式 `corner-shape: round`（宿主全局 superellipse）。运行时无 idle rAF/定时器，指针更新按帧合并。验收：`node tools/test-high-fx.mjs`。
- **首页空轮询不重渲染**：`/home` 快照带内容指纹 `rev`（不含 `updatedAt`）；同一 `rev` 且无本地已读过滤时，客户端保留旧对象，不重渲染看板、不重跑 `useLayoutEffect` 的 `fit()`。
- 验收：`node tools/verify.mjs` 68 项全过；`test-shell-performance`、`test-home-performance`、`test-genui`、`test-genui-live`、`test-client-data`、`test-audit-fixes`、`test-eye-load` 全过；真机刷新后首页与历史会话不再因 GenUI 1MB 脚本阻塞输入框显示。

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

- 扫描缓存 TTL 1800s；每次请求刷新 running 标志；客户端运行中 10s、否则 30s 轮询。
- 快照包含 `rev`（除 `updatedAt` 外的内容指纹）；客户端对同 `rev` 且 `prepare` 未改变会话行的响应保留当前对象，不触发看板重渲染与布局重测。`updatedAt` 仍是请求时钟，只用于旧响应排序。
- 首页、待办页、首页设置共享在途 GET；写入串行，较早的 GET 不得覆盖写入后的状态，组件卸载后不得应用晚响应。
- 冷扫描未完成明确返回 `pending:true`，首页保留骨架并每 3s 重试；待办页仍可使用已读取的待办，不将暂时空扫描当成最终空态。冷缓存下宿主等侧栏列表首轮扫描完成即开扫，最多等 6s，不再固定空等 6s。
- 缓存外的新会话及缓存内活跃行通过 live overlay 更新（`agents.list()`、宿主投影、`sessionPersistence`、`sessionTitle`）；按 id 去重，刷新日志、标题与任务树。单轮 stat 并发不超过 8。
- 全库扫描只枚举一次会话；日志头缓存缺少 size 时，仅对最终选中行补 stat，不再次枚举全库。异步工作结束后才读取一次首页持久数据供快照合成。
 - 会话列表缓存（`lib/list-accel.js`）恢复上一进程缓存后的首次补扫，必须把新发现行以 `api-session/added`、已消失行以 `api-session/removed` 推给客户端；侧栏只拉取一次列表，不能等下一次整页刷新才补齐。
- 设置键见 `SETTINGS_SPEC`（`lib/index.js`）：`enabled`、`restoreManySessions`、`passiveSessionOpen`、`motion`、`eye`、`wave`、`grain`、`grid`、`optimizeProvider/Model`、`mapProvider/TimeoutMs/MaxQps`、`hiddenPlugins`、`chatWidth/Px`、`composerWidth`。

### 2.2 持久层

| 文件 | 内容 |
| --- | --- |
| `settings.json` | 上述设置键（跨设备） |
| `home.json` | 待办、已读游标、turn 完成时间、飞书已同步 ID 与并发待同步 ID |
| `home-scan.json` | 首页扫描缓存（schema 3，旧版丢弃） |
| `feishu.json` | 飞书 OAuth 令牌与日历映射 |
| `workspace-view.json` | 工作区侧栏视图（宿主权威 + head 种子） |
 | `list-cold-rows.json` | 侧栏会话列表冷缓存（上一进程的冷行；补扫经事件推送差异） |
 | `list-headers.json` | 会话日志头解析缓存（按文件 size/mtime/inode 校验） |

### 2.3 宿主路由

`/fairy-skin/{home, settings, early.css, balance, optimize-prompt, session-version, workspace-view, map-config, map-export, map-static, map-search, map-route, maplibre.js, todos.ics, session-manager-client.js, session-manager/ready, feishu-calendar, feishu-calendar/pull, feishu-sync, feishu-oauth/start, feishu-oauth/callback}`。
详细职责见 [MAINTENANCE.md](MAINTENANCE.md) §3。

右侧栏「地图」标签页把对话地图卡的地点变成站点列表：站点来自搜索/收藏/我的位置，可排序与删除；每段可选出行方式与出发时间，规划后展示分段距离/时长/步骤。还提供最近搜索、收藏地点，以及导出：复制行程文本、下载 GPX/GeoJSON、生成高德/腾讯导航链接。`/fairy-skin/map-route` 同时接受旧的 `from`/`to` 与新的 `stops`（分号坐标）+ `modes`（逗号分段方式）。

`POST /fairy-skin/home` 的 `markAll` 接受 `items:[{sessionId,version:{ms,size}}]`；只确认这批渲染版本。`seen` / `markAll` 带 `reply:"ack"` 时只返回 `{ok:true}`，不扫描或合成首页；相同游标重复确认不写文件。普通待办操作继续返回完整快照。

## 3. 验收基线

- 自动：`node tools/build.mjs` 两次字节一致；`node tools/verify.mjs` 68 项全过；`tools/test-*.mjs` 全过（清单见 MAINTENANCE §5）。
- 手动：360 / 390 / 834 / 900 / 1024 / 1254 / 1440 七档宽度；暗色 + 亮色；触控 + 鼠标；首页、会话、待办页、右侧栏地图标签页、设置页、地图卡。
- 每次改动只动一个面：客户端 CSS/JS 刷新页面即可；宿主 `lib/*.js` 必须重启 `dsh web` 才生效，重启前不要下结论。

## 4. 术语

- **上板**：进入首页会话任务列表。
- **pending occurrence**：宿主 `inbox` 投影里尚未被 Agent 取走的发送项。
- **compact**：窄列构图（`data-fairy-compact`，主列宽 <708 进入 / >732 退出），切手机两排输入坞；手机构图只由这一个属性表达，真手机在 head 引导脚本里按 `(max-width:600px)` 先置位。性能档另由 `data-fairy-fx` 表达。
- **Fairy 眼**：首页中央的眼睛徽记（旧文档称 hero eye）。
