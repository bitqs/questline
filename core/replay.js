'use strict';
/* Replay highlights — pure, IO-free. A session's SlimeEvent stream → a summary
   (true numbers only) → a beat-aligned scene plan for the 9:16 highlight video
   rendered by public/replay.js and scripts/replay.js (/slime:replay).
   Every claim the video makes is computed here from the events, so the frame-0
   hook is literally true for the session it came from. */

/** @typedef {import('./types').SlimeEvent} SlimeEvent */
/** @typedef {import('./types').UsageCache} UsageCache */

const BPM = 128;
const BEAT = 60 / BPM; // seconds per beat — scenes snap to this grid so the music bed hits on cuts

/** @param {string} text @returns {SlimeEvent[]} */
function parseJsonl(text) {
  /** @type {SlimeEvent[]} */
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    try {
      const ev = JSON.parse(line);
      if (ev && typeof ev === 'object' && typeof ev.kind === 'string' && Number.isFinite(ev.t)) out.push(ev);
    } catch { /* torn/partial line — skip */ }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** @param {unknown} v @returns {number} */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * @typedef {{ t: number, dmg: number, combo: number, tool: string }} StreakHit
 * @typedef {{
 *   t0: number, t1: number, durationMs: number, minutes: number,
 *   turns: number, casts: number, hits: number, lines: number, errors: number,
 *   testKills: number, minionKills: number, kills: number,
 *   bestCombo: number, streak: StreakHit[], linesBeforeStreak?: number,
 *   bossName: string, bossBroken: boolean, bossDown: boolean, bossXp: number, ultimate: boolean,
 *   chest: { tier: string, xp: number, perk: string } | null,
 *   levelUp: string, badges: string[], quests: string[], lootXp: number,
 *   tokens: number, tokensEstimated: boolean, cost: number | null,
 *   tools: Record<string, number>,
 * }} ReplaySummary
 */

/**
 * Fold the event stream into true, countable facts.
 * `usage` (the statusline cache) only counts when its timestamp falls inside the
 * session window — otherwise it belongs to some other session and is ignored.
 * @param {SlimeEvent[]} events
 * @param {{ usage?: UsageCache | null }} [opts]
 * @returns {ReplaySummary}
 */
function summarize(events, opts = {}) {
  const evs = (events || []).filter((e) => e && typeof e.kind === 'string');
  const t0 = evs.length ? evs[0].t : 0;
  const t1 = evs.length ? evs[evs.length - 1].t : 0;
  /** @type {ReplaySummary} */
  const s = {
    t0, t1, durationMs: Math.max(0, t1 - t0), minutes: Math.max(1, Math.round((t1 - t0) / 60000)),
    turns: 0, casts: 0, hits: 0, lines: 0, errors: 0, testKills: 0, minionKills: 0, kills: 0,
    bestCombo: 0, streak: [], linesBeforeStreak: 0,
    bossName: '', bossBroken: false, bossDown: false, bossXp: 0, ultimate: false,
    chest: null, levelUp: '', badges: [], quests: [], lootXp: 0,
    tokens: 0, tokensEstimated: false, cost: null, tools: {},
  };
  let turnEnds = 0, est = 0, runStartLines = 0;
  /** @type {StreakHit[]} */
  let run = [];
  for (const e of evs) {
    switch (e.kind) {
      case 'encounter':
        s.turns++;
        if (e.bossName) s.bossName = String(e.bossName);
        est = Math.max(est, num(e.est));
        break;
      case 'cast':
        s.casts++;
        if (e.tool) s.tools[e.tool] = (s.tools[e.tool] || 0) + 1;
        break;
      case 'resolve': {
        if (e.hit) { s.errors++; run = []; break; }
        if (e.kill) s.testKills++;
        const dmg = num(e.dmg), combo = num(e.combo);
        if (dmg > 0) {
          // a streak is a run of rising combo values; a drop means the combo was reset
          if (run.length && combo <= run[run.length - 1].combo) { run = []; runStartLines = s.lines; }
          if (!run.length) runStartLines = s.lines;
          s.hits++; s.lines += dmg;
          run.push({ t: e.t, dmg, combo, tool: String(e.tool || '') });
          if (combo > s.bestCombo) { s.bestCombo = combo; s.streak = run.slice(); s.linesBeforeStreak = runStartLines; }
        }
        break;
      }
      case 'turn_end': turnEnds++; run = []; break;
      case 'minion_down': s.minionKills += Math.max(1, num(e.count)); break;
      case 'boss_broken': s.bossBroken = true; if (e.boss) s.bossName = s.bossName || String(e.boss); break;
      case 'ultimate': s.ultimate = true; break;
      case 'boss_down': s.bossDown = true; s.bossXp = num(e.xp); if (e.boss) s.bossName = String(e.boss); break;
      case 'chest_open': s.chest = { tier: String(e.chestTier || 'silver'), xp: num(e.xp), perk: String(e.perk || '') }; break;
      case 'loot_drop': s.lootXp += num(e.xp); break;
      case 'level_up': s.levelUp = String(e.text || ''); break;
      case 'badge_unlocked': if (e.badge) s.badges.push(String(e.badge)); break;
      case 'quest_done': if (e.quest) s.quests.push(String(e.quest)); break;
      default: break;
    }
  }
  s.turns = Math.max(s.turns, turnEnds, evs.length ? 1 : 0);
  s.kills = s.testKills + s.minionKills;
  const u = opts.usage;
  const inWindow = u && num(u.t) >= t0 && num(u.t) <= t1 + 15 * 60000;
  if (inWindow && u && (num(u.ctxTokens) || num(u.outTokens))) {
    s.tokens = num(u.ctxTokens) + num(u.outTokens);
  } else {
    s.tokens = est; s.tokensEstimated = true;
  }
  if (inWindow && u && typeof u.cost === 'number') s.cost = u.cost;
  return s;
}

/**
 * The frame-0 hook: the most surprising claim the data can back literally.
 * Returns template keys + vars; the renderer formats them with the locale.
 * @param {ReplaySummary} s
 * @returns {{ key: string, vars: Record<string, string | number>, big: string }}
 */
function claim(s) {
  if (s.lines >= 100) return { key: 'replay.claim.lines', vars: { min: s.minutes, n: fmtInt(s.lines) }, big: fmtInt(s.lines) };
  if (s.bestCombo >= 10) return { key: 'replay.claim.combo', vars: { n: s.bestCombo }, big: '×' + s.bestCombo };
  if (s.kills >= 3) return { key: 'replay.claim.kills', vars: { min: s.minutes, n: s.kills }, big: String(s.kills) };
  return { key: 'replay.claim.lines', vars: { min: s.minutes, n: fmtInt(s.lines) }, big: fmtInt(s.lines) };
}

/** @param {number} n @returns {string} */
function fmtInt(n) { return Math.round(n).toLocaleString('en-US'); }

/**
 * Compact zh/en token count: 239,000 → "23.9 万" (zh) / "239K" (en).
 * @param {number} n @param {string} lang @returns {string}
 */
function fmtTokens(n, lang) {
  if (lang === 'zh') return n >= 10000 ? `${(n / 10000).toFixed(n >= 1e6 ? 0 : 1)} 万` : fmtInt(n);
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : fmtInt(n);
}

/**
 * Beat-aligned scene list. Scenes without data are dropped (no chest → no chest
 * scene), so a short session makes a shorter, still-true video.
 * @param {ReplaySummary} s
 * @returns {{ bpm: number, beat: number, duration: number, scenes: Array<{ id: string, at: number, dur: number }> }}
 */
function plan(s) {
  /** @type {Array<[string, number]>} id, length in beats */
  const want = [
    ['hook', 4],          // 0–1.9 s: the claim, already on screen at frame 0
    ['concept', 8],       // layout change by 2 s; the one memory point lands at ~3 s
    ['boss', 8],
    ['combo', s.streak.length >= 3 ? 16 : 0],
    ['kills', s.kills > 0 ? 12 : 0],
    ['finish', s.bossDown || s.bossBroken ? 8 : 0],
    ['chest', s.chest ? 8 : 0],
    ['victory', s.bossDown ? 8 : 0],
    ['stats', 16],
    ['outro', 2],
  ];
  const scenes = [];
  let beat = 0;
  for (const [id, len] of want) {
    if (!len) continue;
    scenes.push({ id, at: +(beat * BEAT).toFixed(4), dur: +(len * BEAT).toFixed(4) });
    beat += len;
  }
  return { bpm: BPM, beat: BEAT, duration: +(beat * BEAT).toFixed(4), scenes };
}

/**
 * Absolute hit times shared by the picture (public/replay.js) and the music bed
 * (scripts/replay-audio.js) so every on-screen hit lands on an audible one.
 * Combo hits are quantized to 16th notes inside the combo scene; HP is the share
 * of the session's damage still undealt at that hit.
 * @param {ReplaySummary} s
 * @param {ReturnType<typeof plan>} p
 */
function schedule(s, p) {
  const sc = Object.fromEntries(p.scenes.map((x) => [x.id, x]));
  const B = p.beat, total = Math.max(1, s.lines);
  const out = {
    combo: /** @type {Array<{ at: number, dmg: number, combo: number, tool: string, hp: number }>} */ ([]),
    kills: /** @type {number[]} */ ([]),
    hpBeforeStreak: 100, hpAfterStreak: 100,
    bossLand: sc.boss ? sc.boss.at + B : 0,
    slash: sc.finish ? sc.finish.at + 3 * B : 0,
    chestOpen: sc.chest ? sc.chest.at + 3 * B : 0,
  };
  if (sc.combo && s.streak.length) {
    // HP shown = share of the session's damage not yet dealt at that moment
    const before = Math.max(0, Math.min(total, s.linesBeforeStreak || 0));
    out.hpBeforeStreak = 100 * (1 - before / total);
    const slots = Math.max(1, Math.floor((sc.combo.dur - 2 * B) / (B / 4)));   // 16ths, leave 2 beats of hold
    const n = s.streak.length, stride = Math.max(1, slots / n);
    let dealt = before;
    s.streak.forEach((h, i) => {
      dealt += h.dmg;
      out.combo.push({ at: +(sc.combo.at + B / 2 + Math.floor(i * stride) * (B / 4)).toFixed(4),
        dmg: h.dmg, combo: h.combo, tool: h.tool, hp: Math.max(0, 100 * (1 - dealt / total)) });
    });
    out.hpAfterStreak = out.combo.length ? out.combo[out.combo.length - 1].hp : out.hpBeforeStreak;
  }
  if (sc.kills) {
    const n = Math.min(s.kills, 12), span = sc.kills.dur - 3 * B;
    for (let i = 0; i < n; i++) out.kills.push(+(sc.kills.at + B + Math.round((i * span) / n / (B / 2)) * (B / 2)).toFixed(4));
  }
  return out;
}

module.exports = { parseJsonl, summarize, claim, plan, schedule, fmtInt, fmtTokens, BPM, BEAT };
