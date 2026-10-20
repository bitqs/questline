'use strict';
// safe-io — the single gateway for Slime state IO.
// Threat model: predictable user-owned paths under ~/.claude/slime; a local
// attacker (or buggy tool) may swap a path for a symlink so our write clobbers
// an arbitrary user-writable file. Every function silent-fails: Slime is a
// game layer — if the game breaks, work continues untouched.
const fs = require('node:fs');
const path = require('node:path');

/** @param {string} p @returns {boolean} */
function isSymlink(p) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; }
}

/** @param {string} p @returns {boolean} */
function refuse(p) {
  return isSymlink(p) || isSymlink(path.dirname(p));
}

/** Per-process IO counters (read by bench/probe.js; harmless otherwise). */
const stats = { renameRetries: 0, writeDropped: 0 };

// Windows refuses MoveFileEx while another process is replacing or holding the
// target (concurrent renames, AV scanners) with EPERM/EACCES/EBUSY — transient.
// Unretried, each one silently dropped a whole state write (measured with
// bench/race.js: 105 failed renames in 384 hook runs at 16 parallel hooks).
// Retry briefly; bounded at ~30 ms so a hook can never hang on it.
const RENAME_RETRY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const BACKOFF_MS = [1, 2, 4, 8, 15];
/** @param {number} ms */
function pause(ms) {
  if (ms >= 8) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); return; }
  const end = performance.now() + ms; // Windows sleeps are ~15.6 ms coarse: spin short waits
  while (performance.now() < end) { /* busy-wait */ }
}
/** @param {string} from @param {string} to */
function renameRetrying(from, to) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(from, to); return; }
    catch (e) {
      const code = /** @type {NodeJS.ErrnoException} */ (e).code || '';
      if (i >= BACKOFF_MS.length || !RENAME_RETRY.has(code)) throw e;
      stats.renameRetries++;
      pause(BACKOFF_MS[i]);
    }
  }
}

// Atomic replace: temp + rename. Mode 0600. Returns false on any refusal/error.
/** @param {string} p @param {string} content @returns {boolean} */
function safeWrite(p, content) {
  try {
    if (refuse(p)) return false;
    const tmp = `${p}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, content, { mode: 0o600 });
    try { renameRetrying(tmp, p); }
    catch (e) { stats.writeDropped++; try { fs.unlinkSync(tmp); } catch {} throw e; }
    return true;
  } catch { return false; }
}

// Append for JSONL streams (rename-replace impossible). O_NOFOLLOW where the
// platform supports it; symlink pre-check covers the rest.
/** @param {string} p @param {string} line @returns {boolean} */
function safeAppend(p, line) {
  try {
    if (refuse(p)) return false;
    const flags = fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_WRONLY
      | (fs.constants.O_NOFOLLOW || 0);
    const fd = fs.openSync(p, flags, 0o600);
    try { fs.writeSync(fd, line); } finally { fs.closeSync(fd); }
    return true;
  } catch { return false; }
}

// Tolerant read: corrupt, missing, or non-JSON file → fallback. Never throws.
/** @template T @param {string} p @param {T} fallback @returns {T} */
function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

/** @param {string} p @returns {boolean} */
function safeMkdir(p) {
  try {
    // Parent-symlink NOT refused here: symlinking the whole slime root to another
    // disk is legitimate; file-level clobber is prevented by safeWrite/safeAppend.
    if (isSymlink(p)) return false;
    fs.mkdirSync(p, { recursive: true });
    return true;
  } catch { return false; }
}

module.exports = { safeWrite, safeAppend, readJson, safeMkdir, stats };
