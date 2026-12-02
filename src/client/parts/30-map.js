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
      const timers = new Set();
      const later = (fn, ms) => {
        const id = window.setTimeout(() => { timers.delete(id); fn(); }, ms);
        timers.add(id);
      };
      const decorate = () => {
        for (const canvas of document.querySelectorAll('.maplibregl-map')) {
          const section = canvas.closest('section');
          if (section === null) continue;
          fairyDropCoordinates(section);
          const row = fairyMapControlsRow(section);
          if (row === null) continue;
          if (row.dataset.fairyTiles === '1') continue;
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
      };
      // A fence can mount before its map canvas; retry twice on a bounded
      // schedule instead of polling every 2s for the life of the page.
      const schedule = () => {
        decorate();
        later(decorate, 450);
        later(decorate, 1400);
      };
      document.addEventListener('genui:fence-mounted', schedule);
      schedule();
      return () => {
        document.removeEventListener('genui:fence-mounted', schedule);
        for (const timer of timers) window.clearTimeout(timer);
        timers.clear();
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

