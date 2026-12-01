    // ── Fairy v3 skin ──────────────────────────────────────────────────────
    // Presentation-only client plugin: tokens, shell chrome, sidebar brand,
    // hero eye, three-wing composer dock and motion. It never rewrites the
    // native interaction tree; decorated rows delegate to the official
    // controls by overlaying them, and every change is removed on dispose.
    //
    // The composer CSS is keyed on `data-fairy-composer`, which is placed only
    // on the visible primary host card. The MutationObserver mounts its wings
    // in the same structural pass; the global boot gate is released before
    // decoration so a partial host update falls back to the native composer
    // instead of hiding it. Measurements and value copies settle in one rAF.
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const ROOT = document.documentElement;
    const COMPOSER_ATTR = 'data-fairy-composer';
    // `apply` receives the plugin context, but the Settings components are
    // defined above it and therefore cannot close over it. Service lookups
    // that the settings card needs (the model catalog) go through this handle;
    // it is assigned once in `apply` and never cleared, so a component that
    // survives an HMR re-apply still resolves services.
    let fairyCtx = null;
    const HERO_COPY = {
      titleA: '世界全剧终，',
      titleB: '欢迎来到新艾利都',
      titleC: '。',
      sub: '至少，不要「独自」进入空洞。',
      placeholder: '向 Fairy 交代任务，或输入 / 唤起命令…',
    };
    const BRAND_SUB = 'Ⅲ型总序式集成泛用人工智能';

    // ── startup restoration policy ────────────────────────────────────────
    // Stock ui-workspace reopens the remembered selection (or mints a fresh
    // blank in the most recent workspace) as soon as both catalogs are ready.
    // With more than one stored conversation that drops the user back into
    // yesterday's chat on every reload; Fairy keeps them on the home board and
    // still reopens a lone session, which has nothing else to show.
    const FAIRY_RESTORE_MANY_KEY = 'restoreManySessions';
    /**
     * Whether the remembered Session should be reopened.
     * @param workspaces - Workspace snapshot (its archived list is excluded).
     * @param sessions - Session list snapshot with `ids` and `byId`.
     * @returns true when only one conversation exists and the stock restore may run.
     */
    const fairyShouldRestoreSession = (workspaces, sessions) => {
      const ids = (sessions && sessions.ids) || [];
      const byId = (sessions && sessions.byId) || {};
      const archived = new Set((workspaces && workspaces.archivedSessionIds) || []);
      let stored = 0;
      for (const id of ids) {
        const row = byId[id];
        if (!row || row.blank === true || row.origin === 'subagent' || archived.has(id)) continue;
        stored += 1;
        if (stored > 1) return false;
      }
      return true;
    };
    /**
     * Wrap the one-shot startup restore on the live ui-workspace service.
     * Manual navigation never calls it, so this only changes what a reload opens.
     * @returns whether the hook was installed.
     */
    const installRestorePolicy = (ctx) => {
      let workspace = null;
      try { workspace = ctx && typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : null; } catch (error) { workspace = null; }
      const proto = workspace && Object.getPrototypeOf(workspace);
      if (!proto || typeof proto.restoreSelection !== 'function') return false;
      const original = proto.restoreSelection;
      const wrapped = async function restoreSelection(workspaces, sessions) {
        try {
          if (fairySettings[FAIRY_RESTORE_MANY_KEY] !== true && !fairyShouldRestoreSession(workspaces, sessions)) {
            // Leave the main panel empty: the home hero is the reload target.
            return;
          }
        } catch (error) { /* any shape surprise falls back to the stock restore */ }
        return original.call(this, workspaces, sessions);
      };
      proto.restoreSelection = wrapped;
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => {
          if (proto.restoreSelection === wrapped) proto.restoreSelection = original;
        });
      }
      return true;
    };

    // Injected by tools/build.mjs from package.json; shown in the settings
    // header so a stale/cached bundle is obvious at a glance.
    const FAIRY_VERSION = '__FAIRY_VERSION__';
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
      // Decorations that used to carry their own on/off switch are now driven
      // by their content: an empty brand subtitle, hero block or footer label
      // hides that decoration, so one field replaces a switch plus a field.
      grid: true, balanceProvider: 'off', hiddenPlugins: [],
      // Empty = optimizer follows the model selected in the composer.
      optimizeProvider: '', optimizeModel: '',
      // Fairy-owned map engine. The key is deliberately absent from this store.
      mapProvider: 'amap', mapTimeoutMs: 15000, mapMaxQps: 2,
      // Conversation column width: three presets in Fairy settings; dragging
      // an edge grip stores 'custom' plus the exact width.
      chatWidth: 'standard',
      // Composer width: match the transcript column by default, or fill the
      // whole conversation area with no side gaps.
      composerWidth: 'match',
      // Stock DSH reopens the last conversation on every reload. Fairy holds
      // on the home board once more than one conversation exists; turn this on
      // to restore the stock behaviour.
      restoreManySessions: false,
      brandSubText: BRAND_SUB, heroTitleA: HERO_COPY.titleA, heroTitleB: HERO_COPY.titleB, heroTitleC: HERO_COPY.titleC,
      heroSub: HERO_COPY.sub, placeholder: HERO_COPY.placeholder, footerLabel: '会话与工作区',
    };
    // `brandSub`, `heroCopy`, `footerEntry` and `actionBar` were removed as
    // separate switches: the first three are now implied by empty text, and the
    // composer action bar always follows the installed plugins. Convert a stored
    // `false` once, then drop the key so it cannot come back as a ghost setting.
    const LEGACY_TOGGLES = ['brandSub', 'heroCopy', 'footerEntry', 'actionBar'];
    const migrateFairySettings = (parsed) => {
      if (parsed.brandSub === false) parsed.brandSubText = '';
      if (parsed.heroCopy === false) {
        parsed.heroTitleA = ''; parsed.heroTitleB = ''; parsed.heroTitleC = ''; parsed.heroSub = '';
      }
      if (parsed.footerEntry === false) parsed.footerLabel = '';
      for (const key of LEGACY_TOGGLES) delete parsed[key];
      return parsed;
    };
    const readFairySettings = () => {
      try {
        const stored = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || '{}') || {};
        const parsed = migrateFairySettings({ ...DEFAULT_SETTINGS, ...stored });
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
          hostSyncState = 'synced';
          mergeHostSettings(data.settings);
          publishHostSync();
        })
        .catch(() => {
          hostSyncState = 'local';
          publishHostSync();
        });
    };
    const setAttrIf = (node, name, value) => {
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
    let appliedHiddenKey = '';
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
        setAttrIf(row, 'data-fairy-plugin-hidden', value);
        if (row.classList.contains('hHd-Xa_panelTitle')) {
          const entry = row.closest('.hHd-Xa_panelEntry');
          if (entry) {
            setAttrIf(entry, 'data-fairy-plugin-hidden', value);
            // A real plugin entry always carries the native unpin control;
            // the 「Plugins」 group heading does not. Do NOT key off the
            // `sidebar.panellist` slot — every plugin glyph uses that slot,
            // which used to mark all seven entries as fixed and hijack clicks.
            const isGroupHeading = !entry.querySelector('.hHd-Xa_panelUnpin')
              && !entry.querySelector('[aria-haspopup="menu"]');
            if (isGroupHeading || isFixedLabel(label)) setAttrIf(entry, 'data-fairy-plugin-fixed', '1');
            else entry.removeAttribute('data-fairy-plugin-fixed');
          }
        }
      });
    };
    // Empty copy IS the switch: clearing a field removes that decoration, so the
    // four former on/off toggles no longer need a row of their own.
    const hasText = (value) => typeof value === 'string' && value.trim() !== '';
    const applyFairySettings = (settings) => {
      setAttrIf(ROOT, 'data-fairy-motion', settings.motion);
      setAttrIf(ROOT, 'data-fairy-eye', settings.eye ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-wave', settings.wave ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-grain', settings.grain ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-brandsub', hasText(settings.brandSubText) ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-herot',
        hasText(settings.heroTitleA) || hasText(settings.heroTitleB) || hasText(settings.heroTitleC) ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-heros', hasText(settings.heroSub) ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-grid', settings.grid === false ? 'off' : 'on');
      setAttrIf(ROOT, 'data-fairy-footer', hasText(settings.footerLabel) ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-composer-width', settings.composerWidth === 'full' ? 'full' : 'match');
      const hiddenKey = JSON.stringify(sanitizeHidden(settings.hiddenPlugins).map(pluginKey).sort());
      if (hiddenKey !== appliedHiddenKey) { appliedHiddenKey = hiddenKey; applyPluginVisibility(); }
    };
    const writeFairySettings = (patch, options = {}) => {
      fairySettings = { ...fairySettings, ...patch };
      try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(fairySettings)); } catch (error) { /* ignore */ }
      applyFairySettings(fairySettings);
      if (options.persist !== false) queueHostPatch(patch);
      try { window.dispatchEvent(new Event('fairy-settings-change')); } catch (error) { /* ignore */ }
      return fairySettings;
    };

    // Subscription balance lives in the same footer slot, one provider at a
    // time. A single button cycles hidden → opencodego → DeepSeek → hidden;
    // the chosen provider persists as a Fairy setting (host + localStorage,
    // just like the workspace view). The host resolves the API key and does
    // the network call, so only derived numbers ever reach the browser.
    const BALANCE_CYCLE = ['off', 'opencodego', 'deepseek'];
    const BALANCE_LABEL = {
      off: '订阅余额',
      opencodego: 'opencodego 额度',
      deepseek: 'DeepSeek 余额',
    };
    const BALANCE_KEY = 'dsh-fairy-balance-provider';
    const readBalanceProvider = () => {
      const fromSetting = BALANCE_CYCLE.indexOf(fairySettings.balanceProvider);
      if (fromSetting >= 0) return fairySettings.balanceProvider;
      try {
        const stored = window.localStorage.getItem(BALANCE_KEY);
        if (BALANCE_CYCLE.indexOf(stored) >= 0) return stored;
      } catch (error) { /* ignore */ }
      return 'off';
    };

    function balanceGlyph() {
      return h('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
        h('circle', { cx: 8, cy: 8, r: 5.6 }),
        h('path', { d: 'M5.4 8h5.2M8 5.4v5.2' }));
    }

    const moneyText = (entry, includeCurrency = false) => {
      const symbol = entry.currency === 'CNY' ? '¥' : entry.currency === 'USD' ? '$' : '';
      return symbol + Number(entry.total || 0).toFixed(2) + (includeCurrency ? ' ' + entry.currency : '');
    };

    function balanceText(provider, value) {
      if (!value) return '···';
      if (provider === 'deepseek') {
        if (value.kind !== 'money' || !Array.isArray(value.balances) || !value.balances.length) return '—';
        return value.balances.map((entry) => moneyText(entry)).join(' · ');
      }
      if (provider === 'opencodego') {
        if (value.kind !== 'quota' || !Array.isArray(value.windows)) return '—';
        const pick = (kind) => value.windows.find((w) => w.kind === kind);
        const weekly = pick('weekly');
        const monthly = pick('monthly');
        if (!weekly && !monthly) return '—';
        const parts = [];
        if (weekly) parts.push('周 ' + Math.max(0, 100 - weekly.used) + '%');
        if (monthly) parts.push('月 ' + Math.max(0, 100 - monthly.used) + '%');
        return parts.join(' · ');
      }
      return '—';
    }

    function balanceTitle(provider, value) {
      const name = BALANCE_LABEL[provider] || BALANCE_LABEL.off;
      if (provider === 'deepseek' && value && value.kind === 'money') {
        const detail = value.balances.map((entry) => moneyText(entry, true)).join('，');
        return name + '：' + detail + (value.available ? '（可用）' : '（不足）');
      }
      if (provider === 'opencodego' && value && value.kind === 'quota') {
        const detail = value.windows.map((w) => {
          const names = { rolling: '滚动', weekly: '周', monthly: '月' };
          return (names[w.kind] || w.kind) + '剩余 ' + Math.max(0, 100 - w.used) + '%';
        }).join('，');
        return name + '：' + detail;
      }
      return name + '（点击切换）';
    }

    function FairyBalanceAction() {
      const [provider, setProvider] = React.useState(readBalanceProvider);
      const [value, setValue] = React.useState(null);
      const [loading, setLoading] = React.useState(false);
      React.useEffect(() => {
        const sync = () => setProvider(readBalanceProvider());
        window.addEventListener('fairy-settings-change', sync);
        return () => window.removeEventListener('fairy-settings-change', sync);
      }, []);
      React.useEffect(() => {
        if (provider === 'off') { setValue(null); setLoading(false); return; }
        let live = true;
        setLoading(true);
        setValue(null);
        window.fetch('/fairy-skin/balance?provider=' + encodeURIComponent(provider), {
          credentials: 'same-origin', cache: 'no-store',
        })
          .then((response) => (response.ok ? response.json() : null))
          .then((data) => {
            if (!live) return;
            setValue(data && data.ok ? data.value : null);
            setLoading(false);
          })
          .catch(() => { if (live) { setValue(null); setLoading(false); } });
        return () => { live = false; };
      }, [provider]);
      const next = () => {
        const index = BALANCE_CYCLE.indexOf(provider);
        const chosen = BALANCE_CYCLE[(index + 1) % BALANCE_CYCLE.length];
        setProvider(chosen);
        try { window.localStorage.setItem(BALANCE_KEY, chosen); } catch (error) { /* ignore */ }
        writeFairySettings({ balanceProvider: chosen });
      };
      return h('button', {
        type: 'button',
        className: 'fairy-balance-action',
        'data-provider': provider,
        title: provider === 'off' ? '订阅余额：点击显示 opencodego / DeepSeek' : balanceTitle(provider, value),
        onClick: next,
      },
        balanceGlyph(),
        h('span', { className: 'fairy-balance-name' }, provider === 'off' ? '订阅余额' : (provider === 'deepseek' ? 'DS' : 'GO')),
        h('span', { className: 'fairy-balance-value' }, provider === 'off' ? '' : (loading ? '···' : balanceText(provider, value))));
    }

    function FairyFooterBalanceAction() {
      return h('div', { className: 'fairy-footer-stack' }, h(FairyBalanceAction));
    }

    // The session/workspace manager used to be anchored to a footer button and
    // rendered as a floating dialog. It now lives in DSH's `main` slot as a
    // standalone page selected from the global sidebar panel list, so opening
    // it never covers the conversation and its filters survive navigation.
    function FairySessionManagerNavIcon(props) {
      const size = Number(props && props.size) || 16;
      return h('span', { className: 'fairy-sm-navIcon', 'aria-hidden': 'true' },
        h('svg', {
          viewBox: '0 0 16 16', width: size, height: size, fill: 'none',
          stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        },
          h('rect', { x: 2.2, y: 2.6, width: 5, height: 5, rx: 1 }),
          h('rect', { x: 8.8, y: 2.6, width: 5, height: 5, rx: 1 }),
          h('rect', { x: 2.2, y: 9, width: 5, height: 4.4, rx: 1 }),
          h('rect', { x: 8.8, y: 9, width: 5, height: 4.4, rx: 1 })));
    }

    // The host's SlotErrorBoundary freezes on the first thrown render
    // (`getDerivedStateFromError -> {failed:true}`, render only emits
    // `data-slot-error`, never resets). A single bad manager render therefore
    // removed the "会话与工作区" page for the rest of the session — the user
    // saw the entry vanish and could not open it again. Catch it inside our
    // own fiber and offer a retry so the host slot stays healthy.
    class FairyManagerRetry extends React.Component {
      constructor(props) { super(props); this.state = { failed: false }; }
      static getDerivedStateFromError() { return { failed: true }; }
      render() {
        if (this.state.failed) {
          return h('div', { className: 'sm-page sm-pageError' },
            h('div', { className: 'sm-workspaceNotice', role: 'status' }, '会话与工作区加载失败'),
            h('button', {
              type: 'button', className: 'fairy-set-toggle',
              onClick: () => this.setState({ failed: false }),
            }, '重试'));
        }
        return this.props.children;
      }
    }

    function FairySessionManagerPage() {
      // The manager is loaded lazily and mounted in a child fiber, so its page
      // component can appear a turn after the factory resolves. Probe instead
      // of assuming the export is ready on the first paint.
      const [Page, setPage] = React.useState(() => window.__fairySessionManager?.SessionManagerPage || null);
      React.useEffect(() => {
        if (Page) return undefined;
        let alive = true;
        const probe = () => {
          const next = window.__fairySessionManager?.SessionManagerPage;
          if (typeof next !== 'function') return false;
          if (alive) setPage(() => next);
          return true;
        };
        if (probe()) return undefined;
        const ensure = window.__fairyEnsureSessionManager;
        if (typeof ensure === 'function') ensure().then(probe);
        const timer = window.setInterval(probe, 300);
        return () => { alive = false; window.clearInterval(timer); };
      }, [Page]);
      if (typeof Page !== 'function') {
        return h('div', { className: 'sm-page sm-pageLoading' },
          h('div', { className: 'sm-workspaceNotice', role: 'status' }, '正在加载会话与工作区…'));
      }
      return h(FairyManagerRetry, null, h(Page));
    }

    const KNOWN_PLUGINS_KEY = 'dsh-fairy-known-plugins';
    let knownPluginRows = null;
    const readKnownPluginRows = () => {
      if (knownPluginRows) return knownPluginRows;
      try {
        const stored = JSON.parse(localStorage.getItem(KNOWN_PLUGINS_KEY) || '[]');
        knownPluginRows = Array.isArray(stored) ? [...new Set(stored.filter((label) => typeof label === 'string' && label))] : [];
      } catch (error) {
        knownPluginRows = [];
      }
      return knownPluginRows;
    };
    const rememberPluginRows = (seen = panelLabels()) => {
      if (!seen.length) return;
      const known = new Set(readKnownPluginRows());
      const before = known.size;
      seen.forEach((label) => known.add(label));
      if (known.size !== before) {
        knownPluginRows = [...known];
        try { localStorage.setItem(KNOWN_PLUGINS_KEY, JSON.stringify(knownPluginRows)); } catch (error) { /* ignore */ }
      }
    };
    // The settings list must mirror what is actually registered in the left
    // sidebar RIGHT NOW. The old `seen ∪ known` union kept every label ever
    // observed, so uninstalled plugins and zh/en aliases became ghost rows
    // whose toggles did nothing. `known` is retained only as a first-paint
    // hint (before the sidebar mounts); live DOM always wins thereafter.
    const readPluginRows = () => {
      const seen = panelLabels();
      if (seen.length) {
        rememberPluginRows(seen);
        return seen;
      }
      return readKnownPluginRows();
    };

    function FairyPluginVisibility(props) {
      const [rows, setRows] = React.useState(() => readPluginRows());
      React.useEffect(() => {
        const refresh = () => {
          const next = readPluginRows();
          setRows((prev) => (prev.join('|') === next.join('|') ? prev : next));
        };
        const root = document.querySelector('.hHd-Xa_root') || document.body;
        const observer = new MutationObserver((records) => {
          // Before the sidebar mounts, ignore unrelated body churn (chat
          // streaming, portals, toasts) instead of rescanning the document.
          if (root === document.body && !records.some((record) =>
            record.target.closest?.('.hHd-Xa_root') || [...record.addedNodes, ...record.removedNodes].some((node) =>
              node.nodeType === 1 && (node.matches?.(PANEL_ROWS) || node.querySelector?.(PANEL_ROWS))))) return;
          refresh();
        });
        observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });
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
        h('p', { style: copy }, '皮肤装饰已关闭；GenUI 与 Fairy 地图工具仍可用。'),
        h('button', { type: 'button', style: btn, disabled: busy, onClick: enable },
          busy ? '正在启用…' : '启用皮肤'));
    }

    // The host can keep retained/embedded composers mounted at the same time.
    // `querySelector` therefore does not identify the composer the user is
    // actually looking at: a hidden subagent card used to win, leaving the main
    // conversation on the stock composer. Pick a rendered card, prefer the
    // active session, and keep sidebar/embedded cards as the last fallback.
    const findComposerCard = () => {
      const rendered = (node) => {
        if (!node.isConnected || node.closest('[hidden]') || !node.getClientRects().length) return false;
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0
          && rect.top < window.innerHeight && rect.left < window.innerWidth;
      };
      const cards = [...document.querySelectorAll('[data-composer-card]')];
      const visible = cards.filter(rendered);
      if (!visible.length) return null;
      const sessionId = [...document.querySelectorAll('[data-conversation-session]')]
        .filter(rendered)
        .map((node) => node.getAttribute('data-conversation-session'))
        .find(Boolean);
      const primary = visible.filter((card) => !card.closest('[data-sidebar-chat]')
        && card.closest('.pI_x6G_mainPanel, [data-composer-seat]'));
      if (sessionId) {
        const activePrimary = primary.find((card) => card.closest('[data-conversation-session]')
          ?.getAttribute('data-conversation-session') === sessionId);
        if (activePrimary) return activePrimary;
      }
      // A new-chat hero has no session id, while an embedded subagent chat
      // does. The main-panel card must still win over that child session.
      if (primary.length) return primary[0];
      if (sessionId) {
        const active = visible.find((card) => card.closest('[data-conversation-session]')
          ?.getAttribute('data-conversation-session') === sessionId);
        if (active) return active;
      }
      return visible.find((card) => !card.closest('[data-sidebar-chat]')) || visible[0];
    };
    // Shared by Settings, the optimizer and composer value sync. The DOM is
    // authoritative for the visible conversation; callers that need a service
    // fallback layer it on top of this id.
    const findVisibleConversationId = () => {
      const card = findComposerCard();
      // If the selected primary card has no session (new-chat hero), do not
      // borrow a visible subagent/embedded session id from elsewhere in the DOM.
      return card?.closest('[data-conversation-session]')?.getAttribute('data-conversation-session') || '';
    };
    const readCurrentModel = (dirs, sessionId) => {
      try {
        if (!dirs || !sessionId || typeof dirs.directoryFor !== 'function') return null;
        const current = dirs.directoryFor(sessionId)?.store?.getSnapshot?.()?.current;
        if (!current || typeof current.provider !== 'string' || typeof current.model !== 'string') return null;
        return { provider: current.provider, model: current.model };
      } catch (error) { return null; }
    };
    const optimizeRowSessionId = () => findVisibleConversationId();
    const optimizeRowLiveModel = () => readCurrentModel(fairyCtx?.get?.('modelDirectories'), optimizeRowSessionId());

    // Model override for the composer prompt optimizer. Empty = follow the
    // model currently selected in the composer; a chosen pair is persisted as
    // a Fairy setting and applied by the host on every device.
    //
    // The optimizer itself is a session-independent host route, so this picker
    // must not depend on a live conversation either: Settings can be opened on
    // the new-chat screen, where no session directory exists. That dependency
    // left the list with only the "follow" entry, so no provider could be
    // chosen at all. Prefer the session directory (it carries the provider
    // failures the composer shows) and fall back to the Host catalog, which is
    // the same source the native model picker fills from.
    function OptimizeModelRow(props) {
      const [options, setOptions] = React.useState([]);
      const [catalogState, setCatalogState] = React.useState('loading');
      React.useEffect(() => {
        let alive = true;
        const collect = (groups) => {
          const list = [];
          for (const group of (Array.isArray(groups) ? groups : [])) {
            for (const model of (Array.isArray(group.models) ? group.models : [])) {
              const provider = String(group.id || '');
              const modelId = String(model.id || '');
              if (!provider || !modelId) continue;
              list.push({
                value: provider + '|' + modelId,
                label: (group.name || group.label || provider) + ' · ' + (model.name || model.label || modelId),
              });
            }
          }
          return list;
        };
        const load = async () => {
          const list = [];
          try {
            const dirs = fairyCtx?.get?.('modelDirectories');
            const sid = optimizeRowSessionId();
            if (dirs && sid && typeof dirs.directoryFor === 'function') {
              try {
                const directory = dirs.directoryFor(sid);
                await directory.load?.();
                if (!alive) return;
                list.push(...collect(directory.store?.getSnapshot?.()?.groups));
              } catch (error) { /* no live session scope: use the Host catalog */ }
            }
          } catch (error) { /* service absent */ }
          if (!list.length) {
            try {
              const api = fairyCtx || {};
              const response = await (api.remote?.session?.modelCatalog?.() || api.get?.('remote')?.session?.modelCatalog?.());
              if (!alive) return;
              if (response && response.ok && response.value) list.push(...collect(response.value.groups));
            } catch (error) { /* offline: the stored value stays usable */ }
          }
          if (!alive) return;
          setOptions(list);
          setCatalogState(list.length ? 'ready' : 'empty');
        };
        load();
        return () => { alive = false; };
      }, []);
      const value = (props.state.optimizeProvider || '') + '|' + (props.state.optimizeModel || '');
      const known = options.some((option) => option.value === value);
      // A stored pair that left the catalog must stay visible and selectable:
      // silently showing "follow" hid exactly the wrong-provider state this
      // setting exists to correct.
      const stale = !!props.state.optimizeProvider && !!props.state.optimizeModel && !known;
      const selected = known ? value : (stale ? value : '');
      const live = optimizeRowLiveModel();
      const followHint = live
        ? '当前跟随：' + live.provider + ' · ' + live.model
        : '当前跟随：输入框里选中的模型';
      return h('div', { className: 'fairy-set-textrow' },
        h('span', { className: 'fairy-set-textlabel' }, '提示词优化模型'),
        h('select', {
          className: 'fairy-set-input',
          value: selected,
          onChange: (event) => {
            const picked = event.target.value;
            if (!picked || picked === value) {
              props.update({ optimizeProvider: '', optimizeModel: '' });
              return;
            }
            const index = picked.indexOf('|');
            props.update({
              optimizeProvider: picked.slice(0, index),
              optimizeModel: picked.slice(index + 1),
            });
          },
        },
          h('option', { value: '' }, '跟随输入框当前模型'),
          ...(stale ? [h('option', { key: value, value }, '不可用：' + value.replace('|', ' · ') + '（选中即清除）')] : []),
          ...options.map((option) => h('option', { key: option.value, value: option.value }, option.label))),
        h('span', { className: 'fairy-set-texthint' },
          stale
            ? '已选的供应商 / 模型不在当前目录里，优化会失败；换成下面的可用项。'
            : (catalogState === 'empty'
              ? '模型目录加载失败，暂时无法指定；可先用「跟随输入框当前模型」。'
              : followHint + '。指定后所有设备都固定用这个模型。')));
    }

    function FairyMapConfig() {
      const [view, setView] = React.useState(null);
      const [provider, setProvider] = React.useState('amap');
      const [timeoutMs, setTimeoutMs] = React.useState('15000');
      const [maxQps, setMaxQps] = React.useState('2');
      const [amapKey, setAmapKey] = React.useState('');
      const [tencentKey, setTencentKey] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [note, setNote] = React.useState('');
      const applyView = (data) => {
        setView(data);
        setProvider(data.provider || 'amap');
        setTimeoutMs(String(data.timeoutMs || 15000));
        setMaxQps(String(data.maxQps || 2));
      };
      const load = async () => {
        try {
          const response = await window.fetch('/fairy-skin/map-config', { credentials: 'same-origin', cache: 'no-store' });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || '地图配置读取失败');
          applyView(data);
          setNote('');
        } catch (error) {
          setNote(error.message || '地图配置读取失败');
        }
      };
      React.useEffect(() => { load(); }, []);
      const save = async (clear = false) => {
        const timeout = Number(timeoutMs);
        const qps = Number(maxQps);
        if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 60000) {
          setNote('超时必须是 1000–60000 毫秒'); return;
        }
        if (!Number.isInteger(qps) || qps < 1 || qps > 20) {
          setNote('QPS 必须是 1–20 的整数'); return;
        }
        if (!clear && amapKey && (amapKey.length < 8 || amapKey.length > 200)) {
          setNote('高德 Key 长度应为 8–200'); return;
        }
        if (!clear && tencentKey && (tencentKey.length < 8 || tencentKey.length > 200)) {
          setNote('腾讯 Key 长度应为 8–200'); return;
        }
        setBusy(true); setNote('');
        try {
          const body = { provider, timeoutMs: timeout, maxQps: qps };
          if (clear) {
            // Clear only the provider that is actually selected: the old button
            // always sent clearAmapKey, so a Tencent key could never be removed.
            body[provider === 'tencent' ? 'clearTencentKey' : 'clearAmapKey'] = true;
          } else {
            if (amapKey) body.amapKey = amapKey;
            if (tencentKey) body.tencentKey = tencentKey;
          }
          const response = await window.fetch('/fairy-skin/map-config', {
            method: 'POST', credentials: 'same-origin', cache: 'no-store',
            headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || '地图配置保存失败');
          applyView(data);
          setAmapKey('');
          setTencentKey('');
          writeFairySettings({ mapProvider: data.provider, mapTimeoutMs: data.timeoutMs, mapMaxQps: data.maxQps }, { persist: false });
          setNote(clear ? 'Key 已清除' : '地图配置已更新');
        } catch (error) {
          setNote(error.message || '地图配置保存失败');
        } finally {
          setBusy(false);
        }
      };
      const amapReady = view?.key?.configured === true;
      const tencentReady = view?.tencent?.configured === true;
      // One connection card: the data source decides which single Key field is
      // relevant, so the other provider's field is not shown at all.
      const keyRow = (label, value, setValue, ready, placeholder) => h('label', { className: 'fairy-set-textrow' },
        h('span', { className: 'fairy-set-textlabel' }, label),
        h('input', {
          className: 'fairy-set-input', type: 'password', value,
          placeholder: ready ? '已配置；留空表示不修改' : placeholder,
          autoComplete: 'new-password', spellCheck: false,
          onChange: (event) => setValue(event.target.value),
        }),
        h('span', { className: 'fairy-set-texthint' },
          view ? (ready ? 'Key 已配置，浏览器永远看不到原值。' : '尚未配置 Key，该数据源不可用。') : '正在读取配置…'));
      return h('div', { className: 'fairy-map-config' },
        h('div', { className: 'fairy-set-textrow' },
          h('span', { className: 'fairy-set-textlabel' }, '数据源'),
          h('div', { className: 'fairy-set-seg' },
            h('button', { type: 'button', className: 'fairy-set-seg-btn', 'data-on': provider === 'amap' ? 'true' : 'false', onClick: () => setProvider('amap') }, '高德'),
            h('button', { type: 'button', className: 'fairy-set-seg-btn', 'data-on': provider === 'tencent' ? 'true' : 'false', onClick: () => setProvider('tencent') }, '腾讯'),
            h('button', { type: 'button', className: 'fairy-set-seg-btn', 'data-on': provider === 'osm' ? 'true' : 'false', onClick: () => setProvider('osm') }, '免费 OSM')),
          h('span', { className: 'fairy-set-texthint' }, provider === 'osm'
            ? 'OSM 不需要 Key，但只覆盖驾车/步行/骑行，没有公交与 POI。'
            : '路线、地址解析与 POI 都走这一家；两家 Key 不会同时使用。')),
        provider === 'amap'
          ? keyRow('高德 Web 服务 Key', amapKey, setAmapKey, amapReady, '填写后只保存在 DSH 凭据中')
          : null,
        provider === 'tencent'
          ? keyRow('腾讯位置服务 Key', tencentKey, setTencentKey, tencentReady, '填写后只保存在 DSH 凭据中')
          : null,
        h('details', { className: 'fairy-set-details fairy-map-advanced' },
          h('summary', null, h('span', null, '高级'),
            h('span', { className: 'fairy-set-sect-hint' }, '超时 / 限流')),
          h('div', { className: 'fairy-set-details-body' },
            h('div', { className: 'fairy-map-config-numbers' },
              h('label', { className: 'fairy-set-textrow' },
                h('span', { className: 'fairy-set-textlabel' }, '超时（毫秒）'),
                h('input', { className: 'fairy-set-input', type: 'number', min: 1000, max: 60000, step: 1000, value: timeoutMs, onChange: (event) => setTimeoutMs(event.target.value) })),
              h('label', { className: 'fairy-set-textrow' },
                h('span', { className: 'fairy-set-textlabel' }, 'QPS 上限'),
                h('input', { className: 'fairy-set-input', type: 'number', min: 1, max: 20, step: 1, value: maxQps, onChange: (event) => setMaxQps(event.target.value) }))),
            h('div', { className: 'fairy-set-texthint' }, '默认值够用；只有遇到配额限制或网络慢时才需要调。QPS 同时约束高德与腾讯。'))),
        h('div', { className: 'fairy-map-config-actions' },
          h('button', { type: 'button', className: 'fairy-set-action primary', disabled: busy, onClick: () => save(false) }, busy ? '保存中…' : '保存'),
          provider !== 'osm' && (provider === 'amap' ? amapReady : tencentReady)
            ? h('button', { type: 'button', className: 'fairy-set-action', disabled: busy, onClick: () => save(true) },
              provider === 'amap' ? '清除高德 Key' : '清除腾讯 Key')
            : null,
          h('span', { className: 'fairy-set-texthint', role: 'status' }, note)));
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
      const segment = (key, value, label) => h('button', {
        type: 'button',
        className: 'fairy-set-seg-btn',
        'data-on': (state[key] || (key === 'chatWidth' ? 'standard' : '')) === value ? 'true' : 'false',
        onClick: () => update({ [key]: value }),
      }, label);
      const toggle = (key) => h('button', {
        type: 'button',
        className: 'fairy-set-toggle',
        'data-on': state[key] ? 'true' : 'false',
        onClick: () => update({ [key]: !state[key] }),
      }, state[key] ? '开' : '关');
      // A copy field replaces the old "switch + field" pair: clearing it hides
      // the decoration, so there is nothing extra to toggle.
      const textRow = (key, label, hint, fallback) => h('div', { className: 'fairy-set-textrow', key },
        h('div', { className: 'fairy-set-texthead' },
          h('span', { className: 'fairy-set-textlabel' }, label),
          h('button', {
            type: 'button',
            className: 'fairy-set-textreset',
            onClick: () => update({ [key]: fallback }),
          }, '恢复默认')),
        h('input', {
          className: 'fairy-set-input',
          value: state[key] ?? fallback,
          placeholder: '留空即隐藏',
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
      // Background texture used to be two switches (grid + grain). One four-way
      // control covers the same states without asking the user to reason about
      // two independent booleans that only differ visually.
      const gridOn = state.grid !== false;
      const grainOn = state.grain !== false;
      const backdrop = !gridOn && !grainOn ? 'none' : gridOn && grainOn ? 'both' : (gridOn ? 'grid' : 'grain');
      const setBackdrop = (value) => update({
        grid: value === 'grid' || value === 'both',
        grain: value === 'grain' || value === 'both',
      });
      const backdropBtn = (value, label) => h('button', {
        type: 'button',
        className: 'fairy-set-seg-btn',
        'data-on': backdrop === value ? 'true' : 'false',
        onClick: () => setBackdrop(value),
      }, label);
      const pluginCount = [...new Set(panelLabels().filter((label) => !isFixedLabel(label)))].length;
      return h('div', { className: 'fairy-settings' },
        h('div', { className: 'fairy-set-head' },
          h('span', { className: 'fairy-set-title' }, 'Fairy 设置'),
          h('span', { className: 'fairy-set-ver' }, 'v' + FAIRY_VERSION + ' · client')),
        section('master', '总开关', '关闭后所有设备回到原生界面', [
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '启用 Fairy'),
              h('span', null, '关闭后皮肤装饰、首页看板、待办与会话管理入口一起停用；GenUI 与 Fairy 地图工具仍可用。')),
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
              segment('motion', 'auto', '自动'), segment('motion', 'full', '高特效'), segment('motion', 'low', '低特效'))),
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '背景质感'),
              h('span', null, '全屏淡网格与细颗粒纹理，可单独或同时开启。')),
            h('div', { className: 'fairy-set-seg' },
              backdropBtn('none', '无'), backdropBtn('grid', '网格'),
              backdropBtn('grain', '颗粒'), backdropBtn('both', '网格+颗粒'))),
        ]),
        h('details', { className: 'fairy-set-details' },
          h('summary', null, h('span', null, '自定义特效'),
            h('span', { className: 'fairy-set-sect-hint' }, '眼徽 / 频谱')),
          h('div', { className: 'fairy-set-details-body' },
            row('eye', '眼徽动画', '眨眼、闭眼、半睑、瞟视与呼吸；低特效关闭。'),
            row('wave', '频谱/波形动画', '输入坞上下文的音量条动画；低特效关闭。'),
            h('div', { className: 'fairy-set-texthint' }, '特效档位选「低」时这两项自动关闭，无需单独设置。'))),
        section('layout', '布局', null, [
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '对话宽度'),
              h('span', null, state.chatWidth === 'custom'
                ? '当前为自定义宽度（拖动对话区左右边缘调整；双击边缘恢复标准）。'
                : '标准 880 / 宽 1080 / 满宽自适应；也可以拖动对话区左右边缘微调。')),
            h('div', { className: 'fairy-set-seg' },
              segment('chatWidth', 'standard', '标准'), segment('chatWidth', 'wide', '宽'), segment('chatWidth', 'full', '满宽'))),
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '输入框宽度'),
              h('span', null, state.composerWidth === 'full'
                ? '输入框左右占满对话区域，不留缝隙。'
                : '默认与对话区同宽，左右边缘对齐。')),
            h('div', { className: 'fairy-set-seg' },
              segment('composerWidth', 'match', '同宽'), segment('composerWidth', 'full', '占满'))),
        ]),
        section('home', '首页', '看板与待办', [
          h(FairyHomeSettings),
        ]),
        section('optimize', '提示词优化', '输入框发送键左侧', [
          h(OptimizeModelRow, { state, update }),
        ]),
        section('map', '地图', 'Fairy 原生工具 · 自由地图卡', [
          h(FairyMapConfig),
        ]),
        h('details', { className: 'fairy-set-details' },
          h('summary', null, h('span', null, '插件'),
            h('span', { className: 'fairy-set-sect-hint' }, pluginCount ? pluginCount + ' 个 · 显隐' : '显隐')),
          h('div', { className: 'fairy-set-details-body' },
            h(FairyPluginVisibility, { state, update }))),
        h('details', { className: 'fairy-set-details' },
          h('summary', null, h('span', null, '高级 · 文案'),
            h('span', { className: 'fairy-set-sect-hint' }, '留空即隐藏')),
          h('div', { className: 'fairy-set-details-body' },
            textRow('brandSubText', '品牌副标题', '显示在 FAIRY 下方；清空后只留 FAIRY。', BRAND_SUB),
            textRow('heroTitleA', 'Hero 主标题 A', '高亮前段', HERO_COPY.titleA),
            textRow('heroTitleB', 'Hero 主标题 B', '高亮强调段', HERO_COPY.titleB),
            textRow('heroTitleC', 'Hero 主标题 C', '高亮后段', HERO_COPY.titleC),
            textRow('heroSub', 'Hero 副标题', '大标题下方的小字；清空后隐藏。', HERO_COPY.sub),
            textRow('placeholder', '输入框提示', '输入坞的占位文案', HERO_COPY.placeholder),
            textRow('footerLabel', '会话入口文案', '左下角按钮文字；清空后入口隐藏。', '会话与工作区'),
            h('div', { className: 'fairy-set-texthint' }, '原来的「品牌副标题 / Hero 文案」开关已合并到这里：清空哪一项，哪一项就不显示。'))),
        h('div', { className: 'fairy-set-foot' },
          h('button', {
            type: 'button',
            className: 'fairy-set-reset',
            title: '只重置皮肤、布局与文案；首页待办、地图 Key 与飞书连接不受影响',
            onClick: () => setState(writeFairySettings({ ...DEFAULT_SETTINGS })),
          }, '恢复默认'),
          h('span', null, sync === 'synced'
            ? '设置保存在本机 DSH，换浏览器或设备同样生效。'
            : sync === 'saving'
              ? '正在写入本机 DSH…'
              : '本机 DSH 暂时不可达，设置暂存在本浏览器。')));
    }

    const EYE_SVG = `<!-- SPDX-License-Identifier: Apache-2.0 Adapted from Fairy-DSH, Copyright 2026 Chengzhibense. Source commit d639887a386b0de6fef2e61c97dc268631854591: mascot-geometry.js / mascot-eye-svg.js (see ../NOTICE). MODIFIED for pi-fairy-animation: standalone SVG, padded canvas, named offline animation anchors, white outer halo in both themes, separate contrast edge; browser effects, states, scanlines and glitch clones removed. Generated PNGs and vector previews inherit this attribution; see ../NOTICE. --> <svg class="fairy-eye-svg" xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-1 -1 162 162"> <defs> <linearGradient id="outer-gradient" x1=".2" y1="0" x2=".8" y2="1"> <stop stop-color="#3145d6"/> <stop offset=".54" stop-color="#2233b2"/> <stop offset="1" stop-color="#2b3cbc"/> </linearGradient> <!-- One static radial field replaces separate halo strokes, avoiding alpha seams. --> <radialGradient id="sclera-halo-gradient" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="56" color-interpolation="linearRGB"> <stop offset=".82" stop-color="#ffffff" stop-opacity="0"/> <stop offset=".864" stop-color="#ffffff" stop-opacity=".22"/> <stop offset=".875" stop-color="#ffffff" stop-opacity=".28"/> <stop offset=".89" stop-color="#ffffff" stop-opacity=".19"/> <stop offset=".91" stop-color="#ffffff" stop-opacity=".11"/> <stop offset=".94" stop-color="#ffffff" stop-opacity=".07"/> <stop offset=".96" stop-color="#ffffff" stop-opacity=".035"/> <stop offset="1" stop-color="#ffffff" stop-opacity="0"/> </radialGradient> <radialGradient id="outer-halo-gradient" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="79" color-interpolation="linearRGB"> <stop offset=".80" stop-color="#ffffff" stop-opacity="0"/> <stop offset=".84" stop-color="#ffffff" stop-opacity=".10"/> <stop offset=".868" stop-color="#ffffff" stop-opacity=".28"/> <stop offset=".90" stop-color="#ffffff" stop-opacity=".18"/> <stop offset=".95" stop-color="#ffffff" stop-opacity=".06"/> <stop offset=".99" stop-color="#ffffff" stop-opacity=".02"/> <stop offset="1" stop-color="#ffffff" stop-opacity="0"/> </radialGradient> <radialGradient id="highlight-halo-gradient" gradientUnits="userSpaceOnUse" cx="98" cy="100.5" r="18" color-interpolation="linearRGB"> <stop offset=".53" stop-color="#f5f8fd" stop-opacity="0"/> <stop offset=".56" stop-color="#f5f8fd" stop-opacity=".16"/> <stop offset=".611" stop-color="#f5f8fd" stop-opacity=".43"/> <stop offset=".72" stop-color="#f5f8fd" stop-opacity=".19"/> <stop offset=".77" stop-color="#f5f8fd" stop-opacity=".12"/> <stop offset=".83" stop-color="#f5f8fd" stop-opacity=".055"/> <stop offset=".89" stop-color="#f5f8fd" stop-opacity=".02"/> <stop offset=".96" stop-color="#f5f8fd" stop-opacity=".004"/> <stop offset="1" stop-color="#f5f8fd" stop-opacity="0"/> </radialGradient> <clipPath id="fairy-lid-cover-clip"><circle cx="80" cy="80" r="56"/></clipPath> </defs> <!-- 79-unit halo within an 81-unit half-canvas: padding with near-original apparent disc size. --> <g id="fairy"> <circle id="outer-halo" cx="80" cy="80" r="79" fill="url(#outer-halo-gradient)"/> <!-- Only this supporting edge changes with theme; white rim and halo stay white. --> <circle id="contrast-edge" cx="80" cy="80" r="68" fill="none" stroke="#dceaff" stroke-width="1.8"/> <circle id="outer-disc" cx="80" cy="80" r="68" fill="url(#outer-gradient)" stroke="#f2fbff" stroke-width="1.2"/> <g id="corners" transform="rotate(0 80 80)" fill="#1f2573"> <circle cx="80" cy="80" r="51.75"/> <rect x="37" y="37" width="86" height="86" rx="2" transform="rotate(3 80 80)"/> </g> <g id="eye-anatomy"><g id="sclera" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="48" fill="#eef0f5"/> <circle id="sclera-halo" cx="80" cy="80" r="56" fill="url(#sclera-halo-gradient)"/> <circle cx="80" cy="80" r="48" fill="none" stroke="#ffffff" stroke-width=".8" stroke-opacity=".16"/> </g> <g id="iris-outer" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="33" fill="#9daee0"/> </g> <g id="iris-blue" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="24.15" fill="#eef0f5"/> <circle cx="80" cy="80" r="23.5" fill="#2f74c9"/> </g> <g id="pupil" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="16.6" fill="none" stroke="#f5f8fd" stroke-width=".1"/> <circle cx="80" cy="80" r="16" fill="#2e2f78"/> </g> <!-- Same phase as blue iris, but painted last (above pupil), as in upstream. --> <g id="highlight" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle id="highlight-halo" cx="98" cy="100.5" r="18" fill="url(#highlight-halo-gradient)"/> <circle id="catchlight-lower-right" cx="98" cy="100.5" r="11" fill="#f5f8fd"/> </g> </g> <g id="fairy-lid-cover" clip-path="url(#fairy-lid-cover-clip)"><path class="fairy-lid-shape" d="M20 60 Q80 90 140 60 V-40 H20 Z" fill="#1f2573"/></g> </g> </svg> `;

    const LOGO_SVG = `<svg class="fairy-logo-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true"><defs><radialGradient id="fairy-logo-blue" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#00103c"/><stop offset="70%" stop-color="#0a2f9e"/><stop offset="79%" stop-color="#0a2f98"/><stop offset="86%" stop-color="#133fa8"/><stop offset="94%" stop-color="#1e55c0"/><stop offset="100%" stop-color="#2f6ac8"/></radialGradient><clipPath id="fairy-logo-core"><circle cx="50" cy="50" r="17.5"/></clipPath></defs><circle cx="50" cy="50" r="50" fill="#f5f5f3"/><circle cx="50" cy="50" r="47" fill="url(#fairy-logo-blue)"/><path d="M50 9 Q60 32 76 25 Q72 40 91 50 Q72 60 76 75 Q60 68 50 91 Q40 68 24 75 Q28 60 9 50 Q28 40 24 25 Q40 32 50 9 Z" fill="#000205"/><circle cx="50" cy="50" r="37" fill="#000205"/><circle cx="50" cy="50" r="27" fill="#f0f0ee"/><circle cx="50" cy="50" r="17.5" fill="#040b16"/><path d="M58.0 53.0 C62.0 53.0 66.0 56.0 66.0 59.5 C66.0 63.0 63.0 66.0 58.0 66.8 C54.0 67.5 50.5 67.0 49.5 66.5 C48.5 63.0 49.0 59.5 50.5 57.5 C52.5 55.0 55.0 53.0 58.0 53.0 Z" fill="#f5f5f2" clip-path="url(#fairy-logo-core)"/></svg>`;

    function Eye(props) {
      return h('div', {
        className: 'fairy-eye ' + (props && props.className ? props.className : ''),
        dangerouslySetInnerHTML: { __html: EYE_SVG },
      });
    }
    function FairyBrandEye() {
      return h('span', {
        className: 'fairy-brand-eye',
        'aria-hidden': 'true',
        dangerouslySetInnerHTML: { __html: LOGO_SVG },
      });
    }
    function FairyBrandName() {
      return h('span', { className: 'fairy-brand-txt' },
        h('b', null, 'FAIRY'),
        h('span', null, BRAND_SUB),
      );
    }
    // ── home dashboard ────────────────────────────────────────────────────
    // The new-chat page carries what the profile's own session list cannot:
    // Timeline progress for recent sessions plus personal and per-project
    // todos. The host half (lib/home.js) owns both the aggregation and the
    // JSON file, so this component never touches a session log.
    const HOME_ENDPOINT = '/fairy-skin/home';
    const HOME_REFRESH_MS = 30000;
    /** Nodes shown per project on the home board; the rest live on the 待办 page. */
    const TODO_ROWS = 4;
    const HOME_STATUS_LABEL = { active: '进行中', blocked: '受阻', paused: '暂停', pending: '待开始', done: '已完成' };
    let homeCache = null;
    let fairyToastSink = null;
    const notifyFairy = (text) => { if (fairyToastSink) fairyToastSink(text); };

    function fairyAgo(ts) {
      const delta = Date.now() - Number(ts || 0);
      if (!Number.isFinite(delta) || delta < 0) return '';
      const minutes = Math.floor(delta / 60000);
      if (minutes < 1) return '刚刚';
      if (minutes < 60) return minutes + ' 分钟前';
      const hours = Math.floor(minutes / 60);
      if (hours < 24) return hours + ' 小时前';
      return Math.floor(hours / 24) + ' 天前';
    }

    function fairyHomeFetch(body) {
      try {
        return window.fetch(HOME_ENDPOINT, body
          ? { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) }
          : { credentials: 'same-origin', cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : null))
          .catch(() => null);
      } catch (error) {
        return Promise.resolve(null);
      }
    }

    function fairyHomeAct(body) {
      return fairyHomeFetch(body).then((next) => (next && next.ok ? next : null));
    }

    /** The Conversation currently retained by the host's main view, if any. */
    function fairyMainViewSessionId() {
      try {
        const sessions = fairyCtx && typeof fairyCtx.get === 'function' ? fairyCtx.get('sessions') : null;
        const list = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function'
          ? sessions.list.getSnapshot()
          : null;
        const main = Object.values((list && list.byId) || {})
          .find((row) => row && row.blank !== true && (row.retainedBy?.mainView || 0) > 0);
        return main?.id;
      } catch (error) {
        return undefined;
      }
    }

    // A Session opened from the Workspace/sidebar never passes through the
    // home row click handler. The board is the only place that knows which log
    // version a Conversation had when it was rendered, so read acknowledgement
    // is derived from the board itself: while the main-view Conversation still
    // appears on it as unread, that row's version is the one to acknowledge.
    // A row that is absent is already read — nothing to retry.
    const homeSeenRequests = new Map();
    let homeSeenBoard = null;
    function fairyMarkVisibleSessionSeen(data = null) {
      if (data && data.ok === true && data.pending !== true) homeSeenBoard = data;
      const current = fairyMainViewSessionId();
      if (!current) return;
      const rows = (homeSeenBoard && homeSeenBoard.sessions) || [];
      const row = rows.find((item) => item && item.id === current);
      const version = row && row.log;
      if (!version || !Number.isFinite(version.ms)) return;
      if ((homeSeenRequests.get(current) ?? -1) >= version.ms) return;
      homeSeenRequests.set(current, version.ms);
      fairyHomeAct({ op: 'seen', sessionId: current, version }).then((result) => {
        if (!result) homeSeenRequests.delete(current);
      });
    }

    /** Push the board's todos into the Feishu Bitable (host resolves the bot). */
    function fairyFeishuSync() {
      try {
        return window.fetch('/fairy-skin/feishu-sync', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }).then((response) => (response.ok ? response.json() : null)).catch(() => null);
      } catch (error) {
        return Promise.resolve(null);
      }
    }

    function fairyCalendarRequest(method) {
      try {
        return window.fetch('/fairy-skin/feishu-calendar', {
          method,
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          ...(method === 'POST' ? { body: '{}' } : {}),
        }).then((response) => (response.ok ? response.json() : null)).catch(() => null);
      } catch (error) {
        return Promise.resolve(null);
      }
    }

    function fairyCalendarPull() {
      try {
        return window.fetch('/fairy-skin/feishu-calendar/pull', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }).then((response) => (response.ok ? response.json() : null)).catch(() => null);
      } catch (error) {
        return Promise.resolve(null);
      }
    }

    function fairyOpenSession(id) {
      try {
        const workspace = fairyCtx && typeof fairyCtx.get === 'function' ? fairyCtx.get('uiWorkspace') : null;
        if (workspace && typeof workspace.openSession === 'function') workspace.openSession(id);
      } catch (error) { /* navigation is best-effort */ }
    }

    function fairyOpenWorkspaceNew(workspaceId) {
      try {
        const workspace = fairyCtx && typeof fairyCtx.get === 'function' ? fairyCtx.get('uiWorkspace') : null;
        if (!workspaceId) { notifyFairy('该项目未关联工作区，无法新建对话'); return; }
        if (!workspace) { notifyFairy('工作区服务暂不可用，请重试'); return; }
        if (typeof workspace.startSession === 'function') {
          workspace.startSession(workspaceId);
        } else if (typeof workspace.openWorkspace === 'function') {
          // Compatibility with older hosts: the second argument is a callback,
          // never a boolean. Keep the native promise rejection observable.
          Promise.resolve(workspace.openWorkspace(workspaceId)).catch(() => notifyFairy('无法新建对话，请重试'));
        }
      } catch (error) {
        notifyFairy('无法新建对话，请重试');
      }
    }

    const FAIRY_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    /** Short, human due label: today / tomorrow / weekday / MM-DD. */
    function fairyDueLabel(due, today) {
      if (!due) return '';
      if (due === today) return '今天';
      const base = Date.parse(today + 'T00:00:00');
      const target = Date.parse(due + 'T00:00:00');
      if (Number.isFinite(base) && Number.isFinite(target)) {
        const diff = Math.round((target - base) / 86400000);
        if (diff === 1) return '明天';
        if (diff === -1) return '昨天';
        if (diff > 1 && diff <= 6) return FAIRY_WEEKDAYS[new Date(target).getDay()];
      }
      return due.slice(5);
    }

    function fairyDateOffset(today, days) {
      const date = new Date((today || fairyTodayKey()) + 'T12:00:00');
      if (!Number.isFinite(date.getTime())) return today || '';
      date.setDate(date.getDate() + days);
      return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
    }

    function fairyTodayKey() {
      const date = new Date();
      return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
    }

    function fairyPathBasename(value) {
      const parts = String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').split('/');
      return parts[parts.length - 1] || '';
    }

    /** Workspaces are authoritative; stored projects fill gaps for legacy data. */
    function fairyTodoProjects(data) {
      const rows = [];
      const seen = new Set();
      const add = (name, extra = {}) => {
        const project = String(name || '').trim();
        if (!project || seen.has(project)) return;
        seen.add(project);
        rows.push({ project, title: extra.title || project, path: extra.path || '', id: extra.id || '' });
      };
      for (const item of (data && data.workspaces) || []) add(item.project || fairyPathBasename(item.path), item);
      for (const item of (data && data.projectsInfo) || []) add(item.project, item);
      for (const item of (data && data.projects) || []) add(item);
      for (const item of Object.keys((data && data.todos && data.todos.projects) || {})) add(item);
      return rows;
    }

    function fairyProjectTodos(data, name) {
      const projects = data && data.todos && data.todos.projects;
      return projects && Object.hasOwn(projects, name) && Array.isArray(projects[name]) ? projects[name] : [];
    }

    /** Every workspace project, including 0% / 100% / no-todo ones. */
    function fairyBoardProjects(data) {
      return ((data && data.projectsInfo) || []).slice();
    }

    function fairyValidDate(value) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
      const date = new Date(value + 'T12:00:00');
      return Number.isFinite(date.getTime())
        && date.getFullYear() === Number(value.slice(0, 4))
        && date.getMonth() + 1 === Number(value.slice(5, 7))
        && date.getDate() === Number(value.slice(8, 10));
    }

    /**
     * One composer for every add entry point: home panels, the todo page and
     * each project group. It owns validation and submission, not list rendering.
     */
    function FairyTodoDialog(props) {
      const projects = Array.isArray(props.projects) ? props.projects : [];
      const initialProject = projects.some((item) => item.project === props.initialProject)
        ? props.initialProject : (props.initialScope === 'project' ? (projects[0] || {}).project || '' : '');
      const [scope, setScope] = React.useState(props.initialScope === 'project' ? 'project' : 'personal');
      const [project, setProject] = React.useState(initialProject);
      const [mode, setMode] = React.useState(props.initialMode === 'batch' ? 'batch' : 'single');
      const [text, setText] = React.useState('');
      const [due, setDue] = React.useState(props.defaultDue || '');
      const [busy, setBusy] = React.useState(false);
      const [error, setError] = React.useState('');
      const dialogRef = React.useRef(null);
      const inputRef = React.useRef(null);
      const busyRef = React.useRef(false);
      const titleId = React.useId();
      const today = props.today || fairyTodayKey();
      const selected = projects.find((item) => item.project === project) || null;
      const lineCount = text.split('\n').filter((line) => line.trim()).length;
      busyRef.current = busy;

      const close = React.useCallback(() => {
        if (!busyRef.current && typeof props.onClose === 'function') props.onClose();
      }, [props.onClose]);

      React.useEffect(() => {
        const opener = document.activeElement;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            close();
            return;
          }
          if (event.key !== 'Tab') return;
          const nodes = [...(dialogRef.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]') || [])]
            .filter((node) => node.getClientRects().length > 0);
          if (!nodes.length) {
            event.preventDefault();
            dialogRef.current?.focus();
            return;
          }
          const first = nodes[0];
          const last = nodes[nodes.length - 1];
          const active = document.activeElement;
          if (!dialogRef.current?.contains(active)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          } else if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => {
          window.cancelAnimationFrame(frame);
          document.removeEventListener('keydown', onKeyDown);
          document.body.style.overflow = previousOverflow;
          if (opener && typeof opener.focus === 'function' && opener.isConnected) opener.focus();
        };
      }, [close]);

      React.useEffect(() => {
        if (scope === 'project' && !projects.some((item) => item.project === project)) setProject((projects[0] || {}).project || '');
      }, [projects, project, scope]);

      const changeScope = (next) => {
        setScope(next);
        setError('');
        if (next === 'project' && !projects.some((item) => item.project === project)) setProject((projects[0] || {}).project || '');
      };

      const onEditorKeyDown = (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault();
          dialogRef.current?.requestSubmit();
        }
      };

      const submit = async (event) => {
        event.preventDefault();
        if (busyRef.current) return;
        if (scope === 'project' && !project) { setError('请先选择工作区'); return; }
        let body;
        if (mode === 'single') {
          const value = text.trim();
          if (!value) { setError('请填写待办内容'); return; }
          if (value.length > 200) { setError('待办内容最多 200 字'); return; }
          if (due && !fairyValidDate(due)) { setError('请选择有效截止日期'); return; }
          body = { op: 'add', scope, ...(scope === 'project' ? { project } : {}), text: value, due };
        } else {
          const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
          if (!lines.length) { setError('请至少输入一条待办'); return; }
          if (lines.length > 200) { setError('单次最多导入 200 条'); return; }
          const items = lines.map((line) => {
            const match = line.match(/^(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2})\s+(.*)$/);
            if (!match) return { text: line, due };
            let stamp = match[1];
            if (stamp.includes('/')) {
              const [month, day] = stamp.split('/').map(Number);
              stamp = today.slice(0, 4) + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
            }
            return { text: match[2], due: stamp };
          });
          if (items.some((item) => !item.text || item.text.length > 200)) { setError('每条待办为 1–200 字'); return; }
          if (items.some((item) => item.due && !fairyValidDate(item.due))) { setError('批量日期格式应为 YYYY-MM-DD 或 M/D'); return; }
          body = { op: 'batch', scope, ...(scope === 'project' ? { project } : {}), items };
        }
        setBusy(true);
        setError('');
        const next = await fairyHomeAct(body);
        setBusy(false);
        if (!next) {
          const message = mode === 'batch' ? '批量导入失败，草稿已保留' : '待办保存失败，草稿已保留';
          setError(message);
          notifyFairy(message);
          return;
        }
        notifyFairy(mode === 'batch' ? '已导入 ' + body.items.length + ' 条待办' : '待办已添加');
        if (typeof props.onSaved === 'function') props.onSaved(next, body);
      };

      const overlay = h('div', {
        className: 'fairy-todo-overlay',
        onMouseDown: (event) => { if (event.target === event.currentTarget) close(); },
      },
        h('form', {
          ref: dialogRef,
          className: 'fairy-todo-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          tabIndex: -1,
          'aria-labelledby': titleId,
          onSubmit: submit,
        },
          h('header', { className: 'fairy-todo-dialog-head' },
            h('div', null,
              h('h2', { id: titleId }, mode === 'batch' ? '批量添加待办' : '新建待办'),
              h('p', null, '内容保存到 Fairy 首页与待办页。')),
            h('button', { type: 'button', className: 'fairy-todo-close', 'aria-label': '关闭', disabled: busy, onClick: close }, '×')),
          h('div', { className: 'fairy-todo-tabs', role: 'tablist', 'aria-label': '添加方式' },
            h('button', { type: 'button', role: 'tab', disabled: busy, 'aria-selected': mode === 'single', className: mode === 'single' ? 'on' : '', onClick: () => { setMode('single'); setError(''); } }, '单个待办'),
            h('button', { type: 'button', role: 'tab', disabled: busy, 'aria-selected': mode === 'batch', className: mode === 'batch' ? 'on' : '', onClick: () => { setMode('batch'); setError(''); } }, '批量导入')),
          h('fieldset', { className: 'fairy-todo-fields', disabled: busy },
            h('div', { className: 'fairy-todo-field' },
              h('span', { className: 'fairy-todo-label' }, '归属'),
              h('div', { className: 'fairy-todo-scope' },
                h('button', { type: 'button', 'aria-pressed': scope === 'personal', className: scope === 'personal' ? 'on' : '', onClick: () => changeScope('personal') }, '个人待办'),
                h('button', { type: 'button', 'aria-pressed': scope === 'project', className: scope === 'project' ? 'on' : '', onClick: () => changeScope('project') }, '项目待办'))),
            scope === 'project' ? h('label', { className: 'fairy-todo-field' },
              h('span', { className: 'fairy-todo-label' }, '工作区'),
              h('select', { 'aria-label': '待办归属工作区', value: project, onChange: (event) => { setProject(event.target.value); setError(''); } },
                projects.length ? projects.map((item) => h('option', {
                  key: item.project, value: item.project,
                }, item.title && item.title !== item.project ? item.title + ' · ' + item.project : item.project)) : h('option', { value: '' }, '暂无工作区')),
              h('span', { className: 'fairy-todo-path', title: selected?.path || '' }, selected?.path || (projects.length ? '请选择工作区' : '请先在 DSH 中添加工作区')))
              : null,
            mode === 'single' ? h('label', { className: 'fairy-todo-field' },
              h('span', { className: 'fairy-todo-label' }, '待办内容'),
              h('input', {
                ref: inputRef, value: text, maxLength: 200, autoComplete: 'off', enterKeyHint: 'done',
                'aria-label': '待办内容', placeholder: '要完成什么？',
                onChange: (event) => { setText(event.target.value); setError(''); },
                onKeyDown: onEditorKeyDown,
              }),
              h('span', { className: 'fairy-todo-count' }, text.length + '/200'))
              : h('label', { className: 'fairy-todo-field' },
                h('span', { className: 'fairy-todo-label' }, '待办清单'),
                h('textarea', {
                  ref: inputRef, value: text, rows: 7, 'aria-label': '批量待办，每行一个节点',
                  placeholder: '每行一个节点，可带日期：\n2026-12-02 完成依赖梳理\n12/5 输出周报',
                  onChange: (event) => { setText(event.target.value); setError(''); },
                  onKeyDown: onEditorKeyDown,
                }),
                h('span', { className: 'fairy-todo-count' }, lineCount + ' 条 · 最多 200 条')),
            h('div', { className: 'fairy-todo-field' },
              h('span', { className: 'fairy-todo-label' }, mode === 'batch' ? '默认截止日期' : '截止日期'),
              h('div', { className: 'fairy-todo-date-row' },
                h('input', { type: 'date', 'aria-label': '截止日期', value: due, onChange: (event) => { setDue(event.target.value); setError(''); } }),
                h('button', { type: 'button', onClick: () => setDue(today) }, '今天'),
                h('button', { type: 'button', onClick: () => setDue(fairyDateOffset(today, 1)) }, '明天'),
                h('button', { type: 'button', onClick: () => setDue('') }, '无日期')),
              h('span', { className: 'fairy-todo-hint' }, mode === 'batch' ? '行首日期优先；未标注的使用此日期。' : '可选；首页个人待办默认展示今天及逾期事项。'))),
          error ? h('div', { className: 'fairy-todo-error', role: 'alert' }, error) : null,
          h('footer', { className: 'fairy-todo-dialog-foot' },
            h('span', null, 'Ctrl / ⌘ + Enter 保存'),
            h('div', null,
              h('button', { type: 'button', className: 'fairy-todo-cancel', disabled: busy, onClick: close }, '取消'),
              h('button', {
                type: 'submit', className: 'fairy-todo-submit', disabled: busy || !text.trim() || (scope === 'project' && !project),
                'aria-busy': busy,
              }, busy ? '保存中…' : mode === 'batch' ? '导入待办' : '添加待办')))));
      return ReactDOM.createPortal(overlay, document.body);
    }

    function FairyHome() {
      const homeRef = React.useRef(null);
      const [data, setData] = React.useState(homeCache);
      const [todoDialog, setTodoDialog] = React.useState(null);
      const closeTodo = React.useCallback(() => setTodoDialog(null), []);
      const [reading, setReading] = React.useState(!homeCache);
      const [paneProject, setPaneProject] = React.useState('');
      const setProject = (name) => setPaneProject(name);

      // The column heights are measured, not guessed from the viewport: a fixed
      // calc(100dvh - N) left the project panel's bottom buttons under the
      // composer on tablets, which is why that side 「would not scroll」.
      React.useEffect(() => {
        const root = homeRef.current;
        if (!root) return undefined;
        const fit = () => {
          const wide = window.matchMedia('(min-width: 821px)').matches;
          // Only the right column is measured: the session list owns its own
          // scroll body, and resizing that column made a wheel over the list
          // drag the whole column (the panel header moved).
          const column = root.querySelector('.fairy-home-col-right');
          if (!wide || !column) {
            if (column) column.style.maxHeight = '';
            return;
          }
          const composer = document.querySelector('[data-fairy-composer]')
            || document.querySelector('[data-slot="conversation.composer.bar"]');
          const top = root.getBoundingClientRect().top;
          const limit = composer ? composer.getBoundingClientRect().top : window.innerHeight - 24;
          const height = Math.max(180, Math.floor(limit - top - 14));
          column.style.maxHeight = height + 'px';
        };
        fit();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
        if (observer) observer.observe(root);
        window.addEventListener('resize', fit);
        return () => {
          if (observer) observer.disconnect();
          window.removeEventListener('resize', fit);
        };
      }, [data]);
      const accept = (next) => {
        if (!next || next.ok !== true) return;
        // A placeholder answer (scan still running) must not replace real rows.
        if (next.pending === true) return;
        homeCache = next;
        fairyMarkVisibleSessionSeen(next);
        setData(next);
        setReading(false);
      };
      const refresh = React.useCallback(() => {
        setReading(true);
        fairyHomeFetch().then((next) => {
          if (next && next.ok === true && next.pending !== true) accept(next);
          else setReading(true);
        });
      }, []);
      React.useEffect(() => {
        refresh();
        const timer = window.setInterval(refresh, HOME_REFRESH_MS);
        const onFocus = () => refresh();
        // The settings card writes prefs through its own request; re-read as
        // soon as it lands so a toggled panel appears/disappears immediately
        // instead of after the next 30s poll.
        const onLocalWrite = () => refresh();
        window.addEventListener('focus', onFocus);
        window.addEventListener('fairy-home-refresh', onLocalWrite);
        return () => {
          window.clearInterval(timer);
          window.removeEventListener('focus', onFocus);
          window.removeEventListener('fairy-home-refresh', onLocalWrite);
        };
      }, [refresh]);

      // The board never navigates on its own: starting a new Conversation and
      // being thrown back into an older unread one is a regression the owner
      // reported. Rows are entry points; only a click opens a session.

      const prefs = (data && data.prefs) || {};
      const today = (data && data.today) || '';
      // The personal board is a calendar, not a queue: every item is shown,
      // including overdue work that is already done. Hiding a finished overdue
      // item is how it silently disappeared from the owner's board.
      const personal = (data && data.todos && data.todos.personal) || [];
      const personalDone = personal.filter((item) => item.done).length;
      const personalPercent = personal.length ? Math.round(personalDone / personal.length * 100) : 0;

      const stored = prefs.defaultProject || '';
      const project = stored || ((data && data.projects && data.projects[0]) || '');

      // Projects with something to show: a session or a todo line. A bare
      // workspace belongs in the sidebar, not as an empty project chip.
      const boardProjects = fairyBoardProjects(data)
        .filter((info) => Number(info.todosTotal) > 0 || Number(info.sessions) > 0);
      const ongoingProjects = boardProjects;
      // The session column is a real panel toggle now: before this it was still
      // rendered unconditionally, so 「显示会话任务」 looked like a dead switch.
      const showSessions = prefs.showSessions !== false;
      // Personal items are listed even when everything is done: a 100% board
      // still has to let the owner see and uncheck what disappeared.
      const showPersonal = prefs.showPersonal !== false && personal.length > 0;
      const showProject = prefs.showProject !== false && ongoingProjects.length > 0;
      const todoPanelsEnabled = prefs.showPersonal !== false || prefs.showProject !== false;
      const showEmptyActions = todoPanelsEnabled && !showPersonal && !showProject;
      const hasContent = showSessions || showPersonal || showProject || showEmptyActions;

      React.useEffect(() => {
        const root = document.documentElement;
        if (hasContent) root.setAttribute('data-fairy-home', 'on');
        else root.removeAttribute('data-fairy-home');
        return () => root.removeAttribute('data-fairy-home');
      }, [hasContent]);

      // Nothing to draw yet (first paint, a slow host scan, or a failed fetch):
      // keep retrying quickly instead of waiting the full refresh interval, so
      // an empty home never stays empty for half a minute.
      React.useEffect(() => {
        if (hasContent) return undefined;
        const timer = window.setTimeout(refresh, 2500);
        return () => window.clearTimeout(timer);
      }, [hasContent, reading, refresh]);

      if (!data || !hasContent) {
        return h('div', { className: 'fairy-home fairy-home-wait' },
          reading ? h('div', { className: 'fairy-home-hint' }, '看板数据读取中…') : null);
      }

      const act = (body) => fairyHomeAct(body).then(accept);
      const openTodo = (scope, projectName = '', initialMode = 'single') => setTodoDialog({ scope, project: projectName, mode: initialMode });
      const saveTodo = (next) => { accept(next); setTodoDialog(null); };
      const toggleTodo = (scope, projectName, item) => act({ op: 'toggle', scope, project: projectName, id: item.id, done: !item.done });
      const ordered = (list) => {
        const items = list.slice();
        if (prefs.sort === 'manual') return items;
        items.sort((a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999') || a.createdAt - b.createdAt);
        return items;
      };
      const todoRow = (scope, projectName = '') => (item, isNext) => h('label', {
        key: item.id,
        className: 'fairy-home-todo' + (item.done ? ' is-done' : '') + (isNext ? ' is-next' : ''),
        title: isNext ? '下一步：' + item.text : undefined,
        onDoubleClick: () => act({ op: 'remove', scope, project: projectName, id: item.id }),
      },
        h('input', { type: 'checkbox', checked: item.done, onChange: () => toggleTodo(scope, projectName, item) }),
        h('span', { className: 'fairy-home-todo-text' }, item.text),
        item.due ? h('span', { className: 'fairy-home-due' + (!item.done && item.due < today ? ' is-over' : ''), title: item.due }, fairyDueLabel(item.due, today)) : null,
      );

      const ring = (percent, label) => h('span', {
        className: 'fairy-home-mini',
        style: { background: 'conic-gradient(var(--fairy-brand) 0 ' + percent + '%, var(--fairy-line-2) ' + percent + '% 100%)' },
      }, h('i', null, label));

      const openSession = (row) => {
        fairyOpenSession(row.id);
      };
      /** The log version this row was rendered from; the read cursor matches it. */
      const versionOf = (row) => (row && row.log) || { ms: (row && row.updatedAt) || 0 };

      const infoByProject = new Map(((data && data.projectsInfo) || []).map((item) => [item.project, item]));
      const projectsInfo = fairyTodoProjects(data).map((item) => infoByProject.get(item.project) || {
        project: item.project, percent: 0, sessions: 0, todosDone: 0, todosTotal: 0, parts: null,
      });
      const sessionsOf = (name) => (data.sessions || []).filter((row) => row.project === name);
      const todosOf = (name) => fairyProjectTodos(data, name);

      const rowEl = (row) => h('div', { key: row.id, className: 'fairy-home-sgroup' },
        h('div', {
          className: 'fairy-home-sgroup-head',
          role: 'button',
          tabIndex: 0,
          title: '打开会话',
          onClick: () => openSession(row),
          onKeyDown: (event) => { if (event.key === 'Enter') openSession(row); },
        },
          h('span', { className: 'fairy-home-dot', 'data-status': row.status }),
          h('span', { className: 'fairy-home-sgroup-title' }, row.title),
          row.parts
            ? h('span', { className: 'fairy-home-bar fairy-home-sgroup-bar' },
              h('i', { className: 'done', style: { width: Math.max(0, row.parts.done) + '%' } }),
              h('i', { className: 'active', style: { width: Math.max(0, row.parts.active) + '%' } }),
              h('i', { className: 'pending', style: { width: Math.max(0, row.parts.pending) + '%' } }))
            : null,
          row.running === true
            ? h('span', { className: 'fairy-home-running', title: 'Agent 正在这个对话里工作' }, '在跑')
            : null,
          row.unread === true
            ? h('button', {
              className: 'fairy-home-finish',
              title: '标记已读（有新输出前不再出现）',
              'aria-label': '标记已读',
              onClick: (event) => { event.stopPropagation(); act({ op: 'seen', sessionId: row.id, version: versionOf(row) }); },
            }, '✓')
            : null,
          // A conversation with no Timeline tree has no measured progress; a
          // flat "0%" would read as "not started" instead of "not measured".
          h('span', { className: 'fairy-home-sgroup-pct' + (Number.isFinite(row.progress) ? '' : ' is-zero'), title: Number.isFinite(row.progress) ? '' : '这次对话没有任务树' }, Number.isFinite(row.progress) ? Math.round(row.progress) + '%' : '—'),
        ),
        (row.tasks || []).slice(0, 3).map((task) => h('div', { key: task.id, className: 'fairy-home-leaf', 'data-status': task.status },
          h('span', { className: 'fairy-home-leaf-dot' }),
          h('span', { className: 'fairy-home-leaf-text' }, task.title),
        )),
      );

      const markRead = (rows) => {
        if (rows.length === 0) return;
        Promise.all(rows.map((row) => fairyHomeAct({ op: 'seen', sessionId: row.id, version: versionOf(row) })))
          .then(() => { homeCache = null; return fairyHomeFetch(); })
          .then(accept);
      };
      const markAllSeen = (name) => markRead(sessionsOf(name));
      const markAllSeenAll = () => markRead(data.sessions || []);

      // ── left: session tasks, one group per workspace ───────────────────
      const sessionGroups = projectsInfo
        .map((info) => ({ info, list: sessionsOf(info.project) }))
        .filter((group) => group.list.length > 0)
        .map((group) => ({
          ...group,
          // Work in flight first, then the freshest output: the board is a
          // queue of things to read, not a progress table.
          list: group.list.slice().sort((a, b) => Number(b.running === true) - Number(a.running === true)
            || ((b.log && b.log.ms) || 0) - ((a.log && a.log.ms) || 0)),
        }));
      const sessionTotal = sessionGroups.reduce((sum, group) => sum + group.list.length, 0);
      const sessionRunning = sessionGroups.reduce((sum, group) => sum + group.list.filter((row) => row.running === true).length, 0);
      const projectOptions = fairyTodoProjects(data);
      const workspaceIdOf = (name) => (projectOptions.find((item) => item.project === name) || {}).id || '';

      const sessionPanel = h('section', { className: 'fairy-home-panel fairy-home-sessions-panel' },
        h('div', { className: 'fairy-home-head' },
          h('b', null, '会话任务'),
          h('span', null, sessionTotal + ' 条未读 · ' + sessionGroups.length + ' 个工作区'
            + (sessionRunning ? ' · ' + sessionRunning + ' 个在跑' : '')),
          h('span', { className: 'r' },
            h('button', { className: 'fairy-home-addtodo', title: '新建个人待办', onClick: () => openTodo('personal') }, '＋ 待办'),
            h('button', { className: 'fairy-home-readall', title: '把这一栏全部标记为已读', onClick: markAllSeenAll }, '已读全部'),
          ),
        ),
        sessionGroups.length
          ? h('div', { className: 'fairy-home-sessions', role: 'region', 'aria-label': '会话任务列表' },
            sessionGroups.map((group) => h('div', { key: group.info.project, className: 'fairy-home-wsgroup' },
              h('div', { className: 'fairy-home-wshead' },
                h('b', null, group.info.project),
                h('span', null, group.info.percent + '%'),
                h('button', {
                  className: 'fairy-home-newchat',
                  disabled: !workspaceIdOf(group.info.project),
                  title: workspaceIdOf(group.info.project) ? '在工作区新建对话' : '该项目未关联工作区，无法新建对话',
                  'aria-label': workspaceIdOf(group.info.project) ? '在工作区新建对话' : '该项目未关联工作区，无法新建对话',
                  onClick: () => fairyOpenWorkspaceNew(workspaceIdOf(group.info.project)),
                }, '＋ 新对话'),
              ),
              group.list.map(rowEl),
            )))
          : h('div', { className: 'fairy-home-empty' }, '最近没有会话'),
      );

      // ── right: personal todos as a calendar, then the project plan ──────
      // Group today's open list into day buckets so the panel reads like a
      // calendar: overdue, today, tomorrow, later dates, then undated.
      const tomorrow = fairyDateOffset(today, 1);
      const calBuckets = [
        { key: 'over', label: '逾期', hint: '之前未完成' },
        { key: 'today', label: '今天', hint: today.slice(5).replace('-', '/') },
        { key: 'tomorrow', label: '明天', hint: tomorrow.slice(5).replace('-', '/') },
        { key: 'later', label: '之后', hint: '未来日期' },
        { key: 'undated', label: '无日期', hint: '未安排' },
      ].map((bucket) => ({ ...bucket, items: [] }));
      for (const item of ordered(personal)) {
        const bucket = !item.due ? calBuckets[4]
          : item.due < today ? calBuckets[0]
            : item.due === today ? calBuckets[1]
              : item.due === tomorrow ? calBuckets[2]
                : calBuckets[3];
        bucket.items.push(item);
      }
      // Later dates keep chronological order inside their bucket; `ordered`
      // already sorts by due. Undated items follow creation order.
      // Feishu pulls a wide event window; cap each day bucket so the board
      // never turns into a hundred-row scroll. The rest stay on the 待办 page.
      const personalCalendar = h('div', { className: 'fairy-home-cal' },
        calBuckets.filter((bucket) => bucket.items.length).map((bucket) => {
          const shown = bucket.items.slice(0, TODO_ROWS);
          const rest = bucket.items.length - shown.length;
          return h('div', { key: bucket.key, className: 'fairy-home-cal-day', 'data-day': bucket.key },
            h('div', { className: 'fairy-home-cal-head' },
              h('b', null, bucket.label),
              h('span', null, bucket.hint),
              h('em', null, bucket.items.length + ' 项'),
            ),
            h('div', { className: 'fairy-home-todos' }, shown.map((item) => todoRow('personal')(item))),
            rest > 0 ? h('div', { className: 'fairy-home-more' }, '还有 ' + rest + ' 项，见「待办」页') : null,
          );
        }),
      );
      const personalPanel = showPersonal
        ? h('section', { className: 'fairy-home-panel fairy-home-cal-panel' },
          h('div', { className: 'fairy-home-head' },
            ring(personalPercent, personalPercent + '%'),
            h('b', null, '个人待办'),
            h('span', null, personalDone + '/' + personal.length),
          ),
          personalCalendar,
          h('button', { type: 'button', className: 'fairy-home-addentry', onClick: () => openTodo('personal', '', 'single') },
            h('span', { 'aria-hidden': 'true' }, '＋'), '添加个人待办'),
        )
        : null;

      const activeProjectName = paneProject || project;
      const pane = ongoingProjects.find((info) => info.project === activeProjectName) || ongoingProjects[0] || null;
      const paneTodos = pane ? todosOf(pane.project) : [];
      const paneNext = ordered(paneTodos.filter((item) => !item.done))[0] || null;
      // This panel is about the project's todo list only. A project with no
      // todo row has no progress to draw: show 「无任务条」 instead of borrowing
      // the session tree's percentage, which is what mixed the two designs.
      const paneTotal = pane ? paneTodos.length : 0;
      const paneDone = pane ? paneTodos.filter((item) => item.done).length : 0;
      const panePercent = paneTotal ? Math.round(paneDone / paneTotal * 100) : 0;
      const noTaskBar = h('span', { className: 'fairy-home-mini is-none', title: '这个项目还没有待办条' }, h('i', null, '无'));
      const projectPanel = showProject && pane
        ? h('section', { className: 'fairy-home-panel fairy-home-project' },
          h('div', { className: 'fairy-home-head' },
            paneTotal ? ring(panePercent, panePercent + '%') : noTaskBar,
            h('b', null, '项目待办'),
            h('span', null, pane.project + ' · ' + (paneTotal ? paneDone + '/' + paneTotal : '无任务条')),
            h('span', { className: 'r' },
              h('button', {
                className: 'fairy-home-newchat',
                disabled: !workspaceIdOf(pane.project),
                title: workspaceIdOf(pane.project) ? '在工作区新建对话' : '该项目未关联工作区，无法新建对话',
                'aria-label': workspaceIdOf(pane.project) ? '在工作区新建对话' : '该项目未关联工作区，无法新建对话',
                onClick: () => fairyOpenWorkspaceNew(workspaceIdOf(pane.project)),
              }, '＋ 新对话'),
            ),
          ),
          h('div', { className: 'fairy-home-projects' },
            ongoingProjects.map((info) => h('button', {
              key: info.project,
              type: 'button',
              className: info.project === pane.project ? 'on' : '',
              onClick: () => setProject(info.project),
            }, info.project)),
          ),
          h('div', { className: 'fairy-home-todos' }, paneTotal
            ? ordered(paneTodos).slice(0, TODO_ROWS).map((item) => todoRow('project', pane.project)(item, paneNext && item.id === paneNext.id))
            : h('div', { className: 'fairy-home-empty' }, '无任务条')),
          paneTotal > TODO_ROWS
            ? h('div', { className: 'fairy-home-more' }, '还有 ' + (paneTotal - TODO_ROWS) + ' 个待办，见「待办」页')
            : null,
          h('button', { type: 'button', className: 'fairy-home-addentry', onClick: () => openTodo('project', pane.project) },
            h('span', { 'aria-hidden': 'true' }, '＋'), '给 ' + pane.project + ' 添加待办'),
        )
        : null;
      const emptyActionPanel = showEmptyActions
        ? h('section', { className: 'fairy-home-panel' },
          h('div', { className: 'fairy-home-head' }, h('b', null, '待办'), h('span', null, '添加个人或项目事项')),
          h('button', { type: 'button', className: 'fairy-home-addentry', onClick: () => openTodo('personal') },
            h('span', { 'aria-hidden': 'true' }, '＋'), '新建待办'))
        : null;

      // Only mount the columns that have something in them: an empty grid
      // column used to leave a visible half-page gap when a panel was off.
      const rightPanels = [personalPanel, projectPanel, emptyActionPanel].filter(Boolean);
      const showRight = rightPanels.length > 0;
      const singleColumn = !showSessions || !showRight;
      return h(React.Fragment, null,
        h('div', { className: 'fairy-home', ref: homeRef },
          h('div', { className: 'fairy-home-grid' + (singleColumn ? ' single' : '') },
            showSessions ? h('div', { className: 'fairy-home-col fairy-home-col-left' }, sessionPanel) : null,
            showRight ? h('div', { className: 'fairy-home-col fairy-home-col-right' }, ...rightPanels) : null,
          ),
        ),
        todoDialog ? h(FairyTodoDialog, {
          initialScope: todoDialog.scope,
          initialProject: todoDialog.project,
          initialMode: todoDialog.mode,
          defaultDue: todoDialog.scope === 'personal' ? today : '',
          projects: projectOptions,
          today,
          onSaved: saveTodo,
          onClose: closeTodo,
        }) : null,
      );
    }

    function FairyTodoNavIcon(props) {
      const size = Number(props && props.size) || 16;
      return h('span', { className: 'fairy-sm-navIcon', 'aria-hidden': 'true' },
        h('svg', {
          viewBox: '0 0 16 16', width: size, height: size, fill: 'none',
          stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        },
          h('path', { d: 'M3 4.5h1.6M3 8h1.6M3 11.5h1.6' }),
          h('path', { d: 'M6.6 4.5h6.4M6.6 8h6.4M6.6 11.5h4.2' })));
    }

    function FairyTodoPage() {
      const [data, setData] = React.useState(null);
      const [todoDialog, setTodoDialog] = React.useState(null);
      const closeTodo = React.useCallback(() => setTodoDialog(null), []);
      const [filter, setFilter] = React.useState('all');
      const [calendarState, setCalendarState] = React.useState('');
      const [bitableState, setBitableState] = React.useState('');
      const [calendarBusy, setCalendarBusy] = React.useState(false);
      const [bitableBusy, setBitableBusy] = React.useState(false);
      const [calendar, setCalendar] = React.useState(null);

      const accept = (next) => {
        if (!next || !next.ok) return;
        homeCache = next;
        fairyMarkVisibleSessionSeen(next);
        setData(next);
      };
      const refresh = React.useCallback(() => { fairyHomeFetch().then(accept); }, []);
      React.useEffect(() => {
        refresh();
        fairyCalendarRequest('GET').then((next) => { if (next && next.ok) setCalendar(next); });
      }, [refresh]);
      React.useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const result = params.get('feishu');
        if (result === 'calendar-authorized') notifyFairy('飞书日历已授权并同步');
        if (result === 'calendar-error') notifyFairy(params.get('reason') || '飞书日历授权失败');
        if (result) {
          params.delete('feishu');
          params.delete('reason');
          const query = params.toString();
          window.history.replaceState(null, '', window.location.pathname + (query ? '?' + query : '') + window.location.hash);
        }
      }, []);

      const projects = fairyTodoProjects(data);
      const workspaceOf = (name) => projects.find((item) => item.project === name) || null;
      const today = (data && data.today) || '';

      const run = (body, failure) => fairyHomeAct(body).then((next) => {
        if (next) { accept(next); return true; }
        notifyFairy(failure);
        return false;
      });
      const saveTodo = (next) => { accept(next); setTodoDialog(null); };
      const openTodo = (scope, project = '', mode = 'single') => setTodoDialog({ scope, project, mode });
      const authorizeCalendar = () => {
        setCalendarState('打开授权…');
        fetch('/fairy-skin/feishu-oauth/start', { credentials: 'same-origin', cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : null))
          .then((next) => {
            if (!next || !next.ok || !next.url) { setCalendarState('授权失败'); notifyFairy((next && next.error) || '无法发起飞书授权'); return; }
            window.location.assign(next.url);
          })
          .catch(() => { setCalendarState('授权失败'); notifyFairy('无法发起飞书授权'); });
      };
      const syncCalendar = () => {
        setCalendarBusy(true);
        setCalendarState('日历同步中…');
        fairyCalendarRequest('POST').then((result) => {
          if (!result) { setCalendarState('日历同步失败'); notifyFairy('飞书日历同步失败，请重试'); return; }
          if (!result.ok) {
            const reauth = result.reauthRequired === true;
            setCalendarState(reauth ? '需要重新授权' : '日历同步失败');
            if (reauth) setCalendar((current) => ({ ...(current || {}), authorized: false, reauthRequired: true }));
            notifyFairy(result.error || '飞书日历同步失败');
            return;
          }
          setCalendar((current) => ({ ...(current || {}), authorized: true, lastSyncAt: result.at, lastResult: result }));
          setCalendarState('日历已同步 ' + result.total);
          notifyFairy('飞书日历：新增 ' + result.created + ' · 更新 ' + result.updated + ' · 删除 ' + result.removed
            + (result.pulled ? ' · 拉取 ' + result.pulled : ''));
          refresh();
        }).finally(() => setCalendarBusy(false));
      };
      const importCalendar = () => {
        setCalendarBusy(true);
        setCalendarState('导入日历中…');
        fairyCalendarPull().then((result) => {
          if (!result) { setCalendarState('日历导入失败'); notifyFairy('飞书日历导入失败，请重试'); return; }
          if (!result.ok) {
            const reauth = result.reauthRequired === true;
            setCalendarState(reauth ? '需要重新授权' : '日历导入失败');
            if (reauth) setCalendar((current) => ({ ...(current || {}), authorized: false, reauthRequired: true }));
            notifyFairy(result.error || '飞书日历导入失败');
            return;
          }
          setCalendar((current) => ({ ...(current || {}), authorized: true, lastPullAt: result.at, lastPullResult: result }));
          setCalendarState('日历导入 ' + result.created + ' 条');
          notifyFairy('日历导入：新增 ' + result.created + ' · 更新 ' + result.updated + ' · 未变 ' + result.skipped);
          refresh();
        }).finally(() => setCalendarBusy(false));
      };
      const syncFeishu = () => {
        setBitableBusy(true);
        setBitableState('同步中…');
        fairyFeishuSync().then((result) => {
          if (!result) { setBitableState('同步失败'); notifyFairy('飞书同步失败，请重试'); return; }
          if (!result.ok) { setBitableState('同步失败'); notifyFairy(result.error || '飞书同步未配置'); return; }
          setBitableState('已同步 ' + result.total);
          const detail = '推送 新增 ' + result.created + ' · 更新 ' + result.updated + ' · 删除 ' + result.removed
            + (result.remoteRemoved ? ' · 飞书已删 ' + result.remoteRemoved : '')
            + '，拉取 ' + (result.pulled || 0);
          notifyFairy('已同步 ' + result.total + ' 条（' + detail + '）');
          refresh();
        }).finally(() => setBitableBusy(false));
      };
      const toggle = (item, project) => run({
        op: 'toggle', scope: project ? 'project' : 'personal', project, id: item.id, done: !item.done,
      }, '待办状态更新失败，请重试');
      const remove = (item, project) => run({
        op: 'remove', scope: project ? 'project' : 'personal', project, id: item.id,
      }, '待办删除失败，请重试');

      if (!data) return h('div', { className: 'fairy-todos-page' }, h('div', { className: 'fairy-todos-empty' }, '加载中…'));

      const personalAll = (data.todos && data.todos.personal) || [];
      // Every workspace project keeps a card, including one with no todo row:
      // 「无任务条」 is a real state the page has to show, not an empty section
      // to hide. Without this, a 0/0 project looked like a broken 0% bar.
      const groups = [...new Set([...projects.map((item) => item.project), ...Object.keys(data.todos.projects || {})])]
        .filter(Boolean);
      // Only projects that actually own a todo line get a card; workspace names
      // with none stay in the sidebar. Their empty state is 「无任务条」 on the
      // home project panel, where the owner picks a project.
      const projectGroups = groups.filter((name) => fairyProjectTodos(data, name).length > 0);
      const total = personalAll.length + groups.reduce((sum, name) => sum + fairyProjectTodos(data, name).length, 0);
      const doneCount = personalAll.filter((item) => item.done).length
        + groups.reduce((sum, name) => sum + fairyProjectTodos(data, name).filter((item) => item.done).length, 0);

      const keep = (item) => {
        // 「今日」 means what still needs attention today, so it includes the
        // overdue tail instead of hiding the most urgent rows.
        if (filter === 'today') return Boolean(item.due) && item.due <= today;
        if (filter === 'open') return !item.done;
        if (filter === 'done') return item.done;
        return true;
      };
      const hasMatches = [personalAll, ...projectGroups.map((name) => fairyProjectTodos(data, name))]
        .some((list) => list.some(keep));

      const itemRow = (item, project) => h('label', { key: item.id, className: 'fairy-todos-item' + (item.done ? ' is-done' : '') },
        h('input', { type: 'checkbox', checked: item.done, onChange: () => toggle(item, project) }),
        h('span', { className: 'fairy-todos-text' }, item.text),
        item.due ? h('span', {
          className: 'fairy-todos-due' + (!item.done && item.due < today ? ' is-over' : ''),
          title: item.due,
        }, fairyDueLabel(item.due, today)) : null,
        h('button', {
          className: 'fairy-todos-del',
          'aria-label': '删除待办',
          onClick: (event) => { event.preventDefault(); event.stopPropagation(); remove(item, project); },
        }, '×'),
      );

      const section = (name, list, workspace) => {
        const shown = list.filter(keep).slice().sort((a, b) => {
          if (!!a.done !== !!b.done) return a.done ? 1 : -1;
          if (a.due !== b.due) {
            if (!a.due) return 1;
            if (!b.due) return -1;
            return a.due < b.due ? -1 : 1;
          }
          return (a.createdAt || 0) - (b.createdAt || 0);
        });
        if (filter !== 'all' && shown.length === 0) return null;
        return h('section', { key: name || 'personal', className: 'fairy-todos-group' + (name ? ' is-project' : '') },
          h('div', { className: 'fairy-todos-ghead' },
            h('b', null, name || '个人待办'),
            h('span', null, list.length ? list.filter((item) => item.done).length + '/' + list.length : '无任务条'),
            h('button', {
              type: 'button', className: 'fairy-todos-groupadd', 'aria-label': '给' + (name || '个人待办') + '添加待办',
              onClick: () => openTodo(name ? 'project' : 'personal', name),
            }, '＋ 添加'),
            workspace ? h('button', {
              type: 'button', className: 'fairy-todos-open',
              onClick: () => fairyOpenWorkspaceNew(workspace.id),
            }, '＋ 新对话') : null,
          ),
          shown.length ? shown.map((item) => itemRow(item, name))
            : h('div', { className: 'fairy-todos-empty' },
              filter === 'all' && !list.length ? '无任务条' : '没有符合条件的待办'),
        );
      };

      const pending = total - doneCount;
      const syncButton = (label, title, onClick, extra) => h('button', {
        className: 'fairy-todos-sync', type: 'button', title, onClick, ...(extra || {}),
      }, label);
      const syncState = (text, failed) => h('em', {
        className: 'fairy-todos-syncstate' + (failed ? ' is-error' : ''),
        role: failed ? 'alert' : 'status',
      }, text);

      return h(React.Fragment, null,
        h('div', { className: 'fairy-todos-page' },
          h('header', { className: 'fairy-todos-head' },
            h('div', { className: 'fairy-todos-title' },
              h('h1', null, '待办'),
              h('span', null, total + ' 条 · 未完成 ' + pending + ' · 已完成 ' + doneCount)),
            h('button', { type: 'button', className: 'fairy-todos-new', onClick: () => openTodo('personal') },
              h('span', { 'aria-hidden': 'true' }, '＋'), '新建待办')),
          h('div', { className: 'fairy-todos-filters' },
            [['all', '全部'], ['today', '今日'], ['open', '未完成'], ['done', '已完成']].map(([key, label]) => h('button', {
              key,
              type: 'button',
              className: filter === key ? 'on' : '',
              'aria-pressed': filter === key,
              onClick: () => setFilter(key),
            }, label))),
          filter !== 'all' && !hasMatches
            ? h('div', { className: 'fairy-todos-group' }, h('div', { className: 'fairy-todos-empty' }, '没有符合条件的待办'))
            : null,
          total === 0 ? h('div', { className: 'fairy-todos-group' }, h('div', { className: 'fairy-todos-empty' }, '还没有待办')) : null,
          personalAll.length > 0 ? section('', personalAll, null) : null,
          projectGroups.length
            ? h('div', { className: 'fairy-todos-projects' },
              h('div', { className: 'fairy-todos-sechead' },
                h('b', null, '项目待办'),
                h('span', null, projectGroups.length + ' 个项目 · 按工作区')),
              projectGroups.map((name) => section(name, fairyProjectTodos(data, name), workspaceOf(name))))
            : null,
          h('details', { className: 'fairy-todos-syncbox' },
            h('summary', null,
              h('span', null, '飞书同步与日历'),
              syncState(calendarState || (calendar && calendar.authorized ? '日历已授权' : '日历未授权'),
                /失败|未授权|重新授权/.test(calendarState))),
            h('div', { className: 'fairy-todos-syncbody' },
              h('p', { className: 'fairy-todos-integrations' },
                '飞书日历：把全部日程（含课程）导入个人待办；同步时只回写已有映射的日程。多维表格：只镜像项目待办，手动双向同步。删除以飞书为准，不会重建。'),
              h('div', { className: 'fairy-todos-syncrow' },
                syncButton(calendarBusy ? '处理中…' : calendar && calendar.authorized ? '同步个人日历' : calendar && calendar.reauthRequired ? '重新授权' : '授权并同步',
                  '只把个人待办同步为私密全天日程；项目节点留在多维表格',
                  calendar && calendar.authorized ? syncCalendar : authorizeCalendar,
                  { disabled: calendarBusy, 'aria-busy': calendarBusy }),
                syncButton(calendarBusy ? '处理中…' : '从日历导入',
                  '从飞书日历拉取全部有效日程（含课程）为个人待办',
                  importCalendar,
                  { disabled: calendarBusy || !calendar || !calendar.authorized, 'aria-busy': calendarBusy }),
                h('a', {
                  className: 'fairy-todos-sync',
                  href: '/fairy-skin/todos.ics',
                  title: '下载 .ics，可导入飞书 / Apple / Google 日历',
                  download: 'fairy-personal-todos.ics',
                }, '日历文件'),
                syncButton(bitableBusy ? '处理中…' : '同步项目表格',
                  'Fairy 项目待办多维表格：双向同步；个人待办只走飞书日历',
                  syncFeishu,
                  { disabled: bitableBusy, 'aria-busy': bitableBusy }),
                syncState(bitableState || '多维表格已连接', /失败/.test(bitableState)),
              )),
          ),
        ),
        todoDialog ? h(FairyTodoDialog, {
          initialScope: todoDialog.scope,
          initialProject: todoDialog.project,
          initialMode: todoDialog.mode,
          projects,
          today,
          onSaved: saveTodo,
          onClose: closeTodo,
        }) : null,
      );
    }

    function FairyHomeSettings() {
      const [data, setData] = React.useState(null);
      const refresh = React.useCallback(() => { fairyHomeFetch().then((next) => { if (next && next.ok) setData(next); }); }, []);
      React.useEffect(() => { refresh(); }, [refresh]);
      const prefs = (data && data.prefs) || {};
      const patch = (value) => fairyHomeAct({ op: 'prefs', patch: value }).then((next) => {
        if (!next) return;
        setData(next);
        // The board is a separate component with its own fetch; tell it to
        // re-read now so the toggled panel changes without a 30s wait.
        try { window.dispatchEvent(new Event('fairy-home-refresh')); } catch (error) { /* ignore */ }
      });
      if (!data) return h('div', { className: 'fairy-set-row' }, h('div', { className: 'fairy-set-copy' }, h('b', null, '首页'), h('span', null, '读取中…')));
      // Three independent "show this panel" switches collapsed into ONE row of
      // chips: same state, one decision surface, no extra rows to scroll past.
      const moduleChip = (key, label) => h('button', {
        type: 'button',
        className: 'fairy-set-seg-btn',
        'data-on': prefs[key] === false ? 'false' : 'true',
        onClick: () => patch({ [key]: prefs[key] === false }),
      }, label);
      const toggle = (key, label, hint) => h('div', { className: 'fairy-set-row' },
        h('div', { className: 'fairy-set-copy' }, h('b', null, label), h('span', null, hint)),
        h('button', {
          type: 'button',
          className: 'fairy-set-toggle',
          'data-on': prefs[key] === false ? undefined : 'true',
          onClick: () => patch({ [key]: prefs[key] === false }),
        }, prefs[key] === false ? '关' : '开'));
      return h(React.Fragment, null,
        h('div', { className: 'fairy-set-row' },
          h('div', { className: 'fairy-set-copy' },
            h('b', null, '首页模块'),
            h('span', null, '新对话页显示哪些面板；关掉的面板不渲染，也不留空位。')),
          h('div', { className: 'fairy-set-seg' },
            moduleChip('showSessions', '会话任务'),
            moduleChip('showPersonal', '个人待办'),
            moduleChip('showProject', '项目待办'))),
        h('div', { className: 'fairy-set-row' },
          h('div', { className: 'fairy-set-copy' }, h('b', null, '默认项目'), h('span', null, '首页右侧优先展示的工作区。')),
          h('select', {
            className: 'fairy-set-input fairy-set-select',
            value: prefs.defaultProject || '',
            onChange: (event) => patch({ defaultProject: event.target.value }),
          },
            h('option', { value: '' }, '自动'),
            ...(data.projects || []).map((name) => h('option', { key: name, value: name }, name)))),
      );
    }
    function FairyHero() {
      return h('div', { className: 'fairy-hero' },
        h(Eye, { className: 'fairy-hero-eye' }),
        h('h1', { className: 'fairy-hero-title' },
          HERO_COPY.titleA, h('em', null, HERO_COPY.titleB), HERO_COPY.titleC),
        h('p', { className: 'fairy-hero-sub' }, HERO_COPY.sub),
        h(FairyHome, null),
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

    /* __FAIRY_SESSION_MANAGER__ */

    // ── map card: model-authored jump links live with the map controls ──────
    // The writer emits concrete links ("高德 · P10 停车库"), not a generic
    // "navigate" button: the useful jump is to the car park that was just
    // recommended. Those links are collected from the same fence and moved into
    // the card's control row (放大 / 缩小 / 重置), so the action stays attached to
    // the map. Coordinates are dropped from both the location list and the
    // route-point list: they are addresses for the tool, not for the reader.
    const FAIRY_MAP_COORD = /^-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,2}\.\d{3,}$/;
    const FAIRY_MAP_LINK_HOST = /^https:\/\/(uri\.amap\.com|apis\.map\.qq\.com|map\.qq\.com)\//;
    function fairyMapControlsRow(section) {
      for (const div of section.querySelectorAll('div')) {
        const children = [...div.children];
        if (children.length >= 2 && children.every((child) => child.tagName === 'BUTTON')) return div;
      }
      return null;
    }
    function fairyDropCoordinates(section) {
      for (const button of section.querySelectorAll('ul button')) {
        const spans = [...button.querySelectorAll('span')];
        if (spans.length < 2) continue;
        const last = spans[spans.length - 1];
        if (FAIRY_MAP_COORD.test((last.textContent ?? '').trim())) last.remove();
      }
      // The <details> block listing every route vertex is a debug dump: pure
      // coordinate noise for a reader who asked where to go. Two or more raw
      // coordinate pairs means it is that dump, not prose.
      for (const details of section.querySelectorAll('details')) {
        const pairs = (details.textContent ?? '').match(/-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,2}\.\d{3,}/g);
        if ((pairs?.length ?? 0) >= 2) details.remove();
      }
    }
    function installMapNavLinks() {
      const decorate = () => {
        for (const canvas of document.querySelectorAll('.maplibregl-map')) {
          const section = canvas.closest('section');
          if (section === null) continue;
          fairyDropCoordinates(section);
          if (section.dataset.fairyMapNav === '1') continue;
          const row = fairyMapControlsRow(section);
          const host = section.parentElement;
          if (row === null || host === null) continue;
          if (row.dataset.fairyTiles !== '1') {
            row.dataset.fairyTiles = '1';
            const select = document.createElement('select');
            select.className = 'fairy-tile-select';
            select.title = '切换底图';
            select.setAttribute('aria-label', '切换底图');
            for (const [key, set] of Object.entries(FAIRY_TILE_SETS)) {
              const option = document.createElement('option');
              option.value = key;
              option.textContent = set.wgs84 ? `${set.label}（会偏移）` : set.label;
              select.append(option);
            }
            select.value = fairyTileKey();
            select.addEventListener('change', () => fairyApplyTileSet(select.value));
            row.append(select);
          }
          // 瓦片下拉右边给一个「高德打开」：把这张卡的起终点交给高德重新算路。
          // 高德 URI 不需要 key，所以这里直接拼 href，不经过服务端。
          if (row.dataset.fairyOpen !== '1' && places.length >= 2) {
            row.dataset.fairyOpen = '1';
            const from = places[0];
            const to = places[places.length - 1];
            const open = document.createElement('a');
            open.className = 'fairy-map-navlink';
            open.textContent = '高德打开';
            open.title = '用高德地图打开这张卡的首尾两点（高德会按自己的路况重算，不保证同一条路线）';
            open.target = '_blank';
            open.rel = 'noopener';
            open.href = 'https://uri.amap.com/navigation'
              + `?from=${from.lng},${from.lat},${encodeURIComponent(from.label)}`
              + `&to=${to.lng},${to.lat},${encodeURIComponent(to.label)}`
              + '&mode=car&policy=1&src=fairy-skin&coordinate=gaode&callnative=1';
            row.append(open);
          }
          const anchors = [...host.querySelectorAll('a[href]')]
            .filter((anchor) => FAIRY_MAP_LINK_HOST.test(anchor.getAttribute('href') ?? ''));
          if (anchors.length === 0) continue;
          section.dataset.fairyMapNav = '1';
          for (const anchor of anchors) {
            anchor.classList.add('fairy-map-navlink');
            anchor.setAttribute('target', '_blank');
            anchor.setAttribute('rel', 'noopener');
            row.appendChild(anchor);
          }
        }
      };
      document.addEventListener('genui:fence-mounted', decorate);
      const timer = window.setInterval(decorate, 2000);
      decorate();
      return () => {
        document.removeEventListener('genui:fence-mounted', decorate);
        window.clearInterval(timer);
      };
    }

    // ── GenUI basemap tiles ────────────────────────────────────────────────
    // Host-owned style: never let model JSON pick a tile source. Amap raster
    // tiles are GCJ-02, so they line up with Amap MCP / fairy_map_* coordinates
    // without a WGS84→GCJ-02 hop (OSM, Carto, MapTiler are all WGS84/WebMercator
    // and would shift several hundred metres in Shanghai).
    //   vector    webrd01-04  style=8  高德矢量标准（默认）
    //   satellite webst01-04  style=6  高德卫星影像
    // Switch per browser with ?fairy-tile=satellite (also kept in localStorage).
    const AMAP_TILE_HOSTS = ['01', '02', '03', '04'];
    const amapTiles = (host, style) => AMAP_TILE_HOSTS.map(
      (n) => `https://${host}${n}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=${style}&x={x}&y={y}&z={z}`,
    );
    // 底图选项。高德栅格是 GCJ-02，和点位/折线严丝合缝；OSM 与 CARTO 是 WGS-84，
    // 在同一张图上会整体偏 300–500 米，只作为"看路网形状"的备用底图，标注里写明。
    const FAIRY_TILE_SETS = {
      // 只保留两张：矢量（日常）与卫星（看地形/建筑）。OSM、CARTO 是 WGS-84，
      // 与 GCJ-02 点位会整体偏移，混在切换器里只会制造错图，已移除。
      vector: { label: '高德矢量', attribution: '高德地图', tiles: amapTiles('webrd', 8), maxzoom: 18 },
      satellite: { label: '高德卫星', attribution: '高德卫星影像', tiles: amapTiles('webst', 6), maxzoom: 18 },
    };
    const FAIRY_TILE_STORAGE = 'fairy.tileSet';
    function fairyTileKey() {
      const pick = (value) => (typeof value === 'string' && Object.hasOwn(FAIRY_TILE_SETS, value) ? value : null);
      try {
        const fromQuery = pick(new URLSearchParams(window.location.search).get('fairy-tile'));
        if (fromQuery !== null) {
          try { window.localStorage.setItem(FAIRY_TILE_STORAGE, fromQuery); } catch (error) { /* private mode */ }
          return fromQuery;
        }
        return pick(window.localStorage.getItem(FAIRY_TILE_STORAGE)) ?? 'vector';
      } catch (error) {
        return 'vector';
      }
    }
    function fairyMapStyle() {
      const key = fairyTileKey();
      const set = FAIRY_TILE_SETS[key];
      if (!set.tiles.length) {
        return { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef2f6' } }] };
      }
      const sources = { base: { type: 'raster', tiles: set.tiles, tileSize: 256, maxzoom: set.maxzoom ?? 18, attribution: set.attribution } };
      const layers = [{ id: 'base', type: 'raster', source: 'base' }];
      if (set.overlay) {
        sources.labels = { type: 'raster', tiles: set.overlay, tileSize: 256, maxzoom: set.maxzoom ?? 18 };
        layers.push({ id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.9 } });
      }
      return { version: 8, sources, layers };
    }
    /** 运行时切底图：genui 的 map 卡片订阅了这份配置，改完会自动重建地图。 */
    let fairyGenuiModule = null;
    function fairyApplyTileSet(key) {
      if (!Object.hasOwn(FAIRY_TILE_SETS, key)) return;
      try { window.localStorage.setItem(FAIRY_TILE_STORAGE, key); } catch (error) { /* private mode */ }
      try { fairyGenuiModule?.setGenuiMapConfig?.({ style: fairyMapStyle() }); } catch (error) { console.warn('[fairy-skin] tile switch failed', error); }
    }

    function apply(ctx) {
      fairyCtx = ctx;
      // Startup restoration policy. ui-workspace registers its service after
      // this plugin applies, so retry briefly instead of polling forever.
      let restoreTimer = 0;
      let restoreAttempts = 0;
      const armRestorePolicy = () => {
        let installed = false;
        try { installed = installRestorePolicy(ctx); } catch (error) { installed = false; }
        if (installed || restoreAttempts >= 80) { if (restoreTimer) { clearInterval(restoreTimer); restoreTimer = 0; } return; }
        restoreAttempts += 1;
      };
      armRestorePolicy();
      if (!restoreTimer) {
        restoreTimer = setInterval(armRestorePolicy, 250);
        if (typeof restoreTimer === 'object' && restoreTimer && typeof restoreTimer.unref === 'function') restoreTimer.unref();
      }
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => { if (restoreTimer) { clearInterval(restoreTimer); restoreTimer = 0; } });
      }
      // GenUI's browser half was vendored into this bundle (its own
      // __ModuleLoader__.load registration). Materialise it with our ctx so its
      // tool views and fence renderer mount. The input-dock chip, /panel
      // command and achievement toasts were physically removed from the
      // vendored bundle, so nothing needs to be filtered here.
      let genuiModule = null;
      let disposeGenui = null;
      try {
        genuiModule = require('@changfenhuang/dsh-genui');
        fairyGenuiModule = genuiModule;
        if (genuiModule && typeof genuiModule.apply === 'function') disposeGenui = genuiModule.apply(ctx);
        // Host-owned basemap style (never from model JSON): Amap raster tiles
        // are GCJ-02, matching Amap MCP coordinates, so markers/routes line up.
        // Offline fallback remains when tiles fail or WebGL is unavailable.
        if (genuiModule && typeof genuiModule.setGenuiMapConfig === 'function') {
          genuiModule.setGenuiMapConfig({ style: fairyMapStyle() });
        }
      } catch (error) {
        console.warn('[fairy-skin] genui client bridge failed', error);
      }
      try {
        const stopMapNav = installMapNavLinks();
        if (ctx && typeof ctx.effect === 'function') ctx.effect(() => stopMapNav, 'fairy-skin: map nav links');
        else window.addEventListener('pagehide', stopMapNav, { once: true });
      } catch (error) {
        console.warn('[fairy-skin] map nav links failed', error);
      }
      // GenUI is independent of the visual skin switch, but its DOM renderer,
      // prefetch listener and slot registrations still belong to this apply.
      // Upstream returns an explicit disposer; never drop it on HMR/unload.
      if (typeof disposeGenui === 'function') {
        const dispose = disposeGenui;
        if (ctx && typeof ctx.effect === 'function') {
          ctx.effect(() => () => {
            try { dispose(); } catch (error) { console.warn('[fairy-skin] genui dispose failed', error); }
            try { genuiModule?.setGenuiMapConfig?.(undefined); } catch (error) { /* module may be gone */ }
          }, 'fairy-skin: genui client');
        } else {
          window.addEventListener('pagehide', dispose, { once: true });
        }
      }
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
      // Workspace/sidebar navigation changes the host's main-view retention.
      // Keep Fairy's own read account in step with that public Session signal.
      try {
        const sessions = ctx.get('sessions');
        if (sessions?.list?.subscribe) {
          track(sessions.list.subscribe(() => fairyMarkVisibleSessionSeen()));
          fairyMarkVisibleSessionSeen();
        }
      } catch (error) {
        console.warn('[fairy-skin] home read-state sync unavailable', error);
      }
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
      const toggleAttrIf = (node, name, on) => {
        if (node && node.hasAttribute(name) !== Boolean(on)) node.toggleAttribute(name, Boolean(on));
      };
      // Assigned once the composer helpers exist: a visual-viewport change
      // (IME, toolbar) must re-run the input height fit immediately, not on
      // the next tap.
      let viewportSyncHook = null;

      // Visual viewport height: tablets/mobile browsers report a smaller
      // visible area than 100dvh when a toolbar or IME is present.
      let viewportSettlePasses = 0;
      const syncViewport = () => {
        const wasKeyboard = ROOT.hasAttribute('data-fairy-keyboard');
        const vv = window.visualViewport;
        const candidates = [vv && vv.height, window.innerHeight, document.documentElement && document.documentElement.clientHeight].filter((n) => typeof n === 'number' && n > 0);
        const height = candidates.length ? Math.min.apply(null, candidates) : window.innerHeight;
        const value = Math.round(height) + 'px';
        if (ROOT.style.getPropertyValue('--fairy-vvh') !== value) ROOT.style.setProperty('--fairy-vvh', value);
        // IME: the keyboard shrinks the *visual* viewport while 100dvh keeps
        // the layout height, so the native composer seat stays behind the
        // keyboard. Lift the seat by exactly the covered height. Keying the
        // lift on a root attribute (not on a per-workspace node) makes a
        // freshly mounted workspace inherit it on its first frame.
        let coarse = false;
        try { coarse = window.matchMedia('(pointer: coarse)').matches; } catch (error) { /* ignore */ }
        const layoutHeight = window.innerHeight;
        const visibleHeight = vv && vv.height ? vv.height : layoutHeight;
        const offsetTop = vv && vv.offsetTop ? vv.offsetTop : 0;
        const scale = vv && vv.scale ? vv.scale : 1;
        // The keyboard covers `layoutHeight - visibleHeight`. offsetTop only
        // says where the shrunken visual viewport sits inside the layout
        // viewport: the host pans it to keep the focused input visible. Using
        // it in the detection made a panned IME look like "no keyboard", which
        // left the composer above the keyboard with the host's reserved
        // context row showing as a gap. Pinch-zoom (scale ≠ 1) is not an IME.
        const keyboardHeight = Math.max(0, Math.round(layoutHeight - visibleHeight));
        const coveredBottom = Math.max(0, Math.round(layoutHeight - visibleHeight - offsetTop));
        const keyboard = coarse && keyboardHeight > 120 && Math.abs(scale - 1) < 0.02;
        // Fall back only to the part actually below the visual viewport when
        // no card can be measured; otherwise a host pan would over-lift.
        let inset = coveredBottom;
        if (keyboard && typeof findComposerCard === 'function') {
          const card = findComposerCard();
          if (card) {
            const previousInset = parseFloat(ROOT.style.getPropertyValue('--fairy-keyboard-inset')) || 0;
            const rect = card.getBoundingClientRect();
            const visibleBottom = visibleHeight + offsetTop;
            // Signed: the host may have panned the card ABOVE the keyboard
            // top (its reserved context row then shows as a gap). A negative
            // lift moves the seat down until the card meets the IME; a
            // positive one lifts a card still hidden behind it. Adding the
            // previous transform back makes this converge across animation
            // frames instead of accumulating.
            inset = Math.round(rect.bottom + previousInset - visibleBottom);
          }
        }
        const insetText = (keyboard ? inset : 0) + 'px';
        if (ROOT.style.getPropertyValue('--fairy-keyboard-inset') !== insetText) {
          ROOT.style.setProperty('--fairy-keyboard-inset', insetText);
        }
        toggleAttrIf(ROOT, 'data-fairy-keyboard', keyboard);
        if (keyboard && !wasKeyboard) viewportSettlePasses = 3;
        if (viewportSyncHook) viewportSyncHook();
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
      let viewportMeasureFrame = 0;
      const scheduleViewportSync = () => {
        if (viewportMeasureFrame) return;
        viewportMeasureFrame = window.requestAnimationFrame(() => {
          viewportMeasureFrame = 0;
          syncViewport();
          // The host can publish its final composer position a few frames
          // after visualViewport. Re-measure a bounded number of times, then
          // stop; the heartbeat remains the slow fallback.
          if (ROOT.hasAttribute('data-fairy-keyboard') && viewportSettlePasses-- > 0) scheduleViewportSync();
        });
      };
      // The host may scroll the focused composer into view after publishing
      // the new visual viewport. Internal scroll does not bubble, so capture it
      // and re-measure while the IME is open; otherwise the previous lift can
      // survive and reopen the gap.
      const onViewportScroll = () => {
        if (ROOT.hasAttribute('data-fairy-keyboard')) scheduleViewportSync();
      };
      window.addEventListener('resize', scheduleViewportSync, { passive: true });
      document.addEventListener('scroll', onViewportScroll, { capture: true, passive: true });
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', scheduleViewportSync);
        window.visualViewport.addEventListener('scroll', scheduleViewportSync);
      }
      track(() => {
        if (viewportMeasureFrame) window.cancelAnimationFrame(viewportMeasureFrame);
        window.removeEventListener('resize', scheduleViewportSync);
        document.removeEventListener('scroll', onViewportScroll, { capture: true });
      });
      track(() => {
        if (!window.visualViewport) return;
        window.visualViewport.removeEventListener('resize', scheduleViewportSync);
        window.visualViewport.removeEventListener('scroll', scheduleViewportSync);
      });

      // Touch must not open the IME just because a composer mounts focused,
      // or because a toolbar button refocuses it. Only a direct typing gesture
      // grants focus permission; the send action takes that permission away
      // again so the host's post-submit focus cannot raise the keyboard.
      let userInteracted = false;
      let lastInputPointerAt = 0;
      let lastInputPointerTarget = null;
      let inputGestureSeq = 0;
      let pendingEnterTimer = 0;
      let pendingEnterSeq = 0;
      let commandFocusActive = false;
      let commandFocusTimer = 0;
      let commandPickPending = false;
      const cancelPendingEnter = () => {
        pendingEnterSeq = 0;
        if (pendingEnterTimer) window.clearTimeout(pendingEnterTimer);
        pendingEnterTimer = 0;
      };
      const noteInputGesture = (input) => {
        inputGestureSeq += 1;
        lastInputPointerAt = Date.now();
        lastInputPointerTarget = input;
        cancelPendingEnter();
      };
      const hasFreshInputGesture = (card) => {
        const active = document.activeElement?.closest?.('[data-composer-input]');
        const expected = card?.querySelector?.('[data-composer-input]');
        return Boolean(userInteracted && active && expected && active === expected
          && lastInputPointerTarget === expected && Date.now() - lastInputPointerAt < 1500);
      };
      const markInteraction = (event) => {
        const target = event.target;
        if (event.type === 'keydown') {
          if (target && target.closest && target.closest('[data-composer-input]')) {
            if (event.key === 'Escape' && commandFocusActive) endCommandFocus();
            else {
              userInteracted = true;
              if (event.key === 'Enter' && commandFocusActive) commandPickPending = true;
            }
          }
          return;
        }
        if (!target || !target.closest) return;
        if (target.closest('[data-composer-input]')) {
          noteInputGesture(target.closest('[data-composer-input]'));
          stopCommandFocusWatch();
          userInteracted = true;
          return;
        }
        const card = target.closest('[data-composer-card]');
        // Blank card/input padding means "focus the editor". Buttons, menus,
        // the height grip and send controls are not typing intent.
        if (card && !target.closest('button, a, input, select, textarea, [role="button"], [data-composer-overlay], .fairy-input-grip')) {
          noteInputGesture(card.querySelector('[data-composer-input]'));
          stopCommandFocusWatch();
          userInteracted = true;
          return;
        }
        // Command options deliberately keep the editor focused (combobox
        // pattern). A pick is explicit input intent: keep the scoped allowance
        // through the pick, then transfer it to normal editor permission.
        if (commandFocusActive && target.closest('[role="listbox"]')) {
          if (target.closest('[role="option"]')) commandPickPending = true;
          return;
        }
        // Permission is bound to the current typing gesture, not "ever tapped
        // the editor". A toolbar tap / outside tap must revoke it so a later
        // programmatic focus cannot raise the IME again.
        inputGestureSeq += 1;
        lastInputPointerAt = 0;
        lastInputPointerTarget = null;
        cancelPendingEnter();
        userInteracted = false;
        endCommandFocus();
      };
      document.addEventListener('pointerdown', markInteraction, true);
      document.addEventListener('keydown', markInteraction, true);
      track(() => document.removeEventListener('pointerdown', markInteraction, true));
      track(() => document.removeEventListener('keydown', markInteraction, true));
      const coarsePointer = () => {
        try { return window.matchMedia('(pointer: coarse)').matches; } catch (error) { return false; }
      };
      const closeIdleComposerFocus = () => {
        if (!coarsePointer() || userInteracted || commandFocusActive) return;
        const active = document.activeElement;
        // The host deliberately focuses the non-editable composer card on
        // mobile after a run; that does not raise the IME and should stay.
        if (active && active.closest && active.closest('[data-composer-input]')) {
          try { active.blur(); } catch (error) { /* ignore */ }
        }
      };
      const stopCommandFocusWatch = () => {
        commandFocusActive = false;
        commandPickPending = false;
        if (commandFocusTimer) window.clearTimeout(commandFocusTimer);
        commandFocusTimer = 0;
      };
      const endCommandFocus = () => {
        if (!commandFocusActive) return;
        stopCommandFocusWatch();
        userInteracted = false;
        closeIdleComposerFocus();
      };
      const commandMenuOpen = () => {
        let nodes = [];
        try { nodes = [...document.querySelectorAll('[role="listbox"]')]; } catch (error) { return false; }
        return nodes.some((node) => {
          if (!node.isConnected) return false;
          const rects = node.getClientRects?.();
          if (rects && rects.length === 0) return false;
          const style = typeof getComputedStyle === 'function' ? getComputedStyle(node) : null;
          return !style || (style.display !== 'none' && style.visibility !== 'hidden');
        });
      };
      const beginCommandFocus = (anchor) => {
        endCommandFocus();
        commandFocusActive = true;
        commandPickPending = false;
        userInteracted = false;
        // The native command launcher focuses the editor before opening its
        // combobox. Allow only that scoped focus; some host builds do not
        // mirror aria-expanded onto the launcher, so the visible listbox is
        // the authoritative close signal.
        const check = () => {
          commandFocusTimer = 0;
          if (!commandFocusActive) return;
          const anchorOpen = anchor && anchor.isConnected && anchor.getAttribute('aria-expanded') === 'true';
          if (anchorOpen || commandMenuOpen()) {
            commandFocusTimer = window.setTimeout(check, 250);
            return;
          }
          if (commandPickPending) {
            stopCommandFocusWatch();
            userInteracted = true;
            return;
          }
          endCommandFocus();
        };
        commandFocusTimer = window.setTimeout(check, 250);
      };
      track(() => { cancelPendingEnter(); stopCommandFocusWatch(); });
      // Entering a conversation (or switching one) must not pop the IME: the
      // host focuses the composer on mount, which on touch raises the
      // keyboard. `userInteracted` is reset on every session switch, so the
      // same guard that protects the hero also covers existing conversations;
      // a real tap on the editor marks the interaction first and keeps it open.
      const composerFocusGuard = (event) => {
        const target = event.target;
        if (!target || !target.closest || !target.closest('[data-composer-input]')) return;
        if (userInteracted || commandFocusActive) return;
        window.setTimeout(() => { if (!userInteracted && !commandFocusActive) closeIdleComposerFocus(); }, 0);
      };
      const releaseComposerFocus = (event) => {
        const target = event.target;
        if (target && target.closest && target.closest('[data-composer-input]')) userInteracted = false;
      };
      document.addEventListener('focusin', composerFocusGuard, true);
      document.addEventListener('focusout', releaseComposerFocus, true);
      track(() => document.removeEventListener('focusin', composerFocusGuard, true));
      track(() => document.removeEventListener('focusout', releaseComposerFocus, true));
      const suppressFocusAfterSend = () => {
        cancelPendingEnter();
        endCommandFocus();
        if (!coarsePointer()) return;
        userInteracted = false;
        closeIdleComposerFocus();
      };
      const afterSendClick = (event) => {
        const target = event.target;
        if (target && target.closest && target.closest('.uV2eYG_primary, .fairy-send')) suppressFocusAfterSend();
      };
      const afterSendKey = (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
        const target = event.target;
        const input = target && target.closest ? target.closest('[data-composer-input]') : null;
        if (!input) return;
        const text = input.tagName === 'TEXTAREA' ? (input.value || '') : (input.textContent || '');
        if (!text.trim()) return;
        // Enter may mean "newline" (host setting / command menu), not submit.
        // A real send awaits nextPaint + Host acceptance before clearing the
        // draft, so watch for either the native sending state or the committed
        // clear. A new pointer gesture cancels this probe and keeps the IME.
        cancelPendingEnter();
        const seq = ++pendingEnterSeq;
        const started = Date.now();
        const check = () => {
          pendingEnterTimer = 0;
          if (seq !== pendingEnterSeq || !input.isConnected) return;
          const next = input.tagName === 'TEXTAREA' ? (input.value || '') : (input.textContent || '');
          const card = input.closest('[data-composer-card]');
          const sending = card && card.querySelector('.uV2eYG_primary[data-sending], .uV2eYG_primary[aria-busy="true"]');
          if (!next.trim() || sending) {
            suppressFocusAfterSend();
            cancelPendingEnter();
            return;
          }
          if (Date.now() - started < 15000) pendingEnterTimer = window.setTimeout(check, 50);
          else cancelPendingEnter();
        };
        pendingEnterTimer = window.setTimeout(check, 50);
      };
      document.addEventListener('click', afterSendClick, true);
      document.addEventListener('keydown', afterSendKey, true);
      track(() => document.removeEventListener('click', afterSendClick, true));
      track(() => document.removeEventListener('keydown', afterSendKey, true));

      // Decorated rows must not steal focus into the composer (on touch this
      // pops the IME before the native menu opens).
      const preventWingFocus = (event) => {
        const target = event.target && event.target.closest
          ? event.target.closest('.fairy-wing-l, .fairy-wing-r, .fairy-chip, .fairy-wrow-model, .fairy-wrow-think, .fairy-footer-action, .fairy-balance-action, .fairy-wave, .fairy-slider')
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
      // (__FAIRY_CSS_REV__) the URL is repointed at the current rev instead —
      // same route, new immutable key — and a missing sheet is fetched from
      // that same route, so there is exactly one source of Fairy CSS.
      const cssRev = '__FAIRY_CSS_REV__';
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
      // is set. That gate used to be a single 1.2 s one-shot: on a slow cold
      // load, a session restore, or a phone that mounts the chat panel later
      // than 1.2 s, no card existed at the moment of the check, the attribute
      // was never set, and the whole composer — text field and native STOP
      // button — stayed invisible for the rest of the session ("输入框丢失").
      // Reveal must be idempotent and event-driven, phrased as "set once the
      // card exists", never "set if the card exists right now".
      const revealGate = () => {
        if (ROOT.hasAttribute('data-fairy-ready')) return true;
        if (!document.querySelector('[data-composer-card]')) return false;
        ROOT.setAttribute('data-fairy-ready', 'watchdog');
        return true;
      };
      // Cheap bounded polls cover gradual mounts; the observer covers anything
      // later (panel opened after settings, restored session, route change).
      // Character data is not observed, so streaming tokens cost nothing.
      const gatePolls = [250, 700, 1500, 3000, 6000].map((delay) => window.setTimeout(revealGate, delay));
      track(() => gatePolls.forEach((timer) => window.clearTimeout(timer)));
      let gateObserver = null;
      let gateObserverStop = 0;
      const dropGateObserver = () => {
        if (gateObserver) { gateObserver.disconnect(); gateObserver = null; }
        window.clearTimeout(gateObserverStop);
      };
      if (typeof MutationObserver === 'function') {
        gateObserver = new MutationObserver(() => { if (revealGate()) dropGateObserver(); });
        gateObserver.observe(document.body, { childList: true, subtree: true });
        gateObserverStop = window.setTimeout(dropGateObserver, 30000);
        track(dropGateObserver);
      }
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
        register('sidebar.footer.action', FairyFooterBalanceAction, { id: 'fairy-footer', order: 29 });
        register('sidebar.panellist', FairySessionManagerNavIcon, { id: 'session-manager', order: 24, label: () => '会话与工作区' });
        register('main', FairySessionManagerPage, { key: 'session-manager' });
        register('sidebar.panellist', FairyTodoNavIcon, { id: 'fairy-todos', order: 26, label: () => '待办' });
        register('main', FairyTodoPage, { key: 'fairy-todos' });
        register('settings.section', FairySettingsCard, { id: 'fairy', order: 24, label: () => 'Fairy' });
      }

      // OAuth returns to /ds/, not necessarily to the todo page. Consume the
      // result globally, then open 待办 when its sidebar button finishes
      // mounting so the user sees the sync outcome instead of a silent home.
      const feishuResult = new URLSearchParams(window.location.search).get('feishu');
      if (feishuResult) {
        const params = new URLSearchParams(window.location.search);
        const reason = params.get('reason') || '';
        params.delete('feishu');
        params.delete('reason');
        const query = params.toString();
        window.history.replaceState(null, '', window.location.pathname + (query ? '?' + query : '') + window.location.hash);
        notifyFairy(feishuResult === 'calendar-authorized' ? '飞书日历已授权并同步' : reason || '飞书日历授权失败');
        let tries = 0;
        const openTodos = () => {
          const button = [...document.querySelectorAll('.hHd-Xa_panelEntry button')]
            .find((node) => node.getAttribute('aria-label') === '待办');
          if (!button) return false;
          button.click();
          return true;
        };
        if (!openTodos()) {
          const timer = window.setInterval(() => {
            if (openTodos() || ++tries >= 24) window.clearInterval(timer);
          }, 250);
          track(() => window.clearInterval(timer));
        }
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
          script.src = '/fairy-skin/session-manager-client.js?v=__FAIRY_SM_VERSION__';
          script.async = true;
          script.onload = () => {
            try {
              const factory = window.__fairySessionManagerFactory;
              if (typeof factory !== 'function') throw new Error('session manager factory missing');
              // DSH 0.2.3 folded @deepseek-ai/dsh-client-ui-primitives into the
              // shell bundle instead of registering it as a client module, so
              // the vendored manager's unguarded require() throws here and the
              // bottom-left button silently dies. Supply a minimal shim: the
              // manager only needs Tooltip (optional) and icon components.
              const managerRequire = (id) => {
                if (id !== '@deepseek-ai/dsh-client-ui-primitives') return require(id);
                try { return require(id); } catch (error) {
                  const icon = (props) => React.createElement('span', {
                    'aria-hidden': 'true',
                    style: { display: 'inline-block', width: (props && props.size) || 14, height: (props && props.size) || 14 },
                  });
                  return new Proxy({}, { get: (target, key) => (key === 'Tooltip' ? undefined : icon) });
                }
              };
              const manager = factory(managerRequire);
              window.__fairySessionManager = manager;
              if (manager && typeof manager.apply === 'function') {
                // The manager declares inject: [slots, sessions, workspaces,
                // locale, uiWorkspace]. Applying it on our own ctx throws
                // "cannot get property locale without inject" — Cordis only
                // exposes injected services to an active fiber. Give it a
                // child fiber with exactly the services it declares.
                const child = ctx.plugin({
                  name: 'fairy-session-manager-client',
                  inject: Array.isArray(manager.inject) ? manager.inject : [],
                  apply(scope) { manager.apply(scope); },
                });
                if (child && typeof child.dispose === 'function') track(() => child.dispose());
              }
              window.__fairySessionManagerLoaded = true;
              resolve(true);
            } catch (error) {
              console.warn('[fairy-skin] session manager client failed', error);
              resolve(false);
            }
          };
          script.onerror = () => resolve(false);
          document.head.appendChild(script);
        }).finally(() => { smLoading = null; });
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
        // Automated/headless pages do not need decorative paint. Keeping them
        // on full effects makes leaked Playwright tabs burn CPU and GPU even
        // while the user works in another tab.
        const automated = navigator.webdriver === true;
        const low = pref === 'low' ? true : pref === 'full' ? false : (motionMq.matches || saveData() || weak || automated);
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
      const phoneRecipe = () => {
        const style = getComputedStyle(document.documentElement);
        const token = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
        const px = (name, fallback) => {
          const value = parseFloat(token(name, ''));
          return Number.isFinite(value) ? value : fallback;
        };
        const height = px('--fairy-chip-h', 28);
        const padTop = px('--fairy-row-pad-top', 6);
        return {
          height,
          padTop,
          total: height + padTop,
          font: token('--fairy-chip-font', '11px'),
          radius: px('--fairy-chip-radius', 7),
          padX: px('--fairy-chip-pad-x', 8),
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
      const openAttachmentPicker = (card) => {
        const input = card?.querySelector('input[type="file"]');
        if (input) { input.click(); return true; }
        const add = card?.querySelector('.uV2eYG_add') || document.querySelector('.uV2eYG_add');
        if (!add) return false;
        add.click();
        window.setTimeout(() => {
          const item = [...document.querySelectorAll('[role="menuitem"], button')]
            .find((node) => /^(File|添加文件|文件|Add file)(?:\s|$)/i.test((node.innerText || '').trim()));
          if (item) item.click();
        }, 150);
        return true;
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
      // The host positions its workspace / permission portals with CSS anchor
      // positioning: the portal carries a `position-anchor` pointing at a hidden
      // trigger's dynamically generated `anchor-name`. We mirror that name onto
      // the visible chip (later in DOM, so it wins shared-name resolution) and
      // let the host layout place the menu. A one-shot pending anchor ensures
      // only the portal opened by this click can claim the chip.
      const anchorSupported = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
        && CSS.supports('anchor-name', '--fairy-probe');
      let nativeAnchorChip = null;
      let activeNativePortal = null;
      let pendingNativeMenu = null;
      let pendingNativeTimer = 0;
      let anchorWarned = false;
      const readAnchorName = (node) => {
        if (!node) return '';
        const inline = node.style && node.style.getPropertyValue ? node.style.getPropertyValue('anchor-name') : '';
        const computed = typeof getComputedStyle === 'function' ? (getComputedStyle(node).anchorName || '') : '';
        const name = inline || computed;
        return name === 'none' ? '' : name;
      };
      const readPortalAnchor = (portal) => {
        if (!portal) return '';
        const inline = portal.style && portal.style.getPropertyValue ? portal.style.getPropertyValue('position-anchor') : '';
        const computed = typeof getComputedStyle === 'function' ? (getComputedStyle(portal).positionAnchor || '') : '';
        const name = inline || computed;
        return name === 'none' || name === 'normal' ? '' : name;
      };
      const readTriggerAnchor = (trigger) => {
        for (let node = trigger, depth = 0; node && depth < 8; node = node.parentElement, depth += 1) {
          const name = readAnchorName(node);
          if (name) return name;
          if (node.matches && node.matches('[data-composer-card], body')) break;
        }
        return '';
      };
      const clearActiveNativeAnchor = () => {
        if (nativeAnchorChip && nativeAnchorChip.isConnected) nativeAnchorChip.style.removeProperty('anchor-name');
        nativeAnchorChip = null;
        activeNativePortal = null;
      };
      const acceptNativePortal = (portal, pending) => {
        pendingNativeMenu = null;
        if (pendingNativeTimer) window.clearTimeout(pendingNativeTimer);
        pendingNativeTimer = 0;
        nativeAnchorChip = pending.chip;
        activeNativePortal = portal;
        return pending;
      };
      // Only the first portal opened by a Fairy chip may consume the pending
      // anchor. When the host exposes anchor names, also require the portal's
      // position-anchor to equal the clicked trigger's anchor-name; this keeps
      // unrelated body portals (TaskMenu, plugin menus) on their own anchors.
      const claimNativePortal = (portal, onAccept) => {
        const pending = pendingNativeMenu;
        if (!pending || Date.now() > pending.expiresAt) { pendingNativeMenu = null; return null; }
        const portalName = readPortalAnchor(portal);
        const triggerName = readTriggerAnchor(pending.trigger);
        const accept = () => {
          acceptNativePortal(portal, pending);
          onAccept(portal, pending);
          return pending;
        };
        if (portalName && triggerName) return portalName === triggerName ? accept() : null;
        // The host may set the trigger name in a passive effect after the
        // portal mounts. The pending anchor is already one-shot and tied to
        // this click, so place immediately rather than showing one wrong frame.
        return accept();
      };
      const clearRemovedNativePortal = (records) => {
        if (!activeNativePortal) return;
        for (const record of records) {
          for (const node of record.removedNodes) {
            if (node === activeNativePortal || (node.contains && node.contains(activeNativePortal))) {
              clearActiveNativeAnchor();
              return;
            }
          }
        }
      };
      const cancelPendingNativeMenu = () => {
        pendingNativeMenu = null;
        if (pendingNativeTimer) window.clearTimeout(pendingNativeTimer);
        pendingNativeTimer = 0;
      };
      document.addEventListener('pointerdown', cancelPendingNativeMenu, true);
      document.addEventListener('keydown', cancelPendingNativeMenu, true);
      track(() => {
        document.removeEventListener('pointerdown', cancelPendingNativeMenu, true);
        document.removeEventListener('keydown', cancelPendingNativeMenu, true);
        cancelPendingNativeMenu();
      });
      // The portal is identified by the job it does, not by its class name:
      // the host marks it with an inline `position-anchor` aimed at the trigger
      // it belongs to. CSS-module names are rehashed every host build, and a
      // searchable menu (the workspace picker) renders without `role="menu"`,
      // so the old `_surface_` / role probe missed exactly that portal and left
      // it anchored to the host's own hidden trigger.
      const portalWithAnchor = (node) => (node && node.nodeType === 1 && node.style
        && readPortalAnchor(node).indexOf('--dsh-menu-trigger-') === 0 ? node : null);
      const isMenuPortal = (node) => portalWithAnchor(node) !== null;
      const applyNativeAnchor = (portal, pending) => {
        if (!pending || !pending.chip || !pending.chip.isConnected || !isMenuPortal(portal)) return;
        const name = readPortalAnchor(portal);
        if (name && pending.chip.style.getPropertyValue('anchor-name') !== name) {
          pending.chip.style.setProperty('anchor-name', name, 'important');
        }
      };
      const portalInNodes = (nodes) => {
        for (const node of nodes) {
          if (node.nodeType !== 1) continue;
          const self = portalWithAnchor(node);
          if (self) return self;
          if (node.querySelector) {
            const found = portalWithAnchor(node.querySelector('[style*="position-anchor"]'));
            if (found) return found;
          }
        }
        return null;
      };
      const nativeAnchorObserver = anchorSupported && typeof MutationObserver === 'function'
        ? new MutationObserver((records) => {
            clearRemovedNativePortal(records);
            if (!pendingNativeMenu) return;
            for (const record of records) {
              const portal = portalInNodes(record.addedNodes);
              if (portal && claimNativePortal(portal, applyNativeAnchor)) return;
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
      const openNativeMenu = (anchor, trigger, clickFn) => {
        clearActiveNativeAnchor();
        cancelPendingNativeMenu();
        pendingNativeMenu = anchor && trigger
          ? { chip: anchor, trigger, expiresAt: Date.now() + 1200 }
          : null;
        if (pendingNativeMenu) {
          pendingNativeTimer = window.setTimeout(cancelPendingNativeMenu, 1200);
        }
        clickFn(); // host mounts a fresh portal into body; only it may consume the pending anchor
      };
      // openWorkspaceMenu reports whether the host exposed a trigger at all;
      // the desktop row falls back to a static label when it did not.
      const openWorkspaceMenu = (anchor) => {
        const trigger = workspaceTrigger();
        if (!trigger) return false;
        openNativeMenu(anchor, trigger, () => trigger.click());
        return true;
      };
      const openModeMenu = (anchor) => {
        const trigger = document.querySelector('.cubgiG_seat');
        if (!trigger) return false;
        openNativeMenu(anchor, trigger, () => trigger.click());
        return true;
      };
      const openPermissionMenu = (anchor) => {
        const trigger = document.querySelector('[data-slot="conversation.input.permission"] button');
        if (!trigger) return false;
        openNativeMenu(anchor, trigger, () => trigger.click());
        return true;
      };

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
      // mounts its workspace / permission portal at the hidden native trigger
      // instead of over the Fairy chip the user tapped. Reposition the freshly
      // mounted portal with the same routine our own popovers use. Only the
      // no-anchor branch installs this coordinate tracker; both branches share
      // the one-shot pending-anchor ownership check above.
      if (!anchorSupported && typeof MutationObserver === 'function') {
        // Same portal probe as the anchor branch: the host still writes
        // `position-anchor` even where the CSS cannot use it.
        const fallbackPortalIn = portalInNodes;
        const placeNativePortal = (portal, chip) => {
          if (!portal || !portal.isConnected || !chip || !chip.isConnected) return;
          placeFloating(portal, chip);
        };
        let lastPortal = null;
        let lastChip = null;
        let portalFrame = 0;
        let portalResizeObserver = null;
        const clearPortalTracking = () => {
          if (portalFrame) window.cancelAnimationFrame(portalFrame);
          portalFrame = 0;
          if (portalResizeObserver) portalResizeObserver.disconnect();
          portalResizeObserver = null;
          window.removeEventListener('resize', schedulePortalPlacement);
          if (window.visualViewport) {
            window.visualViewport.removeEventListener('resize', schedulePortalPlacement);
            window.visualViewport.removeEventListener('scroll', schedulePortalPlacement);
          }
        };
        const schedulePortalPlacement = () => {
          if (portalFrame) return;
          portalFrame = window.requestAnimationFrame(() => {
            portalFrame = 0;
            if (lastPortal && lastPortal.isConnected && lastChip && lastChip.isConnected) {
              placeNativePortal(lastPortal, lastChip);
            }
          });
        };
        const trackNativePortal = (portal, pending) => {
          const chip = pending && pending.chip;
          clearPortalTracking();
          lastPortal = portal;
          lastChip = chip;
          placeNativePortal(portal, chip);
          // Workspace items can arrive after the first paint. A one-shot rAF
          // only caught fonts; when the menu grew later it stayed anchored to
          // its old top and appeared far from the chip. Track size changes for
          // the whole open lifetime, plus viewport/anchor movement.
          if (typeof ResizeObserver === 'function') {
            portalResizeObserver = new ResizeObserver(schedulePortalPlacement);
            portalResizeObserver.observe(portal);
            if (chip) portalResizeObserver.observe(chip);
          }
          window.addEventListener('resize', schedulePortalPlacement, { passive: true });
          if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', schedulePortalPlacement);
            window.visualViewport.addEventListener('scroll', schedulePortalPlacement);
          }
          schedulePortalPlacement();
        };
        const fallbackObserver = new MutationObserver((records) => {
          clearRemovedNativePortal(records);
          for (const record of records) {
            for (const node of record.removedNodes) {
              if (lastPortal && (node === lastPortal || (node.contains && node.contains(lastPortal)))) {
                clearPortalTracking();
                lastPortal = null;
                lastChip = null;
              }
            }
          }
          if (!pendingNativeMenu) return;
          let portal = null;
          for (const record of records) {
            portal = fallbackPortalIn(record.addedNodes);
            if (portal) break;
          }
          if (portal) claimNativePortal(portal, trackNativePortal);
        });
        fallbackObserver.observe(document.body, { childList: true, subtree: true });
        track(() => { clearPortalTracking(); fallbackObserver.disconnect(); });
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
      let toastNode = null;
      const showFairyToast = (text) => {
        if (!toastNode?.isConnected) {
          toastNode = make('div', 'fairy-toast', { role: 'status' });
          document.body.appendChild(toastNode);
        }
        toastNode.textContent = text;
        toastNode.setAttribute('data-open', '');
        window.clearTimeout(sendToastTimer);
        sendToastTimer = window.setTimeout(() => toastNode.removeAttribute('data-open'), 2600);
      };
      fairyToastSink = showFairyToast;
      track(() => {
        window.clearTimeout(sendToastTimer);
        toastNode?.remove();
        if (fairyToastSink === showFairyToast) fairyToastSink = null;
      });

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
      const composerCardNode = findComposerCard;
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

      // Prompt optimization: a small button in the composer's bottom-right
      // (the input.right slot, immediately left of the native send). The host
      // route owns the model call and the credentials; this side only moves
      // the draft text and the session's current model out, and the rewritten
      // prompt back in. Once rewritten the button becomes Undo; editing the
      // draft substantially turns it back into Optimize so Undo can never
      // clobber later work.
      // opencodego needs a session id on every auxiliary LLM call. On an
      // existing conversation borrow the host's own id; on the hero/new-chat
      // screen use a stable per-browser id so the button still works.
      const optimizeSessionId = () => {
        const fromDom = findVisibleConversationId();
        if (fromDom) return fromDom;
        try {
          let sid = window.localStorage.getItem('dsh-fairy-optimize-sid');
          if (!sid) {
            sid = 'fairy-' + (window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : String(Date.now()));
            window.localStorage.setItem('dsh-fairy-optimize-sid', sid);
          }
          return sid;
        } catch (error) {
          return 'fairy-' + Date.now();
        }
      };

      // The model currently selected in this session's composer. The host uses
      // it for the rewrite unless a Fairy setting overrides it. No credentials
      // are involved — only the provider/model ids already visible in the UI.
      const currentOptimizeModel = () => {
        try {
          return readCurrentModel(ctx.get('modelDirectories'), activeSessionId());
        } catch (error) { return null; }
      };

      // The pair the Host will actually call: a fixed Fairy setting wins, else
      // the composer selection. Reported in the toast so "which provider ran?"
      // is answerable without opening settings.
      const effectiveOptimizeModel = () => {
        if (fairySettings.optimizeProvider && fairySettings.optimizeModel) {
          return fairySettings.optimizeProvider + ' · ' + fairySettings.optimizeModel;
        }
        const live = currentOptimizeModel();
        if (live) return live.provider + ' · ' + live.model;
        return '宿主默认模型';
      };

      // Writing into the composer is not observable synchronously: Lexical
      // applies execCommand's beforeinput on the next frame, and execCommand
      // reports success even when the editor ignored the command. The draft
      // after a settled frame is the only trustworthy signal, so every rewrite
      // is verified here instead of trusting the return value.
      // The host exposes inputActions.setDraft to this slot (uiSession.provide
      // resolves `inputActions: shell.actions` for every session-scoped slot).
      // It mutates Lexical with a discrete update and NEVER focuses the editor,
      // so it works identically in a fresh hero conversation and on touch,
      // without triggering the §17 IME guard or popping the keyboard. The DOM
      // path (focus + execCommand) is only a fallback for hosts that omit it.
      const hostDraftWriter = (props) => {
        const actions = props && props.inputActions;
        if (actions && typeof actions.setDraft === 'function') {
          return (value) => {
            try { actions.setDraft(value); return true; } catch (error) { return false; }
          };
        }
        return writeComposerText;
      };
      const writeComposerTextVerified = async (value, write = writeComposerText) => {
        // Whitespace is presentation here: Lexical renders the rewrite as
        // paragraphs and innerText differs from the source text in line
        // breaks, so comparing raw strings declared a landed write a failure.
        const flat = (text) => String(text || '').replace(/[\s\u00a0]+/g, '');
        const same = () => flat(readComposerText()) === flat(value);
        const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
        // Poll instead of sampling one frame: Lexical commits a long paste
        // ~100-300ms after beforeinput, so a two-frame check declared failure
        // on writes that had in fact landed.
        const settle = async () => {
          for (let i = 0; i < 15; i += 1) { await wait(40); if (same()) return true; }
          return false;
        };
        if (!write(value)) return false;
        if (await settle()) return true;
        // One retry: a first insert can land while Lexical is still restoring
        // focus, which drops the text without an error.
        if (!write(value)) return false;
        return settle();
      };

      // Cheap character-multiset Dice distance: O(n+m) even on a 12k-char draft.
      // "Edited too much" means more than ~35% of the characters changed, so a
      // small tweak keeps Undo available while a rewrite drops it.
      const optimizeDiverged = (a, b) => {
        if (a === b) return false;
        const bag = new Map();
        for (const ch of a) bag.set(ch, (bag.get(ch) || 0) + 1);
        let same = 0;
        for (const ch of b) {
          const left = bag.get(ch) || 0;
          if (left > 0) { bag.set(ch, left - 1); same += 1; }
        }
        const denom = a.length + b.length;
        return denom > 0 && 1 - (2 * same) / denom > 0.35;
      };

      function FairyOptimizeButton(props) {
        const write = hostDraftWriter(props);
        const [busy, setBusy] = React.useState(false);
        const [undo, setUndo] = React.useState(null);
        // Watch the composer while an undo snapshot is live. Our own writes
        // fire 'input' too, but their text equals the snapshot, so they are
        // ignored; real edits that diverge past the threshold drop the undo.
        React.useEffect(() => {
          if (!undo) return undefined;
          const check = () => {
            const now = readComposerText().trim();
            if (now !== undo.optimized && optimizeDiverged(now, undo.optimized)) setUndo(null);
          };
          // Some editors (Lexical) do not surface every change as a bubbling
          // input event; the cheap poll makes the guard independent of that.
          const timer = window.setInterval(check, 600);
          document.addEventListener('input', check, true);
          return () => {
            window.clearInterval(timer);
            document.removeEventListener('input', check, true);
          };
        }, [undo]);
        const run = async (event) => {
          event.preventDefault(); event.stopPropagation();
          if (busy) return;
          if (undo) {
            if (!(await writeComposerTextVerified(undo.original, write))) { showFairyToast('撤回失败，原文已保留在输入框'); return; }
            setUndo(null);
            showFairyToast('已撤回优化');
            return;
          }
          const text = readComposerText().trim();
          if (!text) { showFairyToast('请先输入要优化的内容'); return; }
          setBusy(true);
          try {
            const response = await window.fetch('/fairy-skin/optimize-prompt', {
              method: 'POST', credentials: 'same-origin', cache: 'no-store',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ text, sessionId: optimizeSessionId(), model: currentOptimizeModel() }),
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || !data || !data.ok || typeof data.text !== 'string') {
              throw new Error((data && data.error) || '优化失败');
            }
            const optimized = data.text.trim();
            // "成功但没变化" can be truthful: some providers ignore the system
            // prompt and hand the draft back verbatim. Say so instead of
            // claiming a rewrite that never happened.
            if (optimized.replace(/[\s\u00a0]+/g, '') === text.replace(/[\s\u00a0]+/g, '')) {
              showFairyToast('模型原样返回了草稿（没有改写）；换一个供应商再试');
              return;
            }
            if (!(await writeComposerTextVerified(optimized, write))) {
              showFairyToast('已优化，但写回输入框失败（草稿未改动）');
              return;
            }
            setUndo({ original: text, optimized });
            showFairyToast('提示词已优化 · ' + effectiveOptimizeModel());
          } catch (error) {
            // Provider failures arrive as nested JSON; one readable line beats
            // pasting the raw envelope into a 2.6s toast.
            const reason = String((error && error.message) || '未知错误')
              .replace(/\s+/g, ' ').trim().slice(0, 180);
            showFairyToast('提示词优化失败：' + reason);
          } finally {
            setBusy(false);
          }
        };
        const undoMode = !!undo && !busy;
        return h('button', {
          type: 'button',
          className: 'fairy-optimize-btn',
          'data-mode': undoMode ? 'undo' : 'optimize',
          'data-busy': busy ? 'true' : '',
          disabled: busy,
          title: busy ? '正在优化提示词…' : (undoMode ? '撤回优化（恢复原文）' : '优化提示词'),
          'aria-label': busy ? '正在优化提示词' : (undoMode ? '撤回优化' : '优化提示词'),
          onClick: run,
        },
          undoMode
            ? h('svg', {
              viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none',
              stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round',
              strokeLinejoin: 'round', 'aria-hidden': 'true',
            },
              h('path', { d: 'M6 3 2.5 6.5 6 10' }),
              h('path', { d: 'M2.5 6.5H9a4.5 4.5 0 1 1 0 9H7' }),
            )
            : h('svg', {
              viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none',
              stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round',
              strokeLinejoin: 'round', 'aria-hidden': 'true',
            },
              h('path', { d: 'M2.8 13.2 10.8 5.2' }),
              h('path', { d: 'M9.2 3.6 12.4 6.8' }),
              h('path', { d: 'M13 1.8v2.4M11.8 3h2.4' }),
              h('path', { d: 'M3.2 8.2v2M2.2 9.2h2' }),
            ));
      }

      if (ctx && ctx.slots) {
        try {
          const dispose = ctx.slots.inject('conversation.input.right', () => ctx.slots.register(
            { name: 'conversation.input.right', id: 'fairy-optimize', order: 1 },
            FairyOptimizeButton,
          ));
          track(dispose);
        } catch (error) {
          console.warn('[fairy-skin] optimize button slot failed', error);
        }
      }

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
        if (add && !add.disabled) {
          if (coarsePointer()) beginCommandFocus(add);
          add.click();
          return true;
        }
        if (readComposerText().trim()) return false;
        if (coarsePointer()) beginCommandFocus(null);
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
        const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
        const day = date.toDateString() === today.toDateString() ? '今天' : date.toDateString() === tomorrow.toDateString() ? '明天' : (date.getMonth() + 1) + '/' + date.getDate();
        return day + ' ' + fmtClock(ts);
      };
      const nextTimeAt = (value) => {
        const match = /^(\d{1,2}):(\d{2})$/.exec(value || '');
        if (!match) return null;
        const target = new Date();
        target.setHours(Number(match[1]), Number(match[2]), 0, 0);
        if (target.getTime() <= Date.now()) target.setDate(target.getDate() + 1);
        return target.getTime();
      };
      const removeTimerPop = () => { if (timerPop) { timerPop.remove(); timerPop = null; } };
      let timerPopEditId = null;
      const firstScheduled = () => sessionSchedules()[0];
      const makeTimerActions = ({ onEdit, onNow, onWithdraw, onDelete, nowLabel = '直接发送', className = 'fairy-timer-actions' }) => {
        const element = make('div', className);
        const button = (label, onClick, danger = false) => {
          const node = make('button', 'fairy-timer-act', { type: 'button', ...(danger ? { 'data-danger': '' } : {}) });
          node.textContent = label;
          node.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            onClick();
          });
          return node;
        };
        const edit = button('改时间', onEdit);
        const now = button(nowLabel, onNow);
        const withdraw = button('撤回', onWithdraw);
        const del = button('删除', onDelete, true);
        element.append(edit, now, withdraw, del);
        return { element, edit, now, withdraw, delete: del };
      };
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
          body.append(preview);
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
              const timestamp = nextTimeAt(input.value);
              if (timestamp == null) { showFairyToast('请选择有效时间'); return; }
              if (item.sessionId !== visibleSessionId() || item.state === 'sending') return;
              item.at = timestamp;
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
          const { element: actions, edit, now, withdraw, delete: del } = makeTimerActions({
            className: 'fairy-timer-item-actions',
            nowLabel: item.state === 'failed' ? '重试' : '直接发送',
            onEdit: startEdit,
            onNow: () => fireScheduled(item.id, true),
            onWithdraw: () => withdrawScheduled(item.id),
            onDelete: () => { cancelScheduled(item.id); showFairyToast('已删除定时消息'); },
          });
          body.appendChild(actions);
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
          if (ownerSessionId !== visibleSessionId()) { removeTimerPop(); return; }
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
          const runFirst = (fn) => {
            if (sessionId !== visibleSessionId()) { renderTimerBar(); return; }
            const item = firstScheduled();
            if (item) fn(item);
          };
          const { element: actions } = makeTimerActions({
            onEdit: () => runFirst((item) => openTimerPop(timerBar, item.id)),
            onNow: () => runFirst((item) => fireScheduled(item.id, true)),
            onWithdraw: () => runFirst((item) => withdrawScheduled(item.id)),
            onDelete: () => runFirst((item) => { cancelScheduled(item.id); showFairyToast('已删除定时消息'); }),
          });
          const preview = make('span', 'fairy-timer-preview');
          timerBar.append(ico, label, meta, preview, actions);
          meta.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            if (sessionId !== visibleSessionId()) { renderTimerBar(); return; }
            if (timerPop) removeTimerPop(); else openTimerPop(timerBar);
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
        if (sessionId === visibleSessionId() && readComposerText() === text) {
          writeComposerText('');
          suppressFocusAfterSend();
        }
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
                  if (activeSessionId() === sessionId && visibleSessionId() === sessionId && readComposerText() === text) {
                    writeComposerText('');
                    suppressFocusAfterSend();
                  }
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
          const timestamp = nextTimeAt(timeInput.value);
          if (timestamp == null) { showFairyToast('请先选择时间'); return; }
          menu.remove();
          if (menuSessionId === activeSessionId()) scheduleComposerSendAt(timestamp);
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
          ROOT.style.removeProperty('--fairy-eye-shift-x');
          return;
        }
        const hero = q('.fairy-hero'); const eye = q('.fairy-hero-eye');
        const composer = q('[data-fairy-composer]');
        if (!hero || !eye || !composer) return;
        // Align the eye horizontally to the gap between the two home cards.
        // The eye follows the hero centre (viewport), while the board is a
        // narrower centred column — so without this it sits right of the gap.
        if (ROOT.getAttribute('data-fairy-home') === 'on') {
          const leftCard = q('.fairy-home-col-left .fairy-home-panel');
          const rightCard = q('.fairy-home-col-right .fairy-home-panel');
          if (leftCard && rightCard) {
            const eyeNow = eye.getBoundingClientRect();
            const shiftX = Math.round((leftCard.getBoundingClientRect().right + rightCard.getBoundingClientRect().left) / 2 - (eyeNow.left + eyeNow.width / 2));
            ROOT.style.setProperty('--fairy-eye-shift-x', shiftX + 'px');
          } else ROOT.style.removeProperty('--fairy-eye-shift-x');
        } else ROOT.style.removeProperty('--fairy-eye-shift-x');
        const body = q('.wSkVaW_scrollBody') || q('.pXSMma_root');
        const top = Math.max(0, body ? body.getBoundingClientRect().top : 0);
        const composerTop = composer.getBoundingClientRect().top;
        if (composerTop <= top + 80) return;
        // With the home board under the eye the pair owns most of the column,
        // so anchor it near the top instead of centring the eye alone.
        const ratio = ROOT.getAttribute('data-fairy-home') === 'on' ? 0.18 : 0.42;
        const target = top + (composerTop - top) * ratio;
        // The hero itself carries the translate, so remove the previous lift
        // arithmetically instead of writing 0 and forcing a layout readback.
        const previousLift = parseFloat(ROOT.style.getPropertyValue('--fairy-hero-lift')) || 0;
        const er = eye.getBoundingClientRect();
        const baseCenter = er.top + er.height / 2 - previousLift;
        const lift = Math.round(Math.max(-520, Math.min(260, target - baseCenter)));
        const liftText = lift + 'px';
        if (ROOT.style.getPropertyValue('--fairy-hero-lift') !== liftText) ROOT.style.setProperty('--fairy-hero-lift', liftText);
      };
      let chatWidthObserver = null;
      let chatWidthDomObserver = null;
      let chatWidthDomRoot = null;
      let chatWidthColumn = null;
      let chatWidthBody = null;
      let widthDragging = false;
      let applyPreferredChatWidth = null;
      const CHAT_WIDTH_PRESETS = { standard: 880, wide: 1080, full: 0 };
      const CHAT_WIDTH_MIN = 320;
      const HOST_WIDTH_PREF_KEY = 'dsh.conversation.contentWidth';
      // A width grip only makes sense where the column has spare room to drag
      // into: never on touch, in the compact phone layout, or on a narrow
      // window. CSS hides the grips too, but the DOM gate also removes stale
      // grips from retained columns and handles browsers whose media features
      // change after a trackpad/keyboard is attached.
      const chatWidthGripsAllowed = () => {
        if (ROOT.hasAttribute('data-fairy-compact')) return false;
        if (window.innerWidth <= 600) return false;
        try {
          if (window.matchMedia('(pointer: coarse)').matches) return false;
          if (window.matchMedia('(hover: none)').matches) return false;
        } catch (error) { /* no matchMedia: fall through to the width test */ }
        return true;
      };
      const dropChatGrips = () => {
        widthDragging = false;
        for (const node of document.querySelectorAll('.fairy-chat-resizer')) {
          if (node.isConnected) node.remove();
        }
      };
      const clearWidthOverride = (body, col) => {
        if (body?.hasAttribute('data-fairy-chat-width')) body.removeAttribute('data-fairy-chat-width');
        if (body?.style.getPropertyValue('--fairy-chat-width')) body.style.removeProperty('--fairy-chat-width');
        if (col) {
          delete col.dataset.fairyIntendedW;
          // Width used to be written directly on the message column. Clear
          // those legacy inline declarations so the host token is the only
          // width writer after an HMR/reload from an older bundle.
          if (col.style.width) col.style.removeProperty('width');
          if (col.style.maxWidth) col.style.removeProperty('max-width');
        }
      };
      const forgetHostWidthPreference = () => {
        // Fairy persists width in its cross-device host setting. The native
        // handle's per-browser key must not reintroduce a second preference.
        try { window.localStorage.removeItem(HOST_WIDTH_PREF_KEY); } catch (error) { /* ignore */ }
      };
      const ensureChatResizer = () => {
        const visible = (node) => {
          if (!node?.isConnected) return false;
          if (!node.getClientRects().length) return false;
          if (node.closest('[hidden], [aria-hidden="true"]')) return false;
          if (typeof node.checkVisibility === 'function'
            && !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
          const rect = node.getBoundingClientRect();
          const style = window.getComputedStyle(node);
          return rect.width > 0 && rect.height > 0
            && rect.right > 0 && rect.left < window.innerWidth
            && rect.bottom > 0 && rect.top < window.innerHeight
            && style.visibility !== 'hidden' && style.display !== 'none';
        };
        const allColumns = [...document.querySelectorAll('.EvIC1a_column')];
        const columns = allColumns.filter(visible);
        const sessionId = activeSessionId();
        const card = composerCardNode();
        const col = columns.find((node) => sessionId && node.closest('[data-conversation-session]')?.getAttribute('data-conversation-session') === sessionId)
          || columns.find((node) => card && node.contains(card))
          || columns[0]
          || null;
        if (!col) {
          if (chatWidthColumn) {
            chatWidthObserver?.disconnect(); chatWidthObserver = null;
            clearWidthOverride(chatWidthBody, chatWidthColumn);
            chatWidthColumn.querySelectorAll('.fairy-chat-resizer').forEach((node) => node.remove());
            chatWidthColumn.removeAttribute('data-fairy-chat-column');
            chatWidthColumn = null; chatWidthBody = null;
          }
          dropChatGrips();
          return;
        }
        // Retained/hidden conversations can keep extra columns mounted. Only
        // the active visible column may own width state or grips.
        for (const other of allColumns) {
          if (other === col) continue;
          other.querySelectorAll('.fairy-chat-resizer').forEach((node) => node.remove());
          other.removeAttribute('data-fairy-chat-column');
          delete other.dataset.fairyWidthInit;
          delete other.dataset.fairyIntendedW;
          const otherBody = other.closest('[data-conversation-content]');
          if (otherBody?.hasAttribute('data-fairy-chat-width')) clearWidthOverride(otherBody, other);
        }
        if (chatWidthColumn !== col) {
          chatWidthObserver?.disconnect(); chatWidthObserver = null;
          if (chatWidthColumn) {
            clearWidthOverride(chatWidthBody, chatWidthColumn);
            chatWidthColumn.querySelectorAll('.fairy-chat-resizer').forEach((node) => node.remove());
            chatWidthColumn.removeAttribute('data-fairy-chat-column');
          }
          chatWidthColumn = col;
          chatWidthBody = col.closest('[data-conversation-content]');
          delete col.dataset.fairyWidthInit;
          delete col.dataset.fairyIntendedW;
        }
        setAttrIf(col, 'data-fairy-chat-column', '');
        const columnRoot = col.closest('.pI_x6G_mainPanel') || document.body;
        if (columnRoot !== chatWidthDomRoot && window.MutationObserver) {
          chatWidthDomObserver?.disconnect();
          chatWidthDomRoot = columnRoot;
          chatWidthDomObserver = new MutationObserver((records) => {
            const columnChanged = records.some((record) => [...record.addedNodes, ...record.removedNodes].some((node) =>
              node.nodeType === 1 && (node.matches('.EvIC1a_column') || node.querySelector?.('.EvIC1a_column'))));
            if (columnChanged) queueStructure();
          });
          chatWidthDomObserver.observe(columnRoot, { childList: true, subtree: true });
        }
        const body = col.closest('[data-conversation-content]');
        if (!body) return;
        chatWidthBody = body;
        const availableWidth = () => Math.max(0, Math.round(body.clientWidth - 32));
        const savedWidth = () => {
          const stored = Number(fairySettings.chatWidthPx);
          return Number.isFinite(stored) && stored > 0 ? stored : null;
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
          // A host hydrate from another device must win over the old DOM
          // cache; the live drag branch above is the only time the dataset
          // is authoritative.
          return savedWidth() || CHAT_WIDTH_PRESETS.standard;
        };
        // The host derives transcript, user-bubble and composer widths from
        // --dsh-chat-user-width. Fairy writes that one axis and never writes a
        // competing inline width on the transcript column.
        const applyWidth = (width) => {
          if (!col.isConnected || !body.isConnected) return;
          forgetHostWidthPreference();
          if (ROOT.hasAttribute('data-fairy-compact')) {
            clearWidthOverride(body, col);
            return;
          }
          const max = availableWidth();
          const intended = Math.round(width);
          const value = Math.max(Math.min(CHAT_WIDTH_MIN, max), Math.min(max, intended));
          col.dataset.fairyIntendedW = String(value);
          setAttrIf(body, 'data-fairy-chat-width', '');
          body.style.setProperty('--fairy-chat-width', value + 'px');
          if (col.style.width) col.style.removeProperty('width');
          if (col.style.maxWidth) col.style.removeProperty('max-width');
        };
        applyPreferredChatWidth = () => applyWidth(currentIntended());
        const markCustom = (value) => {
          writeFairySettings({ chatWidth: 'custom', chatWidthPx: Math.round(value) });
        };
        const resetWidth = () => {
          writeFairySettings({ chatWidth: 'standard' });
          delete col.dataset.fairyIntendedW;
          applyWidth(CHAT_WIDTH_PRESETS.standard);
        };
        const addGrip = (side) => {
          if (!chatWidthGripsAllowed()) return;
          if (col.querySelector('.fairy-chat-resizer-' + side)) return;
          const grip = make('div', 'fairy-chat-resizer fairy-chat-resizer-' + side, {
            title: '拖动调整对话宽度（双击恢复标准宽度）',
            'aria-label': side === 'left' ? '从左侧调整对话宽度' : '从右侧调整对话宽度',
          });
          let startX = 0; let startW = 0; let dragging = false; let draggedWidth = 0;
          grip.addEventListener('pointerdown', (event) => {
            event.preventDefault(); event.stopPropagation();
            dragging = true; widthDragging = true; draggedWidth = 0; startX = event.clientX;
            startW = Number(col.dataset.fairyIntendedW) || col.getBoundingClientRect().width;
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
          applyWidth(currentIntended());
        }
        if (!chatWidthGripsAllowed()) dropChatGrips();
        addGrip('left');
        addGrip('right');
        if (window.ResizeObserver) {
          chatWidthObserver?.disconnect();
          chatWidthObserver = new ResizeObserver(() => applyWidth(currentIntended()));
          chatWidthObserver.observe(body);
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
        activate(attach, () => openAttachmentPicker(card));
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
          setBar(thinkBar, pctForLevel(levelIndexAt(pct)));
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
          if (!thinkDragging && Date.now() >= thinkManualUntil) setBar(thinkBar, pctForLevel(Math.max(0, index)));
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
        const blurComposer = () => {
          userInteracted = false;
          endCommandFocus();
          const active = document.activeElement;
          if (active && active !== document.body && typeof active.blur === 'function') active.blur();
        };
        mobileModelBtn.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation();
          closeFairyPopovers();
          blurComposer();
          if (modelPop && modelPop.hasAttribute('data-open')) closeModelPop(); else openModelPop(mobileModelBtn);
        });
        mobileRow.addEventListener('pointerdown', (event) => {
          if (event.target.closest('button') && !event.target.closest('.fairy-mobile-cmd')) blurComposer();
        }, { passive: true });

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
          openAttachmentPicker(card);
        });

        card.append(left, right, mobileChips, mobileRow);
        // Wings attached: release the boot gate now, not on the next poll.
        if (left.isConnected && right.isConnected) revealGate();
        lockPhoneRows(mobileChips, mobileRow);
        const inputScroll = card.querySelector('[data-input-scroll]');
        if (inputScroll && !inputScroll.querySelector('.fairy-input-grip')) {
          const grip = make('div', 'fairy-input-grip', { title: '拖动调整输入框高度 · 单击展开或还原', 'aria-label': '拖动调整输入框高度' });
          const heightChip = make('button', 'fairy-height-chip', { type: 'button', 'aria-label': '调整输入框高度', title: '调整输入框高度' });
          heightChip.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M4.5 6 8 2.5 11.5 6M4.5 10 8 13.5 11.5 10"/></svg><span>调整高度</span>';
          let startY = 0; let startH = 0; let resizing = false; let moved = false;
          let lastHeight = 0; let expanded = false;
          let fitText = null; let fitViewport = ''; let fitManual = null; let fitExpanded = null;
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
            const rounded = Math.round(value);
            const heightText = rounded + 'px';
            if (inputScroll.style.getPropertyValue('--fairy-input-h') !== heightText) inputScroll.style.setProperty('--fairy-input-h', heightText);
            toggleAttrIf(inputScroll, 'data-fairy-manual-h', !!options.persist);
            toggleAttrIf(inputScroll, 'data-fairy-autoh', !options.persist);
            if (card.style.getPropertyValue('--fairy-input-h') !== heightText) card.style.setProperty('--fairy-input-h', heightText);
            const extraText = Math.max(0, rounded - 52) + 'px';
            if (card.style.getPropertyValue('--fairy-input-extra') !== extraText) card.style.setProperty('--fairy-input-extra', extraText);
            lastHeight = rounded;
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
          const syncFit = (rawText) => {
            if (!inputScroll.isConnected) return;
            const manual = inputScroll.hasAttribute('data-fairy-manual-h');
            const viewport = window.innerWidth + 'x' + window.innerHeight;
            if (rawText === fitText && viewport === fitViewport && manual === fitManual && expanded === fitExpanded) return;
            fitText = rawText; fitViewport = viewport; fitManual = manual; fitExpanded = expanded;
            if (manual) {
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
          const toggleExpanded = () => {
            if (!expanded) {
              setHeight(maxHeight(), {});
              expanded = true;
              heightChip.setAttribute('data-expanded', '1');
            } else {
              resetHeight();
              expanded = false;
              heightChip.removeAttribute('data-expanded');
            }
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
            if (moved) {
              try { localStorage.setItem('dsh-fairy-input-height', String(lastHeight)); } catch (error) { /* ignore */ }
            }
            try { grip.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          };
          grip.addEventListener('pointerup', stop);
          grip.addEventListener('pointercancel', stop);
          grip.addEventListener('click', (event) => {
            if (moved) { moved = false; return; }
            event.preventDefault(); event.stopPropagation();
            toggleExpanded();
          });
          grip.addEventListener('dblclick', () => { resetHeight(); expanded = false; heightChip.removeAttribute('data-expanded'); });
          card.appendChild(grip);
          heightChip.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            toggleExpanded();
          });
          document.body.appendChild(heightChip);
          placeHeightChip = (measuredCardRect) => {
            if (!heightChip.isConnected) return;
            const cardRect = measuredCardRect || card.getBoundingClientRect();
            const w = heightChip.offsetWidth || 92;
            const leftText = Math.round(Math.min(window.innerWidth - w - 10, cardRect.right - w - 12)) + 'px';
            const topText = Math.round(Math.max(8, cardRect.top - 30)) + 'px';
            if (heightChip.style.left !== leftText) heightChip.style.left = leftText;
            if (heightChip.style.top !== topText) heightChip.style.top = topText;
          };
          syncHeightAffordance = (rawText) => {
            if (!heightChip.isConnected) return;
            syncFit(rawText || '');
            const long = (rawText || '').length >= 96;
            const overflow = card.getAttribute('data-fairy-overflow');
            const show = long || overflow;
            if (show) heightChip.setAttribute('data-show', '1'); else heightChip.removeAttribute('data-show');
            if (expanded) heightChip.setAttribute('data-expanded', '1');
          };
          placeInputGrip = () => {
            if (!grip.isConnected) return;
            const cardRect = card.getBoundingClientRect();
            const top = inputScroll.getBoundingClientRect().top - cardRect.top;
            // The grip is absolutely positioned against the composer card, so its
            // top must track the input's offset inside the card. Several coarse /
            // compact media rules write `top:0!important`; a plain inline style
            // loses to those, which parked the grip at the card top — visually on
            // the TODO strip above it. An inline !important wins over them and
            // keeps the grip pinned to the input box on tablets and phones.
            const topText = Math.max(-4, Math.round(top) - 5) + 'px';
            if (grip.style.getPropertyValue('top') !== topText) grip.style.setProperty('top', topText, 'important');
            if (placeHeightChip) placeHeightChip(cardRect);
          };
        }

        wings = { card, left, right, ctxPop, modelPop, mobileThinkPop };
        inputs = { project, projectName, modeName, permName, modelName, ctxWave, thinkBar, thinkFill, thinkEdge, knob, syncReasoning, syncTeam: paintTeam, mobileModel, mobileEffort: mobileThinkText, mobileProjectName: mProjectName, mobileModeName: mModeName, mobilePermName: mPermName };
      };

      const clearWings = () => {
        closeFairyPopovers();
        if (!wings) return;
        reasoningUnsubscribe?.(); reasoningUnsubscribe = null; reasoningDirectory = null;
        const oldCard = wings.card;
        wings.left.remove(); wings.right.remove(); oldCard.querySelectorAll('.fairy-mobile-chips,.fairy-mobile-row,.fairy-input-grip').forEach(n=>n.remove());
        wings.ctxPop?.remove(); wings.modelPop?.remove(); wings.mobileThinkPop?.remove();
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
      const visibleSessionId = () => findVisibleConversationId() || undefined;
      let frameSessionActive = false;
      let frameSessionReady = false;
      let frameSessionId;
      const activeSessionId = () => {
        if (frameSessionActive && frameSessionReady) return frameSessionId;
        let id = visibleSessionId();
        if (!id) {
          try {
            const sessions = ctx.get('sessions');
            const byId = sessions?.list?.getSnapshot?.()?.byId || {};
            const items = Object.values(byId);
            const main = items.find((item) => item && !item.blank && (item.retainedBy?.mainView || 0) > 0)
              || items.find((item) => item && (item.retainedBy?.mainView || 0) > 0);
            id = main?.id;
          } catch (error) { id = undefined; }
        }
        if (frameSessionActive) { frameSessionReady = true; frameSessionId = id; }
        return id;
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
        const bars = wave.__fairyBars || (wave.__fairyBars = [...wave.children].filter((node) => node.tagName === 'I'));
        const value = pct == null ? 0 : Math.max(0, Math.min(100, pct));
        const lit = Math.round((value / 100) * bars.length);
        const lightTheme = ROOT.getAttribute('data-fairy-theme') === 'light';
        bars.forEach((bar, index) => {
          const on = index < lit;
          if (bar.classList.contains('on') !== on) bar.classList.toggle('on', on);
          let background;
          if (on) background = contextColor(value, 0.62 + 0.38 * (index / Math.max(1, lit - 1)));
          else {
            const tint = (0.14 + 0.12 * (index / Math.max(1, bars.length - 1))).toFixed(2);
            background = lightTheme ? `rgba(27, 52, 70, ${tint})` : `rgba(164, 186, 202, ${tint})`;
          }
          const opacity = on ? '0.95' : '1';
          if (bar.style.getPropertyValue('background') !== background) bar.style.setProperty('background', background, 'important');
          if (bar.style.getPropertyValue('opacity') !== opacity) bar.style.setProperty('opacity', opacity, 'important');
        });
        setAttrIf(wave, 'data-empty', pct == null ? 'true' : 'false');
        const pctText = value + '%';
        if (wave.style.getPropertyValue('--fairy-pct') !== pctText) wave.style.setProperty('--fairy-pct', pctText);
      };

      const setBar = (bar, pct) => {
        if (!bar) return;
        const value = pct == null ? 0 : Math.max(0, Math.min(100, pct));
        const cssValue = value + '%';
        if (bar.style.getPropertyValue('--fairy-pct') !== cssValue) bar.style.setProperty('--fairy-pct', cssValue);
        setAttrIf(bar, 'data-empty', pct == null ? 'true' : 'false');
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
        if (!fairySend) return;
        // CSS owns the actual display so a React remount cannot leave a new
        // Send/STOP node with stale inline visibility. Set the mode before the
        // primary-existence guard: while React is between Send/STOP nodes the
        // card still needs the right layout, otherwise a tablet can flash the
        // native arrow under the wing.
        const compact = ROOT.hasAttribute('data-fairy-compact');
        const tabletTouch = !compact && window.innerWidth > 720
          && (((navigator.maxTouchPoints || 0) > 0) || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches));
        const mode = tabletTouch ? 'fairy' : 'native';
        setAttrIf(card, 'data-fairy-send-mode', mode);
        if (fairySend.style.getPropertyValue('display')) fairySend.style.removeProperty('display');
        if (!primaries.length) return;
        // The session is "running" when a native STOP button is present.
        // DSH renders STOP as a filled <rect> / stop aria-label and never sets
        // data-running; relying on that attribute left data-fairy-running off
        // and the proxy stuck as a send arrow during replay/restore.
        const stop = primaries.find(isStopButton) || null;
        const running = Boolean(stop);
        const action = stop || primaries.find((btn) => !isStopButton(btn)) || primaries[primaries.length - 1] || null;
        toggleAttrIf(ROOT, 'data-fairy-running', running);
        const iconKey = running ? 'stop' : 'send';
        if (fairySend.getAttribute('data-fairy-icon') !== iconKey) {
          fairySend.setAttribute('data-fairy-icon', iconKey);
          fairySend.innerHTML = running ? STOP_SVG : SEND_SVG;
          setAttrIf(fairySend, 'aria-label', running ? '停止生成' : '发送消息');
        }
        if (action && fairySend.disabled !== !!action.disabled) fairySend.disabled = !!action.disabled;
        setAttrIf(fairySend, 'data-running', running ? 'true' : '');
        // Clear legacy inline display left by an older bundle during HMR.
        // New bundles never write display on these nodes.
        for (const native of primaries) {
          if (native.style.getPropertyValue('display')) native.style.removeProperty('display');
        }
      };

      const syncComposerStructure = () => {
        // The boot gate is global. Release it before probing computed visibility,
        // otherwise Fairy's own `visibility:hidden` would reject every card.
        revealGate();
        syncSurfaceFlags();
        refreshChromeRoots();
        const card = composerCardNode();
        if (!card) {
          renderTimerBar();
          ensureChatResizer();
          if (composerCard) {
            clearWings(); composerCard = null; composerRoot = null; resetValueCache();
            cancelPendingEnter();
            userInteracted = false;
            closeIdleComposerFocus();
          }
          return;
        }
        if (card !== composerCard) {
          // A route switch replaces the card and all wing nodes; drop the
          // value cache so the new nodes are filled even with equal values.
          // Reset focus here as well as in runValues: the structural observer
          // can update composerCard before the rAF settle pass.
          if (!hasFreshInputGesture(card)) {
            cancelPendingEnter();
            userInteracted = false;
            closeIdleComposerFocus();
          }
          composerCard = card;
          resetValueCache();
        }
        composerRoot = card.parentElement || null;
        if (composerRoot) setAttrIf(composerRoot, 'data-fairy-composer-root', '');
        // Decoration is optional: a host update or partial wing failure must
        // never leave the user with an invisible, unusable composer.
        try {
          ensureWings(card);
        } catch (error) {
          console.warn('[fairy-skin] composer decoration failed', error);
          return;
        }
        if (!card.hasAttribute(COMPOSER_ATTR)) card.setAttribute(COMPOSER_ATTR, '');
        ensureNativeMarkers(card);
        ensureFairySend(card);
        ensureChatResizer();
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
      };

      const syncComposerInput = () => {
        const card = composerCard;
        if (!card || !card.isConnected) return;
        const input = card.querySelector('[data-composer-input]');
        if (!input) return;
        const rawText = input.tagName === 'TEXTAREA' ? (input.value || '') : (input.textContent || '');
        const empty = rawText.trim() ? 'false' : 'true';
        if (empty !== lastValues.empty) {
          lastValues.empty = empty;
          setAttrIf(input, 'data-fairy-empty', empty);
          setAttrIf(card, 'data-fairy-empty', empty);
        }
        if (syncHeightAffordance) syncHeightAffordance(rawText);
        if (placeInputGrip) placeInputGrip();
        return input;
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

        const input = syncComposerInput();
        // The placeholder container is HOST-owned React output: its only child is
        // the slot's own span[data-slot="conversation.input.placeholder"]. Writing
        // textContent into the container destroyed that span, so the next commit
        // of the composer threw NotFoundError from React's removeChild, the
        // composer slot's error boundary froze, and the whole composer — input and
        // STOP button — vanished until a reload. It reproduced whenever something
        // re-rendered the bar, e.g. resuming an interrupted goal. Copy is painted
        // by CSS from an attribute now; the host subtree is never modified.
        const placeholder = card.querySelector('[data-composer-placeholder]');
        if (placeholder) {
          const placeholderText = fairySettings.placeholder || HERO_COPY.placeholder;
          if (placeholderText !== lastValues.placeholder) {
            lastValues.placeholder = placeholderText;
            if (placeholder.getAttribute('data-fairy-ph') !== placeholderText) {
              placeholder.setAttribute('data-fairy-ph', placeholderText);
            }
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
          // `??` (not `||`): an empty string is the user's "hide this" choice.
          const next = fairySettings.brandSubText ?? BRAND_SUB;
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
          const next = fairySettings.heroSub ?? HERO_COPY.sub;
          if (sub.textContent !== next) sub.textContent = next;
        }
        const footer = document.querySelector('.fairy-footer-action span');
        if (footer) {
          const next = fairySettings.footerLabel ?? '会话与工作区';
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
        if (was !== compact) {
          if (composerCard) updateRunningFlag(composerCard);
          ensureChatResizer();
          if (applyPreferredChatWidth) applyPreferredChatWidth();
        }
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
      let displayedVisibleSessionId = null;
      const runValues = () => {
        if (document.hidden) return;
        if (Date.now() < swipeBusyUntil) { pendingValues = true; return; }
        lastValuesAt = Date.now();
        pendingValues = false;
        frameSessionActive = true;
        frameSessionReady = false;
        try {
          const sessionId = activeSessionId();
          const visibleId = visibleSessionId();
          if (displayedSessionId !== sessionId || displayedVisibleSessionId !== visibleId) {
            displayedSessionId = sessionId;
            displayedVisibleSessionId = visibleId;
            // A new conversation entry starts keyboard-closed on touch; the
            // previous session's tap must not leak permission into this mount.
            // Keep a genuinely fresh editor tap if the user beat this rAF.
            if (!hasFreshInputGesture(composerCardNode())) userInteracted = false;
            closeIdleComposerFocus();
            closeFairyPopovers();
            resetValueCache();
            ensureChatResizer();
          }
          syncTheme();
          syncSidebarWidth();
          syncCompact();
          syncSurfaceFlags();
          attachObservers();
          syncCopy();
          closeIdleComposerFocus();
          if (composerCardNode() !== composerCard) {
            if (!hasFreshInputGesture(composerCardNode())) userInteracted = false;
            closeIdleComposerFocus();
            syncComposerStructure();
          }
          syncComposerValues();
          renderTimerBar();
          updateRunningFlag(composerCard);
          syncPluginChrome();
          syncEye();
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
        } finally {
          frameSessionActive = false;
          frameSessionReady = false;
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
      let inputFrame = 0;
      const queueComposerInput = () => {
        if (timersDisposed || inputFrame) return;
        inputFrame = window.requestAnimationFrame(() => {
          inputFrame = 0;
          syncComposerInput();
        });
      };
      let viewportFrame = 0;
      viewportSyncHook = () => {
        if (timersDisposed || viewportFrame) return;
        viewportFrame = window.requestAnimationFrame(() => {
          viewportFrame = 0;
          syncComposerInput();
          if (placeInputGrip) placeInputGrip();
        });
      };
      track(() => {
        if (inputFrame) window.cancelAnimationFrame(inputFrame);
        if (viewportFrame) window.cancelAnimationFrame(viewportFrame);
        if (valuesFrame) window.cancelAnimationFrame(valuesFrame);
        if (structureFrame) window.cancelAnimationFrame(structureFrame);
        if (sidebarObserver) sidebarObserver.disconnect();
        if (composerObserver) composerObserver.disconnect();
        if (centerObserver) centerObserver.disconnect();
        if (chatWidthObserver) chatWidthObserver.disconnect();
        if (chatWidthDomObserver) chatWidthDomObserver.disconnect();
        clearWidthOverride(chatWidthBody, chatWidthColumn);
        dropChatGrips();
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
            // A settling conversation can become visible by phase attribute
            // alone. Re-select the composer in the same frame instead of
            // leaving the native card until the 1.5s heartbeat.
            if (record.attributeName === 'data-phase' || record.attributeName === 'data-content-phase') {
              const target = record.target;
              if (target.matches?.('.pI_x6G_mainPanel, [data-composer-seat]')
                || target.closest?.('.pI_x6G_mainPanel, [data-composer-seat]')) structural = true;
            }
            if (record.target === ROOT || inChrome(record.target)) relevant = true;
            continue;
          }
          const target = record.target;
          if (!composerCard || !composerCard.isConnected) structural = true;
          else if (target === composerCard || composerCard.contains(target)) structural = true;
          else if (target === document.body) {
            const changed = [...record.addedNodes, ...record.removedNodes];
            structural = changed.some((node) => node.nodeType === 1 && (
              node.matches?.('[data-composer-card], [data-composer-seat], .pI_x6G_mainPanel, .hHd-Xa_root')
              || node.querySelector?.('[data-composer-card], [data-composer-seat], .pI_x6G_mainPanel, .hHd-Xa_root')));
            relevant = changed.some(inChrome);
          } else if (inChrome(target)) relevant = true;
          if (structural && relevant) break;
        }
        if (structural || relevant) pendingValues = true;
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
        if (composerCardNode() !== composerCard
          || !composerCard || !composerCard.isConnected || !composerCard.hasAttribute(COMPOSER_ATTR)
          || !wings || !wings.left.isConnected || !wings.right.isConnected) {
          syncComposerStructure();
          queueValues();
          return;
        }
        syncSurfaceFlags();
        // Host layout/scroll adjustments do not always emit viewport or
        // internal scroll events. Reconcile the card-to-IME gap slowly even
        // when those events are missed.
        if (ROOT.hasAttribute('data-fairy-keyboard')) syncViewport();
        if (chatWidthColumn && (!chatWidthColumn.isConnected || !chatWidthBody?.isConnected)) ensureChatResizer();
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

      const onInput = queueComposerInput;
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
        // With the host-served sheet the skin and released boot gate are owned
        // by <head>; dropping either on HMR would hide the native composer until
        // the next apply finishes. Without that sheet both belong to this
        // bundle and are removed with it.
        if (!document.getElementById('fairy-early-css')) {
          ROOT.removeAttribute('data-fairy-skin');
          ROOT.removeAttribute('data-fairy-ready');
        }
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
    // Only the services required by the GenUI renderer are hard activation
    // gates. Model catalog, remote and agent-team capabilities are optional and
    // are looked up defensively by the features that use them.
    exports.inject = ['slots', 'sessions'];
    exports.apply = apply;
