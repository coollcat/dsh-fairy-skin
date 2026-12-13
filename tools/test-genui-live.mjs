// Live new-conversation GenUI smoke test. This sends one real model prompt.
//   node tools/test-genui-live.mjs
// Env: BASE_URL, TOKEN, CHROME_PATH (same defaults as other browser tools).
import assert from 'node:assert/strict';
import { addAuthCookie, authenticate, browserConfig, launchBrowser } from './support/browser.mjs';
import { hostSelector } from '../lib/shared/host-classes.js';

const { base, token, tokenFile } = browserConfig();
if (!token) throw new Error(`no token: set TOKEN or provide ${tokenFile}`);
const auth = await authenticate(base, token);
assert.equal(auth.status, 303, 'token auth must return a cookie');
assert.ok(auth.cookie, 'token auth must set a cookie');

const browser = await launchBrowser();
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    colorScheme: 'light',
  });
  await addAuthCookie(context, base, auth);
  await context.addInitScript(() => {
    try { localStorage.setItem('dsh-fairy-settings', JSON.stringify({ motion: 'low' })); } catch { /* private mode */ }
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('[data-composer-card]', { state: 'visible', timeout: 60000 });
  await page.waitForTimeout(2200);

  // Enter a genuinely new conversation, not an existing session with history.
  const create = page.getByRole('button', { name: '新建会话' }).first();
  if (await create.count()) await create.click();
  await page.waitForTimeout(1200);
  await page.waitForSelector('[data-composer-card]', { state: 'visible', timeout: 30000 });

  const before = await page.locator('.genui-dom-fence, [data-genui-tool]').count();
  const input = page.locator('[data-composer-input]').first();
  await input.click();
  await input.fill('三种方案：A 10分钟/100元，B 20分钟/80元，C 30分钟/60元。请做成一张清晰的对比表并给出推荐。');
  const send = page.locator(`[data-composer-card] button${hostSelector('GRgSLq_primary')}:visible`).first();
  await send.waitFor({ state: 'visible', timeout: 30000 });
  await send.click();

  await page.waitForFunction(
    (previous) => document.querySelectorAll('.genui-dom-fence, [data-genui-tool]').length > previous,
    before,
    { timeout: 150000 },
  );
  await page.waitForFunction(
    () => [...document.querySelectorAll('.genui-dom-fence, [data-genui-tool]')]
      .some((node) => (node.innerText || '').replace(/\s+/g, ' ').trim().length > 10),
    undefined,
    { timeout: 60000 },
  );
  const candidates = await page.locator('.genui-dom-fence, [data-genui-tool]').evaluateAll((nodes) => nodes.map((node) => ({
    className: node.className,
    text: (node.innerText || '').replace(/\s+/g, ' ').trim(),
    html: node.innerHTML.slice(0, 500),
  })));
  const rendered = candidates.filter((entry) => entry.text.length > 10).at(-1);
  assert.ok(rendered, 'GenUI render must contain visible content');
  const text = rendered.text;
  assert.ok(/A|B|C/.test(text), 'GenUI render must contain the comparison data');
  assert.deepEqual(errors, [], 'GenUI rendering must not raise page errors');

  // The removed capsule must not come back: panel specs are inline-only.
  const panelCount = await page.locator('[data-genui-panel]').count();
  assert.equal(panelCount, 0, 'Fairy must not mount the removed GenUI capsule panel');

  console.log(JSON.stringify({
    ok: true,
    newConversation: true,
    proactiveGenui: true,
    renderedText: text.slice(0, 240),
    pageErrors: errors.length,
  }, null, 2));
} finally {
  await browser.close();
}
