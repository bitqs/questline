'use strict';

const fs = require('node:fs');
const path = require('node:path');
const state = require('../core/state');
const locale = require('../core/locale');
const wrappedCard = require('../core/wrapped-card');
const tw = require('../core/text-width');

const SEVEN_DAYS = 7 * 24 * 3600 * 1000;

function weekly(now = Date.now()) {
  const cutoff = now - SEVEN_DAYS;
  const sessionsDir = path.join(state.ROOT, 'sessions');

  let dmg = 0, kills = 0, hits = 0, turns = 0, potions = 0, summons = 0, maxCombo = 0;
  const activeDaySet = new Set();

  /** @type {string[]} */
  let files = [];
  try { files = fs.readdirSync(sessionsDir).filter((f) => f.endsWith('.jsonl')); }
  catch { /* no sessions dir yet */ }

  for (const file of files) {
    // a stream last appended before the cutoff holds no in-window events —
    // skip it instead of parsing every session ever recorded
    try { if (fs.statSync(path.join(sessionsDir, file)).mtimeMs < cutoff) continue; } catch { continue; }
    const lines = (() => {
      try {
        return fs.readFileSync(path.join(sessionsDir, file), 'utf8')
          .split('\n').filter(Boolean);
      } catch { return []; }
    })();
    for (const line of lines) {
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      if (!ev.t || ev.t < cutoff) continue;

      // active day
      const d = new Date(ev.t);
      activeDaySet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);

      if (ev.kind === 'turn_end') { turns++; continue; }
      if (ev.kind === 'summon_back') { summons++; continue; }
      if (ev.kind === 'potion') { potions++; continue; }
      if (ev.kind === 'resolve') {
        if (ev.dmg) dmg += ev.dmg;
        if (ev.kill) kills++;
        if (ev.hit) hits++;
        if (ev.combo != null && ev.combo > maxCombo) maxCombo = ev.combo;
      }
    }
  }

  // pull milestone and gear data from profile
  const prof = state.readProfile();
  const milestones = (prof.milestones || []).filter((m) => {
    const ts = m.date ? new Date(m.date).getTime() : 0;
    return ts >= cutoff && ts <= now;
  });

  /** @type {Record<string, number>} */
  const gearUse = /** @type {Record<string, number>} */ (/** @type {unknown} */ (prof.gearUse || prof.gear || {}));
  const topGear = Object.entries(gearUse)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  const streak = prof.streak || { days: 0, lastActiveDay: '', longest: 0, freezes: 0 };
  return { dmg, kills, hits, turns, potions, summons, maxCombo, activeDays: activeDaySet.size, milestones, topGear, streak };
}

/**
 * @param {ReturnType<typeof weekly>} data
 * @param {string} [lang]
 * @returns {string}
 */
function card(data, lang) {
  /** @param {string} key @returns {string} */
  const T = (key) => locale.t(key, lang);
  const WIDTH = 36;
  const inner = WIDTH - 2; // between the │ chars

  /** @param {string} left @param {string} right @returns {string} */
  function row(left, right) {
    // terminal columns, not code points: CJK + emoji are 2 wide (zh box was ragged)
    const line = tw.truncateWidth(`  ${left}: ${right}`, inner); // keep the box square on long values
    const pad = inner - tw.displayWidth(line);
    return `║${line}${' '.repeat(Math.max(0, pad))}║`;
  }

  /** @param {string} text @returns {string} */
  function centre(text) {
    const pad = Math.max(0, inner - tw.displayWidth(text));
    const left = Math.floor(pad / 2);
    const right = pad - left;
    return `║${' '.repeat(left)}${text}${' '.repeat(right)}║`;
  }

  const top = `╔${'═'.repeat(inner)}╗`;
  const bot = `╚${'═'.repeat(inner)}╝`;
  const sep = `╠${'═'.repeat(inner)}╣`;
  const blank = `║${' '.repeat(inner)}║`;

  const lines = [
    top,
    centre(T('wrapped.title')),
    sep,
    blank,
    row(T('wrapped.dmg'), String(data.dmg)),
    row(T('wrapped.kills'), String(data.kills)),
    row(T('wrapped.turns'), String(data.turns)),
    row(T('wrapped.days'), String(data.activeDays)),
  ];

  if (data.streak && data.streak.days > 0) {
    const best = data.streak.longest || data.streak.days;
    lines.push(row(T('wrapped.streak'), `${data.streak.days}d · ${T('wrapped.best')} ${best}`));
  }

  if (data.topGear && data.topGear.length > 0) {
    lines.push(blank);
    lines.push(row(T('wrapped.gear'), data.topGear.map((/** @type {[string, number]} */ [k, v]) => `${k}×${v}`).join(' ')));
  }

  if (data.milestones && data.milestones.length > 0) {
    lines.push(blank);
    lines.push(row(T('wrapped.bosses'), String(data.milestones.length)));
  }

  lines.push(blank);
  lines.push(bot);

  return lines.join('\n');
}

/** Build the shareable SVG card for the current week. @param {string} [lang] @param {number} [now] */
function svgCard(lang, now) {
  const l = lang || locale.current();
  return wrappedCard.svg(weekly(now), (/** @type {string} */ k) => locale.t(k, l), { lang: l, now });
}

/** Copy-paste-ready share blurb for the week — the stats line + a one-line
 *  pitch with the repo link. The viral seam: a good week wants to be posted.
 *  @param {ReturnType<typeof weekly>} data @param {string} [lang] @returns {string} */
function shareText(data, lang) {
  const l = lang || locale.current();
  const bosses = (data.milestones && data.milestones.length) || 0;
  const stats = locale.fmt(locale.t('wrapped.shareStats', l),
    { dmg: data.dmg || 0, kills: data.kills || 0, bosses, combo: data.maxCombo || 0 });
  return `${stats}\n${locale.t('wrapped.sharePitch', l)}`;
}

if (require.main === module) {
  const lang = locale.current();
  if (process.argv.includes('--svg')) {
    process.stdout.write(svgCard(lang));   // raw SVG for piping: node wrapped.js --svg > card.svg
  } else {
    const data = weekly();
    console.log(card(data, lang));
    // also drop a shareable battle card next to the state
    try {
      const out = path.join(state.ROOT, 'wrapped.svg');
      fs.writeFileSync(out, svgCard(lang));
      console.log(`\n🎴 ${locale.t('wrapped.cardSaved', lang)} → ${out}`);
    } catch { /* read-only fs — skip silently */ }
    console.log(`\n📣 ${locale.t('wrapped.shareHint', lang)}\n${shareText(data, lang)}`);
    try { // AI boss portraits painted this week → the gallery page (scripts/portrait-routes.js)
      const n = require('../core/portrait').gallery().length;
      if (n) {
        const live = require('../core/arena-status').readLive();
        const where = live ? `http://127.0.0.1:${live.port}/gallery` : locale.t('wrapped.galleryOpen', lang);
        console.log(`\n🎨 ${locale.fmt(locale.t('wrapped.gallery', lang), { n })} → ${where}`);
      }
    } catch {}
  }
}

module.exports = { weekly, card, svgCard, shareText };
