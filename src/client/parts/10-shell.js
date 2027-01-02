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
    // Gzip size of the on-demand high-effects pack (CSS + runtime), injected
    // by the build so the settings copy never claims a stale number.
    const FAIRY_FX_GZ_KB = '__FAIRY_FX_GZ_KB__';
    const SETTINGS_KEY = 'dsh-fairy-settings';
    // One-time marker for the old first-paint default (`standard`) that the
    // browser mirror kept after the Host moved the default to full width.
    // Explicit host settings still win, and a later choice of standard sticks.
    const WIDTH_DEFAULT_MIGRATION_KEY = 'dsh-fairy-width-default-v2';
    // hiddenPlugins is persisted by label, but the host GUI ships both zh and
    // en labels. Map the two fixed headings onto stable ids so a locale switch
    // cannot strand an unremovable ghost key (e.g. 「更多」 while GUI shows More).
    const FIXED_LABEL_KEYS = {
      '插件': '__plugins__', 'Plugins': '__plugins__', 'Plugin': '__plugins__',
      '更多': '__more__', 'More': '__more__',
    };
    // Own properties only: a plugin legitimately named `toString` or
    // `constructor` must not resolve to an inherited Object.prototype value.
    const fixedLabelKey = (label) => (Object.hasOwn(FIXED_LABEL_KEYS, label) ? FIXED_LABEL_KEYS[label] : undefined);
    const pluginKey = (label) => fixedLabelKey(label) || label;
    // Old builds wrote raw labels (incl. zh ones) into hiddenPlugins. Once
    // normalized, such a stale zh key pops up as a ghost toggle in an en GUI.
    // Drop raw fixed-label keys on load; stable `__*` keys are kept.
    const sanitizeHidden = (arr) => Array.isArray(arr)
      ? arr.filter((v) => typeof v === 'string' && !Object.hasOwn(FIXED_LABEL_KEYS, v)) : [];
    // R3: brand subtitle, hero copy, composer placeholder and footer label are
    // code constants now. Their old setting keys are ignored: not part of these
    // defaults, never read by the UI, and rejected by the host settings spec.
    const readFairySettings = () => {
      try {
        const stored = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || '{}') || {};
        const parsed = { ...DEFAULT_SETTINGS, ...stored };
        // Drop legacy raw-label keys (e.g. 「更多」) that would otherwise
        // become ghost toggles once labels are normalized to stable ids.
        parsed.hiddenPlugins = sanitizeHidden(parsed.hiddenPlugins);
        try {
          if (!window.localStorage.getItem(WIDTH_DEFAULT_MIGRATION_KEY)) {
            let marked = true;
            if (parsed.chatWidth === 'standard') {
              parsed.chatWidth = DEFAULT_SETTINGS.chatWidth;
              try {
                // Persist the upgraded mirror before marking it done: otherwise
                // the next boot would read the old value again.
                window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(parsed));
              } catch (error) { marked = false; }
            }
            if (marked) window.localStorage.setItem(WIDTH_DEFAULT_MIGRATION_KEY, '1');
          }
        } catch (error) { /* storage disabled: the seeded default still applies */ }
        // A hand-edited or damaged mirror must not leave the width on an enum
        // value that renders as the wrong preset; fall back to the real default.
        if (!['full', 'standard', 'wide', 'custom'].includes(parsed.chatWidth)) {
          parsed.chatWidth = DEFAULT_SETTINGS.chatWidth;
        } else if (parsed.chatWidth === 'custom') {
          const pxValue = Number(parsed.chatWidthPx);
          if (!Number.isFinite(pxValue) || pxValue <= 0) parsed.chatWidth = DEFAULT_SETTINGS.chatWidth;
        }
        return parsed;
      } catch (error) {
        return { ...DEFAULT_SETTINGS };
      }
    };
    // The head script carries the host's current settings snapshot, so the
    // first frame already uses the cross-device values and no hydration fetch
    // sits in the startup chain. Older hosts omit the seed: the background
    // GET below still reconciles localStorage exactly as before.
    const readHostSettingsSeed = () => {
      try {
        const seed = window.__fairySettingsSeed;
        if (!seed || typeof seed !== 'object' || Array.isArray(seed)) return null;
        return seed;
      } catch (error) { return null; }
    };
    const hostSettingsSeed = readHostSettingsSeed();
    const seedFairySettings = (base, seed) => {
      if (!seed) return base;
      const merged = { ...base };
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (!Object.hasOwn(seed, key)) continue;
        merged[key] = key === 'hiddenPlugins' ? sanitizeHidden(seed[key]) : seed[key];
      }
      // Valid Host settings outside the first-paint defaults: without these
      // a cleared browser (or a new device) lost the custom pixel width and
      // silently rendered standard 880 while the card still said custom.
      for (const key of ['chatWidthPx', 'passiveSessionOpen']) {
        if (Object.hasOwn(seed, key)) merged[key] = seed[key];
      }
      return merged;
    };
    let fairySettings = seedFairySettings(readFairySettings(), hostSettingsSeed);
    if (hostSettingsSeed) {
      try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(fairySettings)); } catch (error) { /* ignore */ }
      try { delete window.__fairySettingsSeed; } catch (error) { /* ignore */ }
    }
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
    let hostWriteRequest = null;
    let hostHydrateRequest = null;
    let settingsWriteVersion = 0;
    let settingsOwner = null;
    let pendingHostPatch = {};
    const publishHostSync = () => {
      if (settingsOwner?.active === false) return;
      try { window.dispatchEvent(new Event('fairy-host-sync')); } catch (error) { /* ignore */ }
    };
    const sameSetting = (left, right) => Object.is(left, right)
      || (Array.isArray(left) && Array.isArray(right) && left.length === right.length
        && left.every((value, index) => value === right[index]));
    const mergeHostSettings = (remote) => {
      if (!remote || typeof remote !== 'object') return;
      const merged = { ...fairySettings };
      let changed = false;
      for (const [key, value] of Object.entries(remote)) {
        if (dirtyKeys.has(key)) continue;
        const next = key === 'hiddenPlugins' ? sanitizeHidden(value) : value;
        if (sameSetting(merged[key], next)) continue;
        merged[key] = next;
        changed = true;
      }
      if (!changed) return;
      fairySettings = merged;
      try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(fairySettings)); } catch (error) { /* ignore */ }
      applyFairySettings(fairySettings);
      try { window.dispatchEvent(new Event('fairy-settings-change')); } catch (error) { /* ignore */ }
    };
    const flushHostPatch = () => {
      if (hostWriteTimer) window.clearTimeout(hostWriteTimer);
      hostWriteTimer = 0;
      // The host applies patches in arrival order. Keep one request in flight
      // so a slow earlier toggle cannot land after the user's latest choice.
      if (hostWriteRequest) return hostWriteRequest.then((ok) => ok ? flushHostPatch() : false);
      const body = pendingHostPatch;
      pendingHostPatch = {};
      const keys = Object.keys(body);
      if (!keys.length) return Promise.resolve(true);
      hostSyncState = 'saving';
      publishHostSync();
      let saved = false;
      hostWriteRequest = Promise.resolve()
        .then(() => window.fetch(SETTINGS_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          keepalive: true,
          body: JSON.stringify(body),
        }))
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          if (!data || !data.settings) throw new Error('settings save failed');
          for (const key of keys) {
            if (!Object.hasOwn(pendingHostPatch, key) && sameSetting(fairySettings[key], body[key])) dirtyKeys.delete(key);
          }
          saved = true;
          hostSyncState = dirtyKeys.size ? 'saving' : 'synced';
          publishHostSync();
          return true;
        })
        .catch(() => {
          // Retry the complete unsaved patch on the next edit. A newer value
          // wins when the same key changed while this request was in flight.
          pendingHostPatch = { ...body, ...pendingHostPatch };
          hostSyncState = 'local';
          publishHostSync();
          return false;
        })
        .finally(() => {
          hostWriteRequest = null;
          if (saved && settingsOwner?.active !== false && Object.keys(pendingHostPatch).length && !hostWriteTimer) {
            hostWriteTimer = window.setTimeout(flushHostPatch, 250);
          }
        });
      return hostWriteRequest;
    };
    const queueHostPatch = (patch) => {
      settingsWriteVersion += 1;
      for (const key of Object.keys(patch)) dirtyKeys.add(key);
      pendingHostPatch = { ...pendingHostPatch, ...patch };
      if (hostWriteTimer || hostWriteRequest) return;
      hostWriteTimer = window.setTimeout(flushHostPatch, 250);
    };
    const hydrateSettingsFromHost = () => {
      if (hostHydrateRequest) return hostHydrateRequest;
      const version = settingsWriteVersion;
      const owner = settingsOwner;
      hostHydrateRequest = Promise.resolve()
        .then(() => window.fetch(SETTINGS_ENDPOINT, { credentials: 'same-origin', cache: 'no-store' }))
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          if (owner && (!owner.active || settingsOwner !== owner)) return;
          if (!data || !data.settings) throw new Error('settings load failed');
          // A GET started before a local write may finish after its POST. Even
          // acknowledged keys must not be replaced by that older snapshot.
          if (version === settingsWriteVersion) mergeHostSettings(data.settings);
          hostSyncState = hostWriteRequest || hostWriteTimer ? 'saving' : dirtyKeys.size ? 'local' : 'synced';
          publishHostSync();
        })
        .catch(() => {
          if (owner && (!owner.active || settingsOwner !== owner)) return;
          hostSyncState = hostWriteRequest || hostWriteTimer ? 'saving' : 'local';
          publishHostSync();
        })
        .finally(() => { hostHydrateRequest = null; });
      return hostHydrateRequest;
    };
    const installSettingsSync = (ctx) => {
      const owner = { active: true };
      settingsOwner = owner;
      ctx.effect(() => () => {
        owner.active = false;
        if (settingsOwner !== owner) return;
        // Finish accepted edits with keepalive, without leaving a timer or
        // publishing late hydration into the next plugin generation.
        void flushHostPatch();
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
    const PANEL_ROWS = `${hostSelector('wtg9ga_panelRow')}, ${hostSelector('wtg9ga_panelTitle')}`;
    const panelLabel = (el) => {
      const aria = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (aria) return aria;
      return (el.textContent || '').replace(/\s+/g, ' ').trim();
    };
    const fixedLabelSet = new Set(['插件', 'Plugins', 'Plugin', '更多', 'More']);
    const panelRows = () => [...document.querySelectorAll(PANEL_ROWS)];
    const panelLabels = () => [...new Set(panelRows().map(panelLabel).filter(Boolean))];
    const isFixedLabel = (label) => fixedLabelSet.has(label);
    const applyPluginVisibilityRows = (rows) => {
      const hidden = readHidden();
      rows.forEach((row) => {
        const label = panelLabel(row);
        const value = hidden.has(pluginKey(label)) ? '1' : '0';
        setAttrIf(row, 'data-fairy-plugin-hidden', value);
        if (hasHostClass(row, 'wtg9ga_panelTitle')) {
          const entry = row.closest(hostSelector('wtg9ga_panelEntry'));
          if (entry) {
            setAttrIf(entry, 'data-fairy-plugin-hidden', value);
            // A real plugin entry always carries the native unpin control;
            // the 「Plugins」 group heading does not. Do NOT key off the
            // `sidebar.panellist` slot — every plugin glyph uses that slot,
            // which used to mark all seven entries as fixed and hijack clicks.
            const isGroupHeading = !entry.querySelector(hostSelector('wtg9ga_panelUnpin'))
              && !entry.querySelector('[aria-haspopup="menu"]');
            if (isGroupHeading || isFixedLabel(label)) setAttrIf(entry, 'data-fairy-plugin-fixed', '1');
            else entry.removeAttribute('data-fairy-plugin-fixed');
          }
        }
      });
    };
    const applyPluginVisibility = () => applyPluginVisibilityRows(panelRows());
    const applyFairySettings = (settings) => {
      setAttrIf(ROOT, 'data-fairy-eye', settings.eye ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-wave', settings.wave ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-grain', settings.grain ? 'on' : 'off');
      setAttrIf(ROOT, 'data-fairy-grid', settings.grid === false ? 'off' : 'on');
      setAttrIf(ROOT, 'data-fairy-composer-width', settings.composerWidth === 'full' ? 'full' : 'match');
      const hiddenKey = JSON.stringify(sanitizeHidden(settings.hiddenPlugins).map(pluginKey).sort());
      if (hiddenKey !== appliedHiddenKey) { appliedHiddenKey = hiddenKey; applyPluginVisibility(); }
    };
    const writeFairySettings = (patch, options = {}) => {
      const changes = Object.fromEntries(Object.entries(patch).filter(([key, value]) =>
        !sameSetting(fairySettings[key], value) || dirtyKeys.has(key)));
      if (!Object.keys(changes).length) return fairySettings;
      fairySettings = { ...fairySettings, ...changes };
      try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(fairySettings)); } catch (error) { /* ignore */ }
      applyFairySettings(fairySettings);
      if (options.persist !== false) queueHostPatch(changes);
      try { window.dispatchEvent(new Event('fairy-settings-change')); } catch (error) { /* ignore */ }
      return fairySettings;
    };

    // Subscription balance lives in the sidebar footer. The host reports which
    // providers have a credential (`GET /fairy-skin/balance`, no query) and the
    // browser only sees derived numbers. Nothing is persisted: when both keys
    // are configured one button flips opencodego ↔ DeepSeek, a single provider
    // is shown fixed, and no credential means the button is not rendered.
    const BALANCE_ORDER = ['opencodego', 'deepseek'];
    const BALANCE_NAME = { opencodego: 'GO', deepseek: 'DS' };

    function balanceGlyph() {
      return h('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
        h('circle', { cx: 8, cy: 8, r: 5.6 }),
        h('path', { d: 'M5.4 8h5.2M8 5.4v5.2' }));
    }

    const moneyText = (entry) => {
      const symbol = entry.currency === 'CNY' ? '¥' : entry.currency === 'USD' ? '$' : '';
      return symbol + Number(entry.total || 0).toFixed(2);
    };

    function balanceText(provider, value) {
      if (!value) return '—';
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

    function FairyBalanceAction() {
      // `providers` is null while the availability list is in flight, then it
      // holds the ordered available ids. An empty list renders nothing at all,
      // so an unconfigured account never flashes a dead button.
      const [providers, setProviders] = React.useState(null);
      const [provider, setProvider] = React.useState(null);
      const [value, setValue] = React.useState(null);
      const [loading, setLoading] = React.useState(false);
      const [failed, setFailed] = React.useState(false);
      React.useEffect(() => {
        let live = true;
        window.fetch('/fairy-skin/balance', { credentials: 'same-origin', cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : null))
          .then((data) => {
            if (!live) return;
            const listed = data && data.ok === true && Array.isArray(data.providers) ? data.providers : [];
            const usable = BALANCE_ORDER.filter((id) => listed.some(
              (entry) => entry && entry.id === id && entry.available === true,
            ));
            setProviders(usable);
            setProvider((current) => (current && usable.includes(current) ? current : usable[0] || null));
          })
          .catch(() => { if (live) { setProviders([]); setProvider(null); } });
        return () => { live = false; };
      }, []);
      React.useEffect(() => {
        if (!provider) { setValue(null); setLoading(false); setFailed(false); return undefined; }
        let live = true;
        setLoading(true);
        setFailed(false);
        window.fetch('/fairy-skin/balance?provider=' + encodeURIComponent(provider), {
          credentials: 'same-origin', cache: 'no-store',
        })
          .then((response) => (response.ok ? response.json() : null))
          .then((data) => {
            if (!live) return;
            // On failure the previous value stays in memory, but the button
            // paints the explicit failure mark — never the loading ellipsis.
            if (data && data.ok === true) setValue(data.value);
            else setFailed(true);
            setLoading(false);
          })
          .catch(() => { if (live) { setFailed(true); setLoading(false); } });
        return () => { live = false; };
      }, [provider]);
      if (!providers || !providers.length || !provider) return null;
      const switchable = providers.length > 1;
      const next = () => {
        if (!switchable) return;
        const index = providers.indexOf(provider);
        setLoading(true);
        setFailed(false);
        setProvider(providers[(index + 1) % providers.length]);
      };
      return h('button', {
        type: 'button',
        className: 'fairy-balance-action',
        'data-provider': provider,
        'data-fixed': switchable ? undefined : 'true',
        onClick: next,
      },
        balanceGlyph(),
        h('span', { className: 'fairy-balance-name' }, BALANCE_NAME[provider] || provider),
        h('span', { className: 'fairy-balance-value' },
          failed ? '—' : (loading || !value) ? '···' : balanceText(provider, value)));
    }

    function FairyFooterBalanceAction() {
      return h('div', { className: 'fairy-footer-stack' }, h(FairyBalanceAction));
    }

    // One shared 16px glyph for the two sidebar panel entries. `kind` selects
    // the path set; a component per entry duplicated the same <span>/<svg>
    // wrapper and let the two icons drift apart.
    const FAIRY_NAV_ICON_SHAPES = {
      sessions: [
        ['rect', { x: 2.2, y: 2.6, width: 5, height: 5, rx: 1 }],
        ['rect', { x: 8.8, y: 2.6, width: 5, height: 5, rx: 1 }],
        ['rect', { x: 2.2, y: 9, width: 5, height: 4.4, rx: 1 }],
        ['rect', { x: 8.8, y: 9, width: 5, height: 4.4, rx: 1 }],
      ],
      todos: [
        ['path', { d: 'M3 4.5h1.6M3 8h1.6M3 11.5h1.6' }],
        ['path', { d: 'M6.6 4.5h6.4M6.6 8h6.4M6.6 11.5h4.2' }],
      ],
      map: [
        ['path', { d: 'M2.5 4.4 6 2.7l4 1.7 3.5-1.7v9.2L10 13.6l-4-1.7-3.5 1.7z' }],
        ['path', { d: 'M6 2.7v9.2M10 4.4v9.2' }],
      ],
    };

    function FairyNavIcon({ kind, size } = {}) {
      const px = Number(size) || 16;
      const shapes = FAIRY_NAV_ICON_SHAPES[kind] || FAIRY_NAV_ICON_SHAPES.sessions;
      return h('span', { className: 'fairy-sm-navIcon', 'aria-hidden': 'true' },
        h('svg', {
          viewBox: '0 0 16 16', width: px, height: px, fill: 'none',
          stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        },
          ...shapes.map(([tag, attrs], index) => h(tag, { key: index, ...attrs }))));
    }

    // The session/workspace manager used to be anchored to a footer button and
    // rendered as a floating dialog. It now lives in DSH's `main` slot as a
    // standalone page selected from the global sidebar panel list, so opening
    // it never covers the conversation and its filters survive navigation.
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
      // The loader resolves after assigning the factory's exports. Its promise
      // is the completion signal; polling cannot recover a failed asset load.
      const [Page, setPage] = React.useState(() => window.__fairySessionManager?.SessionManagerPage || null);
      const [failed, setFailed] = React.useState(false);
      const [attempt, setAttempt] = React.useState(0);
      React.useEffect(() => {
        if (Page) return undefined;
        let alive = true;
        Promise.resolve().then(() => window.__fairyEnsureSessionManager?.()).then(() => {
          if (!alive) return;
          const next = window.__fairySessionManager?.SessionManagerPage;
          if (typeof next === 'function') setPage(() => next);
          else setFailed(true);
        }).catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
      }, [Page, attempt]);
      if (typeof Page !== 'function') {
        return h('div', { className: 'sm-page ' + (failed ? 'sm-pageError' : 'sm-pageLoading') },
          h('div', { className: 'sm-workspaceNotice', role: 'status' }, failed ? '会话与工作区加载失败' : '正在加载会话与工作区…'),
          failed ? h('button', {
            type: 'button', className: 'fairy-set-toggle',
            onClick: () => { setFailed(false); setAttempt((value) => value + 1); },
          }, '重试') : null);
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
        const root = document.querySelector(hostSelector('wtg9ga_root')) || document.body;
        const observer = new MutationObserver((records) => {
          // Only records touching the plugin rows can change their labels;
          // skip body/sidebar churn (streaming, toasts, rows, scroll) instead
          // of rescanning every panel row in the document.
          const touchesRows = (node) => {
            if (!node || node.nodeType !== 1) return false;
            return Boolean(node.matches?.(PANEL_ROWS) || node.closest?.(PANEL_ROWS) || node.querySelector?.(PANEL_ROWS));
          };
          const relevant = records.some((record) => {
            if (touchesRows(record.target)) return true;
            for (const node of record.addedNodes) if (touchesRows(node)) return true;
            for (const node of record.removedNodes) if (touchesRows(node)) return true;
            return false;
          });
          if (!relevant) return;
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

    // The one master switch. Enabled, it is the first row of the Fairy
    // settings card; disabled, the host loads no Fairy stylesheet, so the very
    // same component paints itself with inline styles from the native settings
    // section and is the only way back on. One write, then one reload.
    function FairyMasterSwitch(props) {
      // Only the settings card passes enabled=true; the disabled shell mounts
      // this component directly, so "no props" is the off state.
      const enabled = !!(props && props.enabled === true);
      const standalone = enabled ? !!(props && props.standalone) : true;
      const [busy, setBusy] = React.useState(false);
      const [failed, setFailed] = React.useState(false);
      const flip = async () => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        writeFairySettings({ enabled: !enabled });
        // Wait for the host to commit before requesting head assets for the
        // new state; a fixed delay alone loses slow or queued writes on reload.
        if (!await flushHostPatch()) { setFailed(true); setBusy(false); return; }
        window.setTimeout(() => { try { window.location.reload(); } catch (error) { /* ignore */ } }, 400);
      };
      const copy = h('div', {
        className: 'fairy-set-copy',
        style: standalone
          ? { display: 'flex', flex: '1 1 200px', flexDirection: 'column', gap: '3px', minWidth: 0 }
          : undefined,
      },
        h('b', { style: standalone ? { fontSize: '15px', fontWeight: 600 } : undefined }, 'Fairy'),
        h('span', { style: standalone ? { fontSize: '12px', lineHeight: 1.5, opacity: .75 } : undefined },
          '关闭后所有设备回到原生界面'));
      const control = h('button', {
        type: 'button',
        className: 'fairy-set-toggle',
        'data-on': enabled ? 'true' : 'false',
        'data-fairy-master': enabled ? 'on' : 'off',
        disabled: busy,
        // Inline styles are required when off: early.css is not injected then.
        style: standalone ? {
          minWidth: '52px', height: '28px', padding: '0 12px', cursor: busy ? 'default' : 'pointer',
          border: '1px solid rgba(90,208,255,.5)', borderRadius: '8px',
          background: 'rgba(90,208,255,.14)', color: 'inherit', font: 'inherit',
        } : undefined,
        onClick: flip,
      }, enabled ? '开' : '关');
      return h('div', {
        className: 'fairy-set-row fairy-master-switch',
        'data-enabled': enabled ? 'true' : 'false',
        style: standalone ? { display: 'flex', alignItems: 'center', gap: '12px', padding: '14px 16px' } : undefined,
      }, copy, control, failed ? h('span', { role: 'status' }, '保存失败，请重试') : null);
    }

    // The host can keep retained/embedded composers mounted at the same time.
    // `querySelector` therefore does not identify the composer the user is
    // actually looking at: a hidden subagent card used to win, leaving the main
    // conversation on the stock composer. Pick a rendered card, prefer the
    // active session, and keep sidebar/embedded cards as the last fallback.
    // One values/heartbeat pass resolves the visible composer once: the same
    // pass asks for it through activeSessionId, visibleSessionId, timer bar and
    // surface sync. Each raw probe scans the document and forces layout, so a
    // pass-scoped cache removes five redundant scans without caching across
    // event handlers (where the visible card may have changed).
    let cardPassToken = 0;
    let cardPassFor = -1;
    let cardPassValue = null;
    let cardPassActive = false;
    // Last card resolved outside a pass. Callers such as visibleSessionId and
    // the optimizer used to re-measure every composer card on each call; a
    // connected, marked card is stable until a structural change clears this.
    let composerCardCache = null;
    const invalidateComposerCard = () => { composerCardCache = null; };
    const beginCardPass = () => { cardPassToken += 1; cardPassActive = true; };
    const endCardPass = () => { cardPassActive = false; cardPassFor = -1; cardPassValue = null; };
    const findComposerCard = () => {
      const rendered = (node) => {
        if (!node.isConnected || node.closest('[hidden]')) return false;
        // One layout read: a zero rect already covers display:none and
        // unrendered boxes, so getClientRects() + getBoundingClientRect() no
        // longer force two reflows per candidate.
        const rect = node.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) return false;
        const style = getComputedStyle(node);
        // The boot gate hides the composer with `visibility: hidden` until the
        // skin has decorated it. Treat that one state as renderable, otherwise
        // the probe rejects every card, decoration never runs, and the marker
        // that opens the gate is never written — the composer stays stock.
        const bootGated = typeof node.hasAttribute === 'function'
          && node.hasAttribute('data-composer-card') && !ROOT.hasAttribute('data-fairy-ready');
        if (style.display === 'none' || style.visibility === 'collapse'
          || (style.visibility === 'hidden' && !bootGated)) return false;
        return rect.bottom > 0 && rect.right > 0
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
        && card.closest(`${hostSelector('mP3x-q_mainPanel')}, [data-composer-seat]`));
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
    const passComposerCard = () => {
      // Event handlers outside a values/heartbeat pass reuse the cached card
      // while it is still connected and marked; structural changes invalidate
      // it. The pass itself still resolves fresh once per pass (geometry probe).
      if (!cardPassActive) {
        if (composerCardCache && composerCardCache.isConnected
          && typeof composerCardCache.hasAttribute === 'function'
          && composerCardCache.hasAttribute('data-composer-card')) return composerCardCache;
        const card = findComposerCard();
        composerCardCache = card;
        return card;
      }
      if (cardPassFor === cardPassToken && cardPassValue?.isConnected) return cardPassValue;
      const card = findComposerCard();
      cardPassFor = cardPassToken;
      cardPassValue = card;
      composerCardCache = card;
      return card;
    };
    // Shared by Settings, the optimizer and composer value sync. The DOM is
    // authoritative for the visible conversation; callers that need a service
    // fallback layer it on top of this id.
    const findVisibleConversationId = () => {
      const card = passComposerCard();
      // If the selected primary card has no session (new-chat hero), do not
      // borrow a visible subagent/embedded session id from elsewhere in the DOM.
      return card?.closest('[data-conversation-session]')?.getAttribute('data-conversation-session') || '';
    };
    // The service-side answer to the same question, for callers outside the
    // DOM's reach (home board, settings, passive opens). Prefer a named
    // Session; a blank one is still main-view and is returned when it is all
    // there is, because its log has nothing to acknowledge either way.
    const fairyMainViewSessionId = () => {
      try {
        const sessions = fairyCtx && typeof fairyCtx.get === 'function' ? fairyCtx.get('sessions') : null;
        const list = sessions?.list?.getSnapshot?.() || null;
        const rows = Object.values((list && list.byId) || {});
        const main = rows.find((row) => row && row.blank !== true && (row.retainedBy?.mainView || 0) > 0)
          || rows.find((row) => row && (row.retainedBy?.mainView || 0) > 0);
        return main?.id;
      } catch (error) {
        return undefined;
      }
    };
    const readCurrentModel = (dirs, sessionId) => {
      try {
        if (!dirs || !sessionId || typeof dirs.directoryFor !== 'function') return null;
        const current = dirs.directoryFor(sessionId)?.store?.getSnapshot?.()?.current;
        if (!current || typeof current.provider !== 'string' || typeof current.model !== 'string') return null;
        return { provider: current.provider, model: current.model };
      } catch (error) { return null; }
    };
    const optimizeRowLiveModel = () => readCurrentModel(fairyCtx?.get?.('modelDirectories'), findVisibleConversationId());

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
            const sid = findVisibleConversationId();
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
        // Clearing a key only needs the provider: validating the advanced
        // fields first made the clear button unusable while one was invalid.
        if (!clear) {
          if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 60000) {
            setNote('超时必须是 1000–60000 毫秒'); return;
          }
          if (!Number.isInteger(qps) || qps < 1 || qps > 20) {
            setNote('QPS 必须是 1–20 的整数'); return;
          }
          if (amapKey && (amapKey.length < 8 || amapKey.length > 200)) {
            setNote('高德 Key 长度应为 8–200'); return;
          }
          if (tencentKey && (tencentKey.length < 8 || tencentKey.length > 200)) {
            setNote('腾讯 Key 长度应为 8–200'); return;
          }
        }
        setBusy(true); setNote('');
        try {
          // Clear only the provider that is actually selected: the old button
          // always sent clearAmapKey, so a Tencent key could never be removed.
          const body = clear
            ? { provider, [provider === 'tencent' ? 'clearTencentKey' : 'clearAmapKey']: true }
            : {
              provider, timeoutMs: timeout, maxQps: qps,
              ...(amapKey ? { amapKey } : {}), ...(tencentKey ? { tencentKey } : {}),
            };
          const response = await window.fetch('/fairy-skin/map-config', {
            method: 'POST', credentials: 'same-origin', cache: 'no-store',
            headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || '地图配置保存失败');
          applyView(data);
          setAmapKey('');
          setTencentKey('');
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
      const [fxPkg, setFxPkg] = React.useState(() => ROOT.getAttribute('data-fairy-fx-pkg') || 'off');
      React.useEffect(() => {
        const onFx = () => setFxPkg(ROOT.getAttribute('data-fairy-fx-pkg') || 'off');
        window.addEventListener('fairy-fx-status', onFx);
        onFx();
        return () => window.removeEventListener('fairy-fx-status', onFx);
      }, []);
      const update = (patch) => setState(writeFairySettings(patch));
      // The card mirrors the live store instead of its own snapshot: a host
      // hydrate that lands after this pane opened must update the visible
      // toggles, and a failed host write has to be visible, not implied.
      React.useEffect(() => {
        const refresh = () => { setState(fairySettings); setSync(hostSyncState); };
        window.addEventListener('fairy-settings-change', refresh);
        window.addEventListener('fairy-host-sync', refresh);
        refresh();
        return () => {
          window.removeEventListener('fairy-settings-change', refresh);
          window.removeEventListener('fairy-host-sync', refresh);
        };
      }, []);
      // One segmented button for both kinds of choice: a single setting key,
      // or a computed value that writes several keys at once (backdrop).
      const segment = (value, label, on, onClick) => h('button', {
        type: 'button',
        className: 'fairy-set-seg-btn',
        'data-on': on ? 'true' : 'false',
        onClick,
      }, label);
      const settingSegment = (key, value, label) => segment(value, label,
        (state[key] || (key === 'chatWidth' ? DEFAULT_SETTINGS.chatWidth : '')) === value,
        () => update({ [key]: value }));
      const toggle = (key) => h('button', {
        type: 'button',
        className: 'fairy-set-toggle',
        'data-on': state[key] ? 'true' : 'false',
        onClick: () => update({ [key]: !state[key] }),
      }, state[key] ? '开' : '关');
      // One page, most-used first. A tab bar forced a click before every
      // setting family and each pane held only 3-5 rows, so the section
      // order now mirrors how often each group is touched: effects, layout,
      // home, optimize, map, plugins.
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
      const backdropBtn = (value, label) => segment(value, label, backdrop === value, () => setBackdrop(value));
      const fxLabel = fxPkg === 'ready' ? '已加载 · 运行中'
        : fxPkg === 'loading' ? '按需加载中…'
          : fxPkg === 'error' ? '加载失败'
            : '未加载';
      return h('div', { className: 'fairy-settings' },
        h('div', { className: 'fairy-set-head' },
          h('span', { className: 'fairy-set-title' }, 'Fairy 设置'),
          h('span', { className: 'fairy-set-ver' }, 'v' + FAIRY_VERSION + ' · client')),
        h(FairyMasterSwitch, { enabled: true }),
        section('fx', '特效', '最常用', [
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '特效档位'),
              h('span', null, '低特效只保留静态界面，打开更快、更省电；高特效按需下载专属特效包，开启眼徽追踪、光环、粒子、指针光场、卡片倾斜与发送反馈。')),
            h('div', { className: 'fairy-set-seg' },
              settingSegment('motion', 'auto', '自动'), settingSegment('motion', 'full', '高特效'), settingSegment('motion', 'low', '低特效'))),
          h('div', { className: 'fairy-set-row fairy-fx-pack' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '高特效包 · 按需下载'),
              h('span', null, '独立特效样式与交互运行时（合计约 ' + FAIRY_FX_GZ_KB + ' KB gzip）；只在启动完成且实际处于高特效档时下载启用，切回低特效即卸载，低特效访问不请求。')),
            h('span', { className: 'fairy-fx-pack-state', 'data-state': fxPkg, role: 'status' }, fxLabel),
            fxPkg === 'ready'
              ? h('button', {
                type: 'button', className: 'fairy-set-preview',
                onClick: () => { try { window.__fairyHighFx?.preview?.(); } catch (error) { /* ignore */ } },
              }, '预览')
              : fxPkg === 'error'
                ? h('button', {
                  type: 'button', className: 'fairy-set-preview',
                  onClick: () => { try { window.__fairyRetryFx?.(); } catch (error) { /* ignore */ } },
                }, '重试')
                : null),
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
                ? '当前为自定义宽度（拖动对话区左右边缘调整；双击边缘恢复铺满）。'
                : '默认铺满可用宽度；也可选择标准 880 / 宽 1080，或拖动对话区左右边缘微调。')),
            h('div', { className: 'fairy-set-seg' },
              settingSegment('chatWidth', 'full', '满宽'), settingSegment('chatWidth', 'standard', '标准'), settingSegment('chatWidth', 'wide', '宽'))),
          h('div', { className: 'fairy-set-row' },
            h('div', { className: 'fairy-set-copy' },
              h('b', null, '输入框宽度'),
              h('span', null, state.composerWidth === 'full'
                ? '输入框左右占满对话区域，不留缝隙。'
                : '默认与对话区同宽，左右边缘对齐。')),
            h('div', { className: 'fairy-set-seg' },
              settingSegment('composerWidth', 'match', '同宽'), settingSegment('composerWidth', 'full', '占满'))),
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
            h('span', { className: 'fairy-set-sect-hint' }, '显隐')),
          h('div', { className: 'fairy-set-details-body' },
            h(FairyPluginVisibility, { state, update }))),
        h('div', { className: 'fairy-set-foot' },
          h('button', {
            type: 'button',
            className: 'fairy-set-reset',
            title: '只重置皮肤与布局；首页待办、地图 Key 与飞书连接不受影响',
            onClick: () => setState(writeFairySettings({ ...DEFAULT_SETTINGS })),
          }, '恢复默认'),
          h('span', null, sync === 'synced'
            ? '设置保存在本机 DSH，换浏览器或设备同样生效。'
            : sync === 'saving'
              ? '正在写入本机 DSH…'
              : sync === 'local'
                ? '本机 DSH 暂时不可达，设置暂存在本浏览器。'
                : '正在读取本机 DSH 设置…')));
    }

    const EYE_SVG = `<!-- SPDX-License-Identifier: Apache-2.0 Adapted from Fairy-DSH, Copyright 2026 Chengzhibense. Source commit d639887a386b0de6fef2e61c97dc268631854591: mascot-geometry.js / mascot-eye-svg.js (see ../NOTICE). MODIFIED for pi-fairy-animation: standalone SVG, padded canvas, named offline animation anchors, white outer halo in both themes, separate contrast edge; browser effects, states, scanlines and glitch clones removed. Generated PNGs and vector previews inherit this attribution; see ../NOTICE. --> <svg class="fairy-eye-svg" xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-1 -1 162 162"> <defs> <linearGradient id="outer-gradient" x1=".2" y1="0" x2=".8" y2="1"> <stop stop-color="#3145d6"/> <stop offset=".54" stop-color="#2233b2"/> <stop offset="1" stop-color="#2b3cbc"/> </linearGradient> <!-- One static radial field replaces separate halo strokes, avoiding alpha seams. --> <radialGradient id="sclera-halo-gradient" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="56" color-interpolation="linearRGB"> <stop offset=".82" stop-color="#ffffff" stop-opacity="0"/> <stop offset=".864" stop-color="#ffffff" stop-opacity=".22"/> <stop offset=".875" stop-color="#ffffff" stop-opacity=".28"/> <stop offset=".89" stop-color="#ffffff" stop-opacity=".19"/> <stop offset=".91" stop-color="#ffffff" stop-opacity=".11"/> <stop offset=".94" stop-color="#ffffff" stop-opacity=".07"/> <stop offset=".96" stop-color="#ffffff" stop-opacity=".035"/> <stop offset="1" stop-color="#ffffff" stop-opacity="0"/> </radialGradient> <radialGradient id="outer-halo-gradient" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="79" color-interpolation="linearRGB"> <stop offset=".80" stop-color="#ffffff" stop-opacity="0"/> <stop offset=".84" stop-color="#ffffff" stop-opacity=".10"/> <stop offset=".868" stop-color="#ffffff" stop-opacity=".28"/> <stop offset=".90" stop-color="#ffffff" stop-opacity=".18"/> <stop offset=".95" stop-color="#ffffff" stop-opacity=".06"/> <stop offset=".99" stop-color="#ffffff" stop-opacity=".02"/> <stop offset="1" stop-color="#ffffff" stop-opacity="0"/> </radialGradient> <radialGradient id="highlight-halo-gradient" gradientUnits="userSpaceOnUse" cx="98" cy="100.5" r="18" color-interpolation="linearRGB"> <stop offset=".53" stop-color="#f5f8fd" stop-opacity="0"/> <stop offset=".56" stop-color="#f5f8fd" stop-opacity=".16"/> <stop offset=".611" stop-color="#f5f8fd" stop-opacity=".43"/> <stop offset=".72" stop-color="#f5f8fd" stop-opacity=".19"/> <stop offset=".77" stop-color="#f5f8fd" stop-opacity=".12"/> <stop offset=".83" stop-color="#f5f8fd" stop-opacity=".055"/> <stop offset=".89" stop-color="#f5f8fd" stop-opacity=".02"/> <stop offset=".96" stop-color="#f5f8fd" stop-opacity=".004"/> <stop offset="1" stop-color="#f5f8fd" stop-opacity="0"/> </radialGradient> <clipPath id="fairy-lid-cover-clip"><circle cx="80" cy="80" r="56"/></clipPath> </defs> <!-- 79-unit halo within an 81-unit half-canvas: padding with near-original apparent disc size. --> <g id="fairy"> <circle id="outer-halo" cx="80" cy="80" r="79" fill="url(#outer-halo-gradient)"/> <!-- Only this supporting edge changes with theme; white rim and halo stay white. --> <circle id="contrast-edge" cx="80" cy="80" r="68" fill="none" stroke="#dceaff" stroke-width="1.8"/> <circle id="outer-disc" cx="80" cy="80" r="68" fill="url(#outer-gradient)" stroke="#f2fbff" stroke-width="1.2"/> <g id="corners" transform="rotate(0 80 80)" fill="#1f2573"> <circle cx="80" cy="80" r="51.75"/> <rect x="37" y="37" width="86" height="86" rx="2" transform="rotate(3 80 80)"/> </g> <g id="eye-anatomy"><g id="sclera" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="48" fill="#eef0f5"/> <circle id="sclera-halo" cx="80" cy="80" r="56" fill="url(#sclera-halo-gradient)"/> <circle cx="80" cy="80" r="48" fill="none" stroke="#ffffff" stroke-width=".8" stroke-opacity=".16"/> </g> <g id="iris-outer" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="33" fill="#9daee0"/> </g> <g id="iris-blue" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="24.15" fill="#eef0f5"/> <circle cx="80" cy="80" r="23.5" fill="#2f74c9"/> </g> <g id="pupil" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle cx="80" cy="80" r="16.6" fill="none" stroke="#f5f8fd" stroke-width=".1"/> <circle cx="80" cy="80" r="16" fill="#2e2f78"/> </g> <!-- Same phase as blue iris, but painted last (above pupil), as in upstream. --> <g id="highlight" transform="translate(80 80) scale(1) translate(-80 -80)"> <circle id="highlight-halo" cx="98" cy="100.5" r="18" fill="url(#highlight-halo-gradient)"/> <circle id="catchlight-lower-right" cx="98" cy="100.5" r="11" fill="#f5f8fd"/> </g> </g> <g id="fairy-lid-cover" clip-path="url(#fairy-lid-cover-clip)"><path class="fairy-lid-shape" d="M20 60 Q80 90 140 60 V-40 H20 Z" fill="#1f2573"/></g> </g> </svg> `;

    const LOGO_SVG = `<svg class="fairy-logo-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true"><defs><radialGradient id="fairy-logo-blue" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#00103c"/><stop offset="70%" stop-color="#0a2f9e"/><stop offset="79%" stop-color="#0a2f98"/><stop offset="86%" stop-color="#133fa8"/><stop offset="94%" stop-color="#1e55c0"/><stop offset="100%" stop-color="#2f6ac8"/></radialGradient><clipPath id="fairy-logo-core"><circle cx="50" cy="50" r="17.5"/></clipPath></defs><circle cx="50" cy="50" r="50" fill="#f5f5f3"/><circle cx="50" cy="50" r="47" fill="url(#fairy-logo-blue)"/><path d="M50 9 Q60 32 76 25 Q72 40 91 50 Q72 60 76 75 Q60 68 50 91 Q40 68 24 75 Q28 60 9 50 Q28 40 24 25 Q40 32 50 9 Z" fill="#000205"/><circle cx="50" cy="50" r="37" fill="#000205"/><circle cx="50" cy="50" r="27" fill="#f0f0ee"/><circle cx="50" cy="50" r="17.5" fill="#040b16"/><path d="M58.0 53.0 C62.0 53.0 66.0 56.0 66.0 59.5 C66.0 63.0 63.0 66.0 58.0 66.8 C54.0 67.5 50.5 67.0 49.5 66.5 C48.5 63.0 49.0 59.5 50.5 57.5 C52.5 55.0 55.0 53.0 58.0 53.0 Z" fill="#f5f5f2" clip-path="url(#fairy-logo-core)"/></svg>`;

    function Eye(props) {
      return h('div', {
        className: 'fairy-eye ' + (props && props.className ? props.className : ''),
      }, h('div', {
        className: 'fairy-eye-motion',
        dangerouslySetInnerHTML: { __html: EYE_SVG },
      }));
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
