import fs from 'node:fs';
import path from 'node:path';

/**
 * The client body is one ordered concatenation. The build wraps it in a single
 * module factory, so parts must never be reordered, renamed or reformatted:
 * `readClientBody` is the only reader.
 */
export const CLIENT_PARTS = [
  'src/client/parts/00-core.js',
  'src/client/parts/10-shell.js',
  'src/client/parts/20-home.js',
  'src/client/parts/30-map.js',
  'src/client/parts/35-diagram-interactive.js',
  'src/client/parts/40-apply.js',
];

/**
 * Sources the Host and the client both execute. They are ESM on disk (the Host
 * imports them) and inlined first in the client body with their `export`
 * keywords stripped, so there is exactly one implementation to maintain.
 */
export const SHARED_PARTS = [
  'lib/shared/settings.js',
  'lib/shared/read-cursor.js',
  'lib/shared/host-classes.js',
];

const inlineShared = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8')
  .replace(/^export /gm, '');

export function readClientBody(root) {
  return SHARED_PARTS.map((rel) => inlineShared(root, rel)).join('')
    + CLIENT_PARTS.map((rel) => fs.readFileSync(path.join(root, rel), 'utf8')).join('');
}
