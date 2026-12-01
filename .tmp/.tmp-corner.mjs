import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1030, height: 690 }, deviceScaleFactor: 2 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);

const snap = (tag) => page.evaluate((label) => {
  const r = (n) => { const b = n.getBoundingClientRect(); return `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`; };
  const header = document.querySelector('.wSkVaW_header');
  const corner = document.querySelector('.wSkVaW_headerCorner');
  const btn = document.querySelector('[data-conversation-header-corner] button');
  const row = document.querySelector('.wSkVaW_titleRow');
  const others = [...document.querySelectorAll('button')].filter((n) => { const b = n.getBoundingClientRect(); return b.width > 0 && b.y < 200 && b.x > innerWidth - 160; })
    .map((n) => `${n.getAttribute('aria-label')} @ ${r(n)} slot=${n.closest('[data-slot]')?.getAttribute('data-slot') || ''}`);
  const cs = (n) => n && `${getComputedStyle(n).display}|${getComputedStyle(n).alignItems}|${getComputedStyle(n).marginTop}|${getComputedStyle(n).paddingTop}`;
  return { label, headerCls: header.className, header: r(header), headerCS: cs(header), row: row && r(row), rowCS: cs(row), corner: corner && r(corner), cornerCS: cs(corner), btn: btn && r(btn), btnCS: cs(btn), others };
}, tag);

console.log(JSON.stringify(await snap('hero'), null, 1));
await page.click('.hHd-Xa_brand', { force: true });
await page.waitForTimeout(3000);
console.log(JSON.stringify(await snap('blank'), null, 1));
await page.screenshot({ path: '.tmp/corner-blank.png', clip: { x: 900, y: 90, width: 130, height: 90 } });

const row = await page.$('text=深圳电子地图地标数据完善');
if (row) { await row.click({ force: true }).catch(() => {}); await page.waitForTimeout(2500); console.log(JSON.stringify(await snap('chat'), null, 1)); }
await page.screenshot({ path: '.tmp/corner-chat.png', clip: { x: 900, y: 90, width: 130, height: 90 } });
await browser.close();
