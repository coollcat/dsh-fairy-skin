import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1254, height: 713 }, deviceScaleFactor: 2 });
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
  const box = (n) => n ? [Math.round(n.getBoundingClientRect().x), Math.round(n.getBoundingClientRect().y), Math.round(n.getBoundingClientRect().width), Math.round(n.getBoundingClientRect().height)] : null;
  return { btn: box(document.querySelector('.wSkVaW_headerCorner button')), header: box(document.querySelector('.wSkVaW_header')), chip: box(document.querySelector('[class*="_dockFallback"]')) };
}, css);
console.log('plain       ', JSON.stringify(await read('')));
const abs = `html[data-fairy-skin="on"] .wSkVaW_header{position:relative !important}
html[data-fairy-skin="on"] .wSkVaW_headerCorner{width:28px !important;height:28px !important;flex:0 0 28px !important}
html[data-fairy-skin="on"] .wSkVaW_headerCorner button{position:absolute !important;top:14px !important;right:12px !important;z-index:6}`;
console.log('abs pin     ', JSON.stringify(await read(abs)));
// open the right sidebar and compare again
await page.click('[aria-label="Open right sidebar"]', { force: true }).catch(() => {});
await page.waitForTimeout(1800);
console.log('rs open nat ', JSON.stringify(await read('')));
console.log('rs open abs ', JSON.stringify(await read(abs)));
await page.screenshot({ path: '.tmp/abs-rs.png', clip: { x: 700, y: 0, width: 554, height: 60 } });
await browser.close();
