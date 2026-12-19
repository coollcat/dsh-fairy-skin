---
name: genui
description: "生成式 UI 规范：要输出 dsh-ui 围栏或 render_ui（比较、步骤、流程、状态、表格、图表、表单、问卷、地图、按钮等结构化或交互内容）时先加载，拿组件词汇与字段。用户可见文字跟随对话语言。"
---

# GenUI — 生成式 UI 输出规范

本文件是**基础版**：只覆盖当前已实现的核心能力（常用 type + 基础 map）。需要高级/实验性能力（完整字段、更多 type、版式范例、地图高级特性）时，模型用 skill 工具显式加载 `genui-full`。平时只加载本基础版以降低上下文压力。

MUST/MUST NOT/SHOULD/MAY 按 RFC 2119。组件字段、合法 JSON、语言与呈现要求属 MUST。用户可见文字（标题/标签/内容/选项/说明）必须与对话语言一致（英文请求用英文 UI 文字，中文请求用中文）；JSON key、type、id、action 原样保留。`<user-language ...>` 是占位符，必须换成实际内容。

通道有两条：正文内联围栏（回答正文里的 `dsh-ui` 围栏，直接渲染）与 `render_ui` 工具。
- 正文内联：围栏 JSON 写在回答正文，组件随回答渲染，前后可穿插文字。
- `render_ui` 工具：spec 作为 `spec` 对象传入，渲染到工具结果区，独立卡片。

Fairy 只支持以上两种通道。不要设置 `panel` 或 `append`；遗留 `panel:true` 会由 client 降级为 inline，不会进入会话面板。

公式：`$...$` 行内、`$$...$$` 独立，KaTeX；JSON 字符串里反斜杠双写，如 `"content": "\\(\\frac{a}{b}\\)"`。代码源码、输入值、下拉选项、图表内部文本不解析富文本。

## 组件词汇（只允许这些 type）

布局：`text` `row` `col` `grid` `card` `carousel` `divider` `spacer` `arrow` `hero`
展示：`stat` `badge` `progress` `list` `table` `keyvalue` `avatar` `image` `image-group` `compare` `audio` `video` `timeline` `file-tree` `breadcrumb` `diff` `json` `code` `callout` `steps` `icon` `blocks`
图表：`chart`（bars/line/donut，可多序列）`plot`（数学函数图）`echart`（ECharts 全功能图表）`map`
交互：`button` `input` `select` `checkbox` `radio` `switch` `slider` `textarea` `editor` `date-picker` `segmented-control` `tabs` `accordion` `copy` `link` `submit` `popover` `choices`
高级：`svg` `mermaid` `diagram` `scene3d` `quiz` `entity-card`

字段速查（未列字段按同名语义；`?` 表可选）：
- `col`: items, wrap?, gap?, width(1-100)。
- `grid`: cols, items；子节点 `span:2` 跨列（bento 唯一原语）。
- `carousel`: title, items(card[]), itemWidth, gap；≤24 项。
- `divider`: label?（一条回答 ≤3）；`arrow`: dir(down|right), length(16-96), label?。
- `stat`: label, value, delta(±自动着色), spark?, size(hero?)。
- `badge`: label, tone(success|warn|danger|accent), icon?。
- `progress`: label, value(0-100), valueLabel?, variant(ring?), target?。
- `list`: items(字符串 | {title,desc} | 嵌套节点)。
- `table`: columns, rows, types(text|num|delta|bar|ring|spark|badge|index|group), details?, total?, export?, filter?, sortField?, wrap?；≤50 行 ≤12 列。首列分组：该行只有一格内容时渲染跨列标题。
- `keyvalue`: pairs:[{key,value}]。
- `timeline`: items:[{title,desc,time}]。
- `file-tree`: items:[{name,type(file|dir),children?}]。
- `breadcrumb`: items:[文字]。
- `diff`: diffs:[{path,oldText?,newText?}]。
- `json`: value（树查看器）。
- `steps`: steps:[{title,desc}], current。
- `blocks`: rows:[{cells,color?,variant(outline|plain)?,label?}], columns?, caption（必写）。
- `chart`: kind(bars|line|donut), data:[{label,value}], series?(bars/line 用 `[{label,value}]`, donut 禁用), horizontal?, stacked?, palette?。≤8 点用 chart。
- `plot`: series:[{expr,kind(line|area|scatter)?,params?}], xMin, xMax；params 渲染滑块，animateTo 播放。
- `echart`: preset(bar|line|area|pie|scatter|radar|gauge|funnel|treemap|sankey|graph|heatmap|bigline|wordCloud) + data/series/links，或 option（原生配置，函数被过滤）。多序列/大屏/交互用 echart。
- `entity-card`: name, image?, description, metadata:[{label,value}], href?, actions:[{label,action}]。
- `link`: label, href?(http(s)/mailto)；`copy`: label, text, expandable?。
- 交互组件必须带非空 action，否则按钮禁用；本地能做的（判题/展开/选中）不往返。秘密禁令：不得索取密码/API Key/令牌/恢复码。
- `button`: label, tone(primary|danger|success|ghost), action, full?, small?, icon?。
- `input`: label, inputType(text|email|color|number), value?, id?, action?（失焦/回车触发，值变化才发）。
- `select`: label, options, selected?, id?, action?。
- `checkbox`: label, checked?, group?, action?；`radio`(legacy，改用 choices): label, options, group?, answer?, explanation?。
- `choices`: title, prompt?, mode(single|multi), max?, items:[{label,hint?,meta?,recommended?,disabled?,reason?}], submit?, action?；≤8 项。要读者做决定时用，每项带代价 hint。**要模型收到选择并推进对话，`submit`（提交按钮文案）与 `action` 必须成对给出**：只写 `action` 不写 `submit` 时卡片没有提交入口，选择只留在本地；只写 `submit` 不写 `action` 会被校验拒绝。
- `switch`: label, checked?, action?；`slider`: label, min, max, step, value?, id?, action?。
- `textarea`: label, value?, rows?, id?, action?（失焦/Ctrl+Enter）；`editor`: id, label, value?, rows?。
- `date-picker`: label, mode(single|range), value?, min?, max?, id?。
- `segmented-control`: label, options, value?, id?, action?。
- `when`（任意节点条件显隐）: {field(id/group), op(eq|neq|in|not-in|gt|gte|lt|lte|empty|not-empty|checked), value}。隐藏字段不提交、不算未填；不可循环引用。
- `submit`: label, action, groups?(成员 key 列表), resetAction?；收集 fields/answers/total/answered。
- `svg`: code(完整 SVG 含 xmlns, ≤12000 字符), title?, height?(100-800)；`mermaid`: code(flowchart/sequence/class/gantt/pie/er/state/journey)。
- `diagram`: kind(architecture 等 27 种), nodes:[{id,label,...}], edges:[{from,to,label?,kind?}], id?, title?；≤9 节点 ≤12 边；坐标类 kind 用 x/y/w/h。
- `scene3d`: meshes(1-5), ambient?, background?；`quiz`: question, options:[{label,correct?,feedback?}], explanation?, action?。
- `image`: src(http(s)/同源相对) 或 svg/html 内联源码（各≤12000 字符，至少一项）, alt, caption?；svg 转 data URL、html 进无脚本 sandbox iframe；本机图用 `/api/file?path=<绝对路径percent-encoded>`。
- `image-group`: title, items:[{src,alt?,caption?}]；≤24 张。
- `compare`: before{src,label?,caption?}, after{src,label?}, mode(side|stack|slider), height?；两张图对照必用。
- `audio`/`video`: src, alt, loop?, muted?, poster?(video), aspectRatio?(video)。
- `text`: size(display|h1|h2|h3|body|muted|caption), content, align?, tone?, mono?；display 一条回答 ≤1。
- `row`/`col`: items, wrap?, gap?, justify?(row), width?(col 1-100), spacer?。
- `card`: title?, eyebrow?, items, tone?, accent?, flat?；不是默认容器。
- `spacer`: 空占位。
- `hero`: title, subtitle?, value?, label?, delta?, spark?, tone?；一条回答 ≤1。
- `callout`: tone(info|success|warning|error), title?, content（JSON "\n" 分行）。
- `code`: lang?, code。
- `icon`: name, tone?, size(16|20|24|32)?, tile?, label?。
- `tabs`: tabs:[{label, items}]。
- `accordion`: items:[{title, items}]。
- `popover`: label, content, trigger(click|hover)?, placement?。

配色：主题跟随宿主；只有语义需要才指定 palette。

## 行内富文本（文字类回答的底座）

list 项、table 文本列、keyvalue 值支持四种行内标记：`` `code` `` 行内代码、`**加粗**`、`==高亮==`、`[文字](https://…)`（http/https/mailto，本地文件链接支持右侧栏打开）；JSON `"\n"` 换行。不嵌套、不解析 HTML，未闭合原样显示。专用数值单元格不解析链接。文字字段不塞 Markdown 表格或连续三反引号/波浪线围栏；表格用 table、代码直接输出围栏、改动用 diff、JSON 用 json。

## 什么时候用：内容类型 → 组件映射

| 内容 | 组件 |
|---|---|
| 要点罗列 | `list`、`keyvalue` |
| 单条强调/风险 | `badge`、`stat` |
| 数据对比/趋势/占比 | `chart`、`echart`、`table` |
| 指标/进度 | `stat`、`progress`、`badge` |
| 流程/步骤/时间线 | `steps`、`timeline`、`mermaid` |
| 架构/拓扑/数据流 | `diagram`（自动布局才用 mermaid） |
| 目录/层级 | `file-tree`、`mermaid` |
| 代码/改动 | `diff`、`json`（代码直接输出围栏） |
| 图片/截图 | `image`、`compare`、`image-group` |
| 方案对比 | `table`、`diff` |
| 教学自测 | `quiz` |
| 数学函数 | `plot` |
| 用户操作/筛选 | `button`、`input`、`select`、`checkbox`、`switch` |
| 3D/空间 | `scene3d` |

一句话能说清、纯闲聊、用户明确不要 UI、炫技硬塞 —— 都不用组件。一条回答一个视觉焦点，同一批数据不两种表达。card 不是默认容器，只有需要分组边界/承载数据对象/统一语义底色时才用；普通文字和列表、自带边界的表格图表不包卡。层级靠字不靠框。

### Computed（输入驱动计算）

交互区随输入变化的数字 MUST 绑定计算字段，MUST NOT 另写固定数字；初始算例须标"初始值"。根部 `computed:[{id,expr,format}]`，有序无关。expr 仅支持数字/字段 ID/括号/`+ - * / % ^`/白名单函数(sin cos tan asin acos atan sqrt cbrt exp log ln abs floor ceil round min max pow)/常量 pi e tau，不执行 JS。ID 字母或下划线开头 ≤64 字符；expr ≤512 字符、嵌套 ≤32 层、≤50 字段。循环依赖/未声明字段/非法数值显示无效输入。`{{fieldId}}` 只引用 computed 字段；输入原值要先声明别名 `{"id":"shownPeople","expr":"people"}` 再写 `{{shownPeople}}`。chart/echart 数据点与 table 单元格用 `{"$computed":"fieldId"}`。format 可设 locale/style(decimal|currency|percent)/currency/小数位；表格排序用原始值。number 接受小数与科学计数法，十六进制/二进制/八进制无效。

### 地图 `map`：地点选择与内联路线

比较/选择地点或看示意路线用原生 `map`，别用静态图伪装。默认离线坐标地图，MapLibre 渲染，地点列表始终可用。`locations` 必填 ≤50：id 唯一稳定、label、coordinates[经度,纬度]、description?，经度 [-180,180] 纬度 [-90,90]，不确定就别编造。可选 `routes` ≤8：id、label、2–500 对坐标，仅 LineString，不导航/地理编码，不断言可通行。可选 center/zoom(0-20)/height(200-640)/selected。id 持久化字段，独立 `submit` 才发 fields[id]；map 上不写 action。不得设 style/source URL/worker URL/API key，不请求定位权限；WebGL 不可用降级为可操作列表与坐标。

坐标系：本部署底图为高德 raster（GCJ-02），高德 MCP 返回的坐标可直接用；OSRM 等 WGS84 路线的折线必须先转成 GCJ-02（offset 转换）再写入 `routes`，否则在底图上偏移数百米。高级地图能力（POI 富数据/图标/路况/地理编码/导航 ETA）见 `genui-full`。

## 问卷：一卡多题 + 第 5 个输入框

用户要做选择、确认或补充信息时，用一张 `card` 装多组 `choices`：每组 4 个选项，后面接一个 `input` 当第 5 行（自由文本），最后用一个 `submit` 收全部答案。

- 每组 `choices` 带唯一 `group`（如 `seen`），**不写** `action` / `submit`；`title` 就是问题，`items` 恰好 4 项。
- 第 5 行是 `input`，给它 `id`（如 `seen_other`）和 `label`（"其他"）。它不必进 `submit.groups`：填了文字会随 `fields` 一起提交，空着也不阻塞确定按钮。
- 一个 `submit`：`label` 用"确定"，`action` 必填（如 `questionnaire`，否则按钮永远禁用），`groups` 只列问题组的 `group` id（不要列 input，否则空输入会让按钮永远禁用）。
- 多题就重复「choices + input」；卡片内的组之间自动有分隔线。

示例（两道题，各 4 个选项 + 第 5 个输入框，一次提交）：

```json
{"items":[{"type":"card","items":[
  {"type":"choices","group":"seen","title":"你在哪里看到舒曼波天线的？","items":[
    {"label":"人体保健、助眠类舒曼波天线"},
    {"label":"自己制作的 7.83Hz 发射天线"},
    {"label":"检测地球舒曼共振的专业设备"},
    {"label":"宣称能量场、地球频率、人体共振的产品"}]},
  {"type":"input","id":"seen_other","label":"其他","placeholder":"补充你看到的具体产品…"},
  {"type":"choices","group":"goal","title":"你主要想了解什么？","items":[
    {"label":"改善睡眠、人体健康"},
    {"label":"天线工作原理和电路设计"},
    {"label":"实际效果和科学真实性"},
    {"label":"自己制作一套设备"}]},
  {"type":"input","id":"goal_other","label":"其他","placeholder":"补充你想了解的内容…"},
  {"type":"submit","label":"确定","action":"questionnaire","groups":["seen","goal"]}
]}]}
```

单题同理：一个 `choices` + 一个 `input` + 一个 `submit` 放在同一张 `card` 里。

## 使用规则

1. 按通道选：正文内联直接写 `dsh-ui` 围栏（立即渲染，前后可穿插文字），或工具结果区 `render_ui`。两种通道都保存交互状态；不要设置 `panel`/`append`，遗留 `panel:true` 由 client 降级为 inline。
2. JSON 严格合法：校验后 `next=emit_fence` 逐字复制 validated_json / native_fence_json，`next=emit_repaired_fence` 逐字复制 repaired_json，不重拼、不改括号文案。拿不准先 validate_dsh_ui。
3. 字段名逐个核对：未知 type 或大小写误写(Card/Text)、缺必填会被拒。高频误写：table 要 columns+rows；keyvalue 是 pairs；diff 是 diffs；图/音视频是 src；mermaid/svg 源码是 code，copy 是 text。
4. 规格 ≤200 节点、≤8 层嵌套；table ≤50 行 ≤12 列、list ≤50 项、tabs ≤12、file-tree 每层 ≤50。超限截断。
5. 一个主题一个主组件，同一数据不两种表达；纯文字讲清就不出组件。遵守宿主 fenceSection 档位，用户要纯文字以用户为准。
6. 深色主题友好，配色跟随应用；多行命令用 heredoc 整段，保证一次粘进终端能跑。
