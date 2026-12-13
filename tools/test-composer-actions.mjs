// Live regression for the composer action rail: the plugin chip cluster, the
// Host voice-input seat and the send key must never share pixels, and no
// element may keep sliding into place after a layout change.
//
//   node tools/test-composer-actions.mjs
//
// Env: BASE_URL (default http://127.0.0.1:3080),
//      TOKEN (default: contents of ~/.dsh-app-remote/web.token),
//      WIDTHS (default 1440,1100).
// Opens an existing session read-only; needs the voice-input plugin installed
// on this Host (the mic seat is the Host's own slot).
import assert from 'node:assert/strict';
import { addAuthCookie, addHostClassInit, authenticate, browserConfig, launchBrowser } from './support/browser.mjs';

const widths = process.env.WIDTHS ? process.env.WIDTHS.split(',').map(Number) : [1440, 1100];
const { base, token, tokenFile } = browserConfig();
if (!token) throw new Error(`no token: set TOKEN or provide ${tokenFile}`);
const auth = await authenticate(base, token);
assert.equal(auth.status, 303, 'token auth must return a cookie');
assert.ok(auth.cookie, 'token auth must set a cookie');

const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: widths[0], height: 900 }, locale: 'zh-CN' });
await addAuthCookie(context, base, auth);
await addHostClassInit(context);
const page = await context.newPage();

async function openSession() {
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-fairy-skin') === 'on', null, { timeout: 60000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('button' + __hostSel('wtg9ga_panelRow'))].find((node) => node.textContent.includes('会话与工作区'));
    if (row) row.click();
  });
  await page.waitForSelector('[data-row-key^="session:"]', { state: 'attached', timeout: 30000 });
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-row-key^="session:"]')]
      .filter((node) => node.getBoundingClientRect().height > 0);
    if (!rows.length) throw new Error('no session row found');
    rows[rows.length - 1].click();
  });
  await page.waitForFunction(() => document.querySelector('[data-fairy-composer]')
    && document.documentElement.getAttribute('data-fairy-surface') === 'active', null, { timeout: 60000 });
  await page.waitForTimeout(2500);
}

function readRail() {
  const composer = document.querySelector('[data-fairy-composer]');
  if (!composer) return null;
  const box = (node) => {
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return {
      x: +rect.x.toFixed(1), y: +rect.y.toFixed(1), w: +rect.width.toFixed(1), h: +rect.height.toFixed(1),
      right: +rect.right.toFixed(1), bottom: +rect.bottom.toFixed(1),
      display: style.display, border: style.borderTopWidth, transition: style.transitionProperty,
    };
  };
  const right = composer.querySelector('[data-slot="conversation.input.right"]');
  const mic = composer.querySelector(__hostSel('GRgSLq_activity'));
  const send = composer.querySelector(__hostSel('GRgSLq_primary'));
  const empty = [...composer.querySelectorAll('[data-slot="conversation.input.left"] > *, [data-slot="conversation.input.right"] > *')]
    .filter((node) => node.children.length === 0 && !node.textContent.trim())
    .map((node) => ({ tag: node.tagName, plugin: node.getAttribute('data-plugin'), ...box(node) }));
  return {
    surface: document.documentElement.getAttribute('data-fairy-surface'),
    mic: box(mic), send: box(send),
    right: box(right),
    rightItems: [...(right?.children || [])].map((node) => ({ plugin: node.getAttribute('data-plugin'), ...box(node) })),
    empty,
  };
}

async function railOffset() {
  return page.evaluate(() => {
    const composer = document.querySelector('[data-fairy-composer]');
    const card = composer.getBoundingClientRect();
    const mic = composer.querySelector(__hostSel('GRgSLq_activity'));
    return { cardRight: Math.round(card.right), micX: Math.round(mic.getBoundingClientRect().x * 10) / 10 };
  });
}

try {
  await openSession();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(450);
    const rail = await page.evaluate(readRail);
    assert.ok(rail, `${width}px composer must mount`);
    assert.equal(rail.surface, 'active', `${width}px must measure an active conversation`);
    assert.ok(rail.right, `${width}px right action slot must exist`);
    assert.ok(rail.rightItems.length >= 1, `${width}px right slot must carry plugin actions`);

    // Order is [right cluster][mic][send]: each gap stays positive no matter how
    // wide a third-party cluster grows (that width is not Fairy's to predict).
    const clusterRight = Math.max(...rail.rightItems.map((item) => item.right ?? rail.right.right));
    if (rail.mic) {
      assert.ok(rail.mic.x - clusterRight >= 4, `${width}px mic must stay clear of the right cluster (gap ${rail.mic.x - clusterRight}px)`);
      assert.ok(rail.send.x - rail.mic.right >= 4, `${width}px send must stay clear of the mic (gap ${rail.send.x - rail.mic.right}px)`);
      assert.ok(!rail.mic.transition.includes('right') && !rail.mic.transition.includes('bottom'),
        `${width}px compact mic must not transition its geometry (${rail.mic.transition})`);
    }
    assert.ok(rail.send.x - clusterRight >= 4, `${width}px send must stay clear of the right cluster`);

    // An empty `[data-slot-item]` (plugin with nothing to render) must be
    // transparent to layout: the chip shell used to paint it as a 2px bar.
    for (const item of rail.empty) {
      assert.equal(item.display, 'contents', `${width}px empty slot item ${item.plugin} must not generate a box`);
      assert.ok(item.w <= 0.6, `${width}px empty slot item ${item.plugin} must have no width (got ${item.w})`);
    }
  }

  // A viewport change must land the mic immediately; a `right` transition used
  // to make it trail the row for ~180ms and read as "still adjusting".
  await page.setViewportSize({ width: widths[0], height: 900 });
  await page.waitForTimeout(500);
  await page.setViewportSize({ width: widths[widths.length - 1], height: 900 });
  const frames = await page.evaluate(() => new Promise((resolve) => {
    const out = [];
    const tick = () => {
      const composer = document.querySelector('[data-fairy-composer]');
      const card = composer.getBoundingClientRect();
      const mic = composer.querySelector(__hostSel('GRgSLq_activity'));
      out.push(Math.round((card.right - mic.getBoundingClientRect().x) * 10) / 10);
      if (out.length < 8) requestAnimationFrame(tick); else resolve(out);
    };
    requestAnimationFrame(tick);
  }));
  const spread = Math.max(...frames) - Math.min(...frames);
  assert.ok(spread <= 0.6, `mic offset must settle in the first frame after a resize (spread ${spread}px over ${frames.join(',')})`);

  console.log(JSON.stringify({ ok: true, widths, frames, spread }, null, 2));
} finally {
  await browser.close();
}
