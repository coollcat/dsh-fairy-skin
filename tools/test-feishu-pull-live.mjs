// Opt-in live check of the Feishu pull against the owner's real calendar.
//
// It only ever PULLS (no push, no sync, no token refresh, no timers) and it
// writes exclusively inside a throwaway DSH_HOME. The real ~/.dsh is only read
// (store + integration config are copied in), so this is safe to re-run while
// the production plugin keeps running.
//
//   node tools/test-feishu-pull-live.mjs [/tmp/grant.json]
//
// A grant file is a stored credential record (`{kind:'grant',payload:{...}}`)
// or the bare payload. It is not part of verify.mjs: it needs a live token.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const grantPath = process.argv[2] || '/tmp/grant.json';
if (!existsSync(grantPath)) {
  console.log(`skipped: no grant file at ${grantPath}`);
  process.exit(0);
}

const realHome = join(homedir(), '.dsh');
const sandbox = process.env.FAIRY_PULL_SANDBOX || '/tmp/fairy-pull-sandbox';
if (sandbox === realHome || sandbox.startsWith(`${realHome}/`)) {
  console.error('refusing to run: the sandbox must live outside ~/.dsh');
  process.exit(1);
}
rmSync(sandbox, { recursive: true, force: true });
mkdirSync(sandbox, { recursive: true });
for (const part of ['storages/fairy-skin', 'integrations']) {
  const from = join(realHome, part);
  if (existsSync(from)) cpSync(from, join(sandbox, part), { recursive: true });
}
process.env.DSH_HOME = sandbox;

const raw = JSON.parse(readFileSync(grantPath, 'utf8'));
const grant = raw && raw.kind === 'grant' && raw.payload ? raw.payload : raw;
if (!grant || !grant.accessToken) throw new Error('grant file has no accessToken');

const storeFile = (name) => join(sandbox, 'storages', 'fairy-skin', name);
const readStoreFile = (name) => JSON.parse(readFileSync(storeFile(name), 'utf8'));

const ctx = {
  get: (name) => (name === 'credentials' ? {
    resolve: async () => ({ value: 'sandbox' }),
    readRecord: async (key) => (key === 'fairy-skin/feishu-calendar' ? { kind: 'grant', payload: grant } : null),
    // A refresh would rotate the owner's real grant token; fail loudly instead.
    modifyRecord: async () => { throw new Error('sandbox: refresh/write refused'); },
  } : undefined),
};

const summary = (label, store) => {
  const personal = Array.isArray(store.personal) ? store.personal : [];
  const importedRows = personal.filter((row) => String(row.id).startsWith('cal:'));
  const clocks = importedRows.filter((row) => typeof row.at === 'string' && row.at);
  const timed = importedRows.filter((row) => row.due);
  console.log(`\n[${label}]`);
  console.log(`  personal rows           ${personal.length}`);
  console.log(`  cal:* imported rows     ${importedRows.length}`);
  console.log(`  with at (HH:mm)         ${clocks.length}`);
  console.log(`  dated imported rows     ${timed.length}`);
  return new Map(personal.map((row) => [row.id, row]));
};

const before = summary('before (copied from ~/.dsh)', readStoreFile('home.json'));
const configBefore = readStoreFile('feishu.json');
const mappingsBefore = configBefore.calendarEvents && typeof configBefore.calendarEvents === 'object'
  ? configBefore.calendarEvents : {};

const { pullCalendar } = await import('../lib/feishu-calendar.js');
const result = await pullCalendar(ctx);
console.log('\npull result', JSON.stringify(result));

const after = summary('after (sandbox only)', readStoreFile('home.json'));
const configAfter = readStoreFile('feishu.json');
const mappingsAfter = configAfter.calendarEvents && typeof configAfter.calendarEvents === 'object'
  ? configAfter.calendarEvents : {};

const addedIds = [...after.keys()].filter((id) => !before.has(id));
const removedIds = [...before.keys()].filter((id) => !after.has(id));
const instanceRows = [...after.keys()].filter((id) => /_\d{9,}$/.test(id));
const instanceMappings = Object.keys(mappingsAfter).filter((id) => /_\d{9,}$/.test(id));
const importedMappings = Object.values(mappingsAfter).filter((entry) => entry && entry.imported === true);

console.log('\nrows added   ', addedIds.length, addedIds.slice(0, 6));
console.log('rows removed ', removedIds.length, removedIds.slice(0, 6));
console.log('instance rows (id ends _<epoch>)', instanceRows.length);
console.log('instance mappings               ', instanceMappings.length);
console.log('imported mappings               ', importedMappings.length,
  `(before ${Object.values(mappingsBefore).filter((entry) => entry && entry.imported === true).length})`);
console.log('mappings dropped this pull      ',
  Object.keys(mappingsBefore).filter((id) => !mappingsAfter[id]).length,
  '| added', Object.keys(mappingsAfter).filter((id) => !mappingsBefore[id]).length);
console.log('\nsandbox:', sandbox, '(nothing outside it was written)');
