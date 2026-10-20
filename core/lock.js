'use strict';
// lock — cross-process, fail-soft mutex around Slime's read-modify-write state
// updates. Claude Code fires PreToolUse/PostToolUse once per tool, concurrently
// for parallel tool calls and parallel subagents; every hook process
// read-modify-writes the same sessions/<id>.json, bosses/<hash>.json and
// profile.json. Unlocked, the last writer silently erases the others (measured:
// 2 parallel calls already lose ~50% of combo/dmg updates, see bench/race.js).
//
// Mechanism: one O_EXCL lockfile `<ROOT>/.state.lock` (atomic create on NTFS,
// APFS, ext4 — no native deps). One global lock, so writers that touch several
// files (snapshot + boss + profile) can never deadlock.
//
// Never blocks the session: the wait is bounded (≤ maxWaitMs, default 100 ms).
// On timeout the caller proceeds UNLOCKED — exactly the pre-lock behaviour.
// Waits spin (1 ms steps) because Windows sleeps (Atomics.wait) have ~15.6 ms
// granularity — coarser than the 4–8 ms critical section (measured: spinning
// the whole budget cut 16-way loss from ~22% to ~5% vs spin-25ms-then-sleep).
// A lock older than staleMs (holder crashed or was killed at the 2 s hook
// timeout) is broken via rename-to-unique, so two breakers can't both win.
const fs = require('node:fs');
const path = require('node:path');

/** Per-process counters (read by bench/probe.js; harmless otherwise). */
const stats = { acquired: 0, timeouts: 0, broken: 0, waitMs: 0, heldMs: 0 };
const SLEEPER = new Int32Array(new SharedArrayBuffer(4));
const BUSY = new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY']);

/** @param {number} ms */
function sleep(ms) { Atomics.wait(SLEEPER, 0, 0, ms); }

/** @param {number} ms */
function spin(ms) {
  const end = performance.now() + ms;
  while (performance.now() < end) { /* busy-wait: sub-ms resolution */ }
}

/** @param {string} p @returns {string | null} */
function readToken(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

/** @param {string} lockPath @param {string} token @returns {boolean} */
function tryCreate(lockPath, token) {
  try {
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    try { fs.writeSync(fd, token); } finally { fs.closeSync(fd); }
    return true;
  } catch (e) {
    const code = /** @type {NodeJS.ErrnoException} */ (e).code || '';
    if (code === 'ENOENT') { // state dir not created yet (first run)
      try { fs.mkdirSync(path.dirname(lockPath), { recursive: true }); } catch {}
      return false;
    }
    if (BUSY.has(code)) return false;
    throw e;
  }
}

/** Break the lock if its holder looks dead (mtime older than staleMs).
 *  @param {string} lockPath @param {number} staleMs */
function breakIfStale(lockPath, staleMs) {
  let st;
  try { st = fs.lstatSync(lockPath); } catch { return; }
  if (Date.now() - st.mtimeMs < staleMs) return;
  const seen = readToken(lockPath);
  const grave = `${lockPath}.stale.${process.pid}.${Date.now()}`;
  try { fs.renameSync(lockPath, grave); } catch { return; } // another breaker won
  if (readToken(grave) !== seen) {
    // lost a race: we moved a FRESH lock (breaker + new holder slipped in
    // between). Put it back unless someone already re-took the slot.
    try { fs.linkSync(grave, lockPath); } catch {}
  } else {
    stats.broken++;
  }
  try { fs.unlinkSync(grave); } catch {}
}

/**
 * Run fn while holding the global state lock. Fail-soft and bounded: if the
 * lock can't be had within maxWaitMs (or the fs refuses), fn runs anyway.
 * @template T
 * @param {string} root state dir (SLIME_ROOT)
 * @param {() => T} fn
 * @param {{ maxWaitMs?: number, staleMs?: number, spinMs?: number }} [opts]
 * @returns {T}
 */
function withLock(root, fn, opts = {}) {
  const maxWaitMs = opts.maxWaitMs ?? 100;
  const staleMs = opts.staleMs ?? 1000;
  const spinMs = opts.spinMs ?? maxWaitMs;
  const lockPath = path.join(root, '.state.lock');
  const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const t0 = performance.now();
  let held = false;
  try {
    for (let attempt = 0; ; attempt++) {
      if (tryCreate(lockPath, token)) { held = true; break; }
      const waited = performance.now() - t0;
      if (waited >= maxWaitMs) { stats.timeouts++; break; }
      if (attempt % 8 === 7) breakIfStale(lockPath, staleMs);
      if (waited < spinMs) spin(1);
      else sleep(Math.min(2, maxWaitMs - waited));
    }
  } catch { /* fs refused the lock entirely → proceed unlocked */ }
  const t1 = performance.now();
  stats.waitMs += t1 - t0;
  if (held) stats.acquired++;
  try {
    return fn();
  } finally {
    stats.heldMs += performance.now() - t1;
    // release only our own lock: if we overran staleMs and were broken, the
    // file now belongs to someone else
    if (held && readToken(lockPath) === token) {
      try { fs.unlinkSync(lockPath); } catch {}
    }
  }
}

module.exports = { withLock, stats };
