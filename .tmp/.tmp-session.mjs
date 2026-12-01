import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2200);
// Prefer an existing session row; otherwise create one.
let rows = await page.$$('[data-session-id], .YDXeBa_sessionRow');
console.log('rows before', rows.length);
if (!rows.length) {
  await page.evaluate(() => document.querySelector('.hHd-Xa_brand')?.click());
  await page.waitForTimeout(2500);
  rows = await page.$$('[data-session-id], .YDXeBa_sessionRow');
  console.log('rows after create', rows.length);
}
if (rows.length) { await rows[0].click().catch(() => {}); await page.waitForTimeout(2000); }
const info = await page.evaluate(() => {
  const header = document.querySelector('.wSkVaW_header');
  const r = (n) => { const b = n.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map((v) => Math.round(v)).join(','); };
  return {
    headerCls: header.className, headerRect: r(header),
    parts: [...header.querySelectorAll('div,button,nav')].slice(0, 20).map((n) => ({ cls: String(n.className).slice(0, 40), rect: r(n), slot: n.getAttribute('data-slot') || '' })),
    html: header.outerHTML.slice(0, 2000),
  };
});
console.log(JSON.stringify(info, null, 1).slice(0, 4000));
await page.screenshot({ path: '.tmp/header-full.png', clip: { x: 280, y: 0, width: 1000, height: 90 } });
await browser.close();
