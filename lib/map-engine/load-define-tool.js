// Fairy is installed outside DSH's package root, so @deepseek-ai/dsh-tools must
// be loaded from the running DSH installation rather than by a bare import.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dshInstallDir } from '../install-root.js';

let cached;

export async function loadDefineTool(entrypoint = process.argv[1]) {
  if (cached) return cached;
  const installDir = dshInstallDir({ entrypoint });
  if (!installDir) {
    throw new Error('无法定位 DSH 安装：请通过 DSH 启动，或在 installMapEngine 中注入 defineTool');
  }
  const require = createRequire(join(installDir, 'package.json'));
  const resolved = require.resolve('@deepseek-ai/dsh-tools');
  const module = await import(pathToFileURL(resolved).href);
  if (typeof module.defineTool !== 'function') {
    throw new Error('当前 DSH 安装未导出 defineTool');
  }
  cached = module.defineTool;
  return cached;
}
