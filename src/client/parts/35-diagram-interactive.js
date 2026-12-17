    // ── interactive diagrams ───────────────────────────────────────────────
    // Mermaid renders a sanitized, static SVG inside `[data-genui-mermaid]`.
    // Next to an interactive map card that reads as dead weight, so this layer
    // adds inline pan/zoom and node focus on top of the rendered SVG. It is
    // pure DOM work in our own bundle: the hash-locked GenUI vendor stays
    // byte-identical, and every listener is torn down with the client.
    const FAIRY_DIAGRAM_HOST = '[data-genui-mermaid]';
    const FAIRY_DIAGRAM_DIALOG = '[data-genui-mermaid-stage]';
    const FAIRY_DIAGRAM_MIN_ZOOM = 0.4;
    const FAIRY_DIAGRAM_MAX_ZOOM = 4;

    function fairyDiagramClamp(value, min, max) {
      return Math.max(min, Math.min(max, value));
    }

    // Natural size of a rendered diagram: the viewBox is authoritative (it is
    // the coordinate space the SVG content is drawn in); width/height are only
    // a fallback for hand-written SVG without one.
    function fairyDiagramNaturalSize(svg) {
      const box = svg && svg.viewBox && svg.viewBox.baseVal;
      if (box && box.width > 0 && box.height > 0) return { width: box.width, height: box.height };
      const width = parseFloat(svg && svg.getAttribute('width'));
      const height = parseFloat(svg && svg.getAttribute('height'));
      if (width > 0 && height > 0) return { width, height };
      return null;
    }

    // Display scale for a diagram: never above its own size (that is what blows
    // a small flowchart up to the full column on a PC), shrinking only as far
    // as the stage needs to show the whole drawing.
    function fairyDiagramFit(stageWidth, stageHeight, width, height) {
      if (!(stageWidth > 0) || !(stageHeight > 0) || !(width > 0) || !(height > 0)) return 1;
      return Math.min(1, stageWidth / width, stageHeight / height);
    }

    // `genui-mermaid-0-flowchart-A-0` -> `A`; keeps hyphens and underscores
    // that belong to the author's node id and only drops the trailing index.
    function fairyDiagramNodeKey(node, svgId) {
      const id = (node && node.id) || '';
      if (!id) return null;
      let rest = svgId && id.indexOf(svgId + '-') === 0 ? id.slice(svgId.length + 1) : id;
      if (rest.indexOf('flowchart-') === 0) rest = rest.slice('flowchart-'.length);
      const cut = rest.lastIndexOf('-');
      if (cut > 0 && /^\d+$/.test(rest.slice(cut + 1))) rest = rest.slice(0, cut);
      return rest || null;
    }

    // Edges carry `data-id="L_<from>_<to>_<n>"`. Node ids may themselves contain
    // `_`, so resolve both ends against the known node keys (longest prefix
    // wins) instead of splitting on the separator.
    function fairyDiagramEdgeEnds(edge, keys) {
      const raw = (edge && edge.getAttribute('data-id')) || '';
      const match = /^L[_-](.+)$/.exec(raw);
      if (!match) return null;
      const core = match[1].replace(/[_-]\d+$/, '');
      let best = null;
      keys.forEach((key) => {
        if (core.indexOf(key + '_') !== 0) return;
        const rest = core.slice(key.length + 1);
        if (!keys.has(rest)) return;
        if (!best || key.length > best[0].length) best = [key, rest];
      });
      return best;
    }

    // Enhance one rendered Mermaid SVG. Returns a disposer, or null when the
    // node is not (or no longer) a GenUI diagram.
    function fairyDiagramEnhance(svg) {
      const stage = svg && svg.parentElement;
      if (!stage || !stage.closest || !stage.closest(FAIRY_DIAGRAM_HOST)) return null;
      if (svg.__fairyDiagramEnhanced) return null;
      svg.__fairyDiagramEnhanced = true;
      stage.classList.add('fairy-diagram-stage');

      // The host stylesheet stretches the SVG to the column (width:100%) and
      // clamps it with max-height, which fights the drawing's own ratio. Pin
      // the layout box to the natural size; the view below does the scaling.
      const natural = fairyDiagramNaturalSize(svg);
      const originalStyle = svg.getAttribute('style');
      if (natural) {
        svg.style.width = natural.width + 'px';
        svg.style.height = natural.height + 'px';
        svg.style.maxWidth = 'none';
        svg.style.maxHeight = 'none';
      }

      const cleanups = [];
      const on = (target, type, handler, options) => {
        target.addEventListener(type, handler, options);
        cleanups.push(() => target.removeEventListener(type, handler, options));
      };

      const zoomChip = document.createElement('button');
      zoomChip.type = 'button';
      zoomChip.className = 'fairy-diagram-zoom';
      zoomChip.setAttribute('aria-label', '重置图表缩放');
      zoomChip.hidden = true;
      const chip = document.createElement('div');
      chip.className = 'fairy-diagram-chip';
      chip.setAttribute('aria-live', 'polite');
      chip.hidden = true;
      const chipLabel = document.createElement('span');
      chipLabel.className = 'fairy-diagram-chip-label';
      const chipMeta = document.createElement('span');
      chipMeta.className = 'fairy-diagram-chip-meta';
      chip.append(chipLabel, chipMeta);
      stage.append(zoomChip, chip);
      cleanups.push(() => { zoomChip.remove(); chip.remove(); });

      const nodes = Array.prototype.slice.call(svg.querySelectorAll('g.node'));
      const keyByNode = new Map();
      const nodeByKey = new Map();
      const keys = new Set();
      nodes.forEach((node) => {
        const key = fairyDiagramNodeKey(node, svg.id);
        if (!key || keys.has(key)) return;
        keys.add(key);
        keyByNode.set(node, key);
        nodeByKey.set(key, node);
        node.setAttribute('tabindex', '0');
        node.setAttribute('role', 'button');
      });
      const edges = Array.prototype.slice.call(svg.querySelectorAll('path[data-edge]'));
      const edgeEnds = new Map();
      edges.forEach((edge) => {
        const ends = fairyDiagramEdgeEnds(edge, keys);
        if (ends) edgeEnds.set(edge, ends);
      });
      // Mermaid emits edge labels in edge order; only pair them when the counts
      // agree, otherwise leave labels alone rather than dim the wrong one.
      const labels = Array.prototype.slice.call(svg.querySelectorAll('g.edgeLabels > g.edgeLabel'));
      const labelForEdge = new Map();
      if (labels.length === edges.length) edges.forEach((edge, index) => labelForEdge.set(edge, labels[index]));

      let selectedKey = null;
      const applySelection = (key) => {
        selectedKey = key;
        if (!key) {
          svg.classList.remove('fairy-diagram-has-selection');
          nodes.forEach((node) => node.removeAttribute('data-fairy-focus'));
          edges.forEach((edge) => {
            edge.removeAttribute('data-fairy-edge');
            const label = labelForEdge.get(edge);
            if (label) label.removeAttribute('data-fairy-edge-label');
          });
          chip.hidden = true;
          return;
        }
        const neighbors = new Set();
        edges.forEach((edge) => {
          const ends = edgeEnds.get(edge);
          const active = Boolean(ends) && (ends[0] === key || ends[1] === key);
          if (active) {
            neighbors.add(ends[0] === key ? ends[1] : ends[0]);
            edge.setAttribute('data-fairy-edge', '1');
          } else {
            edge.removeAttribute('data-fairy-edge');
          }
          const label = labelForEdge.get(edge);
          if (!label) return;
          if (active) label.setAttribute('data-fairy-edge-label', '1');
          else label.removeAttribute('data-fairy-edge-label');
        });
        svg.classList.add('fairy-diagram-has-selection');
        nodes.forEach((node) => {
          const nodeKey = keyByNode.get(node);
          if (!nodeKey) return;
          node.setAttribute('data-fairy-focus', nodeKey === key ? 'selected' : (neighbors.has(nodeKey) ? 'neighbor' : ''));
        });
        const node = nodeByKey.get(key);
        chipLabel.textContent = node ? (node.textContent || '').trim().replace(/\s+/g, ' ') : key;
        chipMeta.textContent = neighbors.size ? '直接关联 ' + neighbors.size + ' 个节点' : '没有出边或入边';
        chip.hidden = false;
      };

      // The fitted view is the baseline: the diagram is shown whole at its own
      // size or smaller, and zoom, pan and reset are relative to it.
      const view = { scale: 1, x: 0, y: 0 };
      const fit = { scale: 1, x: 0, y: 0 };
      let touched = false;
      const sameAsFit = () => Math.abs(view.scale - fit.scale) <= 0.001
        && Math.abs(view.x - fit.x) <= 0.5 && Math.abs(view.y - fit.y) <= 0.5;
      const applyView = () => {
        svg.style.transformOrigin = '0 0';
        svg.style.transform = 'translate(' + view.x + 'px, ' + view.y + 'px) scale(' + view.scale + ')';
        zoomChip.hidden = sameAsFit();
        zoomChip.textContent = Math.round(view.scale / fit.scale * 100) + '%';
      };
      const resetView = () => {
        const box = stage.getBoundingClientRect();
        fit.scale = natural ? fairyDiagramFit(box.width, box.height, natural.width, natural.height) : 1;
        fit.x = natural ? (box.width - natural.width * fit.scale) / 2 : 0;
        fit.y = natural ? (box.height - natural.height * fit.scale) / 2 : 0;
        view.scale = fit.scale;
        view.x = fit.x;
        view.y = fit.y;
        touched = false;
        applyView();
      };
      let resizeObserver = null;
      if (natural && typeof ResizeObserver === 'function') {
        // A column or window resize changes the fitted baseline; follow it only
        // while the reader has not zoomed away from that baseline.
        resizeObserver = new ResizeObserver(() => { if (!touched) resetView(); });
        resizeObserver.observe(stage);
      }

      on(stage, 'wheel', (event) => {
        if (!event.deltaY) return;
        event.preventDefault();
        const rect = stage.getBoundingClientRect();
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        const next = fairyDiagramClamp(
          view.scale * Math.exp(-event.deltaY * 0.0015),
          Math.min(FAIRY_DIAGRAM_MIN_ZOOM, fit.scale),
          FAIRY_DIAGRAM_MAX_ZOOM,
        );
        const ratio = next / view.scale;
        view.x = px - ratio * (px - view.x);
        view.y = py - ratio * (py - view.y);
        view.scale = next;
        touched = true;
        applyView();
      }, { passive: false });

      const pointers = new Map();
      let drag = null;
      let pinch = null;
      let suppressClick = false;
      const stagePoint = (clientX, clientY) => {
        const rect = stage.getBoundingClientRect();
        return { x: clientX - rect.left, y: clientY - rect.top };
      };

      on(stage, 'pointerdown', (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (event.target.closest && event.target.closest('button')) return;
        if (stage.setPointerCapture) {
          try { stage.setPointerCapture(event.pointerId); } catch (error) { /* not capturable */ }
        }
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 1) {
          drag = { x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY, moved: false };
        } else if (pointers.size === 2) {
          const points = Array.from(pointers.values());
          const mid = stagePoint((points[0].x + points[1].x) / 2, (points[0].y + points[1].y) / 2);
          pinch = {
            distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) || 1,
            mid,
            scale: view.scale,
            x: view.x,
            y: view.y,
          };
          drag = null;
        }
      });

      on(stage, 'pointermove', (event) => {
        if (!pointers.has(event.pointerId)) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pinch && pointers.size >= 2) {
          const points = Array.from(pointers.values()).slice(0, 2);
          const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) || 1;
          const next = fairyDiagramClamp(pinch.scale * (distance / pinch.distance), Math.min(FAIRY_DIAGRAM_MIN_ZOOM, fit.scale), FAIRY_DIAGRAM_MAX_ZOOM);
          const ratio = next / pinch.scale;
          view.x = pinch.mid.x - ratio * (pinch.mid.x - pinch.x);
          view.y = pinch.mid.y - ratio * (pinch.mid.y - pinch.y);
          view.scale = next;
          touched = true;
          applyView();
          return;
        }
        if (!drag) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!dx && !dy) return;
        drag.x = event.clientX;
        drag.y = event.clientY;
        if (!drag.moved && Math.hypot(event.clientX - drag.x0, event.clientY - drag.y0) > 4) {
          drag.moved = true;
          suppressClick = true;
          stage.setAttribute('data-fairy-dragging', '');
        }
        view.x += dx;
        view.y += dy;
        touched = true;
        applyView();
      });

      const endPointer = (event) => {
        pointers.delete(event.pointerId);
        if (pointers.size < 2) pinch = null;
        if (pointers.size === 0) {
          drag = null;
          stage.removeAttribute('data-fairy-dragging');
        }
      };
      on(stage, 'pointerup', endPointer);
      on(stage, 'pointercancel', endPointer);

      // Capture phase: run before GenUI's own click-to-enlarge handler, so a
      // node click focuses the node instead of opening the preview dialog.
      on(stage, 'click', (event) => {
        if (event.target.closest && event.target.closest('.fairy-diagram-zoom, .fairy-diagram-chip')) return;
        if (suppressClick) {
          suppressClick = false;
          event.stopPropagation();
          event.preventDefault();
          return;
        }
        const node = event.target.closest ? event.target.closest('g.node') : null;
        if (node && svg.contains(node)) {
          event.stopPropagation();
          event.preventDefault();
          const key = keyByNode.get(node);
          if (key) applySelection(selectedKey === key ? null : key);
          return;
        }
        if (selectedKey) {
          event.stopPropagation();
          applySelection(null);
          return;
        }
        if (!sameAsFit()) {
          event.stopPropagation();
          resetView();
        }
      }, true);

      on(zoomChip, 'click', (event) => {
        event.preventDefault();
        resetView();
      });

      on(svg, 'keydown', (event) => {
        if (event.key === 'Escape') {
          if (selectedKey) applySelection(null);
          resetView();
          return;
        }
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const node = event.target.closest ? event.target.closest('g.node') : null;
        if (!node) return;
        event.preventDefault();
        event.stopPropagation();
        const key = keyByNode.get(node);
        if (key) applySelection(selectedKey === key ? null : key);
      });

      resetView();

      return () => {
        if (resizeObserver) resizeObserver.disconnect();
        cleanups.forEach((fn) => fn());
        stage.classList.remove('fairy-diagram-stage');
        stage.removeAttribute('data-fairy-dragging');
        svg.classList.remove('fairy-diagram-has-selection');
        svg.style.transform = '';
        svg.style.transformOrigin = '';
        if (originalStyle === null) svg.removeAttribute('style');
        else svg.setAttribute('style', originalStyle);
        nodes.forEach((node) => {
          node.removeAttribute('data-fairy-focus');
          node.removeAttribute('tabindex');
          node.removeAttribute('role');
        });
        edges.forEach((edge) => edge.removeAttribute('data-fairy-edge'));
        labels.forEach((label) => label.removeAttribute('data-fairy-edge-label'));
        svg.__fairyDiagramEnhanced = false;
      };
    }

    // The preview dialog sizes the diagram by the stage height, so a small
    // flowchart opens several times larger than it was drawn. Pin the SVG to
    // its natural box; the dialog's own zoom and pan still work on top.
    const dialogCapped = new WeakSet();
    function fairyDiagramCapDialog(host) {
      const svg = host.querySelector('svg');
      if (!svg || dialogCapped.has(svg)) return;
      const natural = fairyDiagramNaturalSize(svg);
      if (!natural) return;
      dialogCapped.add(svg);
      svg.style.maxWidth = natural.width + 'px';
      svg.style.maxHeight = natural.height + 'px';
    }

    // Watch the conversation for newly rendered Mermaid diagrams. Streaming
    // replaces the SVG on every re-render, so disconnected entries are pruned
    // before their listeners can pile up.
    function installDiagramInteractivity() {
      if (typeof document === 'undefined' || typeof window === 'undefined') return () => {};
      const active = new Map();
      let raf = 0;
      const prune = () => {
        active.forEach((cleanup, svg) => {
          if (svg.isConnected) return;
          cleanup();
          active.delete(svg);
        });
      };
      const scan = () => {
        raf = 0;
        prune();
        document.querySelectorAll(FAIRY_DIAGRAM_HOST).forEach((host) => {
          const svg = host.querySelector('svg');
          if (!svg || active.has(svg)) return;
          const cleanup = fairyDiagramEnhance(svg);
          if (cleanup) active.set(svg, cleanup);
        });
        document.querySelectorAll(FAIRY_DIAGRAM_DIALOG).forEach(fairyDiagramCapDialog);
      };
      const schedule = () => {
        if (raf) return;
        raf = window.requestAnimationFrame(scan);
      };
      // The observer sees the whole document, so its callback must stay cheap:
      // a full-document scan per mutation batch used to run on every keystroke
      // and every streaming token. Only a record that can actually change the
      // diagram set schedules a scan; a removed node matters only while an
      // enhanced SVG is still tracked (that scan prunes it).
      const touchesDiagrams = (records) => {
        for (const record of records) {
          if (record.type === 'attributes') return true;
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.matches?.(DIAGRAM_ANY) || node.closest?.(DIAGRAM_ANY)
              || node.querySelector?.(DIAGRAM_ANY)) return true;
          }
        }
        // Any removed element used to schedule a full scan while a diagram was
        // active (toasts, pending bubbles). Only an actual disconnect matters.
        if (active.size) for (const svg of active.keys()) if (!svg.isConnected) return true;
        return false;
      };
      const DIAGRAM_ANY = `${FAIRY_DIAGRAM_HOST}, ${FAIRY_DIAGRAM_DIALOG}`;
      let observer = null;
      if (typeof MutationObserver === 'function') {
        observer = new MutationObserver((records) => { if (touchesDiagrams(records)) schedule(); });
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-genui-mermaid'],
        });
      }
      scan();
      return () => {
        if (observer) observer.disconnect();
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
        active.forEach((cleanup) => cleanup());
        active.clear();
      };
    }
