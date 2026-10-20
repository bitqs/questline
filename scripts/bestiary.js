#!/usr/bin/env node
/** /slime:bestiary — the boss collection: species discovered, kills per
 *  species, fastest kill, first seen. Read-only; every line goes through
 *  hud.sanitize (bestiary.json is untrusted input like any state file). */
const locale = require('../core/locale');
const best = require('../core/bestiary');
const { sanitize } = require('../core/hud');

/** @type {Record<string, string>} */
const ICON = { hydra: '🐍', golem: '🗿', dragon: '🐉', wraith: '📜', clockwork: '⚙️', sphinx: '🦁', titan: '🏰', slime: '👑' };

/** @param {number} ms @param {string} lang @returns {string} */
function dur(ms, lang) {
  const s = Math.max(1, Math.round(ms / 1000));
  const t = (/** @type {string} */ k, /** @type {Record<string, string | number>} */ v) => locale.fmt(locale.t(k, lang), v);
  if (s < 60) return t('bestiary.dur.s', { n: s });
  if (s < 3600) return t('bestiary.dur.m', { m: Math.floor(s / 60), s: String(s % 60).padStart(2, '0') });
  if (s < 86400) return t('bestiary.dur.h', { h: Math.floor(s / 3600), m: String(Math.floor((s % 3600) / 60)).padStart(2, '0') });
  return t('bestiary.dur.d', { n: Math.floor(s / 86400) });
}

/** @param {number} ms @returns {string} */
function day(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Pure given (summary, lang).
 *  @param {ReturnType<typeof best.summary>} sum @param {string} lang @returns {string} */
function render(sum, lang) {
  const t = (/** @type {string} */ k) => locale.t(k, lang);
  const f = locale.fmt;
  const lines = [f(t('bestiary.title'), { found: sum.discovered, total: sum.total, kills: sum.kills }), ''];
  if (!sum.discovered) lines.push(t('bestiary.empty'), '');
  for (const s of sum.species) {
    if (!s.found) { lines.push(f(t('bestiary.unknown'), { kw: t('bestiary.kw.' + s.id) })); continue; }
    lines.push(f(t('bestiary.line'), {
      icon: ICON[s.id] || '•',
      name: t('bestiary.sp.' + s.id),
      kills: s.kills || 0,
      fastest: s.fastestMs ? dur(s.fastestMs, lang) : '—',
      first: s.firstSeen ? day(s.firstSeen) : '—',
    }));
    lines.push(f(t('bestiary.mechLine'), { mech: t('bestiary.mech.' + s.id) }));
  }
  lines.push('', t('bestiary.hint'));
  return lines.map((l) => sanitize(l, 400)).join('\n');
}

module.exports = { render, dur };

if (require.main === module) {
  try {
    console.log(render(best.summary(), locale.current()));
  } catch (e) {
    console.log('📖 The bestiary is sealed: ' + sanitize(e instanceof Error ? e.message : String(e), 120));
  }
  process.exit(0);
}
