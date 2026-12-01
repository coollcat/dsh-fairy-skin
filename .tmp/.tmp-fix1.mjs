import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
for (const [w, h] of [[1254, 713], [412, 900], [820, 700]]) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  await support.addAuthCookie(context, base, await support.authenticate(base, token));
  const page = await context.newPage();
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2400);
  for (let i = 0; i < 3; i += 1) {
    await page.click('.hHd-Xa_brand', { force: true }).catch(() => {});
    await page.waitForTimeout(2000);
    if (await page.evaluate(() => Boolean(document.querySelector('.wSkVaW_headerCorner button')))) break;
  }
  const read = (css) => page.evaluate((c) => {
    let s = document.getElementById('fx'); if (!s) { s = document.createElement('style'); s.id = 'fx'; document.head.append(s); } s.textContent = c;
    const btn = document.querySelector('.wSkVaW_headerCorner button');
    const chip = document.querySelector('[class*="_dockFallback"]');
    const r = (n) => n ? [Math.round(n.getBoundingClientRect().x), Math.round(n.getBoundingClientRect().y), Math.round(n.getBoundingClientRect().width), Math.round(n.getBoundingClientRect().height)].join(',') : null;
    return { btn: r(btn), chip: r(chip), corner: r(document.querySelector('.wSkVaW_headerCorner')) };
  }, css);
  console.log(w + 'x' + h, 'natural', JSON.stringify(await read('')));
  console.log(w + 'x' + h, 'fixed  ', JSON.stringify(await read('html[data-fairy-skin="on"] .wSkVaW_headerCorner button{position:fixed !important;top:14px !important;right:12px !important}')));
  await context.close();
}
await browser.close();
