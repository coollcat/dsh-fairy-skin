import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2200);
const css = `html[data-fairy-skin="on"] .hHd-Xa_logoRow{padding-bottom:4px !important}
html[data-fairy-skin="on"] .hHd-Xa_newSessionRow{margin-bottom:0 !important}
html[data-fairy-skin="on"] .hHd-Xa_scrollRegion{margin-top:0 !important}`;
const probe = (c) => page.evaluate((s) => {
  let el = document.getElementById('tune'); if (!el) { el = document.createElement('style'); el.id = 'tune'; document.head.append(el); } el.textContent = s;
  const brand = document.querySelector('.hHd-Xa_brand').getBoundingClientRect();
  const row = document.querySelector('.hHd-Xa_panelRow').getBoundingClientRect();
  const logo = document.querySelector('.hHd-Xa_logoRow').getBoundingClientRect();
  const list = document.querySelector('.hHd-Xa_panelList').getBoundingClientRect();
  return { brandBottom: Math.round(brand.bottom), logoBottom: Math.round(logo.bottom), listTop: Math.round(list.top), rowTop: Math.round(row.top), gapBrandRow: Math.round(row.top - brand.bottom) };
}, c);
console.log('before', await probe(''));
console.log('after ', await probe(css));
await page.screenshot({ path: '.tmp/sidebar-after.png', clip: { x: 0, y: 0, width: 290, height: 230 } });
await page.evaluate(() => { const el = document.getElementById('tune'); if (el) el.textContent = ''; });
await page.screenshot({ path: '.tmp/sidebar-before.png', clip: { x: 0, y: 0, width: 290, height: 230 } });
await browser.close();
