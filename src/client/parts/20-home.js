    // ── home dashboard ────────────────────────────────────────────────────
    // The new-chat page carries what the profile's own session list cannot:
    // Timeline progress for recent sessions plus personal and per-project
    // todos. The host half (lib/home.js) owns both the aggregation and the
    // JSON file, so this component never touches a session log.
    const HOME_ENDPOINT = '/fairy-skin/home';
    const HOME_REFRESH_MS = 30000;
    const HOME_RUNNING_REFRESH_MS = 10000;
    /** Nodes shown per project on the home board; the rest live on the 待办 page. */
    const TODO_ROWS = 4;
    let fairyToastSink = null;
    const notifyFairy = (text) => { if (fairyToastSink) fairyToastSink(text); };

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
    function fairyValidDate(value) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
      const date = new Date(value + 'T12:00:00');
      return Number.isFinite(date.getTime())
        && date.getFullYear() === Number(value.slice(0, 4))
        && date.getMonth() + 1 === Number(value.slice(5, 7))
        && date.getDate() === Number(value.slice(8, 10));
    }

    /**
     * Phase of a session row. v2 snapshots send it explicitly; an old snapshot
     * only knew `running`, so anything not running counts as finished — an
     * unread row that is not being generated has stopped producing output.
     */
    function fairyRowRunning(row) {
      if (!row) return false;
      if (row.phase === 'running') return true;
      if (row.phase === 'finished') return false;
      return row.running === true;
    }

    /**
     * Does this row have a measured task tree? v2 sends `hasTree`; on a v1
     * snapshot only measured rows carried `parts` or a numeric `progress`
     * (v2 fills 0/100 for no-tree rows, so `percent` cannot be the signal).
     */
    function fairyRowHasTree(row) {
      if (!row) return false;
      if (row.hasTree === true) return true;
      if (row.hasTree === false) return false;
      return Boolean(row.parts) || Number.isFinite(row.progress);
    }

    /** Integer percentage: measured for a tree, 0/100 for a bare conversation. */
    function fairyRowPercent(row) {
      if (fairyRowHasTree(row)) {
        const value = Number.isFinite(row.percent) ? row.percent
          : (Number.isFinite(row.progress) ? row.progress : 0);
        return Math.max(0, Math.min(100, Math.round(value)));
      }
      return fairyRowRunning(row) ? 0 : 100;
    }

    /** Three segments for a tree; a flat bar still needs its filled width. */
    function fairyRowParts(row, percent) {
      const parts = row && row.parts;
      const values = parts ? [parts.done, parts.active, parts.pending] : [];
      if (values.length === 3 && values.every((value) => Number.isFinite(value))) {
        return {
          done: Math.max(0, Math.min(100, parts.done)),
          active: Math.max(0, Math.min(100, parts.active)),
          pending: Math.max(0, Math.min(100, parts.pending)),
        };
      }
      return { done: percent, active: 0, pending: Math.max(0, 100 - percent) };
    }

    function fairyRowLogMs(row) {
      const log = row && row.log;
      if (log && Number.isFinite(log.ms) && log.ms > 0) return log.ms;
      return Number.isFinite(row && row.updatedAt) ? row.updatedAt : 0;
    }

    /**
     * Inside one workspace group, sort by rank ascending: finished-and-unread
     * first (newest finish first), then running rows (newest output first),
     * then the rest. Host v2 sends the number; the fallback reproduces the same
     * order for old snapshots that may still sit in a browser cache.
     */
    function fairyCompareRows(a, b) {
      const rankA = Number(a && a.rank);
      const rankB = Number(b && b.rank);
      if (Number.isFinite(rankA) && Number.isFinite(rankB)) {
        return rankA - rankB || String(a.id || '').localeCompare(String(b.id || ''));
      }
      const bucket = (row) => (fairyRowRunning(row) ? 1 : (row && row.unread === true) ? 0 : 2);
      const left = bucket(a);
      const right = bucket(b);
      const stamp = (row) => {
        if (bucket(row) === 0 && Number.isFinite(row && row.finishedAt)) return row.finishedAt;
        return fairyRowLogMs(row);
      };
      return left - right || stamp(b) - stamp(a) || String(a.id || '').localeCompare(String(b.id || ''));
    }

    /**
     * Did the log produce output at/after a version the owner just
     * acknowledged? Mirrors the host cursor: a newer mtime wins; an equal mtime
     * needs a bigger size, and an unknown size never hides new output.
     */
    function fairyVersionNewer(log, floor) {
      const ms = Number(log && log.ms) || 0;
      const base = Number(floor && floor.ms) || 0;
      if (ms !== base) return ms > base;
      if (!floor) return false;
      if (!Number.isFinite(Number(log && log.size)) || !Number.isFinite(Number(floor.size))) return false;
      return Number(log.size) > Number(floor.size);
    }

    /**
     * One composer for every add entry point: home panels, the todo page and
     * each project group. It owns validation and submission, not list rendering.
     */
    /**
     * One composer for every add entry point: home panels and the todo page.
     * One form for one batch — every non-empty line is a todo, one date covers
     * the batch, and a failed save keeps the draft so nothing is retyped.
     */
    function FairyTodoDialog(props) {
      const projects = Array.isArray(props.projects) ? props.projects : [];
      const initialProject = projects.some((item) => item.project === props.initialProject)
        ? props.initialProject : (props.initialScope === 'project' ? (projects[0] || {}).project || '' : '');
      const [scope, setScope] = React.useState(props.initialScope === 'project' ? 'project' : 'personal');
      const [project, setProject] = React.useState(initialProject);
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
      const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
      const chars = lines.reduce((sum, line) => sum + line.length, 0);
      // Grow with the pasted plan, never past 8 rows: a one-line todo must not
      // reserve seven fixed rows, and a long plan should not become a page.
      const rows = Math.min(8, Math.max(3, text.split('\n').length));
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
        const values = text.split('\n').map((line) => line.trim()).filter(Boolean);
        if (!values.length) { setError('请至少输入一条待办'); return; }
        if (values.length > 200) { setError('单次最多添加 200 条待办'); return; }
        if (values.some((line) => line.length > 200)) { setError('每条待办最多 200 字'); return; }
        if (due && !fairyValidDate(due)) { setError('请选择有效截止日期'); return; }
        const items = values.map((line) => ({ text: line, due }));
        setBusy(true);
        setError('');
        const next = await fairyHomeAct({ op: 'batch', scope, ...(scope === 'project' ? { project } : {}), items });
        setBusy(false);
        if (!next) {
          const message = '待办保存失败，草稿已保留';
          setError(message);
          notifyFairy(message);
          return;
        }
        notifyFairy('已添加 ' + items.length + ' 条待办');
        if (typeof props.onSaved === 'function') props.onSaved(next, { op: 'batch', items });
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
              h('h2', { id: titleId }, '新建待办'),
              h('p', null, '一行一条，保存到 Fairy 首页与待办页。')),
            h('button', { type: 'button', className: 'fairy-todo-close', 'aria-label': '关闭', disabled: busy, onClick: close }, '×')),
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
            h('label', { className: 'fairy-todo-field' },
              h('span', { className: 'fairy-todo-label' }, '待办内容'),
              h('textarea', {
                ref: inputRef,
                className: 'fairy-todo-content',
                value: text,
                rows,
                autoComplete: 'off',
                'aria-label': '待办内容',
                placeholder: '一行一条，例如：\n完成依赖梳理\n输出周报',
                onChange: (event) => { setText(event.target.value); setError(''); },
                onKeyDown: onEditorKeyDown,
              }),
              h('span', { className: 'fairy-todo-count' }, lines.length + ' 条 · ' + chars + ' 字')),
            h('div', { className: 'fairy-todo-field' },
              h('span', { className: 'fairy-todo-label' }, '截止日期'),
              h('div', { className: 'fairy-todo-date-row' },
                h('input', { type: 'date', 'aria-label': '截止日期', value: due, onChange: (event) => { setDue(event.target.value); setError(''); } }),
                h('button', { type: 'button', onClick: () => setDue(today) }, '今天'),
                h('button', { type: 'button', onClick: () => setDue(fairyDateOffset(today, 1)) }, '明天'),
                h('button', { type: 'button', onClick: () => setDue('') }, '无日期')),
              h('span', { className: 'fairy-todo-hint' }, '可选；一个日期作用于本次添加的全部条目，行首不再解析日期。'))),
          error ? h('div', { className: 'fairy-todo-error', role: 'alert' }, error) : null,
          h('footer', { className: 'fairy-todo-dialog-foot' },
            h('span', null, 'Ctrl / ⌘ + Enter 保存'),
            h('div', null,
              h('button', { type: 'button', className: 'fairy-todo-cancel', disabled: busy, onClick: close }, '取消'),
              h('button', {
                type: 'submit', className: 'fairy-todo-submit', disabled: busy || !text.trim() || (scope === 'project' && !project),
                'aria-busy': busy,
              }, busy ? '保存中…' : '保存')))));
      return ReactDOM.createPortal(overlay, document.body);
    }

    function FairyHome() {
      const homeRef = React.useRef(null);
      // The board always starts from a skeleton, never from the previous
      // mount's rows: an old project list is not evidence about this scan.
      const [data, setData] = React.useState(null);
      const [failed, setFailed] = React.useState(false);
      const [stale, setStale] = React.useState(false);
      const [todoDialog, setTodoDialog] = React.useState(null);
      const closeTodo = React.useCallback(() => setTodoDialog(null), []);
      const [paneProject, setPaneProject] = React.useState('');
      const setProject = (name) => setPaneProject(name);
      // Session ids removed by a row click, with the log version that click
      // acknowledged. A poll landing before the seen POST must not flash the
      // row back; genuinely newer output clears the floor and shows again.
      const seenFloor = React.useRef(new Map());
      const retryTimer = React.useRef(0);

      // The column heights are measured, not guessed from the viewport: a fixed
      // calc(100dvh - N) left the project panel's bottom buttons under the
      // composer on tablets, which is why that side 「would not scroll」.
      // Layout effect: the measured cap must exist before the board's first
      // paint, or a tablet frame shows panels under the composer shortcuts.
      React.useLayoutEffect(() => {
        const root = homeRef.current;
        if (!root) return undefined;
        // Write only when the number really changed. fit() used to assign the
        // same maxHeight on every DOM mutation, so a settled board still paid
        // a style recalc and could paint 1px off while the composer animated.
        const writeStyle = (node, prop, value) => {
          if (!node) return;
          if (node.style[prop] !== value) node.style[prop] = value;
        };
        const clearStyle = (node, prop) => {
          if (node && node.style[prop]) node.style[prop] = '';
        };
        const fit = () => {
          // Read the ref on every call: the slot host can re-create the board
          // DOM without re-running this effect, and a captured node would then
          // receive a cap that the visible node never gets.
          const node = homeRef.current;
          if (!node) return;
          const composer = document.querySelector('[data-fairy-composer]')
            || document.querySelector('[data-slot="conversation.composer.bar"]');
          const top = node.getBoundingClientRect().top;
          const limit = composer ? composer.getBoundingClientRect().top : window.innerHeight - 24;
          // The board may scroll, but it must never paint under the composer's
          // top-right shortcuts ("main / 新建工作树"). Measure the real gap at
          // every width; the old code only capped the right column on wide
          // screens, so a tablet's left panel could cover that row.
          // Never force a minimum that exceeds the measured gap: on a short
          // tablet window 120px pushed the board back under the composer.
          const height = Math.max(0, Math.floor(limit - top - 14));
          const grid = node.querySelector('.fairy-home-grid');
          // `.single` means one panel; a two-panel board stacked by compact is
          // also one visual column. In that case the board itself scrolls, so
          // the project panel below the fold stays reachable.
          const columns = grid && grid.isConnected
            ? getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length
            : 1;
          const single = !grid || grid.classList.contains('single') || columns <= 1;
          if (single) {
            // One stacked column: the board itself scrolls.
            writeStyle(node, 'maxHeight', height + 'px');
            writeStyle(node, 'overflowY', 'auto');
            for (const column of node.querySelectorAll('.fairy-home-col')) {
              clearStyle(column, 'maxHeight');
              clearStyle(column, 'overflowY');
            }
          } else {
            // Two columns: cap the right column, and cap the session body
            // itself on the left. Capping the left column made a wheel over the
            // list scroll the whole panel (the header moved); the body is the
            // only element allowed to scroll there.
            clearStyle(node, 'maxHeight');
            clearStyle(node, 'overflowY');
            const left = node.querySelector('.fairy-home-col-left');
            const right = node.querySelector('.fairy-home-col-right');
            clearStyle(left, 'maxHeight');
            clearStyle(left, 'overflowY');
            if (right) {
              // In compact the columns stack, so the right column starts below
              // the left panel. Capping it by the board's full height pushed
              // its bottom buttons under the composer.
              const rightHeight = Math.max(0, Math.floor(limit - right.getBoundingClientRect().top - 14));
              writeStyle(right, 'maxHeight', rightHeight + 'px');
              writeStyle(right, 'overflowY', 'auto');
            }
            const head = left && left.querySelector('.fairy-home-head');
            const body = left && left.querySelector('.fairy-home-sessions');
            if (body) {
              const headHeight = head ? head.getBoundingClientRect().height : 0;
              writeStyle(body, 'maxHeight', Math.max(0, Math.floor(height - headHeight - 8)) + 'px');
              writeStyle(body, 'overflowY', 'auto');
            }
          }
        };
        let frame = 0;
        let settleA = 0;
        let settleB = 0;
        const schedule = () => {
          if (frame) return;
          frame = window.requestAnimationFrame(() => { frame = 0; fit(); });
        };
        schedule();
        // The composer mounts and settles after the board; a ResizeObserver
        // only fires on size changes, not when it slides up. Two one-shot
        // settle passes (no polling) keep the measured cap honest.
        settleA = window.setTimeout(schedule, 160);
        settleB = window.setTimeout(schedule, 700);
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
        if (observer) observer.observe(root);
        // The composer mounts/moves after the board. Do NOT watch document.body:
        // any toast, spinner or streamed token used to schedule a layout read +
        // style write, which is what made settled elements twitch. A slot-host
        // re-creation re-runs this effect (the dependency below is the snapshot).
        const composerNode = document.querySelector('[data-fairy-composer]');
        const composerObserver = typeof ResizeObserver === 'function' && composerNode
          ? new ResizeObserver(schedule) : null;
        if (composerObserver) composerObserver.observe(composerNode);
        window.addEventListener('resize', schedule);
        return () => {
          if (frame) window.cancelAnimationFrame(frame);
          window.clearTimeout(settleA);
          window.clearTimeout(settleB);
          if (observer) observer.disconnect();
          if (composerObserver) composerObserver.disconnect();
          window.removeEventListener('resize', schedule);
        };
      }, [data]);

      const accept = React.useCallback((next) => {
        if (!next || next.ok !== true || next.pending === true) return false;
        const rows = Array.isArray(next.sessions) ? next.sessions : [];
        const sessions = [];
        for (const row of rows) {
          if (!row || typeof row.id !== 'string') continue;
          const floor = seenFloor.current.get(row.id);
          if (floor) {
            const log = row.log || { ms: row.updatedAt || 0 };
            if (!fairyVersionNewer(log, floor)) continue;
            seenFloor.current.delete(row.id);
          }
          sessions.push(row);
        }
        const clean = sessions.length === rows.length ? next : { ...next, sessions };
        fairyMarkVisibleSessionSeen(clean);
        setData(clean);
        setFailed(false);
        setStale(next.stale === true);
        window.clearTimeout(retryTimer.current);
        return true;
      }, []);

      const refresh = React.useCallback(() => {
        fairyHomeFetch().then((next) => {
          if (next && next.ok === true && next.pending !== true) {
            window.clearTimeout(retryTimer.current);
            accept(next);
            return;
          }
          if (next && next.ok === true) {
            // A cold host scan answers before it can measure: retry soon
            // instead of leaving the skeleton up for a full poll interval.
            window.clearTimeout(retryTimer.current);
            retryTimer.current = window.setTimeout(refresh, 3000);
            return;
          }
          setFailed(true);
        });
      }, [accept]);

      React.useEffect(() => { refresh(); }, [refresh]);

      // Work in flight is worth watching closely; an idle board only needs to
      // notice new output every 30s. Window focus always refreshes immediately.
      const anyRunning = Boolean(data && (data.sessions || []).some((row) => fairyRowRunning(row)));
      React.useEffect(() => {
        const tick = () => { if (!document.hidden) refresh(); };
        const timer = window.setInterval(tick, anyRunning ? HOME_RUNNING_REFRESH_MS : HOME_REFRESH_MS);
        const onVisible = () => { if (!document.hidden) refresh(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
          window.clearInterval(timer);
          document.removeEventListener('visibilitychange', onVisible);
        };
      }, [anyRunning, refresh]);
      React.useEffect(() => {
        const onFocus = () => refresh();
        // The settings card writes prefs through its own request; re-read as
        // soon as it lands so a toggled panel appears/disappears immediately.
        const onLocalWrite = () => refresh();
        window.addEventListener('focus', onFocus);
        window.addEventListener('fairy-home-refresh', onLocalWrite);
        return () => {
          window.removeEventListener('focus', onFocus);
          window.removeEventListener('fairy-home-refresh', onLocalWrite);
        };
      }, [refresh]);
      React.useEffect(() => () => window.clearTimeout(retryTimer.current), []);

      const prefs = (data && data.prefs) || {};
      const today = (data && data.today) || '';
      const personalAll = (data && data.todos && data.todos.personal) || [];
      const personalTomorrow = fairyDateOffset(today, 1);
      const stored = prefs.defaultProject || '';
      const project = stored || ((data && data.projects && data.projects[0]) || '');
      const infoByProject = new Map(((data && data.projectsInfo) || []).map((item) => [item.project, item]));
      const projectOptions = fairyTodoProjects(data);
      const projectsInfo = projectOptions.map((item) => infoByProject.get(item.project) || {
        project: item.project, percent: 0, sessions: 0, todosDone: 0, todosTotal: 0, parts: null,
      });
      const sessionsOf = (name) => ((data && data.sessions) || []).filter((row) => row.project === name);
      const todosOf = (name) => fairyProjectTodos(data, name);
      const ordered = (list) => {
        const items = list.slice();
        if (prefs.sort === 'manual') return items;
        items.sort((a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999') || a.createdAt - b.createdAt);
        return items;
      };
      // A project earns a panel only when it owns a todo line; a bare
      // workspace is a sidebar concern. Chips and the pane share this list.
      const ongoingProjects = projectsInfo
        .map((info) => ({ ...info, todosTotal: Number(info.todosTotal) || 0 }))
        .filter((info) => info.todosTotal > 0);
      const sessionGroups = projectsInfo
        .map((info) => ({ info, list: sessionsOf(info.project) }))
        .filter((group) => group.list.length > 0)
        .map((group) => ({ ...group, list: group.list.slice().sort(fairyCompareRows) }));
      const sessionTotal = sessionGroups.reduce((sum, group) => sum + group.list.length, 0);
      const sessionUnread = sessionGroups.reduce((sum, group) => sum + group.list.filter((row) => row.unread === true).length, 0);
      const sessionRunning = sessionGroups.reduce((sum, group) => sum + group.list.filter((row) => fairyRowRunning(row)).length, 0);
      // Personal board = yesterday's overdue + today + tomorrow, unfinished
      // only. Older overdue and completed rows stay on the 待办 page.
      const tomorrow = personalTomorrow;
      const yesterday = fairyDateOffset(today, -1);
      const openPersonal = ordered(personalAll).filter((item) => !item.done && item.due);
      const personalBuckets = [
        { key: 'over', label: '逾期', hint: '仅昨天', items: openPersonal.filter((item) => item.due === yesterday) },
        { key: 'today', label: '今天', hint: today.slice(5).replace('-', '/'), items: openPersonal.filter((item) => item.due === today) },
        { key: 'tomorrow', label: '明天', hint: tomorrow.slice(5).replace('-', '/'), items: openPersonal.filter((item) => item.due === tomorrow) },
      ].filter((bucket) => bucket.items.length > 0);
      const personalCount = personalBuckets.reduce((sum, bucket) => sum + bucket.items.length, 0);
      // Three independent panel toggles, but a panel with nothing to show is
      // not rendered at all. The board itself disappears when all three do.
      const showSessions = prefs.showSessions !== false && sessionTotal > 0;
      const showPersonal = prefs.showPersonal !== false && personalCount > 0;
      const showProject = prefs.showProject !== false && ongoingProjects.length > 0;
      const hasContent = showSessions || showPersonal || showProject;

      React.useEffect(() => {
        const root = document.documentElement;
        if (hasContent) root.setAttribute('data-fairy-home', 'on');
        else root.removeAttribute('data-fairy-home');
        return () => root.removeAttribute('data-fairy-home');
      }, [hasContent]);

      if (!data) {
        return h('div', { className: 'fairy-home' + (failed ? ' fairy-home-error' : ' fairy-home-loading'), ref: homeRef },
          failed
            ? h('button', {
              type: 'button', className: 'fairy-home-retry',
              onClick: () => { setFailed(false); refresh(); },
            }, '加载失败，重试')
            : h('div', { className: 'fairy-home-skel', role: 'status', 'aria-label': '看板数据读取中' },
              [0, 1, 2].map((index) => h('div', { key: index, className: 'fairy-home-skel-row', 'aria-hidden': 'true' },
                h('i', null), h('i', null), h('i', null)))));
      }

      // Nothing to draw: keep the Fairy eye, fixed title and composer, and do
      // not leave an empty dashboard frame behind.
      if (!hasContent) return null;

      const act = (body) => fairyHomeAct(body).then(accept);
      const openTodo = (scope, projectName = '') => setTodoDialog({ scope, project: projectName });
      const saveTodo = (next) => { accept(next); setTodoDialog(null); };
      const toggleTodo = (scope, projectName, item) => act({ op: 'toggle', scope, project: projectName, id: item.id, done: !item.done })
        .then((result) => {
          // Older hosts reject every personal mutation; say so instead of
          // letting the checkbox bounce back with no explanation.
          if (!result || result.ok !== true) notifyFairy('待办状态更新失败，请重试');
        });
      const todoRow = (scope, projectName = '') => (item, isNext) => h('label', {
        key: item.id,
        className: 'fairy-home-todo' + (item.done ? ' is-done' : '') + (isNext ? ' is-next' : ''),
        title: isNext ? '下一步：' + item.text : undefined,
        onDoubleClick: () => act({ op: 'remove', scope, project: projectName, id: item.id }),
      },
        h('input', { type: 'checkbox', checked: item.done, onChange: () => toggleTodo(scope, projectName, item) }),
        h('span', { className: 'fairy-home-todo-text' }, item.text),
        item.origin === 'agent' ? h('span', { className: 'fairy-home-agent', title: '由 Agent 添加' }, 'Agent') : null,
        item.due ? h('span', { className: 'fairy-home-due' + (!item.done && item.due < today ? ' is-over' : ''), title: item.due }, fairyDueLabel(item.due, today)) : null,
      );

      const ring = (percent, label) => h('span', {
        className: 'fairy-home-mini',
        style: { background: 'conic-gradient(var(--fairy-brand) 0 ' + percent + '%, var(--fairy-line-2) ' + percent + '% 100%)' },
      }, h('i', null, label));

      /** The log version this row was rendered from; the read cursor matches it. */
      // A read ack must move the owner cursor forward. Some legacy cursors
      // carry an ms later than the row (size 0); sending the row's own ms would
      // be rejected by the Host's laterCursor and "mark all read" would do
      // nothing. Stamp "now" and keep the exact byte size so the size-first
      // comparison clears the row.
      const versionOf = (row) => {
        const log = (row && row.log) || {};
        const version = { ms: Math.max(Date.now(), Number(log.ms) || 0) };
        if (Number.isFinite(log.size)) version.size = log.size;
        return version;
      };

      /**
       * Open = read. Remove the row before the request so the board reacts in
       * the same frame as the click; put it back only if the host rejected the
       * acknowledgement. Keyboard Enter/Space goes through the same path.
       */
      const openRow = (row) => {
        const version = versionOf(row);
        if (Number.isFinite(version.ms) && version.ms > 0) seenFloor.current.set(row.id, version);
        setData((current) => {
          if (!current || !Array.isArray(current.sessions)) return current;
          const sessions = current.sessions.filter((item) => item.id !== row.id);
          if (sessions.length === current.sessions.length) return current;
          return { ...current, sessions };
        });
        fairyOpenSession(row.id);
        fairyHomeAct({ op: 'seen', sessionId: row.id, version }).then((result) => {
          if (result) {
            if (!accept(result)) refresh();
            return;
          }
          seenFloor.current.delete(row.id);
          notifyFairy('标记已读失败，请重试');
          setData((current) => {
            if (!current || (current.sessions || []).some((item) => item.id === row.id)) return current;
            return { ...current, sessions: [...(current.sessions || []), row] };
          });
        });
      };

      const rowEl = (row) => {
        const running = fairyRowRunning(row);
        const hasTree = fairyRowHasTree(row);
        const percent = fairyRowPercent(row);
        const parts = fairyRowParts(row, percent);
        // Unread has to be visible on the row itself: the header count alone
        // left the owner guessing which conversation it meant.
        const unread = row.unread === true;
        return h('div', { key: row.id, className: 'fairy-home-sgroup' + (unread ? ' is-unread' : '') },
          h('div', {
            className: 'fairy-home-sgroup-head' + (unread ? ' is-unread' : ''),
            role: 'button',
            tabIndex: 0,
            title: unread ? '未读 · 打开会话' : '打开会话',
            onClick: () => openRow(row),
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openRow(row);
              }
            },
          },
            unread ? h('span', { className: 'fairy-home-unread', role: 'img', 'aria-label': '未读' }) : null,
            h('span', { className: 'fairy-home-sgroup-title' }, row.title),
            hasTree
              ? h('span', { className: 'fairy-home-bar fairy-home-sgroup-bar', role: 'img', 'aria-label': '任务树进度 ' + percent + '%' },
                h('i', { className: 'done', style: { width: parts.done + '%' } }),
                h('i', { className: 'active', style: { width: parts.active + '%' } }),
                h('i', { className: 'pending', style: { width: parts.pending + '%' } }))
              // No task tree, but the row still has a state: running 0%,
              // finished 100%. The bar paints that state and the label says
              // there is nothing measured.
              : h('span', {
                className: 'fairy-home-bar fairy-home-sgroup-bar is-flat' + (running ? ' is-running' : ' is-finished'),
                role: 'img',
                'aria-label': '无任务树，' + percent + '%',
              }, h('i', { style: { width: percent + '%' } })),
            hasTree ? null : h('span', { className: 'fairy-home-notree' }, '无任务树'),
            running ? h('span', { className: 'fairy-home-running', title: 'Agent 正在这个对话里工作' }, '在跑') : null,
            h('span', {
              className: 'fairy-home-sgroup-pct' + (hasTree ? '' : ' is-none'),
              title: hasTree ? '任务树实测进度' : '这个对话没有任务树',
            }, percent + '%'),
          ),
          (row.tasks || []).slice(0, 3).map((task) => h('div', { key: task.id, className: 'fairy-home-leaf', 'data-status': task.status },
            h('span', { className: 'fairy-home-leaf-dot' }),
            h('span', { className: 'fairy-home-leaf-text' }, task.title),
          )),
        );
      };

      const markRead = (rows) => {
        if (!rows.length) return;
        Promise.all(rows.map((row) => fairyHomeAct({ op: 'seen', sessionId: row.id, version: versionOf(row) })))
          .then(() => fairyHomeFetch())
          .then((next) => { if (next && next.ok === true && next.pending !== true) accept(next); });
      };
      const markAllSeenAll = () => markRead(((data && data.sessions) || []).filter((row) => row.unread === true));

      // ── left: session tasks, one group per workspace ───────────────────
      const projectOptionsById = new Map(projectOptions.map((item) => [item.project, item]));
      const workspaceIdOf = (name) => (projectOptionsById.get(name) || {}).id || '';

      const sessionPanel = h('section', { className: 'fairy-home-panel fairy-home-sessions-panel' },
        h('div', { className: 'fairy-home-head' },
          h('b', null, '会话任务'),
          h('span', null, sessionUnread + ' 条未读 · ' + sessionGroups.length + ' 个工作区'
            + (sessionRunning ? ' · ' + sessionRunning + ' 个在跑' : '')),
          h('span', { className: 'r' },
            h('button', { className: 'fairy-home-addtodo', title: '新建个人待办', onClick: () => openTodo('personal') }, '＋ 待办'),
            h('button', { className: 'fairy-home-readall', title: '把这一栏全部标记为已读', onClick: markAllSeenAll }, '已读全部'),
          ),
        ),
        h('div', { className: 'fairy-home-sessions', role: 'region', 'aria-label': '会话任务列表' },
          sessionGroups.map((group) => h('div', { key: group.info.project, className: 'fairy-home-wsgroup' },
            h('div', { className: 'fairy-home-wshead' },
              h('b', null, group.info.project),
              // The workspace number only describes rows that are actually on
              // the board; without a measured tree it says so instead of 0%.
              // A pre-restart host sends no `treeSessions`: fall back to the
              // old number rather than claiming every group has no tree.
              h('span', null, Number.isFinite(Number(group.info.treeSessions))
                ? (Number(group.info.treeSessions) > 0 ? group.info.percent + '%' : '无任务树')
                : group.info.percent + '%'),
              h('button', {
                className: 'fairy-home-newchat',
                disabled: !workspaceIdOf(group.info.project),
                title: workspaceIdOf(group.info.project) ? '在工作区新建对话' : '该项目未关联工作区，无法新建对话',
                'aria-label': workspaceIdOf(group.info.project) ? '在工作区新建对话' : '该项目未关联工作区，无法新建对话',
                onClick: () => fairyOpenWorkspaceNew(workspaceIdOf(group.info.project)),
              }, '＋ 新对话'),
            ),
            group.list.map(rowEl),
          ))),
      );

      // ── right: personal todo calendar, then the project plan ────────────
      const personalCalendar = h('div', { className: 'fairy-home-cal' },
        personalBuckets.map((bucket) => {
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
            // No ring: personal rows are calendar reminders, so there is no
            // "done" to score. A percentage here would be a lie.
            h('b', null, '个人 · 飞书日历'),
            h('span', null, personalCount + ' 条提醒 · 近三天'),
          ),
          personalCalendar,
          h('button', { type: 'button', className: 'fairy-home-addentry', onClick: () => openTodo('personal') },
            h('span', { 'aria-hidden': 'true' }, '＋'), '添加个人待办'),
        )
        : null;

      const activeProjectName = paneProject || project;
      const pane = ongoingProjects.find((info) => info.project === activeProjectName) || ongoingProjects[0] || null;
      const paneTodos = pane ? todosOf(pane.project) : [];
      const paneNext = ordered(paneTodos.filter((item) => !item.done))[0] || null;
      const paneTotal = pane ? paneTodos.length : 0;
      const paneDone = pane ? paneTodos.filter((item) => item.done).length : 0;
      const panePercent = paneTotal ? Math.round(paneDone / paneTotal * 100) : 0;
      const projectPanel = showProject && pane
        ? h('section', { className: 'fairy-home-panel fairy-home-project' },
          h('div', { className: 'fairy-home-head' },
            ring(panePercent, panePercent + '%'),
            h('b', null, '项目待办'),
            h('span', null, pane.project + ' · ' + paneDone + '/' + paneTotal),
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
          h('div', { className: 'fairy-home-todos' },
            ordered(paneTodos).slice(0, TODO_ROWS).map((item) => todoRow('project', pane.project)(item, paneNext && item.id === paneNext.id))),
          paneTotal > TODO_ROWS
            ? h('div', { className: 'fairy-home-more' }, '还有 ' + (paneTotal - TODO_ROWS) + ' 个待办，见「待办」页')
            : null,
          h('button', { type: 'button', className: 'fairy-home-addentry', onClick: () => openTodo('project', pane.project) },
            h('span', { 'aria-hidden': 'true' }, '＋'), '给 ' + pane.project + ' 添加待办'),
        )
        : null;

      // Only mount the columns that have something in them: an empty grid
      // column used to leave a visible half-page gap when a panel was off.
      const rightPanels = [personalPanel, projectPanel].filter(Boolean);
      const showRight = rightPanels.length > 0;
      // One real column = one full-width panel. Sessions + personal todos are
      // still two columns even without a project panel; only a missing side
      // collapses the grid.
      const singleColumn = !(showSessions && showRight);
      return h(React.Fragment, null,
        h('div', { className: 'fairy-home', ref: homeRef },
          stale ? h('div', { className: 'fairy-home-stale', role: 'status' },
            h('span', null, '数据可能已过期'),
            h('button', { type: 'button', className: 'fairy-home-stale-retry', onClick: refresh }, '重试'),
          ) : null,
          h('div', { className: 'fairy-home-grid' + (singleColumn ? ' single' : '') },
            showSessions ? h('div', { className: 'fairy-home-col fairy-home-col-left' }, sessionPanel) : null,
            showRight ? h('div', { className: 'fairy-home-col fairy-home-col-right' }, ...rightPanels) : null,
          ),
        ),
        todoDialog ? h(FairyTodoDialog, {
          initialScope: todoDialog.scope,
          initialProject: todoDialog.project,
          defaultDue: todoDialog.scope === 'personal' ? today : '',
          projects: projectOptions,
          today,
          onSaved: saveTodo,
          onClose: closeTodo,
        }) : null,
      );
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
      // Which project's 「＋ 流水」 composer is open, and what has been typed.
      const [streamDraft, setStreamDraft] = React.useState(null);

      const accept = (next) => {
        if (!next || !next.ok) return;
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
      const streamsOf = (name) => (((data && data.todos && data.todos.streams) || {})[name] || []);
      /** Create one pipeline on a project; the input stays open until it lands. */
      const addStream = (projectName, name) => {
        const value = String(name || '').trim().slice(0, 40);
        if (!value) { setStreamDraft(null); return; }
        run({ op: 'stream-add', scope: 'project', project: projectName, name: value }, '流水创建失败，请重试')
          .then((ok) => { if (ok) setStreamDraft(null); });
      };

      const run = (body, failure) => fairyHomeAct(body).then((next) => {
        if (next) { accept(next); return true; }
        notifyFairy(failure);
        return false;
      });
      const saveTodo = (next) => { accept(next); setTodoDialog(null); };
      const openTodo = (scope, project = '') => setTodoDialog({ scope, project });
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
          setCalendarState('日历已同步 ' + result.total + (result.imported ? ' · 导入 ' + result.imported : ''));
          notifyFairy('飞书日历：新推 ' + result.created + ' · 更新 ' + result.updated + ' · 删除 ' + result.removed
            + (result.imported ? ' · 导入 ' + result.imported : '')
            + (result.pulled ? ' · 拉取 ' + result.pulled : '')
            + (result.importError ? ' · 导入失败：' + result.importError : ''));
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

      // Same outer box as the ready page: a different max-width/padding here
      // made the whole agenda jump when the first snapshot landed.
      if (!data) return h('div', { className: 'fairy-ag' }, h('div', { className: 'fairy-ag-empty' }, '加载中…'));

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
      // Two counts that never mix: personal rows are reminders (no progress),
      // project rows carry done/total per pipeline.
      const projectAll = projectGroups.flatMap((name) => fairyProjectTodos(data, name));
      const projectDone = projectAll.filter((item) => item.done).length;
      const reminderCount = personalAll.length;
      // Calendar-synced rows keep the event on Feishu; a local tick only marks
      // it done here, which the sync layer preserves instead of reviving it.
      const calendarOwned = (item) => item.imported === true || String(item.id || '').startsWith('cal:');
      const overduePersonal = personalAll.filter((item) => !item.done && item.due && item.due < today).length;
      const dueToday = personalAll.filter((item) => !item.done && item.due === today).length
        + projectAll.filter((item) => !item.done && item.due === today).length;

      // ── agenda ─────────────────────────────────────────────────────────
      // One row = one todo of either origin. Both can be ticked: calendar rows
      // only toggle their local state, project rows belong to a pipeline. Days
      // with one origin render one lane, days with both render two.
      const projectRows = projectGroups.flatMap((name) => fairyProjectTodos(data, name).map((item) => ({
        key: 't:' + item.id, kind: 'project', item, project: name,
        stream: item.stream || '', due: item.due || '', done: !!item.done,
      })));
      const personalRows = personalAll.map((item) => ({
        key: 'p:' + item.id, kind: 'personal', item, due: item.due || '',
        done: !!item.done, owned: calendarOwned(item),
      }));
      const allRows = [
        ...personalRows,
        ...projectRows,
      ];
      const keepRow = (row) => {
        if (filter === 'today') return row.due === today;
        if (filter === 'open') return !row.done;
        if (filter === 'done') return row.done;
        if (filter === 'nodate') return !row.due;
        return true;
      };
      const shownRows = allRows.filter(keepRow);
      const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      const weekOf = (date) => WEEK[new Date(date + 'T00:00:00+08:00').getDay()];
      const byDay = new Map();
      const pastDays = new Map();
      const undatedRows = [];
      // Everything before today folds into one expandable history block, so a
      // calendar with weeks of recurring classes opens on today, not on last
      // week. The 「已完成」 filter keeps its flat chronological list.
      const foldPast = filter !== 'done';
      for (const row of shownRows) {
        if (!row.due) { undatedRows.push(row); continue; }
        if (foldPast && row.due < today) {
          if (!pastDays.has(row.due)) pastDays.set(row.due, []);
          pastDays.get(row.due).push(row);
          continue;
        }
        if (!byDay.has(row.due)) byDay.set(row.due, []);
        byDay.get(row.due).push(row);
      }
      const dayList = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      const historyDays = [...pastDays.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
      const pastCount = historyDays.reduce((sum, [, rows]) => sum + rows.length, 0);

      const rowNode = (row) => (row.kind === 'personal'
        ? h('label', { key: row.key, className: 'fairy-ag-row is-personal' + (row.done ? ' is-done' : '') },
          h('input', {
            type: 'checkbox',
            checked: row.done,
            title: row.owned ? '勾选只在本机标记完成，不删除飞书日历事件' : undefined,
            onChange: () => toggle(row.item, ''),
          }),
          h('span', { className: 'fairy-ag-text' }, row.item.text),
          row.owned ? h('span', { className: 'fairy-ag-owned', title: '来自飞书日历，事件本身不会被删除' }, '日历') : null,
          row.due && row.due < today && !row.done ? h('span', { className: 'fairy-ag-bad' }, '逾期') : null,
          row.owned ? null : h('button', {
            className: 'fairy-ag-del',
            'aria-label': '删除提醒',
            onClick: (event) => { event.preventDefault(); event.stopPropagation(); remove(row.item, ''); },
          }, '×'))
        : h('label', { key: row.key, className: 'fairy-ag-row is-project' + (row.done ? ' is-done' : '') },
          h('input', { type: 'checkbox', checked: row.done, onChange: () => toggle(row.item, row.project) }),
          h('span', { className: 'fairy-ag-text' }, row.item.text),
          row.stream ? h('span', { className: 'fairy-ag-stream' }, row.stream) : null,
          h('button', {
            className: 'fairy-ag-del',
            'aria-label': '删除待办',
            onClick: (event) => { event.preventDefault(); event.stopPropagation(); remove(row.item, row.project); },
          }, '×')));

      const dayBlock = ([date, rows]) => {
        const personal = rows.filter((row) => row.kind === 'personal');
        const project = rows.filter((row) => row.kind === 'project');
        // Keep the workspace on screen: a day can hold rows from several
        // projects, and a bare row never told the owner which pipeline it
        // belongs to.
        const projectByName = new Map();
        for (const row of project) {
          if (!projectByName.has(row.project)) projectByName.set(row.project, []);
          projectByName.get(row.project).push(row);
        }
        const dual = personal.length > 0 && project.length > 0;
        return h('section', { key: date, className: 'fairy-ag-day' + (date === today ? ' is-today' : '') },
          h('div', { className: 'fairy-ag-date' },
            h('b', null, date.slice(5)),
            h('span', null, weekOf(date) + (date === today ? ' · 今天' : '')),
            h('i', null, dual ? '日历 ' + personal.length + ' · 项目 ' + project.length
              : (personal.length ? '个人提醒' : '项目待办')),
          ),
          h('div', { className: 'fairy-ag-lanes' + (dual ? ' is-dual' : '') },
            personal.length
              ? h('div', { className: 'fairy-ag-lane' },
                dual ? h('div', { className: 'fairy-ag-cap' }, '个人 · 飞书日历', h('em', null, '可勾选')) : null,
                personal.map(rowNode))
              : null,
            project.length
              ? h('div', { className: 'fairy-ag-lane is-project' },
                dual ? h('div', { className: 'fairy-ag-cap is-project' }, '项目 · 多维表格', h('em', null, '可编辑')) : null,
                [...projectByName.entries()].map(([name, list]) => h('div', { key: name, className: 'fairy-ag-pgroup' },
                  h('div', { className: 'fairy-ag-pname' }, name),
                  list.map(rowNode))))
              : null,
          ),
        );
      };

      // Year strip: how busy each month of this year is. Counted from the rows
      // the page already has, so it costs no request.
      const yearOf = Number((today || '').slice(0, 4)) || new Date().getFullYear();
      const perDate = new Map();
      for (const row of allRows) {
        if (!row.due) continue;
        perDate.set(row.due, (perDate.get(row.due) || 0) + 1);
      }
      const yearTotal = [...perDate.values()].reduce((sum, count) => sum + count, 0);
      const yearStrip = h('details', { className: 'fairy-ag-year-box' },
        h('summary', null,
          h('b', null, '全年节奏'),
          h('span', null, yearOf + ' · ' + yearTotal + ' 条'),
          h('em', null, '按月查看')),
        h('section', { className: 'fairy-ag-year' },
          h('div', { className: 'fairy-ag-months' }, Array.from({ length: 12 }, (_, index) => {
          const month = index + 1;
          const days = new Date(Date.UTC(yearOf, month, 0)).getUTCDate();
          const key = String(month).padStart(2, '0');
          const m = String(month);
          let total = 0;
          const bars = Array.from({ length: days }, (_, day) => {
            const date = yearOf + '-' + key + '-' + String(day + 1).padStart(2, '0');
            const count = perDate.get(date) || 0;
            total += count;
            return h('s', { key: date, 'data-n': Math.min(3, count), title: date + ' · ' + count + ' 条' });
          });
          return h('div', {
            key: m,
            className: 'fairy-ag-month' + (today.slice(0, 7) === yearOf + '-' + key ? ' is-now' : ''),
          },
          h('div', { className: 'fairy-ag-mlabel' }, h('b', null, m), h('i', null, total || '')),
          h('div', { className: 'fairy-ag-bars' }, bars));
        }))));

      // Pipelines double as a legend: every project, its lanes, their counts.
      const pipelineStrip = projectGroups.length
        ? h('section', { className: 'fairy-ag-pipes' }, projectGroups.map((name) => {
          const rows = projectRows.filter((row) => row.project === name);
          const streams = streamsOf(name);
          return h('div', { key: name, className: 'fairy-ag-pipe' },
            h('b', null, name),
            streams.map((stream) => h('span', { key: stream.id, className: 'fairy-ag-chip', 'data-color': stream.color },
              stream.name,
              h('i', null, rows.filter((row) => row.stream === stream.name).length))),
            rows.some((row) => !row.stream) ? h('span', { className: 'fairy-ag-chip is-loose' }, '未归类') : null,
            streamDraft && streamDraft.project === name
              ? h('form', {
                className: 'fairy-ag-newstream',
                onSubmit: (event) => { event.preventDefault(); addStream(name, streamDraft.value); },
              },
              h('input', {
                autoFocus: true,
                value: streamDraft.value,
                placeholder: '流水名',
                'aria-label': '新流水名',
                onChange: (event) => setStreamDraft({ project: name, value: event.target.value }),
                onKeyDown: (event) => { if (event.key === 'Escape') { event.preventDefault(); setStreamDraft(null); } },
              }),
              h('button', { type: 'submit' }, '建'))
              : h('button', {
                type: 'button', className: 'fairy-ag-addstream',
                'aria-label': '给' + name + '新建流水',
                onClick: () => setStreamDraft({ project: name, value: '' }),
              }, '＋ 流水'),
            h('button', {
              type: 'button', className: 'fairy-ag-addtodo',
              'aria-label': '给' + name + '添加待办',
              onClick: () => openTodo('project', name),
            }, '＋ 待办'),
          );
        }))
        : null;

      const syncButton = (label, title, onClick, extra) => h('button', {
        className: 'fairy-todos-sync', type: 'button', title, onClick, ...(extra || {}),
      }, label);
      const syncState = (text, failed) => h('em', {
        className: 'fairy-todos-syncstate' + (failed ? ' is-error' : ''),
        role: failed ? 'alert' : 'status',
      }, text);

      return h(React.Fragment, null,
        h('div', { className: 'fairy-ag' },
          h('header', { className: 'fairy-ag-head' },
            h('div', { className: 'fairy-ag-title' },
              h('h1', null, '待办'),
              h('span', null, (today || '').replace(/-/g, '.') + ' · 项目 ' + projectDone + '/' + projectAll.length
                + ' · 今天 ' + dueToday + ' 条'
                + (overduePersonal ? ' · 逾期 ' + overduePersonal + ' 条' : '')
                + ' · 提醒 ' + reminderCount)),
            h('button', { type: 'button', className: 'fairy-ag-new', onClick: () => openTodo('personal') },
              h('span', { 'aria-hidden': 'true' }, '＋'), '新建提醒'),
          ),
          yearStrip,
          pipelineStrip,
          h('div', { className: 'fairy-ag-filters' },
            [['all', '全部'], ['today', '今天'], ['open', '未完成'], ['done', '已完成'], ['nodate', '无日期']]
              .map(([key, label]) => h('button', {
                key,
                type: 'button',
                className: filter === key ? 'on' : '',
                'aria-pressed': filter === key,
                onClick: () => setFilter(key),
              }, label))),
          h('div', { className: 'fairy-ag-days' },
            dayList.map(dayBlock),
            undatedRows.length
              ? h('section', { className: 'fairy-ag-day is-undated' },
                h('div', { className: 'fairy-ag-date' },
                  h('b', null, '未排期'),
                  h('span', null, '没有日期'),
                  h('i', null, undatedRows.length + ' 条'),
                ),
                h('div', { className: 'fairy-ag-lanes' },
                  h('div', { className: 'fairy-ag-lane is-project' }, undatedRows.map(rowNode))),
              )
              : null,
            pastCount
              ? h('details', { className: 'fairy-ag-history' },
                h('summary', null,
                  h('b', null, '历史'),
                  h('span', null, pastCount + ' 条'),
                  h('em', null, '过去的提醒与逾期项 · 展开查看')),
                h('div', { className: 'fairy-ag-history-body' }, historyDays.map(dayBlock)))
              : null,
            shownRows.length === 0
              ? h('div', { className: 'fairy-ag-empty' }, '没有符合条件的待办')
              : null,
          ),
          h('details', { className: 'fairy-todos-syncbox' },
            h('summary', null,
              h('span', null, '飞书同步与日历'),
              syncState(calendarState || (calendar && calendar.authorized ? '日历已授权' : '日历未授权'),
                /失败|未授权|重新授权/.test(calendarState))),
            h('div', { className: 'fairy-todos-syncbody' },
              h('p', { className: 'fairy-todos-integrations' },
                '飞书日历：把全部日程（含课程）导入个人提醒，可在本地勾选完成、不删除日历事件；多维表格：只镜像项目待办，手动双向同步。'),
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
