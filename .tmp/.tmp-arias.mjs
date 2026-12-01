import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1030, height: 690 } });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2600);
const list = await page.evaluate(() => [...document.querySelectorAll('button,[role="button"],[role="tab"]')].map((n) => {
  const b = n.getBoundingClientRect();
  return `${n.getAttribute('aria-label') || n.getAttribute('title') || (n.textContent || '').trim().slice(0, 10)} @ ${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`;
}).filter((s) => !s.startsWith(" @ 0,0")).slice(0, 60));
console.log(JSON.stringify(list, null, 1));
await browser.close();
