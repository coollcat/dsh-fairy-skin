// Fairy high-effects runtime (loaded on demand, full tier only).
// Everything here is created after the boot mark and removed by deactivate():
// pointer-follow ambient light, eye gaze/tilt, hover tilt on home panels,
// click ripples/sparks and send feedback. No idle interval or rAF loop runs
// while the pointer is still; CSS owns all continuous animation.
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.__fairyHighFx) return;

  var ROOT = document.documentElement;
  var BODY = document.body;
  var reduceMq = null;
  try { reduceMq = window.matchMedia('(prefers-reduced-motion: reduce)'); } catch (error) { reduceMq = null; }
  var reduced = function () { return !!(reduceMq && reduceMq.matches); };
  var now = function () { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); };
  var clamp = function (value, min, max) { return value < min ? min : value > max ? max : value; };

  var active = false;
  var disposers = [];
  var pointer = { x: 0, y: 0, target: null, seen: false };
  var pointerRaf = 0;
  var spot = null, dust = null, scan = null, auroraC = null, fxLayer = null, border = null;
  var eye = null, eyeRect = null, eyeRectAt = 0;
  var panel = null, panelRect = null;
  var typingTimer = 0, sendTimer = 0, previewTimer = 0;
  var sendSelector = '';

  function on(target, type, fn, options) {
    target.addEventListener(type, fn, options);
    disposers.push(function () { target.removeEventListener(type, fn, options); });
  }
  function make(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }
  function removeNode(node) { if (node && node.parentNode) node.parentNode.removeChild(node); }
  function setFlag(name, onOff) {
    if (onOff) { if (!ROOT.hasAttribute(name)) ROOT.setAttribute(name, ''); }
    else if (ROOT.hasAttribute(name)) ROOT.removeAttribute(name);
  }

  function ensureLayer() {
    if (!fxLayer || !fxLayer.isConnected) {
      fxLayer = document.getElementById('fairy-fx-layer');
      if (!fxLayer) {
        fxLayer = make('div', '');
        fxLayer.id = 'fairy-fx-layer';
        fxLayer.setAttribute('aria-hidden', 'true');
        (BODY || ROOT).appendChild(fxLayer);
      }
    }
    return fxLayer;
  }

  function ensureAmbient() {
    var bg = document.getElementById('fairy-bg');
    if (!bg) return;
    var aurora = bg.querySelector('.fairy-fx-aurora');
    if (aurora && !aurora.querySelector('.fairy-fx-aurora-c')) {
      auroraC = make('div', 'fairy-fx-aurora-c');
      aurora.appendChild(auroraC);
    }
    if (!spot || !spot.isConnected) {
      spot = bg.querySelector('.fairy-fx-spot') || make('div', 'fairy-fx-spot');
      if (!spot.parentNode) bg.appendChild(spot);
    }
    if (!dust || !dust.isConnected) {
      dust = make('div', 'fairy-fx-dust');
      dust.setAttribute('aria-hidden', 'true');
      // Deterministic motes so rebuilt bundles keep the same sky.
      var seed = 20261231;
      var rnd = function () { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      for (var i = 0; i < 20; i += 1) {
        var mote = make('i', '');
        mote.style.cssText = '--x:' + (2 + rnd() * 96).toFixed(2) + '%;--d:' + (16 + rnd() * 16).toFixed(1)
          + 's;--delay:' + (-rnd() * 30).toFixed(1) + 's;--s:' + (1.6 + rnd() * 2.2).toFixed(1)
          + 'px;--o:' + (0.18 + rnd() * 0.4).toFixed(2) + ';--drift:' + (Math.round(rnd() * 90) - 45) + 'px';
        dust.appendChild(mote);
      }
      bg.appendChild(dust);
    }
    if (!scan || !scan.isConnected) {
      scan = bg.querySelector('.fairy-fx-scan') || make('div', 'fairy-fx-scan');
      scan.setAttribute('aria-hidden', 'true');
      if (!scan.parentNode) bg.appendChild(scan);
    }
  }

  function ensureComposerFx() {
    var card = document.querySelector('[data-fairy-composer]');
    if (!card) return null;
    if (!border || border.parentNode !== card) {
      border = document.getElementById('fairy-fx-border') || make('div', '');
      if (!border.id) { border.id = 'fairy-fx-border'; border.setAttribute('aria-hidden', 'true'); }
      card.appendChild(border);
    }
    return card;
  }

  // ── transient overlays (ripples and sparks) ───────────────────────────
  function spawnRipple(x, y, size) {
    if (reduced()) return;
    var layer = ensureLayer();
    var halo = make('span', 'fairy-fx-ripple');
    halo.style.left = (x - size / 2).toFixed(1) + 'px';
    halo.style.top = (y - size / 2).toFixed(1) + 'px';
    halo.style.width = size + 'px';
    halo.style.height = size + 'px';
    layer.appendChild(halo);
    var drop = function () { removeNode(halo); };
    halo.addEventListener('animationend', drop, { once: true });
    window.setTimeout(drop, 1000);
  }

  function addBurstPieces(wrap, options) {
    options = options || {};
    var count = options.count || 10;
    var spread = options.spread || 64;
    if (options.ring !== false) {
      var shock = make('span', 'fairy-fx-shock');
      wrap.appendChild(shock);
    }
    for (var i = 0; i < count; i += 1) {
      var angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.55;
      var distance = spread * (0.45 + Math.random() * 0.75);
      var spark = make('i', '');
      spark.style.setProperty('--dx', (Math.cos(angle) * distance).toFixed(1) + 'px');
      spark.style.setProperty('--dy', (Math.sin(angle) * distance).toFixed(1) + 'px');
      spark.style.setProperty('--delay', Math.round(Math.random() * 70) + 'ms');
      wrap.appendChild(spark);
    }
  }

  function burstEye(options) {
    if (reduced()) return;
    if (ROOT.getAttribute('data-fairy-eye') === 'off') return;
    var target = document.querySelector('.fairy-hero .fairy-hero-eye') || document.querySelector('.fairy-hero-eye');
    if (!target) return;
    var wrap = make('div', 'fairy-fx-burst');
    var width = target.clientWidth || 200;
    addBurstPieces(wrap, {
      count: options && options.count ? options.count : 11,
      spread: Math.max(40, Math.round(width * 0.34)),
    });
    target.appendChild(wrap);
    window.setTimeout(function () { removeNode(wrap); }, 1100);
  }

  function burstFixed(x, y, options) {
    if (reduced()) return;
    var wrap = make('div', 'fairy-fx-burst fairy-fx-burst-fixed');
    wrap.style.left = x.toFixed(1) + 'px';
    wrap.style.top = y.toFixed(1) + 'px';
    addBurstPieces(wrap, options || { count: 8, spread: 40 });
    ensureLayer().appendChild(wrap);
    window.setTimeout(function () { removeNode(wrap); }, 1000);
  }

  // ── pointer tracking ─────────────────────────────────────────────────
  function findEye() {
    return document.querySelector('.fairy-hero .fairy-hero-eye') || document.querySelector('.fairy-hero-eye') || null;
  }
  function clearPanel() {
    if (panel) {
      panel.style.removeProperty('--fairy-mx');
      panel.style.removeProperty('--fairy-my');
      panel.style.removeProperty('--fairy-tx');
      panel.style.removeProperty('--fairy-ty');
    }
    panel = null;
    panelRect = null;
  }
  function onPointerMove(event) {
    if (event.pointerType === 'touch' || !active) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.target = event.target;
    pointer.seen = true;
    if (!pointerRaf) pointerRaf = window.requestAnimationFrame(applyPointer);
  }
  function applyPointer() {
    pointerRaf = 0;
    if (!active || reduced() || !pointer.seen) return;
    var x = pointer.x;
    var y = pointer.y;
    if (spot && spot.isConnected) {
      spot.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)';
      spot.style.opacity = '1';
    }
    var bg = document.getElementById('fairy-bg');
    if (bg) {
      bg.style.setProperty('--fairy-px', (x / (window.innerWidth || 1) - 0.5).toFixed(3));
      bg.style.setProperty('--fairy-py', (y / (window.innerHeight || 1) - 0.5).toFixed(3));
    }
    // Eye gaze + tilt: the iris follows the pointer, the orb partly faces it.
    if (!eye || !eye.isConnected) { eye = findEye(); eyeRect = null; }
    if (eye) {
      var stamp = now();
      if (!eyeRect || stamp - eyeRectAt > 450) {
        eyeRect = eye.getBoundingClientRect();
        eyeRectAt = stamp;
      }
      if (eyeRect && eyeRect.width > 0) {
        var cx = eyeRect.left + eyeRect.width / 2;
        var cy = eyeRect.top + eyeRect.height / 2;
        var reach = Math.max(240, eyeRect.width * 1.25);
        var nx = clamp((x - cx) / reach, -1, 1);
        var ny = clamp((y - cy) / (reach * 0.82), -1, 1);
        eye.style.setProperty('--fairy-gaze-x', (nx * 4.6).toFixed(2) + 'px');
        eye.style.setProperty('--fairy-gaze-y', (ny * 3.6).toFixed(2) + 'px');
        eye.style.setProperty('--fairy-tilt-x', (-ny * 3.6).toFixed(2) + 'deg');
        eye.style.setProperty('--fairy-tilt-y', (nx * 4.8).toFixed(2) + 'deg');
      }
    }
    // Home panels tilt toward the pointer and light under it.
    var target = pointer.target;
    var hit = target && target.closest ? target.closest('.fairy-home-panel') : null;
    if (hit !== panel) { clearPanel(); panel = hit; panelRect = null; }
    if (panel) {
      if (!panelRect) panelRect = panel.getBoundingClientRect();
      if (panelRect.width > 0 && panelRect.height > 0) {
        var px = clamp((x - panelRect.left) / panelRect.width, 0, 1);
        var py = clamp((y - panelRect.top) / panelRect.height, 0, 1);
        panel.style.setProperty('--fairy-mx', (px * 100).toFixed(1) + '%');
        panel.style.setProperty('--fairy-my', (py * 100).toFixed(1) + '%');
        panel.style.setProperty('--fairy-tx', ((0.5 - py) * 2 * 1.15).toFixed(2) + 'deg');
        panel.style.setProperty('--fairy-ty', ((px - 0.5) * 2 * 1.35).toFixed(2) + 'deg');
      }
    }
  }
  function resetPointer() {
    pointer.seen = false;
    pointer.target = null;
    if (pointerRaf) { window.cancelAnimationFrame(pointerRaf); pointerRaf = 0; }
    if (spot) spot.style.opacity = '0';
    if (eye) {
      eye.style.removeProperty('--fairy-gaze-x');
      eye.style.removeProperty('--fairy-gaze-y');
      eye.style.removeProperty('--fairy-tilt-x');
      eye.style.removeProperty('--fairy-tilt-y');
    }
    clearPanel();
    var bg = document.getElementById('fairy-bg');
    if (bg) {
      bg.style.removeProperty('--fairy-px');
      bg.style.removeProperty('--fairy-py');
    }
  }
  function invalidateRects() {
    eyeRect = null;
    panelRect = null;
  }

  // ── composer focus / typing / send ───────────────────────────────────
  function onFocusIn(event) {
    if (event.target && event.target.closest && event.target.closest('[data-composer-input]')) {
      setFlag('data-fairy-fx-focus', true);
      ensureComposerFx();
    }
  }
  function onFocusOut(event) {
    if (!event.target || !event.target.closest || !event.target.closest('[data-composer-input]')) return;
    window.setTimeout(function () {
      var live = document.activeElement;
      if (!live || !live.closest || !live.closest('[data-composer-input]')) setFlag('data-fairy-fx-focus', false);
    }, 0);
  }
  function onInput(event) {
    var target = event.target;
    if (!target || !target.closest || !target.closest('[data-composer-input]')) return;
    ensureComposerFx();
    setFlag('data-fairy-fx-typing', true);
    window.clearTimeout(typingTimer);
    typingTimer = window.setTimeout(function () { setFlag('data-fairy-fx-typing', false); }, 1100);
  }
  function launch(origin) {
    if (ROOT.hasAttribute('data-fairy-running')) return;
    ensureComposerFx();
    setFlag('data-fairy-fx-sending', true);
    window.clearTimeout(sendTimer);
    sendTimer = window.setTimeout(function () { setFlag('data-fairy-fx-sending', false); }, 760);
    burstEye({ count: 12 });
    if (origin && origin.getBoundingClientRect) {
      var rect = origin.getBoundingClientRect();
      if (rect.width > 0) {
        var cx = rect.left + rect.width / 2;
        var cy = rect.top + rect.height / 2;
        spawnRipple(cx, cy, Math.max(46, Math.min(120, rect.width * 2.6)));
        burstFixed(cx, cy, { count: 7, spread: 38, ring: false });
      }
    }
  }
  function onKeyDown(event) {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    var target = event.target;
    if (!target || !target.closest || !target.closest('[data-composer-input]')) return;
    var text = (target.innerText || target.textContent || '').trim();
    if (text) launch(null);
  }
  var RIPPLE_SELECTOR = '.fairy-chip, .fairy-send, .fairy-mchip, .fairy-mobile-row button, .fairy-home button,'
    + ' .fairy-home-sgroup-head, .fairy-home-todo, .fairy-settings button, .fairy-todo-dialog button,'
    + ' .fairy-send-menu-item, [data-fairy-composer] button, .fairy-recall, .fairy-set-preview';
  function onClick(event) {
    if (event.button && event.button !== 0) return;
    var target = event.target;
    if (!target || !target.closest) return;
    ensureComposerFx();
    if (target.closest('.fairy-hero-eye')) burstEye({ count: 12 });
    var box = target.closest('.fairy-home-todo input[type="checkbox"]');
    if (box) burstFixed(event.clientX || 0, event.clientY || 0, { count: 7, spread: 28 });
    var send = sendSelector ? target.closest(sendSelector) : null;
    if (!send) send = target.closest('.fairy-send');
    var hit = target.closest(RIPPLE_SELECTOR);
    if (send) {
      var srect = send.getBoundingClientRect();
      launch(send);
      if (!event.clientX && !event.clientY && srect.width) spawnRipple(srect.left + srect.width / 2, srect.top + srect.height / 2, Math.max(46, Math.min(120, srect.width * 2.6)));
      return;
    }
    if (hit && !hit.disabled) {
      var rect = hit.getBoundingClientRect();
      var x = event.clientX;
      var y = event.clientY;
      if ((!x && !y) || event.detail === 0) {
        x = rect.left + rect.width / 2;
        y = rect.top + rect.height / 2;
      }
      var size = Math.max(26, Math.min(150, Math.max(rect.width, rect.height) * 1.1));
      spawnRipple(x, y, size);
    }
  }
  function onScroll() { invalidateRects(); }
  function onResize() { invalidateRects(); }
  function onVisibility() { if (document.hidden) resetPointer(); }

  function preview() {
    if (!active || reduced()) return false;
    ensureAmbient();
    ensureComposerFx();
    setFlag('data-fairy-fx-preview', true);
    window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(function () { setFlag('data-fairy-fx-preview', false); }, 1300);
    burstEye({ count: 14 });
    var card = document.querySelector('[data-fairy-composer]');
    if (card) {
      var rect = card.getBoundingClientRect();
      if (rect.width > 0) {
        spawnRipple(rect.left + rect.width / 2, rect.top + rect.height / 2, Math.min(180, rect.width * 0.45));
      }
    }
    return true;
  }

  function activate(options) {
    options = options || {};
    sendSelector = options.sendSelector || sendSelector || '';
    if (active) return;
    active = true;
    try { ensureAmbient(); ensureLayer(); ensureComposerFx(); } catch (error) { console.warn('[fairy-fx] ambient setup failed', error); }
    on(window, 'pointermove', onPointerMove, { passive: true });
    on(window, 'pointerdown', onPointerMove, { passive: true });
    on(window, 'blur', resetPointer);
    on(ROOT, 'pointerleave', resetPointer);
    on(window, 'scroll', onScroll, true);
    on(window, 'resize', onResize, { passive: true });
    on(document, 'focusin', onFocusIn, true);
    on(document, 'focusout', onFocusOut, true);
    on(document, 'input', onInput, true);
    on(document, 'keydown', onKeyDown, true);
    on(document, 'click', onClick, true);
    on(document, 'visibilitychange', onVisibility);
    if (reduceMq && typeof reduceMq.addEventListener === 'function') {
      var onReduce = function () { if (reduced()) resetPointer(); };
      reduceMq.addEventListener('change', onReduce);
      disposers.push(function () { reduceMq.removeEventListener('change', onReduce); });
    }
    ROOT.setAttribute('data-fairy-fx-runtime', 'on');
  }

  function deactivate() {
    if (!active) return;
    active = false;
    for (var i = 0; i < disposers.length; i += 1) {
      try { disposers[i](); } catch (error) { /* listener already gone */ }
    }
    disposers = [];
    if (pointerRaf) { window.cancelAnimationFrame(pointerRaf); pointerRaf = 0; }
    window.clearTimeout(typingTimer);
    window.clearTimeout(sendTimer);
    window.clearTimeout(previewTimer);
    resetPointer();
    var names = ['data-fairy-fx-focus', 'data-fairy-fx-typing', 'data-fairy-fx-sending', 'data-fairy-fx-preview'];
    for (var j = 0; j < names.length; j += 1) ROOT.removeAttribute(names[j]);
    ROOT.removeAttribute('data-fairy-fx-runtime');
    removeNode(fxLayer);
    removeNode(spot);
    removeNode(dust);
    removeNode(scan);
    removeNode(border);
    removeNode(auroraC);
    var transient = document.querySelectorAll('.fairy-fx-burst, .fairy-fx-ripple');
    for (var k = 0; k < transient.length; k += 1) removeNode(transient[k]);
    fxLayer = null; spot = null; dust = null; scan = null; border = null; auroraC = null;
    eye = null; eyeRect = null; eyeRectAt = 0;
    panel = null; panelRect = null;
    pointer = { x: 0, y: 0, target: null, seen: false };
  }

  window.__fairyHighFx = {
    activate: activate,
    deactivate: deactivate,
    preview: preview,
    status: function () { return { active: active, script: 'loaded' }; },
  };
})();
