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
    let workspaceViewSynced = '';
    let workspaceViewKnown = '';
    let workspaceViewPending = '';
    // Canonical form (sorted keys) so hydration echo and key reordering never
    // count as a user change.
    const canonicalWorkspaceView = (raw) => {
      try {
        const view = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!view || typeof view !== 'object' || Array.isArray(view)) return '';
        const sort = (value) => {
          if (Array.isArray(value)) return value.map(sort);
          if (value && typeof value === 'object') {
            const out = {};
            for (const key of Object.keys(value).sort()) out[key] = sort(value[key]);
            return out;
          }
          return value;
        };
        return JSON.stringify(sort(view));
      } catch (error) { return ''; }
    };
    const flushWorkspaceView = () => {
      workspaceViewTimer = 0;
      if (workspaceViewBlocked) return;
      const raw = workspaceViewPending;
      workspaceViewPending = '';
      if (!raw) return;
      const canon = canonicalWorkspaceView(raw);
      if (!canon || canon === workspaceViewSynced) return;
      let view;
      try { view = JSON.parse(raw); } catch (error) { return; }
      if (!view || typeof view !== 'object' || Array.isArray(view)) return;
      try {
        window.fetch(WORKSPACE_VIEW_ENDPOINT, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ view }),
        }).then((response) => {
          if (response && (response.status === 404 || response.status === 405)) { workspaceViewBlocked = true; return; }
          if (response && response.ok === false) { workspaceViewKnown = workspaceViewSynced; return; }
          workspaceViewSynced = canon;
        }).catch(() => { workspaceViewKnown = workspaceViewSynced; /* next write retries; host stays authoritative */ });
      } catch (error) { /* fetch unavailable */ }
    };
    const postWorkspaceView = (raw) => {
      if (workspaceViewBlocked || typeof raw !== 'string' || !raw) return;
      const canon = canonicalWorkspaceView(raw);
      if (!canon || canon === workspaceViewKnown) return;
      workspaceViewKnown = canon;
      workspaceViewPending = raw;
      window.clearTimeout(workspaceViewTimer);
      workspaceViewTimer = window.setTimeout(flushWorkspaceView, 500);
    };
    const installWorkspaceViewSync = (track) => {
      let storage = null;
      let value = null;
      try {
        storage = window.localStorage;
        value = storage.getItem(WORKSPACE_VIEW_KEY);
      } catch (error) { storage = null; }
      // The head script marks the view it already seeded from the host. Only a
      // real difference or a host without a stored view needs an initial POST;
      // hydration echoing the seeded value must not write the file again.
      let seedRaw = '';
      try {
        seedRaw = typeof window.__fairyWorkspaceViewSeed === 'string' ? window.__fairyWorkspaceViewSeed : '';
        if (seedRaw) delete window.__fairyWorkspaceViewSeed;
      } catch (error) { seedRaw = ''; }
      const seedCanon = canonicalWorkspaceView(seedRaw);
      if (seedCanon) {
        workspaceViewSynced = seedCanon;
        workspaceViewKnown = seedCanon;
        const initialCanon = canonicalWorkspaceView(value);
        if (initialCanon && initialCanon !== seedCanon) postWorkspaceView(value);
      } else if (value) {
        workspaceViewKnown = '';
        postWorkspaceView(value);
      }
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

    // ── map controls and reader-facing coordinate cleanup ─────────────────
    const FAIRY_MAP_COORD = /^-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,2}\.\d{3,}$/;
    function fairyMapControlsRow(section) {
      for (const div of section.querySelectorAll('div')) {
        const children = [...div.children];
        if (children.length >= 2 && children.every((child) => child.tagName === 'BUTTON')) return div;
      }
      return null;
    }
    function fairyDropCoordinates(section) {
      // The raw "lng,lat" span is left in place: the safety-net CSS rule below
      // hides it, and the sidebar linkage reads it on later clicks.
      // The <details> block listing every route vertex is a debug dump: pure
      // coordinate noise for a reader who asked where to go. Two or more raw
      // coordinate pairs means it is that dump, not prose.
      for (const details of section.querySelectorAll('details')) {
        // Already-hidden dumps stay hidden: skip materialising their text on
        // every settle pass, which was the expensive part of this scan.
        if (details.hidden) continue;
        const pairs = (details.textContent ?? '').match(/-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,2}\.\d{3,}/g);
        // Hide instead of deleting: the node belongs to React's tree and a
        // later re-render must still find it.
        if ((pairs?.length ?? 0) >= 2) details.hidden = true;
      }
    }
    function fairyMapButtonData(button) {
      const spans = [...button.querySelectorAll('span')];
      if (spans.length < 2) return null;
      const text = (spans[spans.length - 1].textContent ?? '').trim();
      if (!FAIRY_MAP_COORD.test(text)) return null;
      const [lng, lat] = text.split(',').map(Number);
      return {
        label: (spans[0].textContent ?? '').trim(),
        description: spans.length > 2 ? (spans[1].textContent ?? '').trim() : '',
        coordinates: [lng, lat],
      };
    }
    /** The locations a rendered conversation map card currently shows. */
    function fairyMapCardData(section) {
      const locations = [];
      for (const button of section.querySelectorAll('ul button')) {
        const data = fairyMapButtonData(button);
        if (!data) continue;
        locations.push({ id: 'card-' + locations.length, ...data });
      }
      if (!locations.length) return null;
      const pressedButton = section.querySelector('ul button[aria-pressed="true"]');
      const pressed = pressedButton ? fairyMapButtonData(pressedButton) : null;
      const selectedIndex = pressed
        ? locations.findIndex((item) => item.coordinates[0] === pressed.coordinates[0]
          && item.coordinates[1] === pressed.coordinates[1])
        : -1;
      return { locations, selectedIndex };
    }
    function installMapNavLinks() {
      let frame = 0;
      let firstRetry = 0;
      let lastRetry = 0;
      const decorate = () => {
        for (const canvas of document.querySelectorAll('.maplibregl-map')) {
          const section = canvas.closest('section');
          if (section === null) continue;
          fairyDropCoordinates(section);
          // Presence is the decoration marker: a card that already carries
          // both controls must not pay the control-row, card-data or per-button
          // scans again on the two settle passes of the same fence burst.
          if (section.querySelector('.fairy-tile-select, .fairy-map-open')) continue;
          const row = fairyMapControlsRow(section);
          if (row === null) continue;
          const select = document.createElement('select');
          select.className = 'fairy-tile-select';
          select.title = '切换底图';
          select.setAttribute('aria-label', '切换底图');
          for (const [key, set] of Object.entries(FAIRY_TILE_SETS)) {
            const option = document.createElement('option');
            option.value = key;
            option.textContent = set.label;
            select.append(option);
          }
          select.value = fairyTileKey();
          select.addEventListener('change', () => fairyApplyTileSet(select.value));
          row.append(select);
          // Hand this card to the right-sidebar map. The button lives beside
          // the tile switch so every map card grows the same controls.
          const cardData = fairyMapCardData(section);
          if (cardData === null) continue;
          const openButton = document.createElement('button');
          openButton.type = 'button';
          openButton.className = 'fairy-map-open';
          openButton.textContent = '侧栏';
          openButton.title = '在右侧栏打开增强地图';
          openButton.setAttribute('aria-label', '在右侧栏打开增强地图');
          openButton.addEventListener('click', () => openFairyMapSidebar(fairyMapCardData(section) || cardData));
          row.append(openButton);
        }
      };
      // A fence can mount before its map canvas. A burst shares one immediate
      // pass and two settle passes instead of scheduling three full scans per
      // fence (including fences that contain no maps).
      const schedule = () => {
        if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; decorate(); });
        if (!firstRetry) firstRetry = window.setTimeout(() => { firstRetry = 0; decorate(); }, 450);
        if (!lastRetry) lastRetry = window.setTimeout(() => { lastRetry = 0; decorate(); }, 1400);
      };
      document.addEventListener('genui:fence-mounted', schedule);
      // GenUI dispatches fence-mounted for every fence it mounts (including
      // maps restored from history), so boot needs no speculative full-document
      // scan; the old unconditional schedule() ran three on every page.
      // Mirror a marker or list selection into the sidebar map. The pressed
      // state is written after the click handler ran, so read it next tick.
      const mirror = (event) => {
        const target = event.target && event.target.closest ? event.target : event.target?.parentElement;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest('[data-fairy-map-surface]')) return;
        // Only a location pick should mirror; the tile select, zoom buttons
        // and the 「侧栏」 button live in the same card.
        if (!target.closest('ul button') && !target.closest('.genui-map-marker')) return;
        // Cheap filters first: :has(.maplibregl-map) ran on every click in the
        // page. The section is only checked for clicks that can be a pick.
        const section = target.closest('section');
        if (!section || !section.querySelectorAll
          || section.querySelectorAll('.maplibregl-map').length === 0) return;
        window.setTimeout(() => {
          const button = section.querySelector('ul button[aria-pressed="true"]');
          const data = button ? fairyMapButtonData(button) : null;
          if (data) window.dispatchEvent(new CustomEvent('fairy:map-focus', { detail: data }));
        }, 0);
      };
      document.addEventListener('click', mirror, true);
      return () => {
        document.removeEventListener('genui:fence-mounted', schedule);
        document.removeEventListener('click', mirror, true);
        window.cancelAnimationFrame(frame);
        window.clearTimeout(firstRetry);
        window.clearTimeout(lastRetry);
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
    // 高德栅格是 GCJ-02，与地图工具的点位/折线使用相同坐标系。
    const FAIRY_TILE_SETS = {
      vector: { label: '高德矢量', attribution: '高德地图', tiles: amapTiles('webrd', 8), maxzoom: 18 },
      satellite: { label: '高德卫星', attribution: '高德卫星影像', tiles: amapTiles('webst', 6), maxzoom: 18 },
    };
    const FAIRY_TILE_STORAGE = 'fairy.tileSet';
    let tileQuerySearch = null;
    let tileQueryPick = null;
    function fairyTileKey() {
      const pick = (value) => (typeof value === 'string' && Object.hasOwn(FAIRY_TILE_SETS, value) ? value : null);
      try {
        const search = window.location.search;
        if (search !== tileQuerySearch) {
          tileQuerySearch = search;
          try { tileQueryPick = pick(new URLSearchParams(search).get('fairy-tile')); } catch (error) { tileQueryPick = null; }
        }
        const fromQuery = tileQueryPick;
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
      const sources = { base: { type: 'raster', tiles: set.tiles, tileSize: 256, maxzoom: set.maxzoom ?? 18, attribution: set.attribution } };
      const layers = [{ id: 'base', type: 'raster', source: 'base' }];
      return { version: 8, sources, layers };
    }
    /** 运行时切底图：genui 的 map 卡片订阅了这份配置，改完会自动重建地图。 */
    let fairyGenuiModule = null;
    function fairyApplyTileSet(key) {
      if (!Object.hasOwn(FAIRY_TILE_SETS, key)) return;
      try { window.localStorage.setItem(FAIRY_TILE_STORAGE, key); } catch (error) { /* private mode */ }
      try { fairyGenuiModule?.setGenuiMapConfig?.({ style: fairyMapStyle() }); } catch (error) { console.warn('[fairy-skin] tile switch failed', error); }
    }

    // ── sidebar map page ──────────────────────────────────────────────────
    // The chat card is a reader: fixed height, one declared set of locations.
    // This page is the working surface: a full-height map, place search,
    // route planning and a basemap switch. It mounts the same MapLibre engine
    // the card uses (window.__GenuiAssets__.maplibre), so markers, route
    // lines and the tile style stay identical to the conversation.
    const FAIRY_MAP_DEFAULT = { center: [104.2, 35.8], zoom: 4 };
    const FAIRY_MAP_MODES = [
      ['driving', '驾车'], ['transit', '公交'], ['walking', '步行'], ['bicycling', '骑行'],
    ];
    // Per-leg colors: the map, the leg rows and the legend read this list in
    // the same order, so one color always means the same segment.
    const FAIRY_ROUTE_COLORS = ['#e8590c', '#2f9e44', '#1971c2', '#9c36b5', '#c2255c', '#0c8599', '#f08c00', '#495057'];
    const fairyRouteColor = (index) => FAIRY_ROUTE_COLORS[index % FAIRY_ROUTE_COLORS.length];
    // The right-sidebar tab type shared by the tab registration (40-apply) and
    // the conversation card's "侧栏" button.
    const FAIRY_MAP_TAB_ID = 'dsh-fairy-skin/map';
    const FAIRY_MAP_TAB_KIND = 'fairy-map';
    let fairySidebarRight = null;
    let fairyMapOpenSeq = 0;
    function openFairyMapSidebar(data) {
      let sidebar = fairySidebarRight;
      if (!sidebar) {
        try { sidebar = fairyCtx?.get?.('sidebarRight') ?? null; } catch (error) { sidebar = null; }
      }
      if (!sidebar || typeof sidebar.openTab !== 'function' || !data) return false;
      try {
        sidebar.openTab(FAIRY_MAP_TAB_KIND, {
          params: { seq: ++fairyMapOpenSeq, locations: data.locations, selected: Number.isInteger(data.selectedIndex) ? data.selectedIndex : -1 },
        });
        return true;
      } catch (error) {
        console.warn('[fairy-skin] sidebar map open failed', error);
        notifyFairy('右侧栏地图打开失败');
        return false;
      }
    }
    // The build serves the patched MapLibre copy from the host (see
    // tools/patches/fairy-map-runtime.js): the vendor asset has no wheel zoom
    // and no scale bar.
    const FAIRY_MAP_ASSET = '/fairy-skin/maplibre.js';
    let fairyMapAssetPromise = null;
    function loadFairyMapAsset() {
      const ready = window.__GenuiAssets__?.maplibre;
      if (ready && typeof ready.mountMap === 'function') return Promise.resolve(ready);
      if (fairyMapAssetPromise) return fairyMapAssetPromise;
      fairyMapAssetPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = FAIRY_MAP_ASSET;
        script.async = true;
        script.onload = () => {
          const api = window.__GenuiAssets__?.maplibre;
          if (api && typeof api.mountMap === 'function') return resolve(api);
          fairyMapAssetPromise = null;
          reject(new Error('地图引擎未注册'));
        };
        script.onerror = () => {
          fairyMapAssetPromise = null;
          script.remove();
          reject(new Error('地图引擎加载失败'));
        };
        document.head.append(script);
      });
      return fairyMapAssetPromise;
    }
    function fairyDistanceText(meters) {
      const value = Number(meters) || 0;
      return value >= 1000 ? (value / 1000).toFixed(1) + ' 公里' : Math.round(value) + ' 米';
    }
    const FAIRY_MAP_RECENT_KEY = 'fairy.map.recent';
    const FAIRY_MAP_SAVED_KEY = 'fairy.map.saved';
    const FAIRY_MAP_MAX_STOPS = 9;
    function fairyMapReadJson(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (error) { return fallback; }
    }
    function fairyMapWriteJson(key, value) {
      try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* private mode */ }
    }
    function fairyClock(minutes) {
      const value = ((Math.round(minutes) % 1440) + 1440) % 1440;
      return String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
    }
    function fairyParseClock(text) {
      const match = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
      return match ? Number(match[1]) * 60 + Number(match[2]) : null;
    }
    function fairyNowClock() {
      const now = new Date();
      return now.getHours() * 60 + now.getMinutes();
    }
    /** Departure clock per gap: an explicit time wins, otherwise chain from the previous arrival. */
    function fairyLegTimes(legs, routeLegs) {
      const times = [];
      let clock = null;
      for (let index = 0; index < legs.length; index += 1) {
        const planned = fairyParseClock(legs[index]?.at);
        if (clock === null) {
          clock = planned ?? fairyNowClock();
        } else if (planned !== null) {
          // An explicit time earlier than the chained arrival means the next
          // day, not a time in the past.
          let next = planned;
          while (next < clock) next += 1440;
          clock = next;
        }
        times.push(clock);
        clock += Math.round((routeLegs?.[index]?.durationS || 0) / 60);
      }
      return times;
    }
    function fairyRouteText(stops, legs, route) {
      const lines = ['# 路线：' + stops.map((stop) => stop.label).join(' → '), ''];
      const times = fairyLegTimes(legs, route?.legs);
      stops.forEach((stop, index) => {
        lines.push(`${index + 1}. ${stop.label}${stop.description ? '（' + stop.description + '）' : ''}`);
        const leg = route?.legs?.[index];
        if (index < stops.length - 1 && leg) {
          const label = (FAIRY_MAP_MODES.find(([key]) => key === (legs[index]?.mode || 'driving')) || ['', ''])[1];
          const depart = times[index] ?? 0;
          lines.push(`   ${label} ${fairyClock(depart)} → ${fairyClock(depart + Math.round(leg.durationS / 60))} · ${fairyDistanceText(leg.distanceM)} · ${Math.max(1, Math.round(leg.durationS / 60))} 分钟`);
        }
      });
      if (route) lines.push('', `合计 ${fairyDistanceText(route.distanceM)} · ${Math.round(route.durationS / 60)} 分钟`);
      return lines.join('\n');
    }
    function fairyRouteGpx(stops, route) {
      const escape = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
      const name = stops.map((stop) => stop.label).join(' → ') || 'Fairy route';
      const points = stops.map((stop) => `  <wpt lat="${stop.coordinates[1]}" lon="${stop.coordinates[0]}"><name>${escape(stop.label)}</name></wpt>`).join('\n');
      const segments = (route?.legs || []).map((leg) => ['   <trkseg>',
        ...(leg.geometry || []).map(([lng, lat]) => `    <trkpt lat="${lat}" lon="${lng}"/>`),
        '   </trkseg>'].join('\n')).join('\n');
      return ['<?xml version="1.0" encoding="UTF-8"?>',
        '<gpx version="1.1" creator="Fairy" xmlns="http://www.topografix.com/GPX/1/1">',
        ` <metadata><name>${escape(name)}</name></metadata>`,
        points,
        ` <trk><name>${escape(name)}</name>`,
        segments,
        ' </trk>',
        '</gpx>',
        ''].join('\n');
    }
    function fairyRouteGeoJson(stops, legs, route) {
      const features = stops.map((stop, index) => ({
        type: 'Feature',
        properties: { kind: 'stop', index: index + 1, label: stop.label },
        geometry: { type: 'Point', coordinates: stop.coordinates },
      }));
      (route?.legs || []).forEach((leg, index) => {
        if (!Array.isArray(leg.geometry) || leg.geometry.length < 2) return;
        features.push({
          type: 'Feature',
          properties: {
            kind: 'leg', index: index + 1, mode: legs[index]?.mode || 'driving',
            distanceM: leg.distanceM, durationS: leg.durationS,
          },
          geometry: { type: 'LineString', coordinates: leg.geometry },
        });
      });
      return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
    }
    function fairyDownload(filename, content, type) {
      const url = URL.createObjectURL(new Blob([content], { type }));
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    }
    async function fairyCopyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (copyError) { ok = false; }
        area.remove();
        return ok;
      }
    }
    function FairyMapSurface({ params, panel, active = true } = {}) {
      const [stops, setStops] = React.useState([]);
      const [places, setPlaces] = React.useState([]);
      const [route, setRoute] = React.useState(null);
      const [legs, setLegs] = React.useState([]);
      const [selected, setSelected] = React.useState('');
      const [tile, setTile] = React.useState(() => fairyTileKey());
      const [mapState, setMapState] = React.useState('loading');
      const [retry, setRetry] = React.useState(0);
      const [query, setQuery] = React.useState('');
      const [searchState, setSearchState] = React.useState('');
      const [searching, setSearching] = React.useState(false);
      const [recent, setRecent] = React.useState(() => {
        const value = fairyMapReadJson(FAIRY_MAP_RECENT_KEY, []);
        return Array.isArray(value) ? value.filter((item) => typeof item === 'string').slice(0, 8) : [];
      });
      const [saved, setSaved] = React.useState(() => {
        const value = fairyMapReadJson(FAIRY_MAP_SAVED_KEY, []);
        return Array.isArray(value)
          ? value.filter((item) => item && typeof item.label === 'string' && Array.isArray(item.coordinates))
          : [];
      });
      const [routing, setRouting] = React.useState(false);
      const [routeState, setRouteState] = React.useState('');
      const [exportState, setExportState] = React.useState('');
      const canvasRef = React.useRef(null);
      const mapRef = React.useRef(null);
      const nodeRef = React.useRef(null);
      const selectedRef = React.useRef(selected);
      const pendingSelect = React.useRef('');
      const pendingFit = React.useRef(false);
      const searchSeq = React.useRef(0);
      const linkedSeq = React.useRef(0);
      const stopSeq = React.useRef(0);
      const savedView = React.useRef(null);
      const initialView = React.useRef(null);
      const mapSettled = React.useRef(false);
      const requestEpoch = React.useRef(0);
      const inflight = React.useRef(new Set());
      selectedRef.current = selected;

      // The map node is derived, not stored: stops first (their numbers are
      // the route list's numbers), then the latest search batch, then one
      // polyline per planned leg.
      const node = React.useMemo(() => ({
        type: 'map',
        locations: [
          ...stops.map((stop, index) => ({
            id: stop.id,
            label: stop.label,
            description: '第 ' + (index + 1) + ' 站',
            coordinates: stop.coordinates,
          })),
          ...places.map((place) => ({
            id: place.id,
            label: place.label,
            description: place.description || place.type || '',
            coordinates: place.coordinates,
          })),
        ],
        routes: route && Array.isArray(route.legs)
          ? route.legs
            .filter((leg) => Array.isArray(leg.geometry) && leg.geometry.length >= 2)
            .map((leg, index) => ({
              id: 'leg-' + index,
              label: '第 ' + (index + 1) + ' 段 · '
                + (FAIRY_MAP_MODES.find(([key]) => key === (legs[index]?.mode || 'driving')) || ['', '驾车'])[1],
              coordinates: leg.geometry,
              color: fairyRouteColor(index),
            }))
          : [],
      }), [stops, places, route, legs]);
      nodeRef.current = node;

      const routeKey = stops.map((stop) => stop.coordinates.join(',')).join(';')
        + '|' + legs.map((leg) => leg.mode).join(',');
      const routeStale = route !== null && route.key !== routeKey;
      const legTimes = React.useMemo(() => fairyLegTimes(legs, route?.legs), [legs, route]);

      // Every lookup is disposable: clearing, opening another card or
      // unmounting aborts the request AND bumps the epoch, so a response that
      // was already in flight cannot refill the map the user just cleared.
      const cancelInflight = () => {
        requestEpoch.current += 1;
        for (const controller of inflight.current) {
          try { controller.abort(); } catch (error) { /* already settled */ }
        }
        inflight.current.clear();
        setSearching(false);
        setRouting(false);
      };
      React.useEffect(() => () => {
        requestEpoch.current += 1;
        for (const controller of inflight.current) {
          try { controller.abort(); } catch (error) { /* already settled */ }
        }
        inflight.current.clear();
      }, []);
      // Same-origin JSON with the transport guarded once: a failed body read
      // is an error reply, not an exception before the ok/data check. Search
      // and route used to repeat this chain verbatim.
      const requestJson = (url, signal) => window.fetch(url, {
        credentials: 'same-origin', cache: 'no-store', signal,
      }).then((response) => response.json()
        .then((data) => ({ ok: response.ok, data }))
        .catch(() => ({ ok: false, data: null })));

      const beginRequest = () => {
        const controller = new AbortController();
        inflight.current.add(controller);
        const epoch = requestEpoch.current;
        return {
          controller,
          done: () => inflight.current.delete(controller),
          current: () => !controller.signal.aborted && epoch === requestEpoch.current,
        };
      };

      // One MapLibre mount per visible tile set. A hidden keep-mounted tab
      // drops its WebGL instance (several Sessions would otherwise exhaust the
      // browser's contexts) but keeps the React state, so returning remounts
      // the same content. The style is read at construction, hence the remount
      // on a basemap switch, with the viewport carried over by savedView.
      React.useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !active) return undefined;
        let alive = true;
        let api = null;
        let observer = null;
        setMapState('loading');
        mapSettled.current = false;
        loadFairyMapAsset().then((asset) => {
          if (!alive || !canvasRef.current) return;
          const current = nodeRef.current;
          const seed = current.locations.length || current.routes.length
            ? current
            : { ...current, center: FAIRY_MAP_DEFAULT.center, zoom: FAIRY_MAP_DEFAULT.zoom };
          let settled = false;
          // mountMap's load handler re-runs its own fit/jump before onReady.
          // Updating the node earlier would overwrite that target with a
          // center-less snapshot, so every later step waits for settle().
          const settle = () => {
            if (!alive || settled || !api) return;
            settled = true;
            mapSettled.current = true;
            api.update(nodeRef.current, selectedRef.current);
            const view = savedView.current || initialView.current;
            if (view && typeof api.jumpTo === 'function') {
              api.jumpTo(view.center, view.zoom);
              savedView.current = null;
              initialView.current = null;
            }
            flushPending(api, nodeRef.current, selectedRef.current);
          };
          try {
            api = asset.mountMap(canvas, seed, selectedRef.current, {
              config: { style: fairyMapStyle() },
              onSelect: (id) => setSelected(id),
              onError: () => { if (alive) setMapState('failed'); },
              onReady: () => { if (alive) { setMapState('ready'); settle(); } },
              markerLabel: (label) => label || '地图点',
            });
          } catch (error) {
            if (alive) setMapState('failed');
            return;
          }
          mapRef.current = api;
          if (typeof window.ResizeObserver === 'function') {
            observer = new window.ResizeObserver(() => api?.resize());
            observer.observe(canvas);
          }
        }).catch(() => { if (alive) setMapState('failed'); });
        return () => {
          alive = false;
          observer?.disconnect();
          api?.destroy();
          mapRef.current = null;
        };
      }, [tile, retry, active]);

      // A fit is always a real fitBounds over the current markers and route.
      // mountMap only falls back to fitBounds when the node carries no center,
      // so the temporary center is stripped for the call and restored after.
      const fitMap = (api, target, pressed) => {
        if (target.locations.length || target.routes.length) {
          if (target.center || target.zoom) api.update({ ...target, center: undefined, zoom: undefined }, pressed);
          api.reset();
        } else {
          api.update({ ...target, center: FAIRY_MAP_DEFAULT.center, zoom: FAIRY_MAP_DEFAULT.zoom }, pressed);
          api.reset();
          api.update(target, pressed);
        }
      };

      // A specific place deserves a street-level view: centering alone kept
      // the nationwide zoom (1000 km scale) when a search result was picked.
      const focusLocation = (id, minZoom = 15) => {
        setSelected((current) => (current === id ? current : id));
        const api = mapRef.current;
        const item = (nodeRef.current?.locations || []).find((entry) => entry.id === id);
        if (!api || !item) return;
        const view = api.getView?.();
        if (view && typeof api.jumpTo === 'function') {
          api.jumpTo(item.coordinates, Math.max(Number(view.zoom) || 0, minZoom));
        } else {
          api.select(id);
        }
      };

      // Apply the navigation queued before the map was ready. The first-ready
      // settle and the later node/selection effect used to repeat this block
      // verbatim; they differ only in where api/node/selection come from.
      const flushPending = (mapApi, mapNode, mapSelected) => {
        if (!mapApi) return;
        if (pendingSelect.current) {
          const id = pendingSelect.current;
          pendingSelect.current = '';
          if (pendingFit.current) setSelected(id);
          else focusLocation(id);
        }
        if (pendingFit.current) {
          pendingFit.current = false;
          fitMap(mapApi, mapNode, mapSelected);
        }
      };

      React.useEffect(() => {
        const api = mapRef.current;
        if (!api || !mapSettled.current) return;
        api.update(node, selected);
        flushPending(api, node, selected);
      }, [node, selected]);

      // One leg row per gap, kept by position while the stop list changes.
      React.useEffect(() => {
        setLegs((current) => {
          const count = Math.max(0, stops.length - 1);
          if (current.length === count) return current;
          return Array.from({ length: count }, (_, index) => current[index] || { mode: 'driving', at: '' });
        });
      }, [stops.length]);

      // A conversation map card hands its locations over as navigation
      // params. Every open carries a new seq, so opening the same card again
      // replaces the mirrored content instead of appending duplicates.
      const lastParamSeq = React.useRef(0);
      React.useEffect(() => {
        if (!params || !Array.isArray(params.locations) || !params.locations.length) return;
        const seq = Number(params.seq) || 0;
        if (seq && seq === lastParamSeq.current) return;
        lastParamSeq.current = seq;
        cancelInflight();
        setQuery('');
        setSearchState('');
        setRouteState('');
        setExportState('');
        setRoute(null);
        setPlaces([]);
        const next = params.locations
          .filter((item) => item && Array.isArray(item.coordinates))
          .map((item) => ({
            id: 'stop-' + (++stopSeq.current),
            label: item.label || '地图地点',
            description: item.description || '',
            coordinates: item.coordinates,
          }));
        setStops(next);
        const index = Number(params.selected);
        setSelected(Number.isInteger(index) && next[index] ? next[index].id : '');
        if (Array.isArray(params.center) && params.center.length >= 2 && params.center.every(Number.isFinite)) {
          const view = { center: params.center, zoom: Number.isFinite(params.zoom) ? params.zoom : 12 };
          if (mapRef.current?.jumpTo) mapRef.current.jumpTo(view.center, view.zoom);
          else initialView.current = view;
        } else {
          pendingFit.current = true;
        }
      }, [params]);

      // Marker/list clicks in a conversation map are mirrored here while the
      // tab is visible; hidden keep-mounted tabs stay silent.
      React.useEffect(() => {
        if (!active) return undefined;
        const onFocus = (event) => {
          const detail = event.detail;
          if (!detail || !Array.isArray(detail.coordinates)) return;
          const key = (point) => Number(point[0]).toFixed(5) + ',' + Number(point[1]).toFixed(5);
          const hit = (nodeRef.current?.locations || []).find((item) => Array.isArray(item.coordinates)
            && key(item.coordinates) === key(detail.coordinates));
          if (hit) {
            focusLocation(hit.id);
            return;
          }
          const id = 'linked-' + (++linkedSeq.current);
          pendingSelect.current = id;
          // Functional update: a params response landing in the same batch
          // must not be overwritten by this stale snapshot.
          setPlaces((current) => [...current, {
            id,
            label: detail.label || '对话地图地点',
            description: detail.description || '',
            coordinates: detail.coordinates,
          }]);
        };
        window.addEventListener('fairy:map-focus', onFocus);
        return () => window.removeEventListener('fairy:map-focus', onFocus);
      }, [active]);

      const zoomBy = (delta) => { mapRef.current?.zoom(delta); };
      const resetView = () => {
        const api = mapRef.current;
        if (api) fitMap(api, nodeRef.current, selectedRef.current);
      };
      const changeTile = (event) => {
        const key = event.target.value;
        const view = mapRef.current?.getView?.();
        if (view && view.center) savedView.current = { center: [view.center.lng, view.center.lat], zoom: view.zoom };
        setTile(key);
        fairyApplyTileSet(key);
      };
      const clearAll = () => {
        cancelInflight();
        setStops([]);
        setPlaces([]);
        setRoute(null);
        setSelected('');
        setRouteState('');
        setSearchState('');
        setExportState('');
        pendingFit.current = true;
      };
      const addStop = (place) => {
        if (!place || !Array.isArray(place.coordinates)) return;
        if (stops.length >= FAIRY_MAP_MAX_STOPS) {
          setRouteState('最多 ' + FAIRY_MAP_MAX_STOPS + ' 个站点');
          return;
        }
        const id = 'stop-' + (++stopSeq.current);
        setStops((current) => [...current, {
          id,
          label: place.label || '地图地点',
          description: place.description || place.type || '',
          coordinates: place.coordinates,
        }]);
        pendingSelect.current = id;
        setPlaces((current) => current.filter((item) => item.id !== place.id));
      };
      const removeStop = (id) => setStops((current) => current.filter((stop) => stop.id !== id));
      const moveStop = (index, delta) => {
        setStops((current) => {
          const target = index + delta;
          if (target < 0 || target >= current.length) return current;
          const next = [...current];
          [next[index], next[target]] = [next[target], next[index]];
          return next;
        });
      };
      const setLeg = (index, patch) => {
        setLegs((current) => current.map((leg, position) => (position === index ? { ...leg, ...patch } : leg)));
      };
      const placeKey = (item) => (item.label || '') + '|' + (item.coordinates || []).join(',');
      const isSaved = (item) => saved.some((entry) => placeKey(entry) === placeKey(item));
      const toggleSaved = (item) => {
        setSaved((current) => {
          const exists = current.some((entry) => placeKey(entry) === placeKey(item));
          const next = exists
            ? current.filter((entry) => placeKey(entry) !== placeKey(item))
            : [...current, { label: item.label, description: item.description || '', coordinates: item.coordinates }];
          fairyMapWriteJson(FAIRY_MAP_SAVED_KEY, next);
          return next;
        });
      };
      const rememberSearch = (text) => {
        setRecent((current) => {
          const next = [text, ...current.filter((item) => item !== text)].slice(0, 8);
          fairyMapWriteJson(FAIRY_MAP_RECENT_KEY, next);
          return next;
        });
      };
      const locateMe = () => {
        if (!navigator.geolocation) {
          setSearchState('当前浏览器不支持定位');
          return;
        }
        setSearchState('定位中…');
        navigator.geolocation.getCurrentPosition(
          (position) => {
            const id = 'stop-' + (++stopSeq.current);
            setStops((current) => [...current, {
              id,
              label: '我的位置',
              description: '浏览器定位',
              coordinates: [position.coords.longitude, position.coords.latitude],
            }]);
            pendingSelect.current = id;
            setSearchState('');
          },
          () => setSearchState('定位失败或被拒绝'),
          { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
        );
      };

      const runSearch = (text) => {
        const value = String(text || '').trim();
        if (!value || searching) return;
        const request = beginRequest();
        setSearching(true);
        setSearchState('搜索中…');
        setQuery(value);
        const params = new URLSearchParams({ q: value });
        requestJson('/fairy-skin/map-search?' + params.toString(), request.controller.signal)
          .then(({ ok, data }) => {
            if (!request.current()) return;
            if (!ok || !data || data.ok !== true) throw new Error((data && data.error) || '搜索失败');
            const list = Array.isArray(data.results) ? data.results : [];
            const seq = ++searchSeq.current;
            const next = list
              .filter((item) => item && Array.isArray(item.location))
              .map((item, index) => ({
                id: 'place-' + seq + '-' + index,
                label: item.label || value,
                description: item.address || '',
                type: item.type || '',
                tel: item.tel || '',
                ...(typeof item.distanceM === 'number' ? { distanceM: item.distanceM } : {}),
                coordinates: item.location,
              }));
            setPlaces(next);
            setSearchState(next.length ? '找到 ' + next.length + ' 个地点' : '没有匹配的地点');
            if (next.length) pendingSelect.current = next[0].id;
            rememberSearch(value);
          })
          .catch((error) => { if (request.current()) setSearchState(error?.message || '搜索失败'); })
          .finally(() => { request.done(); if (request.current()) setSearching(false); });
      };

      const planRoute = (event) => {
        event.preventDefault();
        if (routing) return;
        if (stops.length < 2) {
          setRouteState('至少添加两个站点');
          return;
        }
        const request = beginRequest();
        const key = routeKey;
        setRouting(true);
        setRouteState('规划中…');
        setExportState('');
        const params = new URLSearchParams({
          stops: stops.map((stop) => stop.coordinates.join(',')).join(';'),
          modes: legs.map((leg) => leg.mode).join(','),
        });
        requestJson('/fairy-skin/map-route?' + params.toString(), request.controller.signal)
          .then(({ ok, data }) => {
            if (!request.current()) return;
            if (!ok || !data || data.ok !== true) throw new Error((data && data.error) || '路线规划失败');
            setRoute({ ...data, key });
            setPlaces([]);
            setRouteState('');
            pendingFit.current = true;
          })
          .catch((error) => {
            if (!request.current()) return;
            setRouteState(error?.message || '路线规划失败');
            setRoute(null);
          })
          .finally(() => { request.done(); if (request.current()) setRouting(false); });
      };

      const openNavLink = (provider) => {
        if (stops.length < 2) {
          setExportState('至少两个站点才能生成导航链接');
          return;
        }
        const first = stops[0];
        const last = stops[stops.length - 1];
        const params = new URLSearchParams({
          flng: first.coordinates[0], flat: first.coordinates[1], fname: first.label,
          tlng: last.coordinates[0], tlat: last.coordinates[1], tname: last.label,
          mode: 'car', provider,
        });
        requestJson('/fairy-skin/map-export?' + params.toString())
          .then(({ ok, data }) => {
            if (!ok || !data || typeof data.url !== 'string') throw new Error((data && data.error) || '导航链接生成失败');
            window.open(data.url, '_blank', 'noopener');
            setExportState('已打开' + (provider === 'tencent' ? '腾讯' : '高德') + '导航');
          })
          .catch((error) => setExportState(error?.message || '导航链接生成失败'));
      };
      const copyRoute = () => {
        fairyCopyText(fairyRouteText(stops, legs, route))
          .then((ok) => setExportState(ok ? '行程文本已复制' : '复制失败'))
          .catch(() => setExportState('复制失败'));
      };

      const controlsReady = mapState === 'ready';
      const statusText = mapState === 'failed'
        ? '地图加载失败'
        : mapState === 'loading' ? '地图加载中…' : '';
      const totals = route
        ? {
          distanceM: route.distanceM,
          durationS: route.durationS,
          depart: legTimes[0],
          arrive: legTimes.length
            ? (legTimes[legTimes.length - 1] + Math.round((route.legs?.[route.legs.length - 1]?.durationS || 0) / 60))
            : legTimes[0],
        }
        : null;
      return h('div', { className: 'fairy-map-page' + (panel ? ' is-panel' : ''), 'data-fairy-map-surface': '' },
        h('div', { className: 'fairy-map-toolbar' },
          h('div', { className: 'fairy-map-searchcol' },
            h('form', { className: 'fairy-map-search', onSubmit: (event) => { event.preventDefault(); runSearch(query, false); } },
              h('input', {
                type: 'search',
                value: query,
                placeholder: '搜索地点或地址…',
                'aria-label': '搜索地点或地址',
                onChange: (event) => setQuery(event.target.value),
              }),
              h('button', { type: 'submit', disabled: searching || !query.trim() }, searching ? '搜索中…' : '搜索'),
            ),
            stops.length >= 2
              ? h('div', { className: 'fairy-map-exportrows', 'aria-label': '导出与导航' },
                h('button', { type: 'button', onClick: copyRoute }, '复制行程文本'),
                h('button', {
                  type: 'button', onClick: () => fairyDownload('fairy-route.geojson', fairyRouteGeoJson(stops, legs, route), 'application/geo+json'),
                }, '下载 GeoJSON'),
                h('button', {
                  type: 'button', onClick: () => fairyDownload('fairy-route.gpx', fairyRouteGpx(stops, route), 'application/gpx+xml'),
                }, '下载 GPX'),
                h('button', { type: 'button', onClick: () => openNavLink('amap') }, '高德导航'),
                h('button', { type: 'button', onClick: () => openNavLink('tencent') }, '腾讯导航'),
                exportState ? h('div', { className: 'fairy-map-hint' }, exportState) : null,
              )
              : null,
          ),
          h('div', { className: 'fairy-map-tools' },
            h('select', {
              className: 'fairy-tile-select', value: tile, title: '切换底图', 'aria-label': '切换底图',
              onChange: changeTile,
            }, Object.entries(FAIRY_TILE_SETS).map(([key, set]) => h('option', { key, value: key }, set.label))),
            h('button', { type: 'button', onClick: () => zoomBy(1), disabled: !controlsReady, 'aria-label': '放大地图' }, '＋'),
            h('button', { type: 'button', onClick: () => zoomBy(-1), disabled: !controlsReady, 'aria-label': '缩小地图' }, '－'),
            h('button', { type: 'button', onClick: resetView, disabled: !controlsReady }, '复位'),
            h('button', { type: 'button', onClick: locateMe, title: '添加我的位置', 'aria-label': '添加我的位置' }, '◎'),
            h('button', { type: 'button', onClick: clearAll }, '清空'),
          ),
        ),
        h('div', { className: 'fairy-map-stage' },
          h('div', { className: 'fairy-map-canvas-wrap', role: 'group', 'aria-label': '地图画布' },
            h('div', { className: 'fairy-map-canvas', ref: canvasRef }),
            statusText
              ? h('div', { className: 'fairy-map-status', 'data-state': mapState, role: 'status' },
                statusText,
                mapState === 'failed'
                  ? h('button', { type: 'button', className: 'fairy-map-retry', onClick: () => setRetry((value) => value + 1) }, '重试')
                  : null)
              : null,
          ),
          h('aside', { className: 'fairy-map-aside' },
            places.length || searching || searchState
              ? h('section', { className: 'fairy-map-card' },
              h('div', { className: 'fairy-map-cardhead' },
                h('b', null, '地点'),
                h('span', null, places.length ? String(places.length) : ''),
              ),
              recent.length
                ? h('div', { className: 'fairy-map-chipline' },
                  h('em', null, '最近'),
                  recent.map((text) => h('button', {
                    key: text, type: 'button', onClick: () => runSearch(text, false),
                  }, text)))
                : null,
              saved.length
                ? h('div', { className: 'fairy-map-chipline' },
                  h('em', null, '收藏'),
                  saved.map((item) => h('button', {
                    key: placeKey(item), type: 'button', title: '加入路线',
                    onClick: () => addStop(item),
                  }, item.label)))
                : null,
              h('div', { className: 'fairy-map-hint', role: 'status', 'aria-live': 'polite' },
                searchState || (places.length ? '点条目定位，＋ 加入路线' : '搜索地点后会出现在这里')),
              places.length
                ? h('ol', { className: 'fairy-map-places', 'aria-label': '搜索结果' }, places.map((item) => {
                  const savedNow = isSaved(item);
                  return h('li', { key: item.id },
                  h('button', {
                    type: 'button',
                    'aria-pressed': selected === item.id,
                    onClick: () => focusLocation(item.id),
                  },
                    h('span', null,
                      h('b', null, item.label || '未命名地点'),
                      item.description ? h('em', null, item.description) : null,
                    ),
                  ),
                  h('span', { className: 'fairy-map-place-actions' },
                    h('button', {
                      type: 'button', title: '加入路线',
                      'aria-label': '把' + (item.label || '地点') + '加入路线',
                      onClick: () => addStop(item),
                    }, '＋'),
                    h('button', {
                      type: 'button', title: savedNow ? '取消收藏' : '收藏',
                      'aria-pressed': savedNow ? 'true' : 'false',
                      'aria-label': (savedNow ? '取消收藏' : '收藏') + (item.label || '地点'),
                      onClick: () => toggleSaved(item),
                    }, savedNow ? '★' : '☆'),
                  ),
                ); }))
                : null,
              ) : null,
            h('section', { className: 'fairy-map-card' },
              h('div', { className: 'fairy-map-cardhead' },
                h('b', null, '路线'),
                h('span', null, stops.length ? String(stops.length) + ' 站' : ''),
              ),
              stops.length
                ? h('ol', { className: 'fairy-map-stops', 'aria-label': '路线站点' }, stops.flatMap((stop, index) => [
                  h('li', { key: stop.id, className: 'fairy-map-stop' },
                    h('i', null, index + 1),
                    h('span', { className: 'fairy-map-stopname' },
                      h('b', null, stop.label),
                      stop.description ? h('em', null, stop.description) : null,
                    ),
                    h('span', { className: 'fairy-map-stopactions' },
                      h('button', {
                        type: 'button', disabled: index === 0,
                        'aria-label': '上移' + stop.label,
                        onClick: () => moveStop(index, -1),
                      }, '↑'),
                      h('button', {
                        type: 'button', disabled: index === stops.length - 1,
                        'aria-label': '下移' + stop.label,
                        onClick: () => moveStop(index, 1),
                      }, '↓'),
                      h('button', {
                        type: 'button', 'aria-label': '定位' + stop.label,
                        onClick: () => focusLocation(stop.id),
                      }, '◎'),
                      h('button', {
                        type: 'button', 'aria-label': '移除' + stop.label,
                        onClick: () => removeStop(stop.id),
                      }, '×'),
                    ),
                  ),
                  index < stops.length - 1
                    ? h('li', { key: stop.id + '-leg', className: 'fairy-map-leg', style: { borderLeftColor: fairyRouteColor(index) } },
                      h('select', {
                        value: legs[index]?.mode || 'driving',
                        'aria-label': '第 ' + (index + 1) + ' 段出行方式',
                        onChange: (event) => setLeg(index, { mode: event.target.value }),
                      }, FAIRY_MAP_MODES.map(([key, label]) => h('option', { key, value: key }, label))),
                      h('input', {
                        type: 'time',
                        value: legs[index]?.at || '',
                        'aria-label': '第 ' + (index + 1) + ' 段出发时间',
                        onChange: (event) => setLeg(index, { at: event.target.value }),
                      }),
                      h('span', { className: 'fairy-map-legmeta' },
                        route?.legs?.[index]
                          ? fairyDistanceText(route.legs[index].distanceM) + ' · ' + Math.max(1, Math.round(route.legs[index].durationS / 60)) + ' 分钟'
                            + (legTimes[index] !== undefined ? ' · ' + fairyClock(legTimes[index]) : '')
                          : ''),
                    )
                    : null,
                ]))
                : h('div', { className: 'fairy-map-hint' }, '搜索上方地点，点 ＋ 加入路线'),
              h('form', { className: 'fairy-map-route', onSubmit: planRoute },
                h('button', {
                  type: 'submit', className: 'fairy-map-go',
                  disabled: routing || stops.length < 2,
                }, routing ? '规划中…' : route ? '重新规划' : '规划路线'),
              ),
              routeState ? h('div', { className: 'fairy-map-hint', role: 'status', 'aria-live': 'polite' }, routeState) : null,
              routeStale ? h('div', { className: 'fairy-map-hint is-warn' }, '站点或出行方式已变更，请重新规划') : null,
              totals
                ? h('div', { className: 'fairy-map-routemeta' },
                  h('b', null, fairyDistanceText(totals.distanceM)),
                  h('span', null, Math.max(1, Math.round(totals.durationS / 60)) + ' 分钟'),
                  totals.depart !== undefined
                    ? h('span', null, fairyClock(totals.depart) + ' → ' + fairyClock(totals.arrive))
                    : null,
                )
                : null,
              route && route.legs?.length
                ? h('div', { className: 'fairy-map-legend', 'aria-label': '路线颜色图例' },
                  routeStale
                    ? h('div', { className: 'fairy-map-legend-state' }, '路线已变更，颜色仍对应上次规划')
                    : null,
                  route.legs.map((leg, index) => h('div', { key: index, className: 'fairy-map-legend-row' },
                    h('i', { 'aria-hidden': true, style: { background: fairyRouteColor(index) } }),
                    h('span', null, '第 ' + (index + 1) + ' 段 · '
                      + (FAIRY_MAP_MODES.find(([key]) => key === (legs[index]?.mode || 'driving')) || ['', '驾车'])[1]),
                    h('em', null, fairyDistanceText(leg.distanceM) + ' · ' + Math.max(1, Math.round(leg.durationS / 60)) + ' 分钟'),
                  )))
                : null,
              route && route.legs?.length
                ? h('details', { className: 'fairy-map-stepsbox' },
                  h('summary', null, '分段详情'),
                  route.legs.map((leg, index) => h('div', { key: index, className: 'fairy-map-stepleg' },
                    h('b', null, (index + 1) + '. ' + (FAIRY_MAP_MODES.find(([key]) => key === (legs[index]?.mode || 'driving')) || ['', ''])[1]
                      + ' · ' + fairyDistanceText(leg.distanceM)),
                    h('ol', null, (leg.steps || []).slice(0, 6).map((step, position) =>
                      h('li', { key: position }, step.instruction || '继续前行'))),
                  )))
                : null,
            ),
          ),
        ),
      );
    }

    // Right-sidebar tab body. `useTabInfo` is the slot-owned standard prop: it
    // binds this body to its own tab without subscribing by hand, and gives the
    // navigation params a conversation card opened it with.
    function FairyMapTabBody({ useTabInfo } = {}) {
      const info = typeof useTabInfo === 'function' ? useTabInfo() : undefined;
      const params = info?.tab?.navigation?.params;
      const active = info?.tab ? info.tab.visible !== false : true;
      return h(FairyMapSurface, { params, panel: true, active });
    }
