/**
 * DSH home and Fairy storage paths, resolved at call time.
 *
 * Every module used to spell `process.env.DSH_HOME || ~/.dsh` itself, and one
 * of them could be changed without the others. Resolving at call time keeps
 * tests and `DSH_HOME` overrides from sharing a file with the owner's data.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * The DSH home directory for this process.
 *
 * @returns `$DSH_HOME`, else `~/.dsh`.
 */
export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh');
}

/**
 * Fairy's own storage directory under the DSH home.
 *
 * @returns `<dsh home>/storages/fairy-skin`.
 */
export function fairyStorageDir() {
  return join(dshHome(), 'storages', 'fairy-skin');
}
