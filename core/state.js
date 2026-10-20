/** @typedef {import('./types').Snapshot} Snapshot */
/** @typedef {import('./types').Profile} Profile */
/** @typedef {import('./types').SlimeEvent} SlimeEvent */
/** @typedef {import('./types').StatuslineStdin} StatuslineStdin */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { safeWrite, safeAppend, readJson, safeMkdir } = require('./safe-io');

// Resolution order mirrors caveman's contract: explicit override, then
// Claude Code's config-dir override, then the default.
const ROOT = process.env.SLIME_ROOT
  || (process.env.CLAUDE_CONFIG_DIR && path.join(process.env.CLAUDE_CONFIG_DIR, 'slime'))
  || path.join(os.homedir(), '.claude', 'slime');

function ensureDirs() {
  for (const d of ['sessions', 'bosses', 'reports']) {
    safeMkdir(path.join(ROOT, d));
  }
}

/** @param {string} id @returns {string} */
const eventsPath = (id) => path.join(ROOT, 'sessions', `${id}.jsonl`);
/** @param {string} id @returns {string} */
const snapshotPath = (id) => path.join(ROOT, 'sessions', `${id}.json`);
const profilePath = () => path.join(ROOT, 'profile.json');
/** @param {string} id @returns {string} */
const reportPath = (id) => path.join(ROOT, 'reports', `${id}.txt`);

/** @param {string} id @param {SlimeEvent} ev @returns {void} */
function appendEvent(id, ev) {
  ensureDirs();
  safeAppend(eventsPath(id), JSON.stringify(ev) + '\n');
}

/** @param {string} id @returns {SlimeEvent[]} */
function readEvents(id) {
  try {
    const out = [];
    for (const l of fs.readFileSync(eventsPath(id), 'utf8').split('\n')) {
      if (!l) continue;
      try { out.push(JSON.parse(l)); } catch { /* skip corrupt line */ }
    }
    return out;
  } catch { return []; }
}

/** @param {string} s @returns {SlimeEvent[]} */
function parseLines(s) {
  const out = [];
  for (const l of s.split('\n')) {
    if (!l) continue;
    try { out.push(JSON.parse(l)); } catch { /* skip corrupt line */ }
  }
  return out;
}

const TURN_END = Buffer.from('"kind":"turn_end"');

/** The current turn's events — everything after the last turn_end — without
 *  parsing the whole session: reads the jsonl backwards in 64 KB chunks.
 *  Same result as slicing readEvents() after its last turn_end (which the
 *  Stop hook and the auto-down path did on every call: 50k events ≈ 32 ms).
 *  @param {string} id @returns {SlimeEvent[]} */
function readTurnEvents(id) {
  const exact = () => {
    const evs = readEvents(id);
    return evs.slice(evs.map((e) => e.kind).lastIndexOf('turn_end') + 1);
  };
  let fd;
  try { fd = fs.openSync(eventsPath(id), 'r'); } catch { return []; }
  try {
    let pos = fs.fstatSync(fd).size;
    let buf = Buffer.alloc(0);
    while (pos > 0) {
      const n = Math.min(65536, pos);
      pos -= n;
      const chunk = Buffer.alloc(n);
      fs.readSync(fd, chunk, 0, n, pos);
      buf = Buffer.concat([chunk, buf]);
      const at = buf.lastIndexOf(TURN_END);
      if (at < 0) continue;
      const nl = buf.lastIndexOf(0x0a, at);
      if (nl < 0 && pos > 0) continue; // the marker's line starts in an earlier chunk
      const end = buf.indexOf(0x0a, at);
      /** @type {SlimeEvent | null} */
      let ev = null;
      try { ev = JSON.parse(buf.subarray(nl + 1, end < 0 ? buf.length : end).toString('utf8')); } catch {}
      if (!ev || ev.kind !== 'turn_end') return exact(); // marker inside a payload: exact path
      return end < 0 ? [] : parseLines(buf.subarray(end + 1).toString('utf8'));
    }
    return parseLines(buf.toString('utf8'));
  } catch { return exact(); }
  finally { try { fs.closeSync(fd); } catch {} }
}

/** @param {string} id @returns {Snapshot | null} */
function readSnapshot(id) {
  return readJson(snapshotPath(id), null);
}

/** @param {string} id @param {Snapshot} snap @returns {void} */
function writeSnapshot(id, snap) {
  ensureDirs();
  safeWrite(snapshotPath(id), JSON.stringify(snap));
}

/** @returns {Profile} */
function readProfile() {
  const raw = readJson(profilePath(), null);
  // a partial / hand-edited profile (e.g. {"xp":120}) must not crash the hooks
  // that dereference these containers — Stop used to throw on `totals.turns`
  // and silently skip the turn report, streak and quests every turn
  const p = /** @type {Profile} */ (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  if (!Array.isArray(p.milestones)) p.milestones = [];
  const t = p.totals && typeof p.totals === 'object' ? p.totals : /** @type {Profile['totals']} */ ({});
  p.totals = { ...t, turns: Number(t.turns) || 0, dmg: Number(t.dmg) || 0, kills: Number(t.kills) || 0 };
  if (!p.gear || typeof p.gear !== 'object') p.gear = {};
  // numbers stay numbers: a string xp "120" turned `xp + 385` into "120385…"
  // (string concat) and one kill into level 15517
  for (const k of /** @type {const} */ (['xp', 'level', 'prestige', 'chestCount'])) {
    if (p[k] != null && typeof p[k] !== 'number') p[k] = Number(p[k]) || 0;
  }
  return p;
}

/** @param {Profile} p @returns {boolean} */
function writeProfile(p) {
  ensureDirs();
  return safeWrite(profilePath(), JSON.stringify(p, null, 2));
}

function newestSessionId() {
  const dir = path.join(ROOT, 'sessions');
  let best = null, bestMtime = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const st = fs.statSync(path.join(dir, f));
        if (st.mtimeMs > bestMtime) { bestMtime = st.mtimeMs; best = f.slice(0, -5); }
      } catch { /* evicted */ }
    }
  } catch { /* missing */ }
  return best;
}

const ACTIVE_MS = 10 * 60 * 1000;

/** Live-session directory listing for the arena picker: newest-first,
 *  capped, tolerant of evicted/corrupt snapshots.
 *  @param {number} [limit]
 *  @returns {Array<{id: string, project: string|null, boss: string|null, turn: number, updated: number, active: boolean}>} */
function listSessions(limit = 12) {
  const dir = path.join(ROOT, 'sessions');
  /** @type {Array<{id: string, project: string|null, boss: string|null, turn: number, updated: number, active: boolean}>} */
  const out = [];
  // stat-sort first, then parse only the newest `limit` snapshots: parsing every
  // snapshot ever written cost 638 ms per /sessions call at 2000 sessions
  /** @type {Array<{ f: string, m: number }>} */
  const files = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try { files.push({ f, m: fs.statSync(path.join(dir, f)).mtimeMs }); } catch { /* evicted mid-scan */ }
    }
  } catch { /* sessions dir missing */ }
  files.sort((a, b) => b.m - a.m);
  for (const { f, m } of files) {
    if (out.length >= limit) break;
    const id = f.slice(0, -5);
    const snap = readSnapshot(id);
    if (!snap) continue;
    out.push({
      id,
      project: snap.cwd ? (String(snap.cwd).split(/[\\/]/).filter(Boolean).pop() || null) : null,
      boss: (snap.boss && snap.boss.name) ? snap.boss.name : null,
      turn: Number(snap.turn) || 0,
      updated: m,
      active: Date.now() - m < ACTIVE_MS,
    });
  }
  return out;
}

/** @returns {StatuslineStdin | null} */
function readStdin() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8')); }
  catch { return null; }
}

module.exports = {
  ROOT, appendEvent, readEvents, readTurnEvents, readSnapshot, writeSnapshot,
  readProfile, writeProfile, eventsPath, snapshotPath, reportPath, ensureDirs, readStdin,
  newestSessionId, listSessions,
};
