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

    function fairyHomeRequest(body) {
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

    let homeReadInflight = null;
    let homeWriteQueue = Promise.resolve();
    let homeWriteVersion = 0;
    function fairyHomeFetch(body) {
      if (body) {
        const version = ++homeWriteVersion;
        const task = homeWriteQueue.then(() => fairyHomeRequest(body));
        homeWriteQueue = task.then(() => {}, () => {});
        return task.then((next) => {
          // A later mutation owns the next visible snapshot. Old write replies
          // follow the shared fresh read instead of reverting a newer checkbox.
          if (body.reply !== 'ack' && version !== homeWriteVersion && next?.ok) return fairyHomeFetch();
          return next;
        });
      }
      if (homeReadInflight) return homeReadInflight;
      const version = homeWriteVersion;
      const task = homeWriteQueue.then(() => fairyHomeRequest()).then((next) => {
        if (version !== homeWriteVersion) {
          if (homeReadInflight === task) homeReadInflight = null;
          return fairyHomeFetch();
        }
        return next;
      }).finally(() => { if (homeReadInflight === task) homeReadInflight = null; });
      homeReadInflight = task;
      return task;
    }

    function fairyHomeAct(body) {
      return fairyHomeFetch(body).then((next) => (next && next.ok ? next : null));
    }

    // The host prewarms its shared scan while the shell mounts; request the
    // snapshot when apply starts and hand the finished task to the first
    // board mount, so the hero paints with data instead of waiting for its
    // own effect to run after the initial shell commit.
    let homePrefetch = null;
    let homePrefetchUsed = false;
    function prefetchFairyHome() {
      if (homePrefetchUsed || homePrefetch || homeWriteVersion > 0) return;
      try { homePrefetch = fairyHomeFetch(); } catch (error) { homePrefetch = null; }
    }
    function takeFairyHomePrefetch() {
      if (!homePrefetch) return null;
      const task = homePrefetch;
      homePrefetch = null;
      homePrefetchUsed = true;
      return task;
    }

    // A Session opened from the Workspace/sidebar never passes through the
    // home row click handler. The board is the only place that knows which log
    // version a Conversation had when it was rendered, so read acknowledgement
    // is derived from the board itself: while the main-view Conversation still
    // appears on it as unread, that row's version is the one to acknowledge.
    // A row that is absent is already read — nothing to retry.
    const homeSeenRequests = new Map();
    let homeSeenBoard = null;
    /**
     * Moment this board (or the todo page) was opened. Only output that was
     * already there counts as read: a background conversation that finishes
     * while the owner is looking at the board would otherwise be acknowledged
     * before they could click its row, and the unread row they were waiting
     * for would never appear.
     */
    let homeOpenedAt = 0;
    function fairyMarkVisibleSessionSeen(data = null) {
      if (data && data.ok === true && data.pending !== true) homeSeenBoard = data;
      const current = fairyMainViewSessionId();
      if (!current) return;
      const rows = (homeSeenBoard && homeSeenBoard.sessions) || [];
      const row = rows.find((item) => item && item.id === current);
      const log = row && row.log;
      if (!log || !Number.isFinite(log.ms)) return;
      if (!homeOpenedAt || !(log.ms < homeOpenedAt)) return;
      const previous = homeSeenRequests.get(current);
      if (previous && !logIsNewer(log, previous)) return;
      const version = ackVersion(log);
      homeSeenRequests.set(current, version);
      fairyHomeAct({ op: 'seen', sessionId: current, version, reply: 'ack' }).then((result) => {
        if (!result && homeSeenRequests.get(current) === version) homeSeenRequests.delete(current);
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

    /**
     * Show one Session in the main view. Returns whether a navigation owner
     * accepted it: a board row may only be consumed as read after this
     * succeeds, never before.
     */
    function fairyOpenSession(id) {
      try {
        const workspace = fairyCtx && typeof fairyCtx.get === 'function' ? fairyCtx.get('uiWorkspace') : null;
        if (workspace && typeof workspace.openSession === 'function') {
          workspace.openSession(id);
          return true;
        }
        // Older hosts expose only the Session controller: retaining the
        // Session as the main view is the same navigation without the
        // Workspace layer, and the reference stays held by the host view.
        const sessions = fairyCtx && typeof fairyCtx.get === 'function' ? fairyCtx.get('sessions') : null;
        if (sessions && typeof sessions.retain === 'function') {
          sessions.retain(id, { source: 'mainView' });
          return true;
        }
      } catch (error) { return false; }
      return false;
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
        const folders = Array.isArray(extra.folders) ? extra.folders.filter((folder) => typeof folder === 'string' && folder) : [];
        if (!folders.length && extra.path) folders.push(extra.path);
        rows.push({ project, title: extra.title || project, path: extra.path || folders[0] || '', folders, id: extra.id || '' });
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
      const selectedFolders = selected && Array.isArray(selected.folders) ? selected.folders : [];
      const selectedPathText = selectedFolders.length > 1
        ? selectedFolders.length + ' 个目录 · ' + (selected.path || selectedFolders[0])
        : (selected?.path || selectedFolders[0] || '');
      const selectedPathTitle = selectedFolders.length ? selectedFolders.join('\n') : (selected?.path || '');
      const rawLines = text.split('\n');
      const lines = rawLines.map((line) => line.trim()).filter(Boolean);
      const chars = lines.reduce((sum, line) => sum + line.length, 0);
      // Grow with the pasted plan, never past 8 rows: a one-line todo must not
      // reserve seven fixed rows, and a long plan should not become a page.
      const rows = Math.min(8, Math.max(3, rawLines.length));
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
        // Hand the target scope back: the todo page opens the project block it
        // just wrote into, so a collapsed project never looks unsaved.
        if (typeof props.onSaved === 'function') {
          props.onSaved(next, { op: 'batch', items, scope, project: scope === 'project' ? project : '' });
        }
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
                }, item.title || item.project)) : h('option', { value: '' }, '暂无工作区')),
              h('span', { className: 'fairy-todo-path', title: selectedPathTitle || '' }, selectedPathText || (projects.length ? '请选择工作区' : '请先在 DSH 中添加工作区')))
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

    /** One request lifecycle for the board, todo page and home preferences. */
    function useFairyHomeData(prepare = null, requireScan = false) {
      const [data, setData] = React.useState(null);
      const [failed, setFailed] = React.useState(false);
      const alive = React.useRef(true);
      const generation = React.useRef(0);
      // Monotonic request clock; updatedAt is not part of the content rev, so
      // the board must still reject an answer older than one already accepted.
      const updatedAtRef = React.useRef(0);
      const retryTimer = React.useRef(0);
      // The Host keeps serving its last good scan while it refreshes behind
      // the request, so an "expired" answer is a reason to ask again, not a
      // banner the owner has to act on. Back off up to the ordinary poll
      // interval; a fresh answer (or unmount) clears it.
      const staleRetry = React.useRef({ timer: 0, delay: 3000 });
      const refreshRef = React.useRef(null);
      const scheduleStaleRetry = React.useCallback((isStale) => {
        const state = staleRetry.current;
        window.clearTimeout(state.timer);
        state.timer = 0;
        if (!isStale) { state.delay = 3000; return; }
        state.timer = window.setTimeout(() => {
          state.timer = 0;
          state.delay = Math.min(state.delay * 2, HOME_REFRESH_MS);
          // A hidden page fetches on the visibilitychange/focus path instead.
          if (document.hidden) return;
          if (refreshRef.current) refreshRef.current();
        }, state.delay);
      }, []);
      const accept = React.useCallback((next) => {
        if (!alive.current || !next || next.ok !== true || (requireScan && next.pending === true)) return false;
        // An acknowledgement is not a dashboard. Keep existing data intact if
        // a caller accidentally forwards a lightweight {ok:true} response.
        if (!Array.isArray(next.sessions) || !Array.isArray(next.todos?.personal)
          || !next.todos.projects || typeof next.todos.projects !== 'object' || Array.isArray(next.todos.projects)
          || !next.prefs || typeof next.prefs !== 'object' || Array.isArray(next.prefs)
          || !Number.isFinite(next.updatedAt)) return false;
        generation.current += 1;
        const clean = prepare ? prepare(next) : next;
        fairyMarkVisibleSessionSeen(clean);
        const stamp = Number(clean.updatedAt);
        if (stamp >= updatedAtRef.current) {
          updatedAtRef.current = stamp;
          setData((current) => {
            // Unchanged host content (and no seen-floor row filtered by
            // prepare): keep the same object so the board does not re-render
            // and re-run its layout fit on every 10/30 s poll.
            if (current && current.rev && clean.rev && current.rev === clean.rev && clean === next) return current;
            return current && Number(current.updatedAt) > stamp ? current : clean;
          });
        }
        setFailed(false);
        scheduleStaleRetry(next.stale === true);
        if (next.pending !== true) window.clearTimeout(retryTimer.current);
        return true;
      }, [prepare, requireScan, scheduleStaleRetry]);
      const refresh = React.useCallback(() => {
        const request = ++generation.current;
        return fairyHomeFetch().then((next) => {
          if (!alive.current || request !== generation.current) return false;
          window.clearTimeout(retryTimer.current);
          if (next?.ok === true) {
            if (next.pending === true) retryTimer.current = window.setTimeout(refresh, 3000);
            return accept(next);
          }
          setFailed(true);
          return false;
        });
      }, [accept]);
      React.useEffect(() => {
        alive.current = true;
        refreshRef.current = refresh;
        // Read acknowledgement compares against the moment this page opened.
        homeOpenedAt = Date.now();
        const boot = typeof takeFairyHomePrefetch === 'function' ? takeFairyHomePrefetch() : null;
        if (boot) {
          const request = ++generation.current;
          boot.then((next) => {
            if (!alive.current || request !== generation.current) return;
            window.clearTimeout(retryTimer.current);
            if (next?.ok === true) {
              if (next.pending === true) retryTimer.current = window.setTimeout(refresh, 3000);
              accept(next);
            } else setFailed(true);
          }).catch(() => { if (alive.current) setFailed(true); });
        } else {
          refresh();
        }
        const onVisible = () => { if (!document.hidden) refresh(); };
        const onLocalWrite = (event) => { if (event.detail?.ok) accept(event.detail); else onVisible(); };
        window.addEventListener('focus', onVisible);
        window.addEventListener('fairy-home-refresh', onLocalWrite);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
          alive.current = false;
          homeOpenedAt = 0;
          generation.current += 1;
          refreshRef.current = null;
          window.clearTimeout(retryTimer.current);
          window.clearTimeout(staleRetry.current.timer);
          staleRetry.current.timer = 0;
          window.removeEventListener('focus', onVisible);
          window.removeEventListener('fairy-home-refresh', onLocalWrite);
          document.removeEventListener('visibilitychange', onVisible);
        };
      }, [refresh]);
      return { data, setData, failed, setFailed, accept, refresh };
    }

    function FairyHome() {
      const homeRef = React.useRef(null);
      const [todoDialog, setTodoDialog] = React.useState(null);
      const closeTodo = React.useCallback(() => setTodoDialog(null), []);
      const [paneProject, setPaneProject] = React.useState('');
      const setProject = (name) => setPaneProject(name);
      // Session ids removed by a row click, with the log version that click
      // acknowledged. A poll landing before the seen POST must not flash the
      // row back; genuinely newer output clears the floor and shows again.
      const seenFloor = React.useRef(new Map());
      const prepare = React.useCallback((next) => {
        const rows = Array.isArray(next.sessions) ? next.sessions : [];
        const sessions = rows.filter((row) => {
          if (!row || typeof row.id !== 'string') return false;
          const floor = seenFloor.current.get(row.id);
          if (!floor) return true;
          if (!logIsNewer(row.log || { ms: row.updatedAt || 0 }, floor)) return false;
          seenFloor.current.delete(row.id);
          return true;
        });
        return sessions.length === rows.length ? next : { ...next, sessions };
      }, []);
      const { data, setData, failed, setFailed, accept, refresh } = useFairyHomeData(prepare, true);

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
            // A width change or an open/closed right panel can turn a
            // two-column board into one column. The old dual-column cap was
            // written inline on the session body; clear it so the single
            // column falls back to its stylesheet height instead of keeping a
            // stale measurement from the wider layout.
            for (const body of node.querySelectorAll('.fairy-home-sessions')) {
              clearStyle(body, 'maxHeight');
              clearStyle(body, 'overflowY');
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
        // Opening the overlay right panel or crossing the compact threshold
        // changes the grid from two columns to one without resizing the board
        // itself; otherwise the inline caps from the old layout would remain.
        const compactObserver = typeof MutationObserver === 'function'
          ? new MutationObserver(schedule) : null;
        if (compactObserver) compactObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-fairy-compact'],
        });
        window.addEventListener('resize', schedule);
        return () => {
          if (frame) window.cancelAnimationFrame(frame);
          window.clearTimeout(settleA);
          window.clearTimeout(settleB);
          if (observer) observer.disconnect();
          if (composerObserver) composerObserver.disconnect();
          if (compactObserver) compactObserver.disconnect();
          window.removeEventListener('resize', schedule);
        };
      }, [data]);

      // Work in flight is worth watching closely; an idle board only needs to
      // notice new output every 30s. Window focus always refreshes immediately.
      const anyRunning = Boolean(data && (data.sessions || []).some((row) => fairyRowRunning(row)));
      React.useEffect(() => {
        const tick = () => { if (!document.hidden) refresh(); };
        const timer = window.setInterval(tick, anyRunning ? HOME_RUNNING_REFRESH_MS : HOME_REFRESH_MS);
        return () => {
          window.clearInterval(timer);
        };
      }, [anyRunning, refresh]);

      const prefs = (data && data.prefs) || {};
      const today = (data && data.today) || '';
      const personalAll = (data && data.todos && data.todos.personal) || [];
      const personalTomorrow = fairyDateOffset(today, 1);
      const stored = prefs.defaultProject || '';
      const project = stored || ((data && data.projects && data.projects[0]) || '');
      const infoByProject = new Map(((data && data.projectsInfo) || []).map((item) => [item.project, item]));
      const projectOptions = fairyTodoProjects(data);
      const projectsInfo = projectOptions.map((item) => {
        const info = infoByProject.get(item.project) || {
          project: item.project, percent: 0, sessions: 0, todosDone: 0, todosTotal: 0, parts: null,
        };
        const folders = Array.isArray(info.folders) && info.folders.length ? info.folders : item.folders;
        return { ...info, title: info.title || item.title, path: info.path || item.path, folders: folders || [] };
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
      // A project whose todo line is entirely done is finished work, not a
      // todo: the panel drops it instead of parking a 100% card on the board.
      const ongoingProjects = projectsInfo
        .map((info) => ({ ...info, todosTotal: Number(info.todosTotal) || 0, todosDone: Number(info.todosDone) || 0 }))
        .filter((info) => info.todosTotal > 0 && info.todosDone < info.todosTotal);
      const sessionGroups = projectsInfo
        .map((info) => ({ info, list: sessionsOf(info.project) }))
        .filter((group) => group.list.length > 0)
        .map((group) => ({ ...group, list: group.list.slice().sort(fairyCompareRows) }));
      const sessionTotal = sessionGroups.reduce((sum, group) => sum + group.list.length, 0);
      const sessionUnread = sessionGroups.reduce((sum, group) => sum + group.list.filter((row) => row.unread === true).length, 0);
      const sessionRunning = sessionGroups.reduce((sum, group) => sum + group.list.filter((row) => fairyRowRunning(row)).length, 0);
      // Personal board = today + tomorrow, unfinished only. Overdue rows are
      // not shown at all: a schedule that already happened is not a todo, and
      // the owner asked for the red past pile to disappear.
      const tomorrow = personalTomorrow;
      const openPersonal = ordered(personalAll)
        .filter((item) => !item.done && item.due && item.due >= today);
      const personalBuckets = [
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
          if (!result) notifyFairy('待办状态更新失败，请重试');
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
        scope === 'personal' && item.kind === 'schedule'
          ? h('span', { className: 'fairy-home-agent', title: '来自飞书日历的时间安排' }, '日程')
          : scope === 'personal' && item.kind === 'task'
            ? h('span', { className: 'fairy-home-agent', title: '来自飞书任务' }, '任务')
            : null,
        item.due ? h('span', {
          className: 'fairy-home-due' + (!item.done && item.due < today ? ' is-over' : ''),
          title: item.at ? item.due + ' ' + item.at : item.due,
        }, fairyDueLabel(item.due, today) + (item.at ? ' · ' + item.at : '')) : null,
      );

      const ring = (percent, label) => h('span', {
        className: 'fairy-home-mini',
        style: { background: 'conic-gradient(var(--fairy-brand) 0 ' + percent + '%, var(--fairy-line-2) ' + percent + '% 100%)' },
      }, h('i', null, label));

      /**
       * Open = read. Navigate first: a row must never vanish as "read" while
       * the conversation failed to open (a swallowed openSession error used to
       * look exactly like that). Only a successful navigation consumes the
       * row and advances the cursor; a rejected acknowledgement puts it back.
       * Keyboard Enter/Space goes through the same path.
       */
      const openRow = (row) => {
        if (!fairyOpenSession(row.id)) {
          notifyFairy('无法打开这个对话，请重试');
          // The row may name a Session the board still lists but the host can
          // no longer open (deleted, archived elsewhere). Re-read instead of
          // leaving a clickable corpse or silently marking it read.
          refresh();
          return;
        }
        const version = ackVersion(row && row.log);
        if (Number.isFinite(version.ms) && version.ms > 0) seenFloor.current.set(row.id, version);
        setData((current) => {
          if (!current || !Array.isArray(current.sessions)) return current;
          const sessions = current.sessions.filter((item) => item.id !== row.id);
          if (sessions.length === current.sessions.length) return current;
          return { ...current, sessions };
        });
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
                'aria-label': '进度 ' + percent + '%',
              }, h('i', { style: { width: percent + '%' } })),
            running ? h('span', { className: 'fairy-home-running', title: 'Agent 正在这个对话里工作' }, '在跑') : null,
            h('span', {
              className: 'fairy-home-sgroup-pct' + (hasTree ? '' : ' is-none'),
              title: hasTree ? '任务树实测进度' : '进度',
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
        const items = rows.map((row) => ({ sessionId: row.id, version: ackVersion(row && row.log) }));
        for (const item of items) seenFloor.current.set(item.sessionId, item.version);
        setData((current) => current ? { ...current, sessions: (current.sessions || []).filter((row) => !rows.some((item) => item.id === row.id)) } : current);
        fairyHomeAct({ op: 'markAll', items }).then((next) => {
          if (next) { accept(next); return; }
          for (const item of items) seenFloor.current.delete(item.sessionId);
          notifyFairy('标记已读失败，请重试');
          refresh();
        });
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
              h('b', null,
                (group.info.title && group.info.title !== group.info.project ? group.info.title : group.info.project)
                + (Array.isArray(group.info.folders) && group.info.folders.length > 1 ? ' · ' + group.info.folders.length + ' 目录' : '')),
              // The workspace number only describes rows that are actually on
              // the board; without a measured tree it says so instead of 0%.
              // A pre-restart host sends no `treeSessions`: fall back to the
              // old number rather than claiming every group has no tree.
              Number.isFinite(Number(group.info.treeSessions)) && Number(group.info.treeSessions) === 0
                ? null
                : h('span', null, group.info.percent + '%'),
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

      // ── right: personal schedule, then the project plan ─────────────────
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
            h('b', null, '个人 · 时间安排'),
            h('span', null, personalCount + ' 条 · 今天与明天'),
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

    function useFairyBitableStatus() {
      const [status, setStatus] = React.useState({ label: '多维表格状态未读取', failed: false });
      const generation = React.useRef(0);
      React.useEffect(() => {
        const request = ++generation.current;
        setStatus({ label: '读取表格配置…', failed: false });
        window.fetch('/fairy-skin/feishu-sync', { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : null))
          .then((next) => {
            if (request !== generation.current) return;
            if (!next?.ok || typeof next.configured !== 'boolean') {
              setStatus({ label: '表格配置读取失败', failed: true });
              return;
            }
            setStatus({ label: next.configured ? '多维表格已配置' : '多维表格未配置', failed: false });
          })
          .catch(() => { if (request === generation.current) setStatus({ label: '表格配置读取失败', failed: true }); });
        return () => { generation.current += 1; };
      }, []);
      const confirmConfigured = () => {
        generation.current += 1;
        setStatus({ label: '多维表格已配置', failed: false });
      };
      return [status, confirmConfigured];
    }

    function FairyTodoPage() {
      const { data, failed, accept, refresh } = useFairyHomeData();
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
      const [yearOpen, setYearOpen] = React.useState(false);
      const [historyOpen, setHistoryOpen] = React.useState(false);
      // Which project block is open, and the inline 「＋」 draft per stream.
      const [projOpen, setProjOpen] = React.useState({});
      const [quickDraft, setQuickDraft] = React.useState(null);
      const [bitableStatus, confirmBitableConfigured] = useFairyBitableStatus();
      React.useEffect(() => {
        let alive = true;
        fairyCalendarRequest('GET').then((next) => {
          if (!alive) return;
          if (next && next.ok) setCalendar(next);
          else setCalendarState('日历状态读取失败');
        });
        return () => { alive = false; };
      }, []);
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
      const openTodo = (scope, project = '') => setTodoDialog({ scope, project });
      const saveTodo = (next, info) => {
        // Land where the work went: a project block that just received a todo
        // opens, otherwise a collapsed project looks like the save did nothing.
        const savedProject = (info && info.scope === 'project' && info.project)
          || (todoDialog && todoDialog.scope === 'project' ? todoDialog.project : '');
        if (savedProject) setOpen(savedProject, true);
        accept(next);
        setTodoDialog(null);
      };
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
          const tasks = result.tasks || null;
          const taskText = tasks && tasks.ok !== false
            ? ' · 任务 ' + (tasks.created || 0) + ' 新增 / ' + (tasks.updated || 0) + ' 更新'
              + (tasks.removed ? ' / ' + tasks.removed + ' 移除' : '')
            : tasks && tasks.taskScope === false ? ' · 任务未授权'
              : tasks && tasks.error ? ' · 任务失败' : '';
          setCalendarState('已同步 ' + result.total + taskText
            + (result.imported ? ' · 导入 ' + result.imported : '')
            + (result.importRemoved ? ' · 移除 ' + result.importRemoved : ''));
          notifyFairy('飞书：新推 ' + result.created + ' · 更新 ' + result.updated + ' · 删除 ' + result.removed
            + (result.imported ? ' · 导入 ' + result.imported : '')
            + (result.pulled ? ' · 拉取 ' + result.pulled : '')
            + (result.importError ? ' · 导入失败：' + result.importError : ''));
          refresh();
        }).finally(() => setCalendarBusy(false));
      };
      const syncFeishu = () => {
        setBitableBusy(true);
        setBitableState('同步中…');
        fairyFeishuSync().then((result) => {
          if (!result) { setBitableState('同步失败'); notifyFairy('飞书同步失败，请重试'); return; }
          if (!result.ok) { setBitableState('同步失败'); notifyFairy(result.error || '飞书同步未配置'); return; }
          confirmBitableConfigured();
          setBitableState('已同步 ' + result.total);
          const detail = '推送 新增 ' + result.created + ' · 更新 ' + result.updated + ' · 删除 ' + result.removed
            + (result.remoteRemoved ? ' · 飞书已删 ' + result.remoteRemoved : '')
            + (result.importRemoved ? ' · 日历已移除 ' + result.importRemoved : '')
            + '，拉取 ' + (result.pulled || 0);
          notifyFairy('已同步 ' + result.total + ' 条（' + detail + '）');
          refresh();
        }).finally(() => setBitableBusy(false));
      };

      // Same outer box as the ready page: a different max-width/padding here
      // made the whole agenda jump when the first snapshot landed.
      if (!data) return h('div', { className: 'fairy-ag' }, h('div', { className: 'fairy-ag-empty' },
        failed ? h('button', { type: 'button', onClick: refresh }, '加载失败，重试') : '加载中…'));

      const personalAll = (data.todos && data.todos.personal) || [];
      // One list, two different things: calendar imports are the schedule,
      // Feishu tasks and Fairy reminders are todos. `kind` is persisted by the
      // host; the id prefix keeps older rows readable without a migration.
      const kindOf = (item) => (item.kind === 'schedule' || item.kind === 'task' ? item.kind
        : String(item.id || '').startsWith('cal:') ? 'schedule'
          : String(item.id || '').startsWith('task:') ? 'task' : 'todo');
      // Projects with at least one stored line own a card; a bare workspace is
      // a sidebar concern and stays out of the page.
      const groups = [...new Set([...projects.map((item) => item.project), ...Object.keys(data.todos.projects || {})])]
        .filter(Boolean);
      const projectGroups = groups.filter((name) => fairyProjectTodos(data, name).length > 0);
      const projectAll = projectGroups.flatMap((name) => fairyProjectTodos(data, name));
      const projectDone = projectAll.filter((item) => item.done).length;
      // Overdue rows are not listed in the personal area at all: the owner
      // asked for them to disappear, and a past class is not a debt.
      const overdueOf = (item) => !item.done && item.due && item.due < today;
      const personalVisible = personalAll.filter((item) => !overdueOf(item));
      const scheduleCount = personalVisible.filter((item) => kindOf(item) === 'schedule').length;
      const personalTodoCount = personalVisible.length - scheduleCount;
      const reminderCount = personalVisible.length;
      // Calendar-synced rows keep the event on Feishu; a local tick only marks
      // it done here, which the sync layer preserves instead of reviving it.
      const calendarOwned = (item) => kindOf(item) === 'schedule'
        && (item.imported === true || String(item.id || '').startsWith('cal:'));
      const dueToday = personalAll.filter((item) => !item.done && item.due === today).length
        + projectAll.filter((item) => !item.done && item.due === today).length;

      // ── rows ───────────────────────────────────────────────────────────
      // One filter drives both halves of the page: the project blocks on top
      // and the personal reminder agenda below.
      const keepItem = (item) => {
        if (filter === 'today') return item.due === today;
        if (filter === 'open') return !item.done;
        if (filter === 'done') return !!item.done;
        if (filter === 'nodate') return !item.due;
        return true;
      };
      // `today` is fixed for one render: parse it once and memoize each due
      // date, so a sorted list does not re-parse every comparison.
      const todayAt = today ? new Date(today + 'T12:00:00+08:00').getTime() : NaN;
      const dueDays = new Map();
      const dayDistance = (due) => {
        if (!due || !today || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
        if (dueDays.has(due)) return dueDays.get(due);
        const left = new Date(due + 'T12:00:00+08:00').getTime();
        const value = Number.isFinite(left) && Number.isFinite(todayAt) ? Math.round((left - todayAt) / 86400000) : null;
        dueDays.set(due, value);
        return value;
      };
      /** A due date said the way the owner reads it: 逾期 / 今天 / 明天 / 12-09. */
      const dueChip = (due, done) => {
        if (!due) return h('span', { className: 'fairy-ag-due is-none' }, '未排期');
        const days = dayDistance(due);
        const label = days === null ? due.slice(5).replace('-', '/')
          : days === 0 ? '今天'
          : days === 1 ? '明天'
          : days < 0 ? '逾期 ' + Math.abs(days) + ' 天'
          : due.slice(5).replace('-', '/');
        return h('span', {
          className: 'fairy-ag-due'
            + (days === 0 ? ' is-today' : '')
            + (days !== null && days < 0 && !done ? ' is-over' : ''),
          title: due,
        }, label);
      };
      // Due order inside one stream: overdue, today, future, undated. Finished
      // rows are folded separately, so they never push work down the block.
      const dueRank = (item) => {
        const days = dayDistance(item.due || '');
        if (days === null) return 3;
        if (days < 0) return 0;
        if (days === 0) return 1;
        return 2;
      };
      // Same due date keeps the order the owner wrote them in; a locale
      // string compare would reorder Chinese titles arbitrarily.
      const dueSeq = (item) => (Number(item.order) || Number(item.createdAt) || 0);
      const byDue = (a, b) => dueRank(a) - dueRank(b)
        || String(a.due || '').localeCompare(String(b.due || ''))
        || dueSeq(a) - dueSeq(b)
        || String(a.id || '').localeCompare(String(b.id || ''));
      const toggle = (item, project) => run({
        op: 'toggle', scope: project ? 'project' : 'personal', project, id: item.id, done: !item.done,
      }, '待办状态更新失败，请重试');
      const remove = (item, project) => run({
        op: 'remove', scope: project ? 'project' : 'personal', project, id: item.id,
      }, '待办删除失败，请重试');

      const personalRow = (row) => h('label', {
        key: row.key,
        className: 'fairy-ag-row is-personal' + (row.done ? ' is-done' : ''),
        title: row.kind === 'schedule' ? '勾选只在本机标记完成，不删除飞书日历事件'
          : row.kind === 'task' ? '来自飞书任务；勾选会把完成状态写回飞书' : undefined,
      },
        h('input', { type: 'checkbox', checked: row.done, onChange: () => toggle(row.item, '') }),
        // Calendar-synced rows keep the class time; without it a 08:10 lesson
        // and a 14:00 lesson looked identical on the same day.
        row.item.at ? h('span', { className: 'fairy-ag-at', title: '日程时间 ' + row.item.at }, row.item.at) : null,
        h('span', { className: 'fairy-ag-text' }, row.item.text),
        row.kind === 'schedule'
          ? h('span', { className: 'fairy-ag-owned', title: '来自飞书日历，事件本身不会被删除' }, '日程')
          : row.kind === 'task'
            ? h('span', { className: 'fairy-ag-owned', title: '来自飞书任务' }, '任务')
            : null,
        row.kind === 'todo' ? h('button', {
          className: 'fairy-ag-del',
          'aria-label': '删除提醒',
          onClick: (event) => { event.preventDefault(); event.stopPropagation(); remove(row.item, ''); },
        }, '×') : null);

      const projectRow = (item, projectName) => h('label', {
        key: item.id,
        className: 'fairy-ag-row is-project' + (item.done ? ' is-done' : '') + (!item.done && item.due === today ? ' is-today' : ''),
        title: item.text,
      },
        h('input', { type: 'checkbox', checked: !!item.done, onChange: () => toggle(item, projectName) }),
        h('span', { className: 'fairy-ag-text' }, item.text),
        item.origin === 'agent' ? h('span', { className: 'fairy-ag-agent', title: '由 Agent 添加' }, 'Agent') : null,
        dueChip(item.due || '', !!item.done),
        h('button', {
          className: 'fairy-ag-del',
          'aria-label': '删除待办',
          onClick: (event) => { event.preventDefault(); event.stopPropagation(); remove(item, projectName); },
        }, '×'));

      // The project that needs attention first opens by default, so the page
      // lands on the work instead of on a list of collapsed project names.
      // One pass per project instead of re-filtering and re-sorting inside a
      // comparator (O(n log n) full scans of the same rows).
      let firstOpenProject = '';
      let firstOpenDue = '9999-99-99';
      for (const name of projectGroups) {
        let next = null;
        for (const item of fairyProjectTodos(data, name)) {
          if (item.done) continue;
          if (!next || byDue(item, next) < 0) next = item;
        }
        if (!next) continue;
        const due = String(next.due || '9999-99-99');
        if (!firstOpenProject || due.localeCompare(firstOpenDue) < 0) {
          firstOpenProject = name;
          firstOpenDue = due;
        }
      }
      firstOpenProject = firstOpenProject || projectGroups[0] || '';
      // 已完成 is an explicit "show me the archives" mode: every block opens so
      // the rows are visible without a second click.
      const isOpen = (name) => (filter === 'done'
        ? true
        : (Object.hasOwn(projOpen, name) ? projOpen[name] : name === firstOpenProject));
      const setOpen = (name, next) => setProjOpen((current) => ({ ...current, [name]: next }));

      /** Add exactly one line into a stream, without leaving the page. */
      const addQuick = () => {
        if (!quickDraft) return;
        const text = String(quickDraft.value || '').trim().slice(0, 200);
        if (!text) { setQuickDraft(null); return; }
        run({
          op: 'add', scope: 'project', project: quickDraft.project,
          ...(quickDraft.stream ? { stream: quickDraft.stream } : {}),
          text,
        }, '待办创建失败，请重试').then((ok) => {
          if (!ok) return;
          setOpen(quickDraft.project, true);
          setQuickDraft(null);
        });
      };

      const projBlocks = projectGroups.map((name) => {
        const all = fairyProjectTodos(data, name);
        const open = all.filter((item) => !item.done);
        const rows = all.filter(keepItem);
        // A project whose work is finished is not a todo anymore: no 100%
        // card. It stays reachable through the 已完成 filter only.
        if (!rows.length) return null;
        if (filter !== 'done' && open.length === 0) return null;
        const streams = streamsOf(name).slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
        const loose = rows.filter((item) => !item.stream || !streams.some((stream) => stream.name === item.stream));
        const expanded = isOpen(name);
        // The body is the only consumer: a collapsed block (the default for
        // all but one project) pays neither the per-stream filters nor the sort.
        const buckets = !expanded ? [] : [
          ...streams.map((stream) => ({
            key: stream.id, name: stream.name, color: stream.color || '',
            rows: rows.filter((item) => item.stream === stream.name),
          })),
          { key: 'loose', name: '未归类', color: '', rows: loose },
        // Declared streams always stay visible (that is where you file work);
        // the 未归类 fallback only appears when something actually sits there.
        ].filter((bucket) => bucket.key !== 'loose' || bucket.rows.length > 0);
        const doneRows = expanded ? rows.filter((item) => item.done).sort(byDue) : [];
        const percent = all.length ? Math.round(((all.length - open.length) / all.length) * 100) : 0;
        const todayOpen = open.filter((item) => item.due === today).length;
        const overdue = open.filter((item) => item.due && item.due < today).length;
        const summary = open.length === 0 ? '全部完成'
          : [todayOpen ? '今天 ' + todayOpen : '', overdue ? '逾期 ' + overdue : ''].filter(Boolean).join(' · ')
            || open.length + ' 项未完成';
        return h('section', {
          key: name,
          className: 'fairy-ag-proj' + (expanded ? ' is-open' : '') + (!open.length ? ' is-done' : ''),
          'data-project': name,
        },
          h('div', { className: 'fairy-ag-projhead' },
            h('button', {
              type: 'button', className: 'fairy-ag-projname', 'aria-expanded': expanded,
              onClick: () => setOpen(name, !expanded),
            },
              h('i', { className: 'fairy-ag-caret', 'aria-hidden': 'true' }),
              h('b', null, name),
              h('span', { className: 'fairy-ag-projcount' }, (all.length - open.length) + '/' + all.length),
            ),
            h('span', { className: 'fairy-ag-projbar', 'aria-hidden': 'true' }, h('i', { style: { width: percent + '%' } })),
            expanded ? null : h('span', { className: 'fairy-ag-projsum' }, summary),
            h('button', {
              type: 'button', className: 'fairy-ag-addstream',
              'aria-label': '给' + name + '新建流水',
              onClick: () => setStreamDraft({ project: name, value: '' }),
            }, '＋ 流水'),
            h('button', {
              type: 'button', className: 'fairy-ag-addtodo',
              'aria-label': '给' + name + '添加待办',
              onClick: () => openTodo('project', name),
            }, '＋ 待办'),
          ),
          expanded ? h('div', { className: 'fairy-ag-projbody' },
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
              : null,
            buckets.map((bucket) => {
              const bucketStream = bucket.key === 'loose' ? '' : bucket.name;
              const drafting = quickDraft && quickDraft.project === name && quickDraft.stream === bucketStream;
              return h('div', { key: bucket.key, className: 'fairy-ag-sgroup' + (bucket.key === 'loose' ? ' is-loose' : '') },
                h('div', { className: 'fairy-ag-shead' },
                  h('i', { className: 'fairy-ag-dot', 'data-color': bucket.color }),
                  h('b', null, bucket.name),
                  h('span', null, bucket.rows.filter((item) => !item.done).length || ''),
                  h('button', {
                    type: 'button', className: 'fairy-ag-sadd',
                    'aria-label': '在 ' + bucket.name + ' 下添加待办',
                    onClick: () => setQuickDraft({ project: name, stream: bucketStream, value: '' }),
                  }, '＋'),
                ),
                bucket.rows.filter((item) => !item.done).sort(byDue).map((item) => projectRow(item, name)),
                drafting
                  ? h('form', {
                    className: 'fairy-ag-quick',
                    onSubmit: (event) => { event.preventDefault(); addQuick(); },
                  },
                    h('input', {
                      autoFocus: true,
                      value: quickDraft.value,
                      placeholder: '加一条，回车保存',
                      'aria-label': '待办内容',
                      onChange: (event) => setQuickDraft({ project: name, stream: bucketStream, value: event.target.value }),
                      onKeyDown: (event) => { if (event.key === 'Escape') { event.preventDefault(); setQuickDraft(null); } },
                    }),
                    h('button', { type: 'submit' }, '保存'))
                  : null,
              );
            }),
            doneRows.length
              ? h('details', {
                className: 'fairy-ag-projdones',
                open: filter === 'done' ? true : undefined,
              },
                h('summary', null, '已完成 ' + doneRows.length),
                doneRows.map((item) => projectRow(item, name)))
              : null,
          ) : null,
        );
      }).filter(Boolean);
      const projectsSection = projBlocks.length
        ? h('section', { className: 'fairy-ag-projs', 'aria-label': '项目待办' }, projBlocks)
        : null;

      // ── personal reminder agenda ───────────────────────────────────────
      // One row = one reminder. The date is the calendar day it belongs to;
      // project work lives in the blocks above, never in this agenda.
      const personalRows = personalVisible.map((item) => ({
        key: 'p:' + item.id, item, due: item.due || '',
        done: !!item.done, owned: calendarOwned(item), kind: kindOf(item),
      }));
      const shownRows = personalRows.filter((row) => {
        if (filter === 'today') return row.due === today;
        if (filter === 'open') return !row.done;
        if (filter === 'done') return row.done;
        if (filter === 'nodate') return !row.due;
        return true;
      });
      // The date is a wall-clock day, not an instant: parse it locally (noon
      // avoids DST edges) so the weekday is the same in every browser timezone.
      const weekOf = (date) => FAIRY_WEEKDAYS[new Date(date + 'T12:00:00').getDay()];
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

      const dayBlock = ([date, rows]) => h('section', {
        key: date,
        className: 'fairy-ag-day' + (date === today ? ' is-today' : ''),
      },
        h('div', { className: 'fairy-ag-date' },
          h('b', null, date.slice(5)),
          h('span', null, weekOf(date) + (date === today ? ' · 今天' : '')),
          h('i', null, rows.length + ' 条提醒')),
        h('div', { className: 'fairy-ag-lanes' },
          h('div', { className: 'fairy-ag-lane' }, rows.map(personalRow))));

      // Year strip: how busy each month of this year is. Counted from the rows
      // the page already has, so it costs no request.
      const yearOf = Number((today || '').slice(0, 4)) || new Date().getFullYear();
      const perDate = new Map();
      for (const item of [...personalVisible, ...projectAll]) {
        if (!item.due || !item.due.startsWith(yearOf + '-')) continue;
        perDate.set(item.due, (perDate.get(item.due) || 0) + 1);
      }
      const yearTotal = [...perDate.values()].reduce((sum, count) => sum + count, 0);
      const yearStrip = h('details', { className: 'fairy-ag-year-box', open: yearOpen, onToggle: (event) => setYearOpen(event.currentTarget.open) },
        h('summary', null,
          h('b', null, '全年节奏'),
          h('span', null, yearOf + ' · ' + yearTotal + ' 条'),
          h('em', null, '按月查看')),
        yearOpen ? h('section', { className: 'fairy-ag-year' },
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
        }))) : null);

      const calendarLabel = calendarState || (calendar
        ? (calendar.authorized
          // A host that predates the task scope sends no field: say nothing
          // rather than claiming tasks are unauthorized.
          ? '日历已授权' + (calendar.taskScope === false ? ' · 任务未授权' : calendar.taskScope ? ' · 任务已授权' : '')
          : '日历未授权')
        : '日历状态待确认');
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
                + ' · 时间安排 ' + scheduleCount + ' 条'
                + ' · 待办 ' + personalTodoCount + ' 条')),
            h('button', { type: 'button', className: 'fairy-ag-new', onClick: () => openTodo('personal') },
              h('span', { 'aria-hidden': 'true' }, '＋'), '新建待办'),
          ),
          yearStrip,
          h('div', { className: 'fairy-ag-filters' },
            [['all', '全部'], ['today', '今天'], ['open', '未完成'], ['done', '已完成'], ['nodate', '无日期']]
              .map(([key, label]) => h('button', {
                key,
                type: 'button',
                className: filter === key ? 'on' : '',
                'aria-pressed': filter === key,
                onClick: () => setFilter(key),
              }, label))),
          projectsSection,
          h('section', { className: 'fairy-ag-reminders', 'aria-label': '个人时间安排与待办' },
            h('div', { className: 'fairy-ag-sechead' },
              h('b', null, '时间安排'),
              h('span', null, scheduleCount + ' 条日程 · ' + personalTodoCount + ' 条待办 · 飞书'
                + (shownRows.length !== reminderCount ? ' · 符合 ' + shownRows.length : '')),
            ),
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
                    h('div', { className: 'fairy-ag-lane' }, undatedRows.map(personalRow))),
                )
                : null,
              pastCount
                ? h('details', { className: 'fairy-ag-history', open: historyOpen, onToggle: (event) => setHistoryOpen(event.currentTarget.open) },
                  h('summary', null,
                    h('b', null, '历史'),
                    h('span', null, pastCount + ' 条'),
                    h('em', null, '已完成历史 · 展开查看')),
                  historyOpen ? h('div', { className: 'fairy-ag-history-body' }, historyDays.map(dayBlock)) : null)
                : null,
              shownRows.length === 0
                ? h('div', { className: 'fairy-ag-empty' }, '没有符合条件的时间安排')
                : null,
            ),
          ),
          h('section', { className: 'fairy-todos-syncbox', 'aria-label': '飞书同步' },
            h('div', { className: 'fairy-todos-synchead' },
              h('span', null, '飞书同步'),
              syncState(calendarLabel,
                /失败|未授权|重新授权/.test(calendarState))),
            h('div', { className: 'fairy-todos-syncbody' },
              h('p', { className: 'fairy-todos-integrations' },
                '一次同步：把 Fairy 待办写回个人日历，并导入飞书日程为「时间安排」、未完成任务为待办。多维表格只镜像项目待办。'),
              h('div', { className: 'fairy-todos-syncrow' },
                syncButton(calendarBusy ? '处理中…' : calendar && calendar.authorized ? '同步飞书' : calendar && calendar.reauthRequired ? '重新授权' : '授权并同步',
                  '先把 Fairy 待办写回个人日历，再导入飞书日程与任务',
                  calendar && calendar.authorized ? syncCalendar : authorizeCalendar,
                  { disabled: calendarBusy, 'aria-busy': calendarBusy }),
                syncButton(bitableBusy ? '处理中…' : '同步项目表格',
                  'Fairy 项目待办多维表格：双向同步；个人待办走飞书日历与任务',
                  syncFeishu,
                  { disabled: bitableBusy, 'aria-busy': bitableBusy }),
                syncState(bitableStatus.label + (bitableState ? ' · ' + bitableState : ''), bitableStatus.failed || /失败/.test(bitableState)),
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
      const { data, failed, accept, refresh } = useFairyHomeData();
      const prefs = (data && data.prefs) || {};
      const patch = (value) => fairyHomeAct({ op: 'prefs', patch: value }).then((next) => {
        if (!next) return;
        if (!accept(next)) return;
        // The board is a separate component with its own fetch; tell it to
        // re-read now so the toggled panel changes without a 30s wait.
        try { window.dispatchEvent(new CustomEvent('fairy-home-refresh', { detail: next })); } catch (error) { /* ignore */ }
      });
      if (!data) return h('div', { className: 'fairy-set-row' }, h('div', { className: 'fairy-set-copy' }, h('b', null, '首页'),
        failed ? h('button', { type: 'button', onClick: refresh }, '加载失败，重试') : h('span', null, '读取中…')));
      // Three independent "show this panel" switches collapsed into ONE row of
      // chips: same state, one decision surface, no extra rows to scroll past.
      const moduleChip = (key, label) => h('button', {
        type: 'button',
        className: 'fairy-set-seg-btn',
        'data-on': prefs[key] === false ? 'false' : 'true',
        onClick: () => patch({ [key]: prefs[key] === false }),
      }, label);
      return h(React.Fragment, null,
        h('div', { className: 'fairy-set-row' },
          h('div', { className: 'fairy-set-copy' },
            h('b', null, '首页模块'),
            h('span', null, '新对话页显示哪些面板；关掉的面板不渲染，也不留空位。')),
          h('div', { className: 'fairy-set-seg' },
            moduleChip('showSessions', '会话任务'),
            moduleChip('showPersonal', '个人时间安排'),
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
