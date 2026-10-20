'use strict';
/**
 * world.js — data model for the /world dungeon map.
 *   project tree (snapshot cwd, bounded fs walk) → rooms sized by line count
 *   session events (cast/resolve `file`)         → the knight's visits
 *   profile milestones                           → campaign kingdoms + boss flags
 * Pure reader: no subprocess, no writes, every function fail-soft. The cwd is
 * always taken from the session snapshot server-side — never from a request.
 */
/** @typedef {import('./types').SlimeEvent} SlimeEvent */
/** @typedef {import('./types').Snapshot} Snapshot */
/** @typedef {import('./types').Profile} Profile */
/** @typedef {{ p: string, n: number }} RoomFile */
/** @typedef {{ t: number, f: string, a: 'read' | 'edit' | 'miss', d: number }} Visit */
/** @typedef {{ name: string, first: number, current: boolean, bosses: Array<{ boss: string, date: string }> }} Kingdom */

const fs = require('node:fs');
const path = require('node:path');
const { category } = require('./mapper');
const { sanitize } = require('./hud');

const MAX_FILES = 600;      // rooms on the map
const MAX_ENTRIES = 6000;   // dir entries examined — bounds the walk on huge trees
const MAX_DEPTH = 8;
const MAX_READ = 2 * 1024 * 1024; // bytes read for a line count; bigger files are estimated
const MAX_TOTAL_READ = 24 * 1024 * 1024; // per scan — past this, every count is a size estimate
const MAX_VISITS = 1500;
const CACHE_MS = 20000;

// build output, deps, caches — never part of the dungeon (dot-dirs are skipped too)
const SKIP_DIRS = new Set(['node_modules', 'bower_components', 'dist', 'build', 'out', 'target',
  'coverage', '__pycache__', 'venv', 'env', 'site-packages', 'tmp', 'temp', 'logs']);
const BINARY_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|icns|svgz|psd|mp[34]|m4a|wav|ogg|flac|webm|mov|avi|mkv|zip|gz|tgz|7z|rar|pdf|woff2?|ttf|otf|eot|exe|dll|so|dylib|bin|pyc|class|jar|wasm|db|sqlite|lock)$/i;

/** @type {Map<string, { t: number, files: RoomFile[], truncated: boolean }>} */
const cache = new Map();

/** @param {string} file @param {number} size @param {{ left: number }} budget @returns {number} */
function countLines(file, size, budget) {
  if (size > MAX_READ || size > budget.left) return Math.round(size / 40);
  budget.left -= size;
  try {
    const buf = fs.readFileSync(file);
    let n = buf.length && buf[buf.length - 1] !== 10 ? 1 : 0;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) n++;
    return n;
  } catch { return 0; }
}

/**
 * Bounded, symlink-free walk of the project → files with line counts,
 * '/'-separated paths relative to cwd, sorted. Cached briefly per cwd.
 * @param {string | null | undefined} cwd
 * @returns {{ files: RoomFile[], truncated: boolean }}
 */
function scanTree(cwd) {
  const empty = { files: [], truncated: false };
  try {
    if (typeof cwd !== 'string' || !cwd || !path.isAbsolute(cwd)) return empty;
    const hit = cache.get(cwd);
    if (hit && Date.now() - hit.t < CACHE_MS) return { files: hit.files, truncated: hit.truncated };
    if (!fs.statSync(cwd).isDirectory()) return empty;
    /** @type {RoomFile[]} */
    const files = [];
    let entries = 0, truncated = false;
    const budget = { left: MAX_TOTAL_READ };
    /** @type {Array<[string, string, number]>} abs dir, rel prefix, depth */
    const queue = [[cwd, '', 0]];
    while (queue.length) {
      const [dir, rel, depth] = /** @type {[string, string, number]} */ (queue.shift());
      let list;
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const d of list) {
        if (++entries > MAX_ENTRIES || files.length >= MAX_FILES) { truncated = true; break; }
        if (d.name.startsWith('.') || d.isSymbolicLink()) continue;
        const relPath = rel ? rel + '/' + d.name : d.name;
        if (d.isDirectory()) {
          if (depth < MAX_DEPTH && !SKIP_DIRS.has(d.name.toLowerCase())) queue.push([path.join(dir, d.name), relPath, depth + 1]);
        } else if (d.isFile() && !BINARY_EXT.test(d.name)) {
          const abs = path.join(dir, d.name);
          let size = 0;
          try { size = fs.statSync(abs).size; } catch { continue; }
          files.push({ p: sanitize(relPath, 200), n: countLines(abs, size, budget) });
        }
      }
      if (truncated) break;
    }
    files.sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
    cache.set(cwd, { t: Date.now(), files, truncated });
    if (cache.size > 8) cache.delete(/** @type {string} */ (cache.keys().next().value));
    return { files, truncated };
  } catch { return empty; }
}

/** @param {unknown} tool @returns {'read' | 'edit' | null} */
function action(tool) {
  const cat = category(typeof tool === 'string' ? tool : '');
  if (cat === 'read' || cat === 'grep') return 'read';
  if (cat === 'edit' || cat === 'write') return 'edit';
  return null;
}

/**
 * The knight's route: one visit per file touch, oldest first.
 * New events carry `file` on the resolve (outcome known: a backfire is a miss).
 * Legacy events (before `file` existed) fall back to the basename in the cast
 * text, matched only when that basename is unique in the tree.
 * @param {SlimeEvent[]} events @param {RoomFile[]} files @returns {Visit[]}
 */
function visits(events, files) {
  /** @type {Visit[]} */
  const out = [];
  try {
    const known = new Set(files.map((f) => f.p));
    /** @type {Map<string, string | null>} basename → path (null = ambiguous) */
    const byBase = new Map();
    for (const f of files) {
      const b = f.p.slice(f.p.lastIndexOf('/') + 1);
      byBase.set(b, byBase.has(b) ? null : f.p);
    }
    for (const ev of Array.isArray(events) ? events : []) {
      if (!ev || typeof ev !== 'object') continue;
      const act = action(ev.tool);
      if (!act) continue;
      const t = Number(ev.t) || 0;
      if (ev.kind === 'resolve' && typeof ev.file === 'string') {
        if (known.has(ev.file)) out.push({ t, f: ev.file, a: ev.hit ? 'miss' : act, d: Number(ev.dmg) || 0 });
      } else if (ev.kind === 'cast' && typeof ev.file !== 'string' && typeof ev.text === 'string') {
        const m = /→\s*(.+?)…?$/.exec(ev.text);
        const p = m ? byBase.get(m[1].trim()) : null;
        if (p) out.push({ t, f: p, a: act, d: 0 });
      }
    }
  } catch { /* fail-soft: partial route */ }
  return out.slice(-MAX_VISITS);
}

/**
 * Campaign overworld: every project ever fought in = a kingdom; each defeated
 * boss (profile milestone) = a flag with its date. Oldest kingdom first.
 * Only the project's folder name leaves the server, never the full path.
 * @param {Profile | null | undefined} profile @param {string | null | undefined} cwd
 * @returns {Kingdom[]}
 */
function kingdoms(profile, cwd) {
  /** @type {Map<string, Kingdom>} */
  const map = new Map();
  /** @param {string} key @param {number} first */
  const get = (key, first) => {
    let k = map.get(key);
    if (!k) {
      k = { name: sanitize(key.split(/[\\/]/).filter(Boolean).pop() || '?', 40), first, current: false, bosses: [] };
      map.set(key, k);
    }
    return k;
  };
  try {
    const ms = profile && Array.isArray(profile.milestones) ? profile.milestones : [];
    for (const m of ms) {
      if (!m || typeof m !== 'object') continue;
      const at = Number(m.at) || Date.parse(String(m.date || '')) || 0;
      const k = get(String(m.project || '?'), at);
      k.first = Math.min(k.first || at, at || k.first);
      k.bosses.push({ boss: sanitize(m.boss, 40), date: sanitize(m.date, 10) });
    }
    if (typeof cwd === 'string' && cwd) get(cwd, Date.now()).current = true;
  } catch { /* fail-soft */ }
  for (const k of map.values()) k.bosses = k.bosses.slice(-40);
  return [...map.values()].sort((a, b) => a.first - b.first).slice(-24);
}

/**
 * Everything /world needs in one payload.
 * @param {Snapshot | null} snap @param {SlimeEvent[]} events @param {Profile | null} profile
 */
function build(snap, events, profile) {
  const cwd = snap && typeof snap.cwd === 'string' ? snap.cwd : '';
  const tree = scanTree(cwd);
  return {
    project: cwd ? sanitize(cwd.split(/[\\/]/).filter(Boolean).pop() || '', 40) : '',
    files: tree.files,
    truncated: tree.truncated,
    visits: visits(events, tree.files),
    boss: snap && snap.boss ? { name: sanitize(snap.boss.name, 40), hp: Number(snap.boss.hp) || 0, broken: !!snap.boss.broken } : null,
    kingdoms: kingdoms(profile, cwd),
  };
}

module.exports = { scanTree, visits, kingdoms, build, action, MAX_FILES };
