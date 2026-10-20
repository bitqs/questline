#!/usr/bin/env node
'use strict';
/* Bestiary demo feed: walks every boss archetype through its signature
   mechanic (plus an error-chain enrage and a stall) in a throwaway SLIME_ROOT.
     SLIME_ROOT=<tmp> node scripts/demo-feed-bestiary.js &
     SLIME_ROOT=<tmp> SLIME_PORT=4143 node scripts/serve.js
     open http://127.0.0.1:4143/?stall=6        (B = bestiary panel)
   env: BESTIARY_ONLY=hydra,dragon   subset / order of fights
        BESTIARY_SEED=partial|all|none   pre-filled collection (default partial)
        BESTIARY_FEED=0              seed only, no fights (panel screenshots)
        BESTIARY_LANG=zh|en          default zh (stream surfaces)
        BESTIARY_STEP_MS=1500        pace
        BESTIARY_DELAY_MS=0          wait before the first fight (recorders) */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const ROOT = process.env.SLIME_ROOT || path.join(os.tmpdir(), 'slime-bestiary-demo');
process.env.SLIME_ROOT = ROOT; // before requiring core (ROOT is captured at require time)
const boss = require('../core/boss');
const best = require('../core/bestiary');

const LANG = process.env.BESTIARY_LANG === 'en' ? 'en' : 'zh';
const STEP = Math.max(300, Number(process.env.BESTIARY_STEP_MS) || 1500);
const dir = path.join(ROOT, 'sessions');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify({ lang: LANG }));
fs.writeFileSync(path.join(ROOT, 'usage.json'), JSON.stringify({
  fiveHour: { used: 35, resetsAt: Math.floor(Date.now() / 1000) + 7200 }, sevenDay: { used: 20, resetsAt: Math.floor(Date.now() / 1000) + 3 * 86400 },
  contextPct: 45, cost: 0.42, model: 'Opus', lines: { added: 120, removed: 30 }, durationMs: 300000, t: Date.now(),
}));

// ── pre-filled collection ──
const DAY = 86400000, now = Date.now();
/** @type {Record<string, [number, number, number]>} id → [kills, fastestMs, daysAgo first seen] */
const SEED = {
  hydra: [4, 192000, 8], golem: [2, 725000, 6], dragon: [6, 468000, 8], wraith: [1, 1500000, 3], sphinx: [3, 270000, 2],
  clockwork: [2, 341000, 1], titan: [1, 905000, 1], slime: [9, 64000, 9],
};
const seedMode = process.env.BESTIARY_SEED || 'partial';
if (seedMode !== 'none') {
  const keep = seedMode === 'all' ? Object.keys(SEED) : ['hydra', 'golem', 'dragon', 'wraith', 'sphinx'];
  /** @type {Record<string, object>} */
  const species = {};
  for (const id of keep) {
    const [kills, fastestMs, ago] = SEED[id];
    species[id] = { firstSeen: now - ago * DAY, lastSeen: now - DAY, seen: kills + 1, kills, fastestMs, lastKill: now - DAY };
  }
  fs.writeFileSync(best.file(), JSON.stringify({ v: 1, species }));
}

const sid = 'bestiary-demo';
const snapPath = path.join(dir, `${sid}.json`);
const evPath = path.join(dir, `${sid}.jsonl`);
fs.writeFileSync(evPath, '');
/** @type {Record<string, any>} */
let snap = { sessionId: sid, turn: 0, combo: 0, kills: 0, dmg: 0, summons: 0, inTurn: true, updated: Date.now() };
const save = () => fs.writeFileSync(snapPath, JSON.stringify({ ...snap, updated: Date.now() }));
/** @param {Record<string, unknown>} o */
const ev = (o) => { fs.appendFileSync(evPath, JSON.stringify({ t: Date.now(), ...o }) + '\n'); save(); };
save();

/** goal prompt per species — names come from the real nameBoss
 *  @type {Record<string, string>} */
const PROMPT = {
  hydra: '修复登录报错', golem: '重构 state 模块', dragon: '实现导出功能', wraith: '补充 README 文档',
  clockwork: '优化启动性能', sphinx: '调研一下竞品的做法', titan: '部署到线上', slime: '继续',
};
let hp = 100;
let spawnedAt = 0;
/** @param {string} id */
function encounter(id) {
  snap.turn++;
  const name = boss.nameBoss(PROMPT[id], '/p/slime-lab', LANG);
  hp = 100; spawnedAt = Date.now();
  best.markSeen(id);
  snap.boss = { name, hp }; snap.archetype = id; snap.inTurn = true; snap.combo = 0;
  snap.todos = id === 'slime' ? ['整理日志', '补测试', '改配置', '清缓存', '发周报'].map((c, i) => ({ content: c, status: i ? 'pending' : 'in_progress', label: `SL·小兵 ${i + 1}`, activeForm: '', form: 7 + i * 13 })) : undefined;
  ev({ kind: 'encounter', bossName: name, archetype: id, est: 30000, text: `⚔️ 第 ${snap.turn} 回合 · ${name} 出现了！` });
}
/** @param {number} n */
const hit = (n) => { hp = Math.max(0, hp - n); snap.boss = { ...snap.boss, hp }; };
const cast = (/** @type {string} */ tool, /** @type {string} */ text) => ev({ kind: 'cast', tool, text });
/** @param {Record<string, unknown>} o */
const resolve = (o) => ev({ kind: 'resolve', ...o });
function down() {
  const name = snap.boss.name;
  best.recordKill(snap.archetype, Date.now() - spawnedAt);
  snap.boss = { ...snap.boss, hp: 0, broken: true };
  ev({ kind: 'boss_down', boss: name, xp: 120, text: `⚡ ${name} — 击败！` });
  delete snap.boss;
  snap.inTurn = false;
  ev({ kind: 'turn_end', text: '🏆 回合结束 — 评级 A' });
}
/** a step: an Edit cast, then its damaging resolve half a beat later */
const edit = (/** @type {number} */ d, /** @type {number} */ combo) => () => {
  cast('Edit', '⚔️ 斩击 [Edit]');
  setTimeout(() => { hit(d); snap.combo = combo; resolve({ tool: 'Edit', dmg: d * 3, combo, text: `⚔️ 命中！${d * 3} 伤害 🔥连击×${combo}` }); }, STEP * 0.45);
};

/** @type {Record<string, Array<(() => void) | string>>} one step per tick; 'wait' = silence */
const FIGHTS = {
  hydra: [
    () => encounter('hydra'), () => {}, () => cast('Bash', '💥 引爆 [Bash] → npm test'),
    () => resolve({ tool: 'Bash', test: 'fail', combo: 0, text: '💥 测试失败 2 项' }),
    () => cast('Bash', '💥 引爆 [Bash] → npm test'), () => resolve({ tool: 'Bash', test: 'fail', combo: 0, text: '💥 测试失败 1 项' }),
    edit(12, 1), () => cast('Bash', '💥 引爆 [Bash] → npm test'),
    () => { hit(20); resolve({ tool: 'Bash', test: 'pass', kill: true, combo: 1, text: '💀 测试通过 — 斩杀小怪！' }); },
    edit(18, 2), () => { hit(15); resolve({ tool: 'Bash', test: 'pass', kill: true, combo: 2, text: '💀 测试通过 — 斩杀小怪！' }); },
    () => { hit(20); resolve({ tool: 'Bash', test: 'pass', kill: true, combo: 3, text: '💀 测试通过 — 斩杀小怪！' }); },
    () => { hit(40); resolve({ tool: 'Bash', test: 'pass', kill: true, combo: 4, text: '💀 测试通过 — 斩杀小怪！' }); }, () => {}, down, () => {},
  ],
  golem: [
    () => encounter('golem'), () => {}, ...[1, 2, 3, 4].map((c) => edit(9, c)), 'wait', 'wait', 'wait', 'wait', 'wait',
    ...[5, 6, 7, 8, 9, 10, 11, 12].map((c) => edit(8, c)), () => {}, down, () => {},
  ],
  dragon: [
    () => encounter('dragon'), () => {}, edit(12, 1), edit(14, 2), () => {}, edit(10, 3), edit(12, 4), () => {}, () => {},
    edit(14, 5), edit(10, 6), () => {}, () => {}, edit(14, 7), () => {}, down, () => {},
  ],
  wraith: [
    () => encounter('wraith'), () => {}, ...[1, 2, 3, 4, 5, 6, 7, 8].map((c) => edit(12, c)), () => {}, down, () => {},
  ],
  clockwork: [
    () => encounter('clockwork'), () => {}, edit(8, 2), edit(8, 4), edit(8, 7), edit(8, 10), () => {},
    () => { cast('Bash', '💥 引爆 [Bash] → npm run bench'); }, () => resolve({ tool: 'Bash', hit: true, combo: 0, text: '💥 [Bash] 反噬！' }),
    () => resolve({ tool: 'Bash', hit: true, combo: 0, text: '💥 [Bash] 反噬！' }), () => resolve({ tool: 'Bash', hit: true, combo: 0, text: '💥 [Bash] 反噬！' }),
    () => {}, () => {}, edit(16, 1), edit(14, 3), edit(12, 5), () => {}, down, () => {},
  ],
  sphinx: [
    () => encounter('sphinx'), () => {}, () => cast('WebSearch', '🔮 占卜 [WebSearch]'), () => cast('WebSearch', '🔮 占卜 [WebSearch]'),
    () => cast('WebFetch', '🔮 占卜 [WebFetch]'), () => {}, () => { hit(25); resolve({ tool: 'WebSearch', combo: 1, text: '' }); },
    () => { hit(20); resolve({ tool: 'WebSearch', combo: 2, text: '' }); }, () => ev({ kind: 'choice_open', questions: [] }),
    () => { hit(20); resolve({ tool: 'WebFetch', combo: 3, text: '' }); }, () => { hit(35); ev({ kind: 'choice_made', chosen: ['A'] }); }, () => {}, down, () => {},
  ],
  titan: [
    () => encounter('titan'), () => {}, () => cast('Bash', '💥 引爆 [Bash] → npm run build'), () => { hit(20); resolve({ tool: 'Bash', combo: 1, text: '' }); },
    () => cast('Bash', '💥 引爆 [Bash] → wrangler deploy'), () => resolve({ tool: 'Bash', hit: true, combo: 0, text: '💥 [Bash] 反噬！' }),
    () => { hit(25); resolve({ tool: 'Bash', combo: 1, text: '' }); }, () => { hit(25); resolve({ tool: 'Bash', combo: 2, text: '' }); },
    () => { hit(30); resolve({ tool: 'Bash', combo: 3, text: '' }); }, () => {}, down, () => {},
  ],
  slime: [
    () => encounter('slime'), () => {},
    ...[0, 1, 2, 3, 4].map((i) => () => {
      snap.todos = snap.todos.map((/** @type {any} */ t, /** @type {number} */ k) => ({ ...t, status: k <= i ? 'completed' : k === i + 1 ? 'in_progress' : 'pending' }));
      hit(20);
      ev({ kind: 'minion_down', minion: `SL·小兵 ${i + 1}`, text: `✄ 斩杀：${snap.todos[i].content}` });
    }),
    () => {}, down, () => {},
  ],
};

if (process.env.BESTIARY_FEED === '0') {
  console.log(`bestiary demo seeded (${seedMode}) in ${ROOT} — no fights`);
} else {
  const order = (process.env.BESTIARY_ONLY || best.IDS.join(',')).split(',').filter((id) => FIGHTS[id]);
  /** @type {Array<(() => void) | string>} */
  const steps = order.flatMap((id) => FIGHTS[id]);
  let i = 0;
  const run = () => setInterval(() => { const s = steps[i % steps.length]; i++; if (typeof s === 'function') s(); }, STEP);
  setTimeout(run, Math.max(0, Number(process.env.BESTIARY_DELAY_MS) || 0)); // let a recorder connect first
  console.log(`bestiary demo feeding ${evPath} — ${order.join(' → ')}`);
}
