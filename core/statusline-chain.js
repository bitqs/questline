'use strict';
// statusline-chain — composite statusline: run the user's ORIGINAL statusLine
// command with the same stdin and print its output above Slime's HUD line.
//
// Why: power users already have a statusline (model / project / quota…). The
// auto-installer never clobbers it, so without this they never see the game.
// Claude Code renders every stdout line of a statusline as its own row
// (code.claude.com/docs/en/statusline → "Multiple lines"), so we can stack both.
//
// Trust: the original command comes from the user's own settings.json and its
// output is exactly what Claude Code would have printed without Slime, so it is
// passed through verbatim (colours, OSC 8 links intact) — only size-capped. Slime's
// own line keeps going through hud.sanitize as before.
//
// Fail-soft: timeout / spawn error / empty output → Slime's line alone (or the
// last good original output if it is fresh). Never throws.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const MAX_LINES = 8;
const MAX_CHARS = 4000;
const CACHE_TTL_MS = 60_000;

/** @param {string} p @returns {boolean} */
function isFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }

/**
 * Git Bash, the way Claude Code itself runs statusline commands on Windows
 * ("through Git Bash when Git Bash is installed, or through PowerShell when Git
 * Bash is absent"). Never picks System32\bash.exe (that is WSL).
 * @param {NodeJS.ProcessEnv} env @returns {string | null}
 */
function findGitBash(env) {
  /** @type {string[]} */
  const cands = [];
  if (env.CLAUDE_CODE_GIT_BASH_PATH) cands.push(env.CLAUDE_CODE_GIT_BASH_PATH);
  for (const dir of String(env.PATH || env.Path || '').split(';')) {
    if (!dir || !isFile(path.join(dir, 'git.exe'))) continue;
    // <Git>\cmd\git.exe, <Git>\bin\git.exe, <Git>\mingw64\bin\git.exe → <Git>\bin\bash.exe
    cands.push(path.join(dir, '..', 'bin', 'bash.exe'), path.join(dir, '..', '..', 'bin', 'bash.exe'));
  }
  cands.push('C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe');
  if (env.LOCALAPPDATA) cands.push(path.join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'));
  return cands.find((p) => !/\\system32\\/i.test(p) && isFile(p)) || null;
}

/**
 * How to run a statusline command string the way Claude Code would.
 * @param {string} cmd @param {string} [platform] @param {NodeJS.ProcessEnv} [env]
 * @returns {{ file: string; args: string[] }}
 */
function shellFor(cmd, platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const bash = findGitBash(env);
    if (bash) return { file: bash, args: ['-c', cmd] };
    return { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', cmd] };
  }
  return { file: '/bin/sh', args: ['-c', cmd] };
}

/** Normalize + cap the original output (it is trusted, but bounded). @param {string} s @returns {string} */
function tidy(s) {
  const lines = String(s).replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').slice(0, MAX_LINES);
  const out = lines.join('\n');
  return out.length > MAX_CHARS ? out.slice(0, MAX_CHARS) : out;
}

/**
 * Run `cmd` with `stdinText` on stdin. Resolves to its tidied stdout, or null on
 * timeout / error / empty output. Never rejects.
 * @param {string} cmd @param {string} stdinText
 * @param {{ timeoutMs?: number; platform?: string; env?: NodeJS.ProcessEnv }} [opts]
 * @returns {Promise<string | null>}
 */
function runChain(cmd, stdinText, opts = {}) {
  return new Promise((resolve) => {
    /** @type {import('node:child_process').ChildProcess | null} */
    let child = null;
    let done = false;
    let out = '';
    /** @param {string | null} v */
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { if (child && child.exitCode === null) child.kill(); } catch {}
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), opts.timeoutMs || defaultTimeout(opts.platform));
    try {
      const env = opts.env || process.env;
      const { file, args } = shellFor(cmd, opts.platform, env);
      child = spawn(file, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      child.on('error', () => finish(null));
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (d) => { if (out.length < MAX_CHARS * 2) out += d; });
      child.on('close', () => { const t = tidy(out); finish(t ? t : null); });
      child.stdin?.on('error', () => {});
      child.stdin?.end(stdinText || '');
    } catch { finish(null); }
  });
}

// Spawning a shell is ~3× slower on Windows (bash.exe + MSYS start-up), so the
// default budget there is a little wider. Claude Code debounces at 300 ms and
// cancels an in-flight statusline on the next update, so stay well under 1 s.
/** @param {string} [platform] @returns {number} */
function defaultTimeout(platform = process.platform) { return platform === 'win32' ? 600 : 300; }

/**
 * Stack the original statusline and Slime's line.
 * @param {string | null} orig @param {string} slime @param {'above' | 'below'} [slimePos]
 * @returns {string}
 */
function compose(orig, slime, slimePos = 'below') {
  if (!orig) return slime;
  return slimePos === 'above' ? `${slime}\n${orig}` : `${orig}\n${slime}`;
}

/** @param {string} root @returns {string} */
const cachePath = (root) => path.join(root, 'statusline-chain.json');

/** Last good original output, if fresh. @param {string} root @param {number} now @returns {string | null} */
function readCached(root, now) {
  try {
    const j = JSON.parse(fs.readFileSync(cachePath(root), 'utf8'));
    return j && typeof j.out === 'string' && now - Number(j.t) < CACHE_TTL_MS ? j.out : null;
  } catch { return null; }
}

/** @param {string} root @param {string} out @param {number} now */
function writeCached(root, out, now) {
  try {
    const p = cachePath(root);
    let prev = null;
    try { prev = JSON.parse(fs.readFileSync(p, 'utf8')); } catch {}
    // only rewrite when the text changed or the entry is about to go stale
    if (prev && prev.out === out && now - Number(prev.t) < CACHE_TTL_MS / 2) return;
    require('./safe-io').safeWrite(p, JSON.stringify({ out, t: now }));
  } catch {}
}

module.exports = { findGitBash, shellFor, runChain, compose, tidy, defaultTimeout, readCached, writeCached, MAX_LINES };
