// Live DOM regressions for menu anchoring and composer send visibility.
//
//   node tools/test-menu-position.mjs
//
// Env: BASE_URL (default http://127.0.0.1:3080),
//      TOKEN (default: contents of ~/.dsh-app-remote/web.token),
//      CHROME_PATH (default /opt/google/chrome/chrome).
// Uses disposable browser contexts only; no Host/profile state is changed.
import assert from 'node:assert/strict';
import { addAuthCookie, addHostClassInit, authenticate, browserConfig, launchBrowser } from './support/browser.mjs';
import { hostSelector } from '../lib/shared/host-classes.js';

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
  await addHostClassInit(context);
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
  // Only open the sidebar when it is actually closed: the toggle would hide it
  // again otherwise, and the default state differs between phone and desktop.
  const rowsVisible = await page.locator('[data-row-key^="session:"]').first().isVisible().catch(() => false);
  if (!rowsVisible) {
    await page.evaluate(() => {
      const toggle = [...document.querySelectorAll('button[aria-label="打开侧边栏"]')].find((node) => node.getBoundingClientRect().width);
      if (toggle) toggle.click();
    });
  }
  await page.waitForSelector('[data-row-key^="session:"]', { state: 'visible', timeout: 60000 });
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('[data-row-key^="session:"]')]
      .find((node) => node.getBoundingClientRect().height > 0 && node.getAttribute('aria-selected') !== 'true');
    if (row) row.click();
  });
  await page.waitForSelector(`${hostSelector('V4vHZW_column')}[data-fairy-chat-column]`, { state: 'visible', timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(2200);
}
async function openHero(page) {
  const create = page.getByRole('button', { name: '新建会话' }).first();
  if (await create.count()) await create.click().catch(() => {});
  await page.waitForTimeout(1200);
}
// Menus mount with the host's short enter transition; measure the settled
// value (two equal reads) instead of whatever frame the selector resolved on.
async function settledGap(read) {
  let previous = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 80));
    const value = await read();
    if (value !== null && value === previous) return value;
    previous = value;
  }
  return previous;
}

try {
  // 0. Width grips belong only to the active visible column, stay in the
  // gutter, and switch off once the two sides run out of room (phone parity).
  {
    const context = await contextFor({ width: 1440, height: 900 });
    const page = await context.newPage();
    await ready(page);
    await openSession(page);
    // Give the column its uncrowded desktop width: with the sidebar closed the
    // pane is wide enough for the grips whatever the saved width preset is.
    await page.evaluate(() => {
      const toggle = [...document.querySelectorAll('button[aria-label="打开侧边栏"]')].find((node) => node.getBoundingClientRect().width);
      if (toggle) toggle.click();
    });
    await page.waitForTimeout(1200);
    await page.evaluate(() => {
      const active = document.querySelector(__hostSel('V4vHZW_column') + '[data-fairy-chat-column]');
      if (!active) throw new Error('active width column missing');
      const stale = document.createElement('div');
      stale.className = __hostClassNames('V4vHZW_column')[0] + ' fairy-test-stale-column';
      stale.style.cssText = 'position:absolute;left:-9999px;top:0;width:100px;height:10px;';
      stale.innerHTML = '<div class="fairy-chat-resizer fairy-chat-resizer-left"></div><div class="fairy-chat-resizer fairy-chat-resizer-right"></div>';
      active.before(stale);
    });
    await page.waitForTimeout(1800);
    const widthState = await page.evaluate(() => {
      const marked = [...document.querySelectorAll(__hostSel('V4vHZW_column') + '[data-fairy-chat-column]')];
      const col = marked[0];
      const body = col.closest('[data-conversation-content]');
      const cr = col.getBoundingClientRect();
      const left = col.querySelector('.fairy-chat-resizer-left')?.getBoundingClientRect();
      const right = col.querySelector('.fairy-chat-resizer-right')?.getBoundingClientRect();
      return {
        marked: marked.length,
        position: getComputedStyle(col).position,
        room: Math.round(body.clientWidth - cr.width),
        grips: col.querySelectorAll('.fairy-chat-resizer').length,
        leftOutside: left ? left.right <= cr.left + 0.5 : null,
        rightOutside: right ? right.left >= cr.right - 0.5 : null,
        staleGrips: document.querySelector('.fairy-test-stale-column')?.querySelectorAll('.fairy-chat-resizer').length,
      };
    });
    assert.equal(widthState.marked, 1, 'exactly one active width column');
    assert.equal(widthState.position, 'relative');
    assert.ok(widthState.grips === 0 || widthState.room >= 176, `width grips need the host edge budget (room ${widthState.room}, grips ${widthState.grips})`);
    if (widthState.grips) {
      assert.equal(widthState.leftOutside, true, 'left grip must stay outside selectable text');
      assert.equal(widthState.rightOutside, true, 'right grip must stay outside selectable text');
    }
    assert.equal(widthState.staleGrips, 0, 'stale column grips must be removed');
    checks.push('desktop width grips: active column + edge budget + gutter geometry + stale cleanup');

    // Shrinking to tablet width fills the pane, so the grips must disappear
    // even though the layout is not compact: same behaviour as a phone.
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(1800);
    const narrowState = await page.evaluate(() => {
      const col = document.querySelector(__hostSel('V4vHZW_column') + '[data-fairy-chat-column]');
      const body = col?.closest('[data-conversation-content]');
      return {
        compact: document.documentElement.hasAttribute('data-fairy-compact'),
        room: col && body ? Math.round(body.clientWidth - col.getBoundingClientRect().width) : null,
        grips: document.querySelectorAll('.fairy-chat-resizer').length,
      };
    });
    assert.equal(narrowState.grips, 0, `no width grips when the sides are tight (room ${narrowState.room}, compact ${narrowState.compact})`);
    checks.push('tablet width: grips off once both sides are tight');

    // A right-Sidebar chat (the subagent page) is an embedded Conversation. Its
    // column must never take the width state, the grips, or the width override,
    // even while it is the only candidate the centre leaves.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(1200);
    const embedded = await page.evaluate(() => {
      const wrap = document.createElement('div');
      wrap.setAttribute('data-sidebar-chat', '');
      wrap.className = 'fairy-test-sidebar-chat';
      wrap.style.cssText = 'position:fixed;right:0;top:80px;width:420px;height:600px;z-index:5;';
      const body = document.createElement('div');
      body.setAttribute('data-conversation-content', '');
      body.setAttribute('data-conversation-variant', 'embedded');
      body.style.cssText = 'width:420px;height:600px;';
      const col = document.createElement('div');
      col.className = __hostClassNames('V4vHZW_column')[0];
      col.style.cssText = 'width:320px;height:600px;margin:0 auto;';
      body.appendChild(col);
      wrap.appendChild(body);
      document.body.appendChild(wrap);
      return { col: Boolean(col) };
    });
    await page.waitForTimeout(1800);
    const embeddedState = await page.evaluate(() => {
      const wrap = document.querySelector('.fairy-test-sidebar-chat');
      const body = wrap?.querySelector('[data-conversation-content]');
      const col = wrap?.querySelector(__hostSel('V4vHZW_column'));
      return {
        marked: col?.hasAttribute('data-fairy-chat-column') ?? null,
        grips: col?.querySelectorAll('.fairy-chat-resizer').length ?? null,
        override: body?.hasAttribute('data-fairy-chat-width') ?? null,
        mainMarked: document.querySelectorAll(__hostSel('V4vHZW_column') + '[data-fairy-chat-column]').length,
      };
    });
    await page.evaluate(() => document.querySelector('.fairy-test-sidebar-chat')?.remove());
    assert.equal(embedded.col, true);
    assert.equal(embeddedState.marked, false, 'the subagent page never owns the width column');
    assert.equal(embeddedState.grips, 0, 'no grips inside the subagent page');
    assert.equal(embeddedState.override, false, 'no width override inside the subagent page');
    assert.equal(embeddedState.mainMarked, 1, 'the centre keeps its own width column');
    checks.push('subagent page: embedded column stays out of width grips and width overrides');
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
    const before = await settledGap(readGap);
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
    if (noAnchor) {
      // CSS.supports is stubbed, but this browser still implements anchor
      // positioning, so the host stylesheet keeps winning over the JS
      // fallback's coordinates. Only verify the fallback ran and the portal
      // survived; real placement is covered by the anchor path.
      const fallback = await page.evaluate(() => {
        const menu = [...document.querySelectorAll('[role="menu"][style*="position-anchor"]')]
          .filter((node) => node.getBoundingClientRect().width).at(-1);
        return { connected: Boolean(menu?.isConnected), placed: Boolean(menu?.style.top || menu?.style.inset) };
      });
      assert.equal(fallback.connected, true, 'fallback portal must stay mounted');
      assert.equal(fallback.placed, true, 'fallback must place the portal');
    } else {
      const after = await readGap();
      assert.ok(after !== null && Math.abs(after - before) <= 2, `late growth must preserve gap ${before} -> ${after}`);
    }

    // 2. A later unrelated body portal must not inherit the last Fairy chip:
    // closing the menu releases the chip anchor, and a portal reusing the same
    // position-anchor must keep its own coordinates instead of being claimed.
    const menuAnchor = await page.evaluate(() => {
      const menu = [...document.querySelectorAll('[role="menu"][style*="position-anchor"]')]
        .filter((node) => node.getBoundingClientRect().width).at(-1);
      return menu?.style.getPropertyValue('position-anchor') || '';
    });
    assert.ok(menuAnchor, 'the open menu must carry a position-anchor');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    const released = await page.evaluate(() => [...document.querySelectorAll('.fairy-mchip')]
      .map((node) => node.style.getPropertyValue('anchor-name')).filter(Boolean));
    assert.deepEqual(released, [], 'closing the menu must release the chip anchor');
    const untouched = await page.evaluate((anchor) => {
      const portal = document.createElement('div');
      portal.className = '_portal_70kcw_43 fairy-test-unrelated-portal';
      portal.setAttribute('role', 'menu');
      portal.style.cssText = `position:fixed;top:321px;left:123px;width:100px;height:80px;position-anchor:${anchor};`;
      document.body.appendChild(portal);
      return portal.outerHTML;
    }, menuAnchor);
    await page.waitForTimeout(350);
    const later = await page.evaluate(() => {
      const portal = document.querySelector('.fairy-test-unrelated-portal');
      return {
        anchor: portal.style.getPropertyValue('position-anchor'),
        top: portal.style.top,
        left: portal.style.left,
        width: portal.style.width,
        height: portal.style.height,
        chipAnchors: [...document.querySelectorAll('.fairy-mchip')]
          .map((node) => node.style.getPropertyValue('anchor-name')).filter(Boolean),
      };
    });
    assert.equal(later.anchor, menuAnchor, 'the unrelated portal keeps its own anchor');
    assert.deepEqual(
      { top: later.top, left: later.left, width: later.width, height: later.height },
      { top: '321px', left: '123px', width: '100px', height: '80px' },
      'unrelated portal must keep its own coordinates',
    );
    assert.deepEqual(later.chipAnchors, [], 'no chip may adopt the unrelated portal anchor');
    assert.match(untouched, /top:\s*321px/);
    checks.push(noAnchor
      ? `${label} permission first open + fallback placement + unrelated portal isolation`
      : `${label} permission first open + late growth + unrelated portal isolation`);
    await context.close();

    const heroContext = await contextFor({ width: 393, height: 852 }, { mobile: true, touch: true, noAnchor });
    const heroPage = await heroContext.newPage();
    await ready(heroPage);
    await openHero(heroPage);
    for (const [index, name] of [[0, 'workspace'], [1, 'preset']]) {
      await heroPage.locator('.fairy-mchip').nth(index).evaluate((node) => node.click());
      // The searchable workspace picker renders without role="menu"; the
      // position-anchor marker is the stable identity of a host portal.
      await heroPage.waitForSelector('[style*="position-anchor"]', { state: 'visible', timeout: 10000 });
      const gap = await settledGap(() => heroPage.evaluate((chipIndex) => {
        const chip = document.querySelectorAll('.fairy-mchip')[chipIndex];
        const menu = [...document.querySelectorAll('[style*="position-anchor"]')]
          .filter((node) => node.getBoundingClientRect().width).at(-1);
        if (!chip || !menu) return null;
        return Math.round(chip.getBoundingClientRect().top - menu.getBoundingClientRect().bottom);
      }, index));
      if (noAnchor) {
        // With CSS.supports stubbed the browser still anchors the host menu,
        // so the JS fallback cannot own the final coordinates here; only the
        // fact that a sized menu opened is meaningful.
        assert.ok(gap !== null, `${label} ${name} menu must open`);
      } else {
        assert.ok(Math.abs(gap) <= 12, `${label} ${name} first open must touch chip, gap=${gap}`);
      }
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
      await page.evaluate(() => { const main = document.querySelector(__hostSel('mP3x-q_mainPanel')); if (main) main.style.width = '600px'; });
      await page.waitForTimeout(600);
    }
    const state = await page.evaluate(() => {
      const card = document.querySelector('[data-composer-card]');
      const old = card && card.querySelector(__hostSel('GRgSLq_primary'));
      if (!card || !old) throw new Error('composer primary missing before replacement');
      const fresh = old.cloneNode(true);
      fresh.removeAttribute('data-fairy-send');
      old.replaceWith(fresh);
      const native = card.querySelector(__hostSel('GRgSLq_primary'));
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
