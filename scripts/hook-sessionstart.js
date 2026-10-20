#!/usr/bin/env node
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const state = require('../core/state');
const { runHook } = require('../core/hook-runner');

const PLUGIN_ROOT = path.resolve(__dirname, '..');

// Auto-HUD: keep the statusline + arena live without manual /slime:setup or
// /slime:arena. Both are best-effort and fail-soft — never block, never throw out
// of here, Observer Principle intact. Disable with "autoHud": false in
// ~/.claude/slime/config.json.
function autoHudEnabled() {
  try {
    const cfgPath = path.join(state.ROOT, 'config.json');
    const cfg = /** @type {{ autoHud?: unknown }} */ (require('../core/safe-io').readJson(cfgPath, {}) || {});
    return cfg.autoHud !== false; // default on
  } catch { return true; }
}

// Statusline: settings.json points at a stable shim (<SLIME_ROOT>/bin/statusline.js)
// instead of this version-hashed plugin dir, so updates/uninstalls never leave a
// broken bar. Installs only when no statusLine exists (never clobbers the user's
// own — for that we only *hint* at /slime:setup → combine), and migrates legacy
// cache-path entries written by older versions. See core/statusline-install.js.
/** @returns {'installed' | 'migrated' | 'hint' | null} */
function ensureStatusline() {
  return require('../core/statusline-install').ensureForSession(PLUGIN_ROOT);
}

// The "you already have a statusline → /slime:setup combine" hint, at most 3
// sessions so it informs without nagging. Counter lives in SLIME_ROOT/onboard.json.
/** @returns {boolean} */
function takeHint() {
  const io = require('../core/safe-io');
  const p = path.join(state.ROOT, 'onboard.json');
  const o = /** @type {{ statuslineHints?: number }} */ (io.readJson(p, {}) || {});
  const n = Number(o.statuslineHints) || 0;
  if (n >= 3) return false;
  o.statuslineHints = n + 1;
  return io.safeWrite(p, JSON.stringify(o));
}

// Launch the local arena server (detached) unless one is already live, so the
// statusline [HUD] link is always clickable. serve.js exits cleanly on a busy
// port and only the owning process clears its marker, so duplicate launches are
// harmless.
function ensureArena() {
  const arenaStatus = require('../core/arena-status');
  if (arenaStatus.readLive()) return;
  const { spawn } = require('node:child_process');
  spawn(process.execPath, [path.join(__dirname, 'serve.js')], {
    detached: true, stdio: 'ignore',
    env: { ...process.env, SLIME_PORT: process.env.SLIME_PORT || '4117' },
  }).unref();
}

runHook((p) => {
  if (p && p.session_id) {
    const autoOn = autoHudEnabled();
    /** @type {'installed' | 'migrated' | 'hint' | null} */
    let hud = null;
    if (autoOn) {
      try { hud = ensureStatusline(); } catch {}
      try { ensureArena(); } catch {}
    }
    // retention: drop session/report files untouched for retainDays (default 30)
    try {
      const cfg = /** @type {{ retainDays?: unknown }} */ (require('../core/safe-io').readJson(path.join(state.ROOT, 'config.json'), {}) || {});
      require('../core/prune').pruneOld(state.ROOT, { retainDays: cfg.retainDays, keepId: p.session_id });
    } catch {}
    /** @type {string[]} */
    let gear = [];
    try {
      const cache = process.env.CLAUDE_CONFIG_DIR
        ? path.join(process.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache')
        : path.join(os.homedir(), '.claude', 'plugins', 'cache');
      gear = fs.readdirSync(cache).flatMap((mp) => {
        try { return fs.readdirSync(path.join(cache, mp)).filter((n) => !n.startsWith('.')); } catch { return []; }
      });
    } catch {}
    state.writeSnapshot(p.session_id, {
      sessionId: p.session_id, turn: 0, combo: 0, kills: 0, dmg: 0,
      summons: 0, gear, inTurn: false, updated: Date.now(),
      lastText: require('../core/locale').t('hud.awaiting', require('../core/locale').current()),
    });
    // Display-only systemMessages (Observer Principle intact): a one-line hint to
    // open the live arena, plus any available update notice.
    const msgs = [];
    if (autoOn) {
      try {
        const locale = require('../core/locale');
        // the [HUD] link only exists once Slime's row is in the statusline
        if (hud !== 'hint') msgs.push(locale.t(process.platform === 'win32' ? 'hud.openHintWin' : 'hud.openHint', locale.current()));
        if (hud === 'hint' && takeHint()) msgs.push(locale.t('setup.hint', locale.current()));
      } catch {}
    }
    const upd = require('../core/update-check').checkUpdate();
    if (upd) {
      const { sanitize } = require('../core/hud');
      const loc = require('../core/locale');
      const l = loc.current();
      const lines = upd.subjects.map((s) => ` · ${sanitize(s, 80)}`).join('\n');
      msgs.push(`${loc.fmt(loc.t('update.available', l), { count: upd.count })}\n${lines}\n${loc.t('update.how', l)}`);
    }
    if (msgs.length) process.stdout.write(JSON.stringify({ systemMessage: msgs.join('\n\n') }));
  }
});
