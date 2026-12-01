import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1030, height: 690 }, deviceScaleFactor: 3 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2400);
for (let i = 0; i < 3; i += 1) {
  await page.click('.hHd-Xa_brand', { force: true }).catch(() => {});
  await page.waitForTimeout(2500);
  const has = await page.evaluate(() => Boolean(document.querySelector('.wSkVaW_headerCorner')));
  if (has) break;
}
const info = await page.evaluate(() => {
  const r = (n) => { const b = n.getBoundingClientRect(); return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), cy: +(b.y + b.height / 2).toFixed(1) }; };
  const header = document.querySelector('.wSkVaW_header');
  const buttons = [...document.querySelectorAll('button')].filter((n) => { const b = n.getBoundingClientRect(); return b.width > 0 && b.y < 70 && b.x > innerWidth - 160; })
    .map((n) => ({ aria: n.getAttribute('aria-label'), btn: r(n), glyph: [...n.querySelectorAll('svg,span')].map((g) => ({ tag: g.tagName, rect: r(g), cls: String(g.className).slice(0, 20) })) }));
  return { headerHTML: header.outerHTML.slice(0, 700), buttons };
});
console.log(JSON.stringify(info, null, 1));
await page.screenshot({ path: '.tmp/new-topright.png', clip: { x: 1030 - 150, y: 0, width: 150, height: 56 } });
await browser.close();
