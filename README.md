# dsh-fairy-skin

DSH Web GUI 的 fairy 主题皮肤客户端插件。宿主保持原生交互树，插件只负责绘制与重新摆位；
所有规则都收在 `html[data-fairy-skin="on"]` 下。
当前版本以 `package.json` 为准（0.5.0）。

## 快速开始

```bash
node tools/build.mjs              # 改完 src/client/ 必做，重写 lib/
node tools/verify.mjs             # 单测：调度器 / STOP 检测 / 面板分类 / 工具按钮 / 样式 token
node tools/test-settings.mjs      # host 设置写路由（route 级，无需重启）
node tools/test-balance.mjs       # host 订阅余额路由（mock 凭据 + fetch，route 级，无需重启）
node tools/test-optimize.mjs      # host 提示词优化路由（校验路径 + 模型解析，route 级，无需重启）
node tools/test-genui.mjs        # 内置 GenUI Host 工具 / skills / 提示 / 资产（无需重启）
node tools/test-map-skill.mjs     # fairy-map 原生工具 / 自由地图卡牌 / 常驻提醒（无需重启）
node tools/test-map-engine.mjs    # 4 个原生工具 / POI 归一 / 坐标转换 / 降级与 reload（无需重启）
node tools/test-map-page.mjs      # 侧栏地图页：补丁资产路由 + Key 不下发的搜索/路线查询（无需重启）
node tools/test-audit-fixes.mjs   # 审计修复：地图客户端复用 / 首页快照单次序列化 / 触屏与 compact 适配
node tools/test-eye-load.mjs     # 首页眼睛定位/零常驻重绘 + 首屏链路（设置种子/特效延迟/看板预取/工作区去重）
node tools/test-high-fx.mjs      # 高特效按需包：独立样式/运行时、低档零请求、状态机与宿主路由
node tools/test-list-accel.mjs    # host 会话列表加速（冷行缓存 / 头部 memo，纯单测）
node tools/test-menu-position.mjs # 菜单首次定位 / 异步长高 / 无关 portal / 发送键节点替换
node tools/test-home-workspaces.mjs # 真实工作区快照 / 空工作区写入 / 中文与旧数据兼容
node tools/test-home-performance.mjs # 首页请求合并 / 精确批量已读 / 单读快照 / 晚响应隔离
node tools/test-feishu-sync.mjs      # 多维表差异合并 / 并发编辑与删除 / 连续同步
node tools/test-shell-performance.mjs # 输入与流式隔离 / 观察器复用 / 生命周期
node tools/test-client-data.mjs     # 设置串行与重试 / 地图装饰有界工作量
node tools/test-compat-fixes.mjs    # 启停对称 / 侧栏隔离 / 附件与撤回安全 / 缓存取消
node tools/test-todos-mobile.mjs  # 待办页项目分块 + 个人议程 / 弹窗 / 360–1440px / 触控 / 保存失败
node tools/test-feishu-calendar.mjs # 飞书日历与任务：OAuth、显式同步、删除清理、重复日程展开、at 保真、任务导入与完成回写
node tools/test-feishu-pull-live.mjs # 真机沙箱只拉取（需 /tmp/grant.json，不写 ~/.dsh）
node tools/test-header-mobile.mjs # 对话顶部四按钮 360–1440px 单行 / 不重叠
node tools/test-session-open-accel.mjs # 被动打开会话：只读历史不激活常驻 Agent（纯单测）
node tools/test-genui-live.mjs    # 新会话 GenUI 真机冒烟（需 TOKEN，会发一次真实模型请求）
node tools/bench-list.mjs         # 量 header memo + 冷行缓存耗时（可加 --sessions <dir>）
node tools/visual-baseline.mjs baseline
node tools/visual-baseline.mjs after
node tools/visual-compare.mjs baseline after
node tools/vendor-refresh.mjs     # 从 web profile 刷新 vendored session-manager 并重写 UPSTREAM.json
```

浏览器脚本默认自动探测 Playwright 与 Chrome；非标准安装可设 `PLAYWRIGHT_MODULE` / `PLAYWRIGHT_MCP_DIR` / `CHROME_PATH`。`bench-list.mjs` 可用 `DSH_INSTALL_DIR` 指定 DSH 安装根目录。

## 桌面端（Windows / Desktop）

桌面版 DSH 是 Electron 外壳加同一套 Web 客户端，profile 为 `desktop`；皮肤就是一个普通 bundle，
用 DSH 的插件管理安装本地目录即可（Web 插件页「添加插件」或 `plugin_manager` 的
`install_bundle`，target 传本仓库绝对路径）。

- **安装根**：`lib/install-root.js` 先认 `DSH_INSTALL_DIR`（桌面端由 harness 导出），
  再从 `process.argv[1]` 逐级向上找 `@deepseek-ai/dsh` 包，最后检查 Desktop 以位置参数
  传入的运行时根目录。Desktop 的宿主入口是 `.../dsh-desktop-host/lib/index.js`，
  不是 `<install>/lib/bin.js`，不能假设 argv[1] 就是 CLI 入口。
- **行尾**：仓库带 `.gitattributes`（`* text=auto eol=lf`）。`vendor/` 的完整性校验按字节
  计算 sha256；Windows 上 `core.autocrlf=true` 的检出会把 LF 换成 CRLF，构建会直接报
  vendor drift。检出后若是 CRLF，重新 checkout 一次即可。
- **测试**：`node tools/verify.mjs` 与不依赖浏览器的 `tools/test-*.mjs` 可在 Windows 跑；
  POSIX 权限位断言在 Windows 跳过。需要读取 DSH 安装的测试（如 `tools/test-optimize.mjs`）
  在 Desktop 上用 Electron 运行时执行，普通 Node 读不了 app.asar，脚本会自动跳过：

  ```powershell
  $env:ELECTRON_RUN_AS_NODE='1'
  & 'D:\dsh\DeepSeek Harness.exe' tools/test-optimize.mjs
  ```

## 结构

| 路径 | 用途 |
| --- | --- |
| `src/client/parts/*.js` / `skin.css` | 客户端按顺序拼接；本目录之外禁止另写一份；改完必须 build |
| `src/client/fx/high-fx.js` / `high-fx.css` | 高特效按需包：仅全效档在 boot ready 后加载，构建为 `lib/fx.js` 并并入 `lib/early-fx.css`；低特效不下载 |
| `lib/` | 宿主实际加载：`client.js` / `client.genui.js`（懒加载 GenUI chunk）/ `early.css` / `maplibre.js`（PC 滚轮缩放 + 比例尺补丁）是构建产物，`index.js` / `list-accel.js` 是手写宿主代码 |
| `lib/map-engine/` | Fairy 原生 `fairy_map_*` 工具、高德/OSM 客户端与按需 GCJ-02 路线几何；源文件来自 MIT 项目 dsh-map-tools，见 `NOTICE` |
| `NOTICE` | dsh-map-tools 上游归属、MIT 许可与 Fairy 修改清单 |
| `vendor/session-manager/` | 逐字节 vendored 客户端，构建校验 sha256 |
| `vendor/genui/` | Fairy 内置 GenUI Host/Client/skills/assets；构建校验 sha256，不依赖 profile 的 GenUI 插件 |
| `tools/` | 构建、单测、视觉回归脚本（不留一次性探针） |
| `docs/` | 需求与数据契约、维护与回归 |

## GenUI

Fairy 内置 GenUI 的 Host、Client、基础/完整 skill 与按需资产，不再依赖 profile 中单独安装的
`@changfenhuang/dsh-genui`。新会话会收到主动使用要求：比较、指标、流程、路线、地图等适合结构化
表达时，先加载 `genui` skill，再使用正文 `dsh-ui` 围栏或 `render_ui` 工具；常驻提示只保留触发与
硬约束，组件词汇与字段在 skill 里，基础版词汇与宿主 schema 对齐。

要把代码、文档、日志或数据画成图时加载 `fairy-diagram` skill：先抽实体和关系，再按语义选
`diagram` / `mermaid` / `chart` / `timeline`，并强制先 `validate_dsh_ui` 再发围栏。它是
model-invocable 的，不需要用户手动点名。

流程图交互示范：[docs/demo-diagram-interactive.html](docs/demo-diagram-interactive.html)（由 `node tools/build-demo.mjs` 重新生成）。

Mermaid 图在会话里按容器自适应（`mermaid` 组件与 mermaid 代码围栏同一套渲染）：永远不超过
图的自然尺寸，放不下时等比缩小并居中，拖拽平移、滚轮/双指缩放，右下角百分比或 Esc 回到适配视图；
点「放大」的预览弹层也按自然尺寸显示，不再按弹层高度把小图拉大。

Fairy 不恢复输入框上方的胶囊面板；遗留 `panel:true` 会降级为正文内联渲染，避免模型输出后界面消失。

`image` 除 `src` 外还接受 `svg` / `html` 内联源码（各 ≤12000 字符，至少填一项）：`svg` 经原有 DOMParser 净化后转成 data URL 图片，`html` 在禁用脚本的 sandbox iframe 中渲染。转换全在浏览器完成，服务端不做渲染。验收：`node tools/test-image-svg-html.mjs`。

## 首页加载与眼睛动效

- **首屏链路**：宿主把设置快照随 `<head>` 脚本注入，客户端首帧直接采用并跳过设置 hydration GET；工作区视图种子随 head 下发，回显与相同值不再 POST/写盘；客户端 apply 即预取 `/fairy-skin/home` 并把结果交给首个看板挂载；会话管理器 417KB 块只在打开「会话与工作区」页时加载，不再空闲预取或触发更新检查。
- **装饰样式延迟**：`early-fx.css` 仅在启动完成（`data-fairy-perf="ready"`）后由客户端加载，低功耗/系统减弱动效不请求；旧宿主已在 head 注入的表单继续复用。
- **眼睛定位与重绘**：浮动动画只在内部 `.fairy-eye-motion` 层，定位测量外框且先读完再写；浮动不再进入 rect。常驻 SVG 缩放/旋转与光晕呼吸改为静态，只保留事件驱动的眨眼/瞥视；全效档 hero lift 使用受补偿的过渡，低功耗完全静止。验收：`node tools/test-eye-load.mjs`。

## 高特效按需包

- **两段独立资源**：`lib/early-fx.css`（全效档的过渡/关键帧 + `src/client/fx/high-fx.css`）与 `lib/fx.js`（`src/client/fx/high-fx.js`，宿主路由 `/fairy-skin/fx.js`，immutable + 内容 hash）。两者只在 `motion=full` 且 `data-fairy-perf="ready"` 后请求；低特效/自动判低既不请求样式也不请求脚本，切回低档时移除 link/script 并调用运行时 `deactivate()`，清掉注入节点、监听器与 root 属性。
- **高特效内容**：三层极光、星尘粒子、指针光场、网格视差与扫描线；眼徽轨道环、指针注视/倾斜、输入/发送瞳孔反馈、点击冲击波+火花与发送眨眼；看板面板指针倾斜+高光、行扫光、运行/未读/进度条动效；输入坞聚焦/运行光带、输入频谱与发送脉冲；侧栏/页签/对话/弹窗/提示的细节动效；设置页「高特效包 · 按需下载」实时状态 + 预览/重试。
- **状态与降级**：`data-fairy-fx-pkg` = `off` | `loading` | `ready` | `error`；设置页显示状态，失败可重试。脚本加载失败不随 values 帧重试；切换低档会复位状态。`prefers-reduced-motion` 关闭全部新增动画，标签隐藏时暂停。宿主页面统一使用 superellipse 圆角，圆形轨道/涟漪/光斑都显式写 `corner-shape: round`。验收：`node tools/test-high-fx.mjs`。

GenUI 客户端是独立的包内 chunk，只在首次出现会话时加载；首页首屏不再下载或解析 GenUI，宿主自带的 GenUI 会被优先使用。
首个 `dsh-ui` 围栏不会再预取 mermaid/three；会话更新不再全量重扫已挂载围栏。常驻系统提示与工具描述去掉了
与 GenUI skill 重复的段落，`system-prompt/assemble` 对组件参考按 skill 内容缓存。验收：`node tools/test-genui.mjs`、
`node tools/test-genui-live.mjs`（真实模型请求）。

## 地图引擎

Fairy 自带 4 个 `fairy_map_*` 原生工具：`route` 覆盖驾车/公交/步行/骑行/电动车，`geocode` 双向，`poi` 搜索，`util` 收低频能力（矩阵、等时圈、行政区、路况、坐标转换、静态图）。
默认使用高德；未配置 Key 时驾车/步行/骑行可降级到 OSM。设置页「地图引擎」可配置数据源、超时、QPS 和
高德 Web 服务 Key；Key 只写入 DSH 凭据，不进入 Fairy 设置文件或浏览器。

地图展示仍使用 GenUI 自由式 `map` / `steps` / `table` / `link` 组合。路线工具默认不返回折线；
需要画真实路线时由 `fairy-map` skill 传 `includeGeometry:true`，宿主返回抽稀后的 GCJ-02 几何。
Fairy **不移植** dsh-map-tools 的固定 RouteCard、`turnTail` 自动卡或静态图代理。

聊天里的地图卡与右侧栏「地图」标签页共用同一份 MapLibre 资产（构建期生成）：PC 滚轮缩放、右下角比例尺；
右侧栏地图另有地点搜索、最近搜索、收藏、我的位置与矢量/卫星底图切换，搜索与路线都走宿主路由，
Key 不下发浏览器；对话地图卡上的「侧栏」按钮会把该卡的地点交给它，点选地点也会同步过去。
路线不是自由输入：搜索地点后加入站点列表，可上移/下移/定位/删除；每两站之间单独选出行方式与出发时间，
规划后查看每段距离/时长/步骤，并可复制行程文本、下载 GPX/GeoJSON 或打开高德/腾讯导航链接。

## 文档

- [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) — 现行需求、验收口径与数据契约
- [docs/MAINTENANCE.md](docs/MAINTENANCE.md) — 架构、路由、硬约定、排障与回归清单
- [docs/audits/](docs/audits/) — 0.4.1 基线的性能 / 多端 / 精简专项审计历史快照与落地状态

维护手册的「从 UI 交互倒查数据」逐项说明可见内容的权威来源、刷新触发和写入路径；性能回归按请求、快照、文件 I/O、结构同步与观察器次数计量，不将无浏览器的工作量测试表述为实页帧率提升。

## 发版注意：客户端缓存

宿主把客户端插件拼成 `/plugins/??…&rev=<hash>`，带 `immutable` 长缓存。`rev` 由产物的
**mtimeMs / ctimeMs / size** 算出（`framedHash('plugin-artifact', …)`），与 `package.json` 的
`version` 无关。`version` 只作 bundle 内的标识。

所以改完只需 `node tools/build.mjs` 重写 `lib/`，宿主重算 rev，浏览器 / WebView **整页重载**即可；
不重载会继续用旧 bundle，表现为「改了跟没改一样」。三条缓存身份各自独立，排查时别混：

- 客户端 bundle：mtime/ctime/size → `rev`
- `early.css`：内容哈希 → `?v=<sha12>`
-- `session-manager-client.js`：URL 查询为 `?v=<上游版本>-<生成文件内容 sha12>`；Host 路由仍带 immutable
