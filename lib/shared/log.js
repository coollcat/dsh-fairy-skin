/**
 * Host-only logging: one stdout line per event.
 *
 * Plugin loggers may be level-filtered, boot output is not, so every module
 * wrote the same `[fairy-skin] ...` try/catch. Keep the one implementation
 * here. This file is not inlined into the client (it touches `process`).
 */

/**
 * Write one prefixed line to stdout.
 *
 * @param message - text after the `[fairy-skin]` prefix.
 */
export function note(message) {
  try {
    process.stdout.write(`[fairy-skin] ${message}\n`);
  } catch {
    /* a closed stdout must not break the host */
  }
}
