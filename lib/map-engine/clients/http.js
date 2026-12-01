/** Fetch helper: every external client combines timeoutMs with the tool AbortSignal. */
export function combineTimeout(signal, timeoutMs, provider) {
  const controller = new AbortController();
  let timer;
  const forward = () => controller.abort(signal?.reason ?? new DOMException('The operation was aborted', 'AbortError'));
  if (signal?.aborted) forward();
  else signal?.addEventListener('abort', forward, { once: true });
  timer = setTimeout(() => {
    controller.abort(new Error(`${provider} request timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forward);
    },
  };
}

export async function fetchJson(url, options) {
  const {
    signal,
    timeoutMs,
    provider,
    fetchImpl = globalThis.fetch,
    headers = {},
    method = 'GET',
    body,
    networkHint = '请检查网络连接，或配置高德 AMAP_API_KEY。',
  } = options;
  const timeout = combineTimeout(signal, timeoutMs, provider);
  try {
    let response;
    try {
      response = await fetchImpl(url, {
        signal: timeout.signal,
        method,
        headers: { Accept: 'application/json', ...headers },
        ...(body === undefined ? {} : { body }),
      });
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      if (timeout.signal.aborted) throw timeout.signal.reason ?? error;
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${provider} 服务请求失败（${reason}）。${networkHint}`);
    }
    if (!response.ok) {
      throw new Error(`${provider} HTTP ${response.status}: ${response.statusText || 'request failed'}`);
    }
    try {
      return await response.json();
    } catch (error) {
      if (timeout.signal.aborted) throw timeout.signal.reason ?? error;
      throw new Error(`${provider} 返回了无效 JSON（${error instanceof Error ? error.message : String(error)}）。${networkHint}`);
    }
  } finally {
    timeout.dispose();
  }
}
