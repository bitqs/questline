'use strict';
// oracle-ledger — offline, read-only token analytics over Claude Code transcripts
// (~/.claude/projects/**/*.jsonl). Used ONLY by the /slime:oracle command —
// never by a hook or the statusline (a full scan can read GBs).
//
// Weighted usage ("eq", input-token equivalents, model-agnostic):
//   eq = input + 1.25×cache_write_5m + 2×cache_write_1h + 0.1×cache_read + 5×output
// Streaming writes one transcript line per content block, all sharing a
// requestId → dedupe by requestId, keeping the copy with the largest output.

const fs = require('node:fs');
const path = require('node:path');

/**
 * @typedef {Object} Rec
 * @property {string} key       requestId (or message id)
 * @property {number} t         epoch ms
 * @property {string} session   parent session id (subagents roll up to it)
 * @property {string} file      transcript file it came from
 * @property {boolean} sub      written by a subagent
 * @property {string} project   short project label (from cwd)
 * @property {string} model
 * @property {number} inp
 * @property {number} cw5
 * @property {number} cw1h
 * @property {number} cr
 * @property {number} out
 */

/** @param {unknown} v @returns {number} */
const n0 = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** @param {{ inp: number, cw5: number, cw1h: number, cr: number, out: number }} r @returns {number} */
function eqOf(r) {
  return r.inp + 1.25 * r.cw5 + 2 * r.cw1h + 0.1 * r.cr + 5 * r.out;
}

/**
 * cwd → short, non-identifying project label: the folder right under a
 * "Projects" root (D:/Projects/kepu-music/gl → kepu-music), else the first
 * folder of the path (D:/qs → qs). MSYS (/d/x) and Windows (D:\x) forms agree.
 * @param {unknown} cwd @returns {string}
 */
function projectKey(cwd) {
  if (typeof cwd !== 'string' || !cwd) return '?';
  let p = cwd.replace(/\\/g, '/');
  const msys = /^\/([a-zA-Z])(\/|$)/.exec(p);
  if (msys) p = msys[1].toUpperCase() + ':/' + p.slice(3);
  const parts = p.split('/').filter(Boolean);
  if (/^[a-zA-Z]:$/.test(parts[0] || '')) parts.shift();
  if (!parts.length) return '/';
  const i = parts.findIndex((s) => s.toLowerCase() === 'projects');
  if (i >= 0) return parts[i + 1] || 'Projects';
  // home dirs: Users/<name>/<x> → <x>
  if (parts[0].toLowerCase() === 'users' || parts[0].toLowerCase() === 'home') return parts[2] || '~';
  return parts[0];
}

/**
 * One transcript line → usage record (or null). Cheap pre-filter before JSON.parse.
 * @param {string} line @param {string} file @param {string} parentSession @param {boolean} isSubFile
 * @returns {Rec | null}
 */
function parseLine(line, file, parentSession, isSubFile) {
  if (line.indexOf('"usage"') < 0 || line.indexOf('"assistant"') < 0) return null;
  /** @type {any} */ let d;
  try { d = JSON.parse(line); } catch { return null; }
  if (!d || d.type !== 'assistant' || !d.message || !d.message.usage) return null;
  const u = d.message.usage;
  const t = Date.parse(d.timestamp);
  if (!Number.isFinite(t)) return null;
  const cc = u.cache_creation || null;
  const cwTotal = n0(u.cache_creation_input_tokens);
  let cw5 = cwTotal, cw1h = 0;
  if (cc && (cc.ephemeral_5m_input_tokens != null || cc.ephemeral_1h_input_tokens != null)) {
    cw5 = n0(cc.ephemeral_5m_input_tokens); cw1h = n0(cc.ephemeral_1h_input_tokens);
  }
  const key = String(d.requestId || d.message.id || d.uuid || '');
  if (!key) return null;
  return {
    key, t, file,
    session: parentSession || String(d.sessionId || ''),
    sub: isSubFile || d.isSidechain === true,
    project: projectKey(d.cwd),
    model: String(d.message.model || '?'),
    inp: n0(u.input_tokens), cw5, cw1h, cr: n0(u.cache_read_input_tokens), out: n0(u.output_tokens),
  };
}

/** Every *.jsonl under dir modified at/after sinceMs. @param {string} dir @param {number} sinceMs @returns {string[]} */
function listFiles(dir, sinceMs) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} d @param {number} depth */
  const walk = (d, depth) => {
    if (depth > 8) return;
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'tool-results') walk(p, depth + 1); }
      else if (e.isFile() && e.name.endsWith('.jsonl')) {
        try { if (fs.statSync(p).mtimeMs >= sinceMs) out.push(p); } catch {}
      }
    }
  };
  walk(dir, 0);
  return out;
}

/** Read a file line by line in 4 MB chunks (transcripts can be 100s of MB).
 *  @param {string} file @param {(line: string) => void} fn */
function eachLine(file, fn) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return; }
  try {
    const buf = Buffer.alloc(4 << 20);
    let rest = '';
    for (;;) {
      const nRead = fs.readSync(fd, buf, 0, buf.length, null);
      if (nRead <= 0) break;
      const chunk = rest + buf.toString('utf8', 0, nRead);
      const lines = chunk.split('\n');
      rest = lines.pop() || '';
      for (const l of lines) fn(l);
    }
    if (rest) fn(rest);
  } catch {} finally { try { fs.closeSync(fd); } catch {} }
}

/**
 * Scan + dedupe. Pure read-only.
 * @param {{ projectsDir: string, sinceMs: number, untilMs?: number }} o
 * @returns {{ recs: Rec[], files: number }}
 */
function scan({ projectsDir, sinceMs, untilMs = Infinity }) {
  const files = listFiles(projectsDir, sinceMs);
  /** @type {Map<string, Rec>} */
  const byKey = new Map();
  for (const f of files) {
    const norm = f.replace(/\\/g, '/');
    const m = /\/([0-9a-f-]{36})\/subagents\/.*\.jsonl$/i.exec(norm); // incl. subagents/workflows/<wf>/
    const isSub = !!m;
    const parent = m ? m[1] : path.basename(f, '.jsonl');
    eachLine(f, (line) => {
      const r = parseLine(line, f, parent, isSub);
      if (!r || r.t < sinceMs || r.t > untilMs) return;
      const prev = byKey.get(r.key);
      if (!prev || r.out > prev.out) byKey.set(r.key, r);
    });
  }
  return { recs: [...byKey.values()].sort((a, b) => a.t - b.t), files: files.length };
}

/** @param {Rec[]} recs @param {number} gapCapMs @returns {number} busy ms (gaps capped) */
function busyMs(recs, gapCapMs = 5 * 60000) {
  let ms = 0;
  for (let i = 1; i < recs.length; i++) ms += Math.min(gapCapMs, Math.max(0, recs[i].t - recs[i - 1].t));
  return ms;
}

/**
 * @param {Rec[]} recs
 * @param {{ sinceMs: number, nowMs?: number, calib?: { pct: number, atMs: number } | null, top?: number }} o
 */
function aggregate(recs, { sinceMs, nowMs = Date.now(), calib = null, top = 6 }) {
  let total = 0, sub = 0, inp = 0, cw5 = 0, cw1h = 0, cr = 0, out = 0;
  /** @type {Map<string, number>} */ const proj = new Map();
  /** @type {Map<string, number>} */ const model = new Map();
  /** @type {Map<string, number>} */ const day = new Map();
  /** @type {Map<string, { eq: number, sub: number, first: number, last: number, agents: Set<string>, proj: Map<string, number> }>} */
  const sess = new Map();
  /** @type {Map<string, Rec[]>} */ const byFile = new Map();
  const hourBins = new Map();
  const fineBins = new Map(); // 10-min bins for the last ~6 h (sprint resolution)
  const fineCut = Math.floor((nowMs - 6 * 3600000) / 3600000) * 3600000;
  for (const r of recs) {
    const e = eqOf(r);
    total += e; inp += r.inp; cw5 += r.cw5; cw1h += r.cw1h; cr += r.cr; out += r.out;
    if (r.sub) sub += e;
    proj.set(r.project, (proj.get(r.project) || 0) + e);
    const fam = /opus/i.test(r.model) ? 'Opus' : /sonnet/i.test(r.model) ? 'Sonnet' : /haiku/i.test(r.model) ? 'Haiku' : /fable/i.test(r.model) ? 'Fable' : r.model;
    model.set(fam, (model.get(fam) || 0) + e);
    const d = new Date(r.t);
    const dk = `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}`;
    day.set(dk, (day.get(dk) || 0) + e);
    const hk = Math.floor(r.t / 3600000);
    hourBins.set(hk, (hourBins.get(hk) || 0) + e);
    if (r.t >= fineCut) { const fk = Math.floor(r.t / 600000); fineBins.set(fk, (fineBins.get(fk) || 0) + e); }
    let s = sess.get(r.session);
    if (!s) { s = { eq: 0, sub: 0, first: r.t, last: r.t, agents: new Set(), proj: new Map() }; sess.set(r.session, s); }
    s.eq += e; if (r.sub) { s.sub += e; s.agents.add(r.file); }
    s.first = Math.min(s.first, r.t); s.last = Math.max(s.last, r.t);
    s.proj.set(r.project, (s.proj.get(r.project) || 0) + e);
    const arr = byFile.get(r.file); if (arr) arr.push(r); else byFile.set(r.file, [r]);
  }
  // busy agent-hour: subagent transcripts, gaps capped at 5 min
  let subEq = 0, subBusy = 0, mainEq = 0, mainBusy = 0;
  for (const arr of byFile.values()) {
    const b = busyMs(arr); const e = arr.reduce((a, r) => a + eqOf(r), 0);
    if (arr[0].sub) { subEq += e; subBusy += b; } else { mainEq += e; mainBusy += b; }
  }
  let eqPerPct = null, calibEq = null;
  if (calib && calib.pct > 0) {
    calibEq = recs.filter((r) => r.t <= calib.atMs).reduce((a, r) => a + eqOf(r), 0);
    if (calibEq > 0) eqPerPct = calibEq / calib.pct;
  }
  const pctOf = (/** @type {number} */ e) => (eqPerPct ? e / eqPerPct : null);
  /** @param {Map<string, number>} m */
  const ranked = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, e]) => ({ k, eq: e, share: total ? e / total : 0, pct: pctOf(e) }));
  const sessions = [...sess.entries()].sort((a, b) => b[1].eq - a[1].eq).slice(0, top).map(([id, s]) => ({
    id: id.slice(0, 8), eq: s.eq, share: total ? s.eq / total : 0, pct: pctOf(s.eq),
    subShare: s.eq ? s.sub / s.eq : 0, agents: s.agents.size, first: s.first, last: s.last,
    project: [...s.proj.entries()].sort((a, b) => b[1] - a[1])[0][0],
  }));
  // trailing 24 h burn
  const last24 = recs.filter((r) => r.t >= nowMs - 86400000).reduce((a, r) => a + eqOf(r), 0);
  const tokens = inp + cw5 + cw1h + cr;
  return {
    sinceMs, nowMs, requests: recs.length, total, tokens: { inp, cw5, cw1h, cr, out },
    cacheHit: tokens ? cr / tokens : 0,
    subShare: total ? sub / total : 0,
    projects: ranked(proj).slice(0, top), models: ranked(model), days: ranked(day).sort((a, b) => a.k.localeCompare(b.k, 'en', { numeric: true })),
    sessions, sessionCount: sess.size,
    agentHour: { subEqPerH: subBusy ? subEq / (subBusy / 3600000) : null, mainEqPerH: mainBusy ? mainEq / (mainBusy / 3600000) : null, subFiles: [...byFile.values()].filter((a) => a[0].sub).length },
    calib: calib ? { ...calib, eq: calibEq, eqPerPct, fullWeek: eqPerPct ? eqPerPct * 100 : null } : null,
    estNowPct: pctOf(total), last24, last24Pct: pctOf(last24),
    hourly: [...hourBins.entries()].sort((a, b) => a[0] - b[0]),
    fine: [...fineBins.entries()].sort((a, b) => a[0] - b[0]),
  };
}

/**
 * Reconstructed weekly-% curve for a history-ring backfill (needs calibration):
 * hourly points, then 10-min points for the last ~6 h (same cut as aggregate()).
 * @param {Array<[number, number]>} hourly [hourIndex, eq] @param {number} sinceMs @param {number} nowMs
 * @param {number} eqPerPct @param {Array<[number, number]>} [fine] [10-min index, eq]
 * @returns {Array<[number, number]>} [epoch s, used %]
 */
function weekCurve(hourly, sinceMs, nowMs, eqPerPct, fine) {
  const m = new Map(hourly), fm = new Map(fine || []);
  const cut = fine ? Math.max(sinceMs, Math.floor((nowMs - 6 * 3600000) / 3600000) * 3600000) : Infinity;
  /** @type {Array<[number, number]>} */
  const out = [];
  let cum = 0;
  for (let h = Math.floor(sinceMs / 3600000); h * 3600000 <= nowMs && h * 3600000 < cut; h++) {
    out.push([Math.max(sinceMs, h * 3600000) / 1000 | 0, Math.min(100, cum / eqPerPct)]);
    cum += m.get(h) || 0;
  }
  for (let q = Math.floor(cut / 600000); q * 600000 <= nowMs; q++) {
    out.push([q * 600 | 0, Math.min(100, cum / eqPerPct)]);
    cum += fm.get(q) || 0;
  }
  out.push([nowMs / 1000 | 0, Math.min(100, cum / eqPerPct)]);
  return out;
}

module.exports = { eqOf, projectKey, parseLine, listFiles, scan, aggregate, busyMs, weekCurve };
