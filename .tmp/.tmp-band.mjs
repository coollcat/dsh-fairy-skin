// Enumerate what actually sits in the top band (desktop + mobile, hero + chat).
import * as support from '../tools/support/browser.mjs';

const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 1 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2200);

const probe = () => page.evaluate(() => {
  const describe = (node) => node && {
    tag: node.tagName,
    cls: String(node.className).slice(0, 46),
    slot: node.closest('[data-slot]')?.getAttribute('data-slot') || '',
    aria: node.getAttribute?.('aria-label') || '',
    text: (node.textContent || '').trim().slice(0, 14),
  };
  const points = [];
  for (const y of [14, 24, 34, 48]) {
    for (const x of [26, innerWidth / 2, innerWidth - 26, innerWidth - 44]) {
      const node = document.elementFromPoint(x, y);
      points.push({ x, y, ...describe(node), rect: node && (() => { const b = node.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(','); })() });
    }
  }
  return { vw: innerWidth, points };
});
console.log('MOBILE HERO', JSON.stringify(await probe(), null, 1));

await page.setViewportSize({ width: 1280, height: 900 });
await page.waitForTimeout(1200);
console.log('DESKTOP HERO', JSON.stringify(await probe(), null, 1));
await page.screenshot({ path: '.tmp/desk-top.png', clip: { x: 900, y: 0, width: 380, height: 80 } });
await browser.close();
