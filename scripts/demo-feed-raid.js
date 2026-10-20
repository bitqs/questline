#!/usr/bin/env node
'use strict';
/* Raid Mode demo feed: synthesizes an 8-agent raid (all four classes, one agent
   falls, the rest report back, the boss dies) and loops. Writes the exact event
   shapes the real hooks write, into a throwaway SLIME_ROOT:
     SLIME_ROOT=/tmp/slime-raid node scripts/demo-feed-raid.js &
     SLIME_ROOT=/tmp/slime-raid SLIME_PORT=4138 node scripts/serve.js
     open http://127.0.0.1:4138/?raid=1        (or / for the compact raid panel)
   `--replay out.json` runs one cycle on a virtual clock and writes it as a
   SlimeRaid.loadReplay() file instead (for frame-stepped video capture). */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const raid = require('../core/raid');

const ROOT = process.env.SLIME_ROOT || path.join(os.tmpdir(), 'slime-raid-demo');
const dir = path.join(ROOT, 'sessions');
fs.mkdirSync(dir, { recursive: true });
const sid = 'raid-demo';
const evPath = path.join(dir, `${sid}.jsonl`);
const snapPath = path.join(dir, `${sid}.json`);

const PARTY = [
  { type: 'Explore', desc: 'scout: map the repo' },
  { type: 'Plan', desc: 'architect: plan the refactor' },
  { type: 'general-purpose', desc: 'api: rewrite handlers' },
  { type: 'Explore', desc: 'tracer: find callers' },
  { type: 'general-purpose', desc: 'ui: polish arena' },
  { type: 'security-reviewer', desc: 'sec: review auth' },
  { type: 'general-purpose', desc: 'tests: harden suite' },
  { type: 'Explore', desc: 'docs: read the spec' },
];
/** tool calls typical for each class: [tool, input] @type {Record<string, Array<[string, Record<string, unknown>]>>} */
const MOVES = {
  ranger: [['Read', { file_path: 'core/boss.js' }], ['Grep', { pattern: 'agent_id' }], ['Glob', { pattern: '**/*.test.js' }], ['Read', { file_path: 'public/arena.js' }], ['WebFetch', { url: 'https://code.claude.com/docs/en/hooks' }]],
  mage: [['Read', { file_path: 'docs/STRUCTURE.md' }], ['TodoWrite', {}], ['Grep', { pattern: 'SubagentStop' }], ['Write', { file_path: 'docs/plan.md' }]],
  knight: [['Edit', { file_path: 'core/hud.js' }], ['Edit', { file_path: 'scripts/serve.js' }], ['Bash', { command: 'node --test ./test/*.test.js' }], ['Write', { file_path: 'public/raid.js' }], ['Bash', { command: 'git commit -m wip' }], ['Read', { file_path: 'core/state.js' }]],
  beast: [['Grep', { pattern: 'innerHTML' }], ['Read', { file_path: 'core/safe-io.js' }], ['Bash', { command: 'npx tsc -p .' }], ['Edit', { file_path: 'core/safe-io.js' }]],
};

const ri = process.argv.indexOf('--replay');
const REPLAY_OUT = ri >= 0 ? process.argv[ri + 1] || '' : '';
let vclock = 0;
/** @type {Array<Record<string, unknown>>} */
const recorded = [];
const now = () => (REPLAY_OUT ? vclock : Date.now());

/** @param {Record<string, unknown>} ev */
function emit(ev) {
  if (REPLAY_OUT) { recorded.push({ at: vclock, t: vclock, ...ev }); return; }
  fs.appendFileSync(evPath, JSON.stringify({ t: Date.now(), ...ev }) + '\n');
}
function touchSnap() {
  if (REPLAY_OUT) return;
  fs.writeFileSync(snapPath, JSON.stringify({ sessionId: sid, turn: 1, combo: 0, kills: 0, dmg: 0, summons: PARTY.length, inTurn: true, updated: Date.now() }));
}
const sleep = (/** @type {number} */ ms) => (REPLAY_OUT ? (vclock += ms, Promise.resolve()) : new Promise((r) => setTimeout(r, ms)));
const pick = (/** @type {any[]} */ a) => a[Math.floor(Math.random() * a.length)];

async function cycle() {
  touchSnap();
  emit({ kind: 'raid_reset' });
  emit({ kind: 'raid_boss', boss: 'Demo Hydra · 重构 v2', maxHp: 1150 });
  const live = PARTY.map((p, i) => ({ ...p, id: `demo${Date.now().toString(36)}${i}`, cls: raid.classFor(p.type), done: false }));
  for (const a of live) {
    emit({ kind: 'raid_spawn', agentType: a.type, agentName: a.desc });
    await sleep(350);
    emit({ kind: 'raid_join', agent: a.id, agentType: a.type, agentName: a.desc });
  }
  const t0 = now();
  const finishAt = live.map((_, i) => 26000 + i * 3200);
  const FALLS = 3; // the tracer stumbles into a failing call chain
  while (live.some((a) => !a.done)) {
    const el = now() - t0;
    for (let i = 0; i < live.length; i++) {
      const a = live[i];
      if (!a.done && el >= finishAt[i]) {
        a.done = true;
        if (i !== FALLS) emit({ kind: 'cast', tool: 'SubagentHandback', agent: a.id, agentType: a.type, act: 'done', tgt: '' });
        emit({ kind: 'summon_back', agent: a.id, agentType: a.type, ok: i !== FALLS, text: '🐺 summon returns' });
      }
    }
    const fighters = live.filter((a) => !a.done);
    if (!fighters.length) break;
    const a = pick(fighters);
    const [tool, input] = pick(MOVES[a.cls]);
    const act = raid.actKey(tool, input);
    emit({ kind: 'cast', tool, agent: a.id, agentType: a.type, agentName: a.desc, act, tgt: raid.targetFor(tool, input) });
    await sleep(140);
    const ok = Math.random() > (live.indexOf(a) === FALLS ? 0.4 : 0.08);
    emit({ kind: 'resolve', tool, agent: a.id, agentType: a.type, act, ok, ...(ok ? {} : { hit: true }) });
    await sleep(60 + Math.random() * 120);
    touchSnap();
  }
  await sleep(9000);
}

(async () => {
  if (REPLAY_OUT) {
    await cycle();
    const data = { title: '⚔️ 团战模式 · 演示', boss: 'Demo Hydra · 重构 v2', maxHp: 1150, durationMs: vclock, events: recorded.filter((e) => e.kind !== 'raid_reset' && e.kind !== 'raid_boss') };
    fs.writeFileSync(REPLAY_OUT, JSON.stringify(data));
    console.log(`demo replay: ${data.events.length} events, ${(vclock / 1000).toFixed(1)}s → ${REPLAY_OUT}`);
    return;
  }
  console.log(`raid demo feed → ${evPath}`);
  for (;;) await cycle();
})();
