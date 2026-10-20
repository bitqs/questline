#!/usr/bin/env node
'use strict';
// slime statusline shim — copied by Slime to <SLIME_ROOT>/bin/statusline.js and
// referenced from settings.json → statusLine.command. Safe to delete (run
// /slime:setup to recreate it).
//
// Why it exists: a marketplace install lives in a version-hashed cache dir
// (~/.claude/plugins/cache/slime/slime/<sha12>/). Writing that path into
// settings.json breaks the statusline on the next update (old dir deleted) and
// after an uninstall. This file never moves; on every run it resolves the
// CURRENT Slime install and hands over. If Slime is uninstalled or disabled it
// prints the user's original statusline instead (saved by /slime:setup in
// ../config.json), so removing Slime never leaves a blank or broken bar.
//
// Must stay standalone: no requires outside node:* (the plugin may be gone).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SLIME_HOME = path.dirname(__dirname); // <SLIME_ROOT>
/** @param {string} p @returns {any} */
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
/** @param {unknown} r @returns {r is string} */
const hasHud = (r) => typeof r === 'string' && fs.existsSync(path.join(r, 'scripts', 'statusline.js'));

/** @returns {string | null} the live Slime plugin root, or null when uninstalled/disabled */
function pluginRoot() {
  const cfgDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const settings = readJson(path.join(cfgDir, 'settings.json')) || {};
  const enabled = settings.enabledPlugins || {};
  if (Object.keys(enabled).some((k) => /^slime@/.test(k) && enabled[k] === false)) return null;
  const installed = readJson(path.join(cfgDir, 'plugins', 'installed_plugins.json'));
  const cacheDir = path.join(cfgDir, 'plugins', 'cache');
  if (installed && installed.plugins) {
    // authoritative: follows plugin updates immediately, before any hook re-runs
    for (const [key, entries] of Object.entries(installed.plugins)) {
      if (!/^slime@/.test(key) || !Array.isArray(entries)) continue;
      for (const e of entries) if (e && hasHud(e.installPath)) return e.installPath;
    }
  }
  // dev / --plugin-dir installs: the pointer written by the SessionStart hook.
  // A pointer into the plugin cache without an installed entry = uninstalled.
  const ptr = readJson(path.join(__dirname, 'install.json'));
  if (ptr && hasHud(ptr.root)) {
    const inCache = path.resolve(ptr.root).toLowerCase().startsWith(path.resolve(cacheDir).toLowerCase());
    if (!(inCache && installed && installed.plugins)) return ptr.root;
  }
  return null;
}

/** Same shell Claude Code uses: Git Bash on Windows (else PowerShell), /bin/sh elsewhere.
 * @param {string} cmd @returns {[string, string[]]} */
function shell(cmd) {
  if (process.platform !== 'win32') return ['/bin/sh', ['-c', cmd]];
  const env = process.env;
  const cands = [env.CLAUDE_CODE_GIT_BASH_PATH || ''];
  for (const d of String(env.PATH || '').split(';')) {
    if (d && fs.existsSync(path.join(d, 'git.exe'))) cands.push(path.join(d, '..', 'bin', 'bash.exe'), path.join(d, '..', '..', 'bin', 'bash.exe'));
  }
  cands.push('C:\\Program Files\\Git\\bin\\bash.exe');
  const bash = cands.find((p) => p && !/\\system32\\/i.test(p) && fs.existsSync(p));
  return bash ? [bash, ['-c', cmd]] : ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd]];
}

/** Slime is gone → print the user's own statusline, verbatim. */
function passthrough() {
  const cfg = readJson(path.join(SLIME_HOME, 'config.json')) || {};
  const orig = cfg.statusline && cfg.statusline.original;
  const cmd = orig && typeof orig.command === 'string' ? orig.command : '';
  const self = __filename.replace(/\\/g, '/').toLowerCase();
  // nothing saved, or it points back at this shim → never recurse
  if (!cmd || process.env.SLIME_CHAIN || cmd.replace(/\\/g, '/').toLowerCase().includes(self)) return;
  let input = '';
  try { input = fs.readFileSync(0, 'utf8'); } catch {}
  const [file, args] = shell(cmd);
  const r = require('node:child_process').spawnSync(file, args, { input, timeout: 1500, windowsHide: true, encoding: 'utf8' });
  if (r.stdout) process.stdout.write(r.stdout);
}

try {
  const root = pluginRoot();
  if (root) {
    if (!process.env.SLIME_ROOT) process.env.SLIME_ROOT = SLIME_HOME;
    require(path.join(root, 'scripts', 'statusline.js'));
  } else {
    passthrough();
  }
} catch {}
