window.__ModuleLoader__.load({
  id: 'dsh-fairy-skin',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    // ── Fairy v3 skin ──────────────────────────────────────────────────────
    // Presentation-only client plugin: tokens, shell chrome, sidebar brand,
    // hero eye, three-wing composer dock and motion. It never rewrites the
    // native interaction tree; decorated rows delegate to the official
    // controls by overlaying them, and every change is removed on dispose.
    //
    // The composer is skinned by CSS keyed on the host's `[data-composer-card]`
    // (not on an attribute this plugin adds later), and the wings are mounted
    // from a MutationObserver callback, i.e. before the browser paints the
    // freshly mounted native composer. A route switch therefore never shows
    // the stock DSH composer first. Everything that measures or copies values
    // is deferred to one rAF pass and only writes when a value changed.
    const React = require('react');
    const h = React.createElement;
    const ROOT = document.documentElement;
    const COMPOSER_ATTR = 'data-fairy-composer';
    const HERO_COPY = {
      titleA: '世界全剧终，',
      titleB: '欢迎来到新艾利都',
      titleC: '。',
      sub: '至少，不要「独自」进入空洞。',
      placeholder: '向 Fairy 交代任务，或输入 / 唤起命令…',
    };
    const BRAND_SUB = 'Ⅲ型总序式集成泛用人工智能';

    // Injected by tools/build.mjs from package.json; shown in the settings
    // header so a stale/cached bundle is obvious at a glance.
    const FAIRY_VERSION = '0.3.15';
    const SETTINGS_KEY = 'dsh-fairy-settings';
    // hiddenPlugins is persisted by label, but the host GUI ships both zh and
    // en labels. Map the two fixed headings onto stable ids so a locale switch
    // cannot strand an unremovable ghost key (e.g. 「更多」 while GUI shows More).
    const FIXED_LABEL_KEYS = {
      '插件': '__plugins__', 'Plugins': '__plugins__', 'Plugin': '__plugins__',
      '更多': '__more__', 'More': '__more__',
    };
    const pluginKey = (label) => FIXED_LABEL_KEYS[label] || label;
    // Old builds wrote raw labels (incl. zh ones) into hiddenPlugins. Once
    // normalized, such a stale zh key pops up as a ghost toggle in an en GUI.
    // Drop raw fixed-label keys on load; stable `__*` keys are kept.
    const sanitizeHidden = (arr) => Array.isArray(arr)
      ? arr.filter((v) => typeof v === 'string' && !(v in FIXED_LABEL_KEYS)) : [];
    const DEFAULT_SETTINGS = {
      // Master switch, default ON. Host-persisted; when off every device paints
      // stock DSH and the client mounts only the re-enable card.
      enabled: true,
      motion: 'auto', eye: true, wave: true, grain: true,
      brandSub: true, heroCopy: true, grid: true, footerEntry: true, actionBar: true, hiddenPlugins: [],
      // Conversation column width: three presets in Fairy settings; dragging
      // an edge grip stores 'custom' plus the exact width.
      chatWidth: 'standard',
      brandSubText: BRAND_SUB, heroTitleA: HERO_COPY.titleA, heroTitleB: HERO_COPY.titleB, heroTitleC: HERO_COPY.titleC,
      heroSub: HERO_COPY.sub, placeholder: HERO_COPY.placeholder, footerLabel: '会话与工作区',
    };
    const readFairySettings = () => {
      try {
        const parsed = { ...DEFAULT_SETTINGS, ...(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || '{}') || {}) };
        // Drop legacy raw-label keys (e.g. 「更多」) that would otherwise
        // become ghost toggles once labels are normalized to stable ids.
        parsed.hiddenPlugins = sanitizeHidden(parsed.hiddenPlugins);
        return parsed;
      } catch (error) {
        return { ...DEFAULT_SETTINGS };
      }
    };
    let fairySettings = readFairySettings();
    // Host-side persistence ────────────────────────────────────────────────
    // localStorage alone meant every browser, every device and every cleared
    // site-data start over from the defaults. The host stores the same object
    // under ~/.dsh/storages/fairy-skin/settings.json; localStorage becomes a
    // first-paint cache. Keys written locally but not yet confirmed by the
    // host stay authoritative, so a failed POST cannot silently revert a
    // toggle the user just flipped.
    const SETTINGS_ENDPOINT = '/fairy-skin/settings';
    const dirtyKeys = new Set();
    let hostSettingsRev = '';
    let hostSyncState = 'idle';
    let hostWriteTimer = 0;
    let pendingHostPatch = {};
    const publishHostSync = () => {
      try { window.dispatchEvent(new Event('fairy-host-sync')); } catch (error) { /* ignore */ }
    };
    const mergeHostSettings = (remote) => {
      if (!remote || typeof remote !== 'object') return;
      const merged = { ...fairySettings };
      for (const [key, value] of Object.entries(remote)) {
        if (dirtyKeys.has(key)) continue;
        merged[key] = key === 'hiddenPlugins' ? sanitizeHidden(value) : value;
      }
      fairySettings = merged;
      try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(fairySettings)); } catch (error) { /* ignore */ }
      applyFairySettings(fairySettings);
      // Chat width lives in its own settings field now; drop the old key so a
      // stale pixel value cannot outvote the host on the next reload.
      try { if (Number.isFinite(fairySettings.chatWidthPx)) window.localStorage.removeItem('dsh-fairy-chat-width'); } catch (error) { /* ignore */ }
      try { window.dispatchEvent(new Event('fairy-settings-change')); } catch (error) { /* ignore */ }
    };
    const flushHostPatch = () => {
      hostWriteTimer = 0;
      const body = pendingHostPatch;
      pendingHostPatch = {};
      const keys = Object.keys(body);
      if (!keys.length) return;
      hostSyncState = 'saving';
      publishHostSync();
      let request;
      try {
        request = window.fetch(SETTINGS_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          keepalive: true,
          body: JSON.stringify(body),
        });
      } catch (error) {
        hostSyncState = 'local';
        publishHostSync();
        return;
      }
      request
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          if (!data || !data.settings) {
            hostSyncState = 'local';
            publishHostSync();
            return;
          }
          for (const key of keys) dirtyKeys.delete(key);
          hostSettingsRev = data.rev || '';
          hostSyncState = 'synced';
          publishHostSync();
        })
        .catch(() => {
          hostSyncState = 'local';
          publishHostSync();
        });
    };
    const queueHostPatch = (patch) => {
      for (const key of Object.keys(patch)) dirtyKeys.add(key);
      pendingHostPatch = { ...pendingHostPatch, ...patch };
      if (hostWriteTimer) return;
      hostWriteTimer = window.setTimeout(flushHostPatch, 250);
    };
    const hydrateSettingsFromHost = () => {
      let request;
      try {
        request = window.fetch(SETTINGS_ENDPOINT, { credentials: 'same-origin', cache: 'no-store' });
      } catch (error) {
        hostSyncState = 'local';
        publishHostSync();
        return;
      }
      request
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          if (!data || !data.settings) {
            hostSyncState = 'local';
            publishHostSync();
            return;
          }
          hostSettingsRev = data.rev || '';
          hostSyncState = 'synced';
          mergeHostSettings(data.settings);
          publishHostSync();
        })
        .catch(() => {
          hostSyncState = 'local';
          publishHostSync();
        });
    };
    const setAttributeIf = (node, name, value) => {
      if (node && node.getAttribute(name) !== value) node.setAttribute(name, value);
    };
    // DOM builder shared by apply(ctx) and the module-level Settings card.
    // It used to live only inside apply(ctx), so module-level callers threw
    // `make is not defined`.
    const make = (tag, cls, attrs) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (attrs) for (const key of Object.keys(attrs)) node.setAttribute(key, attrs[key]);
      return node;
    };
    const readHidden = () => new Set(sanitizeHidden(fairySettings.hiddenPlugins).map(pluginKey));
    // Sidebar panel rows carry a stable aria-label (native SidebarRoot sets
    // aria-label from the same `label` it renders). Match on that first, with
    // textContent as fallback. The two fixed entries are identified by
    // structure (panellist slot / aria-haspopup=menu) before falling back to
    // both zh and en labels — the host ships `Plugins`/`More` in an EN GUI,
    // which the old hardcoded `插件`/`更多` silently misclassified.
    const PANEL_ROWS = '.hHd-Xa_panelRow, .hHd-Xa_panelTitle';
    const panelLabel = (el) => {
      const aria = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (aria) return aria;
      return (el.textContent || '').replace(/\s+/g, ' ').trim();
    };
    const fixedLabelSet = new Set(['插件', 'Plugins', 'Plugin', '更多', 'More']);
    const panelRows = () => [...document.querySelectorAll(PANEL_ROWS)];
    const panelLabels = () => [...new Set(panelRows().map(panelLabel).filter(Boolean))];
    const isFixedLabel = (label) => fixedLabelSet.has(label);
    const applyPluginVisibility = () => {
      const hidden = readHidden();
      panelRows().forEach((row) => {
        const label = panelLabel(row);
        const value = hidden.has(pluginKey(label)) ? '1' : '0';
        setAttributeIf(row, 'data-fairy-plugin-hidden', value);
        if (row.classList.contains('hHd-Xa_panelTitle')) {
          const entry = row.closest('.hHd-Xa_panelEntry');
          if (entry) {
            setAttributeIf(entry, 'data-fairy-plugin-hidden', value);
            // A real plugin entry always carries the native unpin control;
            // the 「Plugins」 group heading does not. Do NOT key off the
            // `sidebar.panellist` slot — every plugin glyph uses that slot,
            // which used to mark all seven entries as fixed and hijack clicks.
            const isGroupHeading = !entry.querySelector('.hHd-Xa_panelUnpin')
              && !entry.querySelector('[aria-haspopup="menu"]');
            if (isGroupHeading || isFixedLabel(label)) setAttributeIf(entry, 'data-fairy-plugin-fixed', '1');
            else entry.removeAttribute('data-fairy-plugin-fixed');
          }
        }
      });
    };
    const applyFairySettings = (settings) => {
      ROOT.setAttribute('data-fairy-motion', settings.motion);
      ROOT.setAttribute('data-fairy-eye', settings.eye ? 'on' : 'off');
      ROOT.setAttribute('data-fairy-wave', settings.wave ? 'on' : 'off');
      ROOT.setAttribute('data-fairy-grain', settings.grain ? 'on' : 'off');
      ROOT.setAttribute('data-fairy-brandsub', settings.brandSub === false ? 'off' : 'on');
      ROOT.setAttribute('data-fairy-herocopy', settings.heroCopy === false ? 'off' : 'on');
      ROOT.setAttribute('data-fairy-grid', settings.grid === false ? 'off' : 'on');
      ROOT.setAttribute('data-fairy-footer', settings.footerEntry === false ? 'off' : 'on');
      ROOT.setAttribute('data-fairy-actions', settings.actionBar === false ? 'off' : 'on');
      applyPluginVisibility();
    };
    const writeFairySettings = (patch) => {
      fairySettings = { ...fairySettings, ...patch };
      try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(fairySettings)); } catch (error) { /* ignore */ }
      applyFairySettings(fairySettings);
      queueHostPatch(patch);
      try { window.dispatchEvent(new Event('fairy-settings-change')); } catch (error) { /* ignore */ }
      return fairySettings;
    };

    function FairyFooterAction() {
      return h('button', {
        type: 'button',
        className: 'fairy-footer-action',
        title: '会话与工作区',
        onClick: () => {
          const open = () => window.setTimeout(() => {
            const trigger = document.querySelector('.sm-footerBtn, .sm-footerBtn-wide');
            if (trigger) trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
          }, 0);
          const ensure = window.__fairyEnsureSessionManager;
          if (typeof ensure === 'function') ensure().then(open);
          else open();
        },
      },
        h('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
          h('rect', { x: 2.2, y: 2.6, width: 5, height: 5, rx: 1 }),
          h('rect', { x: 8.8, y: 2.6, width: 5, height: 5, rx: 1 }),
          h('rect', { x: 2.2, y: 9, width: 5, height: 4.4, rx: 1 }),
          h('rect', { x: 8.8, y: 9, width: 5, height: 4.4, rx: 1 })),
        h('span', null, '会话与工作区'));
    }

    const KNOWN_PLUGINS_KEY = 'dsh-fairy-known-plugins';
    const rememberPluginRows = () => {
      const seen = panelRows().map(panelLabel).filter(Boolean);
      if (!seen.length) return;
      try {
        const known = new Set(JSON.parse(localStorage.getItem(KNOWN_PLUGINS_KEY) || '[]'));
        const before = known.size;
        seen.forEach((label) => known.add(label));
        if (known.size !== before) localStorage.setItem(KNOWN_PLUGINS_KEY, JSON.stringify([...known]));
      } catch (error) { /* ignore */ }
    };
    // The settings list must mirror what is actually registered in the left
    // sidebar RIGHT NOW. The old `seen ∪ known` union kept every label ever
    // observed, so uninstalled plugins and zh/en aliases became ghost rows
    // whose toggles did nothing. `known` is retained only as a first-paint
    // hint (before the sidebar mounts); live DOM always wins thereafter.
    const readPluginRows = () => {
      const seen = panelRows().map(panelLabel).filter(Boolean);
      if (seen.length) {
        rememberPluginRows();
        return [...new Set(seen)];
      }
      let known = [];
      try { known = JSON.parse(localStorage.getItem(KNOWN_PLUGINS_KEY) || '[]'); } catch (error) { /* ignore */ }
      return Array.isArray(known) ? [...new Set(known.filter(Boolean))] : [];
    };

    function FairyPluginVisibility(props) {
      const [rows, setRows] = React.useState(() => readPluginRows());
      React.useEffect(() => {
        const refresh = () => {
          const next = readPluginRows();
          setRows((prev) => (prev.join('|') === next.join('|') ? prev : next));
        };
        const observer = new MutationObserver(refresh);
        observer.observe(document.body, { childList: true, subtree: true });
        return () => { observer.disconnect(); };
      }, []);
      // All rows are controllable, including the fixed 「插件」 heading and 「更多」.
      // Only the five real plugin rows count toward the plugin number.
      const allRows = [...new Set(rows.filter(Boolean))];
      const fixedRows = allRows.filter(isFixedLabel);
      const actualPlugins = allRows.filter((label) => !isFixedLabel(label));
      const hidden = new Set(sanitizeHidden(props.state.hiddenPlugins).map(pluginKey));
      const renderToggle = (label) => {
        const key = pluginKey(label);
        const on = !hidden.has(key);
        return h('div', { className: 'fairy-set-plugin-row', key },
          h('span', { className: 'fairy-set-plugin-name', title: label }, label),
          h('button', {
            type: 'button',
            className: 'fairy-set-toggle',
            'data-on': on ? 'true' : 'false',
            // `on` means currently visible. Clicking a visible row must HIDE
            // it (add key to hidden); clicking a hidden row must SHOW it
            // (remove key). The 0.3.9 refactor inverted these two branches,
            // making every settings toggle a no-op while the popover (which
            // tests hidden.has directly) kept working.
            onClick: () => props.update({ hiddenPlugins: on
              ? [...hidden, key]
              : [...hidden].filter((item) => item !== key) }),
          }, on ? '开' : '关'));
      };
      if (!allRows.length) return null;
      return h('div', { className: 'fairy-set-group' },
        h('div', { className: 'fairy-set-group-title' }, '已注册插件 · ' + actualPlugins.length),
        h('div', { className: 'fairy-set-texthint' }, '「插件」是固定分组标题；固定入口也会列在下方，同样可显示/隐藏。'),
        ...actualPlugins.map(renderToggle),
        fixedRows.length ? h('div', { className: 'fairy-set-group-title', style: { marginTop: '10px' } }, '固定入口') : null,
        ...fixedRows.map(renderToggle),
        h('button', {
          type: 'button',
          className: 'fairy-set-reset fairy-set-showall',
          onClick: () => props.update({ hiddenPlugins: [] }),
        }, '全部显示'));
    }

    // Shown only when the master switch is off. It lives in the native settings
    // panel (host styles, no Fairy sheet loaded) and is the single way back on.
    function FairyDisabledCard() {
      const [busy, setBusy] = React.useState(false);
      const enable = () => {
        if (busy) return;
        setBusy(true);
        writeFairySettings({ enabled: true });
        // Head assets (stylesheet + marker) are decided server-side per request,
        // so a reload is required for them to come back. The POST is keepalive.
        window.setTimeout(() => { try { window.location.reload(); } catch (error) { /* ignore */ } }, 400);
      };
      // Inline styles on purpose: when the switch is off the host does NOT
      // inject early.css, so this card can only rely on its own styling.
      const card = { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '8px' };
      const title = { margin: 0, fontSize: '15px', fontWeight: 600 };
      const copy = { margin: 0, fontSize: '12px', opacity: .75, lineHeight: 1.5 };
      const btn = {
        alignSelf: 'flex-start', marginTop: 2, padding: '7px 14px', cursor: busy ? 'default' : 'pointer',
        border: '1px solid rgba(90,208,255,.5)', borderRadius: '8px',
        background: 'rgba(90,208,255,.14)', color: 'inherit', fontSize: '13px',
      };
      return h('div', { className: 'fairy-disabled-card', style: card },
        h('h3', { style: title }, 'Fairy 皮肤'),
        h('p', { style: copy }, '皮肤总开关已关闭，所有设备均显示原生界面。'),
        h('button', { type: 'button', style: btn, disabled: busy, onClick: enable },
          busy ? '正在启用…' : '启用皮肤'));
    }

    function FairySettingsCard() {
      const [state, setState] = React.useState(() => readFairySettings());
      const [sync, setSync] = React.useState(() => hostSyncState);
      const update = (patch) => setState(writeFairySettings(patch));
      // The card mirrors the live store instead of its own snapshot: a host
      // hydrate that lands after this pane opened must update the visible
      // toggles, and a failed host write has to be visible, not implied.
      React.useEffect(() => {
        const refresh = () => { setState({ ...fairySettings }); setSync(hostSyncState); };
        window.addEventListener('fairy-settings-change', refresh);
        window.addEventListener('fairy-host-sync', refresh);
        refresh();
        return () => {
          window.removeEventListener('fairy-settings-change', refresh);
          window.removeEventListener('fairy-host-sync', refresh);
        };
      }, []);
      const segment = (value, label) => h('button', {
        type: 'button',
        className: 'fairy-set-seg-btn',
        'data-on': state.motion === value ? 'true' : 'false',
        onClick: () => update({ motion: value }),
      }, label);
      const widthSegment = (value, label) => h('button', {
        type: 'button',
        className: 'fairy-set-seg-btn',
        'data-on': (state.chatWidth || 'standard') === value ? 'true' : 'false',
        onClick: () => update({ chatWidth: value }),
      }, label);
      const toggle = (key) => h('button', {
        type: 'button',
        className: 'fairy-set-toggle',
        'data-on': state[key] ? 'true' : 'false',
        onClick: () => update({ [key]: !state[key] }),
      }, state[key] ? '开' : '关');
      const textRow = (key, label, hint, fallback) => h('label', { className: 'fairy-set-textrow' },
        h('span', { className: 'fairy-set-textlabel' }, label),
        h('input', {
          className: 'fairy-set-input',
          value: state[key] ?? fallback,
          placeholder: fallback,
          spellCheck: false,
          onChange: (event) => update({ [key]: event.target.value }),
        }),
        hint ? h('span', { className: 'fairy-set-texthint' }, hint) : null);
      // One page, most-used first. A tab bar forced a click before every
      // setting family and each pane held only 3-5 rows, so the section
      // order now mirrors how often each group is touched: effects, look,
      // plugins, then the advanced copy overrides behind a disclosure.
      const row = (key, title, hint) => h('div', { className: 'fairy-set-row' },
        h('div', { className: 'fairy-set-copy' }, h('b', null, title), h('span', null, hint)),
        toggle(key));
      const section = (id, title, hint, children) => h('div', { className: 'fairy-set-sect', 'data-sect': id },
        h('div', { className: 'fairy-set-sect-head' },
          h('span', { className: 'fairy-set-sect-title' }, title),
          hint ? h('span', { className: 'fairy-set-sect-hint' }, hint) : null),
        ...children);
      // Use the same live-row count as the expanded section; the old known[]
      // length disagreed with 「已注册插件 · N」 after a locale switch or an
      // uninstall, making the summary and the list show different numbers.
      const pluginCount = [...new Set(panelLabels().filter((label) => !isFixedLabel(label)))].length;
      return h('div', { className: 'fairy-settings' },
        h('div', { className: 'fairy-set-head' },
          h('span', { className: 'fairy-set-title' }, 'Fairy v3 皮肤'),
          h('span', { className: 'fairy-set-ver' }, 'v' + FAIRY_VERSION + ' · client')),
        section('master', '总开关', '关闭后所有设备都回到原生界面', [
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '皮肤总开关'),
              h('span', null, '保存在本机 DSH，所有设备同步生效；关闭后只在设置里保留一个「启用皮肤」入口，随时可以开回来。')),
            h('button', {
              type: 'button',
              className: 'fairy-set-toggle',
              'data-on': 'true',
              onClick: () => {
                writeFairySettings({ enabled: false });
                window.setTimeout(() => { try { window.location.reload(); } catch (error) { /* ignore */ } }, 400);
              },
            }, '开')),
        ]),
        section('fx', '特效', '最常用', [
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '特效档位'),
              h('span', null, '低特效只保留静态界面，打开更快、更省电；高特效开启眼睑、频谱、极光与过渡动画。')),
            h('div', { className: 'fairy-set-seg' },
              segment('auto', '自动'), segment('full', '高特效'), segment('low', '低特效'))),
          row('eye', '眼徽动画', '眨眼、闭眼、半睑、瞟视与呼吸；低特效关闭。'),
          row('wave', '频谱/波形动画', '输入坞上下文的音量条动画；低特效关闭。'),
          row('grain', '背景颗粒', '全屏细颗粒纹理；低特效关闭。'),
        ]),
        section('look', '外观', null, [
          row('brandSub', '品牌副标题', 'FAIRY 下方的 Ⅲ型总序式文案。'),
          row('heroCopy', 'Hero 文案', '中央大标题与副标题。'),
          row('grid', '背景网格', '全屏淡网格。'),
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '对话宽度'),
              h('span', null, state.chatWidth === 'custom'
                ? '当前为自定义宽度（拖动对话区左右边缘调整；双击边缘恢复标准）。'
                : '标准 880 / 宽 1080 / 满宽自适应；也可以拖动对话区左右边缘微调。')),
            h('div', { className: 'fairy-set-seg' },
              widthSegment('standard', '标准'), widthSegment('wide', '宽'), widthSegment('full', '满宽'))),
          row('footerEntry', '会话与工作区入口', '左下角打开管理器的按钮。'),
          row('actionBar', '输入坞动作条', '与发送键同高的插件按钮。'),
        ]),
        h('details', { className: 'fairy-set-details' },
          h('summary', null, h('span', null, '插件'),
            h('span', { className: 'fairy-set-sect-hint' }, pluginCount ? pluginCount + ' 个 · 显隐' : '显隐')),
          h('div', { className: 'fairy-set-details-body' },
            h(FairyPluginVisibility, { state, update }))),
        h('details', { className: 'fairy-set-details' },
          h('summary', null, h('span', null, '高级 · 文案'),
            h('span', { className: 'fairy-set-sect-hint' }, 'hero / 占位 / 入口文字')),
          h('div', { className: 'fairy-set-details-body' },
            textRow('brandSubText', '品牌副标题', '显示在 FAIRY 下方', BRAND_SUB),
            textRow('heroTitleA', 'Hero 主标题 A', '高亮前段', HERO_COPY.titleA),
            textRow('heroTitleB', 'Hero 主标题 B', '高亮强调段', HERO_COPY.titleB),
            textRow('heroTitleC', 'Hero 主标题 C', '高亮后段', HERO_COPY.titleC),
            textRow('heroSub', 'Hero 副标题', '大标题下方的小字', HERO_COPY.sub),
            textRow('placeholder', '输入框提示', '输入坞的占位文案', HERO_COPY.placeholder),
            textRow('footerLabel', '会话入口文案', '左下角按钮文字', '会话与工作区'),
            h('div', { className: 'fairy-set-texthint' }, '这些是低频自定义项，默认收在高级里，避免挤占常用设置。'))),
        h('div', { className: 'fairy-set-foot' },
          h('button', { type: 'button', className: 'fairy-set-reset', onClick: () => setState(writeFairySettings({ ...DEFAULT_SETTINGS })) }, '恢复默认'),
          h('span', null, sync === 'synced'
            ? '设置保存在本机 DSH，换浏览器或设备同样生效。'
            : sync === 'saving'
              ? '正在写入本机 DSH…'
              : '本机 DSH 暂时不可达，设置暂存在本浏览器。')));
    }

    const EYE_SVG = `<!-- SPDX-License-Identifier: Apache-2.0 Adapted from Fairy-DSH, Copyright 2026 Chengzhibense. Source commit d639887a386b0de6fef2e61c97dc268631854591: mascot-geometry.js / mascot-eye-svg.js (see ../NOTICE). MODIFIED for pi-fairy-animation: standalone SVG, padded canvas, named offline animation anchors, white outer halo in both themes, separate contrast edge; browser effects, states, scanlines and glitch clones removed. Generated PNGs and vector previews inherit this attribution; see ../NOTICE. --> <svg class="fairy-eye-svg" xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-1 -1 162 162"> <defs> <linearGradient id="outer-gradient" x1=".2" y1="0" x2=".8" y2="1"> <stop stop-color="#3145d6"/> <stop offset=".54" stop-color="#2233b2"/> <stop offset="1" stop-color="#2b3cbc"/> </linearGradient> <!-- One static radial field replaces separate halo strokes, avoiding alpha seams. --> <radialGradient id="sclera-halo-gradient" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="56" color-interpolation="linearRGB"> <stop offset=".82" stop-color="#ffffff" stop-opacity="0"/> <stop offset=".864" stop-color="#ffffff" stop-opacity=".22"/> <stop offset=".875" stop-color="#ffffff" stop-opacity=".28"/> <stop offset=".89" stop-color="#ffffff" stop-opacity=".19"/> <stop offset=".91" stop-color="#ffffff" stop-opacity=".11"/> <stop offset=".94" stop-color="#ffffff" stop-opacity=".07"/> <stop offset=".96" stop-color="#ffffff" stop-opacity=".035"/> <stop offset="1" stop-color="#ffffff" stop-opacity="0"/> </radialGradient> <radialGradient id="outer-halo-gradient" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="79" color-interpolation="linearRGB"> <stop offset=".80" stop-color="#ffffff" stop-opacity="0"/> <stop offset=".84" stop-color="#ffffff" stop-opacity=".10"/> <stop offset=".868" stop-color="#ffffff" stop-opacity=".28"/> <stop offset=".90" stop-color="#ffffff" stop-opacity=".18"/> <stop offset=".95" stop-color="#ffffff" stop-opacity=".06"/> <stop offset=".99" stop-color="#ffffff" stop-opacity=".02"/> <stop offset="1" stop-color="#ffffff" stop-opacity="0"/> </radialGradient> <radialGradient id="highlight-halo-gradient" gradientUnits="userSpaceOnUse" cx="98" cy="100.5" r="18" color-interpolation="linearRGB"> <stop offset=".53" stop-color="#f5f8fd" stop-opacity="0"/> <stop offset=".56" stop-color="#f5f8fd" stop-opacity=".16"/> <stop offset=".611" stop-color="#f5f8fd" stop-opacity=".43"/> <stop offset=".72" stop-color="#f5f8fd" stop-opacity=".19"/> <stop offset=".77" stop-color="#f5f8fd" stop-opacity=".12"/> <stop offset=".83" stop-color="#f5f8fd" stop-opacity=".055"/> <stop offset=".89" stop-color="#f5f8fd" stop-opacity=".02"/> <stop offset=".96" stop-color="#f5f8fd" stop-opacity=".004"/> <stop offset="1" stop-color="#f5f8fd" stop-opacity="0"/> </radialGradient> <clipPath id="fairy-lid-cover-clip"><circle cx="80" cy="80" r="56"/></clipPath> </defs> <!-- 79-unit halo within an 81-unit half-canvas: padding with near-original apparent disc size. --> <g id="fairy"> <circle id="outer-halo" cx="80" cy="80" r="79" fill="url(#outer-halo-gradient)"/> <!-- Only this supporting edge changes with theme; white rim and halo stay white. --> <circle id="contrast-edge" cx="80" cy="80" r="68" fill="none" stroke="#dceaff" stroke-width="1.8"/> <circle id="outer-disc" cx="80" cy="80" r="68" fill="url(#outer-gradient)" stroke="#f2fbff" stroke-width="1.2"/> <g id="corners" transform="rotate(0 80 80)" fill="#1f2573"> <circle cx="80" cy="80" r="51.75"/> <rect x="37" y="37" width="86" height="86" rx="2" transform="rotate(3 80 80)"/> </g> <g id="eye-anatomy"><g id="sclera" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="48" fill="#eef0f5"/> <circle id="sclera-halo" cx="80" cy="80" r="56" fill="url(#sclera-halo-gradient)"/> <circle cx="80" cy="80" r="48" fill="none" stroke="#ffffff" stroke-width=".8" stroke-opacity=".16"/> </g> <g id="iris-outer" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="33" fill="#9daee0"/> </g> <g id="iris-blue" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="24.15" fill="#eef0f5"/> <circle cx="80" cy="80" r="23.5" fill="#2f74c9"/> </g> <g id="pupil" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="16.6" fill="none" stroke="#f5f8fd" stroke-width=".1"/> <circle cx="80" cy="80" r="16" fill="#2e2f78"/> </g> <!-- Same phase as blue iris, but painted last (above pupil), as in upstream. --> <g id="highlight" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle id="highlight-halo" cx="98" cy="100.5" r="18" fill="url(#highlight-halo-gradient)"/> <circle id="catchlight-lower-right" cx="98" cy="100.5" r="11" fill="#f5f8fd"/> </g> </g> <g id="fairy-lid-cover" clip-path="url(#fairy-lid-cover-clip)"><path class="fairy-lid-shape" d="M20 60 Q80 90 140 60 V-40 H20 Z" fill="#1f2573"/></g> </g> </svg> `;

    function Eye(props) {
      return h('div', {
        className: 'fairy-eye ' + (props && props.className ? props.className : ''),
        dangerouslySetInnerHTML: { __html: EYE_SVG },
      });
    }
    function FairyBrandEye() {
      return h('span', { className: 'fairy-brand-eye', 'aria-hidden': 'true' }, h('i'));
    }
    function FairyBrandName() {
      return h('span', { className: 'fairy-brand-txt' },
        h('b', null, 'FAIRY'),
        h('span', null, BRAND_SUB),
      );
    }
    function FairyHero() {
      return h('div', { className: 'fairy-hero' },
        h(Eye, { className: 'fairy-hero-eye' }),
        h('h1', { className: 'fairy-hero-title' },
          HERO_COPY.titleA, h('em', null, HERO_COPY.titleB), HERO_COPY.titleC),
        h('p', { className: 'fairy-hero-sub' }, HERO_COPY.sub),
      );
    }

    // ── sidebar view across devices ────────────────────────────────────────
    // Native DSH keeps "Group by: Workspace Tree" in a localStorage-only store,
    // so every other browser/device silently fell back to WorkSpace. The host
    // half seeds localStorage from an inline <head> script before that store
    // hydrates; this half mirrors every later write back to the host. We wrap
    // Storage.prototype.setItem because that is exactly what the native store's
    // persist subscription calls — no polling and no React coupling.
    const WORKSPACE_VIEW_KEY = 'dsh.workspace.view.v5';
    const WORKSPACE_VIEW_ENDPOINT = '/fairy-skin/workspace-view';
    let workspaceViewTimer = 0;
    // A host that predates the route answers 404 (or 405 for POST on the
    // static fallback). Stop hammering it and stop printing failed resources
    // in the console until the page is reloaded after the host reload.
    let workspaceViewBlocked = false;
    const postWorkspaceView = (raw) => {
      if (workspaceViewBlocked || typeof raw !== 'string' || !raw) return;
      let view;
      try { view = JSON.parse(raw); } catch (error) { return; }
      if (!view || typeof view !== 'object' || Array.isArray(view)) return;
      window.clearTimeout(workspaceViewTimer);
      workspaceViewTimer = window.setTimeout(() => {
        if (workspaceViewBlocked) return;
        try {
          window.fetch(WORKSPACE_VIEW_ENDPOINT, {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ view }),
          }).then((response) => {
            if (response && (response.status === 404 || response.status === 405)) workspaceViewBlocked = true;
          }).catch(() => { /* next write retries; host stays authoritative */ });
        } catch (error) { /* fetch unavailable */ }
      }, 500);
    };
    const installWorkspaceViewSync = (track) => {
      let storage = null;
      let value = null;
      try {
        storage = window.localStorage;
        value = storage.getItem(WORKSPACE_VIEW_KEY);
      } catch (error) { storage = null; }
      // Seed the host on first run (or after a failed earlier POST).
      if (value) postWorkspaceView(value);
      try {
        const proto = window.Storage && window.Storage.prototype;
        const original = proto && proto.setItem;
        if (typeof original === 'function' && proto.__fairyWorkspaceViewSync !== true) {
          proto.setItem = function (key, next) {
            const result = original.call(this, key, next);
            if (key === WORKSPACE_VIEW_KEY && this === window.localStorage) postWorkspaceView(next);
            return result;
          };
          proto.__fairyWorkspaceViewSync = true;
          track(() => {
            window.clearTimeout(workspaceViewTimer);
            if (proto.__fairyWorkspaceViewSync !== true) return;
            try { delete proto.__fairyWorkspaceViewSync; proto.setItem = original; } catch (error) { /* ignore */ }
          });
        }
      } catch (error) { /* Storage may be unavailable in private modes */ }
    };

    /* session manager client is served from /fairy-skin/session-manager-client.js */

    function apply(ctx) {
      // Master switch, persisted on the host (cross-device). The <head> marker
      // script publishes it synchronously; `fairySettings.enabled` is the
      // localStorage mirror used for first paint. Both mean the same thing.
      // Only a URL override (?fairy=off|on) remains per-tab, for troubleshooting.
      let enabled = fairySettings.enabled !== false;
      try {
        const search = new URLSearchParams(window.location.search);
        const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const marker = ROOT.getAttribute('data-fairy-enabled');
        if (marker === '0') enabled = false;
        else if (marker === '1') enabled = true;
        const override = search.get('fairy') || hash.get('fairy');
        if (override === 'off') enabled = false;
        else if (override === 'on') enabled = true;
      } catch (error) { /* ignore query / marker access failures */ }
      if (!enabled) {
        // Nothing else mounts: no stylesheet is loaded by the host, no wings,
        // no observers, no prefetch, no view sync — only the re-enable card.
        ROOT.setAttribute('data-fairy-skin', 'off');
        ROOT.setAttribute('data-fairy-disabled', '1');
        const disposers = [];
        if (ctx && ctx.slots) {
          try {
            disposers.push(ctx.slots.inject('settings.section', () => ctx.slots.register(
              { name: 'settings.section', priority: -1, id: 'fairy', order: 24, label: () => 'Fairy' },
              FairyDisabledCard)));
          } catch (error) { console.warn('[fairy-skin] disabled card registration failed', error); }
        }
        if (ctx && typeof ctx.effect === 'function') {
          ctx.effect(() => () => { for (const fn of disposers.splice(0)) { try { fn(); } catch (error) { /* ignore */ } } });
        }
        return;
      }
      const cleanups = [];
      const track = (fn) => { if (typeof fn === 'function') cleanups.push(fn); };
      ROOT.setAttribute('data-fairy-skin', 'on');
      // Boot timings stay available for diagnosis; decorative motion is held
      // back (data-fairy-perf="boot") until the page has painted and the
      // browser is idle, so high effects never compete with first paint.
      const bootMarks = { start: Math.round(performance.now()) };
      try { window.__fairyBoot = bootMarks; } catch (error) { /* ignore */ }
      ROOT.setAttribute('data-fairy-perf', 'boot');
      applyFairySettings(fairySettings);
      // First paint already used the localStorage mirror, so this fetch only
      // corrects it when another device or browser changed something. It runs
      // off the critical path and never blocks the shell.
      hydrateSettingsFromHost();
      installWorkspaceViewSync(track);

      // Every write in this plugin is change-guarded: a setAttribute with the
      // same value still produces a mutation record, and repeating those on a
      // 500ms timer was the main source of needless main-thread work.
      const setAttrIf = (node, name, value) => {
        if (node && node.getAttribute(name) !== value) node.setAttribute(name, value);
      };
      const toggleAttrIf = (node, name, on) => {
        if (node && node.hasAttribute(name) !== Boolean(on)) node.toggleAttribute(name, Boolean(on));
      };

      // Visual viewport height: tablets/mobile browsers report a smaller
      // visible area than 100dvh when a toolbar or IME is present.
      const syncViewport = () => {
        const vv = window.visualViewport;
        const candidates = [vv && vv.height, window.innerHeight, document.documentElement && document.documentElement.clientHeight].filter((n) => typeof n === 'number' && n > 0);
        const height = candidates.length ? Math.min.apply(null, candidates) : window.innerHeight;
        ROOT.style.setProperty('--fairy-vvh', Math.round(height) + 'px');
      };
      syncViewport();
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
        // Some tablet browsers report the large viewport on first paint. A
        // synthetic resize makes the host recompute its 100dvh layout, but it
        // forces a full relayout, so only do it when the viewport really
        // disagrees and only once (the old 240ms + 1200ms pair doubled the
        // boot relayout).
        const kick = () => {
          syncViewport();
          const vv = window.visualViewport;
          const height = vv && vv.height ? vv.height : window.innerHeight;
          if (Math.abs(height - window.innerHeight) > 2) {
            try { window.dispatchEvent(new Event('resize')); } catch (error) { /* ignore */ }
          }
        };
        const kickTimer = window.setTimeout(kick, 350);
        track(() => window.clearTimeout(kickTimer));
      }
      window.addEventListener('resize', syncViewport, { passive: true });
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', syncViewport);
        window.visualViewport.addEventListener('scroll', syncViewport);
      }
      track(() => window.removeEventListener('resize', syncViewport));
      track(() => {
        if (!window.visualViewport) return;
        window.visualViewport.removeEventListener('resize', syncViewport);
        window.visualViewport.removeEventListener('scroll', syncViewport);
      });

      // Tablets must not open the IME just because the hero composer mounts
      // focused. Keep the keyboard closed until the user actually taps the
      // input (or presses a key).
      let userInteracted = false;
      const markInteraction = () => { userInteracted = true; };
      document.addEventListener('pointerdown', markInteraction, true);
      document.addEventListener('keydown', markInteraction, true);
      track(() => document.removeEventListener('pointerdown', markInteraction, true));
      track(() => document.removeEventListener('keydown', markInteraction, true));
      const coarsePointer = () => {
        try { return window.matchMedia('(pointer: coarse)').matches; } catch (error) { return false; }
      };
      const closeIdleComposerFocus = () => {
        if (!coarsePointer() || userInteracted) return;
        const active = document.activeElement;
        if (active && active.closest && active.closest('[data-fairy-composer]')) {
          try { active.blur(); } catch (error) { /* ignore */ }
        }
      };

      // Decorated rows must not steal focus into the composer (on touch this
      // pops the IME before the native menu opens).
      const preventWingFocus = (event) => {
        const target = event.target && event.target.closest
          ? event.target.closest('.fairy-wing-l, .fairy-wing-r, .fairy-chip, .fairy-wrow-model, .fairy-wrow-think, .fairy-footer-action, .fairy-wave, .fairy-slider')
          : null;
        if (!target) return;
        if (event.target.closest && event.target.closest('[data-composer-input]')) return;
        // Keep the native composer from focusing the input on touch, but let
        // the tap's click reach the chip (preventDefault would swallow it).
        event.stopPropagation();
      };
      document.addEventListener('mousedown', preventWingFocus, true);
      document.addEventListener('touchstart', preventWingFocus, { capture: true, passive: true });
      track(() => document.removeEventListener('mousedown', preventWingFocus, true));
      track(() => document.removeEventListener('touchstart', preventWingFocus, { capture: true }));

      // stylesheet ────────────────────────────────────────────────────────
      // The host serves the sheet from <head> (id fairy-early-css) so the
      // kernel boot page already paints in Fairy colours. The bundle carries
      // no second copy: the sheet used to be inlined here as well, so every
      // cold load downloaded and parsed the same ~200 KB twice. When the
      // host's ?v= differs from this build's content hash
      // (76732255e406) the URL is repointed at the current rev instead —
      // same route, new immutable key — and a missing sheet is fetched from
      // that same route, so there is exactly one source of Fairy CSS.
      const cssRev = '76732255e406';
      const sheetHref = '/fairy-skin/early.css?v=' + cssRev;
      let earlySheet = document.getElementById('fairy-early-css');
      let earlyRev = '';
      try { earlyRev = new URL(earlySheet.href, location.href).searchParams.get('v') || ''; } catch (error) { earlyRev = ''; }
      if (!earlySheet) {
        earlySheet = document.createElement('link');
        earlySheet.id = 'fairy-early-css';
        earlySheet.rel = 'stylesheet';
        earlySheet.href = sheetHref;
        document.head.appendChild(earlySheet);
        track(() => { if (earlySheet && earlySheet.parentNode) earlySheet.parentNode.removeChild(earlySheet); });
      } else if (earlyRev !== cssRev) {
        earlySheet.href = sheetHref;
      }
      ROOT.setAttribute('data-fairy-boot', earlyRev === cssRev ? 'early' : 'client');

      // ambient paint layer ───────────────────────────────────────────────
      const bg = document.createElement('div');
      bg.id = 'fairy-bg';
      bg.setAttribute('aria-hidden', 'true');
      // The aurora layer only animates in the full-effects tier; it is inert
      // (display:none) otherwise, so low power pays neither paint nor layout.
      bg.innerHTML = '<div class="fairy-fx-aurora"></div><div class="fairy-fx-grid"></div><div class="fairy-fx-grain"></div>';
      document.body.insertBefore(bg, document.body.firstChild);
      track(() => bg.remove());

      // Mark the moment wall-clock paint work is over. requestIdleCallback is
      // available in the DSH web shell; fall back to a short timeout.
      const markReady = () => {
        if (ROOT.getAttribute('data-fairy-perf') === 'ready') return;
        ROOT.setAttribute('data-fairy-perf', 'ready');
        bootMarks.ready = Math.round(performance.now());
        if (typeof restartBlink === 'function') restartBlink();
      };
      let readyTimer = 0;
      const readyFallback = window.setTimeout(markReady, 1400);
      track(() => window.clearTimeout(readyFallback));
      // The host early.css hides [data-composer-card] until data-fairy-ready
      // is set, and the only setter needs both wings connected. On a restore
      // (or a HMR rebuild) where wings never attach, the whole composer —
      // including the native STOP button — stayed hidden and unpausable.
      // Bound that gate: once the card actually exists, reveal it even if the
      // decorative wings did not finish. This only affects visibility; the
      // wings still fill in normally when they can.
      const revealGate = () => {
        if (ROOT.hasAttribute('data-fairy-ready')) return;
        if (document.querySelector('[data-composer-card]')) ROOT.setAttribute('data-fairy-ready', 'watchdog');
      };
      const gateFallback = window.setTimeout(revealGate, 1200);
      track(() => window.clearTimeout(gateFallback));
      if (typeof window.requestIdleCallback === 'function') {
        const idle = window.requestIdleCallback(markReady, { timeout: 1200 });
        track(() => { try { window.cancelIdleCallback(idle); } catch (error) { /* ignore */ } });
      }

      // slot registrations ────────────────────────────────────────────────
      if (ctx && ctx.slots) {
        const slots = ctx.slots;
        const register = (name, component, options) => {
          try {
            const dispose = slots.inject(name, () => slots.register({ name, priority: -1, ...(options || {}) }, component));
            track(dispose);
          } catch (error) {
            console.warn('[fairy-skin] slot registration failed', name, error);
          }
        };
        register('sidebar.brand.mark', FairyBrandEye);
        register('sidebar.brand.name', FairyBrandName);
        register('conversation.hero.brand.mark', FairyHero);
        register('sidebar.footer.action', FairyFooterAction, { id: 'fairy-footer', order: 29 });
        register('settings.section', FairySettingsCard, { id: 'fairy', order: 24, label: () => 'Fairy' });
      }

      // The session/workspace manager client is vendored but loaded lazily
      // from the host route below. This keeps the skin bundle small and makes
      // the first paint faster; low-motion users only pay for it when they
      // actually open the manager.
      let smLoading = null;
      const ensureSessionManager = () => {
        if (window.__fairySessionManagerLoaded) return Promise.resolve(true);
        if (smLoading) return smLoading;
        smLoading = new Promise((resolve) => {
          const script = document.createElement('script');
          script.src = '/fairy-skin/session-manager-client.js?v=0.7.5';
          script.async = true;
          script.onload = () => {
            try {
              const factory = window.__fairySessionManagerFactory;
              if (typeof factory !== 'function') throw new Error('session manager factory missing');
              const manager = factory(require);
              if (manager && typeof manager.apply === 'function') manager.apply(ctx);
              window.__fairySessionManagerLoaded = true;
              resolve(true);
            } catch (error) {
              console.warn('[fairy-skin] session manager client failed', error);
              resolve(false);
            }
          };
          script.onerror = () => resolve(false);
          document.head.appendChild(script);
        });
        return smLoading;
      };
      window.__fairyEnsureSessionManager = ensureSessionManager;
      track(() => { if (window.__fairyEnsureSessionManager === ensureSessionManager) delete window.__fairyEnsureSessionManager; });
      // Round 3 (#5): the 430KB manager prefetch used to fire 1.8s after boot
      // even while the shell was still painting. It is a *warm* cache for a
      // panel most loads never open, so it must never compete with the first
      // conversation replay: full effects warm it only after the page has
      // loaded, then 3s later from an idle callback. Low effects never prefetch.
      if (fairySettings.motion === 'full') {
        const warm = () => { if (!document.hidden) ensureSessionManager(); };
        const idleWarm = () => {
          if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(warm, { timeout: 9000 });
          else fallback = window.setTimeout(warm, 6000);
        };
        let idle = 0;
        let fallback = 0;
        let delay = 0;
        const schedule = () => { delay = window.setTimeout(idleWarm, 3000); };
        if (document.readyState === 'complete') schedule();
        else window.addEventListener('load', schedule, { once: true });
        track(() => {
          window.removeEventListener('load', schedule);
          window.clearTimeout(delay);
          if (idle) { try { window.cancelIdleCallback(idle); } catch (error) { /* ignore */ } }
          window.clearTimeout(fallback);
        });
      }

      // theme + motion state ──────────────────────────────────────────────
      const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
      const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const saveData = () => Boolean(navigator.connection && navigator.connection.saveData);
      const syncTheme = () => {
        // The official ThemePresenter owns the palette: it writes
        // `html { color-scheme }` and `body[data-ds-dark-theme]`. Ask that
        // authority first (service snapshot, then its DOM projection) and only
        // fall back to the media query while it has not run yet — never infer
        // light from an attribute the presenter does not set.
        let scheme = null;
        try {
          const theme = ctx.get('theme');
          const snapshot = theme && typeof theme.getTheme === 'function' ? theme.getTheme() : null;
          const active = snapshot && snapshot.active;
          if (active && (active.colorScheme === 'dark' || active.colorScheme === 'light')) scheme = active.colorScheme;
        } catch (error) { /* theme service absent: use the DOM projection */ }
        if (!scheme) {
          const inline = document.documentElement.style.colorScheme;
          if (inline === 'dark' || inline === 'light') scheme = inline;
          else if (document.body.hasAttribute('data-ds-dark-theme')) scheme = 'dark';
        }
        const dark = scheme ? scheme === 'dark' : darkMq.matches;
        setAttrIf(ROOT, 'data-fairy-theme', dark ? 'dark' : 'light');
        const pref = fairySettings.motion;
        const weak = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
        const low = pref === 'low' ? true : pref === 'full' ? false : (motionMq.matches || saveData() || weak);
        const nextFx = low ? 'low' : 'full';
        const prevFx = ROOT.getAttribute('data-fairy-fx');
        setAttrIf(ROOT, 'data-fairy-fx', nextFx);
        if (prevFx !== nextFx && typeof onFxChange === 'function') onFxChange(nextFx);
      };
      // Assigned once the effects wiring exists (the function is hoisted but
      // its dependencies are not); syncTheme may run before that on boot.
      let onFxChange = null;
      const syncHidden = () => {
        toggleAttrIf(ROOT, 'data-fairy-hidden', document.hidden);
      };
      const onVisibility = () => {
        syncHidden();
        if (document.hidden) { if (typeof stopBlink === 'function') stopBlink(); }
        else { queueValues(); if (typeof restartBlink === 'function') restartBlink(); }
      };
      syncTheme(); syncHidden();
      document.addEventListener('visibilitychange', onVisibility);
      track(() => document.removeEventListener('visibilitychange', onVisibility));
      const onMq = () => syncTheme();
      if (darkMq.addEventListener) { darkMq.addEventListener('change', onMq); track(() => darkMq.removeEventListener('change', onMq)); }
      if (motionMq.addEventListener) { motionMq.addEventListener('change', onMq); track(() => motionMq.removeEventListener('change', onMq)); }
      // Official palette changes (light/dark switch, theme swap) arrive on this
      // event; listening to it instead of polling the DOM keeps one authority.
      try {
        const offTheme = ctx.on('theme/change', () => syncTheme());
        if (typeof offTheme === 'function') track(offTheme);
      } catch (error) { /* theme service absent: DOM projection still drives syncTheme */ }

      // markup helpers ────────────────────────────────────────────────────
      // `make` is defined at module scope so both the settings card and
      // apply(ctx) share one DOM builder.
      const SVG_NS = 'http://www.w3.org/2000/svg';
      const icon = (path, viewBox) => {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', viewBox || '0 0 16 16');
        svg.setAttribute('aria-hidden', 'true');
        for (const d of Array.isArray(path) ? path : [path]) {
          const p = document.createElementNS(SVG_NS, 'path');
          p.setAttribute('d', d);
          svg.appendChild(p);
        }
        return svg;
      };
      // Phone rows: one geometry, written inline from the sheet's tokens.
      // The phone composition has two control rows. A host shell — the Android
      // wrapper in particular — can restyle native <button> elements behind our
      // back: Material touch targets lift every button to 40px while the
      // div-based chip row keeps the sheet's 28px, so row 2 reads taller than
      // row 1 no matter what the stylesheet says. Both rows therefore carry the
      // same geometry as inline !important declarations, which no stylesheet —
      // ours or the shell's — can outrank. The numbers come from the tokens on
      // <html>, read on every call so the sheet stays their only definition; the
      // fallbacks only apply before the skin's stylesheet has landed.
      const phoneToken = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
      const phonePx = (name, fallback) => {
        const value = parseFloat(phoneToken(name, ''));
        return Number.isFinite(value) ? value : fallback;
      };
      const phoneRecipe = () => {
        const height = phonePx('--fairy-chip-h', 28);
        const padTop = phonePx('--fairy-row-pad-top', 6);
        return {
          height,
          padTop,
          total: height + padTop,
          font: phoneToken('--fairy-chip-font', '11px'),
          radius: phonePx('--fairy-chip-radius', 7),
          padX: phonePx('--fairy-chip-pad-x', 8),
        };
      };
      const lockPhoneControl = (node, recipe, square) => {
        if (!node || !node.style) return;
        const set = (prop, value) => node.style.setProperty(prop, value, 'important');
        set('height', recipe.height + 'px');
        set('min-height', recipe.height + 'px');
        set('max-height', recipe.height + 'px');
        set('box-sizing', 'border-box');
        set('font-size', recipe.font);
        set('line-height', '1');
        set('border-radius', recipe.radius + 'px');
        set('padding', square ? '0' : '0 ' + recipe.padX + 'px');
        if (square) {
          set('width', recipe.height + 'px');
          set('min-width', recipe.height + 'px');
          set('flex', '0 0 ' + recipe.height + 'px');
        }
        const iconSize = node.classList.contains('fairy-mobile-upload') ? 14 : 10;
        for (const svg of node.querySelectorAll('svg')) {
          svg.style.setProperty('width', iconSize + 'px', 'important');
          svg.style.setProperty('height', iconSize + 'px', 'important');
        }
      };
      const lockPhoneRows = (chips, row) => {
        const recipe = phoneRecipe();
        for (const shell of [chips, row]) {
          for (const prop of ['height', 'min-height', 'max-height']) {
            shell.style.setProperty(prop, recipe.total + 'px', 'important');
          }
          shell.style.setProperty('box-sizing', 'border-box', 'important');
          shell.style.setProperty('align-items', 'center', 'important');
        }
        const pad = recipe.padTop + 'px ' + recipe.padX + 'px 0';
        chips.style.setProperty('padding', pad, 'important');
        row.style.setProperty('padding', pad, 'important');
        for (const chip of chips.children) lockPhoneControl(chip, recipe, false);
        for (const button of row.children) {
          const square = button.classList.contains('fairy-mobile-cmd') || button.classList.contains('fairy-mobile-upload');
          lockPhoneControl(button, recipe, square);
        }
      };
      const workspaceTrigger = () => document.querySelector('.wSkVaW_heroWorkspaceRow button.pXSMma_workspace') || document.querySelector('button.pXSMma_workspace') || null;
      const FOLDER = 'M1.8 4.2A1.2 1.2 0 0 1 3 3h3l1.4 1.6H13a1.2 1.2 0 0 1 1.2 1.2v6A1.2 1.2 0 0 1 13 13H3a1.2 1.2 0 0 1-1.2-1.2z';
      const CHEVRON = 'M4.5 6.2 8 9.7l3.5-3.5';
      const MODE_ICON = 'M3.2 4.4h9.6M3.2 8h9.6M3.2 11.6h6';
      const activate = (node, fn) => {
        node.setAttribute('role', 'button');
        node.setAttribute('tabindex', '0');
        node.addEventListener('click', (event) => {
          if (event && event.preventDefault) event.preventDefault();
          if (event && event.stopPropagation) event.stopPropagation();
          fn(event);
        });
        node.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fn(); }
        });
      };
      const clickNative = (selector) => {
        const node = document.querySelector(selector);
        if (node) node.click();
        return Boolean(node);
      };
      const LABELS = {
        'Standard mode': '标准模式',
        'Agent team': '智能体团队',
        'Full access': '完全访问',
        'Read Only': '只读',
        'Workspace Write': '工作区写入',
        'Default': '默认',
        'Max': '最高',
        'High': '高',
        'Medium': '中',
        'Low': '低',
        'Off': '关闭',
      };
      const displayLabel = (label) => LABELS[label] || label;
      // Native menu anchoring — one path for all three host menus.
      // The host positions its workspace / preset / permission portals with
      // CSS anchor positioning: the portal carries a `position-anchor` pointing
      // at a hidden trigger's dynamically generated `anchor-name`. We mirror
      // that name onto the visible chip (in DOM after the trigger, so it wins
      // the shared-name resolution) and let the host's own layout place the
      // menu over the chip — no coordinates, no timers, no hide guard.
      // The observer reads only from the portal nodes that were JUST added, so
      // it never picks an exiting stale portal and needs no text-pattern guess;
      // its callback is a microtask, so the first frame is already anchored.
      const anchorSupported = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
        && CSS.supports('anchor-name', '--fairy-probe');
      let nativeAnchorChip = null;
      let anchorWarned = false;
      const isMenuPortal = (node) => node && node.nodeType === 1
        && (node.matches ? node.matches('[class*="_surface_"], [role="menu"]') : false)
        && (getComputedStyle(node).positionAnchor || '').indexOf('--dsh-menu-trigger-') === 0;
      const applyNativeAnchor = (portal) => {
        if (!nativeAnchorChip || !nativeAnchorChip.isConnected || !isMenuPortal(portal)) return;
        const name = getComputedStyle(portal).positionAnchor;
        if (name && nativeAnchorChip.style.getPropertyValue('anchor-name') !== name) {
          nativeAnchorChip.style.setProperty('anchor-name', name, 'important');
        }
      };
      const portalInNodes = (nodes) => {
        for (const node of nodes) {
          if (node.nodeType !== 1) continue;
          if (isMenuPortal(node)) return node;
          if (node.querySelector) {
            const hit = node.querySelector('[class*="_surface_"], [role="menu"]');
            if (isMenuPortal(hit)) return hit;
          }
        }
        return null;
      };
      const nativeAnchorObserver = anchorSupported && typeof MutationObserver === 'function'
        ? new MutationObserver((records) => {
            for (const record of records) {
              const portal = portalInNodes(record.addedNodes);
              if (portal) { applyNativeAnchor(portal); return; }
            }
          })
        : null;
      if (nativeAnchorObserver) {
        nativeAnchorObserver.observe(document.body, { childList: true, subtree: true });
        track(() => nativeAnchorObserver.disconnect());
      } else if (!anchorWarned) {
        anchorWarned = true;
        // Host browser without CSS anchor positioning: the native menu portal
        // is repositioned onto the chip by the fallback observer below; if that
        // cannot match the portal, the host's own placement is still the result
        // (never a broken coordinate guess).
        console.warn('[fairy-skin] CSS anchor positioning unavailable; using JS menu placement');
      }
      const openNativeMenu = (anchor, clickFn) => {
        if (nativeAnchorChip && nativeAnchorChip.isConnected) nativeAnchorChip.style.removeProperty('anchor-name');
        nativeAnchorChip = anchor || null;
        clickFn(); // host mounts a fresh portal into body; the observer above anchors it
      };
      // openWorkspaceMenu reports whether the host exposed a trigger at all;
      // the desktop row falls back to a static label when it did not.
      const openWorkspaceMenu = (anchor) => {
        const trigger = workspaceTrigger();
        if (!trigger) return false;
        openNativeMenu(anchor, () => trigger.click());
        return true;
      };
      const openModeMenu = (anchor) => openNativeMenu(anchor, () => clickNative('.cubgiG_seat'));
      const openPermissionMenu = (anchor) => openNativeMenu(anchor, () => clickNative('[data-slot="conversation.input.permission"] button'));

      // One placement routine for every fairy-owned popover: clamp the width,
      // prefer opening above the anchor, flip below when there is no room,
      // then clamp into the viewport. (The phone model picker used to anchor
      // to a hidden wing row and open 390px above the top edge.)
      const placeFloating = (pop, anchor, options) => {
        if (!pop || !pop.isConnected) return;
        const opts = options || {};
        const margin = 8;
        const rect = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
        const viewportWidth = window.innerWidth || 360;
        const viewportHeight = window.innerHeight || 640;
        const width = Math.min(opts.width || pop.offsetWidth || 240, viewportWidth - margin * 2);
        pop.style.width = Math.round(width) + 'px';
        pop.style.maxWidth = (viewportWidth - margin * 2) + 'px';
        pop.style.maxHeight = Math.max(140, Math.min(opts.maxHeight || (viewportHeight - margin * 2), viewportHeight - margin * 2)) + 'px';
        const safe = rect && rect.width
          ? rect
          : { left: viewportWidth - margin - 28, width: 28, top: viewportHeight - margin - 28, bottom: viewportHeight - margin, right: viewportWidth - margin };
        const height = Math.min(pop.offsetHeight || 0, viewportHeight - margin * 2);
        const above = safe.top - height - margin;
        const below = safe.bottom + margin;
        const top = above >= margin ? above : (below + height <= viewportHeight - margin ? below : margin);
        const left = Math.max(margin, Math.min(viewportWidth - width - margin, safe.left + safe.width / 2 - width / 2));
        pop.style.left = Math.round(left) + 'px';
        pop.style.top = Math.round(top) + 'px';
        pop.style.bottom = 'auto';
        pop.style.right = 'auto';
      };

      // WebView fallback for hosts without CSS anchor positioning: the host
      // mounts its workspace / preset / permission portal at the hidden native
      // trigger (bottom-left on phone) instead of over the Fairy chip the user
      // tapped. Reposition the freshly mounted portal with the same routine our
      // own popovers use. The anchor-supported path above is untouched, and only
      // a newly added native menu portal is matched (never our own popovers,
      // which carry no `_portal_` class).
      if (!anchorSupported && typeof MutationObserver === 'function') {
        const fallbackPortalIn = (nodes) => {
          for (const node of nodes) {
            if (node.nodeType !== 1) continue;
            if (node.matches && node.matches('[role="menu"][class*="_portal_"]')) return node;
            if (node.querySelector) {
              const hit = node.querySelector('[role="menu"][class*="_portal_"]');
              if (hit) return hit;
            }
          }
          return null;
        };
        const placeNativePortal = (portal, chip) => {
          if (!portal || !portal.isConnected || !chip || !chip.isConnected) return;
          placeFloating(portal, chip);
        };
        let lastPortal = null;
        const fallbackObserver = new MutationObserver((records) => {
          let portal = null;
          for (const record of records) {
            portal = fallbackPortalIn(record.addedNodes);
            if (portal) break;
          }
          if (!portal) return;
          const chip = nativeAnchorChip;
          lastPortal = portal;
          placeNativePortal(portal, chip);
          // One correction pass after layout settles (late font/token changes).
          window.requestAnimationFrame(() => {
            if (lastPortal === portal && portal.isConnected && nativeAnchorChip === chip) {
              placeNativePortal(portal, chip);
            }
          });
        });
        fallbackObserver.observe(document.body, { childList: true, subtree: true });
        track(() => fallbackObserver.disconnect());
      }

      // composer wings ────────────────────────────────────────────────────
      let wings = null;
      let placeInputGrip = null;
      let placeHeightChip = null;
      let syncHeightAffordance = null;
      let thinkManualUntil = 0;
      let swipeBusyUntil = 0;
      let cachedModeLabel = (() => { try { return window.localStorage.getItem('dsh-fairy-mode-label') || ''; } catch (error) { return ''; } })();
      let sendToastTimer = 0;
      const showFairyToast = (text) => {
        let toast = document.querySelector('.fairy-toast[data-open]');
        if (!toast) {
          toast = make('div', 'fairy-toast', { role: 'status' });
          document.body.appendChild(toast);
        }
        toast.textContent = text;
        toast.setAttribute('data-open', '');
        window.clearTimeout(sendToastTimer);
        sendToastTimer = window.setTimeout(() => toast.removeAttribute('data-open'), 2600);
      };

      // ── scheduled send ─────────────────────────────────────────────────
      // Each scheduled item keeps the draft text it was created with, so a
      // second schedule no longer overwrites the first one and the message
      // does not depend on what happens to be in the box at fire time.
      const TIMER_STORAGE_KEY = 'dsh-fairy-scheduled-sends-v2';
      const scheduledSends = [];
      let timersDisposed = false;
      const timerRequests = new Set();
      const sessionSchedules = (sessionId = visibleSessionId()) => scheduledSends
        .filter((item) => sessionId && item.sessionId === sessionId)
        .sort((a, b) => a.at - b.at);
      const saveSchedules = () => {
        try {
          window.sessionStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(scheduledSends.map(
            ({ id, requestId, at, text, sessionId, state, error }) => ({ id, requestId, at, text, sessionId, state, error }),
          )));
        } catch (error) { /* tab storage may be unavailable */ }
      };
      let timerBar = null;
      let timerPop = null;
      const composerCardNode = () => document.querySelector('[data-composer-card]');
      const composerInputNode = () => {
        const card = composerCardNode();
        return card ? card.querySelector('[data-composer-input]') : null;
      };
      const readComposerText = () => {
        const input = composerInputNode();
        if (!input) return '';
        if (input.tagName === 'TEXTAREA') return input.value || '';
        return (input.innerText || input.textContent || '');
      };
      const writeComposerText = (value) => {
        const input = composerInputNode();
        if (!input) return false;
        try { input.focus(); } catch (error) { /* ignore */ }
        try {
          if (input.tagName === 'TEXTAREA') {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
            setter.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          }
          // The host composer is a Lexical contenteditable: assigning
          // textContent changes the DOM but not the editor state, so use the
          // same command a paste/keypress would (delete works for '').
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(input);
          if (selection) { selection.removeAllRanges(); selection.addRange(range); }
          let applied = false;
          if (value) {
            applied = document.execCommand('insertText', false, value);
          } else {
            // Lexical ignores execCommand('delete') on a root range but
            // handles the beforeinput event a real Backspace produces.
            try {
              input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true }));
            } catch (error) { /* ignore */ }
            applied = document.execCommand('delete', false);
          }
          // A DOM-only fallback would leave Lexical's document unchanged.
          // Report failure so withdrawing a timer never consumes its text.
          return applied || (!value && !readComposerText().trim());
        } catch (error) { return false; }
      };
      // Command menu: stock DSH opens it from the native "+" button
      // (uV2eYG_add → toggleCommandMenu), which anchors the slash menu at the
      // caret WITHOUT rewriting the draft. Fairy's 命令 chip used to call
      // writeComposerText('/'), whose Lexical path selects the whole editor and
      // replaces it: everything typed before the click was gone. Prefer the
      // native control; only the empty composer (hero, no retained session yet)
      // falls back to writing "/", and a non-empty draft is never destroyed.
      const openCommandMenu = (card) => {
        const root = card || composerCardNode();
        const add = root ? root.querySelector('button.uV2eYG_add') : null;
        if (add && !add.disabled) { add.click(); return true; }
        if (readComposerText().trim()) return false;
        return writeComposerText('/');
      };
      const openCommandMenuOrToast = (card) => {
        if (openCommandMenu(card)) return true;
        showFairyToast('命令菜单暂不可用');
        return false;
      };
      const fmtClock = (ts) => {
        const d = new Date(ts);
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      };
      const fmtScheduledTime = (ts) => {
        const date = new Date(ts);
        const today = new Date();
        const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
        const day = date.toDateString() === today.toDateString() ? '今天' : date.toDateString() === tomorrow.toDateString() ? '明天' : (date.getMonth() + 1) + '/' + date.getDate();
        return day + ' ' + fmtClock(ts);
      };
      const removeTimerPop = () => { if (timerPop) { timerPop.remove(); timerPop = null; } };
      const closeTimerPop = () => removeTimerPop();
      let timerPopEditId = null;
      const firstScheduled = () => sessionSchedules()[0];
      const renderTimerPop = () => {
        if (!timerPop) return;
        if (timerPop.dataset.sessionId !== visibleSessionId()) { removeTimerPop(); return; }
        const list = timerPop.querySelector('.fairy-timer-list');
        if (!list) return;
        list.textContent = '';
        sessionSchedules().forEach((item) => {
          const row = make('div', 'fairy-timer-item', { 'data-id': item.id });
          const time = make('button', 'fairy-timer-item-time', { type: 'button', title: '点击修改时间' });
          time.textContent = item.state === 'sending' ? '发送中' : fmtScheduledTime(item.at);
          const body = make('div', 'fairy-timer-item-body');
          const preview = make('div', 'fairy-timer-item-text');
          preview.textContent = item.text.replace(/\s+/g, ' ').trim().slice(0, 60) || '（空消息）';
          preview.title = item.error || item.text;
          if (item.state === 'failed') preview.textContent = '发送失败 · ' + preview.textContent;
          const actions = make('div', 'fairy-timer-item-actions');
          const edit = make('button', 'fairy-timer-act', { type: 'button' }); edit.textContent = '改时间';
          const now = make('button', 'fairy-timer-act', { type: 'button' }); now.textContent = '直接发送';
          const withdraw = make('button', 'fairy-timer-act', { type: 'button' }); withdraw.textContent = '撤回';
          const del = make('button', 'fairy-timer-act', { type: 'button', 'data-danger': '' }); del.textContent = '删除';
          actions.append(edit, now, withdraw, del);
          body.append(preview, actions);
          row.append(time, body);
          list.appendChild(row);
          const startEdit = () => {
            if (item.sessionId !== visibleSessionId() || item.state === 'sending') return;
            const input = make('input', 'fairy-timer-edit-time', { type: 'time', step: '60', 'aria-label': '修改定时发送时间' });
            input.value = fmtClock(item.at);
            const save = make('button', 'fairy-timer-act', { type: 'button' }); save.textContent = '保存';
            const wrap = make('div', 'fairy-timer-edit');
            wrap.append(input, save);
            time.replaceWith(wrap);
            try { input.focus(); } catch (error) { /* ignore */ }
            save.addEventListener('click', (event) => {
              event.preventDefault(); event.stopPropagation();
              const match = /^(\d{1,2}):(\d{2})$/.exec(input.value || '');
              if (!match) { showFairyToast('请选择有效时间'); return; }
              const target = new Date();
              target.setHours(Number(match[1]), Number(match[2]), 0, 0);
              while (target.getTime() <= Date.now()) target.setDate(target.getDate() + 1);
              if (item.sessionId !== visibleSessionId() || item.state === 'sending') return;
              item.at = target.getTime();
              item.state = 'pending'; item.error = '';
              saveSchedules();
              if (item.timer) window.clearTimeout(item.timer);
              armScheduled(item);
              renderTimerBar();
              renderTimerPop();
              showFairyToast('已改到 ' + fmtScheduledTime(item.at));
            });
          };
          time.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); startEdit(); });
          edit.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); startEdit(); });
          if (item.state === 'failed') now.textContent = '重试';
          now.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); fireScheduled(item.id, true); });
          withdraw.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); withdrawScheduled(item.id); });
          del.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            cancelScheduled(item.id);
            showFairyToast('已删除定时消息');
          });
          [time, edit, now, withdraw, del].forEach((button) => { button.disabled = item.state === 'sending'; });
          if (timerPopEditId === item.id) {
            timerPopEditId = null;
            window.setTimeout(() => { if (time.isConnected) startEdit(); }, 30);
          }
        });
        if (!sessionSchedules().length) removeTimerPop();
      };
      const openTimerPop = (anchor, editId) => {
        const ownerSessionId = visibleSessionId();
        if (!ownerSessionId || anchor?.dataset.sessionId && anchor.dataset.sessionId !== ownerSessionId) return;
        closeFairyPopovers();
        removeTimerPop();
        timerPopEditId = editId || null;
        timerPop = make('div', 'fairy-timer-pop', { role: 'dialog', 'aria-label': '定时发送', 'data-session-id': ownerSessionId });
        const head = make('div', 'fairy-timer-pop-head');
        const headTitle = make('span'); headTitle.textContent = '本对话的定时发送';
        head.append(headTitle);
        const all = make('button', 'fairy-timer-act', { type: 'button', 'data-danger': '' }); all.textContent = '取消本对话全部';
        all.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          if (ownerSessionId !== visibleSessionId()) { closeTimerPop(); return; }
          clearAllSchedules(ownerSessionId);
          showFairyToast('已取消本对话的定时发送');
        });
        head.appendChild(all);
        const list = make('div', 'fairy-timer-list');
        timerPop.append(head, list);
        document.body.appendChild(timerPop);
        renderTimerPop();
        const rect = anchor.getBoundingClientRect();
        timerPop.style.left = Math.max(8, Math.min(window.innerWidth - 320 - 8, rect.left)) + 'px';
        timerPop.style.bottom = (window.innerHeight - rect.top + 8) + 'px';
        timerPop.style.top = 'auto';
        timerPop.setAttribute('data-open', '');
      };
      const renderTimerBar = () => {
        const card = composerCardNode();
        const sessionId = visibleSessionId();
        const items = sessionSchedules(sessionId);
        if (timerBar && timerBar.dataset.sessionId !== sessionId) {
          timerBar.remove(); timerBar = null; removeTimerPop();
          document.querySelector('.fairy-send-menu')?.remove();
        }
        if (!card || !card.parentElement || !items.length) {
          if (timerBar) { timerBar.remove(); timerBar = null; }
          card?.removeAttribute('data-fairy-has-timers');
          removeTimerPop();
          return;
        }
        if (!timerBar || !timerBar.isConnected || timerBar.parentElement !== card.parentElement) {
          if (timerBar) timerBar.remove();
          timerBar = make('div', 'fairy-timer-bar', { role: 'status', 'data-session-id': sessionId });
          const ico = make('span', 'fairy-timer-ico'); ico.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l2.8 1.8"/></svg>';
          const label = make('span', 'fairy-timer-label'); label.textContent = '定时';
          const meta = make('button', 'fairy-timer-meta', { type: 'button', title: '查看全部定时消息' });
          const actions = make('div', 'fairy-timer-actions');
          const edit = make('button', 'fairy-timer-act', { type: 'button' }); edit.textContent = '改时间';
          const now = make('button', 'fairy-timer-act', { type: 'button' }); now.textContent = '直接发送';
          const withdraw = make('button', 'fairy-timer-act', { type: 'button' }); withdraw.textContent = '撤回';
          const del = make('button', 'fairy-timer-act', { type: 'button', 'data-danger': '' }); del.textContent = '删除';
          actions.append(edit, now, withdraw, del);
          const preview = make('span', 'fairy-timer-preview');
          timerBar.append(ico, label, meta, preview, actions);
          meta.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            if (sessionId !== visibleSessionId()) { renderTimerBar(); return; }
            if (timerPop) closeTimerPop(); else openTimerPop(timerBar);
          });
          edit.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            if (sessionId !== visibleSessionId()) { renderTimerBar(); return; }
            const item = firstScheduled();
            if (item) openTimerPop(timerBar, item.id);
          });
          now.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            if (sessionId !== visibleSessionId()) { renderTimerBar(); return; }
            const item = firstScheduled();
            if (item) fireScheduled(item.id, true);
          });
          withdraw.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            if (sessionId !== visibleSessionId()) { renderTimerBar(); return; }
            const item = firstScheduled();
            if (item) withdrawScheduled(item.id);
          });
          del.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            if (sessionId !== visibleSessionId()) { renderTimerBar(); return; }
            const item = firstScheduled();
            if (!item) return;
            cancelScheduled(item.id);
            showFairyToast('已删除定时消息');
          });
          card.before(timerBar);
        }
        const meta = timerBar.querySelector('.fairy-timer-meta');
        const next = items[0];
        const status = next.state === 'failed' ? '发送失败 · 可重试' : next.state === 'sending' ? '发送中…' : fmtScheduledTime(next.at);
        const metaText = items.length > 1 ? items.length + ' 条 · ' + status : status;
        const preview = timerBar.querySelector('.fairy-timer-preview');
        const previewText = next.text.replace(/\s+/g, ' ').trim();
        if (preview && preview.textContent !== previewText) preview.textContent = previewText;
        if (preview) preview.title = next.error || next.text;
        if (meta && meta.textContent !== metaText) meta.textContent = metaText;
        if (meta) meta.title = '查看本对话 ' + items.length + ' 条定时消息';
        timerBar.querySelectorAll('.fairy-timer-act').forEach((btn) => {
          if (btn.textContent === '改时间' || btn.textContent === '直接发送' || btn.textContent === '撤回' || btn.textContent === '删除') {
            btn.disabled = next.state === 'sending';
            const tip = items.length > 1 ? '对最近一条 ' + fmtClock(next.at) + ' 的定时消息' : fmtClock(next.at) + ' 的定时消息';
            btn.title = btn.textContent + '（' + tip + '）';
          }
        });
        setAttrIf(card, 'data-fairy-has-timers', '');
      };
      const removeScheduled = (item) => {
        if (item.timer) window.clearTimeout(item.timer);
        const index = scheduledSends.indexOf(item);
        if (index >= 0) scheduledSends.splice(index, 1);
        saveSchedules();
        renderTimerBar();
        if (timerPop) renderTimerPop();
      };
      const withdrawScheduled = (id) => {
        const item = sessionSchedules().find((entry) => entry.id === id);
        if (!item || item.state === 'sending') return;
        if (readComposerText().trim()) {
          showFairyToast('输入框已有内容，请先保存草稿再撤回'); return;
        }
        if (!writeComposerText(item.text)) { showFairyToast('撤回失败，定时消息已保留'); return; }
        removeScheduled(item);
        showFairyToast('已撤回，内容已放回本对话输入框');
      };
      const cancelScheduled = (id) => {
        const item = sessionSchedules().find((entry) => entry.id === id);
        if (item && item.state !== 'sending') removeScheduled(item);
      };
      const clearAllSchedules = (sessionId = visibleSessionId()) => {
        if (sessionId !== visibleSessionId()) return;
        sessionSchedules(sessionId).filter((item) => item.state !== 'sending').forEach(removeScheduled);
      };
      const armScheduled = (item) => {
        if (item.timer) window.clearTimeout(item.timer);
        if (item.state !== 'pending' || timersDisposed) return;
        const delay = Math.max(0, item.at - Date.now());
        item.timer = window.setTimeout(() => {
          if (item.at > Date.now()) armScheduled(item);
          else fireScheduled(item.id, false);
        }, Math.min(delay, 2147483000));
      };
      const fireScheduled = async (id, early) => {
        const item = scheduledSends.find((entry) => entry.id === id);
        if (!item || timersDisposed || item.state === 'sending') return;
        if (early && item.sessionId !== visibleSessionId()) return;
        if (item.timer) window.clearTimeout(item.timer);
        item.timer = 0;
        item.state = 'sending'; item.error = '';
        saveSchedules(); renderTimerBar(); if (timerPop) renderTimerPop();
        let reference;
        const request = { controller: new AbortController(), reference: null };
        timerRequests.add(request);
        try {
          const sessions = ctx.get('sessions');
          if (!sessions || !item.sessionId) throw new Error('原会话不可用');
          reference = sessions.retain(item.sessionId, { source: 'fairyScheduledSend', signal: request.controller.signal });
          request.reference = reference;
          const binding = await reference.ready;
          if (timersDisposed) return;
          if (binding.sessionId !== item.sessionId) throw new Error('会话身份不匹配');
          const result = await binding.session.prompt([{ type: 'text', text: item.text }], 'queue', request.controller.signal, item.requestId);
          if (timersDisposed) return;
          if (!result?.ok) throw new Error(result?.error?.message || result?.error?.code || '宿主未确认接收');
          removeScheduled(item);
          showFairyToast(early ? '定时消息已提前提交到原对话' : '定时消息已提交到原对话');
        } catch (error) {
          if (timersDisposed) return;
          item.state = 'failed'; item.error = String(error?.message || error);
          saveSchedules(); renderTimerBar(); if (timerPop) renderTimerPop();
          showFairyToast('定时发送未确认，消息已保留，请在原对话重试');
        } finally {
          timerRequests.delete(request);
          reference?.release();
        }
      };
      const scheduleComposerSendAt = (timestamp) => {
        const sessionId = visibleSessionId();
        const text = readComposerText();
        if (!sessionId) { showFairyToast('当前对话尚未就绪'); return; }
        if (!text.trim()) { showFairyToast('请先输入要发送的内容'); return; }
        if (!Number.isFinite(timestamp) || timestamp <= Date.now()) { showFairyToast('请选择未来的发送时间'); return; }
        const card = composerCardNode();
        const attachmentSlot = card?.querySelector('[data-slot="conversation.input.attachments"]');
        if (attachmentSlot?.childElementCount) {
          showFairyToast('定时发送仅支持文字，请先移除附件'); return;
        }
        if (sessionSchedules(sessionId).length >= 5) { showFairyToast('每个对话最多安排 5 条定时消息'); return; }
        const item = { id: 'fairy-timer-' + crypto.randomUUID(), requestId: crypto.randomUUID(), at: timestamp, text, sessionId, timer: 0, state: 'pending', error: '' };
        scheduledSends.push(item);
        saveSchedules(); armScheduled(item); renderTimerBar();
        if (timerPop) renderTimerPop();
        if (sessionId === visibleSessionId() && readComposerText() === text) writeComposerText('');
        showFairyToast('本对话已安排在 ' + fmtScheduledTime(timestamp) + ' 发送（需保持页面打开）');
      };
      const restoreSchedules = () => {
        try {
          const saved = JSON.parse(window.sessionStorage.getItem(TIMER_STORAGE_KEY) || '[]');
          if (!Array.isArray(saved)) return;
          for (const item of saved) {
            if (!item || typeof item.id !== 'string' || typeof item.sessionId !== 'string'
              || typeof item.text !== 'string' || !item.text.trim() || !Number.isFinite(item.at)) continue;
            // Refreshing an in-flight request cannot prove whether the Host
            // admitted it. Keep it visible for manual retry, never resend blindly.
            item.state = item.state === 'sending' ? 'failed' : item.state === 'pending' ? 'pending' : 'failed';
            if (typeof item.requestId !== 'string') item.requestId = crypto.randomUUID();
            item.timer = 0;
            scheduledSends.push(item);
            armScheduled(item);
          }
        } catch (error) { /* invalid tab storage does not block the composer */ }
      };
      track(() => {
        timersDisposed = true;
        for (const request of timerRequests) { request.controller.abort(); request.reference?.release(); }
        timerRequests.clear();
        saveSchedules();
        scheduledSends.forEach((item) => { if (item.timer) window.clearTimeout(item.timer); });
        timerBar?.remove(); removeTimerPop();
      });
      const openSendMenu = (anchor, x, y) => {
        closeFairyPopovers();
        const old = document.querySelector('.fairy-send-menu'); if (old) old.remove();
        const menuSessionId = activeSessionId();
        const menu = make('div', 'fairy-send-menu', { 'data-open': '' });
        const queue = make('button', 'fairy-send-menu-item', { type: 'button' }); queue.textContent = '排队发送';
        queue.addEventListener('click', async (event) => {
          event.preventDefault(); event.stopPropagation();
          menu.remove();
          const text = readComposerText();
          if (!text.trim()) { showFairyToast('请先输入要发送的内容'); return; }
          const card = composerCardNode();
          const hasAttachment = Boolean(card && card.querySelector('.uV2eYG_attachments, [data-composer-attachment], [data-attachment-id]'));
          let queued = false; let attempted = false;
          // Use the host's own queue mode instead of clicking the send button:
          // a click follows the "繁忙时发送行为" setting (often 插话), which is
          // why 排队发送 used to fire immediately.
          if (!hasAttachment) {
            try {
              const sessions = ctx.get('sessions');
              const sessionId = activeSessionId();
              const binding = sessionId && sessions && sessions.binding && sessions.binding(sessionId);
              const session = binding && binding.session;
              if (session && typeof session.prompt === 'function') {
                attempted = true;
                const result = await session.prompt([{ type: 'text', text }], 'queue');
                if (result && result.ok) {
                  queued = true;
                  writeComposerText('');
                  showFairyToast('已排队发送');
                } else {
                  // Never fall back to a plain send here: that would repeat the
                  // original bug (immediate send) after a failed queue.
                  showFairyToast('排队失败：' + ((result && result.error && result.error.code) || '未知错误'));
                }
              }
            } catch (error) { /* handled below */ }
          }
          if (queued || attempted) return;
          const target = document.querySelector('.uV2eYG_primary, .fairy-send');
          if (target && !target.disabled) target.click();
        });
        const head = make('div', 'fairy-send-menu-head'); head.textContent = '定时发送（输入框内容）';
        const times = make('div', 'fairy-send-times');
        [5, 15, 30, 60].forEach((minutes) => {
          const item = make('button', 'fairy-send-menu-item', { type: 'button' }); item.textContent = minutes + ' 分钟后';
          item.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            menu.remove();
            if (menuSessionId === activeSessionId()) scheduleComposerSendAt(Date.now() + minutes * 60000);
          });
          times.appendChild(item);
        });
        const timeHead = make('div', 'fairy-send-menu-head'); timeHead.textContent = '指定时间（24 小时制）';
        const timeRow = make('div', 'fairy-send-time-row');
        const timeInput = make('input', 'fairy-send-time', { type: 'time', step: '60', 'aria-label': '定时发送时间' });
        const keepMenuOpen = (event) => { event.stopPropagation(); };
        timeRow.addEventListener('pointerdown', keepMenuOpen);
        timeInput.addEventListener('pointerdown', keepMenuOpen);
        timeInput.addEventListener('click', keepMenuOpen);
        const timeGo = make('button', 'fairy-send-menu-item', { type: 'button' }); timeGo.textContent = '定时';
        timeGo.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          const value = timeInput.value || '';
          const match = /^(\d{1,2}):(\d{2})$/.exec(value);
          if (!match) { showFairyToast('请先选择时间'); return; }
          const target = new Date();
          target.setHours(Number(match[1]), Number(match[2]), 0, 0);
          if (target.getTime() <= Date.now()) target.setDate(target.getDate() + 1);
          menu.remove();
          if (menuSessionId === activeSessionId()) scheduleComposerSendAt(target.getTime());
        });
        timeRow.append(timeInput, timeGo);
        menu.append(queue, head, times, timeHead, timeRow);
        if (sessionSchedules().length) {
          const manage = make('button', 'fairy-send-menu-item', { type: 'button' }); manage.textContent = '管理本对话 ' + sessionSchedules().length + ' 条定时消息';
          manage.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); menu.remove(); openTimerPop(anchor); });
          menu.appendChild(manage);
        }
        document.body.appendChild(menu);
        const rect = menu.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(window.innerWidth - rect.width - 8, x)) + 'px';
        menu.style.top = Math.max(8, Math.min(window.innerHeight - rect.height - 8, y)) + 'px';
      };
      const closeFairyPopovers = () => {
        document.querySelectorAll('.fairy-model-pop[data-open], .fairy-ctx-pop[data-open], .fairy-mthink-pop[data-open]')
          .forEach((node) => node.removeAttribute('data-open'));
        document.querySelectorAll('.fairy-send-menu').forEach((node) => node.remove());
        document.querySelectorAll('.fairy-timer-pop').forEach((node) => node.remove());
        timerPop = null;
      };
      let inputs = {};
      const centerHeroEye = () => {
        if (ROOT.getAttribute('data-fairy-surface') !== 'hero') {
          ROOT.style.removeProperty('--fairy-hero-lift');
          return;
        }
        const hero = q('.fairy-hero'); const eye = q('.fairy-hero-eye');
        const composer = q('[data-fairy-composer]');
        if (!hero || !eye || !composer) return;
        const body = q('.wSkVaW_scrollBody') || q('.pXSMma_root');
        const top = Math.max(0, body ? body.getBoundingClientRect().top : 0);
        const composerTop = composer.getBoundingClientRect().top;
        if (composerTop <= top + 80) return;
        const target = top + (composerTop - top) * 0.42;
        // Measure with the lift neutralised. The transform is now applied on
        // phones too, so subtracting a previous lift from an already-lifted
        // rect would drift (and used to run away when the transform was gated
        // to desktop). Writing then reading in one frame never paints.
        ROOT.style.setProperty('--fairy-hero-lift', '0px');
        const er = eye.getBoundingClientRect();
        const baseCenter = er.top + er.height / 2;
        const lift = Math.round(Math.max(-520, Math.min(260, target - baseCenter)));
        ROOT.style.setProperty('--fairy-hero-lift', lift + 'px');
      };
      let chatWidthObserver = null;
      let chatWidthStyleObserver = null;
      let lastAppliedChatWidth = 0;
      let widthDragging = false;
      let applyPreferredChatWidth = null;
      const CHAT_WIDTH_PRESETS = { standard: 880, wide: 1080, full: 0 };
      const ensureChatResizer = () => {
        const col = q('.EvIC1a_column');
        if (!col) return;
        const availableWidth = () => {
          const parent = col.parentElement;
          if (!parent) return Math.max(0, window.innerWidth - 80);
          const style = window.getComputedStyle(parent);
          const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
          return Math.max(0, Math.round(parent.clientWidth - pad - 80));
        };
        const savedWidth = () => {
          const stored = Number(fairySettings.chatWidthPx);
          if (Number.isFinite(stored) && stored > 0) return stored;
          try {
            const raw = localStorage.getItem('dsh-fairy-chat-width');
            const n = raw === null ? NaN : Number(raw);
            return Number.isFinite(n) ? n : null;
          } catch (error) { return null; }
        };
        const currentIntended = () => {
          if (widthDragging) {
            const live = Number(col.dataset.fairyIntendedW);
            if (Number.isFinite(live) && live > 0) return live;
          }
          const preset = fairySettings.chatWidth;
          if (preset === 'full') return availableWidth();
          if (preset === 'wide') return Math.min(CHAT_WIDTH_PRESETS.wide, availableWidth());
          if (preset === 'standard') return Math.min(CHAT_WIDTH_PRESETS.standard, availableWidth());
          const remembered = Number(col.dataset.fairyIntendedW);
          if (Number.isFinite(remembered) && remembered > 0) return remembered;
          return savedWidth() || CHAT_WIDTH_PRESETS.standard;
        };
        // One writer for the column width. The host occasionally re-renders
        // and drops the inline width, so the style observer re-applies the
        // remembered target instead of reading back the clamped value.
        const applyWidth = (width) => {
          if (!col.isConnected) return;
          const intended = Math.round(width);
          col.dataset.fairyIntendedW = String(intended);
          if (ROOT.hasAttribute('data-fairy-compact')) {
            col.style.removeProperty('width');
            col.style.maxWidth = '100%';
            lastAppliedChatWidth = 0;
            return;
          }
          const max = availableWidth();
          const value = Math.max(Math.min(480, max), Math.min(max, intended));
          col.style.width = value + 'px';
          col.style.maxWidth = '100%';
          lastAppliedChatWidth = value;
        };
        applyPreferredChatWidth = () => applyWidth(currentIntended());
        const markCustom = (value) => {
          // Persist to the host so a width dragged on the desktop shows up on
          // the phone; the local mirror is written by writeFairySettings.
          writeFairySettings({ chatWidth: 'custom', chatWidthPx: Math.round(value) });
          try { window.localStorage.removeItem('dsh-fairy-chat-width'); } catch (error) { /* ignore */ }
        };
        const resetWidth = () => {
          writeFairySettings({ chatWidth: 'standard' });
          try { window.localStorage.removeItem('dsh-fairy-chat-width'); } catch (error) { /* ignore */ }
          delete col.dataset.fairyIntendedW;
          applyWidth(CHAT_WIDTH_PRESETS.standard);
        };
        const addGrip = (side) => {
          if (col.querySelector('.fairy-chat-resizer-' + side)) return;
          const grip = make('div', 'fairy-chat-resizer fairy-chat-resizer-' + side, {
            title: '拖动调整对话宽度（双击恢复标准宽度）',
            'aria-label': side === 'left' ? '从左侧调整对话宽度' : '从右侧调整对话宽度',
          });
          let startX = 0; let startW = 0; let dragging = false; let draggedWidth = 0;
          grip.addEventListener('pointerdown', (event) => {
            event.preventDefault(); event.stopPropagation();
            dragging = true; widthDragging = true; draggedWidth = 0; startX = event.clientX; startW = col.getBoundingClientRect().width;
            try { grip.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          });
          grip.addEventListener('pointermove', (event) => {
            if (!dragging) return;
            event.preventDefault();
            const dx = event.clientX - startX;
            const width = Math.max(0, side === 'left' ? startW - dx * 2 : startW + dx * 2);
            applyWidth(width);
            draggedWidth = Number(col.dataset.fairyIntendedW) || width;
          });
          const stop = (event) => {
            if (!dragging) return;
            dragging = false;
            widthDragging = false;
            // Persist once on release; writing localStorage on every
            // pointermove made the drag jittery on slower devices.
            if (draggedWidth) { markCustom(draggedWidth); applyWidth(draggedWidth); draggedWidth = 0; }
            else applyWidth(currentIntended());
            try { grip.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          };
          grip.addEventListener('pointerup', stop);
          grip.addEventListener('pointercancel', stop);
          grip.addEventListener('dblclick', resetWidth);
          col.appendChild(grip);
        };
        if (!col.dataset.fairyWidthInit) {
          col.dataset.fairyWidthInit = '1';
          lastAppliedChatWidth = 0;
          applyWidth(currentIntended());
        }
        addGrip('left');
        addGrip('right');
        if (!col.dataset.fairyWidthWatch && window.MutationObserver) {
          col.dataset.fairyWidthWatch = '1';
          if (chatWidthStyleObserver) chatWidthStyleObserver.disconnect();
          chatWidthStyleObserver = new MutationObserver(() => {
            if (!col.isConnected || ROOT.hasAttribute('data-fairy-compact')) return;
            if (!col.style.width) { window.requestAnimationFrame(() => applyWidth(currentIntended())); return; }
            if (!lastAppliedChatWidth) return;
            const current = Math.round(col.getBoundingClientRect().width);
            if (Math.abs(current - lastAppliedChatWidth) > 2) {
              window.requestAnimationFrame(() => applyWidth(currentIntended()));
            }
          });
          chatWidthStyleObserver.observe(col, { attributes: true, attributeFilter: ['style'] });
        }
        if (!col.dataset.fairyWidthClamp && window.ResizeObserver) {
          col.dataset.fairyWidthClamp = '1';
          const parent = col.parentElement;
          if (parent) {
            if (chatWidthObserver) chatWidthObserver.disconnect();
            chatWidthObserver = new ResizeObserver(() => {
              // The dock/sidebar changed the available width: re-apply the
              // remembered target instead of reading the clamped value back.
              applyWidth(currentIntended());
            });
            chatWidthObserver.observe(parent);
          }
        }
      };

      const ensureWings = (card) => {
        if (wings && wings.card !== card) clearWings();
        if (wings && wings.card === card) {
          if (card.isConnected && wings.left.isConnected && wings.right.isConnected) return;
          clearWings();
        }
        const left = make('div', 'fairy-wing fairy-wing-l', { 'aria-hidden': 'true' });
        const project = make('div', 'fairy-wrow fairy-wrow-project', { 'data-fairy-row': 'project' });
        const folder = icon(FOLDER); folder.setAttribute('class', 'fairy-ic');
        const projectName = make('span', 'fairy-project-name');
        const projectChev = icon(CHEVRON); projectChev.setAttribute('class', 'fairy-chev');
        project.append(folder, projectName, projectChev);
        project.addEventListener('click', () => {
          if (openWorkspaceMenu(project)) project.removeAttribute('data-static');
          else project.setAttribute('data-static', '');
        });

        const perm = make('div', 'fairy-wrow fairy-wrow-perm', { 'data-fairy-row': 'permission' });
        const modeChip = make('div', 'fairy-chip fairy-chip-mode');
        const modeIcon = icon(MODE_ICON); modeIcon.setAttribute('class', 'fairy-ic');
        const modeName = make('span', 'fairy-mode-name');
        modeChip.append(modeIcon, modeName);
        modeChip.title = '切换模式 / Agent preset';
        activate(modeChip, () => openModeMenu(modeChip));

        const permChip = make('div', 'fairy-chip fairy-chip-perm');
        const dot = make('i', 'fairy-dot');
        const permName = make('span', 'fairy-perm-name');
        const permChev = icon(CHEVRON); permChev.setAttribute('class', 'fairy-chev');
        permChip.append(dot, permName, permChev);
        permChip.title = '切换访问权限';
        activate(permChip, () => openPermissionMenu(permChip));
        perm.append(modeChip, permChip);

        // Two separate buttons: file picker and slash commands. Same three-row
        // left wing (project / perm / tools); each chip reuses the existing
        // mobile-upload and mobile-command paths instead of inventing new ones.
        const tools = make('div', 'fairy-wrow fairy-wrow-tools fairy-tools-split', { 'data-fairy-row': 'tools' });
        const attach = make('div', 'fairy-chip fairy-tools-attach');
        const plus = icon('M8 3.2v9.6M3.2 8h9.6'); plus.setAttribute('class', 'fairy-ic');
        const attachName = make('span', 'fairy-tool-name'); attachName.textContent = '附件';
        attach.append(plus, attachName);
        attach.title = '添加文件';
        activate(attach, () => {
          const input = card.querySelector('input[type="file"]');
          if (input) { input.click(); return; }
          if (!clickNative('.uV2eYG_add')) return;
          window.setTimeout(() => {
            const item = [...document.querySelectorAll('[role="menuitem"], button')]
              .find((node) => /^(File|添加文件|文件|Add file)(?:\s|$)/i.test((node.innerText || '').trim()));
            if (item) item.click();
          }, 150);
        });
        const cmd = make('div', 'fairy-chip fairy-tools-cmd');
        const slash = make('span', 'fairy-ic fairy-cmd-slash'); slash.textContent = '/'; slash.setAttribute('aria-hidden', 'true');
        const cmdName = make('span', 'fairy-tool-name'); cmdName.textContent = '命令';
        cmd.append(slash, cmdName);
        cmd.title = '命令（斜杠指令）';
        activate(cmd, () => {
          // Native "+" first: it opens the command menu at the caret and keeps
          // whatever is already typed. See openCommandMenu for the old bug.
          openCommandMenuOrToast(card);
        });
        tools.append(attach, cmd);
        left.append(project, perm, tools);

        const right = make('div', 'fairy-wing fairy-wing-r', { 'aria-hidden': 'true' });
        const ctxRow = make('div', 'fairy-wrow fairy-wrow-ctx', { 'data-fairy-row': 'context' });
        const ctxDot = make('span', 'fairy-ctx-dot');
        const ctxWave = make('div', 'fairy-wave');
        for (let i = 0; i < 16; i += 1) {
          const bar = make('i');
          bar.style.setProperty('--i', String(i));
          bar.style.setProperty('--h', (6 + ((i * 7) % 14)) + 'px');
          ctxWave.append(bar);
        }
        ctxWave.prepend(ctxDot);
        ctxRow.appendChild(ctxWave);
        ctxRow.title = '上下文占用';
        let ctxPop = null;
        const ctxStat = (parent, label, value) => {
          const row = make('div', 'fairy-ctx-stat');
          const k = make('span', 'fairy-ctx-stat-k');
          k.textContent = label;
          const v = make('span', 'fairy-ctx-stat-v');
          v.textContent = value;
          row.append(k, v);
          parent.appendChild(row);
        };
        const ctxSection = (title) => {
          const box = make('div', 'fairy-ctx-section');
          const head = make('div', 'fairy-ctx-sect-title');
          head.textContent = title;
          box.appendChild(head);
          return box;
        };
        const openCtxPop = () => {
          const info = readContextInfo();
          const stats = readSessionStats();
          const pct = info && info.pct != null ? info.pct : null;
          if (!ctxPop) {
            ctxPop = make('div', 'fairy-ctx-pop', { role: 'dialog', 'aria-label': '上下文占用' });
            document.body.appendChild(ctxPop);
          }
          ctxPop.textContent = '';
          const head = make('div', 'fairy-ctx-pop-head');
          head.textContent = pct == null ? '上下文占用' : '上下文占用 ' + Math.round(pct) + '%';
          const detail = make('div', 'fairy-ctx-detail');
          if (info && info.used != null) {
            detail.textContent = info.total != null
              ? ('~' + fmtTokens(info.used) + ' / ' + fmtTokens(info.total) + ' tokens')
              : ('~' + fmtTokens(info.used) + ' tokens');
          } else {
            detail.textContent = pct == null ? '暂无数据 · 发送一条消息后显示' : Math.round(pct) + '%';
          }
          const bar = make('div', 'fairy-ctx-meter');
          const fill = make('i');
          fill.style.width = (pct == null ? 0 : Math.max(0, Math.min(100, pct))) + '%';
          if (pct != null) fill.style.background = contextColor(pct);
          bar.appendChild(fill);
          const contextBox = ctxSection('上下文');
          if (info && info.breakdown) {
            ctxStat(contextBox, '系统', fmtTokens(info.breakdown.systemTokens));
            ctxStat(contextBox, '工具', fmtTokens(info.breakdown.toolsTokens));
            ctxStat(contextBox, '消息', fmtTokens(info.breakdown.messageTokens));
          } else {
            ctxStat(contextBox, '已用', info && info.used != null ? fmtTokens(info.used) : '—');
            ctxStat(contextBox, '窗口', info && info.total != null ? fmtTokens(info.total) : '—');
          }
          // Performance: first-token latency and output speed were the two
          // numbers the stock context popover never showed on PC.
          const perfBox = ctxSection('性能 · 本会话');
          const ttft = stats && stats.ttftSteps > 0 ? stats.ttftMs / stats.ttftSteps : null;
          const tps = stats && stats.decodeMs > 0 ? stats.decodeTokens / (stats.decodeMs / 1000) : null;
          ctxStat(perfBox, '首 token 平均', fmtDuration(ttft));
          ctxStat(perfBox, '输出速度', tps == null ? '—' : tps.toFixed(1) + ' tok/s');
          ctxStat(perfBox, '模型用时', stats ? fmtDuration(stats.llmMs) : '—');
          ctxStat(perfBox, '工具用时', stats ? fmtDuration(stats.toolMs) : '—');
          ctxStat(perfBox, '轮次 / 步数', stats ? (stats.turns + ' 轮 · ' + stats.steps + ' 步') : '—');
          // Provider-reported token usage (cache read/write) as a session total.
          const usage = info && info.usage;
          let cacheBlock = null;
          if (usage) {
            const uncached = Number(usage.uncachedInputTokens) || 0;
            const cacheRead = Number(usage.cacheReadTokens) || 0;
            const cacheWrite = Number(usage.cacheWriteTokens) || 0;
            const output = Number(usage.outputTokens) || 0;
            const promptTotal = uncached + cacheRead + cacheWrite;
            const hitPct = promptTotal > 0 ? Math.round(cacheRead / promptTotal * 100) : null;
            const cache = make('div', 'fairy-ctx-cache');
            const cacheHead = make('div', 'fairy-ctx-cache-head');
            cacheHead.textContent = 'Token 用量 · 会话累计';
            cache.appendChild(cacheHead);
            const grid = make('div', 'fairy-ctx-cache-grid');
            [['缓存命中', fmtTokens(cacheRead) + (hitPct == null ? '' : ' · ' + hitPct + '%')], ['缓存写入', fmtTokens(cacheWrite)], ['未缓存输入', fmtTokens(uncached)], ['输出', fmtTokens(output)]]
              .forEach(([label, value]) => {
                const cell = make('div', 'fairy-ctx-cache-cell');
                const k = make('span', 'fairy-ctx-cache-k');
                k.textContent = label;
                const v = make('span', 'fairy-ctx-cache-v');
                v.textContent = value;
                cell.append(k, v);
                grid.appendChild(cell);
              });
            cache.appendChild(grid);
            cacheBlock = cache;
          }
          const compress = make('button', 'fairy-ctx-compress', { type: 'button' });
          compress.textContent = '压缩上下文';
          compress.addEventListener('click', async (event) => {
            event.preventDefault(); event.stopPropagation();
            if (compress.getAttribute('data-busy') === '1') return;
            const sessionId = activeSessionId();
            let session;
            try {
              const sessions = ctx.get('sessions');
              const binding = sessionId && sessions && sessions.binding && sessions.binding(sessionId);
              session = binding && binding.session;
            } catch (error) { /* fall through */ }
            if (session && typeof session.command === 'function') {
              compress.setAttribute('data-busy', '1'); compress.disabled = true; compress.textContent = '压缩中…';
              try {
                const result = await session.command('/compact');
                const matched = !!(result && result.ok === true && result.value && result.value.matched !== false);
                if (matched) {
                  compress.textContent = '已提交压缩';
                  window.setTimeout(() => { if (ctxPop && ctxPop.hasAttribute('data-open')) ctxPop.removeAttribute('data-open'); }, 500);
                } else {
                  compress.textContent = '压缩失败';
                  window.setTimeout(() => { compress.textContent = '压缩上下文'; compress.disabled = false; compress.removeAttribute('data-busy'); }, 1600);
                }
              } catch (error) {
                compress.textContent = '压缩失败';
                window.setTimeout(() => { compress.textContent = '压缩上下文'; compress.disabled = false; compress.removeAttribute('data-busy'); }, 1600);
              }
              return;
            }
            const add = card.querySelector('.uV2eYG_add');
            if (add) add.click();
            window.setTimeout(() => {
              const item = [...document.querySelectorAll('[role="menuitem"], button')]
                .filter((node) => !node.closest('.fairy-ctx-pop'))
                .find((node) => /^(压缩上下文|压缩|Compact)/i.test((node.innerText || '').trim()));
              if (item) item.click();
            }, 150);
            ctxPop.removeAttribute('data-open');
          });
          ctxPop.append(head, detail, bar, contextBox, perfBox, ...(cacheBlock ? [cacheBlock] : []), compress);
          ctxPop.setAttribute('data-open', '1');
          placeFloating(ctxPop, ctxRow, { width: 360, maxHeight: Math.min(560, window.innerHeight - 24) });
        };
        ctxRow.style.pointerEvents = 'auto';
        ctxWave.style.pointerEvents = 'auto';
        ctxRow.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          if (ctxPop && ctxPop.hasAttribute('data-open')) { ctxPop.removeAttribute('data-open'); return; }
          openCtxPop();
        });

        // Two side-by-side chip buttons, same family as the wing-l mode /
        // permission chips: the wide one selects the model, the narrow one
        // toggles agent teamwork. Each has its own handler; stock DSH's team
        // row inside the native model menu stays hidden while Fairy is on.
        const modelRow = make('div', 'fairy-wrow fairy-wrow-model', { 'data-fairy-row': 'model' });
        const modelChip = make('div', 'fairy-chip fairy-model-chip');
        const modelName = make('span', 'fairy-model-name');
        const modelChev = icon(CHEVRON); modelChev.setAttribute('class', 'fairy-chev');
        modelChip.append(modelName, modelChev);
        modelChip.title = '选择模型';
        const teamBtn = make('button', 'fairy-chip fairy-chip-team fairy-team-btn', {
          type: 'button', 'aria-pressed': 'false', 'data-on': 'false', 'data-available': 'false',
          title: '启用智能体团队协作',
        });
        const teamDot = make('i', 'fairy-team-dot');
        const teamName = make('span', 'fairy-team-name'); teamName.textContent = '团队';
        teamBtn.append(teamDot, teamName);
        modelRow.append(modelChip, teamBtn);
        let modelPop = null;
        let modelPopGeneration = 0;
        const closeModelPop = () => { modelPopGeneration++; if (modelPop) modelPop.removeAttribute('data-open'); };
        const openModelPop = async (anchor) => {
          const dirs = ctx.get('modelDirectories');
          const sessionId = activeSessionId();
          const generation = ++modelPopGeneration;
          const isCurrent = () => !timersDisposed && card.isConnected && composerCardNode() === card && sessionId === activeSessionId()
            && generation === modelPopGeneration && modelPop?.hasAttribute('data-open');
          const place = () => placeFloating(modelPop, anchor || modelRow, { width: 340, maxHeight: Math.min(460, window.innerHeight - 24) });
          if (!modelPop) {
            modelPop = make('div', 'fairy-model-pop', { role: 'dialog', 'aria-label': '选择模型' });
            document.body.appendChild(modelPop);
          }
          modelPop.textContent = '';
          const head = make('div', 'fairy-model-pop-head');
          head.textContent = '选择模型';
          const list = make('div', 'fairy-model-pop-list');
          const loading = make('div', 'fairy-model-empty');
          loading.textContent = '模型列表加载中…';
          list.appendChild(loading);
          modelPop.append(head, list);
          modelPop.setAttribute('data-open', '1');
          place();
          if (!dirs || !sessionId) {
            loading.textContent = '模型列表暂不可用';
            return;
          }
          try {
            const directory = dirs.directoryFor(sessionId);
            await directory.load?.();
            if (!isCurrent()) return;
            const snap = directory.store.getSnapshot();
            const groups = Array.isArray(snap.groups) ? snap.groups : [];
            const current = snap.current || {};
            list.textContent = '';
            groups.forEach((group) => {
              const models = Array.isArray(group.models) ? group.models : [];
              if (!models.length) return;
              const label = make('div', 'fairy-model-group');
              label.textContent = group.name || group.label || group.id || '';
              list.appendChild(label);
              models.forEach((model) => {
                const btn = make('button', 'fairy-model-option', { type: 'button' });
                btn.textContent = model.name || model.label || model.id || '';
                btn.setAttribute('data-on', current.provider === group.id && current.model === model.id ? 'true' : 'false');
                btn.addEventListener('click', async (event) => {
                  event.preventDefault(); event.stopPropagation();
                  if (!isCurrent()) return;
                  const snapshot = directory.store.getSnapshot();
                  if (snapshot.pending || snapshot.status === 'selecting') return;
                  btn.disabled = true;
                  const latest = snapshot.current;
                  const effort = model.reasoning?.efforts?.some((level) => level.id === latest?.reasoningEffort)
                    ? latest.reasoningEffort : model.reasoning?.defaultEffort;
                  try {
                    const result = await directory.select({
                      provider: group.id, model: model.id,
                      ...(effort === undefined ? {} : { reasoningEffort: effort }),
                    });
                    if (!isCurrent()) return;
                    if (!result?.ok) { showFairyToast('模型切换失败'); btn.disabled = false; return; }
                    closeModelPop();
                    queueValues();
                  } catch (error) {
                    if (isCurrent()) { showFairyToast('模型切换失败'); btn.disabled = false; }
                  }
                });
                list.appendChild(btn);
              });
            });
            if (!list.children.length) {
              const empty = make('div', 'fairy-model-empty');
              empty.textContent = '模型列表暂不可用';
              list.appendChild(empty);
            }
            place();
          } catch (error) {
            if (!isCurrent()) return;
            list.textContent = '';
            const empty = make('div', 'fairy-model-empty');
            empty.textContent = '模型列表暂不可用';
            list.appendChild(empty);
          }
        };
        activate(modelChip, () => { if (modelPop && modelPop.hasAttribute('data-open')) closeModelPop(); else openModelPop(modelChip); });

        // One painter for every seat this parameter is mirrored into (right
        // wing + phone row). No optimistic state beyond the in-flight request:
        // the durable projection is the single source of truth.
        let mobileTeamBtn = null;
        const paintTeam = (enabled, available) => {
          for (const btn of [teamBtn, mobileTeamBtn]) {
            if (!btn) continue;
            const on = available && !!enabled;
            setAttrIf(btn, 'data-on', String(on));
            setAttrIf(btn, 'aria-pressed', String(on));
            setAttrIf(btn, 'data-available', String(!!available));
            const title = !available ? '当前会话不支持团队协作'
              : on ? '智能体团队协作：开（点击关闭）' : '智能体团队协作：关（点击开启）';
            if (btn.title !== title) btn.title = title;
          }
        };
        const toggleTeam = async (event) => {
          event.preventDefault(); event.stopPropagation();
          if (teamBusy) return;
          const state = readTeamMode();
          if (!state.sessionId || !state.available) {
            showFairyToast('当前会话不可切换团队协作');
            return;
          }
          teamBusy = true;
          teamBtn.disabled = true;
          if (mobileTeamBtn) mobileTeamBtn.disabled = true;
          teamSeen = { sessionId: state.sessionId, enabled: !state.enabled };
          paintTeam(!state.enabled, true);
          try {
            let teams = null;
            try { teams = ctx.get('remote.agentTeams'); } catch (error) { /* older host */ }
            if (!teams) {
              const remote = ctx.get('remote');
              teams = remote && (remote.agentTeams
                || (typeof remote.get === 'function' ? remote.get('agentTeams') : null));
            }
            const result = teams && typeof teams.setEnabled === 'function'
              ? await teams.setEnabled(state.sessionId, !state.enabled) : null;
            if (!result || !result.ok) {
              teamSeen = { sessionId: state.sessionId, enabled: state.enabled };
              paintTeam(state.enabled, true);
              const detail = result && result.error && result.error.message ? '：' + result.error.message : '';
              showFairyToast('团队协作切换失败' + detail);
            }
          } catch (error) {
            teamSeen = { sessionId: state.sessionId, enabled: state.enabled };
            paintTeam(state.enabled, true);
            showFairyToast('团队协作切换失败');
          } finally {
            teamBusy = false;
            teamBtn.disabled = false;
            if (mobileTeamBtn) mobileTeamBtn.disabled = false;
            queueValues();
          }
        };
        teamBtn.addEventListener('click', toggleTeam);

        const thinkRow = make('div', 'fairy-wrow fairy-wrow-think', { 'data-fairy-row': 'thinking' });
        const thinkBar = make('div', 'fairy-bar fairy-think-bar is-live', {
          role: 'slider', tabindex: '0', 'aria-label': '思考强度', 'aria-valuemin': '0', 'aria-valuemax': '0',
        });
        const thinkFill = make('i', 'fairy-bar-fill');
        const thinkEdge = make('i', 'fairy-bar-edge');
        const knob = make('i', 'fairy-bar-knob');
        thinkBar.append(thinkFill, thinkEdge, knob);
        thinkRow.appendChild(thinkBar);
        thinkRow.title = '拖动或用方向键调整思考强度';
        let thinkSelectionSeq = 0;
        let thinkDragging = false;
        let dragIdentity = '';
        let reasoning = { sessionId: undefined, current: null, levels: [], selectedId: undefined, key: '' };
        let mobileThinkBtns = [];
        const pctForLevel = (index) => reasoning.levels.length > 1 ? index * 100 / (reasoning.levels.length - 1) : 0;
        const levelIndexAt = (pct) => Math.round(Math.max(0, Math.min(100, pct)) * Math.max(0, reasoning.levels.length - 1) / 100);
        const pctFromThinkEvent = (event) => {
          const rect = thinkBar.getBoundingClientRect();
          return rect.width ? ((event.clientX - rect.left) / rect.width) * 100 : 0;
        };
        const paintThink = (pct) => {
          setBar(thinkBar, thinkFill, thinkEdge, knob, pctForLevel(levelIndexAt(pct)));
        };
        const reasoningIdentity = () => [reasoning.sessionId, reasoning.current?.provider, reasoning.current?.model, reasoning.key].join('|');
        const setEffortDirect = async (level, identity) => {
          const { sessionId, current, levels } = reasoning;
          if (!sessionId || !current || sessionId !== activeSessionId() || (identity && identity !== reasoningIdentity())
            || !levels.some((entry) => entry.id === level)) return false;
          try {
            const directory = ctx.get('modelDirectories').directoryFor(sessionId);
            const snapshot = directory.store.getSnapshot();
            if (snapshot.pending || snapshot.status === 'selecting') return false;
            const latest = snapshot.current;
            if (!latest || latest.provider !== current.provider || latest.model !== current.model) return false;
            const result = await directory.select({ provider: current.provider, model: current.model, reasoningEffort: level });
            return !!result?.ok;
          } catch (error) { return false; }
        };
        const chooseThink = (index, identity = reasoningIdentity()) => {
          const level = reasoning.levels[index];
          if (!level || reasoning.busy || identity !== reasoningIdentity()) return;
          const selectionSeq = ++thinkSelectionSeq;
          thinkManualUntil = Date.now() + 900;
          paintThink(pctForLevel(index));
          setEffortDirect(level.id, identity).then((ok) => {
            if (timersDisposed || !card.isConnected || composerCardNode() !== card || selectionSeq !== thinkSelectionSeq
              || identity !== reasoningIdentity() || reasoning.sessionId !== activeSessionId()) return;
            thinkManualUntil = 0;
            if (!ok) showFairyToast('思考强度切换失败');
            queueValues();
          });
        };
        const syncReasoning = (state) => {
          reasoning = state;
          const disabled = state.levels.length === 0 || state.busy;
          const key = state.key;
          if (thinkBar.dataset.levels !== key) {
            thinkBar.dataset.levels = key;
            thinkBar.querySelectorAll('.fairy-think-dot,.fairy-think-band').forEach((node) => node.remove());
            state.levels.forEach((level, index) => {
              const dot = make('i', 'fairy-think-dot', { 'data-level': level.id, title: level.name || level.id });
              dot.style.left = pctForLevel(index) + '%';
              thinkBar.insertBefore(dot, knob);
              if (index < state.levels.length - 1) {
                const band = make('i', 'fairy-think-band');
                band.style.left = ((index + 0.5) * 100 / (state.levels.length - 1)) + '%';
                thinkBar.insertBefore(band, knob);
              }
            });
            mobileThinkPop.textContent = '';
            mobileThinkBtns = state.levels.map((level, index) => {
              const btn = make('button', 'fairy-mthink-option', { type: 'button', role: 'menuitemradio', 'data-level': level.id });
              btn.textContent = level.name || level.id;
              btn.title = level.description || level.id;
              btn.addEventListener('click', (event) => {
                event.preventDefault(); event.stopPropagation();
                chooseThink(index);
                mobileThinkPop.removeAttribute('data-open');
              });
              mobileThinkPop.appendChild(btn);
              return btn;
            });
          }
          const index = state.levels.findIndex((level) => level.id === state.selectedId);
          const label = index >= 0 ? state.levels[index].name || state.selectedId : !state.levels.length ? '无思考档位' : state.selectedId || '供应商默认';
          if (mobileThinkText.textContent !== label) mobileThinkText.textContent = label;
          mobileThinkBtn.disabled = disabled;
          setAttrIf(thinkBar, 'aria-disabled', String(disabled));
          setAttrIf(thinkBar, 'tabindex', disabled ? '-1' : '0');
          setAttrIf(thinkBar, 'aria-valuemax', String(Math.max(0, state.levels.length - 1)));
          setAttrIf(thinkBar, 'aria-valuenow', String(Math.max(0, index)));
          setAttrIf(thinkBar, 'aria-valuetext', label);
          const title = disabled ? '当前模型没有可配置的思考档位' : '思考强度：' + label + ' · ' + state.levels.map((level) => level.name || level.id).join(' / ');
          if (thinkBar.title !== title) thinkBar.title = title;
          if (!thinkDragging && Date.now() >= thinkManualUntil) setBar(thinkBar, thinkFill, thinkEdge, knob, pctForLevel(Math.max(0, index)));
          mobileThinkBtns.forEach((button) => {
            const on = button.dataset.level === state.selectedId;
            setAttrIf(button, 'data-on', String(on)); setAttrIf(button, 'aria-checked', String(on));
          });
          thinkBar.querySelectorAll('.fairy-think-dot').forEach((dot) => setAttrIf(dot, 'data-on', String(dot.dataset.level === state.selectedId)));
        };
        thinkBar.addEventListener('pointerdown', (event) => {
          if (!reasoning.levels.length || reasoning.busy) return;
          event.preventDefault(); event.stopPropagation();
          thinkDragging = true; dragIdentity = reasoningIdentity(); thinkRow.setAttribute('data-dragging', '1');
          try { thinkBar.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          paintThink(pctFromThinkEvent(event));
        });
        thinkBar.addEventListener('pointermove', (event) => {
          if (!thinkDragging) return;
          event.preventDefault(); paintThink(pctFromThinkEvent(event));
        });
        const cancelThink = () => { thinkDragging = false; thinkRow.removeAttribute('data-dragging'); queueValues(); };
        thinkBar.addEventListener('pointerup', (event) => {
          if (!thinkDragging) return;
          const index = levelIndexAt(pctFromThinkEvent(event));
          thinkDragging = false; thinkRow.removeAttribute('data-dragging');
          try { thinkBar.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          if (dragIdentity === reasoningIdentity()) chooseThink(index, dragIdentity);
          else queueValues();
        });
        thinkBar.addEventListener('pointercancel', cancelThink);
        thinkBar.addEventListener('keydown', (event) => {
          const index = Math.max(0, reasoning.levels.findIndex((level) => level.id === reasoning.selectedId));
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? reasoning.levels.length - 1
            : ['ArrowRight', 'ArrowUp'].includes(event.key) ? Math.min(reasoning.levels.length - 1, index + 1)
              : ['ArrowLeft', 'ArrowDown'].includes(event.key) ? Math.max(0, index - 1) : null;
          if (reasoning.busy || next === null || next < 0) return;
          event.preventDefault(); chooseThink(next);
        });
        right.append(ctxRow, modelRow, thinkRow);

        // Mobile: compact workspace / mode / permission chips replace the wings.
        const mobileChips = make('div', 'fairy-mobile-chips');
        const mProject = make('div', 'fairy-chip fairy-mchip');
        const mProjectName = make('span', 'fairy-mchip-name');
        mProject.append(mProjectName);
        mProject.title = '切换工作区';
        activate(mProject, () => openWorkspaceMenu(mProject));
        const mMode = make('div', 'fairy-chip fairy-mchip');
        const mModeName = make('span', 'fairy-mchip-name');
        mMode.append(mModeName);
        mMode.title = '切换模式';
        activate(mMode, () => openModeMenu(mMode));
        const mPerm = make('div', 'fairy-chip fairy-mchip');
        const mPermName = make('span', 'fairy-mchip-name');
        mPerm.append(mPermName);
        mPerm.title = '切换访问权限';
        activate(mPerm, () => openPermissionMenu(mPerm));
        mobileChips.append(mProject, mMode, mPerm);

        // Mobile second row: model · thinking · command · upload.
        const mobileRow = make('div', 'fairy-mobile-row');
        const mobileModelBtn = make('button', 'fairy-chip fairy-mobile-modelbtn', { type: 'button', 'aria-haspopup': 'dialog', title: '选择模型' });
        const mobileModel = make('span', 'fairy-mobile-model');
        const mobileModelCaret = icon(CHEVRON); mobileModelCaret.setAttribute('class', 'fairy-chev');
        mobileModelBtn.append(mobileModel, mobileModelCaret);
        const mobileThinkBtn = make('button', 'fairy-chip fairy-mobile-thinkbtn', { type: 'button', 'aria-haspopup': 'menu', title: '思考深度' });
        const mobileThinkText = make('span', 'fairy-mobile-effort'); mobileThinkText.textContent = '最高';
        const mobileThinkCaret = icon(CHEVRON); mobileThinkCaret.setAttribute('class', 'fairy-chev');
        mobileThinkBtn.append(mobileThinkText, mobileThinkCaret);
        const mobileCmd = make('button', 'fairy-chip fairy-mobile-cmd', { type: 'button', title: '命令' });
        mobileCmd.innerHTML = '<span aria-hidden="true">/</span>';
        const mobileUpload = make('button', 'fairy-chip fairy-mobile-upload', { type: 'button', 'aria-label': '上传文件', title: '上传文件' });
        mobileUpload.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/></svg>';
        // Phone mirrors the same parameter in a compact seat next to the model
        // button; both seats share the projection read and the toggle handler.
        mobileTeamBtn = make('button', 'fairy-chip fairy-mobile-team', {
          type: 'button', 'aria-pressed': 'false', 'data-on': 'false', 'data-available': 'false',
          title: '启用智能体团队协作',
        });
        const mTeamDot = make('i', 'fairy-team-dot');
        const mTeamName = make('span', 'fairy-team-name'); mTeamName.textContent = '团队';
        mobileTeamBtn.append(mTeamDot, mTeamName);
        mobileTeamBtn.addEventListener('click', toggleTeam);
        mobileRow.append(mobileModelBtn, mobileTeamBtn, mobileThinkBtn, mobileCmd, mobileUpload);
        const blurComposer = () => { const active = document.activeElement; if (active && active !== document.body && typeof active.blur === 'function') active.blur(); };
        mobileModelBtn.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          closeFairyPopovers();
          blurComposer();
          if (modelPop && modelPop.hasAttribute('data-open')) closeModelPop(); else openModelPop(mobileModelBtn);
        });
        mobileRow.addEventListener('pointerdown', (event) => { if (event.target.closest('button')) blurComposer(); }, { passive: true });

        const mobileThinkPop = make('div', 'fairy-mthink-pop', { role: 'menu' });
        document.body.appendChild(mobileThinkPop);
        mobileThinkBtn.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          closeFairyPopovers();
          blurComposer();
          const open = mobileThinkPop.hasAttribute('data-open');
          if (open) { mobileThinkPop.removeAttribute('data-open'); return; }
          if (!reasoning.levels.length || reasoning.busy) return;
          mobileThinkPop.setAttribute('data-open', '1');
          placeFloating(mobileThinkPop, mobileThinkBtn, { width: 148, maxHeight: Math.min(320, window.innerHeight - 24) });
        });
        mobileCmd.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          // Same path as desktop: native "+" preserves the draft. Do not blur
          // first — the native handler refocuses the editor and restores the
          // caret span the menu anchors to.
          openCommandMenuOrToast(card);
        });

        mobileUpload.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          blurComposer();
          const fileInput = card.querySelector('input[type="file"]');
          if (fileInput) { fileInput.click(); return; }
          const native = card.querySelector('.uV2eYG_add');
          if (!native) return;
          native.click();
          window.setTimeout(() => {
            const item = [...document.querySelectorAll('[role="menuitem"], button')]
              .find((node) => /^(添加文件|文件|Add file|File)(?:\s|$)/i.test((node.innerText || '').trim()));
            if (item) item.click();
          }, 150);
        });

        card.append(left, right, mobileChips, mobileRow);
        lockPhoneRows(mobileChips, mobileRow);
        const inputScroll = card.querySelector('[data-input-scroll]');
        if (inputScroll && !inputScroll.querySelector('.fairy-input-grip')) {
          const grip = make('div', 'fairy-input-grip', { title: '拖动调整输入框高度 · 单击展开或还原', 'aria-label': '拖动调整输入框高度' });
          const heightChip = make('button', 'fairy-height-chip', { type: 'button', 'aria-label': '调整输入框高度', title: '调整输入框高度' });
          heightChip.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M4.5 6 8 2.5 11.5 6M4.5 10 8 13.5 11.5 10"/></svg><span>调整高度</span>';
          let startY = 0; let startH = 0; let resizing = false; let moved = false;
          let lastHeight = 0; let expanded = false;
          // Tablets get a shorter ceiling: a 1112-tall viewport allowed a 340px
          // editor, which swallows half the conversation. Coarse-pointer wide
          // screens cap at 240 (≈30% of the viewport), desktop keeps 340/42%.
          const coarseWide = () => typeof matchMedia === 'function'
            && matchMedia('(pointer: coarse) and (min-width: 721px)').matches;
          const maxHeight = () => {
            const cap = coarseWide() ? 240 : 340;
            const ratio = coarseWide() ? 0.30 : 0.42;
            return Math.max(90, Math.min(cap, window.innerHeight * ratio));
          };
          const fitHeight = () => {
            const max = maxHeight();
            // Measure the editor content, never the container: growing the
            // container also grows its scrollHeight when the editor fills it,
            // which used to ratchet the box to max height with blank space and
            // clip the lower half on tablets.
            const editor = inputScroll.querySelector('[data-composer-input]');
            const editorContent = editor
              ? Math.max(editor.scrollHeight || 0, Math.round(editor.getBoundingClientRect().height) || 0)
              : inputScroll.scrollHeight;
            const cs = getComputedStyle(inputScroll);
            const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
            const wanted = Math.min(max, Math.max(52, Math.ceil(editorContent + pad)));
            return { wanted, max };
          };
          const setHeight = (height, opts) => {
            const options = opts || {};
            const max = maxHeight();
            const value = Math.max(44, Math.min(max, height));
            inputScroll.style.setProperty('--fairy-input-h', Math.round(value) + 'px');
            if (options.persist) {
              inputScroll.setAttribute('data-fairy-manual-h', '1');
              inputScroll.removeAttribute('data-fairy-autoh');
            } else {
              inputScroll.setAttribute('data-fairy-autoh', '1');
              inputScroll.removeAttribute('data-fairy-manual-h');
            }
            card.style.setProperty('--fairy-input-h', Math.round(value) + 'px');
            card.style.setProperty('--fairy-input-extra', Math.max(0, Math.round(value) - 52) + 'px');
            lastHeight = Math.round(value);
            if (options.persist) {
              try { localStorage.setItem('dsh-fairy-input-height', String(Math.round(value))); } catch (error) { /* ignore */ }
            }
          };
          const resetHeight = () => {
            inputScroll.style.removeProperty('--fairy-input-h');
            inputScroll.removeAttribute('data-fairy-manual-h');
            inputScroll.removeAttribute('data-fairy-autoh');
            card.style.removeProperty('--fairy-input-h');
            card.style.removeProperty('--fairy-input-extra');
            lastHeight = 0;
            try { localStorage.removeItem('dsh-fairy-input-height'); } catch (error) { /* ignore */ }
          };
          try {
            const saved = Number(localStorage.getItem('dsh-fairy-input-height') || '');
            if (saved >= 44) setHeight(saved, { persist: true });
          } catch (error) { /* ignore */ }
          // Round 3 (#2): when the text outgrows the box, grow it automatically
          // up to the ceiling above (42vh desktop / 30vh + 240px cap on tablets). Only writes when the target moves by >4px, so typing
          // does not trigger a layout per keystroke.
          const syncFit = () => {
            if (!inputScroll.isConnected) return;
            if (inputScroll.hasAttribute('data-fairy-manual-h')) {
              toggleAttrIf(card, 'data-fairy-overflow', inputScroll.scrollHeight > inputScroll.clientHeight + 6);
              return;
            }
            const { wanted, max } = fitHeight();
            const current = Math.round(inputScroll.getBoundingClientRect().height);
            if (wanted > current + 4 && wanted > lastHeight + 4) {
              setHeight(wanted, {});
            } else if (!expanded && wanted + 4 < current && inputScroll.getAttribute('data-fairy-autoh')) {
              setHeight(wanted, {});
            }
            const overflowing = inputScroll.scrollHeight > inputScroll.clientHeight + 6;
            toggleAttrIf(card, 'data-fairy-overflow', overflowing);
            if (overflowing && lastHeight >= max - 2) setAttrIf(card, 'data-fairy-overflow', 'max');
          };
          grip.addEventListener('pointerdown', (event) => {
            event.preventDefault(); event.stopPropagation();
            resizing = true; moved = false; startY = event.clientY; startH = inputScroll.getBoundingClientRect().height;
            try { grip.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          });
          grip.addEventListener('pointermove', (event) => {
            if (!resizing) return;
            event.preventDefault();
            if (Math.abs(event.clientY - startY) > 3) {
              moved = true; expanded = false;
              heightChip.removeAttribute('data-expanded');
            }
            setHeight(startH - (event.clientY - startY), { persist: true });
          });
          const stop = (event) => {
            if (!resizing) return;
            resizing = false;
            try { grip.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          };
          grip.addEventListener('pointerup', stop);
          grip.addEventListener('pointercancel', stop);
          grip.addEventListener('click', (event) => {
            if (moved) { moved = false; return; }
            event.preventDefault(); event.stopPropagation();
            if (!expanded) {
              setHeight(maxHeight(), {});
              expanded = true;
              heightChip.setAttribute('data-expanded', '1');
            } else {
              resetHeight();
              expanded = false;
              heightChip.removeAttribute('data-expanded');
            }
          });
          grip.addEventListener('dblclick', () => { resetHeight(); expanded = false; heightChip.removeAttribute('data-expanded'); });
          card.appendChild(grip);
          heightChip.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            if (!expanded) {
              setHeight(maxHeight(), {});
              expanded = true;
              heightChip.setAttribute('data-expanded', '1');
            } else {
              resetHeight();
              expanded = false;
              heightChip.removeAttribute('data-expanded');
            }
          });
          document.body.appendChild(heightChip);
          placeHeightChip = () => {
            if (!heightChip.isConnected) return;
            const cardRect = card.getBoundingClientRect();
            const w = heightChip.offsetWidth || 92;
            heightChip.style.left = Math.round(Math.min(window.innerWidth - w - 10, cardRect.right - w - 12)) + 'px';
            heightChip.style.top = Math.round(Math.max(8, cardRect.top - 30)) + 'px';
          };
          syncHeightAffordance = (rawText) => {
            if (!heightChip.isConnected) return;
            syncFit();
            placeHeightChip();
            const long = (rawText || '').length >= 96;
            const overflow = card.getAttribute('data-fairy-overflow');
            const show = long || overflow;
            if (show) heightChip.setAttribute('data-show', '1'); else heightChip.removeAttribute('data-show');
            if (expanded) heightChip.setAttribute('data-expanded', '1');
          };
          placeInputGrip = () => {
            if (!grip.isConnected) return;
            const top = inputScroll.getBoundingClientRect().top - card.getBoundingClientRect().top;
            // The grip is absolutely positioned against the composer card, so its
            // top must track the input's offset inside the card. Several coarse /
            // compact media rules write `top:0!important`; a plain inline style
            // loses to those, which parked the grip at the card top — visually on
            // the TODO strip above it. An inline !important wins over them and
            // keeps the grip pinned to the input box on tablets and phones.
            grip.style.setProperty('top', Math.max(-4, Math.round(top) - 5) + 'px', 'important');
            if (placeHeightChip) placeHeightChip();
          };
        }

        wings = { card, left, right };
        inputs = { project, projectName, modeName, permName, modelName, ctxWave, thinkBar, thinkFill, thinkEdge, knob, syncReasoning, syncTeam: paintTeam, mobileModel, mobileEffort: mobileThinkText, mobileProjectName: mProjectName, mobileModeName: mModeName, mobilePermName: mPermName };
      };

      const clearWings = () => {
        closeFairyPopovers();
        if (!wings) return;
        reasoningUnsubscribe?.(); reasoningUnsubscribe = null; reasoningDirectory = null;
        const oldCard = wings.card;
        wings.left.remove(); wings.right.remove(); oldCard.querySelectorAll('.fairy-mobile-chips,.fairy-mobile-row,.fairy-input-grip').forEach(n=>n.remove());
        document.querySelectorAll('.fairy-height-chip, .fairy-mthink-pop').forEach((node)=>node.remove());
        if (oldCard.isConnected) oldCard.removeAttribute(COMPOSER_ATTR);
        wings = null; inputs = {};
      };

      // marker + value sync ──────────────────────────────────────────────
      const q = (sel) => document.querySelector(sel);
      const text = (node) => (node && node.textContent ? node.textContent.trim() : '');

      const readWorkspaceName = () => {
        const heroLabel = q('.pXSMma_workspaceLabel');
        if (heroLabel) return text(heroLabel);
        const selected = q('[data-row-key^="session:"][aria-selected="true"]') || q('.YDXeBa_sessionRow.YDXeBa_selected');
        if (selected) {
          const group = selected.closest('.bhn1Oq_groupSection');
          const project = group && group.querySelector('.YDXeBa_projectText');
          if (project) return text(project);
        }
        const firstProject = q('[data-row-key^="workspace:"] .YDXeBa_projectText');
        return firstProject ? text(firstProject) : '';
      };

      const fmtTokens = (n) => n == null ? '—' : n >= 1e6 ? ((n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M') : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(Math.round(n));
      const fmtDuration = (ms) => ms == null || !Number.isFinite(ms) ? '—' : ms >= 60000 ? ((ms / 60000).toFixed(1) + ' min') : ms >= 1000 ? ((ms / 1000).toFixed(2) + ' s') : Math.round(ms) + ' ms';
      const mixRgb = (from, to, t, alpha) => { const ch = (i) => Math.round(from[i] + (to[i] - from[i]) * t); return `rgba(${ch(0)}, ${ch(1)}, ${ch(2)}, ${alpha})`; };
      const contextColor = (pct, alpha = 1) => {
        const t = Math.max(0, Math.min(1, (pct == null ? 0 : pct) / 100));
        const start = ROOT.getAttribute('data-fairy-theme') === 'light' ? [27, 52, 70] : [232, 247, 255];
        return mixRgb(start, [226, 85, 92], Math.pow(t, 1.15), alpha);
      };
      const visibleSessionId = () => {
        const card = composerCardNode();
        const seen = card?.closest('[data-conversation-session]')
          || [...document.querySelectorAll('[data-conversation-session]')].find((node) => node.getClientRects().length);
        return seen?.getAttribute('data-conversation-session') || undefined;
      };
      const activeSessionId = () => {
        const card = composerCardNode();
        const seen = card?.closest('[data-conversation-session]')
          || [...document.querySelectorAll('[data-conversation-session]')].find((node) => node.getClientRects().length);
        const id = seen && seen.getAttribute('data-conversation-session');
        if (id) return id;
        try {
          const sessions = ctx.get('sessions');
          const byId = sessions?.list?.getSnapshot?.()?.byId || {};
          const items = Object.values(byId);
          const main = items.find((item) => item && !item.blank && (item.retainedBy?.mainView || 0) > 0)
            || items.find((item) => item && (item.retainedBy?.mainView || 0) > 0);
          return main?.id;
        } catch (error) { return undefined; }
      };
      const readContextInfo = () => {
        const sessionId = activeSessionId();
        let pressure; let breakdown; let usage = null;
        try {
          const sessions = ctx.get('sessions');
          const binding = sessionId && sessions && sessions.binding && sessions.binding(sessionId);
          const projections = binding && binding.session && binding.session.projections;
          if (projections && typeof projections.faceOf === 'function') {
            pressure = projections.faceOf('contextPressure').getSnapshot();
            breakdown = projections.faceOf('contextBreakdown').getSnapshot();
          }
          if (pressure === undefined) {
            const cached = sessions?.list?.getSnapshot?.()?.projectionsBySession?.[sessionId]?.values;
            pressure = cached && cached.contextPressure;
            breakdown = breakdown || (cached && cached.contextBreakdown);
          }
          try {
            if (binding && binding.session && binding.session.projections && typeof binding.session.projections.faceOf === 'function') {
              const face = binding.session.projections.faceOf('tokenUsage');
              const snap = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : null;
              if (snap && typeof snap === 'object') usage = snap;
            }
          } catch (error) { /* older hosts may not expose tokenUsage */ }
        } catch (error) { /* fall through */ }
        const used = pressure && (pressure.projectedTokens ?? pressure.pressureTokens);
        const total = pressure && pressure.contextWindow;
        if (typeof used === 'number' && typeof total === 'number' && total > 0) {
          return { pct: Math.max(0, Math.min(100, Math.round(used / total * 100))), used, total, breakdown: breakdown || null, usage };
        }
        if (typeof used === 'number') return { pct: null, used, total: null, breakdown: breakdown || null, usage };
        const btn = document.querySelector('[data-composer-dock="true"] .JObwrW_root button') || document.querySelector('.JObwrW_root button');
        if (!btn) return null;
        const own = (btn.textContent || '').trim();
        const match = own.match(/(\d+(?:\.\d+)?)\s*%/) || (btn.getAttribute('aria-label') || '').match(/(\d+(?:\.\d+)?)\s*%/);
        if (!match) return null;
        return { pct: Math.max(0, Math.min(100, parseFloat(match[1]))), used: null, total: null, breakdown: null };
      };
      // Session-wide performance fold written by the host's sessionStats
      // projection: turns/steps, model & tool wall time, and the per-step
      // first-token / decode accumulators behind the stock stats dialog.
      const readSessionStats = () => {
        const sessionId = activeSessionId();
        try {
          const sessions = ctx.get('sessions');
          const binding = sessionId && sessions && sessions.binding && sessions.binding(sessionId);
          const projections = binding && binding.session && binding.session.projections;
          if (projections && typeof projections.faceOf === 'function') {
            const face = projections.faceOf('sessionStats');
            const snap = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : null;
            if (snap && typeof snap === 'object') return snap;
          }
          const cached = sessions?.list?.getSnapshot?.()?.projectionsBySession?.[sessionId]?.values;
          const stats = cached && cached.sessionStats;
          if (stats && typeof stats === 'object') return stats;
        } catch (error) { /* older hosts may not expose sessionStats */ }
        return null;
      };
      const readContext = () => { const info = readContextInfo(); return info && info.pct != null ? info.pct : null; };

      // Agent teamwork (agent集群) is a durable per-root-Session selection in
      // the `agentTeam` projection. Read the same face the native model-menu
      // switch uses; a short-lived overlay covers the round-trip of setEnabled.
      let teamBusy = false;
      let teamSeen = null;
      const readTeamMode = () => {
        const sessionId = activeSessionId();
        if (!sessionId) return { sessionId: null, available: false, enabled: false };
        let available = false;
        let enabled = false;
        try {
          const sessions = ctx.get('sessions');
          const listed = sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
          if (listed?.origin === 'subagent') return { sessionId, available: false, enabled: false };
          const binding = sessions?.binding?.(sessionId);
          const face = binding?.session?.projections?.faceOf?.('agentTeam');
          let snap = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : null;
          if (!snap || typeof snap.enabled !== 'boolean') {
            const cached = sessions?.list?.getSnapshot?.()?.projectionsBySession?.[sessionId]?.values?.agentTeam;
            if (cached && typeof cached.enabled === 'boolean') snap = cached;
          }
          if (snap && typeof snap.enabled === 'boolean') {
            available = true;
            enabled = snap.enabled;
          }
        } catch (error) { /* projection may not be mounted yet */ }
        if (teamSeen && teamSeen.sessionId !== sessionId) teamSeen = null;
        if (teamSeen && teamSeen.sessionId === sessionId) {
          if (available && enabled === teamSeen.enabled) teamSeen = null;
          else { available = true; enabled = teamSeen.enabled; }
        }
        return { sessionId, available, enabled };
      };

      let reasoningDirectory = null;
      let reasoningUnsubscribe = null;
      const readReasoning = () => {
        const sessionId = activeSessionId();
        let directory;
        try { if (sessionId) directory = ctx.get('modelDirectories')?.directoryFor(sessionId); } catch (error) { /* session scope may be mounting */ }
        if (directory !== reasoningDirectory) {
          reasoningUnsubscribe?.(); reasoningUnsubscribe = null;
          reasoningDirectory = directory;
          if (directory) {
            reasoningUnsubscribe = directory.store.subscribe(queueValues);
            directory.load().then(queueValues, queueValues);
          }
        }
        const state = directory?.store.getSnapshot();
        const current = state?.current || null;
        const group = state?.groups?.find((entry) => entry.id === current?.provider);
        const model = group?.models?.find((entry) => entry.id === current?.model);
        const levels = Array.isArray(model?.reasoning?.efforts) ? model.reasoning.efforts.filter((level) => typeof level.id === 'string') : [];
        return { sessionId, current, levels, busy: !!state?.pending || state?.status === 'selecting', selectedId: current?.reasoningEffort ?? model?.reasoning?.defaultEffort,
          key: JSON.stringify(levels.map(({ id, name, description }) => [id, name, description])) };
      };
      track(() => reasoningUnsubscribe?.());

      const setWave = (wave, pct) => {
        if (!wave) return;
        const bars = [...wave.children].filter((node) => node.tagName === 'I');
        const value = pct == null ? 0 : Math.max(0, Math.min(100, pct));
        const lit = Math.round((value / 100) * bars.length);
        const lightTheme = ROOT.getAttribute('data-fairy-theme') === 'light';
        bars.forEach((bar, index) => {
          const on = index < lit;
          bar.classList.toggle('on', on);
          if (on) {
            bar.style.setProperty('background', contextColor(value, 0.62 + 0.38 * (index / Math.max(1, lit - 1))), 'important');
            bar.style.setProperty('opacity', '0.95', 'important');
          } else {
            const tint = 0.14 + 0.12 * (index / Math.max(1, bars.length - 1));
            bar.style.setProperty('background', lightTheme ? `rgba(27, 52, 70, ${tint.toFixed(2)})` : `rgba(164, 186, 202, ${tint.toFixed(2)})`, 'important');
            bar.style.setProperty('opacity', '1', 'important');
          }
        });
        wave.setAttribute('data-empty', pct == null ? 'true' : 'false');
        wave.style.setProperty('--fairy-pct', value + '%');
      };

      const setBar = (bar, fill, edge, knobNode, pct) => {
        if (!bar) return;
        const value = pct == null ? 0 : Math.max(0, Math.min(100, pct));
        bar.style.setProperty('--fairy-pct', value + '%');
        bar.setAttribute('data-empty', pct == null ? 'true' : 'false');
      };

      // ── composer decoration: structure first, values later ─────────────
      // A route switch remounts the native composer. The MutationObserver
      // callback below runs as a microtask, before the browser paints, so the
      // wings are appended in that same tick and the stock DSH composer is
      // never drawn. Everything else (labels, meters, measurements) settles
      // in the next animation frame and only writes when a value changed.
      let composerCard = null;
      let composerRoot = null;
      let chromeRoots = [];
      let sendDisplayMode = '';
      let sendDisplayCard = null;
      const refreshChromeRoots = () => {
        chromeRoots = [
          q('[data-composer-seat]'),
          q('.hHd-Xa_root'),
          q('[data-slot="conversation.header"]'),
          q('.VOzbGW_overlay'),
          q('.sm-panelModal'),
        ].filter(Boolean);
      };
      const inChrome = (node) => {
        if (!node) return false;
        for (const root of chromeRoots) {
          if (root === node) return true;
          if (root.isConnected && root.contains(node)) return true;
        }
        return false;
      };

      // Native STOP vs SEND detection. DSH's InputBar switches its primary
      // button between a filled <rect> STOP icon (aria-label 停止生成, locale
      // independent via the rect) and the send arrow; it never sets
      // data-running. While running it can render TWO .uV2eYG_primary buttons
      // (interruptible STOP + primary), so "the first one" is not necessarily
      // the send button. Read the real DOM signal instead of guessing.
      const SEND_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
      const STOP_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3"/></svg>';
      const nativePrimaries = (card) => card ? Array.prototype.slice.call(card.querySelectorAll('.uV2eYG_primary')) : [];
      const isStopButton = (btn) => {
        if (!btn) return false;
        const label = btn.getAttribute('aria-label') || '';
        return Boolean(btn.querySelector('svg rect')) || /停止|暂停|stop|abort|halt/i.test(label);
      };
      const stopTarget = (card) => nativePrimaries(card).find(isStopButton) || null;
      const sendTarget = (card) => {
        const list = nativePrimaries(card);
        return list.find((btn) => !isStopButton(btn)) || list[list.length - 1] || null;
      };
      // Which session this composer belongs to: prefer the host's own marker
      // on the conversation host, then the visible/active session helpers.
      const cardSessionId = (card) => {
        const host = card && card.closest ? card.closest('[data-conversation-session]') : null;
        return (host && host.getAttribute('data-conversation-session')) || visibleSessionId() || activeSessionId();
      };
      // Service-level stop. The native STOP button already calls DSH's scoped
      // cancel (queue-preserving) — use it when mounted. During restore/replay
      // the native button may not exist yet; fall back to the same session's
      // cancel() service so pausing never depends on a single DOM proxy.
      const requestStop = (card) => {
        const stop = stopTarget(card);
        if (stop && !stop.disabled) { stop.click(); return true; }
        try {
          const sessionId = cardSessionId(card);
          const sessions = ctx.get('sessions');
          const binding = sessionId && sessions && sessions.binding && sessions.binding(sessionId);
          if (binding && binding.session && typeof binding.session.cancel === 'function') {
            const result = binding.session.cancel();
            if (result && typeof result.catch === 'function') result.catch(() => {});
            return true;
          }
        } catch (error) { /* fall through: no service path available */ }
        return false;
      };

      const ensureFairySend = (card) => {
        let fairySend = card.querySelector('.fairy-send');
        if (fairySend) return fairySend;
        fairySend = make('button', 'fairy-send', { type: 'button', 'aria-label': '发送消息' });
        fairySend.innerHTML = SEND_SVG;
        fairySend.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          const stop = stopTarget(card);
          if (stop || ROOT.hasAttribute('data-fairy-running')) { requestStop(card); return; }
          const target = sendTarget(card);
          if (target && !target.disabled) target.click();
        });
        fairySend.addEventListener('contextmenu', (event) => {
          event.preventDefault(); event.stopPropagation();
          const native = sendTarget(card);
          if (!native) return;
          try { ROOT.removeAttribute('data-fairy-model-auto'); } catch (error) { /* ignore */ }
          native.dispatchEvent(new MouseEvent('contextmenu', {
            bubbles: true, cancelable: true, view: window, button: 2, buttons: 2,
            clientX: event.clientX, clientY: event.clientY,
          }));
        });
        card.appendChild(fairySend);
        return fairySend;
      };

      const ensureNativeMarkers = (card) => {
        const tools = card.querySelector('.uV2eYG_tools');
        if (tools) {
          setAttrIf(tools, 'data-fairy-native-tools', '');
          const add = tools.querySelector('.uV2eYG_add');
          if (add) setAttrIf(add, 'data-fairy-add', '');
          const modesEl = tools.querySelector('.uV2eYG_modes');
          if (modesEl) setAttrIf(modesEl, 'data-fairy-modes', '');
        }
        const trailing = card.querySelector('.uV2eYG_trailing');
        if (trailing) {
          setAttrIf(trailing, 'data-fairy-trailing', '');
          const send = trailing.querySelector('.uV2eYG_primary');
          if (send) setAttrIf(send, 'data-fairy-send', '');
        }
        const scroll = card.querySelector('[data-input-scroll]');
        if (scroll) setAttrIf(scroll, 'data-fairy-input', '');
        const modelBtn = q('[data-slot="conversation.input.model"] button');
        if (modelBtn) setAttrIf(modelBtn, 'data-fairy-model-trigger', '');
      };

      const updateRunningFlag = (card) => {
        if (!card || !card.isConnected) return;
        const primaries = nativePrimaries(card);
        const fairySend = card.querySelector('.fairy-send');
        if (!primaries.length || !fairySend) return;
        // The session is "running" when a native STOP button is present.
        // DSH renders STOP as a filled <rect> / stop aria-label and never sets
        // data-running; relying on that attribute left data-fairy-running off
        // and the proxy stuck as a send arrow during replay/restore.
        const stop = stopTarget(card);
        const running = Boolean(stop);
        const action = stop || sendTarget(card);
        toggleAttrIf(ROOT, 'data-fairy-running', running);
        const iconKey = running ? 'stop' : 'send';
        if (fairySend.getAttribute('data-fairy-icon') !== iconKey) {
          fairySend.setAttribute('data-fairy-icon', iconKey);
          fairySend.innerHTML = running ? STOP_SVG : SEND_SVG;
          setAttrIf(fairySend, 'aria-label', running ? '停止生成' : '发送消息');
        }
        if (action && fairySend.disabled !== !!action.disabled) fairySend.disabled = !!action.disabled;
        setAttrIf(fairySend, 'data-running', running ? 'true' : '');
        // A narrow chat column (both sidebars open on a tablet) uses the phone
        // composition, where the native primary already sits at the card edge
        // and the right-side chips shift for it. In that state the tablet
        // proxy must stand down — otherwise its 232px wing offset parks the
        // send in the middle of the composer, next to 记忆开.
        const compact = ROOT.hasAttribute('data-fairy-compact');
        const tabletTouch = !compact && window.innerWidth > 720
          && (((navigator.maxTouchPoints || 0) > 0) || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches));
        const mode = tabletTouch ? 'fairy' : 'native';
        const displayKey = compact ? mode + ':compact' : mode;
        if (sendDisplayCard !== card || sendDisplayMode !== displayKey) {
          sendDisplayCard = card;
          sendDisplayMode = displayKey;
          // Hide/show every native primary, not just the first: while
          // interruptible DSH renders STOP and SEND side by side.
          for (const native of primaries) {
            if (mode === 'fairy') native.style.setProperty('display', 'none', 'important');
            // In a compact column the coarse-pointer stylesheet hides the
            // native primary; the phone composition needs it back, and only an
            // inline !important can outrank that rule.
            else if (compact) native.style.setProperty('display', 'inline-flex', 'important');
            else native.style.removeProperty('display');
          }
          if (mode === 'fairy') fairySend.style.setProperty('display', 'inline-flex', 'important');
          else fairySend.style.removeProperty('display');
        }
      };

      const syncComposerStructure = () => {
        syncSurfaceFlags();
        refreshChromeRoots();
        const card = q('[data-composer-card]');
        if (!card) {
          renderTimerBar();
          if (composerCard) { clearWings(); composerCard = null; composerRoot = null; resetValueCache(); }
          return;
        }
        if (card !== composerCard) {
          // A route switch replaces the card and all wing nodes; drop the
          // value cache so the new nodes are filled even with equal values.
          composerCard = card;
          resetValueCache();
        }
        composerRoot = card.parentElement || null;
        if (composerRoot) setAttrIf(composerRoot, 'data-fairy-composer-root', '');
        ensureWings(card);
        if (!card.hasAttribute(COMPOSER_ATTR)) card.setAttribute(COMPOSER_ATTR, '');
        ensureNativeMarkers(card);
        ensureFairySend(card);
        ensureChatResizer();
        // First fully skinned composer: the host splash waits for this mark,
        // so the stock composer never paints between splash and skin.
        if (!ROOT.hasAttribute('data-fairy-ready') && wings && wings.left.isConnected && wings.right.isConnected) {
          ROOT.setAttribute('data-fairy-ready', 'on');
        }
        renderTimerBar();
        updateRunningFlag(card);
      };

      // Values are written only when they actually change, so a settled page
      // performs no DOM writes and triggers no further observer callbacks.
      const lastValues = { workspace: null, mode: null, perm: null, model: null, team: null, effort: null, wave: null, empty: null, placeholder: null, aria: null, mood: null };
      const setTextIf = (node, value) => {
        if (node && node.textContent !== value) node.textContent = value;
      };
      const resetValueCache = () => {
        for (const key of Object.keys(lastValues)) lastValues[key] = null;
        sendDisplayMode = '';
        sendDisplayCard = null;
      };

      const syncComposerValues = () => {
        const card = composerCard;
        if (!card || !card.isConnected || !inputs.projectName) return;

        const workspace = readWorkspaceName();
        if (workspace !== lastValues.workspace) {
          lastValues.workspace = workspace;
          setTextIf(inputs.projectName, workspace || '本会话工作区');
          if (inputs.mobileProjectName) setTextIf(inputs.mobileProjectName, workspace || '本会话工作区');
          const title = workspace ? '工作区：' + workspace : '本会话工作区';
          if (inputs.project.title !== title) inputs.project.title = title;
        }
        toggleAttrIf(inputs.project, 'data-static', !workspaceTrigger());

        const modeSeats = [...document.querySelectorAll('.cubgiG_seat')].filter((node) => node.getClientRects().length);
        const modeBtn = modeSeats.find((node) => node.closest('[data-composer-card]')) || modeSeats[0] || null;
        const modeLabel = text(modeBtn && modeBtn.querySelector('.cubgiG_seatLabel'))
          || text(modeBtn)
          || (modeBtn && (modeBtn.getAttribute('aria-label') || modeBtn.getAttribute('title')))
          || '';
        const resolvedMode = displayLabel(modeLabel || cachedModeLabel) || '标准模式';
        if (modeLabel) {
          cachedModeLabel = modeLabel;
          try { localStorage.setItem('dsh-fairy-mode-label', modeLabel); } catch (error) { /* ignore */ }
        }
        if (resolvedMode !== lastValues.mode) {
          lastValues.mode = resolvedMode;
          setTextIf(inputs.modeName, resolvedMode);
          if (inputs.mobileModeName) setTextIf(inputs.mobileModeName, resolvedMode);
        }

        const perm = q('[data-slot="conversation.input.permission"] button');
        const permLabel = perm && (perm.querySelector('.iWlSmW_triggerLabel') || perm);
        const permAria = (perm && perm.getAttribute('aria-label')) || '';
        const permAriaMatch = permAria.match(/current:\s*(.+)$/i);
        const permText = displayLabel(((permAriaMatch ? permAriaMatch[1] : text(permLabel)) || '').trim()) || '权限';
        if (permText !== lastValues.perm) {
          lastValues.perm = permText;
          setTextIf(inputs.permName, permText);
          if (inputs.mobilePermName) setTextIf(inputs.mobilePermName, permText);
          toggleAttrIf(inputs.project, 'data-permission', !(permAria || (permLabel && text(permLabel))));
        }

        const modelBtn = q('[data-slot="conversation.input.model"] button');
        if (modelBtn) setAttrIf(modelBtn, 'data-fairy-model-trigger', '');
        const modelNameNode = q('[data-slot="conversation.input.model.label"]');
        const modelAria = (modelBtn && modelBtn.getAttribute('aria-label')) || '';
        const modelAriaMatch = modelAria.match(/current\s+(.+?)(?:,\s*reasoning|$)/i);
        const modelLabel = text(modelNameNode) || text(modelBtn && modelBtn.querySelector('._7KE1Ra_triggerLabel')) || (modelAriaMatch ? modelAriaMatch[1].trim() : '');
        if (modelLabel !== lastValues.model) {
          lastValues.model = modelLabel;
          setTextIf(inputs.modelName, modelLabel || '模型');
          if (inputs.mobileModel) setTextIf(inputs.mobileModel, modelLabel || '模型');
        }
        if (inputs.syncReasoning) inputs.syncReasoning(readReasoning());

        const team = readTeamMode();
        const teamKey = [team.sessionId, team.available, team.enabled].join('|');
        if (teamKey !== lastValues.team) {
          lastValues.team = teamKey;
          if (inputs.syncTeam) inputs.syncTeam(team.enabled, team.available);
        }

        const pct = readContext();
        const waveKey = String(pct) + '|' + ROOT.getAttribute('data-fairy-theme');
        if (waveKey !== lastValues.wave) {
          lastValues.wave = waveKey;
          setWave(inputs.ctxWave, pct);
          if (inputs.ctxWave) {
            const waveLabel = pct == null ? '上下文占用' : '上下文占用 ' + Math.round(pct) + '%';
            if (inputs.ctxWave.title !== waveLabel) inputs.ctxWave.title = waveLabel;
            if (inputs.ctxWave.getAttribute('aria-label') !== waveLabel) inputs.ctxWave.setAttribute('aria-label', waveLabel);
          }
        }

        const input = card.querySelector('[data-composer-input]');
        const placeholder = card.querySelector('[data-composer-placeholder]');
        if (input) {
          const rawText = input.tagName === 'TEXTAREA' ? (input.value || '') : (input.innerText || input.textContent || '');
          const empty = rawText.trim() ? 'false' : 'true';
          if (empty !== lastValues.empty) {
            lastValues.empty = empty;
            setAttrIf(input, 'data-fairy-empty', empty);
            setAttrIf(card, 'data-fairy-empty', empty);
          }
          if (syncHeightAffordance) syncHeightAffordance(rawText);
        }
        if (placeholder) {
          const placeholderText = fairySettings.placeholder || HERO_COPY.placeholder;
          if (placeholderText !== lastValues.placeholder) {
            lastValues.placeholder = placeholderText;
            if (placeholder.textContent !== placeholderText) placeholder.textContent = placeholderText;
          }
        }
        if (input && HERO_COPY.placeholder !== lastValues.aria) {
          lastValues.aria = HERO_COPY.placeholder;
          if (input.getAttribute('aria-label') !== HERO_COPY.placeholder) input.setAttribute('aria-label', HERO_COPY.placeholder);
        }
      };

      // Plugin rows only exist while a sidebar panel is open; scanning the
      // whole document for them on every settle was pure waste.
      const syncPluginChrome = () => {
        if (!q('.hHd-Xa_panelTitle, .hHd-Xa_panelRow')) return;
        rememberPluginRows();
        applyPluginVisibility();
      };

      const syncCopy = () => {
        const brand = document.querySelector('.fairy-brand-txt > span');
        if (brand) {
          const next = fairySettings.brandSubText || BRAND_SUB;
          if (brand.textContent !== next) brand.textContent = next;
        }
        const title = document.querySelector('.fairy-hero-title');
        if (title) {
          const a = fairySettings.heroTitleA ?? HERO_COPY.titleA;
          const b = fairySettings.heroTitleB ?? HERO_COPY.titleB;
          const c = fairySettings.heroTitleC ?? HERO_COPY.titleC;
          const key = [a, b, c].join('\u0001');
          if (title.getAttribute('data-fairy-copy') !== key) {
            title.setAttribute('data-fairy-copy', key);
            title.textContent = '';
            title.appendChild(document.createTextNode(a));
            const em = document.createElement('em');
            em.textContent = b;
            title.appendChild(em);
            title.appendChild(document.createTextNode(c));
          }
        }
        const sub = document.querySelector('.fairy-hero-sub');
        if (sub) {
          const next = fairySettings.heroSub || HERO_COPY.sub;
          if (sub.textContent !== next) sub.textContent = next;
        }
        const footer = document.querySelector('.fairy-footer-action span');
        if (footer) {
          const next = fairySettings.footerLabel || '会话与工作区';
          if (footer.textContent !== next) footer.textContent = next;
        }
      };

      const syncSurfaceFlags = () => {
        const hero = Boolean(q('.wSkVaW_composerHero'));
        setAttrIf(ROOT, 'data-fairy-surface', hero ? 'hero' : 'active');
        setAttrIf(q('[data-conversation-scroll]'), 'data-fairy-scroll', '');
        setAttrIf(q('[data-slot="conversation.header"]'), 'data-fairy-header', '');
        setAttrIf(q('[data-slot="sidebar"]'), 'data-fairy-sidebar', '');
        setAttrIf(q('.wSkVaW_heroWorkspaceRow'), 'data-fairy-hero-ws', '');
      };

      // eye motion: random blinks, a half-lid beat, a long close on click, and
      // a held half-lid while the host reports a thinking/working phase.
      let blinkTimer = 0;
      let blinkClearTimer = 0;
      let halfClearTimer = 0;
      let glanceTimer = 0;
      let glanceClearTimer = 0;
      const eyeNode = () => document.querySelector('.fairy-hero .fairy-eye');
      const setLid = (state) => {
        const eye = eyeNode();
        if (!eye) return;
        if (state) eye.setAttribute('data-lid', state);
        else eye.removeAttribute('data-lid');
      };
      const setGlance = (direction) => {
        const eye = eyeNode();
        if (!eye) return;
        if (direction) eye.setAttribute('data-glance', direction);
        else eye.removeAttribute('data-glance');
      };
      const busyPhase = () => Boolean(document.querySelector('[data-phase="thinking"], [data-phase="working"], [data-content-phase="thinking"], [data-content-phase="working"]'));
      const donePhase = () => Boolean(document.querySelector('[data-phase="done"], [data-content-phase="done"], [data-phase="idle"], [data-content-phase="idle"]'));
      // Round 3 (#5): the idle blink/glance loop is a full-effects feature.
      // Low power never starts a timer; high effects wait for data-fairy-perf
      // ="ready" so the first frames stay quiet.
      const fxFull = () => ROOT.getAttribute('data-fairy-fx') === 'full';
      const fxLive = () => fxFull() && ROOT.getAttribute('data-fairy-perf') === 'ready';
      const canBlink = () => fairySettings.eye !== false && fxLive() && !document.hidden && !busyPhase() && !['close', 'half'].includes(eyeNode()?.getAttribute('data-lid') || '');
      const doBlink = () => {
        if (!canBlink()) return;
        setLid('blink');
        window.clearTimeout(blinkClearTimer);
        blinkClearTimer = window.setTimeout(() => setLid(null), 300);
      };
      // Idle half-lid beat: the same half-closed look the screenshot shows,
      // now part of the rotation. Own timer so blink/hover/click never fight
      // over data-lid; syncEye only touches think/soft, so half is safe.
      const doHalf = () => {
        if (!canBlink()) return;
        setLid('half');
        window.clearTimeout(halfClearTimer);
        halfClearTimer = window.setTimeout(() => {
          if ((eyeNode()?.getAttribute('data-lid') || '') === 'half') setLid(null);
        }, 2000);
      };
      const scheduleBlink = () => {
        window.clearTimeout(blinkTimer);
        if (!fxLive() || fairySettings.eye === false) return;
        blinkTimer = window.setTimeout(() => {
          if (!fxLive()) return;
          if (Math.random() < 0.3) {
            doHalf();
          } else {
            doBlink();
            if (Math.random() < 0.24) window.setTimeout(() => { if (canBlink()) { setLid('blink'); blinkClearTimer = window.setTimeout(() => setLid(null), 260); } }, 470);
          }
          if (Math.random() < 0.45) {
            const direction = Math.random() < 0.5 ? 'l' : 'r';
            window.clearTimeout(glanceTimer); window.clearTimeout(glanceClearTimer);
            glanceTimer = window.setTimeout(() => { if (canBlink()) setGlance(direction); }, 520);
            glanceClearTimer = window.setTimeout(() => setGlance(null), 1240);
          }
          scheduleBlink();
        }, 3400 + Math.random() * 5200);
      };
      const stopBlink = () => {
        window.clearTimeout(blinkTimer); window.clearTimeout(blinkClearTimer);
        window.clearTimeout(halfClearTimer);
        window.clearTimeout(glanceTimer); window.clearTimeout(glanceClearTimer);
        const eye = eyeNode();
        if (eye && ['blink', 'half'].includes(eye.getAttribute('data-lid') || '')) eye.removeAttribute('data-lid');
      };
      const restartBlink = () => {
        stopBlink();
        if (fxLive() && fairySettings.eye !== false) scheduleBlink();
      };
      onFxChange = () => restartBlink();
      const onEyeClick = (event) => {
        const target = event.target && event.target.closest ? event.target.closest('.fairy-hero-eye, .fairy-eye') : null;
        if (!target || !canBlink()) return;
        setLid('close');
        window.clearTimeout(blinkClearTimer);
        blinkClearTimer = window.setTimeout(() => setLid(null), 1150);
      };
      const onEyeHover = (event) => {
        const target = event.target && event.target.closest ? event.target.closest('.fairy-hero-eye') : null;
        if (!target || !canBlink()) return;
        const eye = eyeNode();
        if (eye && eye.getAttribute('data-lid')) return;
        setLid('soft');
        window.clearTimeout(blinkClearTimer);
        blinkClearTimer = window.setTimeout(() => setLid(null), 1900);
      };
      document.addEventListener('mouseover', onEyeHover, true);
      document.addEventListener('click', onEyeClick, true);
      track(() => document.removeEventListener('mouseover', onEyeHover, true));
      track(() => document.removeEventListener('click', onEyeClick, true));
      track(() => { window.clearTimeout(blinkTimer); window.clearTimeout(blinkClearTimer); window.clearTimeout(halfClearTimer); window.clearTimeout(glanceTimer); window.clearTimeout(glanceClearTimer); });
      restartBlink();

      let composerKicked = false;
      let composerKickTimer = 0;
      let valuesFrame = 0;
      let lastValuesAt = 0;
      let pendingValues = false;
      let sidebarObserver = null;
      let composerObserver = null;
      let observedComposerSeat = null;
      let observedSidebar = null;
      let lastSidebarWidth = -1;

      const syncSidebarWidth = () => {
        const side = q('.hHd-Xa_root');
        if (!side) return;
        const width = Math.round(side.getBoundingClientRect().width);
        if (width !== lastSidebarWidth) {
          lastSidebarWidth = width;
          ROOT.style.setProperty('--fairy-sidebar-w', width + 'px');
        }
        toggleAttrIf(ROOT, 'data-fairy-collapsed', width > 0 && width < 120);
      };

      // A wide window can still have a narrow chat column once both the left
      // sidebar and the right dock are open. Below 720px the three-wing dock
      // is unusable, so switch to the phone/compact composition instead of
      // squeezing the desktop one (the Build step duplicates the phone CSS
      // under html[data-fairy-compact]).
      let centerObserver = null;
      let observedCenter = null;
      const syncCompact = () => {
        const main = q('.pI_x6G_mainPanel');
        const width = main ? main.getBoundingClientRect().width : window.innerWidth;
        const compact = width > 0 && width < 720;
        const was = ROOT.hasAttribute('data-fairy-compact');
        toggleAttrIf(ROOT, 'data-fairy-compact', compact);
        if (was && !compact && typeof reapplyChatWidth === 'function') reapplyChatWidth();
      };

      // The sidebar and the composer seat are observed directly, so width
      // changes never require polling or a full-document read.
      const attachObservers = () => {
        const side = q('.hHd-Xa_root');
        if (side && side !== observedSidebar && window.ResizeObserver) {
          if (sidebarObserver) sidebarObserver.disconnect();
          observedSidebar = side;
          sidebarObserver = new ResizeObserver(() => syncSidebarWidth());
          sidebarObserver.observe(side);
        }
        const center = q('.pI_x6G_mainPanel');
        if (center && center !== observedCenter && window.ResizeObserver) {
          if (centerObserver) centerObserver.disconnect();
          observedCenter = center;
          centerObserver = new ResizeObserver(() => syncCompact());
          centerObserver.observe(center);
        }
        const seat = q('[data-composer-seat]');
        if (seat && seat !== observedComposerSeat && window.ResizeObserver) {
          if (composerObserver) composerObserver.disconnect();
          observedComposerSeat = seat;
          composerObserver = new ResizeObserver(() => {
            if (ROOT.getAttribute('data-fairy-surface') === 'hero') centerHeroEye();
            if (placeInputGrip) placeInputGrip();
          });
          composerObserver.observe(seat);
        }
      };

      const syncEye = () => {
        const eye = eyeNode();
        if (!eye || ROOT.getAttribute('data-fairy-surface') !== 'hero') return;
        const busy = busyPhase();
        const done = donePhase();
        const working = Boolean(document.querySelector('[data-phase="working"], [data-content-phase="working"]'));
        const mood = working ? 'working' : busy ? 'thinking' : done ? 'done' : '';
        if (mood !== lastValues.mood) {
          lastValues.mood = mood;
          if (mood) eye.setAttribute('data-mood', mood); else eye.removeAttribute('data-mood');
        }
        const lid = eye.getAttribute('data-lid') || '';
        if (busy) {
          if (lid !== 'close') eye.setAttribute('data-lid', 'think');
          setGlance(null);
        } else if (lid === 'think') {
          eye.removeAttribute('data-lid');
        } else if (!lid && done && fairySettings.eye !== false && ROOT.getAttribute('data-fairy-fx') !== 'low') {
          eye.setAttribute('data-lid', 'soft');
        } else if (lid === 'soft' && !done) {
          eye.removeAttribute('data-lid');
        }
      };

      let displayedSessionId = null;
      const runValues = () => {
        if (document.hidden) return;
        if (Date.now() < swipeBusyUntil) { pendingValues = true; return; }
        lastValuesAt = Date.now();
        pendingValues = false;
        try {
          const sessionId = activeSessionId();
          if (displayedSessionId !== sessionId) { displayedSessionId = sessionId; closeFairyPopovers(); resetValueCache(); }
          syncTheme();
          syncSidebarWidth();
          syncCompact();
          syncSurfaceFlags();
          attachObservers();
          syncCopy();
          closeIdleComposerFocus();
          if (composerCard && !composerCard.isConnected) syncComposerStructure();
          syncComposerValues();
          renderTimerBar();
          updateRunningFlag(composerCard);
          syncPluginChrome();
          syncEye();
          if (placeInputGrip) placeInputGrip();
          if (ROOT.getAttribute('data-fairy-surface') === 'hero') centerHeroEye();
          ensureSettingsBack();
          if (!composerKicked && composerCard && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
            composerKicked = true;
            composerKickTimer = window.setTimeout(() => {
              syncViewport();
              try { window.dispatchEvent(new Event('resize')); } catch (error) { /* ignore */ }
            }, 80);
          }
        } catch (error) {
          console.warn('[fairy-skin] sync failed', error);
        }
      };

      const queueValues = () => {
        if (timersDisposed) return;
        if (valuesFrame) return;
        valuesFrame = window.requestAnimationFrame(() => {
          valuesFrame = 0;
          runValues();
        });
      };
      track(() => {
        if (valuesFrame) window.cancelAnimationFrame(valuesFrame);
        if (structureFrame) window.cancelAnimationFrame(structureFrame);
        if (sidebarObserver) sidebarObserver.disconnect();
        if (composerObserver) composerObserver.disconnect();
        if (centerObserver) centerObserver.disconnect();
        if (chatWidthObserver) chatWidthObserver.disconnect();
        if (chatWidthStyleObserver) chatWidthStyleObserver.disconnect();
        window.clearTimeout(composerKickTimer);
      });

      // Structure work runs inside the observer callback (pre-paint); the
      // rAF settle pass is only queued for chrome mutations. Conversation
      // streaming mutates the message list, which is neither, so a running
      // model no longer drives a 500ms full-document sync.
      let structureFrame = 0;
      const queueStructure = () => {
        if (structureFrame) return;
        structureFrame = window.requestAnimationFrame(() => {
          structureFrame = 0;
          syncComposerStructure();
          queueValues();
        });
      };
      const observer = new MutationObserver((records) => {
        let structural = false;
        let relevant = false;
        for (const record of records) {
          if (record.type === 'attributes') {
            if (record.attributeName === 'data-conversation-session') { closeFairyPopovers(); renderTimerBar(); relevant = true; }
            if (record.target === ROOT || inChrome(record.target)) relevant = true;
            continue;
          }
          const target = record.target;
          if (!composerCard || !composerCard.isConnected) structural = true;
          else if (target === composerCard || composerCard.contains(target)) structural = true;
          else if (target === document.body) structural = true;
          else if (inChrome(target)) relevant = true;
          if (structural && relevant) break;
        }
        pendingValues = true;
        // Boot mounts hundreds of nodes; doing the structure pass inside
        // every observer callback (and again for each record) was the main
        // avoidable main-thread cost. Coalesce it into one rAF.
        if (structural) queueStructure();
        else if (relevant) queueValues();
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        // No `class`: every class write during boot (hundreds of nodes) used
        // to enter this callback and walk inChrome() per record, which was a
        // measurable part of the skin's startup cost. The states Fairy needs
        // (theme, phase, slots, session, aria) all arrive on their own
        // attributes; the 1.5s heartbeat covers anything else.
        attributeFilter: ['data-ds-dark-theme', 'data-ds-light-theme', 'aria-label', 'aria-checked', 'aria-selected', 'aria-expanded', 'data-phase', 'data-content-phase', 'data-slot', 'data-conversation-session'],
      });
      track(() => observer.disconnect());

      // Safety net: if a mount slips past the observer (or a host update
      // moves the composer), recover without a 500ms polling loop.
      const heartbeat = () => {
        if (document.hidden) return;
        if (!composerCard || !composerCard.isConnected || !composerCard.hasAttribute(COMPOSER_ATTR)
          || !wings || !wings.left.isConnected || !wings.right.isConnected) {
          syncComposerStructure();
          queueValues();
          return;
        }
        syncSurfaceFlags();
        if (pendingValues && Date.now() - lastValuesAt > 900) queueValues();
        // The native model-menu switch can change the durable agentTeam
        // projection without touching any watched attribute. Reconcile the
        // standalone team button on every heartbeat as well, so it never
        // drifts from the real setting.
        if (inputs.syncTeam) {
          const teamNow = readTeamMode();
          const teamKey = [teamNow.sessionId, teamNow.available, teamNow.enabled].join('|');
          if (teamKey !== lastValues.team) {
            lastValues.team = teamKey;
            inputs.syncTeam(teamNow.enabled, teamNow.available);
          }
        }
      };
      const heartbeatTimer = window.setInterval(heartbeat, 1500);
      track(() => window.clearInterval(heartbeatTimer));

      const onSettingsChange = () => {
        queueValues(); restartBlink();
        if (applyPreferredChatWidth) applyPreferredChatWidth();
      };
      window.addEventListener('fairy-settings-change', onSettingsChange);
      track(() => window.removeEventListener('fairy-settings-change', onSettingsChange));

      const onInput = () => queueValues();
      document.addEventListener('input', onInput, true);
      document.addEventListener('click', queueValues, true);
      track(() => document.removeEventListener('input', onInput, true));
      track(() => document.removeEventListener('click', queueValues, true));
      window.addEventListener('resize', queueValues, { passive: true });
      track(() => window.removeEventListener('resize', queueValues));

      const ensureSettingsBack = () => {
        const panel = document.querySelector('.VOzbGW_panel');
        if (!panel || panel.querySelector('.fairy-settings-back')) return;
        const title = panel.querySelector('.VOzbGW_navTitle');
        if (!title) return;
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'fairy-settings-back';
        back.setAttribute('aria-label', '返回上一级');
        back.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
        back.addEventListener('click', () => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        });
        title.prepend(back);
        const nav = panel.querySelector('.VOzbGW_nav');
        if (nav && !nav.dataset.fairySwipe) {
          nav.dataset.fairySwipe = '1';
          nav.style.overflowX = 'auto';
          nav.style.overflowY = 'hidden';
          nav.style.scrollBehavior = 'auto';
          nav.style.scrollSnapType = 'none';
          nav.style.overscrollBehaviorX = 'contain';
          nav.style.setProperty('touch-action', 'none', 'important');
          nav.style.setProperty('user-select', 'none', 'important');
          let startX = 0; let startLeft = 0; let dragging = false; let moved = false;
          nav.addEventListener('pointerdown', (event) => {
            if (event.pointerType === 'touch' || event.pointerType === 'mouse') return;
            dragging = true; moved = false; startX = event.clientX; startLeft = nav.scrollLeft;
            try { nav.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          }, { passive: true });
          nav.addEventListener('pointermove', (event) => {
            if (event.pointerType === 'touch' || !dragging) return;
            const dx = event.clientX - startX;
            if (Math.abs(dx) > 3) { moved = true; nav.scrollLeft = startLeft - dx; event.preventDefault(); event.stopPropagation(); }
          }, { passive: false });
          nav.addEventListener('pointerup', (event) => { if (event.pointerType === 'touch') return; dragging = false; try { nav.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ } window.setTimeout(() => { moved = false; }, 60); }, { passive: true });
          nav.addEventListener('pointercancel', () => { dragging = false; }, { passive: true });
          let touchStartX = 0; let touchStartLeft = 0; let touchDragging = false;
          nav.addEventListener('touchstart', (event) => {
            if (event.touches.length !== 1) return;
            touchDragging = true; moved = false; swipeBusyUntil = Date.now() + 280;
            touchStartX = event.touches[0].clientX; touchStartLeft = nav.scrollLeft;
          }, { passive: true });
          nav.addEventListener('touchmove', (event) => {
            if (!touchDragging || event.touches.length !== 1) return;
            const dx = event.touches[0].clientX - touchStartX;
            if (Math.abs(dx) > 2) {
              moved = true; swipeBusyUntil = Date.now() + 280;
              nav.scrollLeft = touchStartLeft - dx;
              event.preventDefault();
            }
          }, { passive: false });
          const endTouch = () => { touchDragging = false; window.setTimeout(() => { moved = false; }, 60); };
          nav.addEventListener('touchend', endTouch, { passive: true });
          nav.addEventListener('touchcancel', endTouch, { passive: true });
          nav.addEventListener('click', (event) => { if (moved) { event.preventDefault(); event.stopPropagation(); } }, true);

        }
      };

      restoreSchedules();
      syncComposerStructure();
      runValues();

      const closeOnOutside = (event) => {
        const target = event.target;
        if (target && target.closest && target.closest('.fairy-model-pop, .fairy-ctx-pop, .fairy-mthink-pop, .fairy-mobile-modelbtn, .fairy-mobile-thinkbtn, .fairy-mobile-team, .fairy-send-menu, .fairy-timer-pop, .fairy-timer-bar, .fairy-wrow-model, .fairy-wrow-ctx')) return;
        closeFairyPopovers();
      };
      document.addEventListener('pointerdown', closeOnOutside, true);
      track(() => document.removeEventListener('pointerdown', closeOnOutside, true));
      const closeOnNav = () => { closeFairyPopovers(); queueValues(); };
      const onSendContextMenu = (event) => {
        const anchor = event.target && event.target.closest && event.target.closest('.uV2eYG_primary, .fairy-send');
        if (!anchor) return;
        event.preventDefault(); event.stopPropagation();
        openSendMenu(anchor, event.clientX, event.clientY);
      };
      document.addEventListener('contextmenu', onSendContextMenu, true);
      track(() => document.removeEventListener('contextmenu', onSendContextMenu, true));
      const blockPluginPin = (event) => {
        const row = event.target && event.target.closest && event.target.closest('.hHd-Xa_panelEntry, .hHd-Xa_panelRow');
        if (!row) return;
        const pin = event.target.closest && event.target.closest('svg, [href*="pin"]');
        if (pin && (pin.matches('[href*="pin"]') || pin.querySelector && pin.querySelector('[href*="pin"]'))) {
          event.preventDefault(); event.stopImmediatePropagation();
        }
      };
      document.addEventListener('click', blockPluginPin, true);
      track(() => document.removeEventListener('click', blockPluginPin, true));
      // The host's Esc×2 stop shortcut only accepts a target inside
      // [data-conversation-session]. Fairy popovers live on <body>, so when a
      // popover has focus the host ignores Esc×2. Restore the same gesture by
      // tracking two Escapes while a fairy popover is open and routing them to
      // the stop service. Only engage when focus is actually in one of our
      // popovers, so the host shortcut keeps sole authority everywhere else.
      let lastEscAt = 0;
      const closeOnEscape = (event) => {
        if (event.key !== 'Escape') return;
        const focusInPopover = event.target && event.target.closest
          && event.target.closest('.fairy-model-pop, .fairy-ctx-pop, .fairy-mthink-pop, .fairy-send-menu, .fairy-timer-pop');
        if (focusInPopover && ROOT.hasAttribute('data-fairy-running')) {
          const now = Date.now();
          if (now - lastEscAt <= 900) {
            requestStop(composerCard);
            lastEscAt = 0;
          } else {
            lastEscAt = now;
          }
        } else {
          lastEscAt = 0;
        }
        closeFairyPopovers();
      };
      document.addEventListener('keydown', closeOnEscape, true);
      track(() => document.removeEventListener('keydown', closeOnEscape, true));
      window.addEventListener('popstate', closeOnNav);
      window.addEventListener('hashchange', closeOnNav);
      track(() => { window.removeEventListener('popstate', closeOnNav); window.removeEventListener('hashchange', closeOnNav); });

      // disposal ──────────────────────────────────────────────────────────
      track(() => {
        clearWings();
        // With the host-served sheet the skin attribute is owned by <head>;
        // dropping it on HMR would flash an unskinned page until the next
        // apply. Without that sheet the attribute belongs to this bundle.
        if (!document.getElementById('fairy-early-css')) ROOT.removeAttribute('data-fairy-skin');
        ROOT.removeAttribute('data-fairy-ready');
        ROOT.removeAttribute('data-fairy-theme');
        ROOT.removeAttribute('data-fairy-surface');
        ROOT.removeAttribute('data-fairy-fx');
        ROOT.removeAttribute('data-fairy-hidden');
      });
      if (typeof ctx !== 'undefined' && ctx && typeof ctx.effect === 'function') {
        ctx.effect(() => () => { for (const fn of cleanups.splice(0)) { try { fn(); } catch (error) { /* ignore */ } } });
      }
    }
    exports.name = 'dsh-fairy-skin';
    exports.inject = ['slots', 'sessions', 'workspaces', 'locale', 'uiWorkspace', 'modelDirectories', 'remote', 'remote.agentTeams'];
    exports.apply = apply;

    return module.exports;
  }
});
