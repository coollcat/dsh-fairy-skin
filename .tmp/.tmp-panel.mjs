import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
const opened = await page.evaluate(() => {
  const btn = document.querySelector('.fairy-footer-action');
  if (!btn) return 'no footer action';
  btn.click();
  return 'clicked';
});
console.log(opened);
await page.waitForTimeout(2500);
const info = await page.evaluate(() => {
  const header = document.querySelector('.sm-header');
  if (!header) return { missing: true, body: document.body.innerHTML.length };
  const b = header.getBoundingClientRect();
  return {
    header: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) },
    kids: [...header.querySelectorAll('*')].slice(0, 14).map((n) => {
      const r = n.getBoundingClientRect(); const s = getComputedStyle(n);
      return { tag: n.tagName, cls: String(n.className).slice(0, 34), text: (n.textContent || '').trim().slice(0, 10), rect: [r.x, r.y, r.width, r.height].map((v) => Math.round(v)).join(","), mt: s.marginTop, ai: s.alignSelf, h: s.height, lh: s.lineHeight };
    }),
  };
});
console.log(JSON.stringify(info, null, 1));
const box = info.header ? { x: info.header.x - 4, y: info.header.y - 4, width: info.header.w + 8, height: 90 } : { x: 0, y: 0, width: 400, height: 90 };
await page.screenshot({ path: '.tmp/panel-header.png', clip: box });
await browser.close();
