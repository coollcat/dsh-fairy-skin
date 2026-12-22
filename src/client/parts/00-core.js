    // ── Fairy v3 skin ──────────────────────────────────────────────────────
    // Presentation-only client plugin: tokens, shell chrome, sidebar brand,
    // Fairy eye badge, three-wing composer dock and motion. It never rewrites the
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
    // One environment read for every touch decision. Seven call sites used to
    // query `(pointer: coarse)` themselves with three different fallbacks, so a
    // rule fixed in one place kept its old answer in another.
    const coarsePointer = () => {
      try {
        if (!coarseMq) coarseMq = window.matchMedia('(pointer: coarse)');
        return coarseMq.matches;
      } catch (error) { return false; }
    };
    // Hybrid laptops report a fine pointer while still sending touch events;
    // only the decisions that must treat them as tablets use this wider test.
    let coarseMq = null;
    let noHoverMq = null;
    const touchPointer = () => coarsePointer() || (navigator.maxTouchPoints || 0) > 0;
    const noHoverPointer = () => {
      try {
        if (!noHoverMq) noHoverMq = window.matchMedia('(hover: none)');
        return noHoverMq.matches;
      } catch (error) { return false; }
    };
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
