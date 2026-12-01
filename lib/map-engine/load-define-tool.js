// Fairy is installed outside DSH's package root, so @deepseek-ai/dsh-tools must
// be loaded from the running DSH entrypoint rather than by a bare static import.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, parse } from 'node:path';
import { pathToFileURL } from 'node:url';

let cached;

export async function loadDefineTool(entrypoint = process.argv[1]) {
  if (cached) return cached;
  if (typeof entrypoint !== 'string' || entrypoint === '') {
    throw new Error('无法定位 DSH 安装：请通过 DSH 启动，或在 installMapEngine 中注入 defineTool');
  }
  let current = dirname(realpathSync(entrypoint));
  const root = parse(current).root;
  for (;;) {
    const manifestPath = join(current, 'package.json');
    if (existsSync(manifestPath)) {
      let manifest;
      try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch { manifest = undefined; }
      if (manifest?.name === '@deepseek-ai/dsh') {
        const require = createRequire(manifestPath);
        const resolved = require.resolve('@deepseek-ai/dsh-tools');
        const module = await import(pathToFileURL(resolved).href);
        if (typeof module.defineTool !== 'function') {
          throw new Error('当前 DSH 安装未导出 defineTool');
        }
        cached = module.defineTool;
        return cached;
      }
    }
    if (current === root) break;
    current = dirname(current);
  }
  throw new Error('无法从 process.argv[1] 定位 DSH 安装；请通过 DSH 启动，或在 installMapEngine 中注入 defineTool');
}
