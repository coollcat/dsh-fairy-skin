import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2200);
await page.evaluate(() => document.querySelector('.hHd-Xa_brand')?.click());
await page.waitForTimeout(2500);
const info = await page.evaluate(() => {
  const header = document.querySelector('.wSkVaW_header');
  const r = (n) => { const b = n.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map((v) => Math.round(v)).join(','); };
  return {
    cls: header.className,
    rect: r(header),
    html: header.outerHTML.slice(0, 1500),
    items: [...header.querySelectorAll('button, [role="tab"], [data-slot]')].map((n) => ({ tag: n.tagName, slot: n.getAttribute('data-slot') || '', aria: n.getAttribute('aria-label') || '', cls: String(n.className).slice(0, 36), rect: r(n), text: (n.textContent || '').trim().slice(0, 12) })),
  };
});
console.log(JSON.stringify(info, null, 1).slice(0, 5000));
await page.screenshot({ path: '.tmp/blank-session.png' });
await browser.close();
