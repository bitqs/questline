#!/usr/bin/env node
'use strict';
/* ── replay demo ──
   Writes ONE realistic, finished 37-minute session (3 turns, one boss fight,
   ~150 tool calls) into a throwaway SLIME_ROOT so /slime:replay has something
   true-to-shape to render. Event texts come from the real mapper + zh locale,
   the boss name from the real namer; only the timestamps are synthetic.
     SLIME_ROOT=$TEMP/slime-replay node scripts/demo-feed-replay.js
     SLIME_ROOT=$TEMP/slime-replay node scripts/replay.js replay-demo --out demo.mp4
*/
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (!process.env.SLIME_ROOT) process.env.SLIME_ROOT = path.join(os.tmpdir(), 'slime-replay-demo');
const ROOT = process.env.SLIME_ROOT;               // set BEFORE requiring core (ROOT is captured at require)
const mapper = require('../core/mapper');
const boss = require('../core/boss');
const locale = require('../core/locale');

const LANG = 'zh';
const SID = 'replay-demo';
const CWD = 'D:/Projects/checkout';
const PROMPT = '修复购物车结算 bug，顺手把测试补齐';
const BOSS = boss.nameBoss(PROMPT, CWD, LANG);
const T0 = Date.parse('2026-10-20T14:03:00+08:00');
const TARGET_LINES = 1204;

let seed = 7;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** @param {number} a @param {number} b */
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
/** @param {number} n */
const lines = (n) => Array.from({ length: n }, (_, i) => `  line ${i}`).join('\n');

const dir = path.join(ROOT, 'sessions');
fs.mkdirSync(dir, { recursive: true });
/** @type {Array<Record<string, unknown>>} */
const out = [];
let now = T0;
const snap = { combo: 0 };
let linesSoFar = 0;
/** @param {number} sec */
const at = (sec) => { now = T0 + Math.round(sec * 1000); };
/** @param {number} a @param {number} b */
const tick = (a, b) => { now += ri(a, b) * 1000; };
/** @param {object} ev */
const push = (ev) => out.push({ ...ev, t: now });
/** @param {string} k @param {Record<string, unknown>} [vars] */
const tr = (k, vars) => locale.fmt(locale.t(k, LANG), vars || {});
const files = ['src/cart/checkout.ts', 'src/cart/total.ts', 'src/cart/coupon.ts', 'test/checkout.test.ts', 'src/api/order.ts', 'src/cart/tax.ts'];

/** one tool call: cast + resolve, through the real mapper (zh texts, real combo rules) */
/** @param {string} tool @param {Record<string, unknown>} input @param {{ error?: boolean, slow?: boolean }} [opts] */
function call(tool, input, opts = {}) {
  const payload = { tool_name: tool, tool_input: input, cwd: CWD, tool_response: opts.error ? { is_error: true } : {} };
  push(mapper.cast(payload, out.length, LANG));
  tick(2, opts.slow ? 40 : 14);
  const ev = mapper.resolve(payload, snap, LANG);
  snap.combo = ev.combo ?? snap.combo;
  if (ev.dmg) linesSoFar += ev.dmg;
  push(ev);
  tick(1, 8);
  return ev;
}
/** @param {number} n */
const edit = (n) => call(rnd() < 0.8 ? 'Edit' : 'Write', { file_path: files[ri(0, files.length - 1)], new_string: lines(n) });
const read = () => call(['Read', 'Read', 'Grep', 'Glob'][ri(0, 3)], { file_path: files[ri(0, files.length - 1)], pattern: 'total' });
/** @param {boolean} fail */
const test = (fail) => call('Bash', { command: 'npm test -- checkout' }, { error: fail, slow: true });
/** @param {number} n @param {string} rank */
const endTurn = (n, rank) => { push({ kind: 'turn_end', text: `🏆 回合 ${n} 结束 — 评级 ${rank}` }); snap.combo = 0; };

// ── turn 1: scout, first edits, a red test breaks the combo, then green ──────
at(0);
push({ kind: 'encounter', bossName: BOSS, text: tr('encounter', { turn: 1, name: BOSS, hp: 100 }), est: 214000 });
tick(4, 9);
for (let i = 0; i < 6; i++) read();
call('TodoWrite', { todos: [] });
for (let i = 0; i < 9; i++) { if (rnd() < 0.35) read(); edit(ri(4, 26)); }
test(true);                                     // 💥 backfire — combo broken
for (let i = 0; i < 4; i++) edit(ri(3, 14));
test(false);                                    // 💀 minion slain
endTurn(1, 'B');

// ── turn 2: the long streak ──────────────────────────────────────────────────
at(9 * 60 + 40);
push({ kind: 'encounter', bossName: BOSS, text: tr('encounter', { turn: 2, name: BOSS, hp: 71 }), est: 214000 });
tick(3, 6);
push({ kind: 'cast', tool: 'Agent', text: '🐺 召唤侦查兵：结算链路' });
tick(60, 90);
push({ kind: 'summon_back', text: '🐺 侦查兵归来' });
for (let i = 0; i < 41; i++) {
  if (rnd() < 0.3) read();
  edit(i % 9 === 4 ? ri(30, 52) : ri(6, 30));
  if (i === 13 || i === 27) {
    test(false);
    push({ kind: 'minion_down', minion: boss.minionLabel(CWD, i === 13 ? 0 : 1, LANG), text: `✄ 小怪倒下` });
    tick(2, 5);
  }
}
test(false);
endTurn(2, 'S');

// ── turn 3: break the boss, finish it, loot ──────────────────────────────────
at(27 * 60 + 10);
push({ kind: 'encounter', bossName: BOSS, text: tr('encounter', { turn: 3, name: BOSS, hp: 18 }), est: 214000 });
tick(3, 6);
for (let i = 0; i < 2; i++) read();
for (let i = 0; i < 8; i++) edit(ri(5, 22));
const rest = Math.max(3, TARGET_LINES - linesSoFar);
edit(rest);                                     // lands the session total on TARGET_LINES
test(false);
push({ kind: 'minion_down', minion: boss.minionLabel(CWD, 2, LANG), text: '✄ 小怪倒下' });
tick(1, 2);
push({ kind: 'boss_broken', boss: BOSS, text: tr('boss.broken', { name: BOSS }) });
tick(1, 2);
push({ kind: 'ultimate', boss: BOSS, text: tr('boss.ultimate', { name: BOSS }) });
tick(20, 40);
endTurn(3, 'S');
tick(0, 1);
push({ kind: 'boss_down', boss: BOSS, xp: 420, text: tr('boss.autoDown', { name: BOSS, count: 12 }) });
push({ kind: 'chest_open', chestTier: 'gold', xp: 120, perk: 'combo', text: tr('chest.open', { tier: tr('chest.tier.gold'), name: tr('loot.xpBig'), xp: 120, egg: '' }) });
push({ kind: 'level_up', text: tr('boss.levelup', { title: tr('title.veteran'), level: 10 }) });
push({ kind: 'badge_unlocked', badge: 'combo-god', text: `🏅 ${tr('badge.comboGod')}` });
push({ kind: 'quest_done', quest: 'weekly_kills', text: tr('quest.done', { name: tr('quest.weeklyKills') }) });

const evPath = path.join(dir, `${SID}.jsonl`);
fs.writeFileSync(evPath, out.map((e) => JSON.stringify(e)).join('\n') + '\n');
fs.writeFileSync(path.join(dir, `${SID}.json`), JSON.stringify({
  sessionId: SID, turn: 3, combo: 0, kills: 6, dmg: linesSoFar, summons: 1, inTurn: false,
  boss: { name: BOSS, hp: 0, broken: true }, est: 214000, updated: now,
}));
fs.writeFileSync(path.join(ROOT, 'usage.json'), JSON.stringify({
  fiveHour: { used: 38, resetsAt: Math.floor(now / 1000) + 5400 }, sevenDay: { used: 21, resetsAt: Math.floor(now / 1000) + 3 * 86400 },
  contextPct: 61, source: 'statusline', cost: 4.87, model: 'Opus', lines: { added: linesSoFar, removed: 286 },
  durationMs: now - T0, ctxTokens: 186400, outTokens: 52300, ctxSize: 200000, t: now,
}));
console.log(`wrote ${evPath}  (${out.length} events, ${linesSoFar} lines, ${Math.round((now - T0) / 60000)} min, boss ${BOSS})`);
