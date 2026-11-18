// Refresh the vendored session-manager client from the copy installed in the
// web profile, then rewrite UPSTREAM.json so tools/build.mjs keeps agreeing
// with what this bundle ships:
//
//   node tools/vendor-refresh.mjs
//
// Only lib/client.js is copied; the rest of vendor/session-manager/ stays as
// it is. Nothing is written when the installed file is missing.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const installedDir = path.join(
  os.homedir(),
  '.dsh/profiles/web/node_modules/dsh-session-manager',
);
const installedClient = path.join(installedDir, 'lib/client.js');
const installedPkg = path.join(installedDir, 'package.json');
const targetClient = path.join(root, 'vendor/session-manager/lib/client.js');
const targetUpstream = path.join(root, 'vendor/session-manager/UPSTREAM.json');

function fail(lines) {
  console.error(lines.join('\n'));
  process.exit(1);
}

if (!fs.existsSync(installedClient)) {
  fail([
    '[vendor-refresh] installed session-manager client not found:',
    `  ${installedClient}`,
    'Nothing was written. Install dsh-session-manager in the web profile first,',
    'or copy its lib/client.js into vendor/session-manager/lib/ by hand.',
  ]);
}

let version = null;
if (fs.existsSync(installedPkg)) {
  try {
    version = JSON.parse(fs.readFileSync(installedPkg, 'utf8')).version || null;
  } catch (err) {
    fail([
      '[vendor-refresh] cannot read the installed package.json:',
      `  ${installedPkg}`,
      `  ${err.message}`,
      'Nothing was written.',
    ]);
  }
}
if (!version) {
  fail([
    '[vendor-refresh] installed package has no version:',
    `  ${installedPkg}`,
    'Nothing was written.',
  ]);
}

const bytes = fs.readFileSync(installedClient);
const sha256 = createHash('sha256').update(bytes).digest('hex');
let previousHash = null;
if (fs.existsSync(targetClient)) {
  previousHash = createHash('sha256').update(fs.readFileSync(targetClient)).digest('hex');
}

fs.mkdirSync(path.dirname(targetClient), { recursive: true });
fs.writeFileSync(targetClient, bytes);
fs.writeFileSync(
  targetUpstream,
  JSON.stringify({ package: 'dsh-session-manager', version, sha256 }, null, 2) + '\n',
);

console.log(`[vendor-refresh] copied ${path.relative(root, targetClient)}`);
console.log(`  source:  ${installedClient}`);
console.log(`  version: ${version}`);
console.log(`  sha256:  ${sha256}`);
console.log(`  before:  ${previousHash || '(missing)'}`);
console.log(`  wrote:   ${path.relative(root, targetUpstream)}`);
console.log('Now rebuild: node tools/build.mjs');
