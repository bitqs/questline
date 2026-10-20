'use strict';
// statusline-install — owns settings.json → statusLine for Slime.
//
// settings.json never points into the version-hashed plugin cache any more:
// it runs a stable shim (<SLIME_ROOT>/bin/statusline.js, copied from
// scripts/statusline-shim.js) that resolves the live install on every run.
// The user's own statusline is remembered in <SLIME_ROOT>/config.json →
// statusline.original, so "combine" can run it and "restore" can put it back.
//
//   none   → no statusLine yet              → auto-install (unless mode=skip)
//   slime  → our shim                       → keep
//   legacy → old <cache>/<sha>/scripts/statusline.js → migrate to the shim
//   other  → the user's own                 → never touched without /slime:setup
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const state = require('./state');
const io = require('./safe-io');

/**
 * @typedef {{ type?: string; command?: string; padding?: number; refreshInterval?: number; [k: string]: unknown }} StatusLine
 * @typedef {{ mode?: 'combine' | 'replace' | 'skip'; original?: StatusLine | null; chain?: string; position?: 'above' | 'below'; timeoutMs?: number }} ChainConfig
 * @typedef {'none' | 'slime' | 'legacy' | 'other'} Kind
 */

const SHIM_SRC = path.join(__dirname, '..', 'scripts', 'statusline-shim.js');

/** @param {NodeJS.ProcessEnv} [env] */
const configDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
/** @param {NodeJS.ProcessEnv} [env] */
const settingsPath = (env) => path.join(configDir(env), 'settings.json');
/** @param {string} [root] */
const shimPath = (root = state.ROOT) => path.join(root, 'bin', 'statusline.js');
/** @param {string} p */
const fwd = (p) => p.replace(/\\/g, '/');
// Forward slashes: Claude Code runs the command through Git Bash on Windows,
// where unquoted backslashes are eaten (docs: statusline → Windows configuration).
/** @param {string} [root] */
const slimeCommand = (root) => `node "${fwd(shimPath(root))}"`;

/** @param {unknown} sl @param {string} [root] @returns {Kind} */
function classify(sl, root) {
  if (!sl || typeof sl !== 'object') return 'none';
  const cmd = fwd(String(/** @type {StatusLine} */ (sl).command || ''));
  if (cmd.toLowerCase().includes(fwd(shimPath(root)).toLowerCase())) return 'slime';
  if (/\bnode\s+"?[^"]*slime[^"]*\/scripts\/statusline\.js"?\s*$/i.test(cmd)) {
    // only the version-hashed cache copy goes stale on update; a dev clone path is stable
    return /\/plugins\/cache\//i.test(cmd) ? 'legacy' : 'slime';
  }
  return 'other';
}

/** Strict read: null = unreadable (never overwrite), {} = absent.
 * @param {NodeJS.ProcessEnv} [env] @returns {Record<string, any> | null} */
function readSettings(env) {
  const p = settingsPath(env);
  if (!fs.existsSync(p)) return {};
  try {
    const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch { return null; }
}

/** @param {Record<string, unknown>} obj @param {NodeJS.ProcessEnv} [env] */
function writeSettings(obj, env) {
  io.safeMkdir(configDir(env));
  return io.safeWrite(settingsPath(env), JSON.stringify(obj, null, 2) + '\n');
}

/** @param {string} [root] @returns {Record<string, any>} */
function readConfig(root = state.ROOT) {
  return /** @type {Record<string, any>} */ (io.readJson(path.join(root, 'config.json'), {}) || {});
}

/** @param {ChainConfig} sl @param {string} [root] */
function writeChainConfig(sl, root = state.ROOT) {
  const cfg = readConfig(root);
  cfg.statusline = sl;
  io.safeMkdir(root);
  return io.safeWrite(path.join(root, 'config.json'), JSON.stringify(cfg, null, 2) + '\n');
}

/** Copy the shim + record the live plugin root. Idempotent, only writes on change.
 * @param {string} pluginRoot @param {string} [root] */
function writeShim(pluginRoot, root = state.ROOT) {
  const dest = shimPath(root);
  io.safeMkdir(path.dirname(dest));
  const src = fs.readFileSync(SHIM_SRC, 'utf8');
  /** @param {string} p */
  const cur = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
  if (cur(dest) !== src) io.safeWrite(dest, src);
  const ptrPath = path.join(path.dirname(dest), 'install.json');
  const ptr = JSON.stringify({ root: pluginRoot });
  if (cur(ptrPath) !== ptr) io.safeWrite(ptrPath, ptr);
}

/** The statusLine object Slime installs, keeping the user's padding/refreshInterval.
 * @param {StatusLine | null | undefined} base @param {string} [root] @returns {StatusLine} */
function slimeStatusLine(base, root) {
  /** @type {StatusLine} */
  const sl = { type: 'command', command: slimeCommand(root) };
  if (base && typeof base.padding === 'number') sl.padding = base.padding;
  // refreshInterval 2 → the ⏱ clock ticks live; a user-chosen interval wins
  sl.refreshInterval = base && typeof base.refreshInterval === 'number' ? base.refreshInterval : 2;
  return sl;
}

/** Current state for /slime:setup. @param {{ env?: NodeJS.ProcessEnv; root?: string }} [o] */
function status(o = {}) {
  const settings = readSettings(o.env);
  const current = settings ? /** @type {StatusLine | undefined} */ (settings.statusLine) : undefined;
  const sl = /** @type {ChainConfig} */ (readConfig(o.root).statusline || {});
  return { readable: !!settings, current: current || null, kind: classify(current, o.root), mode: sl.mode || null, original: sl.original || null };
}

/**
 * Apply a /slime:setup choice.
 * @param {'combine' | 'replace' | 'skip' | 'restore'} mode
 * @param {string} pluginRoot
 * @param {{ env?: NodeJS.ProcessEnv; root?: string }} [o]
 * @returns {{ ok: boolean; reason?: string; statusLine?: StatusLine | null }}
 */
function apply(mode, pluginRoot, o = {}) {
  const settings = readSettings(o.env);
  if (!settings) return { ok: false, reason: 'unreadable' };
  const cur = /** @type {StatusLine | undefined} */ (settings.statusLine);
  const kind = classify(cur, o.root);
  const sl = /** @type {ChainConfig} */ ({ ...(readConfig(o.root).statusline || {}) });
  // Remember the user's own statusline — never one of ours (no self-recursion).
  if (kind === 'other' && cur) sl.original = cur;
  const orig = sl.original && sl.original.command ? sl.original : null;
  if (mode === 'skip') {
    sl.mode = 'skip';
    writeChainConfig(sl, o.root);
    return { ok: true, statusLine: cur || null };
  }
  if (mode === 'restore') {
    if (orig) settings.statusLine = orig;
    else delete settings.statusLine;
    sl.mode = 'skip'; // explicit opt-out: auto-install must not re-add it next session
    delete sl.chain;
    if (!writeSettings(settings, o.env)) return { ok: false, reason: 'write' };
    writeChainConfig(sl, o.root);
    return { ok: true, statusLine: orig };
  }
  if (mode === 'combine' && !orig) return { ok: false, reason: 'nothing-to-combine' };
  writeShim(pluginRoot, o.root);
  if (!fs.existsSync(shimPath(o.root))) return { ok: false, reason: 'write' }; // never point at a missing shim
  settings.statusLine = slimeStatusLine(orig || cur, o.root);
  sl.mode = mode;
  if (mode === 'combine' && orig) sl.chain = String(orig.command);
  else delete sl.chain;
  if (!writeSettings(settings, o.env)) return { ok: false, reason: 'write' };
  writeChainConfig(sl, o.root);
  return { ok: true, statusLine: settings.statusLine };
}

/**
 * SessionStart: keep the shim fresh, auto-install when there is no statusline,
 * migrate legacy cache paths, and report whether to show the "combine" hint.
 * @param {string} pluginRoot @param {{ env?: NodeJS.ProcessEnv; root?: string }} [o]
 * @returns {'installed' | 'migrated' | 'hint' | null}
 */
function ensureForSession(pluginRoot, o = {}) {
  writeShim(pluginRoot, o.root);
  if (!fs.existsSync(shimPath(o.root))) return null; // never point settings at a missing shim
  const settings = readSettings(o.env);
  if (!settings) return null; // corrupt/half-written → never overwrite
  const cur = /** @type {StatusLine | undefined} */ (settings.statusLine);
  const kind = classify(cur, o.root);
  const sl = /** @type {ChainConfig} */ (readConfig(o.root).statusline || {});
  if (kind === 'none') {
    if (sl.mode === 'skip') return null;
    settings.statusLine = slimeStatusLine(null, o.root);
    return writeSettings(settings, o.env) ? 'installed' : null;
  }
  if (kind === 'legacy') {
    settings.statusLine = { ...cur, command: slimeCommand(o.root) };
    return writeSettings(settings, o.env) ? 'migrated' : null;
  }
  if (kind === 'other' && sl.mode !== 'skip') return 'hint';
  return null;
}

module.exports = { classify, status, apply, ensureForSession, writeShim, slimeCommand, shimPath, settingsPath, readSettings };
