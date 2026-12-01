import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1254, height: 713 }, deviceScaleFactor: 2 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2400);
// Simulate the device whose header row sits 8px lower than the chip band.
await page.evaluate(() => {
  const s = document.createElement('style');
  s.id = 'sim';
  s.textContent = 'html[data-fairy-skin="on"] .wSkVaW_headerCorner{margin-top:16px !important}';
  document.head.append(s);
  // Watch the first frame the toggle appears and record the gap at that moment.
  window.__firstFrame = null;
  window.__probe = () => {
    const btn = document.querySelector('.wSkVaW_headerCorner button');
    const chip = document.querySelector('[class*="_dockFallback"]');
    if (!btn) return null;
    const b = btn.getBoundingClientRect();
    const c = chip && chip.getBoundingClientRect();
    return { dy: document.documentElement.style.getPropertyValue('--fairy-corner-dy') || '(none)', btnCy: Math.round(b.top + b.height / 2), chipCy: c ? Math.round(c.top + c.height / 2) : null };
  };
  const mo = new MutationObserver(() => { if (!window.__firstFrame) { const p = window.__probe(); if (p) { window.__firstFrame = p; mo.disconnect(); } } });
  mo.observe(document.body, { childList: true, subtree: true });
});
await page.click('.hHd-Xa_brand', { force: true }).catch(() => {});
await page.waitForTimeout(4000);
console.log('first frame', JSON.stringify(await page.evaluate(() => window.__firstFrame)));
console.log('settled    ', JSON.stringify(await page.evaluate(() => window.__probe())));
await page.evaluate(() => document.getElementById('sim')?.remove());
await page.waitForTimeout(2000);
console.log('restored   ', JSON.stringify(await page.evaluate(() => window.__probe())));
await browser.close();
