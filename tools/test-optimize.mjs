// Route-level test for the composer prompt-optimizer endpoint: real handler,
// no DSH boot. The model call is a fake llm service, so no credentials or
// network are needed. Run: node tools/test-optimize.mjs
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { callRoute, createHostCtx, withTempHome } from './support/host-test.mjs';
import { resolveDshInstallDir } from './support/dsh.mjs';

await withTempHome('fairy-optimize-', async (tempHome) => {
  // The optimizer resolves its LLM helper through the running DSH entry point.
  process.argv[1] = join(resolveDshInstallDir(), 'lib', 'bin.js');
  const skin = await import('../lib/index.js');

  const calls = [];
  const systems = [];
  const llm = {
    prepareCall: async (config) => {
      calls.push(config);
      return {
        config,
        stream: async function* (options) {
          systems.push(options.system);
          yield { type: 'text-delta', index: 0, text: '改写后的提示词' };
        },
      };
    },
  };
  const defaults = { currentSelection: () => ({ provider: 'default-p', model: 'default-m' }) };
  const get = (name) => (name === 'llm' ? llm : name === 'agentDefaultModel' ? defaults : null);

  const ctx = createHostCtx({ get });
  skin.apply(ctx);
  const route = ctx.routes.find((r) => r.path === '/fairy-skin/optimize-prompt' && r.kind === 'exact');
  assert.ok(route, 'optimize-prompt route registered');
  const settingsRoute = ctx.routes.find((r) => r.path === '/fairy-skin/settings' && r.kind === 'exact');
  assert.ok(settingsRoute, 'settings route registered');

  const call = (body, method = 'POST', headers = {}) => callRoute(route, {
    method,
    body,
    headers: { 'sec-fetch-site': 'same-origin', ...headers },
    url: '/fairy-skin/optimize-prompt',
  });

  // GET is not a write; the optimizer only accepts POST.
  let res = await call(undefined, 'GET');
  assert.equal(res.status, 405);
  assert.equal(res.headers.allow, 'POST');

  // Cross-site writes are rejected before the body is read.
  res = await call(JSON.stringify({ text: 'hi' }), 'POST', { 'sec-fetch-site': 'cross-site' });
  assert.equal(res.status, 403);
  assert.deepEqual(JSON.parse(res.payload), { ok: false, error: 'cross-origin request' });

  // Malformed and empty bodies never reach the model.
  res = await call('not json');
  assert.equal(res.status, 400);
  res = await call(JSON.stringify({ text: '   ' }));
  assert.equal(res.status, 400);
  res = await call(JSON.stringify({ text: 'x'.repeat(12001) }));
  assert.equal(res.status, 413);

  // Session ids outside [A-Za-z0-9_-] are dropped, not passed to the provider.
  res = await call(JSON.stringify({ text: 'hi', sessionId: 'bad id!' }));
  assert.notEqual(res.status, 400);

  // Model resolution: the live composer selection wins over the global default.
  calls.length = 0;
  res = await call(JSON.stringify({ text: 'hi', model: { provider: 'live-p', model: 'live-m' } }));
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.payload), { ok: true, text: '改写后的提示词' });
  assert.equal(calls[0].provider, 'live-p');
  assert.equal(calls[0].model, 'live-m');
  assert.match(systems[0], /deterministic ones/i);
  assert.match(systems[0], /Expand vague/i);
  assert.match(systems[0], /acceptance criteria/i);

  calls.length = 0;
  await call(JSON.stringify({ text: 'hi' }));
  assert.equal(calls[0].provider, 'default-p');
  assert.equal(calls[0].model, 'default-m');

  calls.length = 0;
  await call(JSON.stringify({ text: 'hi', model: { provider: 'bad p', model: 'ok' } }));
  assert.equal(calls[0].provider, 'default-p');

  // An explicit Fairy setting overrides the live selection on the host.
  const settingsFile = join(tempHome, 'storages', 'fairy-skin', 'settings.json');
  mkdirSync(join(settingsFile, '..'), { recursive: true });
  writeFileSync(settingsFile, JSON.stringify({ optimizeProvider: 'fixed-p', optimizeModel: 'fixed-m' }));
  calls.length = 0;
  res = await call(JSON.stringify({ text: 'hi', model: { provider: 'live-p', model: 'live-m' } }));
  assert.equal(res.status, 200);
  assert.equal(calls[0].provider, 'fixed-p');
  assert.equal(calls[0].model, 'fixed-m');

  // The settings route keeps the two optimizer fields.
  res = await callRoute(settingsRoute, { method: 'GET', headers: { 'sec-fetch-site': 'same-origin' } });
  const saved = JSON.parse(res.payload).settings;
  assert.equal(saved.optimizeProvider, 'fixed-p');
  assert.equal(saved.optimizeModel, 'fixed-m');
});

console.log('[fairy-skin] optimize-prompt route: validation + model resolution ok');
