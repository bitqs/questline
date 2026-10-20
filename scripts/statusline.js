#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const state = require('../core/state');
const hud = require('../core/hud');
const usage = require('../core/usage');
const locale = require('../core/locale');
const arenaStatus = require('../core/arena-status');

/** Slime's own HUD line. Never throws. @param {any} stdin @returns {string} */
function slimeLine(stdin) {
  try {
    usage.cacheFromStatusline(stdin);          // relay official fields to hooks
    try { require('../core/oracle').record(stdin); } catch {} // oracle: bounded usage-history ring (statusline is its only writer)
    // Opt-in: keep the arena server alive so the [HUD] link stays clickable.
    try {
      const cfg = /** @type {Record<string, unknown>} */ (require('../core/safe-io').readJson(path.join(state.ROOT, 'config.json'), {}) || {});
      if (cfg.autoArena) require('../core/arena-launch').ensureArena();
    } catch {}
    const id = stdin.session_id;
    const snap = id ? state.readSnapshot(id) : null;
    const lang = locale.current();
    const { readJson } = require('../core/safe-io');
    /** @type {string[]} */
    let tips = [];
    const fallbackTips = path.join(__dirname, '..', 'data', 'tips.json');
    if (lang !== 'en') {
      tips = readJson(path.join(__dirname, '..', 'data', `tips.${lang}.json`), null)
          || readJson(fallbackTips, []);
    } else {
      tips = readJson(fallbackTips, []);
    }
    if (!Array.isArray(tips)) tips = [];
    const prof = state.readProfile();
    const nq = require('../core/progression').nearestQuest(prof);
    const quest = nq ? `${nq.progress}/${nq.target}` : undefined;
    const streakDays = (prof.streak && prof.streak.days) || 0;
    return hud.render(snap, stdin, tips, Date.now(), usage.readCache(), lang,
      arenaStatus.readLive(), prof.level, quest, streakDays, prof.prestige || 0,
      require('../core/eggs').total(prof));
  } catch {
    return '🟢 Slime';
  }
}

let raw = '';
try { raw = fs.readFileSync(0, 'utf8'); } catch {}
/** @type {any} */
let stdin = {};
try { stdin = JSON.parse(raw) || {}; } catch {}

// Composite mode (/slime:setup → combine): the user's original statusline runs
// in parallel with our render and is printed above Slime's row.
/** @type {{ chain: string; position?: 'above' | 'below'; timeoutMs?: number } | null} */
let chain = null;
try {
  const cfg = /** @type {Record<string, any>} */ (require('../core/safe-io').readJson(path.join(state.ROOT, 'config.json'), {}) || {});
  const sl = cfg.statusline || {};
  if (sl.mode === 'combine' && typeof sl.chain === 'string' && sl.chain && !process.env.SLIME_CHAIN) chain = sl;
} catch {}

if (!chain) {
  process.stdout.write(slimeLine(stdin));
  process.exit(0);
} else {
  const sc = require('../core/statusline-chain');
  const pending = sc.runChain(chain.chain, raw, {
    timeoutMs: chain.timeoutMs, env: { ...process.env, SLIME_CHAIN: '1' },
  });
  const line = slimeLine(stdin); // rendered while the original command runs
  pending.then((out) => {
    const now = Date.now();
    if (out) sc.writeCached(state.ROOT, out, now);
    else out = sc.readCached(state.ROOT, now); // slow/failed run → last good output
    process.stdout.write(sc.compose(out, line, chain && chain.position), () => process.exit(0));
  }, () => process.stdout.write(line, () => process.exit(0)));
}
