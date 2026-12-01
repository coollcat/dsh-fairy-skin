import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1254, height: 713 } });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2400);
await page.click('.hHd-Xa_brand', { force: true }).catch(() => {});
await page.waitForTimeout(3000);
console.log(JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[class*="_dockFallback"]')].map((n) => {
  const b = n.getBoundingClientRect(); const s = getComputedStyle(n);
  return { cls: String(n.className), tag: n.tagName, pos: s.position, top: s.top, right: s.right, dis: s.display, box: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)].join(','), inCorner: Boolean(n.closest('.wSkVaW_headerCorner')), parent: String(n.parentElement.className).slice(0, 40) };
})), null, 1));
await browser.close();
