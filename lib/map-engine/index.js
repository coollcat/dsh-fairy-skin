// Fairy-owned map engine. Provider/tool behavior is adapted from
// dsh-map-tools@0.7.3 (MIT License, Copyright (c) 2026 HorusJiang).
// See ./NOTICE.md. No legacy config file, settings section, or web route is used.
import { createMapClients } from './clients/index.js';
import { normalizeMapConfig } from './config.js';
import { loadDefineTool } from './load-define-tool.js';
import { createMapToolDefinitions, registerMapToolDefinitions } from './tools/index.js';

export async function installMapEngine(ctx, options = {}) {
  const { getConfig, fetchImpl, now } = options;
  if (typeof getConfig !== 'function') throw new TypeError('installMapEngine requires { getConfig }');
  if (!ctx || typeof ctx.plugin !== 'function') throw new TypeError('installMapEngine requires a Cordis context');
  const defineTool = options.defineTool ?? await loadDefineTool();
  if (typeof defineTool !== 'function') throw new TypeError('defineTool must be a function');

  let scope;
  let resolveScope;
  let rejectScope;
  const scopeReady = new Promise((resolve, reject) => { resolveScope = resolve; rejectScope = reject; });
  let disposed = false;
  let disposeCurrent = () => {};
  let queue = Promise.resolve();

  const reload = () => {
    const run = queue.then(async () => {
      if (disposed) throw new Error('fairy map engine is disposed');
      const activeScope = await scopeReady;
      if (disposed) throw new Error('fairy map engine is disposed');
      const config = normalizeMapConfig(await getConfig());
      if (disposed) throw new Error('fairy map engine is disposed');
      const clients = createMapClients(config, { fetchImpl, now });
      let definitions;
      try {
        definitions = createMapToolDefinitions(defineTool, clients);
      } catch (error) {
        clients.dispose();
        throw error;
      }
      if (disposed) {
        clients.dispose();
        throw new Error('fairy map engine is disposed');
      }
      const previous = disposeCurrent;
      disposeCurrent = () => {};
      previous();
      let unregister;
      try {
        unregister = registerMapToolDefinitions(activeScope, definitions);
      } catch (error) {
        clients.dispose();
        throw error;
      }
      disposeCurrent = () => {
        unregister();
        clients.dispose();
      };
      return true;
    });
    queue = run.catch(() => undefined);
    return run;
  };

  const child = ctx.plugin({
    name: 'fairy-map-engine',
    inject: ['tools'],
    async apply(childScope) {
      scope = childScope;
      resolveScope(childScope);
      try {
        await reload();
      } catch (error) {
        rejectScope(error);
        throw error;
      }
      return () => {
        disposed = true;
        const dispose = disposeCurrent;
        disposeCurrent = () => {};
        dispose();
      };
    },
  });
  if (!child || typeof child.dispose !== 'function') throw new Error('ctx.plugin() did not return a disposable child');

  const rawDispose = child.dispose.bind(child);
  let disposing;
  const controller = {
    reload,
    dispose() {
      if (disposing) return disposing;
      disposed = true;
      disposing = (async () => {
        await queue.catch(() => undefined);
        await rawDispose();
      })();
      return disposing;
    },
  };
  if (Symbol.asyncDispose) controller[Symbol.asyncDispose] = controller.dispose;
  return controller;
}
