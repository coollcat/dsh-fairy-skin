// Visual baseline capture for the composer surfaces.
//
//   node tools/visual-baseline.mjs baseline
//   # ... change the skin, rebuild ...
//   node tools/visual-baseline.mjs after
//   node tools/visual-compare.mjs baseline after
//
// Writes <outDir>/measure.json plus w-<width>.png / card-<width>.png for the
// seven widths, a hostile-injection shot at 393 and a forced-compact reading
// at 1440. Same script, same conditions on both sides: a baseline captured
// with different flags is not a baseline.
//
// Env: BASE_URL (default http://127.0.0.1:3080),
//      TOKEN (default: contents of ~/.dsh-app-remote/web.token),
//      CHROME_PATH (default /opt/google/chrome/chrome).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

// This repo carries no playwright dependency of its own. The local
// @playwright/mcp install ships one; the absolute path below is a local
// machine detail, adjust it if the global install moves.
const requireLocal = createRequire('/home/ubuntu/.npm-global/lib/node_modules/@playwright/mcp/package.json');
const { chromium } = requireLocal('playwright');

const outDir = process.argv[2] || 'visual-baseline';
const base = (process.env.BASE_URL || 'http://127.0.0.1:3080').replace(/\/+$/, '');
const tokenFile = path.join(os.homedir(), '.dsh-app-remote/web.token');
const token = process.env.TOKEN || (fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8').trim() : '');
const chromePath = process.env.CHROME_PATH || '/opt/google/chrome/chrome';

if (!token) {
  console.error(`[visual-baseline] no token: set TOKEN or provide ${tokenFile}`);
  process.exit(1);
}

const WIDTHS = [360, 393, 412, 600, 700, 900, 1440];
const HOSTILE_CSS = 'button{min-height:44px !important;height:40px !important;font-size:14px !important;padding:8px 12px !important}'
  + '.fairy-mchip{min-height:26px !important}';

const auth = await fetch(base + '/?token=' + encodeURIComponent(token), { redirect: 'manual' });
const cookie = auth.headers.get('set-cookie');
if (auth.status !== 303 || !cookie) {
  console.error(`[visual-baseline] auth failed: ${base} answered ${auth.status} (expected 303 + cookie)`);
  process.exit(1);
}
const [cookieName, ...cookieValue] = cookie.split(';')[0].split('=');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true, executablePath: chromePath });
const results = {};

const read = () => {
  const one = (sel) => {
    const n = document.querySelector(sel);
    if (!n) return null;
    const r = n.getBoundingClientRect();
    const s = getComputedStyle(n);
    return {
      x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
      display: s.display, gap: s.gap, pad: s.padding, margin: s.margin, radius: s.borderRadius,
      border: s.borderTopWidth + ' ' + s.borderStyle + ' ' + s.borderTopColor,
      bg: s.backgroundColor, color: s.color, font: s.fontSize, line: s.lineHeight,
      box: s.boxSizing, align: s.alignItems,
    };
  };
  const cs = getComputedStyle(document.documentElement);
  return {
    attrs: {
      skin: document.documentElement.getAttribute('data-fairy-skin'),
      theme: document.documentElement.getAttribute('data-fairy-theme'),
      compact: document.documentElement.hasAttribute('data-fairy-compact'),
      media600: matchMedia('(max-width: 600px)').matches,
    },
    tokens: {
      rowH: cs.getPropertyValue('--fairy-row-h').trim(),
      gap: cs.getPropertyValue('--fairy-row-gap').trim(),
      padY: cs.getPropertyValue('--fairy-wing-pad-y').trim(),
      micro: cs.getPropertyValue('--fairy-fs-micro').trim(),
      chipH: cs.getPropertyValue('--fairy-chip-h').trim(),
      rowPadTop: cs.getPropertyValue('--fairy-row-pad-top').trim(),
    },
    nodes: {
      card: one('[data-composer-card]'),
      wingL: one('.fairy-wing-l'), wingR: one('.fairy-wing-r'),
      chips: one('.fairy-mobile-chips'), chip: one('.fairy-mchip'),
      row: one('.fairy-mobile-row'),
      model: one('.fairy-mobile-modelbtn'), think: one('.fairy-mobile-thinkbtn'),
      cmd: one('.fairy-mobile-cmd'), upload: one('.fairy-mobile-upload'),
      send: one('.uV2eYG_primary') || one('[data-slot="conversation.input.right"] button'),
      input: one('[data-composer-input]'),
    },
    a11y: {
      mChips: [...document.querySelectorAll('.fairy-mchip')].map((n) => ({ role: n.getAttribute('role'), tab: n.getAttribute('tabindex') })),
    },
  };
};

for (const w of WIDTHS) {
  const mobile = w <= 600;
  const context = await browser.newContext({
    viewport: { width: w, height: 900 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2, locale: 'zh-CN', colorScheme: 'light',
  });
  await context.addCookies([{ name: cookieName, value: cookieValue.join('='), url: base }]);
  await context.addInitScript(() => { try { localStorage.setItem('dsh-fairy-settings', JSON.stringify({ motion: 'low' })); } catch (e) {} });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-fairy-skin') === 'on', null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(2600);
  for (const t of ['继续', '我知道了', '知道了', 'Continue']) {
    const b = page.getByRole('button', { name: t, exact: true });
    if (await b.count()) { await b.first().click().catch(() => {}); await page.waitForTimeout(200); }
  }
  // Deterministic state: wait for the late plugin values (model label) and for
  // loaded fonts. Without this the footer row mounts mid-capture and the card
  // height differs between runs through timing alone (28px false diff).
  await page.waitForFunction(() => {
    const model = document.querySelector('.fairy-mobile-model');
    const label = model ? model.textContent.trim() : '';
    return Boolean(label) && label !== '模型' && document.fonts.status === 'loaded';
  }, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const clean = await page.evaluate(read);
  await page.screenshot({ path: path.join(outDir, 'w-' + w + '.png') });
  const card = await page.$('[data-composer-card]');
  if (card) await card.screenshot({ path: path.join(outDir, 'card-' + w + '.png') });

  let hostile = null;
  if (w === 393) {
    await page.evaluate((css) => {
      const s = document.createElement('style');
      s.id = 'hostile-probe';
      s.textContent = css;
      document.body.appendChild(s);
    }, HOSTILE_CSS);
    await page.waitForTimeout(300);
    hostile = await page.evaluate(read);
    await page.screenshot({ path: path.join(outDir, 'hostile-393.png') });
  }

  let compactSync = null;
  if (w === 1440) {
    compactSync = await page.evaluate((readFn) => {
      document.documentElement.setAttribute('data-fairy-compact', '');
      return eval('(' + readFn + ')')();
    }, read.toString());
  }

  results[w] = { clean, hostile, compactSync, errors };
  await context.close();
  console.log('captured', w);
}
await browser.close();
fs.writeFileSync(path.join(outDir, 'measure.json'), JSON.stringify(results, null, 2));
console.log('written', path.join(outDir, 'measure.json'));
