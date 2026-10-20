'use strict';
// prune — bounded retention for SLIME_ROOT. Nothing else ever deletes: every
// session leaves sessions/<id>.json + .jsonl and reports/<id>.txt forever
// (bench/race.js growth: 2000 old sessions = 140 MB on disk; serve.js rescans
// the sessions dir every second per arena tab).
// Runs once per SessionStart: deletes session/report files untouched for
// `retainDays` (config.json; default 0 = keep forever — opt in to prune) plus temp files
// orphaned by crashed writers. Profile, milestones and boss files are never
// touched; /wrapped only reads the last 7 days. Bounded (count + time budget),
// never follows symlinks, fail-soft.
const fs = require('node:fs');
const path = require('node:path');

const DAY = 86400000;
const KEEP = /^[\w-]+\.(?:json|jsonl|txt)$/;
const ORPHAN_TMP = /\.tmp\.\d+$/;

/**
 * @param {string} root SLIME_ROOT
 * @param {{ retainDays?: unknown, keepId?: string, maxDeletes?: number, budgetMs?: number, now?: number }} [opts]
 * @returns {{ deleted: number, scanned: number }}
 */
function pruneOld(root, opts = {}) {
  const out = { deleted: 0, scanned: 0 };
  const days = typeof opts.retainDays === 'number' ? opts.retainDays : 0;
  const keepAll = !(days > 0); // retention off: only orphaned temp files are cleaned
  const now = opts.now ?? Date.now();
  const cutoff = now - days * DAY;
  const tmpCutoff = now - 10 * 60000;
  const maxDeletes = opts.maxDeletes ?? 500;
  const budgetMs = opts.budgetMs ?? 50; // runs under the state lock: keep it short
  const t0 = performance.now();
  for (const dir of ['sessions', 'reports']) {
    /** @type {string[]} */
    let names = [];
    try { names = fs.readdirSync(path.join(root, dir)); } catch { continue; }
    for (const n of names) {
      if (out.deleted >= maxDeletes || performance.now() - t0 > budgetMs) return out;
      const tmp = ORPHAN_TMP.test(n);
      if (!tmp && (keepAll || !KEEP.test(n))) continue;
      if (opts.keepId && n.startsWith(opts.keepId + '.')) continue;
      const p = path.join(root, dir, n);
      out.scanned++;
      try {
        const st = fs.lstatSync(p);
        if (!st.isFile()) continue; // never follow or delete symlinks/dirs
        if (st.mtimeMs >= (tmp ? tmpCutoff : cutoff)) continue;
        fs.unlinkSync(p);
        out.deleted++;
      } catch { /* raced or locked: next session retries */ }
    }
  }
  return out;
}

module.exports = { pruneOld };
