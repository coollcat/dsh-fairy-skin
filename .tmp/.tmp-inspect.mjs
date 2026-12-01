// Inspect the sidebar column stack (what adds space under the brand row) and
// screenshot the blank mobile header.
import * as support from '../tools/support/browser.mjs';

const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2200);

const stack = await page.evaluate(() => {
  const logo = document.querySelector('.hHd-Xa_logoRow');
  let parent = logo?.parentElement;
  const chain = [];
  for (let i = 0; i < 3 && parent; i += 1) {
    chain.push({
      cls: String(parent.className).slice(0, 50),
      cs: (() => { const s = getComputedStyle(parent); return { d: s.display, fd: s.flexDirection, gap: s.gap, pad: s.padding, mt: s.marginTop }; })(),
      kids: [...parent.children].map((n) => {
        const b = n.getBoundingClientRect();
        const s = getComputedStyle(n);
        return { cls: String(n.className).slice(0, 40) || n.tagName, y: Math.round(b.y), h: Math.round(b.height), mt: s.marginTop, mb: s.marginBottom, flex: s.flex, ord: s.order };
      }),
    });
    parent = parent.parentElement;
  }
  return chain;
});
console.log(JSON.stringify(stack, null, 1));

await page.setViewportSize({ width: 412, height: 900 });
await page.waitForTimeout(1200);
await page.screenshot({ path: '.tmp/mobile-blank.png' });
console.log('mobile header buttons:', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('button')]
  .map((n) => ({ aria: n.getAttribute('aria-label'), rect: n.getBoundingClientRect().toJSON(), cls: String(n.className).slice(0, 40) }))
  .filter((n) => n.rect.width > 0 && n.rect.top < 90 && n.rect.y > -50)
  .map((n) => ({ aria: n.aria, x: Math.round(n.rect.x), y: Math.round(n.rect.y), w: Math.round(n.rect.width), h: Math.round(n.rect.height), cls: n.cls })))));
await browser.close();
