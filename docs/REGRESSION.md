# Fairy skin regression plan

Every UI change must update this file when it touches a listed surface, then re-check the
matching rows. "Old bug" rows are bugs that have already regressed at least once; they are
release blockers, not cosmetic notes.

## 1. Desktop (1440×900)

- [ ] Skin mounts (`data-fairy-skin="on"`); sidebar brand eye not clipped; FAIRY subtitle visible.
- [ ] Native workspace/mode strip hidden; exactly one composer; no double dock.
- [ ] Row 0 project opens the **existing-workspace** selector, never the new-workspace directory picker.
- [ ] Row 1 mode opens the native preset menu with its **bottom attached to the chip top**; permission opens the access menu.
- [ ] Row 2 model opens the **model/provider list directly** (not the effort submenu); model label updates.
- [ ] Wing rows share one grid: left and right rows start at the same y, 28px tall, 10px gutter (card 124 tall).
- [ ] **OLD BUG (2026-11-17)**: at ≥1000px the mode/permission chips split the permission row into two **equal halves that fill the first (project) row width**, and their height matches the first row (`--fairy-row-h`, 28px at 1440/1200). They must NOT shrink back to label width (~74/46px) or sit 2px short. The two chips' **fill / border / text colour and hover fill must equal the project row** in both light and dark themes (`rgba(90,208,255,.07)` / `.14` hover), not the fainter `.035` (or light's different blue). Below 1000px, in forced `data-fairy-compact`, and on phone the original chip sizing stays (wing is `display:none`). Regression guard: `src/client/skin.css` Round 10 + 10b blocks; rollbacks `backups/20261117-1646-perm-chips-width/`, `backups/20261117-1654-perm-chips-color/`.
- [ ] Down to 601–999px the mode/permission chips shrink and ellipsis inside the wing; no chip leaves the card; labels still read "标准模式 / 权限" at 820.
- [ ] Row 3 context meter spans the full right column (16 bars); model row visible; think slider is full-length, renders **one marker per model-declared effort** (3 for low/high/max, 5 for off/low/high/xhigh/max), snaps on drag, and **no dropdown/menu appears**.
- [ ] Clicking the think bar does not focus the composer/IME; click-to-close eye still works; blink/think/glance animations run only in high effects.
- [ ] Plugin action buttons (memory/MCP/future) align with the send button; no overlap with the wings.
- [ ] **总开关（一处关，处处关）**: Settings → Fairy → 总开关 → 关，写宿主 `settings.enabled=false`；所有设备下一个请求起首帧即原生 DSH（无 early.css / 无 hero / 无翼 / 无背景层 / 无视图同步），设置里只留一个「启用皮肤」卡片。点它后自动重载，所有设备恢复。全新 localStorage 的设备也跟宿主（标记脚本同步）；`?fairy=on|off` 仅单标签临时覆盖不持久化。
- [ ] Settings: Fairy tab reachable; one scrolling page (总开关/特效/外观/插件/高级文案); active nav is dark; theme switch dark/light/auto works; text fields apply live.
- [ ] **Compact 发送键归位**: with both sidebars open on a coarse-pointer tablet (chat column <720px, `data-fairy-compact`), the send/STOP is the **native** primary at the card's bottom-right (right ≈12px); the tablet `.fairy-send` proxy must be hidden. It used to keep its 232px right-wing offset and floated mid-composer next to 记忆开. Regression test: `tools/verify.mjs` compact-send block; CSS compact override + `updateRunningFlag` compact branch.
- [ ] **命令 chip 不吞草稿**: with `hello world` in the composer, clicking 附件旁的命令 opens the native command menu anchored at the caret and the draft **stays byte-identical** (desktop wing + phone row). An empty composer still falls back to `/`; a non-empty draft with no native `+` is left untouched (toast only).
- [ ] **No sidebar plugin popover page**: clicking the 「插件」/Plugins group heading in the sidebar behaves natively; no `.fairy-plugin-pop` card appears. Show/hide lives only in Fairy settings → 插件.
- [ ] **Sidebar view syncs**: Group by / order / archived filter chosen on device A is what device B paints on its first frame (host `storages/fairy-skin/workspace-view.json`, seeded by a `<head>` script). Changing it in either browser writes the host file within ~1s.
- [ ] Session & Workspaces footer entry opens the embedded manager; header shows **no whale/GitHub logos**; sessions/workspaces data loads.
- [ ] Collapsed sidebar shows icon-only session entry; no wrapped text.
- [ ] Dark/light palettes readable; no white strip/scrollbar at the bottom-left of the sidebar.

## 2. Phone (390×844, touch, light host)

- [ ] Hero + composer visible; send/actions fully above the bottom edge.
- [ ] **Hero eye sits in the conversation area, not the lower half**: `--fairy-hero-lift` is applied on phones too; at 393×852 the eye center lands ≈42% of the band between the scroll-body top and the composer top (measured y≈302 vs composer y≈655), and stays stable across reloads (no −520px drift). Idle rotation includes `data-lid="half"` (half-closed look) alongside blink/glance in full-effects mode; low power stays static.
- [ ] Top chips (workspace/mode/permission) tappable; tapping them does not open the IME.
- [ ] MODEL row visible above the input; tap opens the model/provider list.
- [ ] Tablet 834: the height handle floats 2px above the card (16px tall) and a full drag stops at 240px of editor height.
- [ ] Phone sidebar: plugin rows are 32px with brand-tinted 16px glyphs; More sits behind a hairline and is muted.
- [ ] Composer keeps a 12px side gutter in an open session (card x=12 on a 390 viewport), same as the hero card.
- [ ] Type scale: every skin size resolves to `--fairy-fs-micro/meta/ui/body/title`; no bare px font-size outside the hero headline.
- [ ] Host font-size setting (14/16/18) changes the composer text and conversation body, not the UI steps.
- [ ] Left width grip's hairline sits ~21–23px outside the column like the right one (not flush against the text).
- [ ] Both phone rows come from one token recipe: `--fairy-chip-h`, `--fairy-chip-font`, `--fairy-chip-radius`, `--fairy-chip-pad-x`, `--fairy-row-pad-top` on `html[data-fairy-skin="on"]` (row height = chip height + pad-top), same `--fairy-line-2` border and tinted fill (no per-button font/border/fill drift). Changing a token moves both rows together; no bare px height/font-size in the row/chip rules.
- [ ] The inline lock (`lockPhoneRows` / `lockPhoneControl` in `src/client/index.js`) reads those same tokens with `getComputedStyle` at call time and writes `height/min-height/max-height` + `font-size` with `!important`, so a host shell injecting `button{min-height:44px !important}` cannot lift row 2 above row 1.
- [ ] The three mobile chips (`mProject` / `mMode` / `mPerm`) carry `role="button"` + `tabindex="0"`, open their menus on tap and on Enter/Space, and do not open the IME.
- [ ] Settings panel fits the viewport; top nav **wraps** (no horizontal swipe needed); 模型/Fairy/人格 reachable.
- [ ] Model parameters page reachable from the settings nav; fields editable.
- [ ] No bottom-left ambient glow / white strip; dark default applies even when the host is light.
- [ ] Manager opens and fits the visual viewport; no header logos.

## 3. Tablet (1524×1016, touch, light host)

- [ ] Composer shows all three rows plus the send row on first paint; no need to tap the input.
- [ ] Send click works (custom send on touch/tablet); memory/MCP/attachment reachable.
- [ ] Sidebar plugin rows compact; **no flex-filled empty space after the last plugin**; clear separator before 工作区.
- [ ] Sidebar footer entry and 更多 sit at the bottom edge; no white strip above the footer.
- [ ] Context meter full width; think slider full width; direct effort Low/High/Max with no menu.
- [ ] Settings panel readable; nav reachable; active nav dark; no white pill.
- [ ] Session manager dialog fits; two header logos hidden.

## 4. Cross-cutting

- [ ] Default theme dark (host light must not leak a white settings panel).
- [ ] No bottom-left ambient glow; eye glow is allowed only around the hero eye.
- [ ] High effects animate; low effects stop continuous eye/wave/grain; manager client lazy-loads.
- [ ] Console has no errors after a full page load and each interaction.
- [ ] `tools/build.mjs` runs; `tools/verify.mjs` runs (update expected bar count/slider width when the design changes).
- [ ] Before/after screenshots refreshed in `docs/screenshots` for UI changes.

## Change protocol

1. Read this list before editing; name the rows the change may touch.
2. Make the smallest change; add an explicit regression check if a row was not covered.
3. Re-run the affected viewport(s); fix old-bug rows first.
4. Update this file and the PR body with what was checked and what remains.

---

## 变更记录（索引）

历史轮次的逐行中间数据与截图已归档到 `backups/20261118-144800-doc-probe-cleanup/docs/REGRESSION.md`。
这里只保留结论与防复发规则；回归矩阵（上面 §1–4）才是每次改动要逐条核对的活文档。

| 轮次 | 日期 | 版本 | 结论 / 防复发点 |
| --- | --- | --- | --- |
| Base | 11-15 | 0.2.x | 定时条、手机文字编辑、compact 挤压、侧栏对齐落地 |
| R2 / R3 | 11-15 | 0.2.x | 定时条四动作；档位从宿主 levels 取，不写死点数 |
| R2 / R3 | 11-16 | 0.2.32 | 定时发送 / 宽度 / 思考档位；启动交接 |
| 单一真源 | 11-17 | 0.3.2 | token / compact / vendor 收敛到一处，见 MAINTENANCE §1–3 |
| perm 宽度 / 配色 | 11-17 | 0.3.6 | ≥1000px 两 chip 等宽撑满第一行、同配色；**新按钮必须照抄** |
| 暂停/恢复态 | 11-17 | 0.3.8 | 映射修复 |
| P1/P2 收尾 | 11-17 | 0.3.9 | STOP 走 scoped cancel；浮层内双 Esc；插件显隐中英双收；rev 算法按 mtime/ctime/size |
| 树层级 / 插件入口 | 11-18 | 0.3.9 | 行 padding 用 `calc(… + var(--dsh-workspace-indent))`；`make` 提到模块级 |
| 设置页开关 | 11-18 | 0.3.9 | `renderToggle` 三元分支写反 → 点击空操作（已修） |
| 定时条变浅 / 按钮拆分 | 11-18 | 0.3.10 | 见下方 A |
| 按钮尺寸对齐 | 11-18 | 0.3.10 | 见下方 B |
| 模型右侧团队按键 | 11-18 | 0.3.11 | 见下方 C |
| 删插件页 / 命令保草稿 / 视图同步 | 11-20 | 0.3.12 | 见下方 E |
| Compact 发送键归位 | 11-20 | 0.3.13 | 见下方 F |
| 总开关（插件关所有关） | 11-21 | 0.3.14 | 见下方 G |
| 会话列表宿主加速 | 11-21 | 0.3.15 | 见下方 H |
| 无 anchor WebView 菜单贴 chip | 11-21 | 0.3.16 | 见下方 I |
| 手机 hero 上移 + 半闭眼轮换 | 11-21 | 0.3.17 | 见下方 J |

## 0.3.16 结论

**I. 无 CSS anchor 的 WebView（如部分 Android App 内置 WebView）菜单贴回 chip**：宿主用
CSS anchor positioning 把 workspace / preset / permission 菜单定位到隐藏 trigger；Fairy 的正常
路径把宿主 `anchor-name` 镜像到可见 chip 上，由宿主布局贴着 chip 弹出。但不支持 anchor 的
WebView 里这条路径不生效，菜单退回宿主原生位置——手机上就是左下角权限按钮旁，看起来像
「点了左下角插件却弹出权限菜单」（截图场景）。实测左下角第三方按钮（∞ 自动继续 / 🟢记忆 /
技能 MCP）点击都不会弹权限菜单，只有原生权限 trigger 会；菜单本身是宿主的，不是 Fairy 自绘。

修复：`src/client/index.js` 在 `!anchorSupported` 分支挂一个 body `MutationObserver`，只认
新挂载的 `[role="menu"][class*="_portal_"]`（三种原生菜单同签名、宿主挂 body），复用
`placeFloating` 把 portal 定位到被点 chip 上；一次 rAF 校正晚到的字体/token；`track` 里断开
observer。支持 anchor 的浏览器（Web/PC/平板/Chrome）完全不进此分支，路径字节不变。
`tools/verify.mjs` 加断言锁住门控/选择器/复用/dispose。

验收（Playwright，覆写 `CSS.supports('anchor-name')=false` 模拟无 anchor）：改前菜单落
x=21,y=654、底边 772（贴原生 trigger）；改后落点贴 chip 顶、在视口内——与有 anchor 时一致。
三种菜单同测。未改宿主 trigger 与第三方插件行为。客户端改动，`node tools/build.mjs` 后整页
重载即可，无需重启宿主。

## 0.3.17 结论

**J. 手机 Fairy 上移 + 半闭眼加入动画轮换**：用户反馈手机上 Fairy 太靠下。根因不是手机布局参数，
而是 `#47` 的居中机制只做了桌面：`centerHeroEye()` 在每个宽度都算 `--fairy-hero-lift`，但变换被
`@media (min-width: 721px)` 挡住，手机上不生效；更糟的是测量逻辑从已带变换的 rect 里减去上一次
的 lift，手机因变换从未生效而逐次累积漂移（实测 −426 → −520 并钳死）。

修复两处同源问题：变换去掉宽度门控、所有视口都应用；测量时先把 lift 归零再读 rect（同一帧内写完即读，
不产生可见闪烁），消除漂移。另给空闲轮换加 `data-lid="half"`：独立的 `halfClearTimer` 与 blink 互不
抢占，`canBlink` 在 half 期间不触发眨眼，`syncEye` 只碰 think/soft 因此不冲突；CSS 用 `fairy-lid-half`
把眼睑从 −4px 落到 +6px（约半闭，匹配用户截图），2 秒后回弹。低特效/关眼徽继续完全静态，不破策略。

验收（Playwright 393×852 与 1440×900，整页重载新 bundle）：手机眼中心从 y≈352 上移到 y≈302，
composer y≈655，lift 稳定 −125px（两次加载一致）；桌面 lift −128px、眼中心 y≈346，布局未回退。
强制 `fx=full` 跑 16 秒轮询观察到 `blink` 与 `half` 都出现，half 截图与用户参考图一致。
`node tools/build.mjs` + `node tools/verify.mjs`（21 项）全绿；客户端改动，手机整页重载即可，无需重启宿主。

## 防复发硬约束（从历史 bug 提炼）

1. **左翼三行同一套契约**：project 行高 `--fairy-row-h`（28px）；≥1000px 时 perm 与 tools 两行
   都要 `padding:0 !important`、两 chip `flex:1 1 0 !important`、填充 `.07` / hover `.14`。
   新加的 chip 只套 `.fairy-chip` 默认会变成 76×26，与第一行不齐——照抄这套规则。
2. **档位从数据来**：reasoning levels 读宿主数组，换模型立刻重建，不写死点数。
3. **定时条绑 sessionId**：切走收起、切回重建；刷新时「发送中」降级为失败，不盲发。
   调色只动 `--fairy-timer-*` token，几何 / 四动作 / 浮层不动。
4. **浮层归属**：fairy 浮层挂 body，宿主 Escape 处理器会排除；浮层内的停止需双 Esc 特判。
5. **中英双收**：插件固定项 label 必须同时匹配中英，否则英文 GUI 出现点不掉的幽灵开关。
6. **三套缓存身份独立**：客户端 rev=mtime/ctime/size；`early.css`=内容哈希；
   `session-manager-client.js`=mtime+size。排查「改了没生效」分开核对，别混。
7. **命令菜单走原生 `+`**：命令 chip 只能点 `button.uV2eYG_add`（原生 `toggleCommandMenu`，
   在光标处开菜单且不碰草稿）。禁止再调 `writeComposerText('/')`——Lexical 路径会全选替换，
   用户已输入的内容会消失。空输入框才允许 `/` 兜底。
8. **工作区视图宿主权威**：`dsh.workspace.view.v5` 仍是原生 localStorage store；宿主
   `storages/fairy-skin/workspace-view.json` 是跨设备真源，`<head>` 种子脚本在 store
   hydrate 前写入，客户端只做「写回」。不要改成客户端读后覆盖宿主，否则两台设备会互相回滚。
   宿主改动（lib/index.js）需要宿主重载插件才生效，客户端改动整页重载即可。

## 0.3.12 结论

**E. 插件页删除 / 命令保草稿 / 工作区视图同步**：
- 删掉侧栏「插件」标题上的自绘弹层（`openPluginPop` + 点击劫持 + CSS）。该弹层与
  Fairy 设置里的「插件」显隐区重复，且会吞掉宿主的原生点击。显隐开关保留在设置页。
- 命令 chip（桌面左翼 + 手机第二排）改点原生 `button.uV2eYG_add`：它在 caret 处打开命令菜单
  （含 Add/File/Commands 分组）且**不改草稿**。旧实现 `writeComposerText('/')` 走 Lexical
  全选替换，实测把 `hello world` 变成 `/`。空输入框仍允许 `/` 兜底。
- 工作区侧栏视图（Group by: WorkSpace / Workspace Tree / In one list + order + archived filter）
  原来只存 localStorage，换设备即回默认。现在宿主存 `workspace-view.json`，`<head>` 内联
  种子脚本先于原生 store hydrate 写回 localStorage，客户端包装 `Storage.prototype.setItem`
  把后续每次写入 debounce POST 回宿主。实测（route 级）：写→读回一致、0600、跨站 403、
  未知字段/超长内容被拒；种子脚本在 `</script>` 注入用例下不逃逸。
- **事故与修复**：首版种子只写了 `groupBy/orderBy/groupExpansion`，原生 store 重水合是替换语义，
  `sessionOrderByAccount` 变 undefined，侧栏 `retainAccountKeys` 抛 `Object.entries(undefined)`，
  `sidebar.workspaces` 整槽崩溃、工作区树消失（宿主热重载后复现）。现在宿主
  `completeWorkspaceView()` 在读/写/种子三处补齐五个字段，`tools/test-settings.mjs` 断言
  `Object.keys(view)` 全集；浏览器侧旧的不完整 localStorage 会被下一次 head 种子直接覆盖修复。
- 启动优化：去掉全文档 MutationObserver 的 `class` 监听（boot 期每个类名写入都会进回调并逐条
  `inChrome` 走祖先链）；430KB 会话管理器预取从「idle 立刻」推迟到 `load` 后 3s 再 idle，
  不再和首条会话回放抢主线程。

启动实测（无缓存→有缓存，1280×800，同一 session）：composer 1.9–3.5s 出现；会话消息
6.3–9.7s 出现；4× CPU 降速下 11.8–14.1s。A/B（皮肤开/关）：工作区行 2.89s vs 2.88s，
会话行 7.46s vs 8.13s——**会话行慢在宿主列举 534 个已存 session，不是皮肤**；皮肤只占
冷启动 JS/CSS 的一小部分。要再快只有两个方向：宿主侧给 session list 加跨进程头缓存，
或把旧 session 移出 `.dsh/sessions`（数据操作，需用户确认）。

## 0.3.13 结论

**F. Compact 下的发送键位置**：用户截图是平板/安卓 App 同时打开右侧栏（聊天列 410px），
`data-fairy-compact` 生效、三翼隐藏，但平板媒体查询仍把发送代理放在 `right:232px`（给右翼留的
位置），于是发送键飘到「记忆开」旁边。修法：`updateRunningFlag` 把 compact 视为手机组合，
隐藏 `.fairy-send`、把原生 `.uV2eYG_primary` 以内联 `display:inline-flex !important` 恢复
（只有内联能压过平板样式的 `display:none !important`），原生按钮由手机组合定位在右下
（实测 32×32，right≈13px）。CSS 同步加 compact 兜底规则。宽列平板仍走右翼代理（right:232px）。

## 0.3.14 结论

**G. 两配置统一为总开关**：原先有两套互不相干的「关」——per-browser 的
`localStorage.dsh-fairy-skin=off` / `?fairy=off`（只关外观）与插件管理禁用（写 patch、
要重载宿主）。现在统一成一个**宿主持久化的 `enabled` 开关**（写 `/fairy-skin/settings`，
跨设备）：
- 关：`webserver/index-inject` 不注入 early.css、不注入 workspace-view 种子，只注入一个
  极小的标记脚本（`<head>` 首帧即 `data-fairy-skin=off`）；客户端 `apply` 在开关处提前
  return，不注册任何 brand/hero/wings/settings 全卡，不装观察器/心跳、不预取 manager、
  不装视图同步——只在原生设置面板里挂一个「Fairy 皮肤 → 启用皮肤」卡片。
- 开：点该卡写 `enabled=true` 并 reload，所有设备恢复。
- `?fairy=on|off` 只作单标签排障覆盖，不写宿主（实测关闭状态下写 `?fairy=on`，宿主
  `enabled` 仍为 false）。
- 实测（route 级 + 浏览器）：关后无 early.css 请求、无 hero/wing/bg、原生界面；全新
  浏览器上下文读到标记也是 off；设置里卡片可点，点后本设备与全新设备都恢复。
- 插件本身保持安装且启用（不写 `disabled: true`），所以随时能在 GUI 里开回来，无需改
  patch / 重载宿主 / 卸载重装。

## 0.3.15 结论

**H. 会话列表宿主侧加速**：`/api/session/list` 每次开页都要全量扫存档，578 个会话实测
3.0–4.6s（宿主跑着 Agent 时更慢）。侧栏的工作区行由 fairy 的 `<head>` 种子先画出来，所以
「文件夹先出、会话行等一会」被放大；但慢本身是 DSH 默认行为——客户端 `refreshList()` 每次
整页重新拉全量、没有客户端缓存，SQLite 索引只服务 `search`（`SqliteSessionQueryEngine` 只
重写 `searchSessions/searchEvents`），`listSessions` 仍走 persistence 全量扫描 + 每个会话
的投影视图。

补丁随 skin 发（`lib/list-accel.js`，`apply` 时装），不改进 DSH 安装目录：

- 冷行缓存挂在 `sessionController.listState.list()`：实时会话永远现场 `summaryFor()`，只缓存
  存档会话的 summary；120s TTL + `session/created` / `session/disposed` 触发后台重扫，
  `disposed` 时先把最后一份 summary 放进冷表（防「代理刚休眠、侧栏少一行」）。
- 头部 memo 挂在 `sessionPersistence.readGenerationHeader()`，按 `size:mtimeNs:ino` 校验，
  追加/替换都 miss；`expectedId` 非空的开页路径直接走原方法。
- 实测（3080 实机，两个 Agent 在跑）：API 3.0–4.6s → 0.12–0.45s；浏览器整页从
  `/api/session/list` 的 8.3s/3.5s 降到 0.35–0.45s，套装件冷载 10.9s → 热载 4.2–4.5s 出现
  12 行会话。单独 benchmark（`node tools/bench-list.mjs`）：673ms → 430ms，miss 568/次。
- 防复发：实时行不进缓存；`remoteAccess` 过滤后的结果不缓存（在控制器层之后过滤）；失效只走
  事件 + TTL；`FAIRY_SKIN_LIST_ACCEL=off` 可整体关；形状不对自动退回原方法。
- 宿主只在启动时加载 `lib/index.js`，所以补丁要重启宿主才常驻；本轮用临时挂载行验证，验证完
  已删除（profile 里无残留行）。

## 最近两轮结论（0.3.10）

**A. 定时条变浅 + 附件/命令拆分**：新增 `--fairy-timer-bg` / `--fairy-timer-edge`，亮 `.025/.045`、
暗 `.028/.045`（原 `.06/.09`、`.07/.10`）；「定时」500→400 且降为次文字色。左翼 tools 行拆成
并排两 chip：附件走 `input[type=file].click()`（兜底 Add→File），命令聚焦输入框写 `/`（同手机端路径）。

**B. 按钮尺寸对齐**：A 落地后新 chip 只有 76×26，与上面 perm chip 的 84×28 不一致（用户反馈「大小不对」）。
补上 height token + ≥1000px 的 padding/flex/填充规则后，附件、命令实测 84×28，与 perm chip、项目行对齐。

**C. 模型选择右侧的团队协作按键（0.3.11）**：原生 DSH 把「启用智能体团队协作」注册进
`conversation.input.model.options`（模型菜单根面板），Fairy 自绘模型弹层不渲染该 slot，参数不可见。
在右翼 model 行右侧切出 `.fairy-model-extra` 小按键区，手机端在 model 按钮右侧加 `.fairy-mobile-team`，
两处共用 `agentTeam` 投影读取与 `remote.agentTeams.setEnabled(sessionId, enabled)` RPC。
验收实测（393/1440、真实会话、独立 Playwright 上下文）：
- 右翼按键 39×18，贴 model 行右缘（modelRow right=1249，btn right=1240）；手机 45×28，360px 宽下五个控件
  model/team/think/cmd/upload 依次 106/45/85/28/28，全部留在 332px 行内。
- 真实会话内 `data-available=true`；点击后 `data-on/aria-pressed` 由 false→true→false，网络出现两次
  `POST /api/agentTeams/setEnabled`，刷新后状态跟随投影。hero 空态 `data-available=false`，按键置灰。
- host 侧默认勾选写在 `~/.dsh/profiles/web/cordis.patch.yml` 的 `agent-team.defaultEnabled: true`
  （dump-config 已核对）。profile 补丁由 HMR 热重组下发，**未重启宿主**：连续新建两个会话实测
  `data-available=true / data-on=true / aria-pressed=true`，默认勾选已生效；存量会话保留各自原选择。

**D. 模型与团队并排两颗 chip（本次）**：C 的团队键是 model 行里的小按钮，原生菜单也把团队开关塞进
「模型 / 推理等级」面板。现按用户给的「标准模式 / 完全访问」样式，把右翼 model 行改成两颗同款 chip：
左侧 `.fairy-model-chip` 自适应占宽（实测 142×28），右侧 `.fairy-chip-team` 只留窄宽（46×28，绿点
表示开），各自独立点击；手机端本来就是 model / team 两颗 chip，绿点状态同步补上。原生菜单在 Fairy
启用时隐藏 `conversation.input.model.options`，只保留 Model + Effort。状态仍读 `agentTeam` 投影、写
`remote.agentTeams.setEnabled`；新增 `aria-checked` 观察与心跳对账，消除原生开关切换后 Fairy 键
需等其他 DOM 变动才刷新的滞后。实测：点模型 chip 只开模型弹层、点团队 chip 只切团队（不弹模型）；
原生菜单仅 Model+Effort，双向切换同步。

## 验证

按 [MAINTENANCE.md §4](MAINTENANCE.md) 的 `visual-baseline` / `visual-compare` 配方做多档前后对比；
定时条与按钮交互的本轮实测截图在 `preview/timer-tools-*.png`。
