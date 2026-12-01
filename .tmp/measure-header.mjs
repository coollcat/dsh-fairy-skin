// Measure sidebar top rows + main header in hero and conversation states.
import { writeFileSync } from 'node:fs';
import * as support from '../tools/support/browser.mjs';

const { base, token } = support.browserConfig();
if (!token) throw new Error('no token');
const chromium = await support.loadChromium({});
const browser = await support.launchBrowser({ chromium });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
await support.addAuthCookie(context, base, await support.authenticate(base, token));
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);

const dump = () => page.evaluate(() => {
  const r = (node) => {
    if (!node) return null;
    const b = node.getBoundingClientRect();
    return [b.x, b.y, b.width, b.height].map((n) => Math.round(n * 10) / 10).join(',');
  };
  const cs = (node, props) => Object.fromEntries(props.map((p) => [p, getComputedStyle(node)[p]]));
  const kids = (parent, props) => [...(parent?.children || [])].map((n) => ({
    tag: n.tagName, cls: String(n.className).slice(0, 46), text: (n.textContent || '').trim().slice(0, 16),
    rect: r(n), cs: cs(n, props),
  }));
  const one = (sel) => document.querySelector(sel);
  const logo = one('.hHd-Xa_logoRow');
  const list = one('.hHd-Xa_panelList');
  const header = one('.wSkVaW_header');
  const title = one('.wSkVaW_titleRow');
  return {
    hero: document.documentElement.getAttribute('data-fairy-surface'),
    brand: one('.fairy-brand-eye') ? r(one('.fairy-brand-eye')) : null,
    logoRow: logo && { rect: r(logo), cs: cs(logo, ['padding', 'margin', 'height', 'minHeight', 'gap', 'alignItems']) },
    logoKids: kids(logo, ['margin', 'height', 'alignSelf']),
    panelList: list && { rect: r(list), cs: cs(list, ['padding', 'margin', 'gap', 'height', 'flex']) },
    listKids: kids(list, ['margin', 'height', 'marginTop']),
    region: one('.hHd-Xa_regionArea') && { rect: r(one('.hHd-Xa_regionArea')), cs: cs(one('.hHd-Xa_regionArea'), ['marginTop', 'paddingTop']) },
    header: header && { rect: r(header), cs: cs(header, ['padding', 'margin', 'minHeight', 'gridTemplateColumns']) },
    headerKids: kids(header, ['padding', 'margin', 'alignSelf', 'height']),
    titleKids: kids(title, ['margin', 'alignSelf', 'height', 'marginTop']),
    buttons: [...document.querySelectorAll('button, [role="button"]')]
      .filter((n) => n.getBoundingClientRect().top < 80 && n.getBoundingClientRect().width > 0)
      .map((n) => ({ slot: n.closest('[data-slot]')?.getAttribute('data-slot') || '', aria: n.getAttribute('aria-label'), text: (n.textContent || '').trim().slice(0, 14), rect: r(n), cs: cs(n, ['margin', 'marginTop', 'alignSelf', 'height']), parentCls: String(n.parentElement.className).slice(0, 40) })),
  };
});

const out = { hero: await dump() };
const row = await page.$('[data-session-id], .YDXeBa_sessionRow');
if (row) { await row.click().catch(() => {}); await page.waitForTimeout(2000); out.conv = await dump(); }
writeFileSync('.tmp/header-measure.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1).slice(0, 6000));
await page.screenshot({ path: '.tmp/header-desktop.png' });
await browser.close();
