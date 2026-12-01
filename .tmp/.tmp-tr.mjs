import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1254, height: 713 } });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2200);
await page.click('.hHd-Xa_brand', { force: true }).catch(() => {});
await page.waitForTimeout(2500);
console.log(JSON.stringify(await page.evaluate(() => {
  const btn = document.querySelector('.wSkVaW_headerCorner button');
  const s = getComputedStyle(btn);
  return { transition: s.transition, willChange: s.willChange, transform: s.transform, anim: s.animationName };
})));
await browser.close();
