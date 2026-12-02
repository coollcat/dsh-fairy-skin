// Route-level test for the subscription-balance endpoint: real handler,
// mocked credential service and fetch, no DSH boot.
// Covers the credential-only provider list (`GET /fairy-skin/balance`) and the
// legacy per-provider detail route (`?provider=<id>`).
// Run: node tools/test-balance.mjs
import assert from 'node:assert/strict';
import { callRoute, createHostCtx, withTempHome } from './support/host-test.mjs';

const OPENCODEGO_KEY = 'test-opencodego-key';
const DEEPSEEK_KEY = 'test-deepseek-key';
const SECRETS = [OPENCODEGO_KEY, DEEPSEEK_KEY];
const keys = {
  OPENCODEGO_API_KEY: OPENCODEGO_KEY,
  DEEPSEEK_API_KEY: DEEPSEEK_KEY,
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

// The mock reads `keys` live, so nested cases can drop one credential without
// rebuilding the context.
const hostCtx = () => createHostCtx({
  get: (name) => (name === 'credentials' ? {
    resolve: async (ref) => (keys[ref] ? { value: keys[ref] } : null),
  } : null),
});

// Response bodies must never carry credential material (the exact deepEqual
// checks below also pin the shape, but keep the security point explicit).
function assertNoKey(payload, label) {
  for (const secret of SECRETS) {
    assert.ok(!payload.includes(secret), `${label}: key never in response`);
  }
}

await withTempHome('fairy-balance-test-', async () => {
  const skin = await import('../lib/index.js');
  const ctx = hostCtx();
  skin.apply(ctx);

  const route = ctx.routes.find((r) => r.path === '/fairy-skin/balance' && r.kind === 'exact');
  assert.ok(route, 'balance route registered');
  const call = (url, method = 'GET') => callRoute(route, { url, method });

  // No provider parameter: credential-presence list, never an upstream call.
  let res = await call('/fairy-skin/balance');
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.payload), {
    ok: true,
    providers: [
      { id: 'opencodego', available: true },
      { id: 'deepseek', available: true },
    ],
  });
  assert.equal(calls.length, 0, 'availability list never calls upstream');
  assertNoKey(res.payload, 'availability list');

  // Legacy detail contract is untouched: unknown (and empty) provider ids are
  // rejected without a network call.
  res = await call('/fairy-skin/balance?provider=evil');
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.payload), { ok: false, error: 'unknown-provider' });
  res = await call('/fairy-skin/balance?provider=');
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
  assertNoKey(res.payload, 'opencodego detail');
  const ogCall = calls.find((c) => c.url.includes('opencode.ai'));
  assert.equal(ogCall.init.headers.authorization, 'Bearer ' + OPENCODEGO_KEY);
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
  assertNoKey(res.payload, 'deepseek detail');

  // method guard (same constraint as before the list existed)
  res = await call('/fairy-skin/balance?provider=deepseek', 'POST');
  assert.equal(res.status, 405);
  assert.equal(res.headers.allow, 'GET, HEAD');
  res = await call('/fairy-skin/balance', 'POST');
  assert.equal(res.status, 405, 'listing route keeps the GET/HEAD-only guard');

  // Only one provider configured: the list reports just that one, and a
  // detail request for the missing one still fails instead of fabricating 0.
  await withTempHome('fairy-balance-one-', async () => {
    keys.DEEPSEEK_API_KEY = '';
    const fresh = await import('../lib/index.js?one-provider');
    const freshCtx = hostCtx();
    fresh.apply(freshCtx);
    const freshRoute = freshCtx.routes.find((r) => r.path === '/fairy-skin/balance' && r.kind === 'exact');
    assert.ok(freshRoute, 'fresh balance route registered');
    calls.length = 0;

    res = await callRoute(freshRoute, { url: '/fairy-skin/balance' });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.payload), {
      ok: true,
      providers: [
        { id: 'opencodego', available: true },
        { id: 'deepseek', available: false },
      ],
    });
    assert.equal(calls.length, 0, 'one-provider list never calls upstream');
    assertNoKey(res.payload, 'one-provider list');

    res = await callRoute(freshRoute, { url: '/fairy-skin/balance?provider=deepseek' });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.payload), { ok: false, error: 'fetch-failed' }, 'missing key never fabricates a zero');
    assert.equal(calls.length, 0, 'missing credential short-circuits before fetch');
  });

  // The mirror case: only DeepSeek configured.
  await withTempHome('fairy-balance-deepseek-', async () => {
    keys.OPENCODEGO_API_KEY = '';
    keys.DEEPSEEK_API_KEY = DEEPSEEK_KEY;
    const fresh = await import('../lib/index.js?one-deepseek');
    const freshCtx = hostCtx();
    fresh.apply(freshCtx);
    const freshRoute = freshCtx.routes.find((r) => r.path === '/fairy-skin/balance' && r.kind === 'exact');
    assert.ok(freshRoute, 'fresh balance route registered');
    calls.length = 0;

    res = await callRoute(freshRoute, { url: '/fairy-skin/balance' });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.payload), {
      ok: true,
      providers: [
        { id: 'opencodego', available: false },
        { id: 'deepseek', available: true },
      ],
    });
    assert.equal(calls.length, 0, 'one-provider list never calls upstream');
    assertNoKey(res.payload, 'deepseek-only list');
  });

  // Neither provider configured: both unavailable, no upstream calls, no keys.
  await withTempHome('fairy-balance-none-', async () => {
    keys.OPENCODEGO_API_KEY = '';
    keys.DEEPSEEK_API_KEY = '';
    const fresh = await import('../lib/index.js?no-providers');
    const freshCtx = hostCtx();
    fresh.apply(freshCtx);
    const freshRoute = freshCtx.routes.find((r) => r.path === '/fairy-skin/balance' && r.kind === 'exact');
    assert.ok(freshRoute, 'fresh balance route registered');
    calls.length = 0;

    res = await callRoute(freshRoute, { url: '/fairy-skin/balance' });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.payload), {
      ok: true,
      providers: [
        { id: 'opencodego', available: false },
        { id: 'deepseek', available: false },
      ],
    });
    assert.equal(calls.length, 0, 'empty list never calls upstream');
    assertNoKey(res.payload, 'empty list');

    for (const id of ['opencodego', 'deepseek']) {
      res = await callRoute(freshRoute, { url: `/fairy-skin/balance?provider=${id}` });
      assert.equal(res.status, 200);
      assert.deepEqual(JSON.parse(res.payload), { ok: false, error: 'fetch-failed' });
    }
    assert.equal(calls.length, 0, 'no credential means no upstream request');
  });
});

console.log('balance route: all assertions passed');
