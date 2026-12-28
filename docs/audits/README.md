# 专项审计落地状态

三份审计报告（基线 main@600bbbd = 0.4.1，2026-12-22）。下表「已落地」是 0.4.2 的结果；0.4.3–0.4.6 只做 DSH 兼容、首页眼睛/首屏/扫描与同步安全修复，未逐项复核「待后续处理」——认领前按当前 HEAD 复核，报告中的行号不代表当前代码。

- [performance-audit.md](performance-audit.md) — 性能冗余计算（26 项：P1×1、P2×13、P3×12）
- [multi-platform-audit.md](multi-platform-audit.md) — 多端适配（14 项：P1×2、P2×6、P3×6）
- [code-slimming-audit.md](code-slimming-audit.md) — 代码精简（18 项：P1×1、P2×4、P3×13）

## 已落地（0.4.2）

| 报告 | 编号 | 变更 |
| --- | --- | --- |
| 性能 | P-01 | 地图查询/路线路由跨请求复用客户端（TTL 缓存与限速器不再每请求归零），配置/凭据变更重建、卸载释放：`lib/index.js` |
| 性能 | P-04/P-05 | 高度芯片写前比较；`closeFairyPopovers` 合并为一次查询：`src/client/parts/40-apply.js` |
| 性能 | P-08 | 插件显隐扫描合并为一次；观察器只在触及插件行时刷新：`10-shell.js`、`40-apply.js` |
| 性能 | P-09/P-10 | coarse/hover 媒体查询对象缓存；`hostSelector`/`hostClassNames` 记忆化：`00-core.js`、`lib/shared/host-classes.js` |
| 性能 | P-12/P-14/P-19 | `/home` 快照单次序列化；头部磁盘缓存单次序列化；JSON store 写入复用 `rev`：`lib/home.js`、`lib/list-accel.js`、`lib/index.js` |
| 性能 | P-21/P-22/P-23/P-26 | 比例尺只监听 `move` 并写前比较；底图查询缓存；GenUI assemble 工具清单单次扫描；待办弹窗只切分一次换行：`tools/patches/fairy-map-runtime.js`、`30-map.js`、`tools/build.mjs`、`20-home.js` |
| 精简 | A1/A2/A3/A4/A5/A10/A11/A12/A13 | 恢复 `installMapNavLinks()` 接线；删除死常量与未用导入；合并 early CSS 路由、路线字段视图、skill 注册、项目数组创建；去重坐标校验与授权时效计算 |
| 多端 | A-01/A-03/A-05/A-06/A-10/A-11 | 触屏/compact 删除按钮可见且 44px；设置导航/返回键与 `.sm-page` 增加 compact 孪生；coarse 输入控件 16px；dvh 前补 vh 回退；补 `-webkit-backdrop-filter`；安全区 `env()` 兜底：`src/client/skin.css` |

## 待后续处理（0.4.2 时未落地，需按当前 HEAD 复核）

- **多端**：A-02 的 Desktop 四族哈希前缀需从 Desktop 构建抓取；A-04 大面积 44px 触控目标需视觉基线复测；A-07 浮层与 Toast 的 `visualViewport` 夹取；A-08 横屏短高策略；A-09 回归矩阵扩充；A-10 `:has()`/`color-mix()` 旧内核回退；A-12 首页触屏删除入口；A-13 visualViewport 写入节流；A-14 CSS/JS 指针谓词统一。
- **性能**：P-02/P-03 values pass 级节点/投影缓存与 reasoning key 记忆化；P-07 心跳撤回查询缓存；P-11 首页 `fit()` 观察器复用；P-13 工作区注册表单次读取；P-15–P-18 飞书批量写与缓存（数据一致性敏感）；P-20 图表事件按帧合并；P-24 GenUI 资产读盘缓存；P-25 vendored 会话管理器补丁。
- **精简**：A-06/A-07 飞书请求封装与 OAuth 地址统一；A-08 地图客户端 URL 拼装/腾讯限速抽取；A-14/A-15/A-16/A-17/A-18 局部重复、导出与 CSS 死动画清理。

## 验证

```bash
node tools/build.mjs
node tools/verify.mjs
node tools/test-audit-fixes.mjs
node tools/test-eye-load.mjs   # 0.4.3：眼睛定位/无常驻重绘与首屏链路
node tools/test-*.mjs   # 不依赖浏览器/真机凭据的既有回归
```

另以只读 headless 探针核对 844×390 / 667×375 / 1024×768 / 1440×900 与强制 compact 下的删除按钮可见性、行高、设置返回键与 `.sm-page` 换行；桌面 fine-pointer 的删除按钮仍保持原 hover 行为。
