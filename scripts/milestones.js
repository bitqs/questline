#!/usr/bin/env node
const path = require('node:path');
const state = require('../core/state');
const locale = require('../core/locale');
const { sanitize } = require('../core/hud');
const lang = locale.current();
/** @param {string} k @param {Record<string, unknown>} [v] */
const T = (k, v) => locale.fmt(locale.t(k, lang), v);
try {
  const prof = state.readProfile();
  const lines = [T('ms.title'), ''];
  if (!prof.milestones.length) lines.push(T('ms.empty'));
  for (const m of prof.milestones) {
    const extra = [];
    if (m.dmg) extra.push(T('ms.dmg', { n: m.dmg }));
    if (m.kills) extra.push(T('ms.kills', { n: m.kills }));
    if (m.maxCombo) extra.push(`🔥×${m.maxCombo}`);
    const tail = extra.length ? `  [${extra.join(', ')}]` : '';
    // a boss felled inside its first turn records 0 — say nothing rather than "(0 turns)"
    const turns = m.turns > 0 ? `  (${T('ms.turns', { n: m.turns })})` : '';
    // project folder name only: full paths leak on screen-shares / streams
    const proj = m.project ? `  — ${sanitize(path.basename(String(m.project).replace(/[\/]+$/, '')), 40)}` : '';
    lines.push(`${m.date}  💀 ${sanitize(m.boss, 60)}${turns}${tail}${proj}`);
  }
  lines.push('', T('ms.career', { turns: prof.totals.turns, dmg: prof.totals.dmg, kills: prof.totals.kills }));
  console.log(lines.join('\n'));
} catch (e) { console.log(T('ms.unreadable', { err: e instanceof Error ? e.message : String(e) })); }
process.exit(0);
