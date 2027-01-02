    function apply(ctx) {
      fairyCtx = ctx;
      // One reader for the host composer: the textarea value, or a layout-free
      // walk of the Lexical contenteditable. `innerText` forced a synchronous
      // style/layout on every values pass, keystroke and height sync; this walk
      // mirrors the paragraph breaks without reading layout.
      const composerInputText = (input) => {
        if (!input) return '';
        if (input.tagName === 'TEXTAREA') return input.value || '';
        let out = '';
        const walk = (node) => {
          for (let child = node.firstChild; child; child = child.nextSibling) {
            if (child.nodeType === 3) { out += child.nodeValue; continue; }
            if (child.nodeType !== 1) continue;
            const tag = child.tagName;
            if (tag === 'BR') { out += '\n'; continue; }
            if (tag === 'P' || tag === 'DIV' || tag === 'LI' || tag === 'PRE' || tag === 'BLOCKQUOTE') {
              if (out && !out.endsWith('\n')) out += '\n';
              walk(child);
            } else {
              walk(child);
            }
          }
        };
        walk(input);
        return out || input.textContent || '';
      };
      // Whitespace is presentation in Lexical; every "did the write land"
      // comparison uses the same normalization.
      const flatText = (text) => String(text || '').replace(/[\s\u00a0]+/g, '');
      installSettingsSync(ctx);
      // ── GenUI client (lazy) ──────────────────────────────────────────────
      // The GenUI renderer used to be inlined into this bundle (1.09 MB, 74%
      // of it) and applied synchronously before the skin revealed the composer.
      // It now ships as a package-local client chunk (client.genui.js) loaded
      // with require.async the first time a conversation is on screen; the
      // chunk registers the GenUI module through __ModuleLoader__, so
      // require('@changfenhuang/dsh-genui') resolves it. A host that ships
      // GenUI itself resolves that require immediately.
      let genuiModule = null;
      let disposeGenui = null;
      let genuiLoading = null;
      let genuiDisposed = false;
      let genuiObserver = null;
      const genuiOnConversation = () => Boolean(document.querySelector('[data-chat-flow], [data-conversation-session], [data-genui-tool]'));
      const applyGenui = (module) => {
        if (!module || genuiDisposed || genuiModule) return;
        genuiModule = module;
        fairyGenuiModule = module;
        try {
          if (typeof module.apply === 'function') disposeGenui = module.apply(ctx);
          // Host-owned basemap style (never from model JSON): Amap raster tiles
          // are GCJ-02, matching Amap MCP coordinates, so markers/routes line up.
          // Offline fallback remains when tiles fail or WebGL is unavailable.
          if (typeof module.setGenuiMapConfig === 'function') module.setGenuiMapConfig({ style: fairyMapStyle() });
        } catch (error) {
          console.warn('[fairy-skin] genui client bridge failed', error);
        }
      };
      // Older hosts without require.async still serve package-local chunks at
      // /plugins/<package>/client.<name>.js?rev=<entry rev>.
      const loadGenuiChunkScript = () => new Promise((resolve) => {
        const rev = (window.__DSH_BOOT__?.entries?.find((entry) => entry.id === 'dsh-fairy-skin')?.rev) || '';
        const script = document.createElement('script');
        script.async = true;
        script.src = '/plugins/dsh-fairy-skin/client.genui.js' + (rev ? '?rev=' + encodeURIComponent(rev) : '');
        script.addEventListener('load', () => {
          try { require('./client.genui.js'); resolve(true); } catch (error) { resolve(false); }
        }, { once: true });
        script.addEventListener('error', () => resolve(false), { once: true });
        document.head.appendChild(script);
      });
      const requireGenui = () => {
        try { return require('@changfenhuang/dsh-genui'); } catch (error) { return null; }
      };
      const ensureGenui = () => {
        if (genuiModule || genuiDisposed) return;
        const registered = requireGenui();
        if (registered) { applyGenui(registered); return; }
        if (genuiLoading) return;
        genuiLoading = (typeof require.async === 'function'
          ? require.async('./client.genui.js').then(() => true, () => false)
          : loadGenuiChunkScript())
          .then((loaded) => {
            genuiLoading = null;
            if (!loaded) { console.warn('[fairy-skin] genui client chunk failed to load'); return; }
            if (genuiDisposed || genuiModule) return;
            applyGenui(requireGenui());
          });
      };
      const armGenui = () => {
        if (genuiModule || genuiDisposed) return;
        if (genuiOnConversation()) { window.setTimeout(() => { if (!genuiDisposed) ensureGenui(); }, 0); return; }
        if (typeof MutationObserver !== 'function') return;
        genuiObserver = new MutationObserver(() => {
          if (!genuiOnConversation()) return;
          genuiObserver?.disconnect();
          genuiObserver = null;
          window.setTimeout(ensureGenui, 0);
        });
        genuiObserver.observe(document.body, { childList: true, subtree: true });
      };
      armGenui();
      // Conversation map cards keep their tile switch, sidebar hand-off and
      // focus mirror regardless of which chunk owns the GenUI renderer.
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
      {
        const dispose = () => {
          genuiDisposed = true;
          try { genuiObserver?.disconnect(); } catch (error) { /* ignore */ }
          genuiObserver = null;
          try { disposeGenui?.(); } catch (error) { console.warn('[fairy-skin] genui dispose failed', error); }
          try { genuiModule?.setGenuiMapConfig?.(undefined); } catch (error) { /* module may be gone */ }
          disposeGenui = null;
        };
        if (ctx && typeof ctx.effect === 'function') ctx.effect(() => dispose, 'fairy-skin: genui client');
        else window.addEventListener('pagehide', dispose, { once: true });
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
        // no observers, no prefetch, no view sync — only the same master
        // switch, rendered in its inline off state.
        ROOT.setAttribute('data-fairy-skin', 'off');
        ROOT.setAttribute('data-fairy-disabled', '1');
        const disposers = [];
        if (ctx && ctx.slots) {
          try {
            disposers.push(ctx.slots.inject('settings.section', () => ctx.slots.register(
              { name: 'settings.section', priority: -1, id: 'fairy', order: 24, label: () => 'Fairy' },
              FairyMasterSwitch)));
          } catch (error) { console.warn('[fairy-skin] disabled switch registration failed', error); }
        }
        if (ctx && typeof ctx.effect === 'function') {
          ctx.effect(() => () => { for (const fn of disposers.splice(0)) { try { fn(); } catch (error) { /* ignore */ } } });
        }
        return;
      }
      // Startup restoration policy belongs to the skin only. With the skin
      // off the Host must keep its own remembered-Session behavior.
      // ui-workspace registers its service after this plugin applies, so retry
      // briefly instead of polling forever.
      let restoreTimer = 0;
      let restoreAttempts = 0;
      const armRestorePolicy = () => {
        let installed = false;
        try { installed = installRestorePolicy(ctx); } catch (error) { installed = false; }
        if (installed) return true;
        restoreAttempts += 1;
        // Back off from 250 ms to 2 s instead of 80 fixed 250 ms wakeups: the
        // service lands within the first second on a normal boot, and waiting
        // longer later costs nothing (the policy applies when it arrives).
        if (restoreAttempts >= 12) return true;
        const delay = Math.min(250 * 2 ** (restoreAttempts - 1), 2000);
        restoreTimer = window.setTimeout(() => { restoreTimer = 0; armRestorePolicy(); }, delay);
        return false;
      };
      armRestorePolicy();
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => { if (restoreTimer) { clearTimeout(restoreTimer); restoreTimer = 0; } });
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
      // The head script seeds the host's settings when available, so the
      // startup chain skips the hydration GET. Older hosts still reconcile the
      // localStorage mirror in the background.
      if (hostSettingsSeed) hostSyncState = 'synced';
      else hydrateSettingsFromHost();
      installWorkspaceViewSync(track);
      // The host prewarms its shared session scan; fetch the home snapshot as
      // soon as the client applies so the board never waits for slot mount.
      const homeWarmTimer = window.setTimeout(() => {
        if (!timersDisposed && !document.hidden && typeof prefetchFairyHome === 'function') prefetchFairyHome();
      }, 0);
      track(() => window.clearTimeout(homeWarmTimer));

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
        const coarse = coarsePointer();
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
      if (coarsePointer()) {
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
        if (!target || !target.closest || !target.closest(`${hostSelector('GRgSLq_primary')}, .fairy-send`)) return;
        suppressFocusAfterSend();
        // While a turn runs the primary is STOP, so a click is not a send.
        if (typeof queueRecallProbe === 'function'
          && (typeof ROOT === 'undefined' || !ROOT.hasAttribute('data-fairy-running'))) queueRecallProbe();
      };
      const afterSendKey = (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
        const target = event.target;
        const input = target && target.closest ? target.closest('[data-composer-input]') : null;
        if (!input) return;
        const text = composerInputText(input);
        if (!text.trim()) return;
        if (typeof queueRecallProbe === 'function') queueRecallProbe();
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
          const next = composerInputText(input);
          const card = input.closest('[data-composer-card]');
          const sending = card && card.querySelector(`${hostSelector('GRgSLq_primary')}[data-sending], ${hostSelector('GRgSLq_primary')}[aria-busy="true"]`);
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
          ? event.target.closest('.fairy-wing-l, .fairy-wing-r, .fairy-chip, .fairy-wrow-model, .fairy-wrow-think, .fairy-balance-action, .fairy-wave, .fairy-slider')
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

      // The effect half of the sheet (animations, transitions, compositing) is
      // its own immutable resource. The head script fetches it only for the
      // full-effects tier; this keeps a runtime tier change (or a missing head
      // link after HMR) in step, so low power never downloads or matches it.
      // The sheet and the interactive runtime are one on-demand pack: neither
      // is requested before the boot mark, and switching to low tears both
      // down. Once the script has run, the global is kept so a later switch
      // back to full reuses it; a low-tier visit never fetches either.
      const fxRev = '__FAIRY_FX_CSS_REV__';
      const fxHref = '/fairy-skin/early-fx.css?v=' + fxRev;
      const fxJsRev = '__FAIRY_FX_JS_REV__';
      const fxJsHref = '/fairy-skin/fx.js?v=' + fxJsRev;
      const fxSendSelector = hostSelector('GRgSLq_primary') + ',' + hostSelector('uV2eYG_primary');
      // Parsed once: syncFxSheet runs on every values frame and the href only
      // changes when a new build ships.
      let fxSheetRev = '';
      let fxCssReady = false;
      let fxJsState = 'idle';
      let fxActive = false;
      let fxStatus = '';
      const setFxStatus = (state) => {
        if (state === fxStatus) return;
        fxStatus = state;
        ROOT.setAttribute('data-fairy-fx-pkg', state);
        try { window.dispatchEvent(new Event('fairy-fx-status')); } catch (error) { /* ignore */ }
      };
      const deactivateFx = () => {
        if (!fxActive) return;
        fxActive = false;
        try { window.__fairyHighFx?.deactivate?.(); } catch (error) { console.warn('[fairy-skin] high effects teardown failed', error); }
      };
      const fxRuntimeReady = () => Boolean(window.__fairyHighFx && typeof window.__fairyHighFx.activate === 'function');
      const tryActivateFx = () => {
        if (fxActive) return;
        if (ROOT.getAttribute('data-fairy-fx') !== 'full') return;
        if (ROOT.getAttribute('data-fairy-perf') !== 'ready') return;
        if (!fxCssReady || fxJsState !== 'ready') return;
        if (!fxRuntimeReady()) { setFxStatus('error'); return; }
        try {
          window.__fairyHighFx.activate({ sendSelector: fxSendSelector });
          fxActive = true;
          setFxStatus('ready');
        } catch (error) {
          console.warn('[fairy-skin] high effects activation failed', error);
          setFxStatus('error');
        }
      };
      const hookFxSheet = (sheet) => {
        sheet.onload = () => { fxCssReady = true; tryActivateFx(); };
        sheet.onerror = () => { if (ROOT.getAttribute('data-fairy-fx') === 'full') setFxStatus('error'); };
      };
      const ensureFxSheet = () => {
        let sheet = document.getElementById('fairy-early-fx');
        if (!sheet) {
          sheet = document.createElement('link');
          sheet.id = 'fairy-early-fx';
          sheet.rel = 'stylesheet';
          sheet.href = fxHref;
          fxSheetRev = fxRev;
          fxCssReady = false;
          hookFxSheet(sheet);
          document.head.appendChild(sheet);
          return;
        }
        if (!fxSheetRev) {
          try { fxSheetRev = new URL(sheet.href, location.href).searchParams.get('v') || ''; } catch (error) { fxSheetRev = ''; }
        }
        if (fxSheetRev !== fxRev) {
          fxSheetRev = fxRev;
          fxCssReady = false;
          hookFxSheet(sheet);
          sheet.href = fxHref;
          return;
        }
        if (sheet.sheet) { fxCssReady = true; return; }
        if (!sheet.onload) hookFxSheet(sheet);
      };
      const ensureFxScript = () => {
        if (fxRuntimeReady()) { fxJsState = 'ready'; return; }
        if (fxJsState === 'loading') return;
        // A failed load stays failed until the retry affordance resets it;
        // every values pass calls syncFxSheet, so retrying here would hammer
        // the broken URL.
        if (fxJsState === 'error') return;
        let script = document.getElementById('fairy-high-fx');
        if (script) {
          let sameRev = false;
          try { sameRev = new URL(script.src, location.href).searchParams.get('v') === fxJsRev; } catch (error) { sameRev = false; }
          if (sameRev) { fxJsState = 'loading'; return; }
          script.remove();
        }
        script = document.createElement('script');
        script.id = 'fairy-high-fx';
        script.src = fxJsHref;
        script.async = true;
        script.addEventListener('load', () => {
          if (script.dataset.settled) return;
          script.dataset.settled = '1';
          if (fxRuntimeReady()) { fxJsState = 'ready'; tryActivateFx(); }
          else { fxJsState = 'error'; setFxStatus('error'); }
        });
        script.addEventListener('error', () => {
          if (script.dataset.settled) return;
          script.dataset.settled = '1';
          script.remove();
          fxJsState = 'error';
          setFxStatus('error');
        });
        fxJsState = 'loading';
        if (fxStatus !== 'error') setFxStatus('loading');
        document.head.appendChild(script);
      };
      const syncFxSheet = (level) => {
        if (level !== 'full') {
          const sheet = document.getElementById('fairy-early-fx');
          if (sheet) { sheet.onload = null; sheet.onerror = null; sheet.remove(); }
          const script = document.getElementById('fairy-high-fx');
          if (script) script.remove();
          fxSheetRev = '';
          fxCssReady = false;
          deactivateFx();
          // A switched-off load must never leave the state machine stuck on
          // 'loading' (the tag was removed, so its load event may never fire).
          fxJsState = fxRuntimeReady() ? 'ready' : 'idle';
          setFxStatus('off');
          return;
        }
        if (fxActive) return;
        // The pack is not needed for the first paint: wait until the boot mark
        // is released so its rules and runtime do not take part in early style
        // recalculation. Older hosts may have preloaded the sheet; it is
        // reused once ready.
        if (ROOT.getAttribute('data-fairy-perf') !== 'ready') return;
        ensureFxSheet();
        if (fxJsState !== 'ready') ensureFxScript();
        tryActivateFx();
      };
      const retryFx = () => {
        if (ROOT.getAttribute('data-fairy-fx') !== 'full') return;
        const script = document.getElementById('fairy-high-fx');
        if (script) script.remove();
        if (!fxRuntimeReady()) fxJsState = 'idle';
        const sheet = document.getElementById('fairy-early-fx');
        if (sheet) { sheet.onload = null; sheet.onerror = null; sheet.remove(); }
        fxSheetRev = '';
        fxCssReady = false;
        fxStatus = '';
        setFxStatus('loading');
        syncFxSheet('full');
      };
      window.__fairyRetryFx = retryFx;
      track(() => {
        if (window.__fairyRetryFx === retryFx) delete window.__fairyRetryFx;
        deactivateFx();
        const sheet = document.getElementById('fairy-early-fx');
        if (sheet) { sheet.onload = null; sheet.onerror = null; sheet.remove(); }
        const script = document.getElementById('fairy-high-fx');
        if (script) script.remove();
      });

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
      let onBootReady = null;
      const markReady = () => {
        if (ROOT.getAttribute('data-fairy-perf') === 'ready') return;
        ROOT.setAttribute('data-fairy-perf', 'ready');
        bootMarks.ready = Math.round(performance.now());
        syncFxSheet(ROOT.getAttribute('data-fairy-fx') === 'full' ? 'full' : 'low');
        if (typeof restartBlink === 'function') restartBlink();
        if (onBootReady) onBootReady();
      };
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
        // Wait for the decorated card, not just the Host's: the wings, phone
        // rows and compact composition are already in place by then, so the
        // first visible frame is the final one.
        if (!document.querySelector('[data-fairy-composer]')) return false;
        ROOT.setAttribute('data-fairy-ready', 'watchdog');
        return true;
      };
      // One immediate check catches a card that mounted before this observer;
      // the observer catches every later mount, so no polling is needed.
      revealGate();
      // Safety net only: if decoration keeps throwing, a mounted card must not
      // stay hidden behind the gate. Long enough to never race a normal load.
      const gateWatchdog = window.setTimeout(() => {
        if (!ROOT.hasAttribute('data-fairy-ready') && document.querySelector('[data-composer-card]')) {
          ROOT.setAttribute('data-fairy-ready', 'watchdog');
        }
      }, 4000);
      track(() => window.clearTimeout(gateWatchdog));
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
      // Mermaid renders a static SVG; make flowcharts operable in place
      // (drag/zoom/focus) without patching the hash-locked GenUI bundle.
      try {
        track(installDiagramInteractivity());
      } catch (error) {
        console.warn('[fairy-skin] diagram interactivity failed', error);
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
        // One helper per sidebar page: the shared glyph, the entry order and
        // the main-slot page key all come from the same record, so the two
        // entries can no longer drift.
        const registerPanelEntry = ({ id, label, order, icon, page }) => {
          register('sidebar.panellist', (props) => h(FairyNavIcon, { kind: icon, size: props && props.size }),
            { id, order, label: () => label });
          if (page) register('main', page, { key: id });
        };
        register('sidebar.brand.mark', FairyBrandEye);
        register('sidebar.brand.name', FairyBrandName);
        register('conversation.hero.brand.mark', FairyHero);
        register('sidebar.footer.action', FairyFooterBalanceAction, { id: 'fairy-footer', order: 29 });
        registerPanelEntry({ id: 'session-manager', label: '会话与工作区', order: 24, icon: 'sessions', page: FairySessionManagerPage });
        registerPanelEntry({ id: 'fairy-todos', label: '待办', order: 26, icon: 'todos', page: FairyTodoPage });
        register('settings.section', FairySettingsCard, { id: 'fairy', order: 24, label: () => 'Fairy' });

        // Right-sidebar map tab. Registered through optional injection so a
        // client without the right sidebar keeps every other Fairy feature.
        // The conversation map card's 「侧栏」 button opens this kind, and the
        // right sidebar's guide lists it directly.
        try {
          if (typeof ctx.inject === 'function') {
            const stopInject = ctx.inject(['sidebarRightTabs', 'sidebarRight'], (scope) => {
              try {
                fairySidebarRight = scope.sidebarRight || null;
                const tabs = scope.sidebarRightTabs;
                if (tabs && typeof tabs.register === 'function') {
                  track(tabs.register({
                    id: FAIRY_MAP_TAB_ID,
                    kind: FAIRY_MAP_TAB_KIND,
                    keepMounted: true,
                    title: () => '地图',
                    guide: [{
                      id: 'fairy-map',
                      order: 30,
                      title: () => '地图',
                      description: () => '搜索地点、规划路线、切换底图',
                      icon: (props) => h(FairyNavIcon, { kind: 'map', size: props && props.size }),
                    }],
                  }));
                }
                if (scope.slots && typeof scope.slots.register === 'function') {
                  track(scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
                    name: 'sidebar.right.pane.tab',
                    key: FAIRY_MAP_TAB_ID,
                  }, FairyMapTabBody)));
                }
              } catch (error) {
                console.warn('[fairy-skin] sidebar map tab registration failed', error);
              }
            });
            if (typeof stopInject === 'function') track(stopInject);
          }
        } catch (error) {
          console.warn('[fairy-skin] sidebar map tab injection failed', error);
        }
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
          const button = [...document.querySelectorAll(`${hostSelector('wtg9ga_panelEntry')} button`)]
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
      let smDisposed = false;
      let smManager = null;
      let smScript = null;
      let finishSmLoad = null;
      const ensureSessionManager = () => {
        if (smDisposed) return Promise.resolve(false);
        if (smManager && window.__fairySessionManager === smManager) return Promise.resolve(true);
        if (smLoading) return smLoading;
        smLoading = new Promise((resolve) => {
          finishSmLoad = resolve;
          const materialize = () => {
            if (smDisposed) { resolve(false); return; }
            try {
              const factory = window.__fairySessionManagerFactory;
              if (typeof factory !== 'function') throw new Error('session manager factory missing');
              // ui-primitives is a regular client module row, so the manager's
              // own require resolves like every other shared module.
              const manager = factory(require);
              smManager = manager;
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
          // The factory is stateless code; an HMR generation can reuse it,
          // but must create its own manager child fiber and exported record.
          if (typeof window.__fairySessionManagerFactory === 'function') { materialize(); return; }
          const script = document.createElement('script');
          smScript = script;
          script.src = '/fairy-skin/session-manager-client.js?v=__FAIRY_SM_VERSION__';
          script.async = true;
          const dropScript = () => { if (smScript === script) smScript = null; script.remove(); };
          script.onload = () => { dropScript(); materialize(); };
          script.onerror = () => { dropScript(); resolve(false); };
          document.head.appendChild(script);
        }).finally(() => { smLoading = null; finishSmLoad = null; });
        return smLoading;
      };
      window.__fairyEnsureSessionManager = ensureSessionManager;
      track(() => {
        smDisposed = true;
        finishSmLoad?.(false);
        if (smScript) { smScript.onload = null; smScript.onerror = null; smScript.remove(); }
        if (window.__fairyEnsureSessionManager === ensureSessionManager) delete window.__fairyEnsureSessionManager;
        if (smManager && window.__fairySessionManager === smManager) {
          delete window.__fairySessionManager;
          delete window.__fairySessionManagerLoaded;
        }
      });
      // No idle prefetch of the 417KB manager chunk: it loads only when the
      // manager page opens, so a homepage visit pays neither the download and
      // parse nor its background update-check requests.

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
        syncFxSheet(nextFx);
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
      const workspaceTrigger = () => document.querySelector(`${hostSelector('an3WzG_heroWorkspaceRow')} button${hostSelector('WOwLGG_workspace')}`) || document.querySelector(`button${hostSelector('WOwLGG_workspace')}`) || null;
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
      // 附件、命令 都不得为了完成动作去聚焦输入框：聚焦会呼出输入法，
      // 正是这两个快捷入口要避免的。需要原生 "+" 菜单时只在编辑器已经
      // 聚焦的情况下复用它，绝不主动抢焦点。
      const composerFocused = (card) => {
        const active = document.activeElement;
        if (!active || !active.closest) return false;
        const input = active.closest('[data-composer-input]');
        return !!(input && (!card || card.contains(input)));
      };
      // A chip click moves focus to the chip itself before its click handler
      // runs, so read the editor's focus on pointerdown (before that default
      // action) and let the click consume the reading.
      let toolsPointerFocused = false;
      const armToolsFocus = (node, card) => node.addEventListener('pointerdown', () => {
        toolsPointerFocused = composerFocused(card);
      }, true);
      const takeToolsFocus = (card) => {
        const focused = toolsPointerFocused || composerFocused(card);
        toolsPointerFocused = false;
        return focused;
      };
      const openAttachmentPicker = (card) => {
        const input = card?.querySelector('input[type="file"]');
        if (input) { input.click(); return true; }
        // The "+" menu focuses the editor, so it is only a fallback while the
        // composer already owns focus; otherwise the file entry stays closed.
        if (!takeToolsFocus(card)) { showFairyToast('先点输入框，再添加文件'); return false; }
        const add = card?.querySelector(hostSelector('GRgSLq_add')) || document.querySelector(hostSelector('GRgSLq_add'));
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
        'Standard mode': '传统模式',
        'Legacy mode': '传统模式',
        'Agent mode': '智能体模式',
        'PTC mode': '智能体模式',
        'Chat mode': '聊天模式',
        'Creator mode': '创造模式',
        'Minimal mode': '极简模式',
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
      // The agentPreset projection carries only the preset id; DSH's roster
      // names live in its own client. Cover the built-ins and let a custom
      // preset fall back to its id when no chip or header label is on screen.
      // DSH 0.4.x renamed the built-in labels: ptc is now Agent mode (智能体模式) and
      // standard is the legacy mode (传统模式). Keep the ids from the projection.
      const PRESET_NAMES = { standard: '传统模式', ptc: '智能体模式', chat: '聊天模式', cordis: '创造模式', minimal: '极简模式' };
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
        // Only pay for a computed-style read when the inline value is absent.
        const name = inline || (typeof getComputedStyle === 'function' ? (getComputedStyle(node).anchorName || '') : '');
        return name === 'none' ? '' : name;
      };
      const readPortalAnchor = (portal) => {
        if (!portal) return '';
        const inline = portal.style && portal.style.getPropertyValue ? portal.style.getPropertyValue('position-anchor') : '';
        const name = inline || (typeof getComputedStyle === 'function' ? (getComputedStyle(portal).positionAnchor || '') : '');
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
        clearActiveNativeAnchor();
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
        // DSH 0.4.1 moved the preset picker into the conversation header. The
        // old composer/hero seat no longer exists, so prefer the visible header
        // preset trigger and keep the legacy seats as a fallback for old hosts.
        const header = [...document.querySelectorAll('[data-slot="conversation.header"]')]
          .find((node) => !node.closest('[data-sidebar-chat]'))
          || document.querySelector('[data-slot="conversation.header"]');
        const headerTrigger = header?.querySelector(
          '[data-slot="conversation.session.header.actions"] [data-plugin="@deepseek-ai/dsh-client-ui-agent-preset"] .dscfja_label, ' +
          '[data-slot="conversation.session.header.actions"] .dscfja_label',
        ) || null;
        const seats = [...document.querySelectorAll(hostSelector('m2hUqa_seat'))];
        const trigger = headerTrigger
          || seats.find((node) => node.closest('[data-fairy-composer]'))
          || seats[0]
          || null;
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
      let inputGripFrame = 0;
      const scheduleInputGrip = () => {
        if (inputGripFrame || !placeInputGrip) return;
        inputGripFrame = window.requestAnimationFrame(() => {
          inputGripFrame = 0;
          placeInputGrip?.();
        });
      };
      let thinkManualUntil = 0;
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
      const composerCardNode = passComposerCard;
      const composerInputNode = () => {
        const card = composerCardNode();
        return card ? card.querySelector('[data-composer-input]') : null;
      };
      const readComposerText = () => {
        return composerInputText(composerInputNode());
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
        const same = () => flatText(readComposerText()) === flatText(value);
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
      // A Lexical delete can report success and still keep the draft. Warning
      // after the fact is the safe minimum: the message is already queued or
      // scheduled, so silently leaving the text invites a duplicate send.
      const ensureDraftCleared = (sentText) => {
        window.setTimeout(() => {
          if (flatText(readComposerText()) === flatText(sentText)) {
            showFairyToast('输入框未清空，请手动清空以免重复发送');
          }
        }, 600);
      };

      // ── recall a prompt the Agent has not claimed yet ───────────────────
      // The Host owns the pending occurrences (`inbox` projection) and the
      // pending bubbles render from that projection on every device. The
      // action therefore derives from Host state alone: no floating geometry
      // and no per-tab "seen" baseline, so a message queued on one device
      // offers the same recall on another, inside the message's own action
      // row next to Copy.
      const recallFlow = () => {
        const card = composerCardNode();
        const host = (card && card.closest('[data-conversation-session]'))
          || (card && card.closest(hostSelector('mP3x-q_mainPanel')))
          || document.querySelector(hostSelector('mP3x-q_mainPanel'));
        return (host && host.querySelector('[data-chat-flow]')) || document.querySelector('[data-chat-flow]');
      };
      const recallRowsOf = (binding) => {
        try {
          const face = binding && binding.session && binding.session.projections
            && binding.session.projections.faceOf('inbox');
          const value = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : null;
          // `next-turn` holds ordinary queued prompts; `next-step` holds
          // steering occurrences that wait for the current step to finish.
          const queued = value && value['next-turn'];
          const steering = value && value['next-step'];
          return [
            ...(Array.isArray(queued) ? queued : []),
            ...(Array.isArray(steering) ? steering : []),
          ].filter((row) => row && row.source && row.source.kind === 'user');
        } catch (error) { return []; }
      };
      const recallPayloadOf = (row) => {
        const parts = row && Array.isArray(row.content) ? row.content : [];
        const text = parts.filter((part) => part && part.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text).join('\n').trim();
        // Image/file blocks are durable references this affordance cannot put
        // back into the composer. Removing such a row would delete them.
        const hasAttachment = parts.some((part) => part && (part.type === 'image' || part.type === 'file'));
        return { text, hasAttachment };
      };
      const recallText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const recallMatch = (rows, text) => {
        if (!text) return null;
        const usable = rows.filter((row) => {
          const payload = recallPayloadOf(row);
          // Attachments cannot be restored from the queue row; never offer a
          // recall that would delete them.
          return payload.text.length > 0 && !payload.hasAttachment;
        });
        const exact = usable.find((row) => recallText(recallPayloadOf(row).text) === text);
        if (exact) return exact;
        // Long prompts are rendered paged or ellipsized in places; compare a
        // stable prefix as well as the exact string.
        return usable.find((row) => {
          const rowText = recallText(recallPayloadOf(row).text);
          return text.length > 16 && rowText.length > 16
            && (rowText.startsWith(text.slice(0, 48)) || text.startsWith(rowText.slice(0, 48)));
        }) || null;
      };
      const recallBubbleText = (bubble) => {
        const body = bubble.querySelector('[data-message-bubble]') || bubble;
        return recallText(body.textContent);
      };
      // Host-pending steering rows and local submission echoes are the only
      // bubbles that can still be pending; a durable row is already claimed.
      const recallBubbles = () => {
        const flow = recallFlow();
        if (!flow) return [];
        return [...flow.querySelectorAll('[data-pending-steering], [data-submission-echo]')];
      };
      const recallActionsOf = (bubble) => bubble.querySelector('[data-clock="start"]');
      const recallSessionBinding = () => {
        const sessionId = activeSessionId();
        if (!sessionId) return null;
        const sessions = ctx.get('sessions');
        const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : null;
        if (!binding) return null;
        // A one-shot subagent cannot mutate its queue; the stock dock hides
        // the actions there for the same reason.
        const snapshot = typeof binding.session.getSnapshot === 'function'
          ? binding.session.getSnapshot() : null;
        if (snapshot && snapshot.subagent && snapshot.subagent.address
          && snapshot.subagent.address.mode !== 'continuable') return null;
        return binding;
      };
      let recallProbes = [];
      const makeRecallButton = (bubble) => {
        const button = make('button', 'fairy-recall', {
          type: 'button', 'aria-label': '撤回刚发送的消息', title: '撤回刚发送的消息',
        });
        button.textContent = '撤回';
        button.addEventListener('click', async (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (button.disabled) return;
          const binding = recallSessionBinding();
          const row = binding ? recallMatch(recallRowsOf(binding), recallBubbleText(bubble)) : null;
          if (!binding || !row) {
            showFairyToast('已被读取，无法撤回');
            reconcileRecall();
            return;
          }
          const text = recallPayloadOf(row).text;
          button.disabled = true;
          let result = null;
          try { result = await binding.session.updateQueue(row.id, { kind: 'remove' }); } catch (error) { result = null; }
          if (result && result.ok) {
            if (text && !readComposerText().trim()) {
              writeComposerTextVerified(text).then((restored) => {
                if (!restored) showFairyToast('已撤回，但草稿恢复失败');
              }).catch(() => {});
            }
            showFairyToast('已撤回');
          } else {
            const code = result && result.error && result.error.code ? String(result.error.code) : '';
            showFairyToast(code.indexOf('not-found') >= 0 ? '已被读取，无法撤回' : '撤回失败');
          }
          reconcileRecall();
        });
        return button;
      };
      // Reconcile against the Host inbox instead of positioning anything: a
      // pending bubble keeps the action while its occurrence is pending and
      // loses it the moment the Agent claims the row or the bubble unmounts.
      // Driven by the inbox subscription, the brief post-send probes and the
      // slow heartbeat; there is no private poll.
      const reconcileRecall = () => {
        const bubbles = recallBubbles();
        // No pending bubble in the current flow: do not pay for a Session
        // binding read and inbox snapshot every heartbeat.
        if (!bubbles.length) return;
        const binding = recallSessionBinding();
        const rows = binding ? recallRowsOf(binding) : [];
        for (const bubble of bubbles) {
          const actions = recallActionsOf(bubble);
          if (!actions) continue;
          const row = recallMatch(rows, recallBubbleText(bubble));
          const button = actions.querySelector(':scope > .fairy-recall');
          if (!row) { if (button) button.remove(); continue; }
          if (!button) actions.appendChild(makeRecallButton(bubble));
        }
      };
      const queueRecallProbe = () => {
        // The bubble mounts a few frames after the send and the Host
        // occurrence arrives asynchronously; probe briefly, then let the
        // inbox subscription and heartbeat keep the action honest.
        for (const timer of recallProbes) window.clearTimeout(timer);
        recallProbes = [];
        reconcileRecall();
        for (const delay of [180, 450, 900, 1500]) {
          recallProbes.push(window.setTimeout(reconcileRecall, delay));
        }
      };
      if (typeof track === 'function') {
        track(() => {
          for (const timer of recallProbes) window.clearTimeout(timer);
          recallProbes = [];
        });
      }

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
        const buttonRef = React.useRef(null);
        const [busy, setBusy] = React.useState(false);
        const [undo, setUndo] = React.useState(null);
        // Retained conversations keep this slot mounted. Watch only this
        // button's editor, so typing in another conversation cannot consume
        // its Undo snapshot. Lexical changes are local DOM mutations as well
        // as input events; coalesce both signals instead of polling globally.
        React.useEffect(() => {
          if (!undo) return undefined;
          const card = buttonRef.current?.closest('[data-composer-card]');
          if (!card) return undefined;
          let frame = 0;
          const check = () => {
            frame = 0;
            if (!card.isConnected) return;
            const input = card.querySelector('[data-composer-input]');
            if (!input) return;
            const now = composerInputText(input).trim();
            if (now !== undo.optimized && optimizeDiverged(now, undo.optimized)) setUndo(null);
          };
          const schedule = () => { if (!frame) frame = window.requestAnimationFrame(check); };
          const observer = new MutationObserver((records) => {
            if (records.some((record) => {
              const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
              return target?.closest('[data-composer-input]') || [...record.addedNodes, ...record.removedNodes].some((node) =>
                node.nodeType === 1 && (node.matches('[data-composer-input]') || node.querySelector('[data-composer-input]')));
            })) schedule();
          });
          observer.observe(card, { childList: true, subtree: true, characterData: true });
          card.addEventListener('input', schedule, true);
          return () => {
            if (frame) window.cancelAnimationFrame(frame);
            observer.disconnect();
            card.removeEventListener('input', schedule, true);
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
            if (flatText(optimized) === flatText(text)) {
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
          ref: buttonRef,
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
      // (GRgSLq_add → toggleCommandMenu), which anchors the slash menu at the
      // caret WITHOUT rewriting the draft. Fairy's 命令 chip used to call
      // writeComposerText('/'), whose Lexical path selects the whole editor and
      // replaces it: everything typed before the click was gone. Prefer the
      // native control; only the empty composer (hero, no retained session yet)
      // falls back to writing "/", and a non-empty draft is never destroyed.
      const openCommandMenu = (card) => {
        const root = card || composerCardNode();
        const add = root ? root.querySelector(`button${hostSelector('GRgSLq_add')}`) : null;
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
        placeFloating(timerPop, anchor, { width: 320 });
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
        if (preview && preview.title !== (next.error || next.text)) preview.title = next.error || next.text;
        if (meta && meta.textContent !== metaText) meta.textContent = metaText;
        const metaTitle = '查看本对话 ' + items.length + ' 条定时消息';
        if (meta && meta.title !== metaTitle) meta.title = metaTitle;
        timerBar.querySelectorAll('.fairy-timer-act').forEach((btn) => {
          if (btn.textContent === '改时间' || btn.textContent === '直接发送' || btn.textContent === '撤回' || btn.textContent === '删除') {
            const disabled = next.state === 'sending';
            if (btn.disabled !== disabled) btn.disabled = disabled;
            const tip = items.length > 1 ? '对最近一条 ' + fmtClock(next.at) + ' 的定时消息' : fmtClock(next.at) + ' 的定时消息';
            const title = btn.textContent + '（' + tip + '）';
            if (btn.title !== title) btn.title = title;
          }
        });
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
          ensureDraftCleared(text);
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
        const menuCard = anchor && anchor.closest ? anchor.closest('[data-composer-card]') : null;
        const menuSessionId = (menuCard && cardSessionId(menuCard)) || activeSessionId();
        const menu = make('div', 'fairy-send-menu', { 'data-open': '' });
        const queue = make('button', 'fairy-send-menu-item', { type: 'button' }); queue.textContent = '排队发送';
        queue.addEventListener('click', async (event) => {
          event.preventDefault(); event.stopPropagation();
          menu.remove();
          const text = readComposerText();
          if (!text.trim()) { showFairyToast('请先输入要发送的内容'); return; }
          const card = menuCard || composerCardNode();
          const attachmentSlot = card && card.querySelector('[data-slot="conversation.input.attachments"]');
          if (attachmentSlot && attachmentSlot.childElementCount) {
            showFairyToast('排队发送仅支持文字，请先移除附件');
            return;
          }
          // Use the host's own queue mode instead of clicking the send button:
          // a click follows the "繁忙时发送行为" setting (often 插话), which is
          // why 排队发送 used to fire immediately.
          try {
            const sessions = ctx.get('sessions');
            const sessionId = menuSessionId || activeSessionId();
            const binding = sessionId && sessions && sessions.binding && sessions.binding(sessionId);
            const session = binding && binding.session;
            if (session && typeof session.prompt === 'function') {
              const result = await session.prompt([{ type: 'text', text }], 'queue');
              if (result && result.ok) {
                if (activeSessionId() === sessionId && visibleSessionId() === sessionId && readComposerText() === text) {
                  writeComposerText('');
                  suppressFocusAfterSend();
                  ensureDraftCleared(text);
                }
                showFairyToast('已排队发送');
              } else {
                showFairyToast('排队失败：' + ((result && result.error && result.error.code) || '未知错误'));
              }
            } else {
              showFairyToast('排队发送不可用，请使用原生发送');
            }
          } catch (error) { showFairyToast('排队失败，请重试'); }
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
        const nodes = document.querySelectorAll('.fairy-model-pop[data-open], .fairy-ctx-pop[data-open], .fairy-mthink-pop[data-open], .fairy-send-menu, .fairy-timer-pop');
        for (const node of nodes) {
          if (node.classList.contains('fairy-send-menu') || node.classList.contains('fairy-timer-pop')) node.remove();
          else node.removeAttribute('data-open');
        }
        timerPop = null;
      };
      let inputs = {};
      // Eye alignment measures the outer box only. All float motion lives on
      // the inner `.fairy-eye-motion` layer, so the rect never includes an
      // animation phase; every read happens before the first write. Observers
      // and home mutations only mark it dirty, so a frame measures once.
      let heroEyeDirty = true;
      let heroEyeFrame = 0;
      const centerHeroEye = () => {
        const hero = q('.fairy-hero');
        // Both variables are only consumed inside the hero subtree, so write
        // them there instead of on <html>: a root style write invalidated the
        // whole 1.9MB document (measured ~460ms of style recalc per write),
        // while a hero-scoped one only touches the hero.
        const fxHost = hero || ROOT;
        if (ROOT.getAttribute('data-fairy-surface') !== 'hero') {
          if (fxHost.style.getPropertyValue('--fairy-hero-lift')) fxHost.style.removeProperty('--fairy-hero-lift');
          if (fxHost.style.getPropertyValue('--fairy-eye-shift-x')) fxHost.style.removeProperty('--fairy-eye-shift-x');
          if (fxHost !== ROOT) {
            if (ROOT.style.getPropertyValue('--fairy-hero-lift')) ROOT.style.removeProperty('--fairy-hero-lift');
            if (ROOT.style.getPropertyValue('--fairy-eye-shift-x')) ROOT.style.removeProperty('--fairy-eye-shift-x');
          }
          return;
        }
        const eye = q('.fairy-hero-eye');
        const composer = q('[data-fairy-composer]');
        if (!hero || !eye || !composer) return;
        const home = ROOT.getAttribute('data-fairy-home') === 'on';
        const heroRect = hero.getBoundingClientRect();
        const eyeRect = eye.getBoundingClientRect();
        const previousLift = parseFloat(fxHost.style.getPropertyValue('--fairy-hero-lift')) || 0;
        // The hero eases between lifts in the full-effects sheet. Measure
        // from its actual computed translation, not the target custom
        // property, or a mid-transition read would feed the interpolation back
        // into the next lift calculation.
        let currentLift = previousLift;
        try {
          const rawTransform = typeof getComputedStyle === 'function' ? getComputedStyle(hero).transform : 'none';
          if (!rawTransform || rawTransform === 'none') currentLift = 0;
          else if (typeof window.DOMMatrixReadOnly === 'function') currentLift = new window.DOMMatrixReadOnly(rawTransform).m42 || 0;
          else {
            const parts = rawTransform.slice(rawTransform.indexOf('(') + 1, -1).split(',');
            currentLift = parseFloat(parts[rawTransform.startsWith('matrix3d') ? 13 : 5]) || 0;
          }
        } catch (error) { currentLift = previousLift; }
        const appliedShift = parseFloat(fxHost.style.getPropertyValue('--fairy-eye-shift-x')) || 0;
        let shiftX = 0;
        // Align the eye to the gap between two side-by-side home cards. The
        // target is relative to the hero's own centre, never the eye's already
        // shifted rect (that made a fresh pass read its own residual shift).
        if (home) {
          const leftCard = q('.fairy-home-col-left .fairy-home-panel');
          const rightCard = q('.fairy-home-col-right .fairy-home-panel');
          if (leftCard && rightCard) {
            const leftRect = leftCard.getBoundingClientRect();
            const rightRect = rightCard.getBoundingClientRect();
            // Stacked / single-column cards have no centre gap; the eye keeps
            // the hero's own centre instead of being pushed sideways.
            const sideBySide = rightRect.left >= leftRect.right - 1
              && Math.min(leftRect.bottom, rightRect.bottom) > Math.max(leftRect.top, rightRect.top);
            if (sideBySide) {
              const gapCenter = (leftRect.right + rightRect.left) / 2;
              shiftX = Math.round(gapCenter - (heroRect.left + heroRect.width / 2));
            }
          }
        }
        const body = q(hostSelector('an3WzG_scrollBody')) || q(hostSelector('WOwLGG_root'));
        const top = Math.max(0, body ? body.getBoundingClientRect().top : 0);
        const composerTop = composer.getBoundingClientRect().top;
        // All measurements are done; write the horizontal lock first.
        if (shiftX === 0) {
          if (fxHost.style.getPropertyValue('--fairy-eye-shift-x')) fxHost.style.removeProperty('--fairy-eye-shift-x');
        } else if (Math.round(appliedShift) !== shiftX) {
          fxHost.style.setProperty('--fairy-eye-shift-x', shiftX + 'px');
        }
        if (composerTop <= top + 80) return;
        // With the home board under the eye the pair owns most of the column,
        // so anchor it near the top instead of centring the eye alone.
        const ratio = home ? 0.18 : 0.42;
        const target = top + (composerTop - top) * ratio;
        // The hero itself carries the translate, so remove the previous lift
        // arithmetically instead of writing 0 and forcing a layout readback.
        const baseCenter = eyeRect.top + eyeRect.height / 2 - currentLift;
        let lift = Math.round(Math.max(-520, Math.min(260, target - baseCenter)));
        // The whole hero (eye + board on home) carries this translate. A
        // negative lift that pulls its base top above the content viewport
        // slips the eye under the header; clamp the lift at the header's
        // lower edge instead of letting the centering target win.
        const baseTop = heroRect.top - currentLift;
        const minTop = top + 8;
        const floorLift = Math.ceil(minTop - baseTop);
        if (lift < floorLift) lift = floorLift;
        // Deadband: sub-pixel rounding used to flip the lift between N and N±1
        // on every runValues pass, which read as the hero twitching by a pixel.
        if (Math.abs(lift - previousLift) < 2) return;
        const liftText = lift + 'px';
        if (fxHost.style.getPropertyValue('--fairy-hero-lift') !== liftText) fxHost.style.setProperty('--fairy-hero-lift', liftText);
      };
      const flushHeroEye = () => {
        heroEyeFrame = 0;
        if (timersDisposed || !heroEyeDirty) return;
        heroEyeDirty = false;
        if (ROOT.getAttribute('data-fairy-surface') === 'hero') centerHeroEye();
      };
      const markHeroEyeDirty = () => {
        heroEyeDirty = true;
        if (timersDisposed || heroEyeFrame) return;
        heroEyeFrame = window.requestAnimationFrame(flushHeroEye);
      };
      let chatWidthObserver = null;
      let chatWidthPanelObserver = null;
      let chatWidthAsideObserver = null;
      let chatWidthColumn = null;
      let chatWidthBody = null;
      let chatWidthObservedBody = null;
      let chatWidthObservedAside = null;
      let widthDragging = false;
      let applyPreferredChatWidth = null;
      const CHAT_WIDTH_PRESETS = { standard: 880, wide: 1080, full: 0 };
      const CHAT_WIDTH_MIN = 360;
      const CHAT_PANEL_GAP = 16;
      const CHAT_GRIP_EDGE_BUDGET = 176;
      const CHAT_WIDTH_CUSTOM_MAX = 2400;
      // The Host's SessionPanel dock probe reserves clear 40 + edge 8 +
      // minimum panel 300 + composer clearance 16 + spare 16 = 380px before
      // it lets the panel dock. One extra pixel absorbs DOM rounding.
      const CHAT_DOCK_RESERVE = 380;
      const HOST_WIDTH_PREF_KEY = 'dsh.conversation.contentWidth';

      const isEmbeddedConversation = (node) => {
        if (!node || !node.closest) return false;
        if (node.closest('[data-sidebar-chat]')) return true;
        const body = node.closest('[data-conversation-content]');
        return body?.getAttribute('data-conversation-variant') === 'embedded';
      };
      /** Grips need the host's 176px horizontal edge budget and no compact layout. */
      const chatWidthGripsAllowed = () => {
        if (window.innerWidth <= 600) return false;
        if (coarsePointer() || noHoverPointer()) return false;
        // Keep the dragged grip until pointer release, even if the pointer
        // temporarily pushes the column to the edge and the budget reaches 0.
        if (widthDragging) return true;
        if (ROOT.hasAttribute('data-fairy-compact')) return false;
        const col = chatWidthColumn;
        const body = chatWidthBody;
        if (!col || !body || !col.isConnected || !body.isConnected) return false;
        const columnWidth = col.getBoundingClientRect().width;
        const bodyWidth = body.clientWidth;
        if (!Number.isFinite(columnWidth) || columnWidth <= 0) return false;
        if (!Number.isFinite(bodyWidth) || bodyWidth <= 0) return false;
        return bodyWidth - columnWidth >= CHAT_GRIP_EDGE_BUDGET;
      };
      const dropChatGrips = () => {
        widthDragging = false;
        for (const node of document.querySelectorAll('.fairy-chat-resizer')) {
          if (node.isConnected) node.remove();
        }
      };
      const clearWidthOverride = (body, col) => {
        widthDragging = false;
        if (body?.hasAttribute('data-fairy-chat-width')) body.removeAttribute('data-fairy-chat-width');
        if (body?.style.getPropertyValue('--fairy-chat-width')) body.style.removeProperty('--fairy-chat-width');
        if (col) {
          delete col.dataset.fairyIntendedW;
          if (col.style.width) col.style.removeProperty('width');
          if (col.style.maxWidth) col.style.removeProperty('max-width');
          const scrollBody = col.closest('[data-conversation-scroll]');
          if (scrollBody?.style.getPropertyValue('--dsh-chat-end-inset')) {
            scrollBody.style.removeProperty('--dsh-chat-end-inset');
          }
        }
      };
      const forgetHostWidthPreference = () => {
        try { window.localStorage.removeItem(HOST_WIDTH_PREF_KEY); } catch (error) { /* ignore */ }
      };

      /**
       * Width controller (DSH 0.4.x).
       *
       * The host has three different centering rules driven by the current
       * content width and the docked session panel; changing width across the
       * thresholds makes the column jump and the transcript flicker. Fairy
       * replaces that with one fixed frame per panel layout:
       *
       *   frame = the body area left of any visible docked session panel
       *   inset = constant for the panel geometry, never derived from width
       *   column = centered inside that frame for every width
       *
       * Dragging converts the pointer's edge position through the frame center
       * (width = 2 * distance from center), so both sides stay symmetric and the
       * grabbed edge follows the pointer. The inset/column width are written
       * atomically from the measured frame; no host thresholds participate.
       */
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
        const allColumns = [...document.querySelectorAll(hostSelector('V4vHZW_column'))];
        const columns = allColumns.filter((node) => visible(node) && !isEmbeddedConversation(node));
        const sessionId = activeSessionId();
        const card = composerCardNode();
        const col = columns.find((node) => sessionId && node.closest('[data-conversation-session]')?.getAttribute('data-conversation-session') === sessionId)
          || columns.find((node) => card && node.contains(card))
          || columns[0]
          || null;
        if (!col) {
          chatWidthObserver?.disconnect(); chatWidthObserver = null;
          chatWidthPanelObserver?.disconnect(); chatWidthPanelObserver = null;
          chatWidthAsideObserver?.disconnect(); chatWidthAsideObserver = null;
          chatWidthObservedBody = null;
          chatWidthObservedAside = null;
          if (chatWidthColumn) {
            clearWidthOverride(chatWidthBody, chatWidthColumn);
            chatWidthColumn.querySelectorAll('.fairy-chat-resizer').forEach((node) => node.remove());
            chatWidthColumn.removeAttribute('data-fairy-chat-column');
            chatWidthColumn = null; chatWidthBody = null;
          }
          dropChatGrips();
          return;
        }
        for (const other of allColumns) {
          if (other === col) continue;
          other.querySelectorAll('.fairy-chat-resizer').forEach((node) => node.remove());
          other.removeAttribute('data-fairy-chat-column');
          delete other.dataset.fairyWidthInit;
          delete other.dataset.fairyIntendedW;
          const otherBody = other.closest('[data-conversation-content]');
          if (otherBody?.hasAttribute('data-fairy-chat-width')) clearWidthOverride(otherBody, other);
        }
        const body = col.closest('[data-conversation-content]');
        if (!body) return;
        if (chatWidthColumn !== col) {
          chatWidthObserver?.disconnect(); chatWidthObserver = null;
          chatWidthPanelObserver?.disconnect(); chatWidthPanelObserver = null;
          chatWidthAsideObserver?.disconnect(); chatWidthAsideObserver = null;
          chatWidthObservedBody = null;
          chatWidthObservedAside = null;
          if (chatWidthColumn) {
            clearWidthOverride(chatWidthBody, chatWidthColumn);
            chatWidthColumn.querySelectorAll('.fairy-chat-resizer').forEach((node) => node.remove());
            chatWidthColumn.removeAttribute('data-fairy-chat-column');
          }
          chatWidthColumn = col;
          chatWidthBody = body;
          delete col.dataset.fairyIntendedW;
        }
        chatWidthColumn = col;
        chatWidthBody = body;
        setAttrIf(col, 'data-fairy-chat-column', '');

        const scrollBody = col.closest('[data-conversation-scroll]') || body.querySelector('[data-conversation-scroll]');
        const px = (value) => {
          const parsed = Number.parseFloat(value);
          return Number.isFinite(parsed) ? parsed : 0;
        };
        const visibleDockedPanels = () => {
          const list = [];
          for (const panel of body.querySelectorAll('[data-session-panel="docked"]')) {
            if (!panel.isConnected) continue;
            const rect = panel.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) continue;
            const style = window.getComputedStyle(panel);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            list.push(panel);
          }
          return list;
        };
        const frameMetrics = () => {
          // Measure the real scrollport, not the outer conversation body: the
          // latter still includes the vertical scrollbar, which overestimated
          // every width and compact threshold by its gutter.
          const scrollEl = col.parentElement;
          const viewport = scrollBody || scrollEl || body;
          const viewportRect = viewport.getBoundingClientRect();
          const viewportStyle = window.getComputedStyle(viewport);
          const padLeft = px(viewportStyle.paddingLeft);
          const borderLeft = px(viewportStyle.borderLeftWidth);
          const borderRight = px(viewportStyle.borderRightWidth);
          const viewportWidth = Math.max(0, viewport.clientWidth - borderLeft - borderRight);
          const frameLeft = viewportRect.left + borderLeft + padLeft;
          // clientWidth includes padding. The frame is the content area left
          // after the left padding; the dynamic end inset is subtracted below
          // and is written as padding-inline-end on the same scrollport.
          const contentBase = Math.max(0, viewportWidth - padLeft);
          let panelLeft = null;
          for (const panel of visibleDockedPanels()) {
            const left = panel.getBoundingClientRect().left;
            if (panelLeft === null || left < panelLeft) panelLeft = left;
          }
          let reservePanel = false;
          let panelRightBound = null;
          if (panelLeft !== null) {
            panelRightBound = Math.max(frameLeft, panelLeft - CHAT_PANEL_GAP);
            const paneMax = Math.max(0, Math.floor(panelRightBound - frameLeft));
            // If the docked panel leaves less than a usable transcript, let it
            // overlay the conversation instead of crushing the column.
            reservePanel = paneMax >= CHAT_WIDTH_MIN;
          }
          const inset = reservePanel
            ? Math.max(0, Math.round(contentBase - Math.max(0, panelRightBound - frameLeft)))
            : 0;
          const contentWidth = Math.max(0, contentBase - inset);
          const maxWidth = Math.max(0, Math.floor(contentWidth));
          const center = frameLeft + contentWidth / 2;
          return { inset, maxWidth, center, viewportWidth };
        };
        const syncStableFrame = () => {
          const metrics = frameMetrics();
          if (scrollBody) {
            const wanted = metrics.inset + 'px';
            if (scrollBody.style.getPropertyValue('--dsh-chat-end-inset') !== wanted) {
              scrollBody.style.setProperty('--dsh-chat-end-inset', wanted);
            }
          }
          return metrics;
        };
        const savedWidth = () => {
          const stored = Number(fairySettings.chatWidthPx);
          return Number.isFinite(stored) && stored > 0 ? stored : null;
        };
        const availableWidth = () => Math.max(0, frameMetrics().maxWidth);
        const panelWantsDock = () => body.hasAttribute('data-session-panel-reserve');
        // Full fills the usable frame. While the Host's right SessionPanel is
        // pinned, leave its 380px dock reserve first, but only when the
        // remaining transcript is still usable; a narrow frame overlays the
        // panel instead of crushing the column.
        const fullWidth = () => {
          const metrics = frameMetrics();
          const available = Math.max(0, metrics.maxWidth);
          if (!panelWantsDock()) return available;
          const cap = Math.max(0, Math.floor(metrics.viewportWidth - CHAT_DOCK_RESERVE - 1));
          return cap >= CHAT_WIDTH_MIN ? Math.min(available, cap) : available;
        };
        const currentIntended = () => {
          if (widthDragging) {
            const live = Number(col.dataset.fairyIntendedW);
            if (Number.isFinite(live) && live > 0) return live;
          }
          const preset = fairySettings.chatWidth;
          if (preset === 'full') return fullWidth();
          if (preset === 'wide') return Math.min(CHAT_WIDTH_PRESETS.wide, availableWidth());
          if (preset === 'standard') return Math.min(CHAT_WIDTH_PRESETS.standard, availableWidth());
          if (preset === 'custom') {
            const custom = savedWidth();
            if (custom) return Math.min(custom, availableWidth());
          }
          return fullWidth();
        };
        const applyWidth = (width) => {
          if (!col.isConnected || !body.isConnected) return;
          forgetHostWidthPreference();
          if (isEmbeddedConversation(col)) {
            clearWidthOverride(body, col);
            return;
          }
          const metrics = syncStableFrame();
          const max = metrics.maxWidth;
          const min = Math.min(CHAT_WIDTH_MIN, max);
          const intended = Math.round(Number(width));
          const value = Math.max(min, Math.min(max, Number.isFinite(intended) ? intended : min));
          if (col.dataset.fairyIntendedW !== String(value)) col.dataset.fairyIntendedW = String(value);
          setAttrIf(body, 'data-fairy-chat-width', '');
          if (body.style.getPropertyValue('--fairy-chat-width') !== value + 'px') body.style.setProperty('--fairy-chat-width', value + 'px');
          if (col.style.width) col.style.removeProperty('width');
          if (col.style.maxWidth) col.style.removeProperty('max-width');
          // Keep the compact/phone composition tied to the real rendered
          // column width. A narrow user-chosen chat width must switch to the
          // mobile layout before the three-wing dock starts overlapping.
          cachedColumnWidth = value;
          const wasCompact = ROOT.hasAttribute('data-fairy-compact');
          const nextCompact = compactFor(value, wasCompact);
          if (nextCompact !== wasCompact) syncCompact();
          syncChatGrips();
        };
        let syncChatGrips = () => {};
        applyPreferredChatWidth = () => applyWidth(currentIntended());
        const resetWidth = () => {
          writeFairySettings({ chatWidth: 'full' });
          delete col.dataset.fairyIntendedW;
          applyWidth(currentIntended());
        };
        const addGrip = (side) => {
          const grip = make('div', 'fairy-chat-resizer fairy-chat-resizer-' + side, {
            title: '拖动调整对话宽度（双击恢复铺满宽度）',
            'aria-label': side === 'left' ? '从左侧调整对话宽度' : '从右侧调整对话宽度',
          });
          let active = null;
          const onDown = (event) => {
            if (event.button !== undefined && event.button !== 0) return;
            event.preventDefault(); event.stopPropagation();
            syncStableFrame();
            const rect = col.getBoundingClientRect();
            if (rect.width <= 0) return;
            widthDragging = true;
            active = {
              startX: event.clientX,
              startEdge: side === 'left' ? rect.left : rect.right,
              startCenter: rect.left + rect.width / 2,
              width: 0,
            };
            try { grip.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
          };
          const onMove = (event) => {
            if (!active) return;
            event.preventDefault();
            const metrics = syncStableFrame();
            const max = metrics.maxWidth;
            const min = Math.min(CHAT_WIDTH_MIN, max);
            const targetEdge = active.startEdge + (event.clientX - active.startX);
            const wanted = side === 'left'
              ? 2 * (active.startCenter - targetEdge)
              : 2 * (targetEdge - active.startCenter);
            const next = Math.max(min, Math.min(max, Math.round(wanted)));
            active.width = next;
            applyWidth(next);
          };
          const finishDrag = (event, cancelled) => {
            if (!active) return;
            const finished = active;
            active = null;
            widthDragging = false;
            if (cancelled || finished.width <= 0) {
              delete col.dataset.fairyIntendedW;
              applyWidth(currentIntended());
            } else {
              const preset = fairySettings.chatWidth;
              const prior = currentIntended();
              const max = availableWidth();
              const dragged = Math.max(0, Math.min(max, Math.round(finished.width)));
              if (max > 0 && (dragged >= max || (preset === 'full' && dragged >= prior) || Math.abs(dragged - prior) < 1)) {
                // A cancelled gesture, a click without moving, or a drag all
                // the way to the frame edge must not turn full into custom.
                delete col.dataset.fairyIntendedW;
                if (dragged >= max) writeFairySettings({ chatWidth: 'full' });
                applyWidth(currentIntended());
              } else {
                const next = Math.max(320, Math.min(CHAT_WIDTH_CUSTOM_MAX, dragged));
                if (next >= max) {
                  delete col.dataset.fairyIntendedW;
                  writeFairySettings({ chatWidth: 'full' });
                  applyWidth(currentIntended());
                } else {
                  writeFairySettings({ chatWidth: 'custom', chatWidthPx: next });
                  delete col.dataset.fairyIntendedW;
                  applyWidth(currentIntended());
                }
              }
            }
            try { grip.releasePointerCapture?.(event.pointerId); } catch (error) { /* ignore */ }
          };
          const onUp = (event) => finishDrag(event, false);
          const onCancel = (event) => finishDrag(event, true);
          grip.addEventListener('pointerdown', onDown);
          grip.addEventListener('pointermove', onMove);
          grip.addEventListener('pointerup', onUp);
          grip.addEventListener('pointercancel', onCancel);
          grip.addEventListener('lostpointercapture', onCancel);
          grip.addEventListener('dblclick', resetWidth);
          col.appendChild(grip);
        };
        syncChatGrips = () => {
          if (chatWidthColumn !== col) return;
          if (!chatWidthGripsAllowed()) { dropChatGrips(); return; }
          if (!col.querySelector('.fairy-chat-resizer-left')) addGrip('left');
          if (!col.querySelector('.fairy-chat-resizer-right')) addGrip('right');
        };

        // Always run one full frame+width application for the active column so
        // a panel change that doesn't alter any observed size still recalculates
        // the inset before the next paint.
        applyWidth(currentIntended());
        syncChatGrips();

        const aside = body.querySelector('[data-chat-aside]');
        if (chatWidthObservedBody !== body || chatWidthObservedAside !== aside || !chatWidthObserver) {
          chatWidthObserver?.disconnect();
          chatWidthPanelObserver?.disconnect();
          chatWidthAsideObserver?.disconnect();
          chatWidthAsideObserver = null;
          chatWidthObservedBody = body;
          chatWidthObservedAside = aside;
          if (window.ResizeObserver) {
            chatWidthObserver = new ResizeObserver(() => {
              if (chatWidthColumn === col && chatWidthBody === body) applyWidth(currentIntended());
            });
            chatWidthObserver.observe(body);
            if (scrollBody) chatWidthObserver.observe(scrollBody);
            const scrollEl = col.parentElement;
            if (scrollEl && scrollEl !== scrollBody) chatWidthObserver.observe(scrollEl);
          } else {
            chatWidthObserver = null;
          }
          if (typeof MutationObserver === 'function') {
            chatWidthPanelObserver = new MutationObserver(() => {
              if (chatWidthColumn === col) applyWidth(currentIntended());
            });
            chatWidthPanelObserver.observe(body, {
              attributes: true,
              attributeFilter: ['data-session-panel-reserve'],
            });
            // The dock probe flips docked/overlay on the panel element itself
            // after the Host recomputes its fits state.
            if (aside) {
              chatWidthPanelObserver.observe(aside, {
                attributes: true,
                subtree: true,
                attributeFilter: ['data-session-panel'],
              });
            }
          } else {
            chatWidthPanelObserver = null;
          }
          // The panel mounts/unmounts as a direct child of the aside layer
          // after its dock probe flips. Re-measure the frame when that happens
          // so the end inset never keeps the old 0px or a stale reservation.
          if (typeof MutationObserver === 'function' && aside) {
            chatWidthAsideObserver = new MutationObserver(() => {
              if (chatWidthColumn === col) applyWidth(currentIntended());
            });
            chatWidthAsideObserver.observe(aside, { childList: true });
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
        const project = make('div', 'fairy-wrow fairy-wrow-project', {});
        const folder = icon(FOLDER); folder.setAttribute('class', 'fairy-ic');
        const projectName = make('span', 'fairy-project-name');
        const projectChev = icon(CHEVRON); projectChev.setAttribute('class', 'fairy-chev');
        project.append(folder, projectName, projectChev);
        project.addEventListener('click', () => {
          if (openWorkspaceMenu(project)) project.removeAttribute('data-static');
          else project.setAttribute('data-static', '');
        });

        const perm = make('div', 'fairy-wrow fairy-wrow-perm', {});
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
        const tools = make('div', 'fairy-wrow fairy-wrow-tools fairy-tools-split', {});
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
          // The host menu anchors to the caret, so opening it always focuses
          // the editor. Never do that from here: keep the shortcut as a
          // one-click menu only while the composer is already focused.
          if (!takeToolsFocus(card)) { showFairyToast('先点输入框，再使用命令'); return; }
          // Native "+" first: it opens the command menu at the caret and keeps
          // whatever is already typed. See openCommandMenu for the old bug.
          openCommandMenuOrToast(card);
        });
        tools.append(attach, cmd);
        // The chips must not steal focus from the editor before their click
        // handler runs: focus state is exactly what decides whether the host
        // menu may open (see composerFocused).
        // Focus is read on pointerdown, before the chip's own focus steal.
        for (const chip of [attach, cmd]) armToolsFocus(chip, card);
        left.append(project, perm, tools);

        const right = make('div', 'fairy-wing fairy-wing-r', { 'aria-hidden': 'true' });
        const ctxRow = make('div', 'fairy-wrow fairy-wrow-ctx', {});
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
        const ctxStat = (parent, label, value, swatch) => {
          const row = make('div', 'fairy-ctx-stat');
          const k = make('span', 'fairy-ctx-stat-k');
          if (swatch) k.append(make('i', 'fairy-ctx-swatch is-' + swatch, { 'aria-hidden': 'true' }), label);
          else k.textContent = label;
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
          const usedPct = pct == null ? 0 : Math.max(0, Math.min(100, pct));
          const breakdown = info && info.breakdown;
          const parts = [
            ['system', Number(breakdown && breakdown.systemTokens) || 0, '系统'],
            ['tools', Number(breakdown && breakdown.toolsTokens) || 0, '工具'],
            ['messages', Number(breakdown && breakdown.messageTokens) || 0, '消息'],
          ];
          const partsTotal = parts.reduce((sum, entry) => sum + entry[1], 0);
          if (breakdown && partsTotal > 0 && usedPct > 0) {
            bar.title = '上下文占用构成：系统 / 工具 / 消息';
            for (const [kind, value, label] of parts) {
              if (!(value > 0)) continue;
              const seg = make('i', 'fairy-ctx-seg is-' + kind);
              seg.style.width = (usedPct * value / partsTotal) + '%';
              seg.title = label + ' ~' + fmtTokens(value) + ' tokens · ' + Math.round(value / partsTotal * 100) + '%';
              bar.appendChild(seg);
            }
          } else {
            const fill = make('i', 'fairy-ctx-seg is-total');
            fill.style.width = usedPct + '%';
            if (pct != null) fill.style.background = contextColor(pct);
            bar.appendChild(fill);
          }
          const contextBox = ctxSection('上下文');
          if (info && info.breakdown) {
            ctxStat(contextBox, '系统', fmtTokens(info.breakdown.systemTokens), 'system');
            ctxStat(contextBox, '工具', fmtTokens(info.breakdown.toolsTokens), 'tools');
            ctxStat(contextBox, '消息', fmtTokens(info.breakdown.messageTokens), 'messages');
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
            const add = card.querySelector(hostSelector('GRgSLq_add'));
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
        const modelRow = make('div', 'fairy-wrow fairy-wrow-model', {});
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

        const thinkRow = make('div', 'fairy-wrow fairy-wrow-think', {});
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
        // Keep the shared team class: the on/off, unavailable and light-theme
        // states are all styled on `.fairy-team-btn`; without it the phone
        // button only changed its dot and never its border, fill or label.
        mobileTeamBtn = make('button', 'fairy-chip fairy-team-btn fairy-mobile-team', {
          type: 'button', 'aria-pressed': 'false', 'data-on': 'false', 'data-available': 'false',
          title: '启用智能体团队协作',
        });
        const mTeamDot = make('i', 'fairy-team-dot');
        const mTeamName = make('span', 'fairy-team-name'); mTeamName.textContent = '团队';
        mobileTeamBtn.append(mTeamDot, mTeamName);
        mobileTeamBtn.addEventListener('click', toggleTeam);
        mobileRow.append(mobileModelBtn, mobileTeamBtn, mobileThinkBtn, mobileCmd, mobileUpload);
        for (const btn of [mobileCmd, mobileUpload]) armToolsFocus(btn, card);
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
          if (!takeToolsFocus(card)) { showFairyToast('先点输入框，再使用命令'); return; }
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
          const coarseWide = () => coarsePointer() && window.innerWidth > 720;
          const maxHeight = () => {
            const cap = coarseWide() ? 240 : 340;
            const ratio = coarseWide() ? 0.30 : 0.42;
            return Math.max(90, Math.min(cap, window.innerHeight * ratio));
          };
          // Padding only moves with the viewport-driven composition, so read it
          // once per viewport instead of running getComputedStyle on every
          // keystroke (a style recalc over the whole document).
          let fitPad = -1;
          let fitPadViewport = '';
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
            const viewport = window.innerWidth + 'x' + window.innerHeight;
            if (fitPad < 0 || viewport !== fitPadViewport) {
              fitPadViewport = viewport;
              const cs = getComputedStyle(inputScroll);
              fitPad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
            }
            const contentHeight = editorContent + fitPad;
            const wanted = Math.min(max, Math.max(52, Math.ceil(contentHeight)));
            return { wanted, max, contentHeight };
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
            if (rawText === fitText && viewport === fitViewport && manual === fitManual && expanded === fitExpanded) return false;
            fitText = rawText; fitViewport = viewport; fitManual = manual; fitExpanded = expanded;
            if (manual) {
              toggleAttrIf(card, 'data-fairy-overflow', inputScroll.scrollHeight > inputScroll.clientHeight + 6);
              return false;
            }
            const current = Math.round(inputScroll.getBoundingClientRect().height);
            const { wanted, max, contentHeight } = fitHeight();
            let fitted = current;
            if (wanted > current + 4 && wanted > lastHeight + 4) {
              setHeight(wanted, {});
              fitted = Math.round(wanted);
            } else if (!expanded && wanted + 4 < current && inputScroll.getAttribute('data-fairy-autoh')) {
              setHeight(wanted, {});
              fitted = Math.round(wanted);
            }
            // Predict overflow from the same pre-write content measurement.
            // Reading scrollHeight/clientHeight after setHeight forced a second
            // synchronous layout on every keystroke that crossed a fit boundary.
            const overflowing = contentHeight > fitted + 6;
            toggleAttrIf(card, 'data-fairy-overflow', overflowing);
            if (overflowing && lastHeight >= max - 2) setAttrIf(card, 'data-fairy-overflow', 'max');
            return fitted !== current;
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
          // The chip is a fixed-size affordance; reading offsetWidth on every
          // placement forced a layout each time the composer moved.
          let heightChipWidth = 0;
          placeHeightChip = (measuredCardRect) => {
            if (!heightChip.isConnected) return;
            const cardRect = measuredCardRect || card.getBoundingClientRect();
            if (!heightChipWidth) heightChipWidth = heightChip.offsetWidth || 92;
            const w = heightChipWidth;
            const leftText = Math.round(Math.min(window.innerWidth - w - 10, cardRect.right - w - 12)) + 'px';
            const topText = Math.round(Math.max(8, cardRect.top - 30)) + 'px';
            if (heightChip.style.left !== leftText) heightChip.style.left = leftText;
            if (heightChip.style.top !== topText) heightChip.style.top = topText;
          };
          syncHeightAffordance = (rawText) => {
            if (!heightChip.isConnected) return;
            const heightChanged = syncFit(rawText || '');
            const long = (rawText || '').length >= 96;
            const overflow = card.getAttribute('data-fairy-overflow');
            const show = long || overflow;
            if (show !== (heightChip.getAttribute('data-show') === '1')) {
              if (show) heightChip.setAttribute('data-show', '1');
              else heightChip.removeAttribute('data-show');
            }
            if (expanded && heightChip.getAttribute('data-expanded') !== '1') heightChip.setAttribute('data-expanded', '1');
            return heightChanged;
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

        // Popovers are created lazily, after this record is installed. Keep
        // live references so switching cards or HMR also removes late mounts.
        wings = { card, left, right, get ctxPop() { return ctxPop; }, get modelPop() { return modelPop; }, mobileThinkPop };
        inputs = { project, projectName, modeName, permName, modelName, ctxWave, thinkBar, thinkFill, thinkEdge, knob, syncReasoning, syncTeam: paintTeam, mobileModel, mobileEffort: mobileThinkText, mobileProjectName: mProjectName, mobileModeName: mModeName, mobilePermName: mPermName };
      };

      const clearWings = () => {
        closeFairyPopovers();
        if (!wings) return;
        reasoningUnsubscribe?.(); reasoningUnsubscribe = null; reasoningDirectory = null;
        const oldCard = wings.card;
        if (inputGripFrame) { window.cancelAnimationFrame(inputGripFrame); inputGripFrame = 0; }
        wings.left.remove(); wings.right.remove(); oldCard.querySelectorAll('.fairy-mobile-chips,.fairy-mobile-row,.fairy-input-grip,.fairy-send').forEach(n=>n.remove());
        wings.ctxPop?.remove(); wings.modelPop?.remove(); wings.mobileThinkPop?.remove();
        document.querySelectorAll('.fairy-height-chip, .fairy-mthink-pop').forEach((node)=>node.remove());
        if (oldCard.isConnected) oldCard.removeAttribute(COMPOSER_ATTR);
        wings = null; inputs = {};
        placeInputGrip = null; placeHeightChip = null; syncHeightAffordance = null;
      };

      // marker + value sync ──────────────────────────────────────────────
      const q = (sel) => document.querySelector(sel);
      const text = (node) => (node && node.textContent ? node.textContent.trim() : '');

      const workspaceBasename = (value) => {
        const trimmed = String(value || '').replace(/[\\/]+$/, '') || String(value || '');
        const parts = trimmed.split(/[\\/]/);
        return parts[parts.length - 1] || trimmed;
      };
      const workspaceDisplayName = (title, mainPath) => {
        const raw = typeof title === 'string' ? title.trim() : '';
        if (raw === 'default-workspace') return '默认工作区';
        if (raw) return raw;
        return workspaceBasename(mainPath) || '';
      };
      const workspaceFoldersOf = (service, workspace) => {
        let folders = [];
        try {
          const snap = service?.environments?.getSnapshot?.();
          const environments = Array.isArray(snap) ? snap : (snap && Array.isArray(snap.items) ? snap.items : []);
          const env = environments.find((entry) => entry && entry.environmentId === workspace.defaultEnvironmentId);
          if (env && Array.isArray(env.resources)) {
            folders = env.resources.map((resource) => resource && typeof resource.path === 'string' ? resource.path : '').filter(Boolean);
          }
        } catch (error) { /* environments may still be mounting */ }
        if (!folders.length && typeof workspace.path === 'string' && workspace.path) folders = [workspace.path];
        return folders;
      };
      const workspaceCleanPath = (value) => {
        let s = String(value || '').trim().replace(/\\/g, '/');
        while (s.length > 1 && s.endsWith('/') && !/^[A-Za-z]:\/$/.test(s)) s = s.slice(0, -1);
        return s;
      };
      const workspacePathContains = (child, parent) => {
        let a = workspaceCleanPath(child);
        let b = workspaceCleanPath(parent);
        if (!a || !b) return false;
        if (a.includes(':') || b.includes(':')) { a = a.toLowerCase(); b = b.toLowerCase(); }
        return a === b || b === '/' || a.startsWith(b + '/');
      };
      const readWorkspaceDisplay = () => {
        let cwd = '';
        try {
          const service = ctx.get('workspaces');
          const items = service?.list?.getSnapshot?.()?.items;
          const list = Array.isArray(items) ? items : [];
          const sid = activeSessionId();
          let summary = null;
          if (sid) {
            try { summary = ctx.get('sessions')?.list?.getSnapshot?.()?.byId?.[sid] || null; } catch (error) { /* session list may lag */ }
            if (summary && typeof summary.cwd === 'string') cwd = summary.cwd;
          }
          if (list.length) {
            let workspace = sid
              ? list.find((item) => item && Array.isArray(item.sessionIds) && item.sessionIds.includes(sid))
              : null;
            if (!workspace && cwd) {
              let best = null;
              let bestLength = -1;
              for (const item of list) {
                for (const folder of workspaceFoldersOf(service, item)) {
                  if (workspacePathContains(cwd, folder) && folder.length > bestLength) {
                    best = item;
                    bestLength = folder.length;
                  }
                }
              }
              workspace = best;
            }
            if (workspace) {
              const folders = workspaceFoldersOf(service, workspace);
              const mainPath = typeof workspace.path === 'string' && workspace.path ? workspace.path : (folders[0] || '');
              return { name: workspaceDisplayName(workspace.title, mainPath), folders, mainPath, workspaceId: workspace.workspaceId };
            }
          }
        } catch (error) { /* the workspace service may mount after the composer */ }
        // DOM fallback for older hosts without the workspaces service.
        const heroLabel = q(hostSelector('WOwLGG_workspaceLabel'));
        let domName = heroLabel ? text(heroLabel) : '';
        if (!domName) {
          const selected = q('[data-row-key^="session:"][aria-selected="true"]') || q(`${hostSelector('wnFoaW_sessionRow')}${hostSelector('wnFoaW_selected')}`);
          if (selected) {
            const group = selected.closest(hostSelector('GAkraW_groupSection'));
            const project = group && group.querySelector(hostSelector('wnFoaW_projectText'));
            if (project) domName = text(project);
          }
        }
        if (!domName) {
          const firstProject = q(`[data-row-key^="workspace:"] ${hostSelector('wnFoaW_projectText')}`);
          if (firstProject) domName = text(firstProject);
        }
        if (domName === 'default-workspace') domName = '默认工作区';
        if (!domName && cwd) domName = workspaceBasename(cwd);
        return { name: domName, folders: cwd ? [cwd] : [], mainPath: cwd, workspaceId: '' };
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
        const id = visibleSessionId() || fairyMainViewSessionId();
        if (frameSessionActive) { frameSessionReady = true; frameSessionId = id; }
        return id;
      };
      /**
       * One projection value for a Session: the live face first, then the
       * list's cached values for a Session whose Agent is not resident (a
       * passively opened conversation). Undefined when neither source has it.
       */
      const projectionValue = (sessionId, key) => {
        if (!sessionId) return undefined;
        try {
          const sessions = ctx.get('sessions');
          const face = sessions?.binding?.(sessionId)?.session?.projections?.faceOf?.(key);
          const live = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : undefined;
          if (live != null) return live;
          const cached = sessions?.list?.getSnapshot?.()?.projectionsBySession?.[sessionId]?.values;
          return cached ? cached[key] : undefined;
        } catch (error) { return undefined; }
      };
      const readContextInfo = () => {
        const sessionId = activeSessionId();
        const pressure = projectionValue(sessionId, 'contextPressure');
        const breakdown = projectionValue(sessionId, 'contextBreakdown');
        const usageSnap = projectionValue(sessionId, 'tokenUsage');
        const usage = usageSnap && typeof usageSnap === 'object' ? usageSnap : null;
        const used = pressure && (pressure.projectedTokens ?? pressure.pressureTokens);
        const total = pressure && pressure.contextWindow;
        if (typeof used === 'number' && typeof total === 'number' && total > 0) {
          return { pct: Math.max(0, Math.min(100, Math.round(used / total * 100))), used, total, breakdown: breakdown || null, usage };
        }
        if (typeof used === 'number') return { pct: null, used, total: null, breakdown: breakdown || null, usage };
        const btn = document.querySelector(`[data-composer-dock="true"] ${hostSelector('JObwrW_root')} button`) || document.querySelector(`${hostSelector('JObwrW_root')} button`);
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
        const stats = projectionValue(activeSessionId(), 'sessionStats');
        return stats && typeof stats === 'object' ? stats : null;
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
        } catch (error) { /* projection may not be mounted yet */ }
        const snap = projectionValue(sessionId, 'agentTeam');
        if (snap && typeof snap.enabled === 'boolean') { available = true; enabled = snap.enabled; }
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

      // The Host publishes finished projection values independently of DOM
      // message phases. Subscribe to the visible Session's stable key faces,
      // once each, so context/team/inbox changes need no structural scan.
      let signalSession = null;
      let signalCleanups = [];
      const clearSessionSignals = () => {
        for (const off of signalCleanups.splice(0)) off();
        signalSession = null;
      };
      const syncSessionSignals = () => {
        let session = null;
        try {
          const id = visibleSessionId();
          if (id) session = ctx.get('sessions')?.binding?.(id)?.session || null;
        } catch (error) { /* the binding may still be mounting */ }
        if (session === signalSession) return;
        clearSessionSignals();
        signalSession = session;
        if (!session) return;
        const changed = () => { if (!timersDisposed && signalSession === session) queueValues(); };
        const subscribe = (face, listener) => {
          if (typeof face?.subscribe !== 'function') return;
          const off = face.subscribe(listener);
          if (typeof off === 'function') signalCleanups.push(off);
        };
        subscribe(session, changed); // running / admission / restored lifecycle
        for (const key of ['contextPressure', 'contextBreakdown', 'tokenUsage', 'sessionStats', 'agentTeam', 'inbox']) {
          try {
            subscribe(session.projections?.faceOf?.(key), key === 'inbox' ? () => {
              if (timersDisposed || signalSession !== session) return;
              reconcileRecall();
              queueValues();
            } : changed);
          } catch (error) { /* optional projection absent on an older Host */ }
        }
      };
      track(clearSessionSignals);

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
      // The hero visibility probe below forces layout; structural/session
      // changes mark it dirty instead of measuring on every values pass.
      let surfaceDirty = true;
      // The visible composer card changes only with structure; values and
      // heartbeat passes reuse it unless this flag or its connectivity says
      // otherwise (re-reading every card's rect each frame was costly).
      let composerLookupDirty = true;
      const ensureComposerCard = () => {
        if (!composerLookupDirty && composerCard && composerCard.isConnected && composerCard.hasAttribute(COMPOSER_ATTR)) return composerCard;
        composerLookupDirty = false;
        return composerCardNode();
      };
      const refreshChromeRoots = () => {
        chromeRoots = [
          q('[data-composer-seat]'),
          q(hostSelector('wtg9ga_root')),
          q('[data-slot="conversation.header"]'),
          q(hostSelector('AnXs9G_overlay')),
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
      // data-running. While running it can render TWO .GRgSLq_primary buttons
      // (interruptible STOP + primary), so "the first one" is not necessarily
      // the send button. Read the real DOM signal instead of guessing.
      const SEND_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
      const STOP_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3"/></svg>';
      const nativePrimaries = (card) => card ? Array.prototype.slice.call(card.querySelectorAll(hostSelector('GRgSLq_primary'))) : [];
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

      const updateRunningFlag = (card) => {
        if (!card || !card.isConnected) return;
        const primaries = nativePrimaries(card);
        const fairySend = card.querySelector('.fairy-send');
        // DSH 0.4.1 renders a voice/activity slot even when no plugin fills it;
        // its empty footprint is what leaves a 44px hole between the right
        // action slot and Send. Record whether the activity slot is occupied so
        // CSS can close that gap only when the mic is actually present.
        const activityHost = card.querySelector('.GRgSLq_activity, .GRgSLq_activityExpanded');
        const activitySlot = activityHost?.querySelector('[data-slot="conversation.input.activity"]');
        setAttrIf(card, 'data-fairy-activity', activitySlot && activitySlot.childElementCount > 0 ? 'on' : 'off');
        // CSS owns the actual display so a React remount cannot leave a new
        // Send/STOP node with stale inline visibility. Set the mode before the
        // primary-existence guard: while React is between Send/STOP nodes the
        // card still needs the right layout, otherwise a tablet can flash the
        // native arrow under the wing.
        const compact = ROOT.hasAttribute('data-fairy-compact');
        const tabletTouch = !compact && window.innerWidth > 720 && touchPointer();
        const mode = tabletTouch ? 'fairy' : 'native';
        setAttrIf(card, 'data-fairy-send-mode', mode);
        // The session is "running" when a native STOP button is present.
        // DSH renders STOP as a filled <rect> / stop aria-label and never sets
        // data-running; relying on that attribute left data-fairy-running off
        // and the proxy stuck as a send arrow during replay/restore.
        const stop = primaries.find(isStopButton) || null;
        const running = Boolean(stop);
        toggleAttrIf(ROOT, 'data-fairy-running', running);
        if (!primaries.length || !fairySend) return;
        const action = stop || primaries.find((btn) => !isStopButton(btn)) || primaries[primaries.length - 1] || null;
        const iconKey = running ? 'stop' : 'send';
        if (fairySend.getAttribute('data-fairy-icon') !== iconKey) {
          fairySend.setAttribute('data-fairy-icon', iconKey);
          fairySend.innerHTML = running ? STOP_SVG : SEND_SVG;
          setAttrIf(fairySend, 'aria-label', running ? '停止生成' : '发送消息');
        }
        if (action && fairySend.disabled !== !!action.disabled) fairySend.disabled = !!action.disabled;
        setAttrIf(fairySend, 'data-running', running ? 'true' : '');
      };

      // Width of the *visible* middle column. The host's main panel keeps its
      // full width when the right bar opens without a grid track and the bar
      // hangs over the centre; the composer card shrinks with the real column
      // in both modes, so use the smallest positive witness.
      const columnWidth = () => {
        let width = 0;
        let found = false;
        for (const node of [q(hostSelector('mP3x-q_mainPanel')), q('[data-fairy-composer]'), q('[data-composer-seat]')]) {
          // A subagent page keeps its own Conversation seat in the right
          // Sidebar; its narrower frame must not decide the centre's compact
          // state, so only the main occurrence is measured.
          if (!node || !node.isConnected || isEmbeddedConversation(node)) continue;
          const value = node.getBoundingClientRect().width;
          if (value > 0) {
            found = true;
            if (width === 0 || value < width) width = value;
          }
        }
        if (!found) return window.innerWidth;
        // A right panel can hang over the centre from a zero-width track
        // (host track=false): the main panel, composer and seat all keep the
        // full width, so subtract the covered part. Fullscreen panels are
        // excluded on purpose — they own the whole frame, not the column.
        const panel = q('[data-sidebar-right-panel="push"][data-sidebar-right-open]');
        if (panel && width) {
          const panelRect = panel.getBoundingClientRect();
          const holder = q(hostSelector('mP3x-q_centerCol')) || q(hostSelector('mP3x-q_mainPanel'));
          const holderRect = holder && holder.getBoundingClientRect();
          if (holderRect && panelRect.width > 0) {
            width = Math.min(width, Math.max(0, panelRect.left - holderRect.left));
          }
        }
        // width === 0 means the column is fully covered: behave as compact
        // instead of falling back to the (very wide) window.
        return width;
      };
      const compactFor = (width, was) => width <= 0 || (was ? width < 732 : width < 708);
      // The visible column only changes when a panel opens/closes or the window
      // resizes; ResizeObservers invalidate this cache on exactly those events.
      let cachedColumnWidth = -1;

      const syncComposerStructure = () => {
        // Decide the column layout before the first decorated paint: the boot
        // gate below only opens once the card is marked, so the phone/compact
        // composition is in place instead of being swapped in after reveal.
        surfaceDirty = true;
        composerLookupDirty = false;
        const compactNow = ROOT.hasAttribute('data-fairy-compact');
        cachedColumnWidth = columnWidth();
        toggleAttrIf(ROOT, 'data-fairy-compact', compactFor(cachedColumnWidth, compactNow));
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
        revealGate();
        ensureFairySend(card);
        ensureChatResizer();
        renderTimerBar();
        updateRunningFlag(card);
      };

      // Values are written only when they actually change, so a settled page
      // performs no DOM writes and triggers no further observer callbacks.
      const lastValues = { workspace: null, mode: null, perm: null, model: null, team: null, wave: null, mood: null };
      const setTextIf = (node, value) => {
        if (node && node.textContent !== value) node.textContent = value;
      };
      const resetValueCache = () => {
        for (const key of Object.keys(lastValues)) lastValues[key] = null;
      };

      const syncComposerInput = (placeGrip = false) => {
        const card = composerCard;
        if (!card || !card.isConnected) return;
        const input = card.querySelector('[data-composer-input]');
        if (!input) return;
        const rawText = composerInputText(input);
        const heightChanged = syncHeightAffordance?.(rawText) === true;
        if (heightChanged) scheduleInputGrip();
        else if (placeGrip && placeInputGrip) placeInputGrip();
        return input;
      };

      const syncComposerValues = () => {
        const card = composerCard;
        if (!card || !card.isConnected || !inputs?.projectName) return;

        const workspace = readWorkspaceDisplay();
        const workspaceKey = workspace.name + '\u0000' + workspace.folders.join('\u0000');
        if (workspaceKey !== lastValues.workspace) {
          lastValues.workspace = workspaceKey;
          const folderCount = workspace.folders.length;
          const label = workspace.name
            ? workspace.name + (folderCount > 1 ? ' · ' + folderCount + ' 目录' : '')
            : '未分组';
          setTextIf(inputs.projectName, label);
          if (inputs.mobileProjectName) setTextIf(inputs.mobileProjectName, label);
          const folderLines = folderCount
            ? '\n目录' + (folderCount > 1 ? '（' + folderCount + ' 个，主目录在前）' : '') + '：\n'
              + workspace.folders.map((folder, index) => (index === 0 ? '（主）' : '') + folder).join('\n')
            : '';
          const title = workspace.name ? '工作区：' + workspace.name + folderLines : '未分组会话';
          if (inputs.project.title !== title) inputs.project.title = title;
        }
        toggleAttrIf(inputs.project, 'data-static', !workspaceTrigger());

        // DSH names the Session's preset in three places that come and go:
        // the composer seat while the choice can still change, the hero seat
        // on the new-task screen, and the read-only header label afterwards.
        // A chip that read only the seat kept its last value forever, so a
        // PTC Session still showed Standard mode.
        const seatName = (node) => node
          ? text(node.querySelector(hostSelector('m2hUqa_seatLabel')))
            || text(node)
            || node.getAttribute('aria-label') || node.getAttribute('title') || ''
          : '';
        const seats = [...document.querySelectorAll(hostSelector('m2hUqa_seat'))]
          .filter((node) => !node.closest('[data-sidebar-chat]'));
        // Pick by ownership and label, not geometry: getClientRects() forced a
        // style and layout on every values pass. The composer card is already
        // resolved as the visible card; the hero seat only wins on the hero
        // surface, where the stage is not in the Session projection yet.
        const heroSeat = seats.find((node) => !card.contains(node) && seatName(node)) || null;
        const modeBtn = seats.find((node) => card.contains(node) && seatName(node))
          || (ROOT.getAttribute('data-fairy-surface') === 'hero' ? heroSeat : null)
          || seats.find(seatName) || null;
        const headerName = text(document.querySelector(`[data-slot="conversation.session.header.actions"] ${hostSelector('SVAs4q_label')}`));
        const presetId = projectionValue(activeSessionId(), 'agentPreset');
        const headerSlot = [...document.querySelectorAll('[data-slot="conversation.session.header.actions"]')]
          .find((node) => !node.closest('[data-sidebar-chat]'))
          || document.querySelector('[data-slot="conversation.session.header.actions"]');
        const headerPresetName = text(headerSlot?.querySelector('.dscfja_name'))
          || text(headerSlot?.querySelector('.dscfja_label'))
          || text(headerSlot?.querySelector('[data-slot-item]'));
        const modeLabel = headerPresetName
          || seatName(modeBtn)
          || headerName
          || (typeof presetId === 'string' ? (PRESET_NAMES[presetId] || presetId) : '')
          || seatName(seats[0]);
        const resolvedMode = displayLabel(modeLabel) || '模式';
        if (resolvedMode !== lastValues.mode) {
          lastValues.mode = resolvedMode;
          setTextIf(inputs.modeName, resolvedMode);
          if (inputs.mobileModeName) setTextIf(inputs.mobileModeName, resolvedMode);
        }

        const perm = q('[data-slot="conversation.input.permission"] button');
        const permLabel = perm && (perm.querySelector(hostSelector('mCj6Eq_triggerLabel')) || perm);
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
        const placeholder = card.querySelector('[data-composer-placeholder], ' + hostSelector('GRgSLq_placeholder'));
        if (placeholder) {
          const placeholderText = HERO_COPY.placeholder;
          setAttrIf(placeholder, 'data-fairy-ph', placeholderText);
        }
        if (input) setAttrIf(input, 'aria-label', HERO_COPY.placeholder);
      };

      // Plugin rows only exist while a sidebar panel is open; scanning the
      // whole document for them on every settle was pure waste.
      const syncPluginChrome = () => {
        const rows = panelRows();
        if (!rows.length) return;
        rememberPluginRows([...new Set(rows.map(panelLabel).filter(Boolean))]);
        applyPluginVisibilityRows(rows);
      };

      const syncSurfaceFlags = (force = false) => {
        if (!force && !surfaceDirty) return;
        surfaceDirty = false;
        // Only the main conversation's visible hero counts: a retained or
        // Sidebar-embedded hero must not flip the whole page's surface rules.
        const hero = [...document.querySelectorAll(hostSelector('an3WzG_composerHero'))].some((node) => {
          if (node.closest('[data-sidebar-chat]')) return false;
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        setAttrIf(ROOT, 'data-fairy-surface', hero ? 'hero' : 'active');
        if (hero && typeof markHeroEyeDirty === 'function') markHeroEyeDirty();
        setAttrIf(q('[data-conversation-scroll]'), 'data-fairy-scroll', '');
        setAttrIf(q('[data-slot="conversation.header"]'), 'data-fairy-header', '');
        setAttrIf(q(hostSelector('an3WzG_heroWorkspaceRow')), 'data-fairy-hero-ws', '');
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
      // Round 3 (#5): the idle blink/glance loop is a full-effects feature.
      // Low power never starts a timer; high effects wait for data-fairy-perf
      // ="ready" so the first frames stay quiet.
      const fxLive = () => ROOT.getAttribute('data-fairy-fx') === 'full'
        && ROOT.getAttribute('data-fairy-perf') === 'ready';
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
        if (eye) {
          if (['blink', 'half'].includes(eye.getAttribute('data-lid') || '')) eye.removeAttribute('data-lid');
          eye.removeAttribute('data-glance');
        }
      };
      const restartBlink = () => {
        if (typeof stopBlink === 'function') stopBlink();
        if (fxLive() && fairySettings.eye !== false) scheduleBlink();
      };
      onFxChange = () => { if (typeof restartBlink === 'function') restartBlink(); };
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
      if (typeof restartBlink === 'function') restartBlink();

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
      let sidebarWidthDirty = true;

      const applySidebarWidth = (width) => {
        if (width !== lastSidebarWidth) {
          lastSidebarWidth = width;
          ROOT.style.setProperty('--fairy-sidebar-w', width + 'px');
        }
        toggleAttrIf(ROOT, 'data-fairy-collapsed', width > 0 && width < 120);
      };
      // The sidebar ResizeObserver already fires on every real width change, so
      // the values pass reuses the last measurement instead of forcing a layout
      // on every frame.
      const syncSidebarWidth = () => {
        if (!sidebarWidthDirty && lastSidebarWidth >= 0) {
          applySidebarWidth(lastSidebarWidth);
          return;
        }
        const side = q(hostSelector('wtg9ga_root'));
        if (!side) return;
        sidebarWidthDirty = false;
        applySidebarWidth(Math.round(side.getBoundingClientRect().width));
      };

      // A wide window can still have a narrow chat column once both the left
      // sidebar and the right dock are open. Below 720px the three-wing dock
      // is unusable, so switch to the phone/compact composition instead of
      // squeezing the desktop one (the Build step duplicates the phone CSS
      // under html[data-fairy-compact]).
      let centerObserver = null;
      let observedCenter = null;
      let heroObserver = null;
      let observedHero = null;
      let compactDecided = false;
      const syncCompact = (force) => {
        // While the shell is still mounting the composer card can briefly
        // measure 680px, flip the compact composition on, then off again a
        // second later. Each flip re-matches the compact rules against the
        // whole document (measured ~600ms here). Keep the first decision, which
        // must exist before the first decorated paint, and re-decide once boot
        // is over.
        if (!force && compactDecided && ROOT.getAttribute('data-fairy-perf') === 'boot') return;
        const width = cachedColumnWidth >= 0 ? cachedColumnWidth : (cachedColumnWidth = columnWidth());
        const was = ROOT.hasAttribute('data-fairy-compact');
        // Hysteresis: a scrollbar or a sub-pixel width change at the edge must
        // not flip the whole composition back and forth.
        const compact = compactFor(width, was);
        compactDecided = true;
        toggleAttrIf(ROOT, 'data-fairy-compact', compact);
        if (was !== compact) {
          if (composerCard) updateRunningFlag(composerCard);
          ensureChatResizer();
          if (applyPreferredChatWidth) applyPreferredChatWidth();
        }
      };
      onBootReady = () => syncCompact(true);

      // The sidebar and the composer seat are observed directly, so width
      // changes never require polling or a full-document read.
      const attachObservers = () => {
        const side = q(hostSelector('wtg9ga_root'));
        if (side && side !== observedSidebar && window.ResizeObserver) {
          if (sidebarObserver) sidebarObserver.disconnect();
          observedSidebar = side;
          sidebarObserver = new ResizeObserver(() => {
            sidebarWidthDirty = true;
            cachedColumnWidth = -1;
            syncSidebarWidth();
            markHeroEyeDirty();
          });
          sidebarObserver.observe(side);
        }
        const center = q(hostSelector('mP3x-q_mainPanel'));
        if (center && center !== observedCenter && window.ResizeObserver) {
          if (centerObserver) centerObserver.disconnect();
          observedCenter = center;
          centerObserver = new ResizeObserver(() => {
            cachedColumnWidth = -1;
            syncCompact();
            markHeroEyeDirty();
          });
          centerObserver.observe(center);
        }
        const seat = q('[data-composer-seat]');
        if (seat && seat !== observedComposerSeat && window.ResizeObserver) {
          if (composerObserver) composerObserver.disconnect();
          observedComposerSeat = seat;
          composerObserver = new ResizeObserver(() => {
            cachedColumnWidth = -1;
            syncCompact();
            markHeroEyeDirty();
            if (placeInputGrip) placeInputGrip();
          });
          composerObserver.observe(seat);
        }
        // The home board changes height/columns as data arrives; observe the
        // hero itself (its translate/left writes never resize it) so the eye
        // re-locks to the settled layout without waiting for another event.
        const hero = q('.fairy-hero');
        if (hero && hero !== observedHero && window.ResizeObserver) {
          if (heroObserver) heroObserver.disconnect();
          observedHero = hero;
          heroObserver = new ResizeObserver(() => markHeroEyeDirty());
          heroObserver.observe(hero);
        }
      };

      const syncEye = () => {
        const eye = eyeNode();
        if (!eye || ROOT.getAttribute('data-fairy-surface') !== 'hero') return;
        // One document pass instead of three: working wins, then thinking,
        // then done/idle.
        let working = false;
        let busy = false;
        let done = false;
        for (const node of document.querySelectorAll('[data-phase], [data-content-phase]')) {
          const phase = node.getAttribute('data-phase') || node.getAttribute('data-content-phase');
          if (phase === 'working') { working = true; busy = true; break; }
          if (phase === 'thinking') busy = true;
          else if (phase === 'done' || phase === 'idle') done = true;
        }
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
        beginCardPass();
        lastValuesAt = Date.now();
        pendingValues = false;
        frameSessionActive = true;
        frameSessionReady = false;
        try {
          const sessionId = activeSessionId();
          const visibleId = visibleSessionId();
          syncSessionSignals();
          if (displayedSessionId !== sessionId || displayedVisibleSessionId !== visibleId) {
            displayedSessionId = sessionId;
            displayedVisibleSessionId = visibleId;
            surfaceDirty = true;
            composerLookupDirty = true;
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
          closeIdleComposerFocus();
          const currentCard = ensureComposerCard();
          if (currentCard !== composerCard) {
            if (!hasFreshInputGesture(currentCard)) userInteracted = false;
            closeIdleComposerFocus();
            syncComposerStructure();
          }
          syncComposerValues();
          renderTimerBar();
          updateRunningFlag(composerCard);
          syncPluginChrome();
          syncEye();
          if (heroEyeDirty) {
            heroEyeDirty = false;
            if (heroEyeFrame) { window.cancelAnimationFrame(heroEyeFrame); heroEyeFrame = 0; }
            if (ROOT.getAttribute('data-fairy-surface') === 'hero') centerHeroEye();
          }
          ensureSettingsBack();
          if (!composerKicked && composerCard && coarsePointer()) {
            composerKicked = true;
            composerKickTimer = window.setTimeout(() => {
              syncViewport();
              try { window.dispatchEvent(new Event('resize')); } catch (error) { /* ignore */ }
            }, 80);
          }
        } catch (error) {
          console.warn('[fairy-skin] sync failed', error);
        } finally {
          endCardPass();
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
      const queueComposerInput = (event) => {
        if (event && (!composerCard?.contains(event.target) || !event.target.closest?.('[data-composer-input]'))) return;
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
          syncComposerInput(true);
        });
      };
      track(() => {
        if (inputFrame) window.cancelAnimationFrame(inputFrame);
        if (viewportFrame) window.cancelAnimationFrame(viewportFrame);
        if (inputGripFrame) window.cancelAnimationFrame(inputGripFrame);
        inputGripFrame = 0;
        if (valuesFrame) window.cancelAnimationFrame(valuesFrame);
        if (structureFrame) window.cancelAnimationFrame(structureFrame);
        if (sidebarObserver) sidebarObserver.disconnect();
        if (composerObserver) composerObserver.disconnect();
        if (centerObserver) centerObserver.disconnect();
        if (heroObserver) heroObserver.disconnect();
        if (heroEyeFrame) window.cancelAnimationFrame(heroEyeFrame);
        heroEyeFrame = 0;
        if (chatWidthObserver) chatWidthObserver.disconnect();
        if (chatWidthPanelObserver) { chatWidthPanelObserver.disconnect(); chatWidthPanelObserver = null; }
        if (chatWidthAsideObserver) { chatWidthAsideObserver.disconnect(); chatWidthAsideObserver = null; }
        clearWidthOverride(chatWidthBody, chatWidthColumn);
        dropChatGrips();
        window.clearTimeout(composerKickTimer);
      });

      // Only mounting/removing a shell boundary needs decoration. Native
      // labels and Send/STOP swaps need values; editor changes need its local
      // height fit. Fairy-owned labels are outputs, never new input signals.
      let structureFrame = 0;
      const queueStructure = () => {
        if (timersDisposed || structureFrame) return;
        structureFrame = window.requestAnimationFrame(() => {
          structureFrame = 0;
          invalidateComposerCard();
          syncComposerStructure();
          queueValues();
        });
      };
      const shellBoundaries = `[data-composer-card], [data-composer-seat], ${hostSelector('mP3x-q_mainPanel')}, ${hostSelector('wtg9ga_root')}, [data-sidebar-right-panel], ${hostSelector('V4vHZW_column')}`;
      const shellChrome = `[data-slot="conversation.header"], ${hostSelector('AnXs9G_overlay')}, ${hostSelector('AnXs9G_panel')}, .sm-panelModal, ${hostSelector('wtg9ga_panelTitle')}, ${hostSelector('wtg9ga_panelRow')}, ${hostSelector('an3WzG_heroWorkspaceRow')}, ${hostSelector('an3WzG_composerHero')}`;
      const fairyChrome = '.fairy-wing, .fairy-mobile-chips, .fairy-mobile-row, .fairy-input-grip, .fairy-send, .fairy-height-chip, .fairy-timer-bar, .fairy-timer-pop, .fairy-model-pop, .fairy-ctx-pop, .fairy-mthink-pop, .fairy-optimize-btn, .fairy-chat-resizer, .fairy-toast, .fairy-settings, #fairy-bg';
      const elementOf = (node) => node?.nodeType === 1 ? node : node?.parentElement;
      const fairyOwns = (node) => Boolean(elementOf(node)?.closest(fairyChrome));
      const containsMatch = (node, selector) => node.nodeType === 1 && (node.matches(selector) || Boolean(node.querySelector(selector)));
      const observer = new MutationObserver((records) => {
        let structural = false;
        let relevant = false;
        let inputChanged = false;
        let heroLayout = false;
        if (timersDisposed) return;
        for (const record of records) {
          const target = elementOf(record.target);
          if (!target) continue;
          // Streamed transcript descendants are intentionally invisible to the
          // shell sync observer; skip them before the Fairy-decoration walk.
          if (target.closest('[data-chat-flow]')) continue;
          if (fairyOwns(target)) continue;
          if (target.closest('.fairy-home, .fairy-hero')) heroLayout = true;
          if (record.type === 'attributes') {
            if (record.attributeName === 'data-conversation-session') { structural = true; relevant = true; }
            // The right panel can open as an overlay without resizing the
            // centre column; re-select compact in the same frame.
            if (record.attributeName === 'data-sidebar-right-open') { structural = true; relevant = true; }
            // Conversation hosts can become visible by phase alone. Message
            // and tool phases inside that host do not replace its composer.
            if (record.attributeName === 'data-phase' || record.attributeName === 'data-content-phase') {
              if (target.matches(`${hostSelector('mP3x-q_mainPanel')}, [data-composer-seat], [data-conversation-session]`)) structural = true;
              else continue;
            }
            if (target === ROOT || target === document.body || inChrome(target)) relevant = true;
            continue;
          }
          if (target.closest('[data-composer-input]')) { inputChanged = true; continue; }
          const changed = [...record.addedNodes, ...record.removedNodes].filter((node) => !fairyOwns(node));
          if (changed.some((node) => containsMatch(node, shellBoundaries))) structural = true;
          // A host commit may remove our direct decorations without replacing
          // its card. Repair that boundary, but ignore our label/SVG writes.
          if (target === composerCard && wings && (!wings.left.isConnected || !wings.right.isConnected
            || !composerCard.querySelector('.fairy-send'))) structural = true;
          if (changed.length && (inChrome(target) || target.closest(shellChrome)
            || changed.some((node) => containsMatch(node, shellChrome)))) relevant = true;
          if (structural && relevant) break;
        }
        if (structural || relevant) { pendingValues = true; surfaceDirty = true; }
        if (structural) { composerLookupDirty = true; invalidateComposerCard(); }
        if (structural) queueStructure();
        else if (relevant) queueValues();
        else if (inputChanged) queueComposerInput();
        if (heroLayout) markHeroEyeDirty();
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        // Native state signals only; class/style writes and Fairy's own
        // data-fairy-* output attributes must not feed this observer.
        attributeFilter: ['data-ds-dark-theme', 'data-ds-light-theme', 'aria-label', 'aria-checked', 'aria-selected', 'aria-expanded', 'data-phase', 'data-content-phase', 'data-slot', 'data-conversation-session', 'data-sidebar-right-open'],
      });
      track(() => observer.disconnect());

      // Safety net: if a mount slips past the observer (or a host update
      // moves the composer), recover without a 500ms polling loop.
      // A Conversation the owner is watching is read as the bytes arrive. The
      // board only returns unread rows, so the client asks the host for this
      // one exact log version and acknowledges it; otherwise a turn watched
      // live reappears as unread the moment the owner opens Home.
      let liveReadKey = '';
      let liveReadAt = 0;
      let liveReadRequest = null;
      const ackLiveRead = async (force = false) => {
        if (timersDisposed || document.hidden || liveReadRequest) return;
        if (ROOT.getAttribute('data-fairy-surface') !== 'active') return;
        const sessionId = visibleSessionId();
        if (!sessionId) return;
        const now = Date.now();
        if (!force && now - liveReadAt < 7000) return;
        liveReadAt = now;
        const request = { controller: new AbortController() };
        liveReadRequest = request;
        const current = () => !timersDisposed && !document.hidden && visibleSessionId() === sessionId
          && ROOT.getAttribute('data-fairy-surface') === 'active';
        try {
          const response = await window.fetch('/fairy-skin/session-version?id=' + encodeURIComponent(sessionId), {
            cache: 'no-store', credentials: 'same-origin', signal: request.controller.signal,
          });
          const data = response.ok ? await response.json() : null;
          if (!current()) { liveReadAt = 0; return; }
          const version = data && data.ok === true ? data.version : null;
          if (!version || !Number.isFinite(version.ms) || !Number.isFinite(version.size)) { liveReadAt = 0; return; }
          // This endpoint's ms is the observation time, not the log mtime.
          // A nonempty log with the same byte size needs no repeat ACK.
          const key = sessionId + ':' + versionKey(version);
          if (key === liveReadKey) return;
          const result = await fairyHomeAct({ op: 'seen', sessionId, version, reply: 'ack' });
          if (current() && result?.ok === true) liveReadKey = key;
          else liveReadAt = 0;
        } catch (error) {
          liveReadAt = 0;
        } finally {
          if (liveReadRequest === request) liveReadRequest = null;
        }
      };
      track(() => { liveReadRequest?.controller.abort(); liveReadRequest = null; });
      const heartbeat = () => {
        if (document.hidden) return;
        beginCardPass();
        try {
          syncSessionSignals();
          heartbeatTick += 1;
          // A swapped or hidden card usually comes from a structural change the
          // observer already marks dirty; keep a 10 s safety probe for missed
          // mounts instead of resolving every card's rect on every beat.
          if (composerLookupDirty
            || (heartbeatTick % 5 === 0 && composerCardNode() !== composerCard)
            || !composerCard || !composerCard.isConnected || !composerCard.hasAttribute(COMPOSER_ATTR)
            || !wings || !wings.left.isConnected || !wings.right.isConnected) {
            syncComposerStructure();
            queueValues();
            return;
          }
          syncSurfaceFlags(heartbeatTick % 8 === 0);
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
          reconcileRecall();
          ackLiveRead();
        } finally {
          endCardPass();
        }
      };
      let heartbeatTick = 0;
      // Safety net only; structural changes still queue through the observer.
      // 2s keeps idle DOM work down without making panel state visibly stale.
      const heartbeatTimer = window.setInterval(heartbeat, 2000);
      track(() => window.clearInterval(heartbeatTimer));

      const onSettingsChange = () => {
        queueValues(); if (typeof restartBlink === 'function') restartBlink();
        if (applyPreferredChatWidth) applyPreferredChatWidth();
      };
      window.addEventListener('fairy-settings-change', onSettingsChange);
      track(() => window.removeEventListener('fairy-settings-change', onSettingsChange));

      const onInput = queueComposerInput;
      // Native panel attributes and ResizeObservers handle normal layout
      // changes. Only these shell toggles need a bounded transition fallback;
      // clicking messages, todo rows or map controls never starts a full sync.
      let layoutClickTimer = 0;
      const onDocClick = (event) => {
        if (!event.target?.closest?.('[data-sidebar-right-expand], [data-dsh-bottom-toggle], [data-sidebar-opener]')) return;
        window.clearTimeout(layoutClickTimer);
        layoutClickTimer = window.setTimeout(() => {
          layoutClickTimer = 0;
          if (!timersDisposed) {
            cachedColumnWidth = -1;
            syncCompact();
          }
        }, 180);
      };
      document.addEventListener('input', onInput, true);
      document.addEventListener('click', onDocClick, true);
      track(() => document.removeEventListener('input', onInput, true));
      track(() => document.removeEventListener('click', onDocClick, true));
      track(() => window.clearTimeout(layoutClickTimer));
      const onWindowResize = () => {
        cachedColumnWidth = -1;
        sidebarWidthDirty = true;
        markHeroEyeDirty();
        queueValues();
      };
      window.addEventListener('resize', onWindowResize, { passive: true });
      track(() => window.removeEventListener('resize', onWindowResize));

      const ensureSettingsBack = () => {
        const panel = document.querySelector(hostSelector('AnXs9G_panel'));
        if (!panel || panel.querySelector('.fairy-settings-back')) return;
        const title = panel.querySelector(hostSelector('AnXs9G_navTitle'));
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
      const closeOnNav = () => { closeFairyPopovers(); queueValues(); ackLiveRead(true); };
      const onSendContextMenu = (event) => {
        const target = event.target;
        if (!target || !target.closest) return;
        // Embedded Sidebar chats reuse the native primary button but belong to
        // another Session: their context menu must stay native.
        if (target.closest('[data-sidebar-chat]')) return;
        const anchor = target.closest(`${hostSelector('GRgSLq_primary')}, .fairy-send`);
        if (!anchor) return;
        // Only the decorated primary composer owns this menu.
        const card = anchor.closest('[data-composer-card]');
        if (!card || !composerCard || card !== composerCard) return;
        event.preventDefault(); event.stopPropagation();
        openSendMenu(anchor, event.clientX, event.clientY);
      };
      document.addEventListener('contextmenu', onSendContextMenu, true);
      track(() => document.removeEventListener('contextmenu', onSendContextMenu, true));
      const blockPluginPin = (event) => {
        const row = event.target && event.target.closest && event.target.closest(`${hostSelector('wtg9ga_panelEntry')}, ${hostSelector('wtg9ga_panelRow')}`);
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
        // Restore the native surface even when the host preloaded the sheet:
        // every Fairy rule is gated by this attribute, so a real unload must
        // drop it rather than leaving half a skin over removed controls. HMR
        // re-applies in the same task, so the marker returns immediately.
        ROOT.removeAttribute('data-fairy-skin');
        ROOT.removeAttribute('data-fairy-ready');
        ROOT.removeAttribute('data-fairy-disabled');
        ROOT.removeAttribute('data-fairy-perf');
        ROOT.removeAttribute('data-fairy-theme');
        ROOT.removeAttribute('data-fairy-surface');
        ROOT.removeAttribute('data-fairy-fx');
        ROOT.removeAttribute('data-fairy-fx-pkg');
        ROOT.removeAttribute('data-fairy-fx-runtime');
        ROOT.removeAttribute('data-fairy-fx-focus');
        ROOT.removeAttribute('data-fairy-fx-typing');
        ROOT.removeAttribute('data-fairy-fx-sending');
        ROOT.removeAttribute('data-fairy-fx-preview');
        ROOT.removeAttribute('data-fairy-hidden');
        ROOT.removeAttribute('data-fairy-keyboard');
        ROOT.removeAttribute('data-fairy-eye');
        ROOT.removeAttribute('data-fairy-wave');
        ROOT.removeAttribute('data-fairy-grain');
        ROOT.removeAttribute('data-fairy-grid');
        ROOT.removeAttribute('data-fairy-composer-width');
        for (const name of ['--fairy-vvh', '--fairy-keyboard-inset', '--fairy-sidebar-w', '--fairy-hero-lift', '--fairy-eye-shift-x']) {
          ROOT.style.removeProperty(name);
        }
        const heroFx = document.querySelector('.fairy-hero');
        if (heroFx) for (const name of ['--fairy-hero-lift', '--fairy-eye-shift-x']) heroFx.style.removeProperty(name);
        document.querySelectorAll('[data-fairy-chat-column]').forEach((node) => node.removeAttribute('data-fairy-chat-column'));
        document.querySelectorAll('.fairy-settings-back, .fairy-recall, .fairy-send-menu, .fairy-timer-pop, .fairy-timer-bar, .fairy-toast').forEach((node) => node.remove());
        document.getElementById('fairy-bg')?.remove();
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
