import fs from 'node:fs';
import path from 'node:path';

/**
 * The client body is one ordered concatenation. The build wraps it in a single
 * module factory, so parts must never be reordered, renamed or reformatted:
 * `readClientBody` is the only reader, and byte equality with the previous
 * single file is the migration invariant.
 */
export const CLIENT_PARTS = [
  'src/client/parts/00-core.js',
  'src/client/parts/10-shell.js',
  'src/client/parts/20-home.js',
  'src/client/parts/30-map.js',
  'src/client/parts/40-apply.js',
];

export function readClientBody(root) {
  return CLIENT_PARTS.map((rel) => fs.readFileSync(path.join(root, rel), 'utf8')).join('');
}
