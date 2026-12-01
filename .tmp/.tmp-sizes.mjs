import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1030, height: 586 }, deviceScaleFactor: 2.435 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2400);
await page.click('.hHd-Xa_brand', { force: true });
await page.waitForTimeout(3000);
const probe = () => page.evaluate(() => {
  const r = (n) => { const b = n.getBoundingClientRect(); return `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`; };
  return [...document.querySelectorAll('button')].filter((n) => { const b = n.getBoundingClientRect(); return b.width > 0 && b.y < 120 && b.x > innerWidth - 160; })
    .map((n) => `${n.getAttribute('aria-label')} @ ${r(n)} parent=${String(n.parentElement.className).slice(0, 34)} slot=${n.closest('[data-slot]')?.getAttribute('data-slot') || '-'}`);
});
for (const [w, h] of [[1030, 586], [1003, 560], [1280, 800], [900, 620]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(900);
  console.log(w + 'x' + h, JSON.stringify(await probe()));
}
await browser.close();
