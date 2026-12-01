// Live DOM regressions for menu anchoring and composer send visibility.
//
//   node tools/test-menu-position.mjs
//
// Env: BASE_URL (default http://127.0.0.1:3080),
//      TOKEN (default: contents of ~/.dsh-app-remote/web.token),
//      CHROME_PATH (default /opt/google/chrome/chrome).
// Uses disposable browser contexts only; no Host/profile state is changed.
import assert from 'node:assert/strict';
import { addAuthCookie, authenticate, browserConfig, launchBrowser } from './support/browser.mjs';

const { base, token, tokenFile } = browserConfig();
if (!token) throw new Error(`no token: set TOKEN or provide ${tokenFile}`);

const auth = await authenticate(base, token);
assert.equal(auth.status, 303, 'token auth must return a cookie');
assert.ok(auth.cookie, 'token auth must set a cookie');

const browser = await launchBrowser();
const checks = [];
async function contextFor(viewport, { mobile = false, touch = false, noAnchor = false } = {}) {
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: touch, locale: 'zh-CN', colorScheme: 'light',
  });
  await addAuthCookie(context, base, auth);
  await context.addInitScript((forceNoAnchor) => {
    try { localStorage.setItem('dsh-fairy-settings', JSON.stringify({ motion: 'low' })); } catch (error) { /* ignore */ }
    if (forceNoAnchor) {
      const supports = CSS.supports.bind(CSS);
      CSS.supports = (property, value) => String(property).includes('anchor-name') ? false : supports(property, value);
    }
  }, noAnchor);
  return context;
}
async function ready(page) {
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('[data-composer-card]', { state: 'visible', timeout: 60000 });
  await page.waitForTimeout(2200);
}
async function openSession(page) {
  await page.evaluate(() => {
    const toggle = [...document.querySelectorAll('button[aria-label="打开侧边栏"]')].find((node) => node.getBoundingClientRect().width);
    if (toggle) toggle.click();
  });
  await page.waitForSelector('[data-row-key^="session:"]', { state: 'visible', timeout: 60000 });
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('[data-row-key^="session:"]')]
      .find((node) => node.getBoundingClientRect().height > 0 && node.getAttribute('aria-selected') !== 'true');
    if (row) row.click();
  });
  await page.waitForSelector('.EvIC1a_column[data-fairy-chat-column]', { state: 'visible', timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(2200);
}
async function openHero(page) {
  const create = page.getByRole('button', { name: '新建会话' }).first();
  if (await create.count()) await create.click().catch(() => {});
  await page.waitForTimeout(1200);
}

try {
  // 0. Width grips belong only to the active visible column and stay in the gutter.
  {
    const context = await contextFor({ width: 1440, height: 900 });
    const page = await context.newPage();
    await ready(page);
    await openSession(page);
    await page.evaluate(() => {
      const active = document.querySelector('.EvIC1a_column[data-fairy-chat-column]');
      if (!active) throw new Error('active width column missing');
      const stale = document.createElement('div');
      stale.className = 'EvIC1a_column fairy-test-stale-column';
      stale.style.cssText = 'position:absolute;left:-9999px;top:0;width:100px;height:10px;';
      stale.innerHTML = '<div class="fairy-chat-resizer fairy-chat-resizer-left"></div><div class="fairy-chat-resizer fairy-chat-resizer-right"></div>';
      active.before(stale);
    });
    await page.waitForTimeout(1800);
    const widthState = await page.evaluate(() => {
      const marked = [...document.querySelectorAll('.EvIC1a_column[data-fairy-chat-column]')];
      const col = marked[0];
      const cr = col.getBoundingClientRect();
      const left = col.querySelector('.fairy-chat-resizer-left').getBoundingClientRect();
      const right = col.querySelector('.fairy-chat-resizer-right').getBoundingClientRect();
      return {
        marked: marked.length,
        position: getComputedStyle(col).position,
        leftOutside: left.right <= cr.left + 0.5,
        rightOutside: right.left >= cr.right - 0.5,
        staleGrips: document.querySelector('.fairy-test-stale-column')?.querySelectorAll('.fairy-chat-resizer').length,
      };
    });
    assert.equal(widthState.marked, 1, 'exactly one active width column');
    assert.equal(widthState.position, 'relative');
    assert.equal(widthState.leftOutside, true, 'left grip must stay outside selectable text');
    assert.equal(widthState.rightOutside, true, 'right grip must stay outside selectable text');
    assert.equal(widthState.staleGrips, 0, 'stale column grips must be removed');
    checks.push('desktop width grips: active column + gutter geometry + stale cleanup');
    await context.close();
  }

  // 1. Both anchor engines: first open is attached, late growth stays attached,
  // and a later unrelated body portal never inherits the last Fairy chip.
  for (const noAnchor of [false, true]) {
    const label = noAnchor ? 'no-anchor' : 'css-anchor';
    const context = await contextFor({ width: 393, height: 852 }, { mobile: true, touch: true, noAnchor });
    const page = await context.newPage();
    await ready(page);
    await openSession(page);
    await page.locator('.fairy-mchip').nth(2).evaluate((node) => node.click());
    await page.waitForSelector('[role="menu"][style*="position-anchor"]', { state: 'visible', timeout: 10000 });
    const readGap = () => page.evaluate(() => {
      const chip = [...document.querySelectorAll('.fairy-mchip')].find((node) => /权限|access/i.test(node.textContent))
        || document.querySelectorAll('.fairy-mchip')[2];
      const menu = [...document.querySelectorAll('[role="menu"][style*="position-anchor"]')]
        .filter((node) => node.getBoundingClientRect().width).at(-1);
      if (!chip || !menu) return null;
      return Math.round(chip.getBoundingClientRect().top - menu.getBoundingClientRect().bottom);
    });
    const before = await readGap();
    assert.ok(before !== null && Math.abs(before) <= 12, `first menu open must touch chip, gap=${before}`);
    await page.evaluate(() => {
      const menu = [...document.querySelectorAll('[role="menu"][style*="position-anchor"]')]
        .filter((node) => node.getBoundingClientRect().width).at(-1);
      const late = document.createElement('div');
      late.style.height = '180px';
      late.textContent = 'late async content';
      menu.appendChild(late);
    });
    await page.waitForTimeout(350);
    const after = await readGap();
    assert.ok(after !== null && Math.abs(after - before) <= 2, `late growth must preserve gap ${before} -> ${after}`);

    // 2. A later unrelated body portal must not inherit the last Fairy chip.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    const untouched = await page.evaluate(() => {
      const portal = document.createElement('div');
      portal.className = '_portal_70kcw_43';
      portal.setAttribute('role', 'menu');
      portal.style.cssText = 'position:fixed;top:321px;left:123px;width:100px;height:80px;';
      document.body.appendChild(portal);
      return portal.outerHTML;
    });
    await page.waitForTimeout(350);
    const later = await page.evaluate(() => {
      const portal = [...document.querySelectorAll('[role="menu"][style*="position-anchor"]')].at(-1);
      return { top: portal.style.top, left: portal.style.left, width: portal.style.width, height: portal.style.height };
    });
    assert.deepEqual(later, { top: '321px', left: '123px', width: '100px', height: '80px' }, 'unrelated portal must keep its own coordinates');
    assert.match(untouched, /top:\s*321px/);
    checks.push(`${label} permission first open + late growth + unrelated portal isolation`);
    await context.close();

    const heroContext = await contextFor({ width: 393, height: 852 }, { mobile: true, touch: true, noAnchor });
    const heroPage = await heroContext.newPage();
    await ready(heroPage);
    await openHero(heroPage);
    for (const [index, name] of [[0, 'workspace'], [1, 'preset']]) {
      await heroPage.locator('.fairy-mchip').nth(index).evaluate((node) => node.click());
      await heroPage.waitForSelector('[role="menu"][style*="position-anchor"]', { state: 'visible', timeout: 10000 });
      const gap = await heroPage.evaluate((chipIndex) => {
        const chip = document.querySelectorAll('.fairy-mchip')[chipIndex];
        const menu = [...document.querySelectorAll('[role="menu"][style*="position-anchor"]')]
          .filter((node) => node.getBoundingClientRect().width).at(-1);
        return Math.round(chip.getBoundingClientRect().top - menu.getBoundingClientRect().bottom);
      }, index);
      assert.ok(Math.abs(gap) <= 12, `${label} ${name} first open must touch chip, gap=${gap}`);
      await heroPage.keyboard.press('Escape');
      await heroPage.waitForTimeout(250);
    }
    checks.push(`${label} workspace + preset first open`);
    await heroContext.close();
  }

  // 3. React-style primary replacement: CSS mode marker must restyle the new node.
  for (const scenario of [
    { name: 'desktop', viewport: { width: 1440, height: 900 }, touch: false, compact: false, mode: 'native' },
    { name: 'wide-tablet', viewport: { width: 834, height: 1112 }, touch: true, compact: false, mode: 'fairy' },
    { name: 'compact-tablet', viewport: { width: 834, height: 1112 }, touch: true, compact: true, mode: 'native' },
  ]) {
    const context = await contextFor(scenario.viewport, { mobile: scenario.viewport.width <= 600, touch: scenario.touch });
    const page = await context.newPage();
    await ready(page);
    if (scenario.compact) {
      await page.evaluate(() => { const main = document.querySelector('.pI_x6G_mainPanel'); if (main) main.style.width = '600px'; });
      await page.waitForTimeout(600);
    }
    const state = await page.evaluate(() => {
      const card = document.querySelector('[data-composer-card]');
      const old = card && card.querySelector('.uV2eYG_primary');
      if (!card || !old) throw new Error('composer primary missing before replacement');
      const fresh = old.cloneNode(true);
      fresh.removeAttribute('data-fairy-send');
      old.replaceWith(fresh);
      const native = card.querySelector('.uV2eYG_primary');
      const proxy = card.querySelector('.fairy-send');
      const nr = native.getBoundingClientRect();
      const cr = card.getBoundingClientRect();
      const wing = card.querySelector('.fairy-wing-r');
      const wr = wing && wing.getClientRects().length ? wing.getBoundingClientRect() : null;
      return {
        mode: card.getAttribute('data-fairy-send-mode'),
        nativeDisplay: getComputedStyle(native).display,
        nativeInline: native.style.display,
        nativeRightGap: Math.round(cr.right - nr.right),
        centerRightGap: wr ? Math.round(wr.left - nr.right) : null,
        nativeBottomGap: Math.round(cr.bottom - nr.bottom),
        proxyDisplay: getComputedStyle(proxy).display,
      };
    });
    assert.equal(state.mode, scenario.mode);
    assert.equal(state.nativeInline, '', `${scenario.name}: replacement must not carry inline display`);
    if (scenario.mode === 'fairy') {
      assert.equal(state.nativeDisplay, 'none');
      assert.notEqual(state.proxyDisplay, 'none');
    } else {
      assert.notEqual(state.nativeDisplay, 'none');
      assert.equal(state.proxyDisplay, 'none');
      if (scenario.name === 'desktop') {
        assert.ok(state.centerRightGap !== null && state.centerRightGap <= 14, `${scenario.name}: native send must sit at center column right edge, gap=${state.centerRightGap}`);
      } else {
        assert.ok(state.nativeRightGap <= 14, `${scenario.name}: native send must stay at card right edge, gap=${state.nativeRightGap}`);
      }
      assert.ok(state.nativeBottomGap <= 16, `${scenario.name}: native send must stay at bottom edge, gap=${state.nativeBottomGap}`);
    }
    checks.push(`${scenario.name} primary replacement`);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
