// Unit test for the startup restoration policy: the rule is pure, so it runs
// in a VM with no browser. Run: node tools/test-restore-policy.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { readClientBody } from './parts.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = readClientBody(root);
const start = source.indexOf('const fairyShouldRestoreSession =');
const end = source.indexOf('/**', start);
assert.ok(start > 0 && end > start, 'fairyShouldRestoreSession present in the client source');

const context = vm.createContext({ Set });
vm.runInContext(`${source.slice(start, end)}\nglobalThis.shouldRestore = fairyShouldRestoreSession;`, context);
const shouldRestore = context.shouldRestore;

const session = (id, extra = {}) => [id, { id, blank: false, ...extra }];
const snapshot = (rows, extra = {}) => ({
  sessions: { ids: rows.map(([id]) => id), byId: Object.fromEntries(rows) },
  workspaces: { archivedSessionIds: [], ...extra },
});
const holds = (state) => shouldRestore(state.workspaces, state.sessions);

// Nothing stored: the stock blank/new-chat path may run.
assert.equal(holds(snapshot([])), true, 'empty catalog restores');

// Exactly one stored conversation is the only thing to show, so reopen it.
assert.equal(holds(snapshot([session('a')])), true, 'one conversation restores');

// Two or more: stay on the home board instead of yesterday's chat.
assert.equal(holds(snapshot([session('a'), session('b')])), false, 'two conversations hold home');

// An empty new chat is not a stored conversation.
assert.equal(holds(snapshot([session('a'), session('blank', { blank: true })])), true, 'blank sessions do not count');

// Subagent rows live under their parent and never count as user conversations.
assert.equal(holds(snapshot([session('a'), session('child', { origin: 'subagent' })])), true, 'subagents do not count');

// Archived conversations are out of the sidebar, so they cannot hold the board back.
assert.equal(holds(snapshot([session('a'), session('b')], { archivedSessionIds: ['b'] })), true, 'archived rows do not count');

// Unknown rows are ignored rather than crashing the startup path.
assert.equal(holds({ sessions: { ids: ['ghost'], byId: {} }, workspaces: {} }), true, 'missing rows are ignored');

// Defensive shapes: the restore must never throw on an unexpected snapshot.
assert.equal(shouldRestore(undefined, undefined), true);
assert.equal(shouldRestore({}, { ids: ['x'], byId: { x: { id: 'x' } } }), true);

console.log('test-restore-policy: ok');
