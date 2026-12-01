import * as support from '../tools/support/browser.mjs';
const { base, token } = support.browserConfig();
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2200);

await page.evaluate(() => {
  const logo = document.querySelector('.hHd-Xa_logoRow');
  const list = document.querySelector('.hHd-Xa_panelList');
  const out = [];
  let p = logo;
  for (let i = 0; i < 2; i += 1) {
    out.push({ level: i, cls: String(p.className).slice(0, 40), kids: [...p.children].map((n) => {
      const b = n.getBoundingClientRect(); const s = getComputedStyle(n);
      return `${String(n.className).slice(0, 26)} y=${Math.round(b.y)} h=${Math.round(b.height)} mt=${s.marginTop} mb=${s.marginBottom} pt=${s.paddingTop}`;
    }) });
    p = p.parentElement;
  }
  const brandText = document.querySelector('.fairy-brand-txt b').getBoundingClientRect();
  const firstRow = list.firstElementChild.getBoundingClientRect();
  window.__gap = Math.round(firstRow.top - brandText.bottom);
  console.log('gap brand->firstRow', window.__gap);
  return out;
}).then((o) => console.log(JSON.stringify(o, null, 1)));

const tryIt = async (css) => {
  await page.evaluate((c) => {
    let el = document.getElementById('tune'); if (!el) { el = document.createElement('style'); el.id = 'tune'; document.head.append(el); } el.textContent = c;
  }, css);
  await page.waitForTimeout(120);
  return page.evaluate(() => {
    const bt = document.querySelector('.fairy-brand-txt b').getBoundingClientRect();
    const row = document.querySelector('.hHd-Xa_panelList').firstElementChild.getBoundingClientRect();
    const glyph = document.querySelector('.hHd-Xa_panelRow').getBoundingClientRect();
    return { gapTextToRow: Math.round(row.top - bt.bottom), gapRowBox: Math.round(glyph.top - bt.bottom) };
  });
};
for (const [pb, mt, pt] of [[11,4,2],[6,0,0],[4,0,0],[2,0,0]]) {
  const css = `html[data-fairy-skin="on"] .hHd-Xa_logoRow{padding-bottom:${pb}px !important}`
    + `html[data-fairy-skin="on"] .hHd-Xa_scrollRegion{margin-top:${mt}px !important}`
    + `html[data-fairy-skin="on"] .hHd-Xa_panelList{padding-top:${pt}px !important}`;
  console.log(pb, mt, pt, await tryIt(css));
}
await page.screenshot({ path: '.tmp/sidebar-tuned.png', clip: { x: 0, y: 0, width: 300, height: 200 } });
await browser.close();
