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
  await page.waitForTimeout(2200);
  if (await page.evaluate(() => Boolean(document.querySelector('.wSkVaW_headerCorner')))) break;
}
const read = () => page.evaluate(() => {
  const c = document.querySelector('.wSkVaW_headerCorner');
  const chip = document.querySelector('[class*="_dockFallback"]');
  const cy = (n) => n ? +(n.getBoundingClientRect().top + n.getBoundingClientRect().height / 2).toFixed(1) : null;
  return { dy: document.documentElement.style.getPropertyValue('--fairy-corner-dy') || '(none)', corner: cy(c), chip: cy(chip) };
});
console.log('aligned   ', JSON.stringify(await read()));
// Simulate the device that reports a lower header row: push the corner down 8px.
await page.evaluate(() => { const s = document.createElement('style'); s.id = 'sim'; s.textContent = 'html[data-fairy-skin="on"] .wSkVaW_headerCorner{margin-top:8px !important}'; document.head.append(s); });
await page.waitForTimeout(2200);
console.log('simulated ', JSON.stringify(await read()));
await page.screenshot({ path: '.tmp/align-corner.png', clip: { x: 1254 - 150, y: 0, width: 150, height: 60 } });
await page.evaluate(() => document.getElementById('sim')?.remove());
await page.waitForTimeout(2200);
console.log('restored  ', JSON.stringify(await read()));
await browser.close();
