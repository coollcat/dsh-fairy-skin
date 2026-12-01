# dsh-fairy-skin

DSH Web GUI 的 fairy 主题皮肤客户端插件。宿主保持原生交互树，插件只负责绘制与重新摆位；
所有规则都收在 `html[data-fairy-skin="on"]` 下。

## 快速开始

```bash
node tools/build.mjs              # 改完 src/client/ 必做，重写 lib/
node tools/verify.mjs             # 单测：调度器 / STOP 检测 / 面板分类 / 工具按钮 / 样式 token
node tools/test-settings.mjs      # host 设置写路由（route 级，无需重启）
node tools/test-balance.mjs       # host 订阅余额路由（mock 凭据 + fetch，route 级，无需重启）
node tools/test-optimize.mjs      # host 提示词优化路由（校验路径 + 模型解析，route 级，无需重启）
node tools/test-genui.mjs        # 内置 GenUI Host 工具 / skills / 提示 / 资产（无需重启）
node tools/test-map-skill.mjs     # fairy-map 原生工具 / 自由地图卡牌 / 常驻提醒（无需重启）
node tools/test-map-engine.mjs    # 7 个原生工具 / POI 归一 / 坐标转换 / 降级与 reload（无需重启）
node tools/test-list-accel.mjs    # host 会话列表加速（冷行缓存 / 头部 memo，纯单测）
node tools/test-menu-position.mjs # 菜单首次定位 / 异步长高 / 无关 portal / 发送键节点替换
node tools/test-home-workspaces.mjs # 真实工作区快照 / 空工作区写入 / 中文与旧数据兼容
node tools/test-todos-mobile.mjs  # 待办弹窗 / 工作区归属 / 360–1440px 布局 / 触控 / 保存失败
node tools/test-header-mobile.mjs # 对话顶部四按钮 360–1440px 单行 / 不重叠
node tools/bench-list.mjs         # 量 header memo + 冷行缓存耗时（可加 --sessions <dir>）
node tools/visual-baseline.mjs baseline
node tools/visual-baseline.mjs after
node tools/visual-compare.mjs baseline after
```

浏览器脚本默认自动探测 Playwright 与 Chrome；非标准安装可设 `PLAYWRIGHT_MODULE` / `PLAYWRIGHT_MCP_DIR` / `CHROME_PATH`。`bench-list.mjs` 可用 `DSH_INSTALL_DIR` 指定 DSH 安装根目录。

## 结构

| 路径 | 用途 |
| --- | --- |
| `src/client/index.js` / `skin.css` | 唯一源码；改完必须 build |
| `lib/` | 宿主实际加载：`client.js` / `early.css` 是构建产物，`index.js` / `list-accel.js` 是手写宿主代码 |
| `lib/map-engine/` | Fairy 原生 `fairy_map_*` 工具、高德/OSM 客户端与按需 GCJ-02 路线几何；源文件来自 MIT 项目 dsh-map-tools，见 `NOTICE` |
| `NOTICE` | dsh-map-tools 上游归属、MIT 许可与 Fairy 修改清单 |
| `vendor/session-manager/` | 逐字节 vendored 客户端，构建校验 sha256 |
| `vendor/genui/` | Fairy 内置 GenUI Host/Client/skills/assets；构建校验 sha256，不依赖 profile 的 GenUI 插件 |
| `tools/` | 构建、单测、视觉回归脚本（不留一次性探针） |
| `preview/` | 静态预览与验收截图 |
| `docs/` | 需求、回归、维护规则 |

## GenUI

Fairy 内置 GenUI 的 Host、Client、基础/完整 skill 与按需资产，不再依赖 profile 中单独安装的
`@changfenhuang/dsh-genui`。新会话会收到主动使用要求：比较、指标、流程、路线、地图等适合结构化
表达时，先加载 `genui` skill，再使用正文 `dsh-ui` 围栏或 `render_ui` 工具。

Fairy 不恢复输入框上方的胶囊面板；遗留 `panel:true` 会降级为正文内联渲染，避免模型输出后界面消失。

`image` 除 `src` 外还接受 `svg` / `html` 内联源码（各 ≤12000 字符，至少填一项）：`svg` 经原有 DOMParser 净化后转成 data URL 图片，`html` 在禁用脚本的 sandbox iframe 中渲染。转换全在浏览器完成，服务端不做渲染。验收：`node tools/test-image-svg-html.mjs`。

## 地图引擎

Fairy 自带 7 个 `fairy_map_*` 原生工具：驾车、公交、步行、骑行、地理编码、逆地理编码与 POI 搜索。
默认使用高德；未配置 Key 时驾车/步行/骑行可降级到 OSM。设置页「地图引擎」可配置数据源、超时、QPS 和
高德 Web 服务 Key；Key 只写入 DSH 凭据，不进入 Fairy 设置文件或浏览器。

地图展示仍使用 GenUI 自由式 `map` / `steps` / `table` / `link` 组合。路线工具默认不返回折线；
需要画真实路线时由 `fairy-map` skill 传 `includeGeometry:true`，宿主返回抽稀后的 GCJ-02 几何。
Fairy **不移植** dsh-map-tools 的固定 RouteCard、`turnTail` 自动卡或静态图代理。

## 文档

- [docs/MAINTENANCE.md](docs/MAINTENANCE.md) — 硬约定与验证配方，改代码前先读
- [docs/REGRESSION.md](docs/REGRESSION.md) — 回归矩阵、防复发规则、轮次索引
- [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) — 现行需求与历史决策索引

## 发版注意：客户端缓存

宿主把客户端插件拼成 `/plugins/??…&rev=<hash>`，带 `immutable` 长缓存。`rev` 由产物的
**mtimeMs / ctimeMs / size** 算出（`framedHash('plugin-artifact', …)`），与 `package.json` 的
`version` 无关。`version` 只作 bundle 内的标识。

所以改完只需 `node build.mjs` 重写 `lib/`，宿主重算 rev，浏览器 / WebView **整页重载**即可；
不重载会继续用旧 bundle，表现为「改了跟没改一样」。三条缓存身份各自独立，排查时别混：

- 客户端 bundle：mtime/ctime/size → `rev`
- `early.css`：内容哈希 → `?v=<sha12>`
- `session-manager-client.js`：mtime + size → immutable

---

## 工作区说明（workspace）

- **工程名（目录）**：`dsh-fairy-skin`
- **用途**：DSH Web GUI 的 fairy 主题皮肤客户端插件——fairy 配色、eye stage、三翼输入坞、动效与低功耗优化；宿主保持原生交互树，插件只负责绘制与重新摆位。
- **引用关系（~/.dsh/profiles/web）**：**被引用**。`package.json` 依赖 `dsh-fairy-skin: link:/home/ubuntu/dsh-work/dsh-fairy-skin`，且列在 `dsh.profile.bundles`；`node_modules/dsh-fairy-skin` 软链到 `/home/ubuntu/dsh-work/dsh-fairy-skin`。
- **构建 / 验证命令**：无构建脚本（package.json 无 scripts）；仓库内命令见上文「快速开始」：`node tools/build.mjs`、`node tools/verify.mjs`、`node tools/test-*.mjs`、`node tools/visual-compare.mjs baseline after`。
- **Git**：remote `origin` = https://github.com/coollcat/dsh-fairy-skin.git；当前状态 = 既有仓库，有未提交改动（含本 README 的 fairy 措辞与本节），未新增提交。
