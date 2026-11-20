# Fairy skin — consolidated requirements and status

Source: user thread 2026-11-13 18:19 + follow-ups (18:21, 18:43, 18:55, 18:58, 19:01).
Status is the current implementation state; "verify" means the code exists but the live check is still open.

## Composer / model / thinking

1. **Mode visible in an ongoing conversation** (new conversation already works).
   - Skin: mode label reads the visible `.cubgiG_seat`/label, falls back to the last known mode, and persists it.
   - Status: desktop + mobile chips now use the resolved/cached mode; ongoing session checked.
2. **Model row opens model selection directly, with no effort-page flash.**
   - Skin: custom modelDirectories popover; the native effort menu is never opened from this row (no 900 ms hide guard — that guard was retired with the menu anchor rewrite).
   - Status: custom modelDirectories popover implemented; no native effort page/flash.
3. **Thinking slider: use the reference size-control slider; equal bands; smooth snap.**
   - Skin: 14px track, gradient fill, 20px coloured sphere, two band dividers, three snap centres, snap animation only on release.
   - Status: 0/50/100 at the true track ends, sphere/equal spacing tested.
4. **Full DSH feature/slot audit, including the IM source icon before messages.**
   - Status: IM channel pseudo-element icon fixed (skin-wide pseudo reset removed); subagent final matrix pending.
5. **Context progress = reference red dot + waveform pill.**
   - Skin: red dot inside the pill, white bars, dark pill in dark theme, white pill + dark bars in light.
   - Status: dot inside a white (light) / dark (dark) pill, 24 bars; click opens context popover with 压缩上下文.
6. **Audit the light theme; no weird white/black slabs.**
   - Skin: light context pill, soft light slider, no forced dark theme.
   - Status: light pill + soft slider; host theme only; desktop/phone screenshots clean.
7. **Theme follows General Settings; no separate skin theme switch.**
   - Skin: separate theme setting removed; `data-fairy-theme` follows the host dark/light mode.
   - Status: done; host light mode shows light skin.
8. **Settings persist locally.**
   - Skin: the host owns the settings (`~/.dsh/storages/fairy-skin/settings.json`, read/written through `/fairy-skin/settings`); localStorage `dsh-fairy-settings` is only the first-paint mirror. `dsh-fairy-skin=off` stays per-browser on purpose — it means “this browser wants stock DSH”.
   - Status: done; clearing site data now re-hydrates the same settings from the host, and a second browser/device sees them too.

## Phone

9. **Thinking depth has its own dropdown; remove the think tab.** Phone row: model button / think-depth button / command / upload, all same pill style; think popover writes native effort.
10. **Model selection must not exceed its container.** Custom model popover width is min(340px, 100vw-16px); verified 340 at 390.
11. **Workspace/mode/permission font +1; model option spacing larger.** Chips 11px/28px, model menu rows min-height 36px.
12. **Second row = model · thinking · command · upload; no MODEL label.** Four uniform controls; upload filechooser, command opens the native 指令 menu, model opens custom picker.
13. **Settings like the original: horizontal swipe between sections + back/exit.** Manual pointer-drag handler bound; simulated touch drag moved scrollLeft 0→328; back arrow present.
14. **Bottom layout: upload/memory no overlap; send and skill on the same row; phone right drawer X aligned with text and swipe/spacing corrected.** Phone FAB hidden, send/MCP same 32px baseline, memory labeled.
    - Implemented: native add hidden on phone, custom upload in row 2; left/right plugin slots and send share a 44px baseline and 32px circles.
    - Upload opens the real file picker (filechooser verified); right drawer X alignment pending audit.
15. **PC attachment preview above the input, not on the workspace row.** Slot display:block; rect y670 above card top 737; verified.

## Cross-cutting

16. **Do not reintroduce old bugs; calculate container/component widths.**
    - Regression checklist: docs/REGRESSION.md. Width checks: context pill `box-sizing:border-box`; model row `min-width:0`; send/plugin 32px; settings panel original behavior.
17. **Sidebar workspace/session text lighter in light theme.** Light text-3 darkened to #5d7385 (contrast improved).
18. **IM source icon / other plugin registrations remain visible.** IM `::before` logo verified present after removing the blanket sidebar pseudo reset.

## Sidebar / composer follow-ups (2026-11-20)

19. **Delete the sidebar plugin popover page.**
    - The 「插件」 heading interception + `.fairy-plugin-pop` card are gone; the heading keeps its
      native behaviour. Visibility toggles stay in Fairy settings → 插件.
    - Status: done (0.3.12).
20. **The command chip must never hide an existing draft.**
    - Both the desktop wing chip and the phone `/` chip click the native `button.uV2eYG_add`
      (`toggleCommandMenu`), which anchors the command menu at the caret and keeps the text.
      `/` is written only when the composer is empty (hero fallback). Verified live: `hello world`
      survived a chip click and the native menu opened.
    - Status: done (0.3.12).
21. **Workspace sidebar view persists across devices.**
    - Host `storages/fairy-skin/workspace-view.json` + `/fairy-skin/workspace-view` route; an
      inline `<head>` script seeds `dsh.workspace.view.v5` before the native store hydrates;
      the client mirrors every store write back (same-origin guard, shape/size limits).
    - Status: done (0.3.12); route-level test green. Live cross-device check needs one host
      plugin reload/restart (the 3080 process serves the old host half until then).

22. **Compact column on a tablet: send button at the card edge.**
    - With the right sidebar open the chat column drops under 720px and the phone composition
      takes over; the tablet send proxy and its 232px wing offset are disabled, the native primary
      is re-shown inline and sits at the card's bottom-right. phone ≤600 and desktop unchanged.
    - Status: done (0.3.13); 1254×836 coarse-pointer reproduction with the right sidebar open.
24. **One master switch: plugin-off closes everything, everywhere.**
    - A single host-persisted `enabled` setting (Settings → Fairy → 总开关) replaces the two
      independent off switches. Off = stock DSH on the first frame on every device: no early.css,
      no view seed, no slots, no observers, no manager prefetch, no view sync. Only a minimal
      re-enable card remains in native Settings. `?fairy=on|off` is a per-tab debug override only.
    - Status: done (0.3.14); route-level + browser verified off/on/re-enable on two contexts.

## Verification matrix

| Surface | Desktop 1440 | Phone 390 | Tablet 1524 |
| --- | --- | --- | --- |
| Mode label ongoing | required | required | required |
| Model menu direct | required | required | required |
| Think slider equal bands | required | custom popover | required |
| Context pill containment | required | n/a (wings hidden) | required |
| Settings original nav/back | required | required | required |
| Upload/memory/send row | required | required | required |
| Light theme | required | required | required |
| IM/source icon | required | required | required |

## 状态与历史决策索引

上面 §1–18 是现行需求；下表把历次 follow-up 压成一行一条，历史原文见
`backups/20261118-144800-doc-probe-cleanup/docs/REQUIREMENTS.md`。

| 日期 | 版本 | 决策 / 交付 | 状态 |
| --- | --- | --- | --- |
| 11-13 | — | 模式可见、模型直开、思考滑杆、上下文波形、亮色、主题跟随宿主、设置持久化 | 已落地，逐条见 §1–8 |
| 11-13 | — | 手机四控件第二排、设置横向滑动、上传/记忆/发送不重叠 | 已落地，见 §9–15 |
| 11-16 | 0.2.32–0.2.36 | 手机两排共用 token 配方；平板高度手柄；插件列表紧凑单列；左宽手柄镜像 | 已落地，硬约定见 MAINTENANCE §1 |
| 11-16 | 0.2.37 | PC 三行等宽均分；窄桌面权限按钮 | 已落地，回归行见 REGRESSION §1 |
| 11-17 | 0.3.2 | token / compact / vendor 单一真源 | 已落地，见 MAINTENANCE §1–3 |
| 11-17 | 0.3.6–0.3.9 | perm chip 宽高配色对齐；暂停/恢复态；P1/P2 收尾 | 已落地，见 REGRESSION 索引 |
| 11-18 | 0.3.9 | 工作区树层级恢复；插件入口 `make` 作用域 bug；设置页开关三元写反 | 已修复 |
| 11-18 | 0.3.10 | 定时条变浅、附件/命令拆分、按钮尺寸对齐第一行 | 已落地，见 REGRESSION A/B |
| 11-18 | 0.3.11 | 模型选择右侧团队按键（镜像原生 model options 的 agent-team 参数） | 已落地，见 REGRESSION C |
| 11-20 | 0.3.12 | 删除侧栏插件弹层；命令键改走原生 `+`（保草稿）；工作区视图跨设备同步；boot 观察器/预取降载 | 已落地，见 REGRESSION E |
| 11-20 | 0.3.13 | Compact 平板列发送键归位（原生 primary 右下、代理退场） | 已落地，见 REGRESSION F |
| 11-21 | 0.3.14 | 两配置统一为宿主持久化总开关（关=全设备原生，可一键开回） | 已落地，见 REGRESSION G |

原 Open items（1/2/3/5/6/13/14/17 的 live 验收、4/18 的子代理审计）已在 11-16 至 11-18 各轮
逐项核过，结论并入 [REGRESSION.md](REGRESSION.md) 的防复发硬约束，不再单列待办。
