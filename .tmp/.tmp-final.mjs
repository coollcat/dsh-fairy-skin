import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
for (const [w, h, name] of [[1030, 690, 'desk'], [412, 900, 'mob']]) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  await support.addAuthCookie(context, base, await support.authenticate(base, token));
  const page = await context.newPage();
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2400);
  await page.screenshot({ path: `.tmp/final-${name}.png` });
  console.log(name, JSON.stringify(await page.evaluate(() => {
    const b = document.querySelector('.hHd-Xa_brand')?.getBoundingClientRect();
    const row = document.querySelector('.hHd-Xa_panelRow')?.getBoundingClientRect();
    return b && row ? { gap: Math.round(row.top - b.bottom) } : 'sidebar closed';
  })));
  await context.close();
}
await browser.close();
