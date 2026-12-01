import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2600);
const rows = await page.evaluate(() => [...document.querySelectorAll('[data-session-id], [class*="sessionRow"]')]
  .map((n) => ({ id: n.getAttribute('data-session-id') || '', text: (n.textContent || '').trim().slice(0, 24) }))
  .filter((r) => r.id || r.text).slice(0, 12));
console.log(JSON.stringify(rows, null, 1));
await browser.close();
