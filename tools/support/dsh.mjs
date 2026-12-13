// Shared install discovery for tools that need modules shipped with DSH.
// No machine-specific absolute paths: prefer DSH_INSTALL_DIR, then the running
// entry point/executable, then conventional global npm locations.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, delimiter, isAbsolute, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DSH_PACKAGE = '@deepseek-ai/dsh';
const here = dirname(fileURLToPath(import.meta.url));

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function realpathOrResolve(value) {
  try {
    return realpathSync(value);
  } catch {
    return resolve(value);
  }
}

function isDshRoot(dir) {
  try {
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return manifest.name === DSH_PACKAGE;
  } catch {
    return false;
  }
}

function packageRootFrom(start) {
  if (!start) return null;
  let current = realpathOrResolve(start);
  try {
    if (statSync(current).isFile()) current = dirname(current);
  } catch {
    // A missing JS/package entry still gives us a useful directory anchor.
    if (/\.[cm]?js$/i.test(current) || current.endsWith('package.json')) current = dirname(current);
  }
  while (true) {
    if (isDshRoot(current)) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function globalModuleRoots({
  env = process.env,
  home = homedir(),
  execPath = process.execPath,
  nodeVersion = process.versions.node,
} = {}) {
  const roots = [];
  const add = (value) => { if (value) roots.push(resolve(value)); };
  for (const entry of String(env.NODE_PATH || '').split(delimiter)) add(entry);
  for (const key of ['npm_config_prefix', 'PREFIX']) {
    const prefix = env[key];
    if (prefix) {
      add(join(prefix, 'lib', 'node_modules'));
      add(join(prefix, 'lib64', 'node_modules'));
    }
  }
  const execDir = dirname(execPath);
  add(join(execDir, '..', 'lib', 'node_modules'));
  add(join(execDir, '..', 'lib64', 'node_modules'));
  add(join(home, '.npm-global', 'lib', 'node_modules'));
  add(join(home, '.npm', 'global', 'lib', 'node_modules'));
  add(join(home, '.local', 'lib', 'node_modules'));
  add(join(home, '.nvm', 'versions', 'node', nodeVersion, 'lib', 'node_modules'));
  add(join(home, '.volta', 'tools', 'image', 'node', nodeVersion, 'lib', 'node_modules'));
  if (env.APPDATA) add(join(env.APPDATA, 'npm', 'node_modules'));
  return unique(roots);
}

export function requireAt(anchor) {
  return createRequire(pathToFileURL(resolve(anchor)).href);
}

export function dshInstallCandidates({
  env = process.env,
  argv = process.argv,
  execPath = process.execPath,
  home = homedir(),
  nodeVersion = process.versions.node,
} = {}) {
  const candidates = [];
  const add = (value) => { if (value) candidates.push(realpathOrResolve(value)); };
  add(env.DSH_INSTALL_DIR);
  add(env.DSH_BIN);
  add(packageRootFrom(argv[1]));
  add(packageRootFrom(execPath));

  const roots = globalModuleRoots({ env, home, execPath, nodeVersion });
  for (const root of roots) add(join(root, ...DSH_PACKAGE.split('/')));

  const anchors = [here, argv[1], execPath, ...roots.map((root) => join(root, '__dsh_tool_resolver__.cjs'))];
  for (const anchor of anchors.filter(Boolean)) {
    try {
      add(packageRootFrom(requireAt(anchor).resolve(`${DSH_PACKAGE}/package.json`)));
    } catch { /* try the next anchor */ }
  }
  return unique(candidates);
}

export function resolveDshInstallDir(options = {}) {
  const found = dshInstallCandidates(options).find(isDshRoot);
  if (!found) {
    const envDir = options.env?.DSH_INSTALL_DIR || process.env.DSH_INSTALL_DIR;
    throw new Error(`cannot locate ${DSH_PACKAGE}; set DSH_INSTALL_DIR${envDir ? ` (received ${envDir})` : ''}`);
  }
  return found;
}

export function resolveDshModule(specifier, options = {}) {
  const installDir = options.installDir ? resolve(options.installDir) : resolveDshInstallDir(options);
  const env = options.env || process.env;
  const argv = options.argv || process.argv;
  const execPath = options.execPath || process.execPath;
  const anchors = [
    join(installDir, 'package.json'),
    join(installDir, 'lib', 'bin.js'),
    fileURLToPath(import.meta.url),
    argv[1],
    execPath,
    ...globalModuleRoots({ env, home: options.home, execPath, nodeVersion: options.nodeVersion })
      .map((root) => join(root, '__dsh_tool_resolver__.cjs')),
  ];
  for (const anchor of unique(anchors).filter(Boolean)) {
    try {
      return requireAt(anchor).resolve(specifier);
    } catch { /* try the next anchor */ }
  }
  throw new Error(`cannot resolve ${specifier} from DSH install ${installDir}`);
}

export async function importDshModule(specifier, options = {}) {
  return import(pathToFileURL(resolveDshModule(specifier, options)).href);
}
