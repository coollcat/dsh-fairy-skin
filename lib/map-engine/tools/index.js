import { createConsolidatedToolDefinitions } from './consolidated.js';

// Four tools, grouped by what the user is asking for rather than by vendor
// endpoint. The previous twelve (four route modes plus one tool per extra)
// cost every turn in the tool list; low-frequency abilities now share the
// `fairy_map_util` action switch. The old modules stay in the tree as the
// implementation reference and for tests, they are just no longer registered.
export function createMapToolDefinitions(defineTool, clients) {
  return createConsolidatedToolDefinitions(defineTool, clients);
}

export function registerMapToolDefinitions(ctx, definitions) {
  const disposers = [];
  try {
    for (const definition of definitions) disposers.push(ctx.tools.register(definition));
  } catch (error) {
    for (const dispose of disposers.reverse()) dispose();
    throw error;
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const dispose of disposers) dispose();
  };
}
