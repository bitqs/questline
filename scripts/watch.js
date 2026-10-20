'use strict';
/**
 * watch.js — top-of-terminal live battle monitor
 * Run in a small tmux pane: tmux split-window -bv -l 6 'node path/to/watch.js'
 * Pure observer — never writes any file.
 */

/** @typedef {import('../core/types').Snapshot} Snapshot */
/** @typedef {import('../core/types').UsageCache} UsageCache */
/** @typedef {import('../core/types').SlimeEvent} SlimeEvent */

const { ROOT, readSnapshot, readEvents, newestSessionId } = require('../core/state');
const { readCache, hp, restTime } = require('../core/usage');
const { bar } = require('../core/report');
const { sanitize, num, pct } = require('../core/hud');
const locale = require('../core/locale');

// ── pure render ───────────────────────────────────────────────────────────────

/**
 * @param {Snapshot | null} snap
 * @param {UsageCache | null} usageCache
 * @param {SlimeEvent[]} events
 * @param {string} [lang]
 * @param {number} [cols]
 * @returns {string}
 */
function renderFrame(snap, usageCache, events, lang, cols) {
  const l = lang || locale.current();
  /** @param {string} key @param {Record<string, unknown>} [vars] @returns {string} */
  const T = (key, vars) => locale.fmt(locale.t(key, l), vars);
  const width = cols || 60;

  // ── rest banner when HP is 0 ──────────────────────────────────────────────
  const hpVal = hp(usageCache);
  if (hpVal === 0) {
    const t = restTime(usageCache);
    const restLine = t ? T('hud.restAt', { time: t }) : T('hud.restSoon');
    return restLine;
  }

  // ── no session yet ────────────────────────────────────────────────────────
  if (!snap) {
    return '⚔️ SLIME — waiting for a session…';
  }

  const lines = [];

  // ── line 1: boss bar + player HP ─────────────────────────────────────────
  const bossName = snap.boss ? sanitize(snap.boss.name, 40) : '???';
  // numeric slots coerced (num/pct): a string here would reach the tty unsanitized
  const bossHp   = snap.boss ? num(snap.boss.hp) : 100;
  const bossBar  = bar(pct(bossHp));
  const bossHpPct = `${bossHp}%`;
  const leftSide = `⚔️ SLIME ── ${bossName} ${bossBar} ${bossHpPct} HP`;

  const rightParts = [];
  if (hpVal != null) rightParts.push(`⚡Token ${hpVal}%`);
  if (usageCache && usageCache.sevenDay && usageCache.sevenDay.used != null) {
    const weeklyHp = Math.max(0, Math.round(100 - usageCache.sevenDay.used));
    rightParts.push(`周 ${weeklyHp}%`);
  }
  const rightSide = rightParts.join(' │ ');

  if (rightSide) {
    const gap = width - leftSide.replace(/\x1b\[[0-9;]*m/g, '').length
                      - rightSide.replace(/\x1b\[[0-9;]*m/g, '').length;
    lines.push(leftSide + (gap > 0 ? ' '.repeat(gap) : '  ') + rightSide);
  } else {
    lines.push(leftSide);
  }

  // ── line 2: combo / summons / kills / dmg / turn ──────────────────────────
  const statParts = [];
  if (num(snap.combo) > 0)   statParts.push(`🔥 combo×${num(snap.combo)}`);
  if (num(snap.summons) > 0) statParts.push(`🐺×${num(snap.summons)}`);
  statParts.push(`💀${num(snap.kills)}`);
  statParts.push(`⚔️${num(snap.dmg)} dmg`);
  if (snap.turn != null) statParts.push(`Turn ${num(snap.turn)}`);
  lines.push(statParts.join('   '));

  // ── line 3: separator ─────────────────────────────────────────────────────
  lines.push('─'.repeat(width));

  // ── lines 4-6: last 3 events with non-empty text ─────────────────────────
  const textEvents = events.filter((e) => e.text && e.text.trim()).slice(-3);
  for (const ev of textEvents) {
    if (ev.text) lines.push(sanitize(ev.text.trim(), 120));
  }

  return lines.map((line) => line.length > width ? line.slice(0, width - 1) + '…' : line).join('\n');
}

// ── live loop (only when run directly) ────────────────────────────────────────

/**
 * @param {string | null} lastGood
 * @returns {string | null}
 */
function tick(lastGood) {
  try {
    const lang = locale.current();
    const cols = process.stdout.columns || 60;
    const sessionId = newestSessionId();
    const snap    = sessionId ? readSnapshot(sessionId) : null;
    const cache   = readCache(ROOT);
    const events  = sessionId ? readEvents(sessionId) : [];
    const frame   = renderFrame(snap, cache, events, lang, cols);
    process.stdout.write('\x1b[2J\x1b[H' + frame + '\n');
    return frame;
  } catch {
    // keep last good frame on any error
    if (lastGood != null) {
      process.stdout.write('\x1b[2J\x1b[H' + lastGood + '\n');
    }
    return lastGood;
  }
}

if (require.main === module) {
  // hide cursor
  process.stdout.write('\x1b[?25l');

  function cleanup() {
    clearInterval(timer);
    process.stdout.write('\x1b[2J\x1b[H\x1b[?25h');
    process.exit(0);
  }
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  /** @type {string | null} */
  let lastGood = null;
  lastGood = tick(lastGood);
  const timer = setInterval(() => { lastGood = tick(lastGood); }, 1000);
}

module.exports = { renderFrame };
