// Shared fixtures for host route tests: real plugin handlers with a disposable
// DSH_HOME and minimal webServer/request/response doubles; no DSH boot.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

export async function withTempHome(prefix, run) {
  const home = mkdtempSync(join(tmpdir(), prefix));
  const hadHome = Object.prototype.hasOwnProperty.call(process.env, 'DSH_HOME');
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    return await run(home);
  } finally {
    if (hadHome) process.env.DSH_HOME = savedHome;
    else delete process.env.DSH_HOME;
    rmSync(home, { recursive: true, force: true });
  }
}

export function createHostCtx({
  logger = { warn() {} },
  effect = (fn) => fn(),
  get,
  services = {},
  origin = 'http://127.0.0.1:3080',
} = {}) {
  const routes = [];
  const listeners = new Map();
  return {
    logger,
    effect,
    webServer: {
      register: (route) => { routes.push(route); return () => {}; },
      getOrigin: () => origin,
    },
    on: (name, fn) => { listeners.set(name, fn); },
    plugin: () => {},
    get: get || ((name) => services[name]),
    routes,
    listeners,
  };
}

export function makeReq({ method = 'GET', body, headers = {}, url } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
  req.method = method;
  req.headers = headers;
  if (url !== undefined) req.url = url;
  return req;
}

export function makeRes() {
  return {
    status: 0, headers: {}, payload: '', ended: false,
    writeHead(status, headers = {}) { this.status = status; this.headers = headers; return this; },
    end(chunk) { this.payload = chunk === undefined ? '' : String(chunk); this.ended = true; },
    destroy() {},
  };
}

export async function callRoute(route, { method = 'GET', body, headers = {}, url } = {}) {
  const res = makeRes();
  await route.handler(makeReq({ method, body, headers, url }), res);
  return res;
}
