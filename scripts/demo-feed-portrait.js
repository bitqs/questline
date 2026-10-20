#!/usr/bin/env node
'use strict';
/* Portrait demo feed: a week of bosses, one encounter after another, so the
   arena shows the trading-card intro + docked card, and /gallery shows the
   weekly 「本周 Boss 图鉴」.
     SLIME_ROOT=/tmp/slime-p node scripts/demo-feed-portrait.js [samplesDir] &
     SLIME_ROOT=/tmp/slime-p SLIME_PORT=4146 node scripts/serve.js
   samplesDir: a folder of painted <key>.png + <key>.json (e.g. a real
   SLIME_ROOT/art). Without it every boss shows its procedural pixel card. */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = process.env.SLIME_ROOT || '/tmp/slime-portrait-demo';
const dir = path.join(ROOT, 'sessions');
const art = path.join(ROOT, 'art');
fs.mkdirSync(dir, { recursive: true });
fs.mkdirSync(art, { recursive: true });

const BOSSES = [
  { name: '「剧毒・Slime」错虫史莱姆', est: 180000, down: false },
  { name: 'The Towering AF Forge Slime', est: 80000, down: true },
  { name: '「双首・Wanderen」九头史莱姆', est: 30000, down: true },
  { name: 'The Sleepless KM Trial Slime', est: 30000, down: true },
  { name: '「墨染・Qs」文档史莱姆', est: 30000, down: true },
  { name: 'The Stoneheart Studio Rock Slime', est: 60000, down: true },
  { name: '「崩坏・AD4」错虫史莱姆', est: 30000, down: true },
  { name: 'The Coiling AE Hydra Slime', est: 30000, down: false },
];

const samples = process.argv[2] || process.env.SLIME_PORTRAIT_SAMPLES || '';
if (samples) {
  for (const f of fs.readdirSync(samples)) {
    if (/^[0-9a-f]{8}\.(png|json)$/.test(f)) fs.copyFileSync(path.join(samples, f), path.join(art, f));
  }
}
const lang = process.env.SLIME_DEMO_LANG === 'en' ? 'en' : 'zh';
fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify({ lang, portraits: { provider: 'comfyui', url: 'http://127.0.0.1:8191' } }, null, 2));
const today = new Date().toISOString().slice(0, 10);
fs.writeFileSync(path.join(ROOT, 'profile.json'), JSON.stringify({
  totalXp: 2400, level: 7, milestones: BOSSES.filter((b) => b.down).map((b, i) => ({ boss: b.name, date: today, turns: 3 + i, project: 'demo', at: Date.now() - (i + 1) * 3600000 })),
}));
fs.writeFileSync(path.join(ROOT, 'usage.json'), JSON.stringify({
  fiveHour: { used: 35, resetsAt: Math.floor(Date.now() / 1000) + 2 * 3600 + 1080 }, sevenDay: { used: 20, resetsAt: Math.floor(Date.now() / 1000) + 3 * 86400 }, contextPct: 45,
  cost: 0.42, model: 'Opus', lines: { added: 120, removed: 30 }, durationMs: 300000, t: Date.now(),
}));

const sid = 'portrait-demo';
const snapPath = path.join(dir, `${sid}.json`);
const evPath = path.join(dir, `${sid}.jsonl`);
/** @type {Record<string, any>} */
let snap = { sessionId: sid, turn: 1, combo: 0, kills: 0, dmg: 0, summons: 0, inTurn: true, boss: { name: BOSSES[0].name, hp: 100 }, est: BOSSES[0].est, updated: Date.now() };
fs.writeFileSync(snapPath, JSON.stringify(snap));
/** @param {Record<string, unknown>} o */
const ev = (o) => { fs.appendFileSync(evPath, JSON.stringify({ t: Date.now(), ...o }) + '\n'); fs.writeFileSync(snapPath, JSON.stringify({ ...snap, updated: Date.now() })); };

let bi = Number(process.env.SLIME_DEMO_START || 0) % BOSSES.length;
/** one fight = encounter, four strikes, a kill (≈ 8 ticks × 2.5 s) */
function fight() {
  const b = BOSSES[bi % BOSSES.length];
  bi++;
  let hp = 100;
  /** @type {Array<() => void>} */
  const steps = [
    () => { snap = { ...snap, turn: snap.turn + 1, boss: { name: b.name, hp }, est: b.est }; ev({ kind: 'encounter', bossName: b.name, text: `⚔️ ${b.name} — HP ${hp}%`, est: b.est }); },
    () => {}, () => {},
    () => ev({ kind: 'cast', tool: 'Edit', text: '⚔️ [Edit] → core/portrait.js' }),
    () => { hp -= 34; snap.boss = { name: b.name, hp }; ev({ kind: 'resolve', dmg: 34, combo: 3, text: '⚔️ hit! 34 dmg 🔥combo×3' }); },
    () => ev({ kind: 'cast', tool: 'Bash', text: '🔥 [Bash] → npm test' }),
    () => { hp -= 41; snap.boss = { name: b.name, hp }; ev({ kind: 'resolve', dmg: 41, combo: 6, text: '⚔️ CRIT! 41 dmg 🔥combo×6' }); },
    () => { hp = 0; snap.boss = { name: b.name, hp }; ev({ kind: 'boss_down', boss: b.name, xp: 380, text: `⚡ ${b.name} — DEFEATED` }); },
    () => {}, () => {},
  ];
  return steps;
}
let queue = fight();
setInterval(() => { if (!queue.length) queue = fight(); const s = queue.shift(); if (s) s(); }, 2500);
console.log(`portrait demo feed → ${evPath}`);
