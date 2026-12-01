// Live responsive regression for the Fairy todo page and shared add dialog.
//
//   node tools/test-todos-mobile.mjs [outDir]
//
// Env: BASE_URL (default http://127.0.0.1:3080),
//      TOKEN (default: contents of ~/.dsh-app-remote/web.token),
//      CHROME_PATH (default /opt/google/chrome/chrome),
//      WIDTHS (default 360,393,412,600,900,1440).
//      HOME_SCROLL_ONLY=1 stops after the home session-list scroll checks.
// Uses disposable browser contexts. Every /fairy-skin/home write and Feishu
// request is fulfilled by a route mock; this test never changes host data.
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
const HOME_FIXTURE = {
  ok: true,
  today: '2026-11-30',
  todos: {
    personal: [
      { id: 'personal-open', text: '提交移动端适配验收', done: false, due: '2026-11-30', createdAt: 1 },
      { id: 'personal-done', text: '整理回归截图', done: true, due: '', createdAt: 2 },
    ],
    projects: {
      'dsh-fairy-skin': [
        { id: 'project-open', text: '检查 360px 窄屏无横向溢出', done: false, due: '2026-12-01', createdAt: 3 },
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
  progress: { percent: 40, todosDone: 1, todosTotal: 3, sessions: 1 },
};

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
  const page = document.querySelector('.fairy-todos-page');
  const controls = [...document.querySelectorAll('.fairy-todos-page button, .fairy-todos-page a[href], .fairy-todos-page select, .fairy-todos-page input:not([type="checkbox"])')]
    .filter(visibleRect).map(rect);
  const filters = document.querySelector('.fairy-todos-filters');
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
    head: rect(document.querySelector('.fairy-todos-head')),
    newTodo: rect(document.querySelector('.fairy-todos-new')),
    filters: rect(filters),
    filterButtons: [...(filters?.querySelectorAll('button') || [])].map(rect),
    // Sync actions moved into the collapsed 同步与日历 panel; they stay in the
    // DOM so the page header is about todos, not integrations.
    integrations: [...document.querySelectorAll('.fairy-todos-syncbox .fairy-todos-sync')].map(rect),
    integrationStates: [...document.querySelectorAll('.fairy-todos-syncstate')].map((node) => node.textContent.trim()),
    groups: [...document.querySelectorAll('.fairy-todos-group')].map(rect),
    groupAdds: [...document.querySelectorAll('.fairy-todos-groupadd')].map(rect),
    projectOpen: rect(document.querySelector('.fairy-todos-open')),
    items: [...document.querySelectorAll('.fairy-todos-item')].map(rect),
    deletes: [...document.querySelectorAll('.fairy-todos-del')].map(rect),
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
    tabs: [...(dialog?.querySelectorAll('[role="tab"]') || [])].map(rect),
    scope: [...(dialog?.querySelectorAll('.fairy-todo-scope button') || [])].map(rect),
    workspace: rect(dialog?.querySelector('select[aria-label="待办归属工作区"]')),
    editor: rect(dialog?.querySelector(mode === 'batch' ? 'textarea' : 'input[aria-label="待办内容"]')),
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

async function openTodos(page) {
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
    await page.waitForSelector('.fairy-todos-page', { state: 'visible', timeout: 60000 });
    await page.waitForFunction(() => {
      const page = document.querySelector('.fairy-todos-page');
      return page && !/加载中/.test(page.textContent)
        && document.querySelectorAll('.fairy-todos-item').length === 3
        && getComputedStyle(page).boxSizing === 'border-box';
    }, null, { timeout: 60000 });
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
  assert.equal(await opener.evaluate((node) => node === document.activeElement), true,
    'Escape must restore focus to the add entry that opened the dialog');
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

function assertInside(container, node, label, tolerance = 1) {
  assert.ok(node, `${label} must exist`);
  assert.ok(node.x >= container.x - tolerance && node.right <= container.right + tolerance,
    `${label} must stay inside the horizontal gutter (${node.x}..${node.right} vs ${container.x}..${container.right})`);
}

function assertPageGeometry(geometry, width, mobile) {
  assert.equal(geometry.document.scrollWidth <= geometry.document.clientWidth + 1, true,
    `${width}px document must not overflow horizontally`);
  assert.ok(geometry.page, `${width}px todo page must mount`);
  assert.ok(geometry.page.x >= -1 && geometry.page.right <= width + 1,
    `${width}px page must stay inside the viewport (${geometry.page.x}..${geometry.page.right})`);
  assert.ok(geometry.pageScroll.scrollWidth <= geometry.pageScroll.clientWidth + 1,
    `${width}px page must not overflow horizontally`);
  assert.equal(geometry.items.length, 3, `${width}px fixture must render three todo rows`);
  assert.equal(geometry.groups.length, 2, `${width}px empty workspaces must not render todo groups`);
  // Four now: calendar push, calendar import, .ics export, Bitable push.
  assert.equal(geometry.integrations.length, 4, `${width}px must expose both calendar actions, ics and bitable`);
  assert.equal(geometry.filterButtons.length, 4, `${width}px must retain all four filters`);
  for (const node of geometry.controls) {
    assertInside(geometry.page, node, `${width}px page control ${node.tag}`);
    if (mobile) assert.ok(node.w >= 44 && node.h >= 44,
      `${width}px page control ${node.tag} touch target must be at least 44px (${node.w}x${node.h})`);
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
  assert.equal(after.headerY, before.headerY, `${width}px scrolling rows must not move the panel header`);
}

async function verifyHomeEntries(page, width, touch) {
  await verifyHomeSessionScroll(page, width, touch);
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
  await assertEscapeClosesAndRestoresFocus(page, projectDialog, project);
  results.homeEntries.push({ width, personal: 'personal', project: 'dsh-fairy-skin', emptyWorkspace: EMPTY_WORKSPACE });
}

async function waitForFilterCount(page, count) {
  await page.waitForFunction((expected) => document.querySelectorAll('.fairy-todos-item').length === expected, count);
}

async function verifyFilters(page) {
  const cases = [['全部', 3], ['未完成', 2], ['已完成', 1], ['今日', 1], ['全部', 3]];
  for (const [name, count] of cases) {
    const button = page.getByRole('button', { name, exact: true });
    await button.click();
    await waitForFilterCount(page, count);
    assert.equal(await button.getAttribute('aria-pressed'), 'true', `${name} filter state must be exposed to assistive tech`);
  }
  await page.getByRole('button', { name: '今日', exact: true }).click();
  await waitForFilterCount(page, 1);
  assert.match(await page.locator('.fairy-todos-item').innerText(), /提交移动端适配验收/);
  await page.getByRole('button', { name: '全部', exact: true }).click();
  await waitForFilterCount(page, 3);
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

function assertParseableDate(value) {
  assert.match(value, /^\d{4}-\d{2}-\d{2}$/, 'every imported item must have a normalized ISO date');
  assert.ok(Number.isFinite(Date.parse(value + 'T12:00:00')), `date must be parseable: ${value}`);
}

async function verifyWrites(page, failWrites) {
  const opener = page.locator('.fairy-todos-new');
  let dialog = await openDialog(page, opener);
  await dialog.getByRole('button', { name: '项目待办', exact: true }).click();
  await dialog.getByRole('combobox', { name: '待办归属工作区' }).selectOption(EMPTY_WORKSPACE);
  await dialog.getByRole('textbox', { name: '待办内容', exact: true }).fill('空工作区待办');
  await dialog.getByLabel('截止日期', { exact: true }).fill('2026-12-04');
  const added = await captureHomeWrite(page, () => dialog.getByRole('button', { name: '添加待办', exact: true }).click());
  await dialog.waitFor({ state: 'hidden', timeout: 5000 });
  assert.deepEqual(added, {
    op: 'add', scope: 'project', project: EMPTY_WORKSPACE, text: '空工作区待办', due: '2026-12-04',
  }, 'single save must send the selected scope, workspace and due date');

  failWrites.value = true;
  dialog = await openDialog(page, opener);
  await dialog.getByRole('textbox', { name: '待办内容', exact: true }).fill('失败时保留草稿');
  await dialog.getByLabel('截止日期', { exact: true }).fill('2026-12-05');
  await captureHomeWrite(page, () => dialog.getByRole('button', { name: '添加待办', exact: true }).click());
  const alert = dialog.getByRole('alert');
  await alert.waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await alert.innerText(), /待办保存失败，草稿已保留/);
  await page.waitForSelector('.fairy-toast[data-open]');
  assert.match(await page.locator('.fairy-toast').last().innerText(), /待办保存失败/);
  assert.equal(await dialog.getByRole('textbox', { name: '待办内容', exact: true }).inputValue(), '失败时保留草稿',
    'failed save must keep the draft text');
  assert.equal(await dialog.getByLabel('截止日期', { exact: true }).inputValue(), '2026-12-05',
    'failed save must keep the draft due date');
  failWrites.value = false;
  await assertEscapeClosesAndRestoresFocus(page, dialog, opener);

  dialog = await openDialog(page, opener);
  await dialog.getByRole('tab', { name: '批量导入', exact: true }).click();
  await dialog.getByRole('button', { name: '项目待办', exact: true }).click();
  await dialog.getByRole('combobox', { name: '待办归属工作区' }).selectOption(EMPTY_WORKSPACE);
  await dialog.getByLabel('截止日期', { exact: true }).fill('2026-12-08');
  await dialog.getByRole('textbox', { name: '批量待办，每行一个节点', exact: true })
    .fill('2026-12-06 带日期\n12/7 简写日期\n无日期事项');
  const batch = await captureHomeWrite(page, () => dialog.getByRole('button', { name: '导入待办', exact: true }).click());
  await dialog.waitFor({ state: 'hidden', timeout: 5000 });
  assert.equal(batch.op, 'batch');
  assert.equal(batch.scope, 'project');
  assert.equal(batch.project, EMPTY_WORKSPACE);
  assert.equal(batch.items.length, 3);
  for (const item of batch.items) assertParseableDate(item.due);
  assert.deepEqual(batch.items, [
    { text: '带日期', due: '2026-12-06' },
    { text: '简写日期', due: '2026-12-07' },
    { text: '无日期事项', due: '2026-12-08' },
  ], 'batch rows must use row dates first and the dialog date as fallback');
  results.writes.push({ width: 360, single: added, batch });
}

async function verifyDeleteAndIntegrations(page, calendarRequests, feishuRequests) {
  const removed = await captureHomeWrite(page, () => page.getByRole('button', { name: '删除待办', exact: true }).first().click());
  assert.deepEqual(removed, { op: 'remove', scope: 'personal', project: '', id: 'personal-open' },
    'delete regression must send the existing remove payload');
  await waitForFilterCount(page, 3);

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
        body: JSON.stringify({ ok: true, total: 2, created: 1, updated: 1, deleted: 0, pulled: 1 }),
      });
    });
    await context.route('**/fairy-skin/feishu-oauth/start', (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'mocked regression' }),
    }));
    await context.route('**/fairy-skin/todos.ics', (route) => route.fulfill({
      status: 200, contentType: 'text/calendar', body: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n',
    }));
    await context.route('**/fairy-skin/home', (route) => {
      if (route.request().method() === 'POST' && failWrites.value) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(HOME_FIXTURE) });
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
        assertPageGeometry(pageGeometry, width, group.mobile);
        assert.deepEqual(errors, [], `${width}px must not raise page errors`);
        await page.screenshot({ path: path.join(outDir, `todos-${width}.png`), fullPage: true });

        const opener = page.locator('.fairy-todos-new');
        let dialog = await openDialog(page, opener);
        assert.equal(await dialog.getByRole('button', { name: '个人待办', exact: true }).getAttribute('aria-pressed'), 'true',
          `${width}px sidebar new-todo entry must default to personal scope`);
        const single = await page.evaluate(readDialogGeometry, 'single');
        assertDialogGeometry(single, width, group.mobile);
        await page.screenshot({ path: path.join(outDir, `todo-dialog-single-${width}.png`) });
        await assertEscapeClosesAndRestoresFocus(page, dialog, opener);

        dialog = await openDialog(page, opener);
        await dialog.getByRole('button', { name: '项目待办', exact: true }).click();
        const workspace = dialog.getByRole('combobox', { name: '待办归属工作区' });
        assert.deepEqual(await workspace.locator('option').allTextContents(), WORKSPACE_OPTIONS,
          `${width}px project dialog must keep empty and completed workspaces selectable`);
        const project = await page.evaluate(readDialogGeometry, 'project');
        assertDialogGeometry(project, width, group.mobile);
        await page.screenshot({ path: path.join(outDir, `todo-dialog-project-${width}.png`) });
        await assertEscapeClosesAndRestoresFocus(page, dialog, opener);

        dialog = await openDialog(page, opener);
        await dialog.getByRole('tab', { name: '批量导入', exact: true }).click();
        assert.equal(await dialog.getByRole('tab', { name: '批量导入', exact: true }).getAttribute('aria-selected'), 'true',
          `${width}px batch tab must expose its selected state`);
        const batch = await page.evaluate(readDialogGeometry, 'batch');
        assertDialogGeometry(batch, width, group.mobile);
        await page.screenshot({ path: path.join(outDir, `todo-dialog-batch-${width}.png`) });
        await assertEscapeClosesAndRestoresFocus(page, dialog, opener);

        await verifyFilters(page);
        if (width === 360) {
          await verifyWrites(page, failWrites);
          await verifyDeleteAndIntegrations(page, calendarRequests, feishuRequests);
        }
        results[width] = { page: pageGeometry, dialogs: { single, project, batch }, errors: [...errors] };
        console.log('checked', width, group.mobile ? 'touch' : 'pointer');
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
