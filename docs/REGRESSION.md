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
- [ ] **OLD BUG (2026-11-17)**: at ≥1000px the mode/permission chips split the permission row into two **equal halves that fill the first (project) row width**, and their height matches the first row (`--fairy-row-h`, 28px at 1440/1200). They must NOT shrink back to label width (~74/46px) or sit 2px short. All three left-wing rows use the same theme-aware `--fairy-wing-fill` / `--fairy-wing-hover` tokens (dark cyan `.07/.14`, light blue `.035/.07`), border and text colour. Below 1000px, in forced `data-fairy-compact`, and on phone the original chip sizing stays (wing is `display:none`). Regression guard: `src/client/skin.css` Round 10 + 10b + Round 11 blocks.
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
- [ ] **Sidebar toggle stays at the FAIRY right edge**: expanded sidebar keeps the host toggle in `logoRow` flow (`position:relative`, right of the wordmark, left of the conversation); collapsed rail keeps the native 36×36 toggle. A phone drawer hides the fixed frame opener so it cannot cover the Fairy eye.
- [ ] **Home “会话任务” new-chat works**: valid workspace buttons call native `startSession` and enter an active conversation; unmatched legacy projects are disabled with an explicit reason instead of silently doing nothing. Touch targets are 44px on coarse pointers without inflating group headers.
- [ ] **Home session list scroll**: the session groups live inside `.fairy-home-sessions`; wheel/touch scrolls that body independently, the header stays visible, and the list does not overflow the card.
- [ ] **Workspace views clear home reminders**: opening a Session from the Workspace/sidebar writes Fairy `seen` through the public `sessions.list` main-view signal; completed rows disappear on the next home read, while later task updates can become unread again. The ack carries the board version so an in-flight task update is never swallowed; a cold/empty board is retried (bounded) instead of cached as authoritative.
- [ ] Dark/light palettes readable; no white strip/scrollbar at the bottom-left of the sidebar.

## 2. Phone (390×844, touch, light host)

- [ ] Hero + composer visible; send/actions fully above the bottom edge.
- [ ] **Hero eye sits in the conversation area, not the lower half**: `--fairy-hero-lift` is applied on phones too; at 393×852 the eye center lands ≈42% of the band between the scroll-body top and the composer top (measured y≈302 vs composer y≈655), and stays stable across reloads (no −520px drift). Idle rotation includes `data-lid="half"` (half-closed look) alongside blink/glance in full-effects mode; low power stays static.
- [ ] Top chips (workspace/mode/permission) tappable; tapping them does not open the IME.
- [ ] Conversation header right-side controls (session panel / bottom panel / more / right sidebar) stay in one 28px row without overlap or wrapping at 360/393/412/600px; active-session toggles remain in flex flow.
- [ ] **OLD BUG (2026-11-26)**: the workspace chip opened the host picker far from the chip (over the hero, ~200px up), because the host portal was matched by CSS-module class (`[class*="_surface_"]`) or `role="menu"`. The searchable workspace menu has no role and the build hashes `Cq3xYa_surface`, so it was never claimed and the mirrored `anchor-name` never reached the chip; the host kept its own hidden hero trigger. The portal is now matched by the only stable signal, its inline `position-anchor: --dsh-menu-trigger-*` (`portalWithAnchor`), and the no-anchor fallback reuses the same probe. Check: 390×844 hero, all three chips → portal bottom = chip top − 4, `chip.anchor-name` non-empty.
- [ ] MODEL row visible above the input; tap opens the model/provider list.
- [ ] Tablet 834: the height handle floats 2px above the card (16px tall) and a full drag stops at 240px of editor height.
- [ ] Phone sidebar: plugin rows are 32px with brand-tinted 16px glyphs; More sits behind a hairline and is muted.
- [ ] Composer outer gutter is 0 on left/right/bottom in hero, active, phone and compact states (card stays within the conversation column; the separate width-grip gutter is unchanged).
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
- [ ] Todo page and reusable add dialog fit 360/393/412/600px without horizontal overflow; primary/filter/delete/project/dialog controls are ≥44px, `aria-pressed` follows the selected filter, empty results show feedback, failed writes keep the draft, and Escape restores focus. Home personal/project entries and todo-page group entries share one dialog; project options come from `workspaceRegistry`, including empty workspaces.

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
| 发送键节点替换修复 + 左翼主题色 | 11-25 | — | 见下方 K |
| 代码复用收敛 + 宽度把手归位 | 11-26 | — | 见下方 L |
| 输入框去边距 + 可见主卡选择 | 11-27 | — | 见下方 M |
| 优化写回 + fairy-map skill | 11-28 | — | 见下方 N |
| 待办页移动端适配 | 11-29 | — | 两行添加表单 / 四等分筛选 / 触控与安全区；见下方 R |
| 对话顶部四按钮单行 | 11-30 | — | active 会话恢复 flex 流，hero 保留 fixed；见下方 S |
| 侧栏折叠归位 + 首页新对话 | 11-30 | — | 宿主 toggle 回归右侧 flex 流；新对话改走 startSession；触控与 legacy 空 id 有反馈；见下方 T |

## 2026-11-28 结论

**N. 优化写回失败/弹输入法 + 路径规划 skill**：
- 新对话点优化报「已优化」但草稿没变、还反复弹输入法。根因是 `writeComposerText()` 靠
  `input.focus()` + `execCommand`：hero 阶段输入框本就失焦，程序化 `focusin` 被 §17 守卫在
  下一拍 blur，Lexical 还没提交 → 写回丢失；同一 focus 又拉起 IME（最多两次）。
  改为走 `conversation.input.right` slot 注入的 `inputActions.setDraft()`，直接 discrete
  update Lexical、不 focus；DOM 路径仅作老宿主回退。撤回同样走这条。
- 地图：`map` 组件把地点名+经纬度列表和路线坐标 details 写死在地图下方，公交详情无专用字段。
  渲染器在 minified vendor 包里，改它脆弱且升级会覆盖；改仓库 `vendor/genui/SKILL*.md`
  也不生效（模型实际读已安装包与 `~/.dsh/skills/genui-full`）。故改为插件自带 skill：
  `lib/fairy-map-skill.md` 单一真源，`genui-bridge.js` 的 `fairy-genui-host` 子插件注册
  `fairy-map` + 常驻 `fairy:map-guidance` 提醒。规范含：按出行方式深挖（驾车含停车时机、
  车位、入口、充电）、`uri.amap.com/navigation` 一键打开、不在地图下方堆裸坐标地名、
  图文混排一焦点一图注。
- 验收：`tools/verify.mjs` 33/33（新增 writer 选择/无 focus VM）、`tools/test-map-skill.mjs`
  通过（注册 + frontmatter + 内容关键点 + 常驻段）。客户端优化改动需 `node tools/build.mjs`
  重写 `lib/client.js` 后整页重载；skill 与提醒是宿主代码，需重载宿主插件才生效。

**O. fairy-map 完整高德版（2026-11-28）**：
- `lib/fairy-map-skill.md` 从单纯输出规范升级为完整能力规范：真实地理编码/POI 详情、
  驾车/公交/步行/骑行路线、停车与最后步行、充电、天气、行程时间轴和缓冲校验。
- 驾车必须给真实路线；每种交通方式和每个方案独立查询、独立计算，不混用时长/费用/步骤。
  工具没返回的收费、余位、班次、限行等明确写「需确认」，不臆造。
- 默认不找实拍；只有用户明确要求才检索或展示图片。内联地图仍只做示意，没有真实折线
  不画路线，高德链接放在结论附近。
- 常驻提醒同步强调完整高德能力、驾车路线、方案真实性和实拍边界；
  `tools/test-map-skill.mjs` 增加完整工具链、方案独立性、媒体边界与行程能力断言。
- 验收方式：先重载宿主插件，再用 `node tools/test-map-skill.mjs` 验证注册与内容；
  实际路线能力需另行用高德 MCP 查询验证，不能把静态 skill 测试当成实时路线测试。

**Q. GenUI 完全内置与卸载独立运行（2026-11-28）**：
- `vendor/genui/lib/host.js`、Client、基础/完整 skill 与 7 个资产全部随 Fairy 发布；Host
  不再从 profile 动态解析 `@changfenhuang/dsh-genui`。核心 DSH 可选集成通过
  `importDshPackage()` 从运行安装根解析，避免 link 工作区裸包解析失败。
- `fenceFeedback:false` 时完全不注册 `installFenceFeedback` / `llm/stream`，既降低上下文与
  每回合开销，也移除 `@deepseek-ai/dsh-llm` 运行时依赖。构建与 test-genui 拒绝未锚定的
  `import("@deepseek-ai/...")`。
- 新会话常驻提示升级为“适合结构化呈现时必须主动使用 Fairy GenUI”；API/浏览器新对话均
  观察到 `skill(genui)` → `validate_dsh_ui` → `dsh-ui` table/推荐。
- 已从 web profile 卸载 `@changfenhuang/dsh-genui@0.17.0` 与 `dsh-map-tools@0.7.3`；
  Fairy 的 `render_ui`、`validate_dsh_ui`、7 个 `fairy_map_*`、skills 与资产路由仍正常。
- 验收：`test-genui.mjs`、`test-map-skill.mjs`、`verify.mjs` 36/36、`test-genui-live.mjs`
  新对话主动渲染且 pageErrors=0。无 GPU 的 CI/VM 使用 `TMPDIR=/home/ubuntu/.cache/...`
  规避 `/tmp` tmpfs 配额导致的 Chrome disk I/O/GPU 退出。

**P. Fairy 原生地图引擎（2026-11-28）**：
- 移植 dsh-map-tools 的 7 个 `fairy_map_*` 原生工具与 Amap/OSRM/Photon/Nominatim 客户端；
  不移植固定 RouteCard/toolview/turnTail/staticmap，展示继续由 fairy-map skill + GenUI 自由组合。
- 修复 POI 空数组/undefined 导致 lossless JSON 失败、OSM WGS84 直送高德、transit 直线伪造几何、
  OSM 超时未实现与 waypoints/alternatives 半实现；路线默认不返回几何，按需 `includeGeometry:true`。
- Key 只走 DSH credentials（`AMAP_API_KEY`），地图设置走 Fairy settings + `/fairy-skin/map-config`，
  保存即 reload；响应与设置文件不得出现 Key 原值。
- 验收：`tools/test-map-engine.mjs`（mock 网络）、`tools/test-map-skill.mjs`、
  `tools/test-settings.mjs`（map-config/CSRF/密钥不回显）；实机需另验工具注册与 GenUI 地图。

## 2026-11-27 结论

**M. 输入框左右留白与偶发回退原生/消失**：
- 清除 composer root 的桌面 18px、手机 seat 的 12px，以及 hero stack/seat 的横向 12px；
  seat/stack/root/card 的底部 padding 与 margin 也统一清零。hero/active、桌面/手机/compact
  均贴齐对话列。对话宽度把手自己的 18px gutter 不变。
- 宿主可同时保留隐藏/嵌入 `[data-composer-card]`。旧 `document.querySelector` 会装饰首个
  隐藏卡，主会话因此回退原生 composer。现在按 rendered/visibility/rect/视口交集筛选，
  先在 main panel/seat 内匹配 active session；无 session 的 hero 也优先于带子 session 的嵌入卡。
  会话身份只取自选中的主卡，hero 为空时不借用 child id；提示词优化共用同一 helper。
- settling→visible 仅改 `data-phase` / `data-content-phase` 时立即排队 structural pass，
  不再等 1.5s heartbeat 才切回 Fairy composer。
- 全局 boot gate 在 `syncComposerStructure()` 选卡前释放；装饰失败只回退原生，不再隐藏输入框。
  HMR cleanup 在 host `early.css` 仍在时保留 `data-fairy-ready`，避免旧 apply 清理后卡住。
- 手机 IME 不再按 raw 键盘高度重复上浮：`syncViewport()` 测量 **composer card** 未变换底边与
  `visualViewport` 底边，只平移仍被遮住的部分；宿主已滚动输入框时位移为 0。不能测 seat 底边，
  否则 seat 内隐藏原生行会把卡片留在键盘上方很远。内部 scroll、键盘后 3 帧复测和心跳会重新收敛，
  覆盖首次测量时卡片尚未挂载/宿主异步布局的情况。
- 防复发（输入法上方空隙）：IME 检测只看 `layoutHeight - visibleHeight`，**不再减 `offsetTop`**；
  宿主把 visual viewport 平移到键盘位置时旧公式会把键盘误判成"没有键盘"，卡片停在键盘上沿之上，
  宿主预留的上下文行（`composerStack padding-bottom 32px` + dock `min-height 22px`）就露成空隙。
  位移改为**带符号**：卡片在键盘上沿之上时为负（seat 下移），之下时为正（上抬），
  `translateY(calc(-1 * var(--fairy-keyboard-inset)))` 两种方向都生效。IME 期间同时清零
  `composerStack` 底部 padding 与 `[data-composer-dock]`。浏览器实测 offsetTop=0/200/300/332/394
  五档，卡片底边与键盘上沿间距均为 0。
- 回归守卫：`tools/verify.mjs` 覆盖可见主卡选择、hero 优先、phase 属性、gate 顺序、HMR cleanup、
  四侧 padding 为 0、IME card 带符号位移（含 host pan 漏检/过度平移）；同时修正已过期的
  no-anchor portal / compact / width 断言。当前 32/32 通过。

## 2026-11-25 结论

**K. 发送键消失 / 箭头落到左上角 / 左翼三栏颜色不对**：
- 发送键根因是 `updateRunningFlag` 用 `sendDisplayCard/mode` 缓存 inline `display`。宿主
  React 替换 Send/STOP 节点时 card/mode 没变，新节点没有重新应用隐藏/恢复；旧代理还可能
  带着 `inline-flex!important` 离开平板媒体查询，失去 `position:absolute` 后落到卡片左上角。
  改为 card 上单一 `data-fairy-send-mode` marker，显示完全交给 CSS；`syncCompact` 切换时
  立即重算 marker。桌面/手机原生键右下，宽触屏平板代理，compact 原生键右下。
- 左翼根因是 Round 10b/11 把暗色 cyan `.07` 写死并盖过 light 主题。改为 body 级
  `--fairy-wing-fill/hover`，三栏共用；light 为蓝 `.035/.07`，dark 为 cyan `.07/.14`。
- 无 anchor WebView 菜单根因补充：workspace 菜单异步长高发生在一次性 rAF 之后，旧坐标
  不再贴 chip。改为 portal 生命周期内 `ResizeObserver` + viewport 监听持续 rAF 重定位。
- 菜单归属：pending anchor 一次性消费并校验 trigger/portal 的 anchor name，关闭 Fairy
  菜单后新增的 TaskMenu/其它 body portal 不会被吸到上次 chip。

**L. 代码复用收敛 + 对话宽度把手偶尔跑进文字区（2026-11-26）**：
- 宿主 settings/workspace-view 的缓存、原子写、JSON 读体和路由护栏合并为单一公共层；
  客户端可见会话/模型读取、上传、定时操作、时间解析、输入框展开也改为共享 helper。
- 宽度把手根因：宿主可能同时保留多个 `.EvIC1a_column`，旧实现固定取第一个，把手会挂到
  隐藏/历史列并相对错误容器定位。现在只给当前可见 session 的列挂一对把手，其它列清理；
  父容器变化重新观察，1.5s heartbeat 兜底修复。
- CSS 删除多轮互相覆盖的把手规则，只保留一套：12px 命中区在列外 18px gutter，左侧发丝线镜像。
- 回归守卫：`tools/verify.mjs` 的宿主公共层、客户端 helper、active-column/canonical CSS 三项。

## 0.3.16 结论

**I. 无 CSS anchor 的 WebView（如部分 Android App 内置 WebView）菜单贴回 chip**：宿主用
CSS anchor positioning 把 workspace / preset / permission 菜单定位到隐藏 trigger；Fairy 的正常
路径把宿主 `anchor-name` 镜像到可见 chip 上，由宿主布局贴着 chip 弹出。但不支持 anchor 的
WebView 里这条路径不生效，菜单退回宿主原生位置——手机上就是左下角权限按钮旁，看起来像
「点了左下角插件却弹出权限菜单」（截图场景）。实测左下角第三方按钮（∞ 自动继续 / 🟢记忆 /
技能 MCP）点击都不会弹权限菜单，只有原生权限 trigger 会；菜单本身是宿主的，不是 Fairy 自绘。

修复：`src/client/index.js` 在 `!anchorSupported` 分支挂一个 body `MutationObserver`，只认
新挂载的 `[role="menu"][class*="_portal_"]`（三种原生菜单同签名、宿主挂 body），复用
`placeFloating` 把 portal 定位到被点 chip 上；portal 打开期间用 `ResizeObserver` 跟踪
portal/chip 尺寸变化，并监听 window/visualViewport resize/scroll，每次 rAF 重定位。这样
workspace 列表晚到导致菜单长高时不会停在旧坐标；关闭/替换 portal 时断开跟踪。
支持 anchor 的浏览器完全不进此分支。`tools/verify.mjs` 锁住门控/选择器/复用/跟踪/dispose。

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
   都要 `padding:0 !important`、两 chip `flex:1 1 0 !important`，填充/hover 共用
   `--fairy-wing-fill/hover`（dark cyan `.07/.14`，light blue `.035/.07`）。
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

## H. 输入框提示词优化（2026-11-22）

「优化提示词」按钮注册进 `conversation.input.right`，CSS `order:1` 让它排在 MCP 快速调用之后、
紧贴原生发送键。实测 360/393/700/900/1440 五档：按钮始终可见、不与发送键重叠；
1440 下 optimize right=1153 / send x=1161，393 下 302 / 334（中间是原生控件占位）。
端到端：输入「帮我写一个排序函数」→ 点按钮 → 草稿被改写文案替换、toast「提示词已优化」，
按钮变绿色撤回；点撤回恢复原文；改动超过约 35% 字符后按钮自动变回「优化提示词」。
宿主路由 `/fairy-skin/optimize-prompt` 收 `{text, sessionId, model}`：model 是输入框当前
选中的模型，设置面板也可指定固定模型（优先级：设置 > 当前模型 > 默认模型）。
opencodego 缺 sessionId 会 400 MissingSessionID，客户端已用当前会话 id / localStorage
稳定 id 兜底。改写规则：整理结构 + 模糊/不准确描述改为确定性表述 + 模糊内容展开为具体
描述；系统提示词断言由 `tools/test-optimize.mjs` 覆盖。硬约束见 MAINTENANCE §13。

## 验证

按 [MAINTENANCE.md §4](MAINTENANCE.md) 的 `visual-baseline` / `visual-compare` 配方做多档前后对比；
定时条与按钮交互的本轮实测截图在 `preview/timer-tools-*.png`。

## Embedded composer in agent-team/subagent chat (this round)

**Symptom**: user's "agent集群的视图" screenshot — a ~499px composer with placeholder
clipped to `发…`, only the native send arrow and `195 tok/s · 缓存命中 88% · 7%` visible.

**Root cause**: Fairy CSS keyed on host's `[data-composer-card]` (all cards) while JS
decorates only the first (`document.querySelector`). The embedded conversation composer
(agent-team board / subagent right-sidebar chat, `data-sidebar-chat`) got the wing-width
grid with no wings mounted → center column crushed to a few px. `syncCompact()` reads
`.pI_x6G_mainPanel`, so a narrow embedded chat in a wide window never set
`data-fairy-compact` to rescue it.

**Fix**: scope every composer layout rule in `src/client/skin.css` to
`[data-fairy-composer]` (the marker JS puts only on the decorated card); keep the
`:not([data-fairy-ready]) [data-composer-card]{visibility:hidden}` boot gate global.
No JS change. `tools/verify.mjs` +1 guard (22 total), `node tools/build.mjs` rebuilt
`lib/` (`early.css` rev changed). Live reload: primary composer still 3-col grid with
both wings; injected undecorated card falls back to flex/stock with full-width
placeholder (431px of a 457px card). Client-only change — full reload is enough, no
host restart.

**Anti-regression**: never add a bare `[data-composer-card]` layout selector again
(see MAINTENANCE §14); the new verify guard fails on it.

## Tablet IME lift + hero native injection (this round)

**Symptom 1**: on a tablet, focusing the composer sometimes left the input under the IME
until the workspace settled / a tap happened; switching workspace reset the wait.

**Root cause 1**: the skin tracked `visualViewport` only to write `--fairy-vvh`, which no
composer rule consumed. The native `[data-composer-seat]` is laid out against `100dvh`,
so a keyboard that shrinks only the visual viewport covers it. No per-workspace state was
involved; the old behaviour was the browser/host eventually scrolling the caret into view.

**Fix 1**: `syncViewport()` now also writes `--fairy-keyboard-inset` and
`data-fairy-keyboard` on `<html>` (coarse pointer, inset > 120px, scale ≈ 1) and CSS
translates `[data-composer-seat]` by the covered height. `viewportSyncHook` re-runs the
input-height fit on the same event. Live check at 1180×820 touch: visual viewport
820→500 lifted the card bottom 810→490 (`translateY(-320px)`); restoring the viewport
returned it to 810. Workspace switches need no extra state because the marker is on the root.

**Symptom 2**: the stock forge Git branch chip / "New worktree" toggle at the top-right of
the hero workspace strip disappeared (user: "原版的模式选择冒出来了" after the first attempt).

**Root cause 2**: `html[data-fairy-skin=on] .wSkVaW_heroWorkspaceRow { opacity:0;
pointer-events:none }` hid the whole strip, including third-party
`conversation.hero.options`. Hiding only the mode slot with `opacity` did not work either:
the slot wrapper renders with `display: contents`, which has no box to paint.

**Fix 2**: hide only `.pXSMma_workspace` and `[data-slot="conversation.hero.agentPreset"]`
with `visibility:hidden` (the mode chip stays gone, menu anchors stay mounted), keep
`.wSkVaW_heroOptions` visible with `pointer-events:auto` and right-aligned. Live check:
`main` + `New worktree` visible at the strip's right edge, mode chip `visibility:hidden`,
skip link/`elementFromPoint` hits the git chip. See MAINTENANCE §17.

**Note**: `tools/verify.mjs` currently fails on a stale native-menu assertion that predates
the uncommitted `position-anchor` refactor (expects `node.matches('[role="menu"]…')`);
unrelated to this round and left untouched.

**Follow-up**: entering any conversation popped the IME. The session-switch reset of
`userInteracted` plus the `focusin` guard now keeps it closed on touch until a real tap.
Live check at 1180×820 touch: hero `activeElement=BODY`, opening the «平板输入适配与注入审查»
session → `activeElement=BODY`, `data-fairy-keyboard` absent.

## Round: phone width grip leaked over the transcript text

**Symptom**: on the phone a 2px vertical bar sat on top of the 思考/工具调用 rows
(light `--fairy-line` tone, ~60% of the row block, fading at the bottom). Dragging it
changed the persisted setting but the assistant column width never moved; only the user
bubble shifted slightly.

**Root cause**: the bar was the conversation-width grip (`.fairy-chat-resizer::after`),
not a core rail or a scrollbar. It is a desktop affordance, but only CSS hid it
(`@media (pointer: coarse)`, `@media (max-width: 600px)`, `html[data-fairy-compact]`),
and the DOM kept receiving grips whenever the active-column probe accepted a retained
column, so a stale pair could paint over the text. The width itself cannot follow on the
phone by design: `applyWidth()` early-returns under `data-fairy-compact` (it only pins
`max-width: 100%`), so a drag wrote `chatWidthPx` to the host and nothing else.

**Fix**: one JS gate, `chatWidthGripsAllowed()` (`data-fairy-compact` /
`innerWidth <= 600` / `(pointer: coarse)`), used before `ensureChatResizer` walks the DOM
and again inside `addGrip`; failing it calls `dropChatGrips()` (also clears
`widthDragging`). `visible()` now also requires `getClientRects().length`, rejects
`[hidden]`/`[aria-hidden="true"]` subtrees and honours `checkVisibility()`, so a retained
column can no longer own the grips.

**Live check** (headless, this host): 278×600 touch phone → `compact=true`, 0 grips,
column 180px; 820×1180 touch → 0 grips; 1280×900 fine pointer → 2 grips visible,
column 854px. Rebuild `lib/` and reload the page fully; the phone must not reuse the old
immutable client bundle.

## Phone IME re-opened after send (this round)

**Symptom**: after typing and sending on the phone, the IME immediately reopened; toolbar
interactions could also keep the composer focused.

**Root cause**: `userInteracted` was set by every `pointerdown`, including the Send button.
After submit the host's mobile dismissal / post-run focus path therefore saw an existing
interaction grant and Fairy stopped guarding composer focus. The host's own mobile check is
UA-based, while Fairy's touch behavior is `pointer: coarse`-based, so a WebView can take the
desktop refocus branch even on a phone.

**Fix**: focus permission is scoped to the current typing gesture and records the exact
input node + timestamp. Only a direct editor/input-padding tap grants it; any other pointer,
editor `focusout`, or toolbar blur revokes it. Send clicks, successful queue sends, and
scheduled-draft clearing revoke + blur; queue clearing rechecks active/visible session and
unchanged draft after await. Non-composing Enter polls for the native sending state or a
committed draft clear (50ms, 15s max), so async submit is caught while Enter-as-newline is not.
Session reset compares active + visible ids, and `syncComposerStructure` resets on card
replacement unless a fresh gesture targets that exact node. The guard blurs only the editable
input, preserving the host's non-editable card focus. Command launch gets a scoped allowance:
the editor stays focused while the native listbox is visible; the phone command key is excluded
from the blanket toolbar blur. Option pointerdown / Enter selection marks a pick, and a pick-driven
close transfers to normal editor permission so command arguments remain editable. Esc / outside
close still revokes focus. Desktop is unchanged because all suppression is gated by
`pointer: coarse`.

**Verification**: `node tools/build.mjs`, `node --check src/client/index.js`,
`node --check lib/client.js`, and `node tools/verify.mjs` (31/31) pass; settings, optimizer,
list-accel, and balance route tests also pass. The VM regression covers async Enter sending,
newline, command open/close, fresh-node identity, card focus, and queue/scheduled hooks.
Android 393×852 live browser: initial `BODY`; editor tap → input; Send click → `BODY` and a
simulated host refocus stays `BODY`; delayed `data-sending` → `BODY`; model button → `BODY`;
command menu open → input retained, Esc close → `BODY`; tapping Goal → `/goal ` remains focused
and accepts parameter text; keyboard pick is covered by the VM regression. No page errors and
no real message was sent (the React send/keymap handlers were stopped in the probes).

## Round: main 注入贴输入框右缘 + 输入框宽度设置（2026-11-27）

**Symptom**: forge 的 `main` / 新建工作树 chip 落在主面板最右，与输入框右缘不齐；输入框卡片比对话列宽 32px，留左右缝隙。

**Root cause**: `conversation.hero.options` 挂在 `.wSkVaW_heroOptions`，它右对齐的是横跨整个主面板的 hero 行；宿主 `--dsh-composer-card-max-width = --dsh-chat-content-width + 32px` 又让卡片比对话列宽一圈。

**Fix**: hero 行共用 `--dsh-chat-content-width`（占满模式恢复整行），并抵消该行的 6px 右内边距；新增 `composerWidth`（`match` 默认 / `full`）走宿主持久化，客户端只写 `data-fairy-composer-width`。`match` 规则限定桌面且排除 compact，`full` 的清边距放样式表末尾。

**Live check**: 1592×900，`match` 时卡片 `[515,1355]`、模拟注入 chip `[1320,1355]` 右缘完全重合；`full` 时两者右缘均为 1590，卡片左缘贴主面板 280。`node tools/verify.mjs` 32/32、`node tools/test-settings.mjs` 全绿。`tools/test-menu-position.mjs` 仍在手机菜单 portal 等待处超时（与本轮样式无关：未改菜单/焦点路径，且失败发生在打开会话后的权限菜单）。

**Note**: 宿主 `lib/index.js` 新增了设置枚举，跨设备持久化需重载宿主插件；仅本机当前浏览器可立即通过 localStorage 镜像看到效果。

## Round: 工作区会话行右侧空白过大（2026-11-27）

**Symptom**: hover 工作区会话行，`···` 与归档图标之后到行右缘有约 24px 空白（截图 `image.png`）。

**Root cause**: `#55` 隐藏插件行 pin 图标的两条 CSS 选择器列表写漏了前缀——逗号后的
`[href*="pin-outline"]` / `[href*="pin-regular"]` 裸选择器带 `display:none !important`
泄漏到全局，把宿主会话行的「置顶会话」按钮图标也隐藏了。按钮仍占 24px + 10px 间距，
形成看不见的空白。JS click blocker 本身已限定 `.hHd-Xa_panelEntry/.hHd-Xa_panelRow`，无误伤。

**Fix**: 两个选择器列表的每一项都补齐 `html[data-fairy-skin="on"] .hHd-Xa_panelRow/.hHd-Xa_panelEntry` 前缀。
会话行恢复 pin 图标，插件行 pin 仍隐藏；不改工作区行 padding、不动宿主交互树。

**Live check**: 1440×900 重建后整页重载，hover 会话行 → `···`/归档/置顶三图标都可见且与行右缘贴合；
插件行 pin 全部 `display:none`。`node tools/build.mjs`、`node tools/verify.mjs` 32/32 通过。

## Round: 输入框概率性整个消失（2026-11-28）

**Symptom**: 手机/平板上偶发整块输入框不见了（截图 21:29 / 21:30 两张：hero 新会话与生成中都没有输入框和停止键），刷新才回来。

**Root cause**: `early.css` 用 `html[data-fairy-skin="on"]:not([data-fairy-ready]) [data-composer-card]{visibility:hidden !important}` 挡住未换肤的宿主 composer，而解锁只靠一次 `setTimeout(revealGate, 1200)`。实测输入框卡片在 393×850 / 1254×836 下 **4100 ms** 才挂载，1.2 s 时 DOM 里还没有 `[data-composer-card]`，门永远不开 → 整块卡片连同原生 STOP 一直 hidden。命中与否取决于设备加载快慢，所以“有概率”。

**Fix**: 门改成幂等、事件驱动——`revealGate()` 返回布尔、轮询 250/700/1500/3000/6000 ms、`MutationObserver` 监听 body childList（成功即 disconnect，30 s 兜底），翅膀挂载时直接释放；CSS 侧再加无 JS 兜底 `animation: fairy-boot-gate .01s linear 1.5s forwards`（卡片渲染后 1.5 s 必现，去掉 `!important` 让动画能覆盖），即使 1.3 MB 客户端包永远加载不出来也不会丢输入框。

**Live check**: 本机 3080 实测 phone 393×850 与 tablet 1254×836，卡片 4097/4094 ms 挂载即 visible（旧包同条件 5741 ms 靠翅膀兜住，慢一档就永远不开）；隔离页验证纯 CSS 兜底：首帧 hidden → 1.7 s visible，后挂载卡片同样 1.5 s 后 visible。`node tools/verify.mjs` 37/37（新增两条门闸断言）。

## Round: 输入框被 React 卸载（点「继续目标」必现，2026-11-29）

**Symptom**: 上个 round 的 boot gate 修完后仍复现：在中断的会话上点 goal 的「恢复目标/继续」，约 3 s 后整块输入框（含停止键）消失，刷新才回来；无 JS 报错提示给用户。

**Root cause**: 不是 CSS 隐藏，是 React **卸载**。`syncValues` 里 `placeholder.textContent = '向 Fairy 交代任务…'` 写的是宿主 React 节点 `div.uV2eYG_placeholder`——它的唯一子节点是 `span[data-slot="conversation.input.placeholder"]`。这行把宿主 slot span 直接销毁，只剩一个游离文本节点。之后 goal projection 变化触发 `conversation.composer.bar` 重渲染，React commitDeletion 对 fiber 记录的父节点 `div.uV2eYG_placeholder` 调 `removeChild(span)`，span 已不在 → `NotFoundError: The node to be removed is not a child of this node`；`SlotErrorBoundary` 捕获后把 `failed=true` 固化，渲染 `div[data-slot-error="conversation.composer.bar"]`，`div.uV2eYG_root` 整棵移除且不复位。

**证据**（本机 3080，Playwright）：崩溃前 card `y712 h124`、input `y723 h38`、goal bar `section.timeline-dock`/`div.nLMEza_dock` 均在位；点击后 +3.2 s 捕获 `removeChild` 失败（target=`span[data-slot="conversation.input.placeholder"]`，expectedParent=`div.uV2eYG_placeholder`，actualParent=detached），随后 `REMOVED div.uV2eYG_root`，26.9 s 后 `[data-slot-error]` 仍在、card 数为 0；`data-fairy-ready` 全程 `watchdog`（与 boot gate 无关）。A/B：仅 abort 皮肤请求时 placeholder 子节点为原生 `span[data-slot]`；带皮肤时子节点数为 0。修复后内层 span 存活、原生文案 `visibility:hidden`、Fairy 文案由 `::before{content:attr(data-fairy-ph)}` 绘制，容器 6 s 内只出现宿主自己的 remove/add 各 1 次，无 console 错误。

**Fix**: 一律不写宿主容器——只对 `[data-composer-placeholder]` 写 `data-fairy-ph` 属性，文案由 CSS 伪元素画；`tools/verify.mjs` 新增断言禁止该节点出现 `textContent/innerHTML/append*`。上一轮 boot gate 加固保留（它治的是另一条「卡晚挂载就永远 hidden」的路）。

**Follow-up（宿主侧，未改 DSH 安装）**: `SlotErrorBoundary` 对非组装错误不应固化 `failed`，否则任何第三方插件污染一次 DOM 就永久掉输入框。

## Round: 待办页移动端适配（2026-11-29）

**Symptom**: 360px 视口下 `.fairy-todos-page` 被 Flex 最小内容宽度撑到 525.5px；添加表单四个控件挤在一行，日期/归属/添加被裁切，主控件高度只有 34–36px，删除按钮依赖 hover。

**Fix**: 页面根节点补 `width:100%; min-width:0; box-sizing:border-box`。≤600px 时添加表单改为两行 Grid（文案+添加 / 日期+归属），筛选改为四等分，主触控目标 ≥44px、筛选/删除/项目动作 ≥44px；输入框 16px 避免 iOS 聚焦缩放，底部留安全区。≤380px 的 12px gutter 与 124/64px 窄列同时覆盖普通和 `data-fairy-compact` 分支。同步补 `aria-label`、`aria-pressed`、空内容禁用态、筛选无结果反馈，以及写失败 toast；保存失败不再清空草稿。

**Verification**: `node tools/test-todos-mobile.mjs` 以固定 home fixture 跑 360/393/412/600/900/1440 六档，页面宽度分别为 360/393/412/600/844/880，`scrollWidth==clientWidth`，手机控件无重叠、≤380 窄列生效、筛选空态可切换、失败保存保留草稿且无 pageerror；`node tools/verify.mjs` 40/40。截图：`docs/screenshots/2026-11-29-todos-phone-before.png`、`docs/screenshots/2026-11-29-todos-phone-after.png`、`docs/screenshots/2026-11-29-todos-phone-393-after.png`、`docs/screenshots/2026-11-29-todos-desktop-after.png`。

## Round: 对话顶部四按钮换行（2026-11-30）

**Symptom**: 手机对话标题栏右上角“会话面板 / 底部面板 / 更多 / 右侧栏”四个按钮变成两排，用户要求恢复一行。

**Root cause**: Fairy 的 top-toggle 规则把 `[data-dsh-bottom-toggle]` 与 `[data-sidebar-right-expand]` 全局 `position:fixed`，active 会话下它们离开 header flex 流。360px 实测底部面板与会话面板按钮同为 `x248/y14`，utilities 只剩两个 in-flow 控件（宽 64px），单行几何被破坏。

**Fix**: fixed 顶栏定位只保留给 `data-fairy-surface="hero"`；active 会话让四个按钮全部回到宿主 flex 行。≤600px 额外锁定 `flex-wrap:nowrap`、6px gap、28px 按钮命中区和 headerCorner 间距，标题继续由宿主 `min-width:0 + overflow:clip` 收缩。

**Verification**: `node tools/test-header-mobile.mjs` 跑 360/393/412/600/900/1440 六档，四按钮同一 `y14`、28×28、间距 6px、无重叠、utilities 无横向溢出；360px x 依次 214/248/282/316。另验 hero 右侧栏按钮仍为 fixed 且 top=28px；`node tools/verify.mjs` 42/42，UX 复核通过。截图：`docs/screenshots/2026-11-30-header-phone-before.jpg`、`docs/screenshots/2026-11-30-header-phone-360-after.png`、`docs/screenshots/2026-11-30-header-phone-393-after.png`、`docs/screenshots/2026-11-30-header-desktop-after.png`。

## Round: 新建待办统一弹窗与真实工作区（2026-11-30）

**Symptom**: 首页个人/项目各自保留行内输入，侧栏又有另一套添加表单；字段、校验与失败反馈不一致。项目列表来自近期会话/已有待办，空工作区不可选，默认项目还会退回“未分组”。

**Fix**: 新增唯一 `FairyTodoDialog`，通过 React Portal 覆盖全页，统一单个/批量、个人/项目、真实工作区、截止日期、200 字校验、提交状态、失败保草稿、Escape/焦点陷阱与焦点恢复。首页个人/项目、侧栏新建和分组添加全部复用它；空个人面板不渲染，统一新建入口保留。首页项目看板只显示 `0 < percent < 100` 的项目，0% 与 100% 隐藏，弹窗工作区选项仍保留全部注册工作区。宿主每次快照合并 `workspaceRegistry.list()`，项目键仍为工作区路径 basename，空工作区进入 `projects/projectsInfo`，默认项目按注册顺序回退。客户端新对话按 `workspace.project` 找 id，不再依赖存在会话。

**Verification**: `node tools/verify.mjs` 46/46；`node tools/test-home-workspaces.mjs` 8/8（含 200×200 中文 batch 的真实路由写入）；`node tools/test-todos-mobile.mjs` 覆盖六档页面与三种弹窗、首页双入口、0%/100% 隐藏、焦点恢复、保存/失败/批量及同步回归。重启 `dsh-web` 后，现有公网 GUI 的首页 API 返回 14 个真实注册工作区，弹窗选项与 API 一致，360px 无横向溢出、无 pageerror。

## Round: 待办配色、空分组与飞书双向同步（2026-11-30）

**Symptom**: 弹窗在浅色主题下输入框发灰、选中态层级不清；首页空个人面板和待办页空工作区分组造成噪音。飞书日历只推送不拉取，用户在飞书修改日期/标题后点击同步无效；多维表格还保留个人待办，形成第二套个人日历。

**Fix**: 弹窗增加明暗主题独立 surface/field/selected/submit 色板，改善输入框、日期控件、分段选中、按钮与阴影。首页仅在个人有待办时渲染个人面板，待办页仅渲染非空分组；两者都为空时保留通用新建入口。Calendar V4 在本地未变化时先读取事件并拉取日期/标题，本地变化时仍推送；同步成功后立即刷新首页数据。Bitable 改为项目待办专用，下次同步删除旧 `个人` 行，个人事项只走 Fairy 与飞书日历。

**Verification**: `node tools/verify.mjs` 47/47；`node tools/test-todos-mobile.mjs` 六档通过，空工作区不再渲染分组但弹窗仍保留选项；飞书日历拉取函数与 Bitable 项目边界有静态回归。宿主重启后真实同步：Bitable 删除 4 条旧个人行、本地 4 条个人待办保留，项目表 total=10；「同步项目表格」与「同步日历」点击后均 POST 并 GET 刷新首页。公网 390px 全局添加入口、弹窗配色与空分组隐藏验证通过，无 pageerror。

## Round: 侧栏折叠归位与首页新对话无响应（2026-11-30）

**Symptom**: 折叠符号压在左上角 Fairy 品牌图标前；首页「会话任务」里的「＋新对话」点击后没有正常进入会话。

**Root cause**: Fairy 把宿主 `logoRow` 右侧 toggle 一并改成 `position:fixed; left:12px`，覆盖了品牌图标。新对话则误调 `uiWorkspace.openWorkspace(workspaceId, true)`；当前宿主第二参是 `beforeOpen` 回调，传布尔值会抛 `TypeError`，而 Fairy 只包同步 `try/catch`，未处理异步拒绝，所以创建/复用 blank 后主面板没有切换。

**Fix**: 侧栏 toggle 完全移出 fixed 顶栏规则，恢复宿主 expanded/rail 原生布局；手机抽屉打开时隐藏会压住眼睛的 frame opener。新对话优先调用原生 `startSession(workspaceId)`，旧宿主回退 `openWorkspace(workspaceId)` 并捕获 Promise 拒绝；无工作区 id 的 legacy 项目按钮禁用并说明原因，handler 也不再静默返回。触控指针下按钮命中区 44px，负 margin 保持组头高度。

**Verification**: `node tools/verify.mjs` 47/47、`node tools/test-home-workspaces.mjs` 8/8；`node tools/test-header-mobile.mjs` 360/393/412/600/900/1440 六档通过。公网 GUI 实测 expanded toggle `x=234,y=22,w=28,h=28,position=relative`，FAIRY 文本 right=208.17、侧栏 right=280；collapsed rail toggle 36×36；360px 抽屉 opener `display:none`、drawer toggle 28×28。coarse pointer 下首页新对话 56.92×44px、`margin-block=-8px`，无横向溢出。有效工作区点击后 `surface=active`、生成 session id、唯一可见 composer、`slotErrors=0`；整页重载无 pageerror。

## Round: 占位文案重叠 + 会话与工作区槽永久消失（2026-11-30）

**Symptom**: 用户截图里输入框占位处两段中文叠在一起：Fairy 的「向 Fairy 交代任务，或输入 / 唤起命令…」压着宿主原生文案。另一条是「会话与工作区会直接消失后再也打不开」。

**Root cause (占位)**: 宿主 `DraftEditor` 在没有注册 `conversation.input.placeholder` slot 时（新对话 hero、或任何无 injector 的 composer）把原生占位当**裸文本节点**直接塞进 `[data-composer-placeholder]`。2026-11-28 为避免 React `removeChild` 崩溃改成的 `> * { visibility:hidden }` 只能命中元素子节点，文本节点仍在原位，于是与 Fairy 的 `::before{content:attr(data-fairy-ph)}` 逐像素重叠。

**Fix (占位)**: 绝不动宿主节点（保持 React slot span 存活），改在容器上写 `color: transparent !important` 让继承来的裸文本透明，`::before` 自带 `color: var(--fairy-text-3)` 重新绘制。源码 `src/client/skin.css` 唯一写入点；`tools/verify.mjs` 加断言锁住容器透明 + 伪元素自有颜色，防止只留 `> *` 规则时复发。

**Root cause (会话与工作区)**: 新入口是 `sidebar.panellist` + `main` 槽页面 `FairySessionManagerPage`（`src/client/index.js`），管理器脚本懒加载失败或页面一次渲染抛错时，宿主 `SlotErrorBoundary` 把 `failed:true` 固化、只输出 `data-slot-error` 且从不复位，入口整块消失且本次会话再打不开。

**Fix (会话与工作区)**: 在 `FairySessionManagerPage` 自己的 fiber 里加 `FairyManagerRetry` 错误边界：捕获渲染异常，渲染可点的「重试」，不把异常冒给宿主槽。加载探测和 300ms 轮询保持原样，脚本晚到仍会自愈。`tools/verify.mjs` 新增断言锁住边界与重试路径。

**Verification**: `node tools/verify.mjs` 50/50、`node tools/test-restore-policy.mjs` ok、`node --test tools/test-home-workspaces.mjs tools/test-restore-policy.mjs` 10/10，`node tools/build.mjs` 通过。本机 3080 实测：占位容器 computed `color:rgba(0,0,0,0)`、`::before.content` 为 Fairy 文案、`slotErrors=[]`，不再双影；点「会话与工作区」导航后 main 槽渲染 204 个会话、`slotErrors=[]`、无 pageerror。

## Round: 会话任务看板只看得到当前工作区、长期不更新（2026-11-30）

**Symptom**: 用户「用了很久、开了很多对话」，首页「会话任务」始终只有 fairy-skin 一个分组，条目不随新对话变化。

**Root cause**: 宿主侧 `lib/home.js` 的扫描只请求 `['timeline','title']` 两个投影，而 `sessionProjections.snapshot()` 只计算传入的 key；随后用 `values.sessionListMetadata.lastPromptAt` 判定「没有任务树的近期会话」，该值恒为 `undefined`，整条 loose 分支是死代码。于是板上只剩「记过 Timeline 任务树且 7 天内有更新」的会话，又因全局配额（8+8）按时间排序，被当前最常用的工作区吃满 → 只剩 fairy-skin。实测：本机 1368 个投影缓存里 1368 个带 `sessionListMetadata`，只有 232 个带 `timeline`，而看板只出 3 行。

**Fix**: ① 投影 key 增加 `sessionListMetadata`，让没有任务树的对话也以「无进度条」形态上榜（`baseStatus='active'`、`baseProgress=null`，客户端显示「—」而不是 0%）；② 近期判定改用 `max(任务树最后更新, lastPromptAt)`，不再以 `createdAt` 30 天为准（旧的 180 天/365 天只用来限制投影读取量）；③ 配额从全局改成**每工作区 4 条 + 总量 36**，忙的工作区不会再挤掉其它工作区。离线回放真实投影缓存：修复前 3 行/1 个工作区，修复后 28 行/10 个工作区。

**Verification**: `node tools/verify.mjs` 50/50；`node --test tools/test-home-workspaces.mjs` 13/13（新增 4 条：无任务树会话上榜、忙工作区限额、过期/空白会话不上榜、有树会话保留测量结果）。宿主侧改动需重启 dsh-web 生效；客户端 `lib/client.js` 需整页重载。

## Round: 设置页开关大扫除（2026-12-01）

**Symptom**: 设置页一屏放不下：总开关 + 特效 4 项 + 待办 4 项 + 外观 6 项 + 地图 6 项，其中「显示会话任务」点了没反应，「显示进度」是死配置。

**Root cause**: 每个装饰项都先加了一个布尔开关、再配一个文案字段（品牌副标题 / Hero / 入口 / 动作条共 4 组）；首页三个面板各一个开关、外加一个没人读的 `showProgress`；地图两家 Key 同时常驻；`showSessions` 从未被渲染逻辑消费。

**Fix**: ① 文案即开关——`brandSubText`/`heroTitle*`/`heroSub`/`footerLabel` 清空即隐藏，`applyFairySettings` 写 `data-fairy-brandsub`/`herot`/`heros`/`footer`；旧 `brandSub/heroCopy/footerEntry/actionBar` 由 `migrateFairySettings` 一次性迁移并从 `SETTINGS_SPEC` 移除（动作条改为跟随已装插件，始终显示）。② 背景网格 + 颗粒合并成「背景质感」四选一（`setBackdrop`）。③ 首页三个面板合并成一行 chips，`showSessions` 现在真的门控会话列，单列时用 `.fairy-home-grid.single`；`showProgress` 从 `DEFAULT_PREFS` 与响应中删除（`normalizePrefs` 只回传已知字段）。④ 默认项目改成下拉。⑤ 地图只显示当前数据源的 Key，清除按钮按数据源发送 `clearAmapKey`/`clearTencentKey`，超时/QPS 收进「高级」。

**Verification**: `node tools/verify.mjs` 53/53（新增 “Settings stay slim” 锁住四个开关不得回归、`data-fairy-actions` 不得复活、`showSessions` 必须门控）；`node tools/test-settings.mjs`、`test-home-workspaces.mjs`、`test-todos-mobile.mjs`、`test-restore-policy.mjs` 全绿。浏览器实测：颗粒 → `data-fairy-grid=off / grain=on`；清空品牌副标题 → `data-fairy-brandsub=off` 且 `display:none`，恢复默认复原；关闭会话任务 → 左列与面板卸载、grid 变 single；数据源切腾讯 → 只剩腾讯 Key 与「清除腾讯 Key」。桌面 10 行、6 个分区 + 4 个折叠区；360–390px 下 chips 换行不溢出。


## Round: 已读过的对话永远留在首页（2026-12-01）

**Symptom**: 首页「会话任务」27 条、`已完成 0`；几天前点开过的对话一条不落，只在 7 天窗口过期后才消失。

**Root cause**: ① `applyView` 只在 `status === 'done'` 时读 `seen`，而板上没有一条 done（任务树没收尾就永远 active）；② 21/28 条根本没有 `seen` 记录（只有主视区进入才写）；③ 版本号取 `max(lastPrompt, 所有 task.updatedAt)`，任务树内部写一笔就把已读行顶回未读（实测 `完整的重新设计流程和架构` 读于 20:08、22:57 被任务更新推了 168 分钟复活）；④ 无树会话没有淘汰通道。

**Fix**: 会话版本改为**日志文件 `{mtime, size}`**（`lib/list-accel.js` 的 header stat 顺手记录，`logVersionOf` 导出给 `lib/home.js`），已读游标存 `read[id]`；上板条件 = 未读 ∪ running，删除 done 分支、2 天淘汰、`finished`/`showDone` 三段补丁。客户端头部改「N 条未读 · M 个工作区」，`✓` 与「已读全部」都写游标，候选唯一时直接进会话（每页一次）。

**Follow-up**: `readGenerationHeader` 返回的是 `{ header, formatStatus }` 而不是裸 header，第一版取 `value.id` 恒为 undefined，版本表一直是空的；`rememberLogVersion` 改为取 `value.header || value`。另外冷行若因持久层 memo 未重新 stat，`size` 未知，`logIsNewer` 改为「size 未知只比 mtime」，避免把这类会话永久钉成已读。一次热重载后实测：在跑的会话带上真实 `{ms, size: 869439}`，冷行保留 `{ms}`。

**Verification**: `node tools/verify.mjs` 51/51；`node --test tools/test-home-workspaces.mjs` 14/14（新增迁移与压缩不误判两条）。真实数据回放：迁移后 28 → 0 行，模拟新输出 → 1 行 `unread=true`；线上 `/fairy-skin/home` 热重载后返回 `unread/log` 字段，迁移把 `home.json` 写成 `schema=2`、27 条游标。

**Incident（必须记住）**: 迁移测试最初没包 `withTempHome`，而迁移写盘在 `composeSnapshot` 里 → 跑测试把真实 `~/.dsh/storages/fairy-skin/home.json` 覆盖成测试夹具（个人/项目待办全丢）。已从 `backups/dsh-nightly/20261130-040023` 还原；写盘已移进 `snapshot(ctx)` 请求路径，`composeSnapshot` 变成纯函数，测试再跑校验 md5 不变。
