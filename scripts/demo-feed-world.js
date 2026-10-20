#!/usr/bin/env node
'use strict';
/* /world demo: this Slime repo itself is the dungeon. Writes a session whose
   snapshot cwd is the repo root, a campaign profile (six kingdoms, flags with
   dates), then replays a synthetic exploration through the REAL mapper
   (cast/resolve with tool_input.file_path → the `file` field), so the knight
   walks, rooms are revealed and conquered live.
     SLIME_ROOT=<tmp> node scripts/demo-feed-world.js &
     SLIME_ROOT=<tmp> SLIME_PORT=4142 node scripts/serve.js   → /world
   Env: WORLD_DEMO_MS (step, default 1400), WORLD_DEMO_LOOP=0 (stop at the end). */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.SLIME_ROOT = process.env.SLIME_ROOT || path.join(os.tmpdir(), 'slime-world-demo');
const ROOT = process.env.SLIME_ROOT;
const mapper = require('../core/mapper');

const REPO = process.env.WORLD_DEMO_CWD ? path.resolve(process.env.WORLD_DEMO_CWD) : path.resolve(__dirname, '..');
const SID = 'world-demo';
const dir = path.join(ROOT, 'sessions');
fs.mkdirSync(dir, { recursive: true });
const snapPath = path.join(dir, `${SID}.json`);
const evPath = path.join(dir, `${SID}.jsonl`);
fs.writeFileSync(evPath, '');

// ── campaign: kingdoms fought before (generic names) + this repo ────────────
/** @param {string} project @param {string} boss @param {string} date */
const ms = (project, boss, date) => ({ boss, date, turns: 6, project, at: Date.parse(date + 'T12:00:00Z') });
/** @param {string} n */
const W = (n) => path.join(path.parse(REPO).root, 'work', n);
fs.writeFileSync(path.join(ROOT, 'profile.json'), JSON.stringify({
  milestones: [
    ms(W('todo-app'), 'The Null Wyrm', '2026-08-02'), ms(W('todo-app'), 'Async Hydra', '2026-08-05'), ms(W('todo-app'), 'CSS Golem', '2026-08-11'),
    ms(W('pixel-blog'), 'Markdown Lich', '2026-08-20'), ms(W('pixel-blog'), 'RSS Imp', '2026-09-01'),
    ms(W('game-jam'), 'Physics Ogre', '2026-09-05'), ms(W('game-jam'), 'Sprite Banshee', '2026-09-07'), ms(W('game-jam'), 'Audio Kraken', '2026-09-09'),
    ms(W('game-jam'), 'Input Gremlin', '2026-09-10'), ms(W('game-jam'), 'Build Titan', '2026-09-12'),
    ms(W('api-server'), 'Auth Basilisk', '2026-09-18'), ms(W('api-server'), 'N+1 Swarm', '2026-09-22'), ms(W('api-server'), 'Cache Wraith', '2026-09-27'), ms(W('api-server'), 'Migration Behemoth', '2026-10-02'),
    ms(W('music-viz'), 'FFT Phantom', '2026-10-08'), ms(W('music-viz'), 'Shader Serpent', '2026-10-12'),
    ms(REPO, 'Combo Leech', '2026-10-15'), ms(REPO, 'Windows Path Troll', '2026-10-18'),
  ],
  totals: { turns: 120, dmg: 5400, kills: 60 }, gear: {},
}, null, 2));

let boss = { name: 'Dungeon Cartographer', hp: 100, broken: false };
let casts = 0;
/** @type {import('../core/types').Snapshot} */
const snap = { sessionId: SID, turn: 3, combo: 0, kills: 0, dmg: 0, summons: 0, inTurn: true, cwd: REPO, boss, updated: Date.now() };
const save = () => fs.writeFileSync(snapPath, JSON.stringify({ ...snap, boss, updated: Date.now() }));
/** @param {object} ev */
const append = (ev) => fs.appendFileSync(evPath, JSON.stringify(ev) + '\n');
save();

// ── the exploration: read the lay of the land, then carve the feature ──────
/** @type {Array<[string, string, number?]>} tool, repo-relative file, changed lines */
const TRAIL = [
  ['Read', 'CLAUDE.md'], ['Read', 'docs/STRUCTURE.md'], ['Read', 'core/mapper.js'], ['Read', 'core/state.js'],
  ['Read', 'scripts/serve.js'], ['Read', 'core/types.d.ts'], ['Read', 'public/index.html'],
  ['Edit', 'core/mapper.js', 24], ['Edit', 'core/types.d.ts', 2], ['Write', 'core/world.js', 160],
  ['Read', 'test/mapper.test.js'], ['Edit', 'test/mapper.test.js', 18], ['Edit', 'scripts/serve.js', 30],
  ['Read', 'public/arena.js'], ['Write', 'public/world.html', 60], ['Write', 'public/world.js', 400],
  ['Read', 'data/locales/en.json'], ['Edit', 'data/locales/en.json', 36], ['Edit', 'data/locales/zh.json', 36],
  ['Edit', 'public/world.js', 40], ['Read', 'core/boss.js'], ['Edit', 'public/index.html', 2],
  ['Write', 'test/world.test.js', 90], ['Edit', 'core/world.js', 12], ['Read', 'README.md'], ['Edit', 'public/world.js', 25],
];
let i = 0;
const STEP = Number(process.env.WORLD_DEMO_MS) || 1400;
const LOOP = process.env.WORLD_DEMO_LOOP !== '0';
function tick() {
  if (i >= TRAIL.length) {
    if (!LOOP) return;
    i = 0;
  }
  const [tool, rel, lines] = TRAIL[i++];
  const abs = path.join(REPO, ...rel.split('/'));
  const input = tool === 'Read' ? { file_path: abs } : { file_path: abs, new_string: 'x\n'.repeat(lines || 5) };
  const payload = { tool_name: tool, tool_input: input, cwd: REPO, session_id: SID };
  append(mapper.cast(payload, ++casts, 'zh'));
  setTimeout(() => {
    const ev = mapper.resolve(payload, snap, 'zh');
    append(ev);
    snap.combo = ev.combo ?? snap.combo;
    if (ev.dmg) {
      snap.dmg += ev.dmg;
      boss = { ...boss, hp: Math.max(0, boss.hp - Math.ceil(ev.dmg / 12)) };
      if (boss.hp === 0 && !boss.broken) { boss.broken = true; append({ t: Date.now(), kind: 'boss_broken', boss: boss.name, text: `☠ ${boss.name} broken` }); }
    }
    save();
  }, Math.round(STEP * 0.45));
}
setTimeout(() => { tick(); setInterval(tick, STEP); }, Number(process.env.WORLD_DEMO_DELAY) || 2500);
console.log(`world demo feeding ${evPath} (cwd ${REPO})`);
