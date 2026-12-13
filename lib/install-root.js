/**
 * Locate the running DSH installation.
 *
 * Fairy lives outside DSH's package root, so optional integrations
 * (`@deepseek-ai/dsh-llm`, `@deepseek-ai/dsh-tools`, …) must be resolved from
 * the running installation instead of a bare import.
 *
 * `process.argv[1]` is `<install>/lib/bin.js` for a `dsh` CLI launch, but the
 * Desktop shell starts its own host entry
 * (`…/@deepseek-ai/dsh-desktop-host/lib/index.js`) inside Electron, so walking
 * up from argv[1] never reaches the `@deepseek-ai/dsh` package there. The
 * harness exports the managed `DSH_INSTALL_DIR` in both hosts; the argv walk
 * (and the Desktop runtime root passed as a positional argument) stays as the
 * fallback for launches without it.
 */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DSH_PACKAGE = '@deepseek-ai/dsh';

function isDshRoot(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name === DSH_PACKAGE;
  } catch {
    return false;
  }
}

function realpathOrResolve(value) {
  try {
    return realpathSync(value);
  } catch {
    return resolve(value);
  }
}

/** Nearest ancestor (or the path itself) whose manifest is `@deepseek-ai/dsh`. */
function packageRootFrom(start) {
  if (!start) return null;
  let current = realpathOrResolve(start);
  try {
    if (statSync(current).isFile()) current = dirname(current);
  } catch {
    // A missing JS/package entry still gives a useful directory anchor.
    if (/\.[cm]?js$/i.test(current) || current.endsWith('package.json')) current = dirname(current);
  }
  for (;;) {
    if (isDshRoot(current)) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/**
 * The `@deepseek-ai/dsh` package directory of this process, or null.
 *
 * @param {{ env?: Record<string, string | undefined>, argv?: string[], execPath?: string, entrypoint?: string }} [options]
 */
export function dshInstallDir({ env = process.env, argv = process.argv, execPath = process.execPath, entrypoint } = {}) {
  const candidates = [env.DSH_INSTALL_DIR, packageRootFrom(entrypoint), packageRootFrom(argv[1]), packageRootFrom(execPath)];
  // Desktop passes its runtime root as a positional argument after the host
  // entry; that directory's node_modules holds the dsh package.
  for (const arg of argv.slice(1)) {
    if (typeof arg !== 'string' || arg === '') continue;
    candidates.push(join(resolve(arg), 'node_modules', ...DSH_PACKAGE.split('/')));
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    const dir = realpathOrResolve(candidate);
    if (isDshRoot(dir)) return dir;
  }
  return null;
}

/**
 * Resolve a module shipped with the running DSH installation.
 *
 * @param {string} specifier package name or subpath
 * @returns {string} absolute module entry path
 */
export function resolveFromDsh(specifier) {
  const root = dshInstallDir();
  if (!root) throw new Error(`cannot locate ${DSH_PACKAGE}; set DSH_INSTALL_DIR`);
  return createRequire(pathToFileURL(join(root, 'lib', 'bin.js')).href).resolve(specifier);
}
