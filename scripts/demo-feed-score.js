#!/usr/bin/env node
'use strict';
/* Scripted 60-s boss fight for the adaptive score (public/score.js):
   idle → encounter → combo build → DROP → low-HP tension → victory → chest + level-up.

     SLIME_ROOT=/tmp/slime-score node scripts/demo-feed-score.js
     SLIME_ROOT=/tmp/slime-score SLIME_PORT=4139 node scripts/serve.js      # open with 🎵 on

   The feed starts the clock at launch and exits after 60 s. FIGHT is exported so an
   offline render (SlimeScore.renderOffline) can play the identical script. */
const fs = require('node:fs');
const path = require('node:path');

const BOSS = '空指针巨龙';   // seeds F minor (aeolian) — see keyFor() in public/score.js

/** @typedef {{ t: number, d?: Record<string, unknown>, hp?: number, broken?: boolean }} Beat */
/** @type {Beat[]} */
const FIGHT = [];
/** @param {number} t @param {Record<string, unknown>} d @param {number} [hp] */
const at = (t, d, hp) => { FIGHT.push(hp == null ? { t, d } : { t, d, hp }); };
const TOOLS = ['Edit', 'Bash', 'Grep', 'Read', 'Edit', 'Bash', 'Write', 'Grep'];
/** @param {number} t @param {number} combo @param {number} dmg @param {number} [hp] */
const hit = (t, combo, dmg, hp) => {
  at(t - 0.45, { kind: 'cast', tool: TOOLS[combo % TOOLS.length], text: `⚔️ [${TOOLS[combo % TOOLS.length]}]` });
  at(t, { kind: 'resolve', dmg, combo, hit: true, text: `${combo >= 10 ? '⚔️ CRIT!' : '⚔️ hit!'} ${dmg} dmg 🔥combo×${combo}` }, hp);
};

at(4.4, { kind: 'encounter', bossName: BOSS, text: `⚡ ${BOSS} appears!`, est: 240000 });
hit(10.6, 1, 8); hit(12.9, 2, 10); hit(14.4, 3, 12); hit(15.5, 4, 16);
hit(17.3, 5, 18);
at(18.6, { kind: 'minion_down', minion: 'mob', text: '✄ slain: flaky test' }, 72);
hit(19.7, 6, 22);
at(21.0, { kind: 'loot_drop', loot: 'xp_small', xp: 20, fx: 'burst', text: '✨ Loot — +20 XP' });
hit(22.2, 7, 24); hit(23.4, 8, 26); hit(24.6, 9, 30); hit(25.5, 10, 44);
hit(28.6, 11, 48); hit(30.0, 12, 52, 46); hit(31.4, 13, 55); hit(32.8, 14, 58);
hit(34.0, 15, 61, 24); hit(35.4, 16, 64); hit(36.8, 17, 66); hit(38.2, 18, 70);
at(39.6, { kind: 'minion_down', minion: 'mob', text: '✄ slain: race condition' }, 14);
hit(41.0, 19, 74); hit(42.4, 20, 80, 6);
FIGHT.push({ t: 44.0, d: { kind: 'boss_broken', boss: BOSS, text: '☠ broken — finish it!' }, hp: 0, broken: true });
hit(45.3, 21, 90);
at(47.0, { kind: 'boss_down', boss: BOSS, xp: 380, text: `⚡⚡⚡ ${BOSS} — DEFEATED ⚡⚡⚡` });
at(54.3, { kind: 'chest_open', chestTier: 'gold', text: '🎁 Gold chest!' });
at(57.2, { kind: 'level_up', text: '⭐ LEVEL UP — Lv 11' });
FIGHT.sort((a, b) => a.t - b.t);

function run() {
  const ROOT = process.env.SLIME_ROOT || '/tmp/slime-score';
  const dir = path.join(ROOT, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const sid = 'score-demo';
  const snapPath = path.join(dir, `${sid}.json`);
  const evPath = path.join(dir, `${sid}.jsonl`);
  fs.writeFileSync(path.join(ROOT, 'usage.json'), JSON.stringify({
    fiveHour: { used: 35, resetsAt: Math.floor(Date.now() / 1000) + 7200 }, sevenDay: { used: 20, resetsAt: Math.floor(Date.now() / 1000) + 3 * 86400 },
    contextPct: 45, cost: 0.42, model: 'Opus', lines: { added: 120, removed: 30 }, durationMs: 300000, t: Date.now(),
  }));
  const todos = [
    { content: 'fix the null pointer', status: 'in_progress', label: 'mob 1', activeForm: 'Fixing', form: 0 },
    { content: 'add tests', status: 'pending', label: 'mob 2', activeForm: '', form: 1 },
  ];
  /** @type {Record<string, unknown>} */
  const snap = { sessionId: sid, turn: 1, combo: 0, kills: 0, dmg: 0, summons: 0, inTurn: true,
    boss: { name: BOSS, hp: 100 }, est: 240000, todos, updated: Date.now() };
  fs.writeFileSync(snapPath, JSON.stringify(snap));
  fs.writeFileSync(evPath, '');
  const t0 = Date.now();
  for (const b of FIGHT) {
    setTimeout(() => {
      if (b.hp != null) snap.boss = { name: BOSS, hp: b.hp, ...(b.broken ? { broken: true } : {}) };
      if (b.d && typeof b.d.combo === 'number') snap.combo = b.d.combo;
      snap.updated = Date.now();
      fs.writeFileSync(snapPath, JSON.stringify(snap));
      if (b.d) fs.appendFileSync(evPath, JSON.stringify({ t: Date.now(), ...b.d }) + '\n');
    }, Math.max(0, t0 + b.t * 1000 - Date.now()));
  }
  setTimeout(() => process.exit(0), 61000);
  console.log(`score demo fight → ${evPath} (60 s)`);
}

module.exports = { FIGHT, BOSS };
if (require.main === module) run();
