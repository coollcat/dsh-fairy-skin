import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1030, height: 690 }, deviceScaleFactor: 2 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2400);
await page.click('.hHd-Xa_brand', { force: true });
await page.waitForTimeout(2800);
const info = await page.evaluate(() => {
  const r = (n) => { const b = n.getBoundingClientRect(); return { x: +(b.x).toFixed(1), y: +(b.y).toFixed(1), w: +(b.width).toFixed(1), h: +(b.height).toFixed(1), cy: +(b.y + b.height / 2).toFixed(1) }; };
  const out = [];
  for (const btn of document.querySelectorAll('button')) {
    const b = btn.getBoundingClientRect();
    if (!(b.width > 0 && b.y < 60 && b.x > innerWidth - 140)) continue;
    const inner = [...btn.querySelectorAll('svg, span')].map((n) => ({ tag: n.tagName, cls: String(n.className).slice(0, 26), rect: r(n) }));
    const s = getComputedStyle(btn);
    out.push({ aria: btn.getAttribute('aria-label'), btn: r(btn), inner, css: { pad: s.padding, mt: s.marginTop, ai: s.alignItems, d: s.display, h: s.height, w: s.width, bs: s.boxSizing } });
  }
  return { out, header: r(document.querySelector('.wSkVaW_header')), row: r(document.querySelector('.wSkVaW_titleRow')) };
});
console.log(JSON.stringify(info, null, 1));
await page.screenshot({ path: '.tmp/blank-topright.png', clip: { x: 900, y: 0, width: 130, height: 56 } });
await browser.close();
