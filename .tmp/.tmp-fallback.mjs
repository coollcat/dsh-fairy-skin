import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1030, height: 690 } });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2400);
await page.click('.hHd-Xa_brand', { force: true });
await page.waitForTimeout(2800);
console.log(JSON.stringify(await page.evaluate(() => {
  const btn = document.querySelector('[aria-label="Expand bottom panel"]');
  const out = [];
  let n = btn;
  for (let i = 0; i < 6 && n; i += 1) {
    const b = n.getBoundingClientRect(); const s = getComputedStyle(n);
    out.push({ cls: String(n.className).slice(0, 40) || n.tagName, rect: [b.x, b.y, b.width, b.height].map((v) => Math.round(v)).join(','), pos: s.position, top: s.top, right: s.right, mt: s.marginTop, ai: s.alignItems, as: s.alignSelf, d: s.display, h: s.height, pad: s.padding, tr: s.transform });
    n = n.parentElement;
  }
  return out;
}, null), null, 1));
await browser.close();
