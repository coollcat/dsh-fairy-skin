import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1254, height: 713 }, deviceScaleFactor: 2 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2400);
const row = await page.$('text=深圳电子地图地标数据完善');
if (row) { await row.click({ force: true }).catch(() => {}); await page.waitForTimeout(2500); }
console.log(JSON.stringify(await page.evaluate(() => {
  const box = (n) => n ? [Math.round(n.getBoundingClientRect().x), Math.round(n.getBoundingClientRect().y), Math.round(n.getBoundingClientRect().width)].join(',') : null;
  return {
    more: box(document.querySelector('[aria-label="More actions"]')),
    corner: box(document.querySelector('.wSkVaW_headerCorner button')),
    chip: box(document.querySelector('[class*="_dockFallback"]')),
    header: box(document.querySelector('.wSkVaW_header')),
  };
})));
await page.screenshot({ path: '.tmp/chat-header.png', clip: { x: 1050, y: 0, width: 204, height: 60 } });
await browser.close();
