// Live regression for the conversation header's four right-side controls.
//
//   node tools/test-header-mobile.mjs [outDir]
//
// Env: BASE_URL (default http://127.0.0.1:3080),
//      TOKEN (default: contents of ~/.dsh-app-remote/web.token),
//      CHROME_PATH (default /opt/google/chrome/chrome),
//      WIDTHS (default 360,393,412,600,900,1440).
// Uses disposable browser contexts and opens an existing session read-only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addAuthCookie, authenticate, browserConfig, launchBrowser } from './support/browser.mjs';
import { hostSelector } from '../lib/shared/host-classes.js';

const outDir = process.argv[2] || '.tmp/header-mobile';
const widths = process.env.WIDTHS ? process.env.WIDTHS.split(',').map(Number) : [360, 393, 412, 600, 900, 1440];
const { base, token, tokenFile } = browserConfig();
if (!token) throw new Error(`no token: set TOKEN or provide ${tokenFile}`);
const auth = await authenticate(base, token);
assert.equal(auth.status, 303, 'token auth must return a cookie');
assert.ok(auth.cookie, 'token auth must set a cookie');
fs.mkdirSync(outDir, { recursive: true });

const browser = await launchBrowser();
const results = {};
const TARGETS = [
  ['sessionPanel', '[data-session-panel-toggle]'],
  ['bottomPanel', '[data-dsh-bottom-toggle]'],
  ['more', `[aria-label="更多操作"], ${hostSelector('an3WzG_headerMenuButton')}`],
  ['rightSidebar', '[data-sidebar-right-expand]'],
];
const HEADER = hostSelector('an3WzG_header');
const HEADER_UTILITIES = hostSelector('an3WzG_headerUtilities');
const TITLE_ROW = hostSelector('an3WzG_titleRow');
const TITLE_CLUSTER = hostSelector('an3WzG_titleCluster');

// One row of four 28px controls, inside the header, never fixed. Shared by the
// window-width sweep and the forced-compact check so both keep one contract.
function assertControlRow(geometry, label) {
  assert.ok(geometry, `${label} header must mount`);
  assert.equal(geometry.surface, 'active', `${label} must measure an active conversation`);
  assert.equal(geometry.row.wrap, 'nowrap', `${label} title row must not wrap`);
  assert.equal(geometry.utilities.wrap, 'nowrap', `${label} utilities must not wrap`);
  assert.ok(geometry.utilityOverflow <= 1, `${label} utilities must not overflow`);
  for (const [key] of TARGETS) {
    const button = geometry.buttons[key];
    assert.ok(button, `${label} ${key} must exist`);
    assert.ok(button.w >= 28 && button.h >= 28, `${label} ${key} must keep its 28px hit box`);
    assert.ok(button.x >= geometry.header.x - 1 && button.right <= geometry.header.right + 1, `${label} ${key} must stay inside the header`);
    assert.notEqual(button.position, 'fixed', `${label} ${key} must remain in the active header flex flow`);
  }
  const ordered = TARGETS.map(([key]) => geometry.buttons[key]);
  for (let index = 0; index < ordered.length; index += 1) {
    const button = ordered[index];
    assert.ok(Math.abs(button.y - ordered[0].y) <= 1, `${label} all four controls must share one row`);
    if (index > 0) assert.ok(button.x >= ordered[index - 1].right + 4, `${label} controls must not overlap`);
  }
  assert.ok(geometry.title.right - 20 <= ordered[0].x + 1, `${label} title content must not overlap the controls`);
}

async function openSession(page) {
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-fairy-skin') === 'on', null, { timeout: 60000 });
  await page.waitForSelector('button', { state: 'attached', timeout: 60000 });
  await page.waitForTimeout(1600);
  const hasVisibleRows = () => page.evaluate(() => [...document.querySelectorAll('[data-row-key^="session:"]')]
    .some((node) => node.getBoundingClientRect().height > 0 && node.getBoundingClientRect().width > 0));
  if (!await hasVisibleRows()) {
    const opener = page.locator(`[data-sidebar-opener], ${hostSelector('wtg9ga_toggle')}`).first();
    if (await opener.count() && await opener.isVisible()) await opener.click();
    await page.waitForTimeout(300);
  }
  await page.waitForFunction(() => [...document.querySelectorAll('[data-row-key^="session:"]')]
    .some((node) => node.getBoundingClientRect().height > 0 && node.getBoundingClientRect().width > 0), null, { timeout: 60000 });
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-row-key^="session:"]')]
      .filter((node) => node.getBoundingClientRect().height > 0 && node.getBoundingClientRect().width > 0);
    const row = rows.find((node) => node.textContent.includes('进行移动端适配'))
      || rows.find((node) => node.getAttribute('aria-selected') !== 'true')
      || rows[0];
    if (!row) throw new Error('no session row found');
    row.click();
  });
  await page.waitForFunction((headerSelector) => {
    const header = [...document.querySelectorAll(headerSelector)]
      .find((node) => node.getBoundingClientRect().width > 0);
    return header
      && document.documentElement.getAttribute('data-fairy-surface') === 'active'
      && [...header.querySelectorAll('[class*="headerUtilities"]')].some((node) => node.getBoundingClientRect().width > 0);
  }, HEADER, { timeout: 60000 });
  await page.waitForTimeout(1800);
}

async function openSessionWithRetry(page) {
  try {
    await openSession(page);
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    console.warn('app shell was slow to mount; retrying once');
    await page.waitForTimeout(1500);
    await openSession(page);
  }
}

function readHeader({ targets, forceCompact = false, headerSelector, titleRowSelector, titleClusterSelector }) {
  // `forceCompact` flips the column attribute and measures in the same task, so
  // no heartbeat can recompute it between the write and the read.
  const root = document.documentElement;
  const hadCompact = root.hasAttribute('data-fairy-compact');
  if (forceCompact) root.setAttribute('data-fairy-compact', '');
  const header = [...document.querySelectorAll(headerSelector)]
    .find((node) => node.getBoundingClientRect().width > 0);
  if (!header) return null;
  const rect = (node) => {
    if (!node) return null;
    const r = node.getBoundingClientRect();
    const s = getComputedStyle(node);
    return {
      x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
      right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1),
      display: s.display, position: s.position, wrap: s.flexWrap, gap: s.gap,
    };
  };
  const row = header.querySelector(titleRowSelector);
  const utilities = header.querySelector('[class*="headerUtilities"]');
  const title = header.querySelector(titleClusterSelector);
  const buttons = Object.fromEntries(targets.map(([key, selector]) => [key, rect(header.querySelector(selector))]));
  const out = {
    viewport: { w: innerWidth, h: innerHeight },
    surface: document.documentElement.getAttribute('data-fairy-surface'),
    header: rect(header), row: rect(row), utilities: rect(utilities), title: rect(title), buttons,
    utilityOverflow: utilities ? utilities.scrollWidth - utilities.clientWidth : null,
    compact: root.hasAttribute('data-fairy-compact'),
  };
  if (forceCompact && !hadCompact) root.removeAttribute('data-fairy-compact');
  return out;
}

try {
  for (const group of [
    { mobile: true, widths: widths.filter((width) => width <= 600) },
    { mobile: false, widths: widths.filter((width) => width > 600) },
  ]) {
    if (group.widths.length === 0) continue;
    const context = await browser.newContext({
      viewport: { width: group.widths[0], height: 900 }, isMobile: group.mobile, hasTouch: group.mobile,
      deviceScaleFactor: 2, locale: 'zh-CN', colorScheme: 'light',
    });
    await addAuthCookie(context, base, auth);
    await context.addInitScript(() => {
      try { localStorage.setItem('dsh-fairy-settings', JSON.stringify({ motion: 'low' })); } catch (error) { /* ignore */ }
    });
    const page = await context.newPage();
    await openSessionWithRetry(page);
    for (const width of group.widths) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(350);
      const geometry = await page.evaluate(readHeader, { targets: TARGETS, headerSelector: HEADER, titleRowSelector: TITLE_ROW, titleClusterSelector: TITLE_CLUSTER });
      assertControlRow(geometry, `${width}px`);
      const header = page.locator(HEADER).filter({ visible: true }).first();
      await header.screenshot({ path: path.join(outDir, `header-${width}.png`) });
      results[width] = geometry;
      console.log('checked', width);
    }
    // A wide window with a narrow chat column is the case the old build-time CSS
    // duplication used to serve: the compact composition must keep the same row.
    // Desktop context only, so the check runs once per run.
    for (const width of group.mobile ? [] : [900, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(300);
      const compact = await page.evaluate(readHeader, { targets: TARGETS, forceCompact: true, headerSelector: HEADER, titleRowSelector: TITLE_ROW, titleClusterSelector: TITLE_CLUSTER });
      assert.equal(compact.compact, true, `${width}px forced compact must take effect`);
      assertControlRow(compact, `${width}px compact`);
      results[`${width}-compact`] = compact;
      console.log('checked', width, 'compact');
    }
    if (group.mobile) {
      await page.evaluate(() => {
        const button = [...document.querySelectorAll('button')]
          .find((node) => (node.getAttribute('aria-label') || '').includes('新建会话') || node.textContent.trim() === '新建会话');
        if (!button) throw new Error('new-session button not found');
        button.click();
      });
      await page.waitForFunction(() => document.documentElement.getAttribute('data-fairy-surface') === 'hero', null, { timeout: 30000 });
      await page.waitForSelector('[data-sidebar-right-expand]', { state: 'attached', timeout: 10000 });
      await page.waitForTimeout(500);
      const hero = await page.evaluate(() => {
        const read = (selector) => {
          const node = document.querySelector(selector);
          if (!node) return null;
          const style = getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          return { position: style.position, top: parseFloat(style.top), x: rect.x, y: rect.y, w: rect.width, h: rect.height };
        };
        return { bottom: read('[data-dsh-bottom-toggle]'), right: read('[data-sidebar-right-expand]') };
      });
      if (hero.bottom) assert.equal(hero.bottom.position, 'fixed', 'hero bottom toggle keeps its fixed top-band alignment');
      assert.equal(hero.right.position, 'fixed', 'hero right toggle keeps its fixed top-band alignment');
      assert.ok(Math.abs(hero.right.top - 28) <= 1, 'hero right toggle keeps the 28px center line');
      if (hero.bottom) assert.ok(Math.abs(hero.bottom.top - 28) <= 1, 'hero bottom toggle keeps the 28px center line');
      results.hero = hero;
      console.log('checked hero');
    }
    await context.close();
  }
} finally {
  await browser.close();
  fs.writeFileSync(path.join(outDir, 'measure.json'), JSON.stringify(results, null, 2));
}
console.log('written', path.join(outDir, 'measure.json'));
