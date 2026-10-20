'use strict';
// bench/probe.js — preloaded (`node -r bench/probe.js`) into hook processes by
// bench/race.js. Counts fs.renameSync failures by error code and, at exit,
// appends one JSON line to $SLIME_BENCH_LOG with those counts, the in-process
// time since the process time origin, and any `stats` exported by core/lock.js
// or core/safe-io.js (present on the fixed branch only). Bench-only: never
// loaded by the plugin itself.
const fs = require('node:fs');
const path = require('node:path');

const LOG = process.env.SLIME_BENCH_LOG;
/** @type {{ rename: number, renameFail: Record<string, number> }} */
const counts = { rename: 0, renameFail: {} };
const origRename = fs.renameSync;
fs.renameSync = function renameSyncProbe(/** @type {any} */ a, /** @type {any} */ b) {
  counts.rename++;
  try { return origRename.call(fs, a, b); }
  catch (e) {
    const code = (e && /** @type {any} */ (e).code) || 'ERR';
    counts.renameFail[code] = (counts.renameFail[code] || 0) + 1;
    throw e;
  }
};

process.on('exit', () => {
  if (!LOG) return;
  /** @type {Record<string, unknown>} */
  const extra = {};
  for (const k of Object.keys(require.cache)) {
    const m = require.cache[k];
    const base = path.basename(k);
    if (m && m.exports && m.exports.stats && (base === 'lock.js' || base === 'safe-io.js')) {
      extra[base.replace('.js', '')] = m.exports.stats;
    }
  }
  try {
    fs.appendFileSync(LOG, JSON.stringify({
      pid: process.pid, script: path.basename(process.argv[1] || ''),
      ms: Math.round(performance.now() * 10) / 10, counts, ...extra,
    }) + '\n');
  } catch { /* bench only */ }
});
