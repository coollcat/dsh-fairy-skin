import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1030, height: 690 }, deviceScaleFactor: 2 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
await page.click('.hHd-Xa_brand', { force: true });
await page.waitForTimeout(3500);
const info = await page.evaluate(() => {
  const h = document.querySelector('.wSkVaW_header');
  const r = (n) => { const b = n.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map((v) => Math.round(v)).join(','); };
  return { url: location.href, cls: h.className, html: h.outerHTML.slice(0, 1200),
    buttons: [...document.querySelectorAll('button')].map((n) => `${n.getAttribute('aria-label') || (n.textContent || '').trim().slice(0, 8)} @ ${r(n)}`).filter((s) => !s.startsWith(' @ 0,0')).slice(0, 25) };
});
console.log(JSON.stringify(info, null, 1).slice(0, 3000));
await page.screenshot({ path: '.tmp/open-session.png' });
await browser.close();
