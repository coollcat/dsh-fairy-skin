// Live responsive regression for the Fairy todo page and the shared add dialog.
//
//   node tools/test-todos-mobile.mjs [outDir]
//
// Env: BASE_URL (default http://127.0.0.1:3080),
//      TOKEN (default: contents of ~/.dsh-app-remote/web.token),
//      CHROME_PATH (default /opt/google/chrome/chrome),
//      WIDTHS (default 360,393,412,600,900,1440).
//      HOME_SCROLL_ONLY=1 stops after the home session-list scroll checks.
// Uses disposable browser contexts. Every /fairy-skin/home write is applied to
// an in-memory fixture and answered with the resulting snapshot, so the test
// asserts what the user sees after saving — not only the request payload. The
// fixture is per-context; no host data or Feishu account is touched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addAuthCookie, authenticate, browserConfig, launchBrowser } from './support/browser.mjs';

const outDir = process.argv[2] || '.tmp/todos-mobile';
const widths = process.env.WIDTHS ? process.env.WIDTHS.split(',').map(Number) : [360, 393, 412, 600, 900, 1440];
const { base, token, tokenFile } = browserConfig();
if (!token) throw new Error(`no token: set TOKEN or provide ${tokenFile}`);

const auth = await authenticate(base, token);
assert.equal(auth.status, 303, 'token auth must return a cookie');
assert.ok(auth.cookie, 'token auth must set a cookie');
fs.mkdirSync(outDir, { recursive: true });

const browser = await launchBrowser();
const results = { widths, homeEntries: [], writes: [], integrations: {} };
const EMPTY_WORKSPACE = 'workspace-empty';
const DONE_WORKSPACE = 'workspace-done';
const WORKSPACE_OPTIONS = ['dsh-fairy-skin', `空白工作区 · ${EMPTY_WORKSPACE}`, `已完成工作区 · ${DONE_WORKSPACE}`];
const TODAY = '2026-11-30';
const TOMORROW = '2026-12-01';
const YESTERDAY = '2026-11-29';
const BASE_PERSONAL = 6;
const BASE_TOTAL = 7;      // after the batch write (5 visible + 2)
const BASE_VISIBLE = 5;     // 4 personal reminders + 1 project row; history stays folded
const HOME_FIXTURE = {
  ok: true,
  today: TODAY,
  todos: {
    personal: [
      { id: 'personal-over', text: '逾期一天待办', done: false, due: YESTERDAY, createdAt: 1 },
      { id: 'cal:personal-today', text: '提交移动端适配验收', done: false, due: TODAY, createdAt: 2, imported: true },
      { id: 'personal-tomorrow', text: '准备明日验收材料', done: false, due: TOMORROW, createdAt: 3 },
      // Only yesterday's overdue reaches the home board; this older row must
      // stay on the todo page. It still counts in the page's 「今天」 filter.
      { id: 'personal-old', text: '更早的逾期只留待办页', done: false, due: '2026-11-24', createdAt: 4 },
      { id: 'cal:personal-done', text: '整理回归截图', done: true, due: '', createdAt: 5, imported: true },
      { id: 'personal-agent', text: 'Agent 自动整理的待办', done: false, due: TODAY, createdAt: 6, origin: 'agent' },
    ],
    projects: {
      'dsh-fairy-skin': [
        { id: 'project-open', text: '检查 360px 窄屏无横向溢出', done: false, due: TOMORROW, createdAt: 7, origin: 'agent' },
      ],
    },
  },
  // Empty (0%) and completed (100%) workspaces stay available in the dialog,
  // but the home project board must show only the active 40% workspace.
  workspaces: [
    { id: 'workspace-fairy', project: 'dsh-fairy-skin', title: 'dsh-fairy-skin', path: '/home/ubuntu/dsh-work/dsh-fairy-skin' },
    { id: EMPTY_WORKSPACE, project: EMPTY_WORKSPACE, title: '空白工作区', path: '/home/ubuntu/dsh-work/workspace-empty' },
    { id: DONE_WORKSPACE, project: DONE_WORKSPACE, title: '已完成工作区', path: '/home/ubuntu/dsh-work/workspace-done' },
  ],
  projectsInfo: [{
    project: 'dsh-fairy-skin', percent: 40, sessions: 1, todosDone: 0, todosTotal: 1,
    parts: { done: 20, active: 40, pending: 40 },
  }, {
    project: DONE_WORKSPACE, percent: 100, sessions: 0, todosDone: 0, todosTotal: 0,
    parts: { done: 100, active: 0, pending: 0 },
  }],
  sessions: [{
    id: 'session-fairy', project: 'dsh-fairy-skin', title: '实现统一待办弹窗',
    status: 'active', progress: 40, updatedAt: 4,
    tasks: [{ id: 'task-fairy', title: '补齐响应式回归', status: 'active' }],
  }, {
    // R4: a conversation without a task tree shows 「无进度条」 instead of a
    // fake multi-segment bar. `hasTree:false` is the v2 signal.
    id: 'session-bare', project: 'dsh-fairy-skin', title: '无任务树的会话',
    status: 'done', hasTree: false, percent: 100, updatedAt: 5, tasks: [],
  }, ...Array.from({ length: 14 }, (_, index) => ({
    id: `session-extra-${index}`, project: 'dsh-fairy-skin', title: `会话任务 ${index + 1}`,
    status: index % 4 === 0 ? 'done' : 'active', progress: 20 + index, updatedAt: 10 + index,
    tasks: [
      { id: `task-${index}-1`, title: '核对需求与依赖', status: 'done' },
      { id: `task-${index}-2`, title: '实施并验证响应式布局', status: 'active' },
      { id: `task-${index}-3`, title: '刷新回归截图', status: 'pending' },
    ],
  }))],
  prefs: { defaultProject: 'dsh-fairy-skin', showSessions: true, showPersonal: true, showProject: true },
  progress: { percent: 40, todosDone: 1, todosTotal: 7, sessions: 1 },
  // The client only publishes a snapshot that carries a version; every write
  // reply must move it forward, exactly like the host's Date.now().
  updatedAt: 1800000000000,
};

let mockTodoId = 0;
let mockCreatedAt = 100;

/**
 * Apply one host write to the fixture. The client must be judged by the state
 * it renders afterwards; returning the unchanged fixture would let a broken
 * optimistic update pass while the request payload was correct.
 */
function applyHomeOp(state, body) {
  if (!body || typeof body !== 'object') return;
  const op = body.op;
  const personal = state.todos.personal;
  const projects = state.todos.projects;
  const listOf = (scope, project) => {
    if (scope !== 'project') return personal;
    const name = String(project || '');
    if (!name) return null;
    if (!Array.isArray(projects[name])) projects[name] = [];
    return projects[name];
  };
  if (op === 'batch') {
    const list = listOf(body.scope, body.project);
    if (!list) return;
    for (const item of Array.isArray(body.items) ? body.items : []) {
      const text = String((item && item.text) || '').trim();
      if (!text) continue;
      list.push({
        id: 'mock-todo-' + (++mockTodoId),
        text,
        done: false,
        due: String((item && item.due) || ''),
        createdAt: ++mockCreatedAt,
        origin: 'user',
      });
    }
    if (body.scope === 'project') {
      const done = list.filter((item) => item.done).length;
      let info = state.projectsInfo.find((item) => item.project === body.project);
      if (!info) {
        info = { project: body.project, sessions: 0 };
        state.projectsInfo.push(info);
      }
      info.todosDone = done;
      info.todosTotal = list.length;
      info.percent = list.length ? Math.round(done / list.length * 100) : 0;
      info.parts = { done: info.percent, active: 0, pending: 100 - info.percent };
    }
    return;
  }
  if (op === 'toggle' || op === 'remove') {
    const list = body.scope === 'project' ? projects[String(body.project || '')] : personal;
    if (!Array.isArray(list)) return;
    const index = list.findIndex((item) => item.id === body.id);
    if (index < 0) return;
    if (op === 'remove') list.splice(index, 1);
    else {
      list[index] = { ...list[index], done: body.done === true, updatedAt: ++mockCreatedAt };
    }
    return;
  }
  if (op === 'prefs') state.prefs = { ...state.prefs, ...(body.patch || {}) };
}

function readPageGeometry() {
  const visibleRect = (node) => {
    if (!node || node.getClientRects().length === 0) return null;
    if (typeof node.checkVisibility === 'function' && !node.checkVisibility()) return null;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null;
    return node;
  };
  const rect = (node) => {
    if (!node) return null;
    const r = node.getBoundingClientRect();
    const s = getComputedStyle(node);
    return {
      x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
      right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1),
      display: s.display, opacity: s.opacity,
    };
  };
  const page = document.querySelector('.fairy-ag');
  const controls = [...document.querySelectorAll('.fairy-ag button, .fairy-ag a[href], .fairy-ag select, .fairy-ag input:not([type="checkbox"])')]
    .filter(visibleRect).map((node) => ({ ...rect(node), label: node.className || node.tagName }));
  const filters = document.querySelector('.fairy-ag-filters');
  const parents = [];
  for (let node = page?.parentElement, depth = 0; node && depth < 4; node = node.parentElement, depth += 1) {
    const style = getComputedStyle(node);
    parents.push({
      ...rect(node), tag: node.tagName, className: node.className,
      minWidth: style.minWidth, maxWidth: style.maxWidth, overflowX: style.overflowX,
    });
  }
  return {
    viewport: { w: innerWidth, h: innerHeight },
    document: { clientWidth: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth },
    page: rect(page),
    parents,
    pageScroll: page ? { clientWidth: page.clientWidth, scrollWidth: page.scrollWidth } : null,
    head: rect(document.querySelector('.fairy-ag-head')),
    newTodo: rect(document.querySelector('.fairy-ag-new')),
    filters: rect(filters),
    filterButtons: [...(filters?.querySelectorAll('button') || [])].map(rect),
    // Sync actions moved into the collapsed 同步与日历 panel; they stay in the
    // DOM so the page header is about todos, not integrations.
    integrations: [...document.querySelectorAll('.fairy-todos-syncbox .fairy-todos-sync')].map(rect),
    integrationStates: [...document.querySelectorAll('.fairy-todos-syncstate')].map((node) => node.textContent.trim()),
    groups: [...document.querySelectorAll('.fairy-ag-day')].map(rect),
    projects: [...document.querySelectorAll('.fairy-ag-proj')].map(rect),
    groupAdds: [...document.querySelectorAll('.fairy-ag-addtodo')].map(rect),
    projectOpen: rect(document.querySelector('.fairy-todos-open')),
    items: [...document.querySelectorAll('.fairy-ag-row')].map(rect),
    deletes: [...document.querySelectorAll('.fairy-ag-del')].map(rect),
    controls,
  };
}

function readDialogGeometry(mode) {
  const visibleRect = (node) => {
    if (!node || node.getClientRects().length === 0) return null;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null;
    return node;
  };
  const rect = (node) => {
    if (!node) return null;
    const r = node.getBoundingClientRect();
    const s = getComputedStyle(node);
    return {
      x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
      right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1),
      display: s.display, fontSize: s.fontSize,
    };
  };
  const dialog = document.querySelector('.fairy-todo-dialog[role="dialog"]');
  const fields = dialog?.querySelector('.fairy-todo-fields');
  const overlay = document.querySelector('.fairy-todo-overlay');
  const controls = [...(dialog?.querySelectorAll('button, input, select, textarea') || [])]
    .filter(visibleRect).map((node) => ({
      ...rect(node), tag: node.tagName,
      label: node.getAttribute('aria-label') || node.textContent.trim(),
      disabled: node.disabled,
    }));
  return {
    mode,
    viewport: { w: innerWidth, h: innerHeight },
    document: { clientWidth: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth },
    overlay: rect(overlay),
    overlayScroll: overlay ? { clientWidth: overlay.clientWidth, scrollWidth: overlay.scrollWidth } : null,
    dialog: rect(dialog),
    dialogScroll: dialog ? { clientWidth: dialog.clientWidth, scrollWidth: dialog.scrollWidth } : null,
    fields: rect(fields),
    fieldsScroll: fields ? { clientWidth: fields.clientWidth, scrollWidth: fields.scrollWidth } : null,
    scope: [...(dialog?.querySelectorAll('.fairy-todo-scope button') || [])].map(rect),
    workspace: rect(dialog?.querySelector('select[aria-label="待办归属工作区"]')),
    editor: rect(dialog?.querySelector('textarea[aria-label="待办内容"]')),
    date: rect(dialog?.querySelector('input[aria-label="截止日期"]')),
    dateButtons: [...(dialog?.querySelectorAll('.fairy-todo-date-row button') || [])].map(rect),
    close: rect(dialog?.querySelector('.fairy-todo-close')),
    cancel: rect(dialog?.querySelector('.fairy-todo-cancel')),
    submit: rect(dialog?.querySelector('.fairy-todo-submit')),
    controls,
  };
}

async function loadShell(page) {
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-fairy-skin') === 'on', null, { timeout: 60000 });
  await page.waitForSelector('button', { state: 'attached', timeout: 60000 });
  await page.waitForSelector('.fairy-home', { state: 'visible', timeout: 60000 });
  await page.waitForFunction(() => document.querySelectorAll('.fairy-home-addentry').length === 2, null, { timeout: 60000 });
  await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 15000 });
  await page.waitForTimeout(250);
}

async function openTodos(page, expectedItems = BASE_VISIBLE) {
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-fairy-skin') === 'on', null, { timeout: 60000 });
  await page.waitForSelector('button', { state: 'attached', timeout: 60000 });
  await page.waitForSelector('.fairy-home', { state: 'visible', timeout: 60000 });
  await page.waitForTimeout(1200);
  const hasTodoEntry = () => page.evaluate(() => [...document.querySelectorAll('.fairy-sm-navIcon')]
    .some((node) => node.innerHTML.includes('M3 4.5h1.6')));
  if (!await hasTodoEntry()) {
    const opener = page.locator('[data-sidebar-opener]').first();
    if (await opener.count() && await opener.isVisible()) await opener.click();
    await page.waitForTimeout(350);
  }
  if (!await hasTodoEntry()) {
    const more = page.getByRole('button', { name: /更多|More/ }).first();
    if (await more.count()) await more.click();
    await page.waitForTimeout(250);
  }
  if (!await hasTodoEntry()) {
    console.error('todo entry probe', JSON.stringify(await page.evaluate(() => ({
      icons: [...document.querySelectorAll('.fairy-sm-navIcon')].map((node) => node.innerHTML.slice(0, 300)),
      buttons: [...document.querySelectorAll('button, [role="button"]')].slice(0, 80).map((node) => ({
        text: node.textContent.trim().slice(0, 80), aria: node.getAttribute('aria-label'), className: node.className,
      })),
    })), null, 2));
  }
  await page.waitForFunction(() => [...document.querySelectorAll('.fairy-sm-navIcon')]
    .some((node) => node.innerHTML.includes('M3 4.5h1.6')), null, { timeout: 10000 });
  await page.evaluate((debug) => {
    const icon = [...document.querySelectorAll('.fairy-sm-navIcon')]
      .find((node) => node.innerHTML.includes('M3 4.5h1.6'));
    const node = icon?.closest('button, [role="button"]');
    if (!node) throw new Error('todo navigation entry not found');
    if (debug) console.error('todo entry html', node.outerHTML);
    node.click();
  }, Boolean(process.env.DEBUG_TODOS));
  await page.waitForSelector('.fairy-ag', { state: 'visible', timeout: 60000 });
  try {
    await page.waitForFunction((count) => {
      const page = document.querySelector('.fairy-ag');
      return page && !/加载中/.test(page.textContent)
        && document.querySelectorAll('.fairy-ag-row').length === count
        && getComputedStyle(page).boxSizing === 'border-box';
    }, expectedItems, { timeout: 60000 });
  } catch (error) {
    const debug = await page.evaluate(() => ({
      rows: document.querySelectorAll('.fairy-ag-row').length,
      days: document.querySelectorAll('.fairy-ag-day').length,
      text: (document.querySelector('.fairy-ag') || {}).textContent?.slice(0, 400),
    })).catch(() => null);
    console.error('[debug] fixture render', JSON.stringify(debug));
    throw error;
  }
  await page.waitForTimeout(350);
}

async function openTodosWithRetry(page) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await openTodos(page);
      return;
    } catch (error) {
      if (error.name !== 'TimeoutError' || attempt === 2) throw error;
      console.warn('app shell was slow to mount; retrying once');
      await page.waitForTimeout(1500);
    }
  }
}

async function openDialog(page, opener) {
  await opener.click();
  const dialog = page.locator('.fairy-todo-dialog[role="dialog"]');
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(250);
  return dialog;
}

async function assertEscapeClosesAndRestoresFocus(page, dialog, opener) {
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden', timeout: 5000 });
  await page.waitForFunction(() => !document.querySelector('.fairy-todo-dialog[role="dialog"]'));
  // A snapshot landing between open and close can re-create the entry node, so
  // accept either the exact opener or an add entry of the same kind.
  const restored = await opener.evaluate((node) => node === document.activeElement).catch(() => false);
  const focusInfo = await page.evaluate(() => ({
    active: document.activeElement ? (document.activeElement.className || document.activeElement.tagName) : 'none',
    text: document.activeElement ? document.activeElement.textContent.trim().slice(0, 20) : '',
  }));
  const sameKind = /fairy-ag-addtodo|fairy-home-addentry/.test(focusInfo.active);
  assert.ok(restored || sameKind,
    'Escape must restore focus to the add entry that opened the dialog (' + JSON.stringify(focusInfo) + ')');
}

async function verifyFocusTrap(page, dialog, opener) {
  assert.equal(await dialog.locator('.fairy-todo-submit').isDisabled(), true,
    'focus-trap check must run while the empty draft submit button is disabled');
  await opener.focus();
  assert.equal(await dialog.evaluate((node) => node.contains(document.activeElement)), false,
    'focus-trap check must start with activeElement outside the dialog');
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => document.querySelector('.fairy-todo-dialog[role="dialog"]')?.contains(document.activeElement));
  assert.equal(await dialog.evaluate((node) => node.contains(document.activeElement)), true,
    'Tab must return focus to the dialog when activeElement is outside');
}

/** R6: one form, one date for the batch; the tabs and leading-date parser are gone. */
async function assertSingleForm(dialog) {
  assert.equal(await dialog.getByRole('tab').count(), 0, 'R6 dialog must expose no tabs');
  assert.equal(await dialog.getByText('批量导入', { exact: true }).count(), 0, 'R6 dialog must not offer batch import');
  assert.equal(await dialog.locator('textarea[aria-label="待办内容"]').count(), 1, 'content must be one multiline textarea');
  assert.equal(await dialog.locator('input[aria-label="待办内容"]').count(), 0, 'the old single-line input must be gone');
  assert.match(await dialog.locator('.fairy-todo-dialog-head p').innerText(), /一行一条/, 'header must explain one todo per line');
  assert.match(await dialog.locator('.fairy-todo-hint').innerText(), /行首不再解析日期/, 'a batch date must not be parsed from the line start');
  assert.deepEqual(await dialog.locator('.fairy-todo-date-row button').allTextContents(), ['今天', '明天', '无日期'],
    'one date field with quick today/tomorrow/clear actions');
  assert.equal(await dialog.locator('.fairy-todo-fields textarea').count(), 1, 'exactly one editor');
  assert.equal(await dialog.locator('.fairy-todo-submit').isDisabled(), true, 'empty draft must not submit');
  assert.equal(await dialog.locator('.fairy-todo-submit').innerText(), '保存');
}

function assertInside(container, node, label, tolerance = 1) {
  assert.ok(node, `${label} must exist`);
  assert.ok(node.x >= container.x - tolerance && node.right <= container.right + tolerance,
    `${label} must stay inside the horizontal gutter (${node.x}..${node.right} vs ${container.x}..${container.right})`);
}

function assertPageGeometry(geometry, width, mobile, expected) {
  assert.equal(geometry.document.scrollWidth <= geometry.document.clientWidth + 1, true,
    `${width}px document must not overflow horizontally`);
  assert.ok(geometry.page, `${width}px todo page must mount`);
  assert.ok(geometry.page.x >= -1 && geometry.page.right <= width + 1,
    `${width}px page must stay inside the viewport (${geometry.page.x}..${geometry.page.right})`);
  assert.ok(geometry.pageScroll.scrollWidth <= geometry.pageScroll.clientWidth + 1,
    `${width}px page must not overflow horizontally`);
  assert.equal(geometry.items.length, expected.items, `${width}px fixture must render ${expected.items} todo rows`);
  assert.equal(geometry.groups.length, expected.groups, `${width}px must render ${expected.groups} day groups`);
  assert.equal(geometry.projects.length, expected.projects ?? 1,
    `${width}px must render ${expected.projects ?? 1} project block(s)`);
  // Four now: calendar push, calendar import, .ics export, Bitable push.
  assert.equal(geometry.integrations.length, 4, `${width}px must expose both calendar actions, ics and bitable`);
  // Five now: 全部 / 今天 / 未完成 / 已完成 / 无日期 (project rows may have no date).
  assert.equal(geometry.filterButtons.length, 5, `${width}px must retain all five filters`);
  for (const node of geometry.controls) {
    assertInside(geometry.page, node, `${width}px page control ${node.tag}`);
    if (mobile) assert.ok(node.w >= 44 && node.h >= 44,
      `${width}px page control ${node.tag || node.label} touch target must be at least 44px (${node.w}x${node.h})`);
  }
}

function assertDialogGeometry(geometry, width, mobile) {
  assert.ok(geometry.dialog, `${width}px ${geometry.mode} dialog must mount`);
  assert.equal(geometry.document.scrollWidth <= geometry.document.clientWidth + 1, true,
    `${width}px ${geometry.mode} dialog must not overflow the document horizontally`);
  for (const [name, scroll] of [['overlay', geometry.overlayScroll], ['dialog', geometry.dialogScroll], ['fields', geometry.fieldsScroll]]) {
    assert.ok(scroll, `${width}px ${geometry.mode} ${name} must exist`);
    assert.ok(scroll.scrollWidth <= scroll.clientWidth + 1,
      `${width}px ${geometry.mode} ${name} must not overflow horizontally (${scroll.scrollWidth}/${scroll.clientWidth})`);
  }
  assert.ok(geometry.dialog.x >= -1 && geometry.dialog.right <= width + 1,
    `${width}px ${geometry.mode} dialog must stay inside the viewport`);
  for (const node of geometry.controls) {
    assertInside(geometry.dialog, node, `${width}px ${geometry.mode} ${node.label || node.tag}`);
    if (mobile) assert.ok(node.w >= 44 && node.h >= 44,
      `${width}px ${geometry.mode} ${node.label || node.tag} touch target must be at least 44px (${node.w}x${node.h})`);
  }
}

async function verifyHomeSessionScroll(page, width, touch) {
  const list = page.locator('.fairy-home-sessions');
  await list.waitFor({ state: 'visible', timeout: 10000 });
  // A previous width check may have left the list scrolled; start from the top
  // so "must actually scroll" measures this viewport, not inherited position.
  await list.evaluate((node) => { node.scrollTop = 0; });
  await page.waitForTimeout(120);
  const before = await list.evaluate((node) => {
    const style = getComputedStyle(node);
    const head = document.querySelector('.fairy-home-sessions-panel .fairy-home-head').getBoundingClientRect();
    return {
      clientHeight: node.clientHeight, scrollHeight: node.scrollHeight,
      overflowY: style.overflowY, touchAction: style.touchAction, overscrollBehavior: style.overscrollBehavior, scrollTop: node.scrollTop,
      headerY: head.y,
    };
  });
  assert.ok(before.scrollHeight > before.clientHeight, `${width}px session task fixture must overflow its scroll body`);
  assert.equal(before.overflowY, 'auto', `${width}px session task body must own vertical scrolling`);
  assert.equal(before.touchAction, 'pan-y', `${width}px session task body must allow vertical touch panning`);
  assert.equal(before.overscrollBehavior, 'contain', `${width}px session task scrolling must not drag its parent at the boundary`);
  if (touch) {
    await list.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  } else {
    await list.hover();
    await page.mouse.wheel(0, 500);
  }
  await page.waitForFunction(() => document.querySelector('.fairy-home-sessions').scrollTop > 0);
  const after = await list.evaluate((node) => ({
    scrollTop: node.scrollTop,
    headerY: document.querySelector('.fairy-home-sessions-panel .fairy-home-head').getBoundingClientRect().y,
  }));
  assert.ok(after.scrollTop > before.scrollTop, `${width}px session task body must actually scroll`);
  // In a dual-column board the panel header stays put. A compact board is one
  // visual column and owns the page scroll (R4), so its header may move when
  // the inner list reaches its end and the board takes over.
  const compact = await page.evaluate(() => document.documentElement.hasAttribute('data-fairy-compact'));
  if (!compact) {
    assert.equal(after.headerY, before.headerY, `${width}px scrolling rows must not move the panel header`);
  }
}

/** R4/R6: personal home board = yesterday overdue + today + tomorrow only. */
async function verifyHomeBuckets(page) {
  const buckets = await page.locator('.fairy-home-cal-day').evaluateAll((nodes) => nodes.map((node) => ({
    key: node.getAttribute('data-day'),
    label: node.querySelector('.fairy-home-cal-head b')?.textContent.trim(),
    items: [...node.querySelectorAll('.fairy-home-todo')].map((row) => ({
      text: row.querySelector('.fairy-home-todo-text')?.textContent.trim() || '',
      agent: row.querySelector('.fairy-home-agent')?.textContent.trim() || '',
      due: row.querySelector('.fairy-home-due')?.textContent.trim() || '',
    })),
  })));
  assert.deepEqual(buckets.map((bucket) => bucket.key), ['over', 'today', 'tomorrow'],
    'the home board may only contain the overdue/today/tomorrow buckets');
  assert.deepEqual(buckets.map((bucket) => bucket.label), ['逾期', '今天', '明天'],
    'bucket labels must match the three actionable days');
  assert.deepEqual(buckets[0].items.map((item) => item.text), ['逾期一天待办'],
    'only yesterday belongs in 逾期');
  assert.deepEqual(buckets[1].items.map((item) => item.text), ['提交移动端适配验收', 'Agent 自动整理的待办'],
    'today must include unfinished personal rows in created order');
  assert.deepEqual(buckets[2].items.map((item) => item.text), ['准备明日验收材料']);
  assert.equal(buckets[1].items[1].agent, 'Agent', 'agent-authored rows must carry the Agent badge');

  const home = page.locator('.fairy-home');
  const homeText = await home.innerText();
  assert.doesNotMatch(homeText, /更早的逾期只留待办页/, 'older overdue rows stay on the todo page');
  assert.doesNotMatch(homeText, /整理回归截图/, 'completed rows stay off the home board');
  // Personal rows are calendar reminders: the panel reports the today/tomorrow
  // count and must never invent a done/total ratio.
  assert.match(await page.locator('.fairy-home-cal-panel .fairy-home-head').innerText(), /条提醒 · 近三天$/,
    'personal panel counts reminders, not completion');
  assert.doesNotMatch(await page.locator('.fairy-home-cal-panel .fairy-home-head').innerText(), /\d+\/\d+/,
    'no done/total ratio for reminders');
  assert.equal(await page.locator('.fairy-home-todo button').count(), 0, 'todo rows must complete via checkbox, not a row ✓ button');
  assert.equal(await page.getByRole('button', { name: '✓', exact: true }).count(), 0, 'the removed single-row ✓ must not return');
  assert.equal(await page.locator('.fairy-home-project .fairy-home-agent').count(), 1, 'project Agent rows show the badge too');
}

/** R4: no task tree => flat bar with its state, and no 「无任务树」 wording at all. */
async function verifySessionBars(page) {
  const bare = page.locator('.fairy-home-sgroup').filter({ hasText: '无任务树的会话' });
  assert.equal(await bare.count(), 1, 'fixture row without a task tree must be on the board');
  assert.equal(await bare.locator('.fairy-home-notree').count(), 0, 'the 无任务树 label must stay gone');
  const flat = bare.locator('.fairy-home-sgroup-bar');
  assert.match(await flat.getAttribute('class'), /is-flat/);
  assert.equal(await flat.getAttribute('aria-label'), '进度 100%');
  assert.equal(await flat.locator('i').count(), 1, 'a no-tree row must not draw three tree segments');
  assert.equal(await bare.locator('.fairy-home-sgroup-head button').count(), 0, 'the removed row ✓ action must not return');

  const tree = page.locator('.fairy-home-sgroup').filter({ hasText: '实现统一待办弹窗' });
  assert.match(await tree.locator('.fairy-home-sgroup-bar').getAttribute('aria-label'), /^任务树进度/);
  assert.equal(await tree.locator('.fairy-home-sgroup-bar i').count(), 3, 'a measured tree keeps three segments');
  assert.equal(await tree.locator('.fairy-home-notree').count(), 0);
}

async function verifyHomeEntries(page, width, touch) {
  await verifyHomeSessionScroll(page, width, touch);
  await verifyHomeBuckets(page);
  await verifySessionBars(page);
  const entries = page.locator('.fairy-home-addentry');
  assert.equal(await entries.count(), 2, `${width}px home must expose personal and project add entries`);
  assert.deepEqual(await page.locator('.fairy-home-projects button').allTextContents(), ['dsh-fairy-skin'],
    `${width}px home project board must hide 0% and 100% workspaces`);
  const personal = page.getByRole('button', { name: '添加个人待办', exact: true });
  const dialog = await openDialog(page, personal);
  assert.equal(await dialog.getByRole('button', { name: '个人待办', exact: true }).getAttribute('aria-pressed'), 'true',
    `${width}px home personal entry must default to personal scope`);
  assert.equal(await dialog.getByRole('combobox', { name: '待办归属工作区' }).count(), 0,
    `${width}px personal scope must not expose a workspace selector`);
  assert.equal(await dialog.getByRole('textbox', { name: '待办内容', exact: true }).evaluate((node) => node === document.activeElement), true,
    `${width}px dialog must focus its editor on open`);
  assert.equal(await dialog.getByLabel('截止日期', { exact: true }).inputValue(), HOME_FIXTURE.today,
    `${width}px home personal entry must default to today`);
  await assertSingleForm(dialog);
  await verifyFocusTrap(page, dialog, personal);
  await assertEscapeClosesAndRestoresFocus(page, dialog, personal);

  const project = page.getByRole('button', { name: `给 dsh-fairy-skin 添加待办`, exact: true });
  const projectDialog = await openDialog(page, project);
  assert.equal(await projectDialog.getByRole('button', { name: '项目待办', exact: true }).getAttribute('aria-pressed'), 'true',
    `${width}px home project entry must default to project scope`);
  const workspace = projectDialog.getByRole('combobox', { name: '待办归属工作区' });
  assert.equal(await workspace.inputValue(), 'dsh-fairy-skin',
    `${width}px home project entry must default to its displayed project`);
  assert.deepEqual(await workspace.locator('option').allTextContents(), WORKSPACE_OPTIONS,
    `${width}px workspace options must include the workspace with no sessions or todos`);
  assert.equal(await projectDialog.getByLabel('截止日期', { exact: true }).inputValue(), '',
    `${width}px project entry must not inherit the personal due date`);
  await assertSingleForm(projectDialog);
  await assertEscapeClosesAndRestoresFocus(page, projectDialog, project);
  results.homeEntries.push({ width, buckets: 3, noTree: true, agentBadge: true, emptyWorkspace: EMPTY_WORKSPACE });
}

async function waitForFilterCount(page, count) {
  await page.waitForFunction((expected) => document.querySelectorAll('.fairy-ag-row').length === expected, count);
}

async function verifyFilters(page) {
  // Groups are personal reminder days (plus the 未排期 block); projects render
  // as blocks of their own above the agenda.
  // Day groups only exist under 个人提醒 now; project work is a block, so the
  // expected day counts are personal-only.
  const cases = [['全部', BASE_VISIBLE, 3], ['未完成', 4, 2], ['已完成', 1, 1], ['今天', 2, 1], ['无日期', 1, 1], ['全部', BASE_VISIBLE, 3]];
  for (const [name, count, groups] of cases) {
    const button = page.getByRole('button', { name, exact: true });
    await button.click();
    await waitForFilterCount(page, count);
    assert.equal(await button.getAttribute('aria-pressed'), 'true', `${name} filter state must be exposed to assistive tech`);
    assert.equal(await page.locator('.fairy-ag-day').count(), groups,
      `${name} filter must show only groups with a matching todo`);
  }
  await page.getByRole('button', { name: '今天', exact: true }).click();
  await waitForFilterCount(page, 2);
  const todayText = await page.locator('.fairy-ag-row').allInnerTexts();
  assert.ok(todayText.some((text) => /提交移动端适配验收/.test(text)), 'today must show today’s own rows');
  assert.ok(todayText.some((text) => /Agent 自动整理的待办/.test(text)), 'today keeps Agent-authored rows');
  assert.ok(!todayText.some((text) => /逾期一天待办|更早的逾期只留待办页/.test(text)),
    'past rows live in 历史, not in 今天');
  assert.ok(!todayText.some((text) => /准备明日验收材料/.test(text)), '明日 rows must not enter 今天');
  await page.getByRole('button', { name: '全部', exact: true }).click();
  await waitForFilterCount(page, BASE_VISIBLE);
}

async function captureHomeWrite(page, click) {
  const isHomePost = (request) => request.method() === 'POST' && new URL(request.url()).pathname === '/fairy-skin/home';
  const requestPromise = page.waitForRequest(isHomePost);
  const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/fairy-skin/home');
  await click();
  const [request, response] = await Promise.all([requestPromise, responsePromise]);
  assert.equal(response.status(), 200, 'mocked home write must return HTTP 200');
  return request.postDataJSON();
}

async function verifyWrites(page, failWrites) {
  const opener = page.locator('.fairy-ag-new');
  let dialog = await openDialog(page, opener);
  assert.equal(await dialog.getByRole('button', { name: '个人待办', exact: true }).getAttribute('aria-pressed'), 'true',
    'todo-page new entry must default to personal scope');
  assert.equal(await dialog.getByLabel('截止日期', { exact: true }).inputValue(), '',
    'todo-page entry must not preselect a due date');
  const editor = dialog.getByRole('textbox', { name: '待办内容', exact: true });
  // The leading date is deliberately not parsed any more: it must stay part of
  // the text and the one dialog date applies to every line.
  await editor.fill('  2026-12-06 空工作区待办一  \n\n空工作区待办二\n');
  assert.equal((await dialog.locator('.fairy-todo-count').innerText()).trim(), '2 条 · 25 字',
    'blank lines are dropped and the counter reflects trimmed lines');
  await dialog.getByRole('button', { name: '项目待办', exact: true }).click();
  await dialog.getByRole('combobox', { name: '待办归属工作区' }).selectOption(EMPTY_WORKSPACE);
  await dialog.getByLabel('截止日期', { exact: true }).fill('2026-12-04');
  assert.equal(await dialog.locator('.fairy-todo-submit').isDisabled(), false,
    'a non-empty draft with a workspace and date may submit');
  const added = await captureHomeWrite(page, () => dialog.getByRole('button', { name: '保存', exact: true }).click());
  await dialog.waitFor({ state: 'hidden', timeout: 5000 });
  assert.deepEqual(added, {
    op: 'batch', scope: 'project', project: EMPTY_WORKSPACE,
    items: [
      { text: '2026-12-06 空工作区待办一', due: '2026-12-04' },
      { text: '空工作区待办二', due: '2026-12-04' },
    ],
  }, 'one save must batch every trimmed line with the one selected date; a line-start date stays in the text');
  await page.waitForSelector('.fairy-toast[data-open]');
  assert.match(await page.locator('.fairy-toast').last().innerText(), /已添加 2 条待办/);

  // Judge the saved state, not just the request: the new rows must be rendered
  // under the selected workspace with the selected date.
  await page.waitForFunction((count) => document.querySelectorAll('.fairy-ag-row').length === count, BASE_VISIBLE + 2);
  // Header reports the two sources separately: project done/total, then reminders.
  assert.match(await page.locator('.fairy-ag-title').innerText(), /项目 0\/3 · 今天 2 条 · 逾期 2 条 · 提醒 6/,
    'header must count project rows and reminders apart');
  assert.equal(await page.locator('.fairy-ag-row.is-personal').count(), 4,
    'the batch must not leak into the personal reminders');
  const emptyGroup = page.locator('.fairy-ag-proj[data-project="' + EMPTY_WORKSPACE + '"]');
  assert.equal(await emptyGroup.count(), 1, 'the workspace that received the batch must own a block');
  assert.match(await emptyGroup.locator('.fairy-ag-projname').innerText(), new RegExp(EMPTY_WORKSPACE),
    'the block must name the workspace, not only its rows');
  const emptyRows = await emptyGroup.locator('.fairy-ag-row').evaluateAll((nodes) => nodes.map((node) => ({
    text: node.querySelector('.fairy-ag-text').textContent.trim(),
    done: node.classList.contains('is-done'),
  })));
  assert.deepEqual(emptyRows, [
    { text: '2026-12-06 空工作区待办一', done: false },
    { text: '空工作区待办二', done: false },
  ], 'saved rows must keep their workspace grouping and order');
  assert.deepEqual(await emptyGroup.locator('.fairy-ag-due').allInnerTexts(), ['12/04', '12/04'],
    'a saved due date must show on the row as its own chip');

  // A failed save keeps the whole multiline draft and the chosen date.
  failWrites.value = true;
  dialog = await openDialog(page, opener);
  await dialog.getByRole('textbox', { name: '待办内容', exact: true }).fill('失败时保留草稿一\n失败时保留草稿二');
  await dialog.getByLabel('截止日期', { exact: true }).fill('2026-12-05');
  await dialog.getByRole('button', { name: '项目待办', exact: true }).click();
  await dialog.getByRole('combobox', { name: '待办归属工作区' }).selectOption(EMPTY_WORKSPACE);
  await captureHomeWrite(page, () => dialog.getByRole('button', { name: '保存', exact: true }).click());
  const alert = dialog.getByRole('alert');
  await alert.waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await alert.innerText(), /待办保存失败，草稿已保留/);
  await page.waitForSelector('.fairy-toast[data-open]');
  assert.match(await page.locator('.fairy-toast').last().innerText(), /待办保存失败/);
  assert.equal(await dialog.getByRole('textbox', { name: '待办内容', exact: true }).inputValue(), '失败时保留草稿一\n失败时保留草稿二',
    'failed save must keep every line of the draft');
  assert.equal(await dialog.getByLabel('截止日期', { exact: true }).inputValue(), '2026-12-05',
    'failed save must keep the draft due date');
  assert.equal(await dialog.getByRole('combobox', { name: '待办归属工作区' }).inputValue(), EMPTY_WORKSPACE,
    'failed save must keep the selected workspace');
  assert.equal(await page.locator('.fairy-ag-row').count(), 7, 'a failed save must not change the list');
  assert.equal(await dialog.locator('.fairy-todo-submit').isDisabled(), false, 'the draft must be editable and resubmittable');
  failWrites.value = false;
  await assertEscapeClosesAndRestoresFocus(page, dialog, opener);
  results.writes.push({ added, failedDraft: 'kept' });
  return added;
}

async function verifyDeleteAndIntegrations(page, calendarRequests, feishuRequests) {
  // Personal reminders can be ticked locally; calendar-owned rows keep their
  // event on Feishu and therefore offer no delete, Fairy-owned ones do.
  const personalRows = page.locator('.fairy-ag-row.is-personal');
  assert.equal(await personalRows.locator('input[type="checkbox"]').count(), 4,
    'every visible personal reminder can be ticked locally');
  assert.equal(await personalRows.locator('.fairy-ag-del').count(), 2,
    'calendar-owned rows must not offer delete; the two Fairy-owned ones do');
  assert.match(await page.locator('.fairy-ag-row.is-personal').filter({ hasText: '提交移动端适配验收' })
    .locator('.fairy-ag-owned').innerText(), /日历/, 'imported rows carry a calendar badge');

  // Project rows keep both, and delete must still send the existing payload.
  const projectRow = page.locator('.fairy-ag-proj .fairy-ag-row')
    .filter({ hasText: '检查 360px 窄屏无横向溢出' });
  assert.equal(await projectRow.count(), 1, 'fixture project row must be on the page');
  const removed = await captureHomeWrite(page, () => projectRow.locator('.fairy-ag-del').click());
  assert.deepEqual(removed, { op: 'remove', scope: 'project', project: 'dsh-fairy-skin', id: 'project-open' },
    'project delete must send the existing remove payload');
  await waitForFilterCount(page, 6);
  assert.match(await page.locator('.fairy-ag-title').innerText(), /项目 0\/2 · 今天 2 条 · 逾期 2 条 · 提醒 6/,
    'header must drop the deleted project row and keep the reminder count');

  // 已完成 still filters; the only completed row is a calendar-owned reminder,
  // so it renders ticked, with no delete button to remove it from Fairy.
  await page.getByRole('button', { name: '已完成', exact: true }).click();
  await waitForFilterCount(page, 1);
  assert.equal(await page.locator('.fairy-ag-row .fairy-ag-del').count(), 0,
    'a completed calendar event must stay undeletable');
  await page.getByRole('button', { name: '全部', exact: true }).click();
  await waitForFilterCount(page, 6);
  // Day groups carry personal reminders only: today, tomorrow and the undated
  // row; the two past days stay folded inside 历史.
  assert.equal(await page.locator('.fairy-ag-day').count(), 3, 'personal days plus the undated block');

  const beforeCalendar = calendarRequests.length;
  // Sync actions live behind the collapsed 「飞书同步与日历」 summary, so the
  // page body stays about todos. Open it first, as a person would.
  await page.locator('.fairy-todos-syncbox > summary').click();
  // The label distinguishes the personal-calendar push from the calendar import.
  await page.getByRole('button', { name: /同步.*日历/ }).click();
  await page.waitForFunction(() => document.querySelector('.fairy-todos-syncstate')?.textContent.includes('日历已同步 1'));
  assert.equal(calendarRequests.length, beforeCalendar + 1, 'calendar sync must POST once');
  assert.equal(calendarRequests.at(-1).method, 'POST');

  const beforeFeishu = feishuRequests.length;
  await page.getByRole('button', { name: '同步项目表格', exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.fairy-todos-syncstate')]
    .some((node) => node.textContent.includes('已同步 2')));
  assert.equal(feishuRequests.length, beforeFeishu + 1, 'bitable sync must POST once');
  assert.equal(feishuRequests.at(-1).method, 'POST');
  assert.equal(await page.getByRole('link', { name: '日历文件', exact: true }).getAttribute('href'), '/fairy-skin/todos.ics',
    'ICS export link must remain available');
  results.integrations = {
    calendarPosts: calendarRequests.filter((request) => request.method === 'POST').length,
    feishuPosts: feishuRequests.filter((request) => request.method === 'POST').length,
    icsHref: '/fairy-skin/todos.ics',
  };
  results.writes.push({ removed });
}

try {
  for (const group of [
    { mobile: true, widths: widths.filter((width) => width <= 600) },
    { mobile: false, widths: widths.filter((width) => width > 600) },
  ]) {
    if (group.widths.length === 0) continue;
    const failWrites = { value: false };
    const calendarRequests = [];
    const feishuRequests = [];
    // Each context owns its own fixture: the 360px write flow must not leak
    // extra rows into the 393/412/600 geometry checks.
    const homeState = structuredClone(HOME_FIXTURE);
    const context = await browser.newContext({
      viewport: { width: group.widths[0], height: 900 }, isMobile: group.mobile, hasTouch: group.mobile,
      deviceScaleFactor: 2, locale: 'zh-CN', colorScheme: 'light',
    });
    await addAuthCookie(context, base, auth);
    await context.addInitScript(() => {
      try { localStorage.setItem('dsh-fairy-settings', JSON.stringify({ motion: 'low' })); } catch (error) { /* ignore */ }
    });
    await context.route('**/fairy-skin/feishu-calendar', (route) => {
      const request = route.request();
      calendarRequests.push({ method: request.method() });
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(request.method() === 'POST'
          ? { ok: true, total: 1, created: 1, updated: 0, removed: 0, at: '2026-11-30T03:15:00.000Z' }
          : { ok: true, authorized: true, reauthRequired: false }),
      });
    });
    await context.route('**/fairy-skin/feishu-sync', (route) => {
      feishuRequests.push({ method: route.request().method() });
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, total: 2, created: 1, updated: 1, removed: 0, deleted: 0, pulled: 1 }),
      });
    });
    await context.route('**/fairy-skin/feishu-oauth/start', (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'mocked regression' }),
    }));
    await context.route('**/fairy-skin/todos.ics', (route) => route.fulfill({
      status: 200, contentType: 'text/calendar', body: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n',
    }));
    await context.route('**/fairy-skin/home', (route) => {
      const request = route.request();
      if (request.method() === 'POST') {
        if (failWrites.value) {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false }) });
        }
        let body = null;
        try { body = request.postDataJSON(); } catch (error) { /* no body is a no-op */ }
        applyHomeOp(homeState, body);
      }
      homeState.updatedAt += 1;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(homeState) });
    });
    const page = await context.newPage();
    const errors = [];
    let currentWidth = group.widths[0];
    page.on('pageerror', (error) => { errors.push(error.message); console.error(`${currentWidth}px pageerror`, error.message); });
    page.on('console', (message) => { if (message.type() === 'error') console.error(`${currentWidth}px console`, message.text()); });

    try {
      await loadShell(page);
      if (process.env.HOME_SCROLL_ONLY === '1') {
        for (const width of group.widths) {
          currentWidth = width;
          await page.setViewportSize({ width, height: 900 });
          await page.waitForTimeout(450);
          await verifyHomeSessionScroll(page, width, group.mobile);
          await page.screenshot({ path: path.join(outDir, `home-sessions-${width}.png`), fullPage: true });
          results[width] = { errors: [...errors] };
          console.log('checked home session scroll', width, group.mobile ? 'touch' : 'pointer');
        }
        continue;
      }
      await verifyHomeEntries(page, currentWidth, group.mobile);
      await openTodosWithRetry(page);
      for (const width of group.widths) {
        currentWidth = width;
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(450);
        const pageGeometry = await page.evaluate(readPageGeometry);
        // Days, not projects: 11-24 / 11-29 / 11-30 / 12-01 plus the 未排期 block.
        assertPageGeometry(pageGeometry, width, group.mobile, { items: BASE_VISIBLE, groups: 3, projects: 1 });
        assert.deepEqual(errors, [], `${width}px must not raise page errors`);
        await page.screenshot({ path: path.join(outDir, `todos-${width}.png`), fullPage: true });

        const opener = page.locator('.fairy-ag-new');
        let dialog = await openDialog(page, opener);
        assert.equal(await dialog.getByRole('button', { name: '个人待办', exact: true }).getAttribute('aria-pressed'), 'true',
          `${width}px sidebar new-todo entry must default to personal scope`);
        assert.equal(await dialog.getByLabel('截止日期', { exact: true }).inputValue(), '',
          `${width}px sidebar entry must not preselect a due date`);
        await assertSingleForm(dialog);
        await verifyFocusTrap(page, dialog, opener);
        // R6: 3–8 rows grow with the pasted plan; one date applies to the batch.
        const editor = dialog.getByRole('textbox', { name: '待办内容', exact: true });
        await editor.fill('第一行\n第二行');
        assert.equal(await editor.getAttribute('rows'), '3', `${width}px a short draft keeps three rows`);
        assert.equal((await dialog.locator('.fairy-todo-count').innerText()).trim(), '2 条 · 6 字');
        await editor.fill(Array.from({ length: 10 }, (_, index) => `事项 ${index + 1}`).join('\n'));
        assert.equal(await editor.getAttribute('rows'), '8', `${width}px a long draft grows to at most eight rows`);
        await dialog.getByRole('button', { name: '今天', exact: true }).click();
        assert.equal(await dialog.getByLabel('截止日期', { exact: true }).inputValue(), TODAY);
        await dialog.getByRole('button', { name: '明天', exact: true }).click();
        assert.equal(await dialog.getByLabel('截止日期', { exact: true }).inputValue(), TOMORROW);
        await dialog.getByRole('button', { name: '无日期', exact: true }).click();
        assert.equal(await dialog.getByLabel('截止日期', { exact: true }).inputValue(), '');
        await editor.fill('');
        const personalGeometry = await page.evaluate(readDialogGeometry, 'personal');
        assertDialogGeometry(personalGeometry, width, group.mobile);
        await page.screenshot({ path: path.join(outDir, `todo-dialog-personal-${width}.png`) });
        await assertEscapeClosesAndRestoresFocus(page, dialog, opener);

        // The project block owns its own add entry; it must open the dialog in
        // project scope for that workspace instead of starting from personal.
        dialog = await openDialog(page, page.locator('.fairy-ag-proj .fairy-ag-addtodo').first());
        assert.equal(await dialog.getByRole('button', { name: '项目待办', exact: true }).getAttribute('aria-pressed'), 'true',
          `${width}px a project block entry must open in project scope`);
        const workspace = dialog.getByRole('combobox', { name: '待办归属工作区' });
        assert.equal(await workspace.inputValue(), 'dsh-fairy-skin', `${width}px project scope defaults to its own workspace`);
        assert.deepEqual(await workspace.locator('option').allTextContents(), WORKSPACE_OPTIONS,
          `${width}px project dialog must keep empty and completed workspaces selectable`);
        await workspace.selectOption(EMPTY_WORKSPACE);
        assert.equal((await dialog.locator('.fairy-todo-path').innerText()).trim(), '/home/ubuntu/dsh-work/workspace-empty',
          `${width}px selecting a workspace must show its path`);
        await dialog.getByRole('button', { name: '个人待办', exact: true }).click({ force: true });
        assert.equal(await dialog.getByRole('combobox', { name: '待办归属工作区' }).count(), 0,
          `${width}px switching back to personal must hide the workspace selector`);
        await dialog.getByRole('button', { name: '项目待办', exact: true }).click({ force: true });
        const projectGeometry = await page.evaluate(readDialogGeometry, 'project');
        assertDialogGeometry(projectGeometry, width, group.mobile);
        await page.screenshot({ path: path.join(outDir, `todo-dialog-project-${width}.png`) });
        await assertEscapeClosesAndRestoresFocus(page, dialog, opener);

        await verifyFilters(page);
        results[width] = { page: pageGeometry, dialogs: { personal: personalGeometry, project: projectGeometry }, errors: [...errors] };
        console.log('checked', width, group.mobile ? 'touch' : 'pointer');
      }
      if (group.mobile) {
        // Run the write path after all widths so the added workspace does not
        // change the base-state geometry assertions above.
        currentWidth = group.widths[0];
        await page.setViewportSize({ width: currentWidth, height: 900 });
        await page.waitForTimeout(350);
        await verifyWrites(page, failWrites);
        await verifyDeleteAndIntegrations(page, calendarRequests, feishuRequests);
        const finalGeometry = await page.evaluate(readPageGeometry);
        // The project row was deleted, so its card is gone: personal + the workspace
        // that received the batch remain.
        assertPageGeometry(finalGeometry, currentWidth, true, { items: 6, groups: 3, projects: 1 });
        assert.deepEqual(errors, [], `${currentWidth}px writes must not raise page errors`);
        await page.screenshot({ path: path.join(outDir, `todos-after-writes-${currentWidth}.png`), fullPage: true });
        results.writes.push({ finalGeometry });
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  fs.writeFileSync(path.join(outDir, 'measure.json'), JSON.stringify(results, null, 2));
}
console.log('written', path.join(outDir, 'measure.json'));
