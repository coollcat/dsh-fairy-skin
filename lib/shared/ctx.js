/**
 * Context service lookup, shared by the host modules.
 *
 * `ctx.get(name)` throws when a plugin did not declare the service in
 * `inject`, and optional integrations must degrade instead of failing the
 * route. Home and the Feishu calendar each carried their own copy of this
 * try/catch.
 */

/**
 * Resolve an optional service.
 *
 * @param ctx - Cordis context.
 * @param name - service name.
 * @returns the service, or undefined when it is absent or refused.
 */
export function service(ctx, name) {
  try {
    if (typeof ctx.get === 'function') return ctx.get(name);
    return ctx[name];
  } catch {
    return undefined;
  }
}
