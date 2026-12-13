---
name: fairy-diagram
description: 把材料分析成 GenUI 图（流程、架构、数据流、状态、时序、层级、时间线、数值对比）。当用户给了一段代码、文档、日志或数据，说「画出来」「梳理一下流程」「分析一下结构」「做成图」时使用。
---

# Fairy diagram analysis

目标：**先分析，再出图**。一张图只回答一个问题；素材里没有的东西不画。

## 工作流

1. **定问题**：这张图要回答什么？结构（谁依赖谁）、流程（先做什么）、时序（谁先说话）、数量（谁更大）。
2. **抽实体**：只保留有名字、有成对关系的对象。一个节点一个概念，同义合并，日志噪声丢弃。
3. **连关系**：每条边都要能说出动词（调用、写入、依赖、返回）。说不出就删掉。
4. **选型**：按下面的表挑组件，不要所有东西都用 flowchart。
5. **写规格**：按对应组件的字段写，坐标自己分层排。
6. **验证**：`validate_dsh_ui` 通过后**逐字复制**返回的 JSON，不重写。

## 选型

| 材料讲的是 | 用什么 |
| --- | --- |
| 系统组成、模块边界、部署 | `diagram` `architecture` / `layers` / `high-level` |
| 请求经过谁、数据怎么流 | `diagram` `data-flow` / `process` / `medallion` |
| 分支、判断、重试 | `diagram` `flowchart` |
| 状态机、生命周期 | `diagram` `state` / `it-state` / `loop` |
| 角色交接、跨部门 | `diagram` `swimlane` |
| 目录、继承、组织 | `diagram` `tree` / `org-chart` / `nested` |
| 表关系、安全矩阵、表集成 | `diagram` `er` / `dp-security-matrix` / `dp-integration` |
| 严格的时序（消息来回）、类图、甘特 | `mermaid`（`sequenceDiagram` / `classDiagram` / `gantt`） |
| 时间顺序的叙述 | `timeline` |
| 纯数值比较、占比、趋势 | `chart`（`data` 或 `series`） |
| 操作步骤、检查清单 | `steps` |

## `diagram` 规格规则

- `nodes` 必填，每项至少 `{ "id", "label" }`；`label` ≤ 12 字，细节放 `description` 或 `sub`。
- 坐标自己排：**分层布局**，列 `x` 递增（每层 +180 左右），同层 `y` 对齐（每行 +80 左右）；`w` 120–160，`h` 44–52，节点间距 ≥ 40。全部坐标留空会叠在一起。
- `type` 只表达角色，不表达重要性：`focal`（主角，一图最多 1–2 个）、`input`、`backend`、`store`、`external`、`security`、`optional`。
- `edges` 的 `from`/`to` 必须引用已存在的 `id`；`kind` 只有 `solid`（主路径）、`dashed`（异步/弱依赖）、`accent`（重点）、`link`（跳转）；`label` 写动词。
- 规模：**≤ 12 个节点、≤ 16 条边**。超了就聚合一层，或拆成「总览 + 局部」两张图。
- `zones` 用于分组（如「客户端」「服务端」），`label` 是分组名。

## `mermaid` 规则

- 只用于 `diagram` 表达不了的图形语法：时序、类图、甘特、状态。
- `code` 是 JSON 字符串，换行写成 `\n`，不要出现未转义的引号。
- 不要在 Mermaid 里手工排版或配色；主题由宿主决定。

## 输出纪律

- 每个围栏前一句话：这张图在回答什么问题。围栏后不重复图里的内容。
- 同一信息只出现一次：要么图，要么表，不要两样都来。
- 多组件或含 `table` 的规格**必须先** `validate_dsh_ui`；通过后原样复制 `native_fence_json` / `validated_json`。
- 标签用对话语言（中文），专有名词、代码标识符保留原文。
- 图不是装饰：用户只要结论时，一句话就够，不要硬塞图。

## Fairy 自身框架

分析本仓库（dsh-fairy-skin）时按这条线走，不要凭印象：

| 层 | 位置 | 看什么 |
| --- | --- | --- |
| 插件入口 | `lib/index.js` 的 `apply(ctx)` | 每个 `install*` 注册了什么路由、工具、skill |
| GenUI 桥 | `lib/genui-bridge.js` → `lib/genui-host.js` | 系统提示、工具、skill、资产路由 |
| Host 能力 | `lib/home.js`、`lib/map-engine/`、`lib/feishu*.js`、`lib/shared/` | 数据文件、外部 API、设置 |
| 客户端 | `src/client/parts/*.js` → `lib/client.js` | part 顺序在 `tools/parts.mjs`：皮肤、首页、地图、图表增强 |
| 不可改 | `vendor/genui/`、`vendor/session-manager/` | 哈希锁定；改动只能写成 `tools/build.mjs` 的断言补丁 |

- 存储：`~/.dsh/storages/fairy-skin/`（`home.json`、设置等）。
- 构建：`node tools/build.mjs`；校验：`node tools/verify.mjs`。
- 出图建议：`architecture` 画浏览器 / Host / 外部系统；`data-flow` 画一条请求或一条围栏从输入到落盘；`tree` 画模块边界；`layers` 画皮肤层与 GenUI 层。
- 结论只写代码里读到的：路由名、事件名、文件名先用 `grep` 核实。

## 反模式

- 把整段文字塞进节点 `label`。
- 为素材里没出现的环节补节点（「应该是这样」不等于「材料里是这样」）。
- 用 `flowchart` 画时序，或用 `diagram` 画数值。
- 同一条信息既画 `diagram` 又画 `mermaid`。
- 绕过 `validate_dsh_ui` 直接发围栏。

## 示例

问题：「请求从浏览器到数据库经过了谁？」

```dsh-ui
{"items":[{"type":"diagram","kind":"data-flow","title":"请求链路","nodes":[{"id":"web","label":"浏览器","type":"input","x":24,"y":72,"w":120,"h":48},{"id":"gw","label":"网关","type":"backend","x":204,"y":72,"w":120,"h":48},{"id":"api","label":"会话服务","type":"backend","x":384,"y":72,"w":120,"h":48},{"id":"db","label":"数据库","type":"store","x":564,"y":72,"w":120,"h":48}],"edges":[{"from":"web","to":"gw","label":"HTTPS"},{"from":"gw","to":"api","label":"转发"},{"from":"api","to":"db","label":"读写"}]}]}
```

一句话：浏览器 → 网关 → 会话服务 → 数据库，主路径一条直线，没有分支。
