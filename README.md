# dsh-fairy-skin

DSH Web GUI 的芙宁娜主题皮肤客户端插件。宿主保持原生交互树，插件只负责绘制与重新摆位；
所有规则都收在 `html[data-fairy-skin="on"]` 下。

## 快速开始

```bash
node tools/build.mjs              # 改完 src/client/ 必做，重写 lib/
node tools/verify.mjs             # 单测：调度器 / STOP 检测 / 面板分类 / 工具按钮 / 样式 token
node tools/test-settings.mjs      # host 设置写路由（route 级，无需重启）
node tools/test-list-accel.mjs    # host 会话列表加速（冷行缓存 / 头部 memo，纯单测）
node tools/bench-list.mjs         # 量 sessionPersistence.list() 耗时（可加 --sessions <dir>）
node tools/visual-baseline.mjs baseline
node tools/visual-baseline.mjs after
node tools/visual-compare.mjs baseline after
```

## 结构

| 路径 | 用途 |
| --- | --- |
| `src/client/index.js` / `skin.css` | 唯一源码；改完必须 build |
| `lib/` | 宿主实际加载：`client.js` / `early.css` 是构建产物，`index.js` / `list-accel.js` 是手写宿主代码 |
| `vendor/session-manager/` | 逐字节 vendored 客户端，构建校验 sha256 |
| `tools/` | 构建、单测、视觉回归脚本（不留一次性探针） |
| `preview/` | 静态预览与验收截图 |
| `docs/` | 需求、回归、维护规则 |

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
