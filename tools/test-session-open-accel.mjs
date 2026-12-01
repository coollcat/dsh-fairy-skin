import assert from 'node:assert/strict';
import { installSessionOpenAccel, sessionOpenAccelStats } from '../lib/session-open-accel.js';

class FakeWebController {
  calls = [];

  async *follow(request, signal) {
    this.calls.push({ request, signal });
    yield { type: 'snapshot', request };
  }
}

const cleanups = [];
const ctx = {
  effect(install) {
    const cleanup = install();
    if (typeof cleanup === 'function') cleanups.push(cleanup);
  },
};
const controller = { webController: new FakeWebController() };
const proto = Object.getPrototypeOf(controller.webController);
const original = proto.follow;
const signal = new AbortController().signal;

assert.equal(installSessionOpenAccel(ctx, controller), true);
assert.notEqual(proto.follow, original);
// A reload stacks a fresh wrapper and disposes innermost-first, so the
// outermost install must remain the one that answers.
assert.equal(installSessionOpenAccel(ctx, controller), true, 'repeat install stacks');
for (const fn of cleanups.splice(0).reverse()) fn();
installSessionOpenAccel(ctx, controller);

const requested = { activate: true, assistantStream: true, maxMessages: 50 };
const first = await Array.fromAsync(controller.webController.follow(requested, signal));
assert.equal(first.length, 1);
assert.equal(controller.webController.calls[0].request.activate, false);
assert.equal(controller.webController.calls[0].request.assistantStream, true);
assert.equal(controller.webController.calls[0].request.maxMessages, 50);
assert.equal(controller.webController.calls[0].signal, signal);
assert.equal(requested.activate, true, 'caller request is not mutated');

await Array.fromAsync(controller.webController.follow({ activate: false }, signal));
await Array.fromAsync(controller.webController.follow({ assistantStream: true }, signal));
assert.deepEqual(sessionOpenAccelStats(controller), { requests: 3, forcedPassive: 1, preserved: 2 });

for (const cleanup of cleanups.splice(0).reverse()) cleanup();
assert.equal(proto.follow, original);
assert.equal(proto[Symbol.for('fairy-skin.session-open-accel.v1')], undefined);
assert.equal(sessionOpenAccelStats(controller), null);
assert.equal(installSessionOpenAccel(ctx, {}), false, 'missing controller leaves stock behavior alone');
assert.equal(installSessionOpenAccel(ctx, { webController: {} }), false, 'unexpected shape is ignored');

console.log('test-session-open-accel: ok');
