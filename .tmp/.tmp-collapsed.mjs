// Collapsed-sidebar desktop state: what sits at both top corners?
import * as support from '../tools/support/browser.mjs';

const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2200);

await page.click('.hHd-Xa_iconButton').catch(() => {});
await page.waitForTimeout(1200);

const info = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('button, [role="button"], a')].map((n) => {
    const b = n.getBoundingClientRect();
    const s = getComputedStyle(n);
    return {
      tag: n.tagName, aria: n.getAttribute('aria-label') || '', slot: n.closest('[data-slot]')?.getAttribute('data-slot') || '',
      cls: String(n.className).slice(0, 40), x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height),
      mt: s.marginTop, ai: s.alignSelf, pos: s.position, top: s.top,
    };
  }).filter((n) => n.w > 0 && n.y < 70);
  const header = document.querySelector('.wSkVaW_header');
  return { rows, headerHTML: header.outerHTML.slice(0, 900), headerRect: header.getBoundingClientRect().toJSON() };
});
console.log(JSON.stringify(info, null, 1));
await page.screenshot({ path: '.tmp/desk-collapsed.png' });
await browser.close();
