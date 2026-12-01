// Route-level test for the subscription-balance endpoint: real handler,
// mocked credential service and fetch, no DSH boot.
// Run: node tools/test-balance.mjs
import assert from 'node:assert/strict';
import { callRoute, createHostCtx, withTempHome } from './support/host-test.mjs';

const keys = {
  OPENCODEGO_API_KEY: 'test-opencodego-key',
  DEEPSEEK_API_KEY: 'test-deepseek-key',
};
const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  if (url.includes('opencode.ai')) {
    return {
      ok: true,
      json: async () => ({ usage: {
        rolling: { status: 'ok', percent: 0, resetsAt: '2026-11-22T00:00:00.000Z' },
        weekly: { status: 'ok', percent: 31, resetsAt: '2026-11-23T00:00:00.000Z' },
        monthly: { status: 'ok', percent: 61, resetsAt: '2026-12-01T00:00:00.000Z' },
      } }),
    };
  }
  if (url.includes('api.deepseek.com')) {
    return {
      ok: true,
      json: async () => ({ is_available: true, balance_infos: [
        { currency: 'CNY', total_balance: '8.52', granted_balance: '0.00', topped_up_balance: '8.52' },
      ] }),
    };
  }
  return { ok: false, json: async () => ({}) };
};

await withTempHome('fairy-balance-test-', async () => {
  const skin = await import('../lib/index.js');
  const ctx = createHostCtx({
    get: (name) => (name === 'credentials' ? {
      resolve: async (ref) => (keys[ref] ? { value: keys[ref] } : null),
    } : null),
  });
  skin.apply(ctx);

  const route = ctx.routes.find((r) => r.path === '/fairy-skin/balance' && r.kind === 'exact');
  assert.ok(route, 'balance route registered');
  const call = (url, method = 'GET') => callRoute(route, { url, method });

  // unknown provider is rejected without a network call
  let res = await call('/fairy-skin/balance?provider=evil');
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.payload), { ok: false, error: 'unknown-provider' });
  assert.equal(calls.length, 0);

  // opencodego: quota windows, browser UA, bearer key present but never returned
  res = await call('/fairy-skin/balance?provider=opencodego');
  let body = JSON.parse(res.payload);
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.value.kind, 'quota');
  assert.deepEqual(body.value.windows.map((w) => [w.kind, w.used]), [
    ['rolling', 0], ['weekly', 31], ['monthly', 61],
  ]);
  assert.ok(!res.payload.includes(keys.OPENCODEGO_API_KEY), 'key never in response');
  const ogCall = calls.find((c) => c.url.includes('opencode.ai'));
  assert.equal(ogCall.init.headers.authorization, 'Bearer ' + keys.OPENCODEGO_API_KEY);
  assert.ok(String(ogCall.init.headers['user-agent']).startsWith('Mozilla/'), 'browser UA set for opencode.ai');

  // deepseek: money balance summed from granted + topped_up
  res = await call('/fairy-skin/balance?provider=deepseek');
  body = JSON.parse(res.payload);
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.value.kind, 'money');
  assert.equal(body.value.available, true);
  assert.deepEqual(body.value.balances, [
    { currency: 'CNY', total: 8.52, granted: 0, toppedUp: 8.52 },
  ]);
  assert.ok(!res.payload.includes(keys.DEEPSEEK_API_KEY), 'key never in response');

  // method guard
  res = await call('/fairy-skin/balance?provider=deepseek', 'POST');
  assert.equal(res.status, 405);

  // A fresh module avoids the 30s success cache; missing key never fabricates zero.
  await withTempHome('fairy-balance-nokey-', async () => {
    keys.DEEPSEEK_API_KEY = '';
    const fresh = await import('../lib/index.js?nokey');
    const freshCtx = createHostCtx({
      get: (name) => (name === 'credentials' ? { resolve: async (ref) => (keys[ref] ? { value: keys[ref] } : null) } : null),
    });
    fresh.apply(freshCtx);
    const freshRoute = freshCtx.routes.find((r) => r.path === '/fairy-skin/balance');
    res = await callRoute(freshRoute, { url: '/fairy-skin/balance?provider=deepseek' });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.payload), { ok: false, error: 'fetch-failed' }, 'missing key never fabricates a zero');
  });
});

console.log('balance route: all assertions passed');
