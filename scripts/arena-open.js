#!/usr/bin/env node
'use strict';
// arena-open — the /slime:arena launcher: ONE `node` command that behaves the
// same in Git Bash, PowerShell and cmd on Windows and in any POSIX shell.
//
// Replaces the per-OS shell one-liners that used to live in commands/arena.md.
// Field-tested on Windows 11, the PowerShell line there printed "Arena live"
// while nothing was listening: it read $env:CLAUDE_PLUGIN_ROOT (unset in
// Claude Code's Bash/PowerShell tool env — only `${CLAUDE_PLUGIN_ROOT}` is
// substituted into command text), and Start-Process split any path containing
// a space (C:\Users\Jane Doe\…) into two arguments.
//
// Flow: live arena → reuse it. Otherwise spawn scripts/serve.js detached
// (stdio ignored + windowsHide → no console window; it outlives this process),
// wait for its liveness marker, then report honestly — the real URL, or a
// clear failure — and open the default browser.
// Flags: --no-open (print only), --calm (append ?calm=1).
// Read-only w.r.t. game state, like serve.js itself.

const path = require('node:path');
const child_process = require('node:child_process');
const arenaStatus = require('../core/arena-status');
const locale = require('../core/locale');

/**
 * Command that opens `url` in the default browser, per platform.
 * @param {string} platform @param {string} url @returns {[string, string[]]}
 */
function browserCommand(platform, url) {
  // rundll32 hands the URL straight to the shell's protocol handler: no cmd
  // `start` quoting pitfalls, no window, works from Git Bash/PowerShell/cmd.
  if (platform === 'win32') return ['rundll32.exe', ['url.dll,FileProtocolHandler', url]];
  if (platform === 'darwin') return ['open', [url]];
  return ['xdg-open', [url]];
}

/** @param {number} ms */
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * @param {{ argv?: string[], spawnFn?: Function, platform?: string, waitMs?: number,
 *           log?: (s: string) => void, lang?: string }} [opts] injectable for tests
 * @returns {{ url: string | null, spawned: boolean, opened: boolean }}
 */
function main(opts = {}) {
  const argv = opts.argv || process.argv.slice(2);
  const spawnFn = opts.spawnFn || child_process.spawn;
  const platform = opts.platform || process.platform;
  const log = opts.log || ((s) => { process.stdout.write(s + '\n'); });
  const waitMs = opts.waitMs == null ? 5000 : opts.waitMs;
  const lang = opts.lang || locale.current();
  /** @param {string} key @param {Record<string, unknown>} [vars] */
  const T = (key, vars) => locale.fmt(locale.t(key, lang), vars);

  let live = arenaStatus.readLive();
  let spawned = false;
  if (!live) {
    const child = spawnFn(process.execPath, [path.join(__dirname, 'serve.js')],
      { detached: true, stdio: 'ignore', windowsHide: true, env: process.env });
    if (child && typeof child.on === 'function') child.on('error', () => {});
    if (child && typeof child.unref === 'function') child.unref();
    spawned = true;
    for (let t = 0; t < waitMs && !live; t += 100) { sleep(100); live = arenaStatus.readLive(); }
  }
  if (!live) {
    log(T('arena.failed', { port: Number(process.env.SLIME_PORT) || 4117 }));
    return { url: null, spawned, opened: false };
  }
  const url = `http://127.0.0.1:${live.port}/${argv.includes('--calm') ? '?calm=1' : ''}`;
  let opened = false;
  if (!argv.includes('--no-open') && !process.env.SLIME_NO_BROWSER) {
    try {
      const [cmd, args] = browserCommand(platform, url);
      const b = spawnFn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
      if (b && typeof b.on === 'function') b.on('error', () => {}); // no opener → URL below still works
      if (b && typeof b.unref === 'function') b.unref();
      opened = true;
    } catch { /* best-effort */ }
  }
  log(T('arena.live', { url }));
  return { url, spawned, opened };
}

if (require.main === module) {
  try { main(); } catch { /* never throw at the user */ }
  process.exit(0);
}

module.exports = { main, browserCommand };
