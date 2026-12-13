// Shared browser bootstrap for live DOM and visual tools. Resolution is
// deliberately dependency-free so the repository need not carry Playwright.
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { globalModuleRoots, requireAt } from './dsh.mjs';
import { HOST_CLASS_FAMILIES } from '../../lib/shared/host-classes.js';

const here = dirname(fileURLToPath(import.meta.url));

function tryPlaywright(anchor) {
  const requireFromAnchor = requireAt(anchor);
  for (const specifier of ['playwright', 'playwright-core']) {
    try {
      return requireFromAnchor.resolve(specifier);
    } catch { /* try the next package */ }
  }
  // The Playwright MCP package normally owns the actual Playwright dependency.
  try {
    const mcpManifest = requireFromAnchor.resolve('@playwright/mcp/package.json');
    const requireFromMcp = createRequire(mcpManifest);
    for (const specifier of ['playwright', 'playwright-core']) {
      try {
        return requireFromMcp.resolve(specifier);
      } catch { /* try the next package */ }
    }
  } catch { /* MCP is optional */ }
  return null;
}

function explicitPlaywright(value) {
  const target = resolve(value);
  try {
    if (statSync(target).isDirectory()) {
      const manifest = join(target, 'package.json');
      if (existsSync(manifest)) {
        try {
          const requireFromPackage = createRequire(manifest);
          return requireFromPackage.resolve('.');
        } catch { /* not a package directory; treat it as a module root */ }
      }
      return tryPlaywright(join(target, '__playwright_resolver__.cjs'));
    }
    return target;
  } catch {
    return tryPlaywright(join(target, '__playwright_resolver__.cjs'));
  }
}

export async function loadChromium({
  env = process.env,
  argv = process.argv,
  execPath = process.execPath,
  home = homedir(),
} = {}) {
  const explicit = env.PLAYWRIGHT_MODULE || env.PLAYWRIGHT_PATH;
  const entries = [];
  if (explicit) entries.push(explicitPlaywright(explicit));

  const anchors = [here, argv[1], execPath];
  const roots = globalModuleRoots({ env, home, execPath });
  anchors.push(...roots.map((root) => join(root, '__playwright_resolver__.cjs')));
  anchors.push(...roots.map((root) => join(root, '@playwright', 'mcp', 'package.json')));
  for (const anchor of anchors.filter(Boolean)) entries.push(tryPlaywright(anchor));

  const mcpDir = env.PLAYWRIGHT_MCP_DIR;
  if (mcpDir) entries.push(tryPlaywright(join(resolve(mcpDir), '__playwright_resolver__.cjs')));

  const entry = entries.filter(Boolean)[0];
  if (!entry) {
    throw new Error('cannot resolve playwright; install it or set PLAYWRIGHT_MODULE to its package directory');
  }
  const module = await import(pathToFileURL(entry).href);
  const chromium = module.chromium || module.default?.chromium;
  if (!chromium || typeof chromium.launch !== 'function') {
    throw new Error(`playwright module has no chromium launcher: ${entry}`);
  }
  return chromium;
}

function firstExisting(values) {
  return values.find((value) => {
    try {
      return statSync(value).isFile();
    } catch {
      return false;
    }
  });
}

export function resolveChromePath(env = process.env) {
  if (env.CHROME_PATH) return env.CHROME_PATH;
  const candidates = [
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  if (env.PROGRAMFILES) candidates.push(join(env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  if (env.LOCALAPPDATA) candidates.push(join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  return firstExisting(candidates);
}

export function browserConfig({ env = process.env, home = homedir() } = {}) {
  const base = (env.BASE_URL || 'http://127.0.0.1:3080').replace(/\/+$/, '');
  const tokenFile = join(home, '.dsh-app-remote', 'web.token');
  const token = env.TOKEN || (existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '');
  return { base, token, tokenFile, chromePath: resolveChromePath(env) };
}

export async function authenticate(base, token) {
  const response = await fetch(base + '/?token=' + encodeURIComponent(token), { redirect: 'manual' });
  const cookie = response.headers.get('set-cookie');
  let name;
  let value;
  if (cookie) {
    const pair = cookie.split(';')[0];
    const separator = pair.indexOf('=');
    name = pair.slice(0, separator);
    value = pair.slice(separator + 1);
  }
  return { status: response.status, cookie, name, value };
}

export async function addAuthCookie(context, base, auth) {
  await context.addCookies([{ name: auth.name, value: auth.value, url: base }]);
}

/**
 * Expose the host-class alias helper to page scripts:
 *   window.__hostSel('an3WzG_header') -> ':is(.an3WzG_header,.wSkVaW_header)'
 * Live tests can then keep readable `family_local` names while matching
 * whichever DSH build the server runs.
 */
export async function addHostClassInit(target) {
  await target.addInitScript((families) => {
    const aliases = new Map();
    for (const group of families) for (const family of group) aliases.set(family, group);
    const names = (token) => {
      const index = token.lastIndexOf('_');
      const family = index > 0 ? token.slice(0, index) : '';
      const local = index > 0 ? token.slice(index + 1) : token;
      const group = family && local ? aliases.get(family) : null;
      return group ? group.map((name) => `${name}_${local}`) : [token];
    };
    window.__hostClassNames = names;
    window.__hostSel = (token) => {
      const list = names(token);
      return list.length === 1 ? `.${list[0]}` : `:is(${list.map((name) => `.${name}`).join(',')})`;
    };
  }, HOST_CLASS_FAMILIES);
}

export async function launchBrowser({ chromium, env = process.env, chromePath } = {}) {
  chromium ||= await loadChromium({ env });
  chromePath ??= resolveChromePath(env);
  // Some hosts mount /tmp as a quota-limited tmpfs. Chrome profiles and code
  // caches need ordinary writable temp space; default to the user's cache.
  const tmpdir = env.TMPDIR || join(homedir(), '.cache', 'dsh-fairy-playwright');
  mkdirSync(tmpdir, { recursive: true });
  process.env.TMPDIR = tmpdir;
  // Headless CI/VM environments may expose an unusable GPU process. GenUI's
  // WebGL map has a list/coordinate fallback, so keep browser regressions
  // deterministic by disabling hardware GPU in the test launcher.
  return chromium.launch({
    headless: true,
    args: ['--disable-gpu', '--disable-dev-shm-usage'],
    env: { ...env, TMPDIR: tmpdir },
    ...(chromePath ? { executablePath: chromePath } : {}),
  });
}
