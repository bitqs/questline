'use strict';
/* Prestige / New Game+ — voluntarily reset level + XP for a permanent XP
   multiplier. Destructive to level/XP, so it's a two-step opt-in: a dry-run by
   default, and the actual reset only with --yes. Badges/streak/milestones kept. */
const state = require('../core/state');
const prog = require('../core/progression');
const locale = require('../core/locale');

const lang = locale.current();
/** @param {string} k @param {Record<string, unknown>} [v] @returns {string} */
const T = (k, v) => `${locale.fmt(locale.t(k, lang), v)}\n`;

const prof = state.readProfile();
const lv = prog.levelFor(prof.xp || 0).level;
const tier = prof.prestige || 0;
const confirmed = process.argv.includes('--yes') || process.argv.includes('--confirm');
/** @param {number} p */
const mult = (p) => '×' + (1 + 0.25 * p).toFixed(2);

if (!prog.canPrestige(prof)) {
  process.stdout.write(T('prestige.notYet', { lv, min: prog.PRESTIGE_MIN_LEVEL }));
  process.exit(0);
}

if (!confirmed) {
  process.stdout.write(T('prestige.ready', { lv, tier, mult: mult(tier), next: mult(tier + 1) }));
  process.exit(0);
}

const r = prog.prestige(prof);
if (r.ok && state.writeProfile(prof)) {
  process.stdout.write(T('prestige.done', { tier: r.prestige, mult: mult(r.prestige) }));
  // announce to the live session so the arena plays the ascension ceremony
  try {
    const sid = state.newestSessionId();
    if (sid) {
      state.appendEvent(sid, { t: Date.now(), kind: 'prestige', tier: r.prestige,
        text: locale.fmt(locale.t('prestige.ascend', lang), { tier: r.prestige, mult: mult(r.prestige) }) });
    }
  } catch {} // display-only — never fail the prestige over it
} else {
  process.stdout.write(T('prestige.fail'));
}
process.exit(0);
