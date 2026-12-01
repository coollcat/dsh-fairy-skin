/**
 * Keep opening a Conversation passive.
 *
 * The stock Web client asks every `session.follow` to activate the Host Agent.
 * Activation is intentionally durable: the Agent, its full Session log, scoped
 * projection cells and loop context stay resident until Host restart. Merely
 * reading old Conversations therefore grows the Host working set, and a later
 * `session.create` competes with all of those Agents.
 *
 * Commands already resolve an Agent on demand. This wrapper removes only the
 * automatic activation requested by the read path; prompt/rename/model/queue/
 * cancel/command behavior is unchanged. It patches the live service prototype
 * and restores it when the Fairy plugin is disposed.
 */

const MARK = Symbol.for('fairy-skin.session-open-accel.v1');

/**
 * Install the passive-follow wrapper on one composed Session controller.
 * @param ctx - plugin context that owns the prototype patch lifecycle.
 * @param controller - composed Session controller service instance.
 * @returns whether the private hook was found and wrapped.
 */
export function installSessionOpenAccel(ctx, controller) {
  const web = controller && controller.webController;
  const proto = web && Object.getPrototypeOf(web);
  if (!proto || typeof proto.follow !== 'function') return false;
  // Stack over whatever is installed now: a previous generation's closure is
  // removed by its own disposal, which would otherwise leave this generation
  // with no wrapper at all.
  const original = proto.follow;
  const stats = { requests: 0, forcedPassive: 0, preserved: 0 };
  const wrapped = async function* follow(request, signal) {
    stats.requests += 1;
    if (request && request.activate === true) {
      stats.forcedPassive += 1;
      // Do not mutate the caller's request object; other transport adapters may
      // retain it for diagnostics or replay.
      request = { ...request, activate: false };
    } else {
      stats.preserved += 1;
    }
    yield* original.call(this, request, signal);
  };
  const mark = { stats: () => ({ ...stats }) };
  proto.follow = wrapped;
  proto[MARK] = mark;
  if (typeof ctx?.effect === 'function') {
    ctx.effect(() => () => {
      if (proto.follow === wrapped) proto.follow = original;
      if (proto[MARK] === mark) delete proto[MARK];
    });
  }
  try {
    process.stdout.write('[fairy-skin] passive session open enabled\n');
  } catch {
    /* a closed stdout must not break the Host */
  }
  return true;
}

/** Read passive-follow counters for diagnostics without exposing Session data. */
export function sessionOpenAccelStats(controller) {
  try {
    const web = controller && controller.webController;
    const mark = web && Object.getPrototypeOf(web)?.[MARK];
    return mark === undefined ? null : mark.stats();
  } catch {
    return null;
  }
}
