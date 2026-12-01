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
await page.waitForTimeout(2600);
const row = await page.$('text=深圳电子地图地标数据完善');
if (row) { await row.click({ force: true }).catch(() => {}); await page.waitForTimeout(2200); }
const probe = (css) => page.evaluate((c) => {
  let el = document.getElementById('pin'); if (!el) { el = document.createElement('style'); el.id = 'pin'; document.head.append(el); } el.textContent = c;
  const r = (n) => { if (!n) return null; const b = n.getBoundingClientRect(); return `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`; };
  const util = document.querySelector('[data-slot="conversation.session.header.utilities"]');
  return { corner: r(document.querySelector('.wSkVaW_headerCorner')), chip: r(document.querySelector('[aria-label="Expand bottom panel"]')), utils: r(util), more: r(document.querySelector('[aria-label="More actions"]')) };
}, css);
console.log('before', JSON.stringify(await probe('')));
console.log('pinned', JSON.stringify(await probe('html[data-fairy-skin="on"] .wSkVaW_headerCorner{position:fixed !important;top:14px !important;right:12px !important;height:28px !important;display:flex !important;align-items:center !important;z-index:6}')));
for (const m of [0, 12, 20, 28]) {
  console.log('margin', m, JSON.stringify(await probe(`html[data-fairy-skin="on"] .wSkVaW_headerCorner{position:fixed !important;top:14px !important;right:12px !important;height:28px !important;display:flex !important;align-items:center !important;z-index:6}html[data-fairy-skin="on"] .wSkVaW_headerUtilities{margin-right:${m}px !important}`)));
}
await page.screenshot({ path: '.tmp/pin-header.png', clip: { x: 850, y: 0, width: 180, height: 60 } });
await browser.close();
