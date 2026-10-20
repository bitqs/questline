'use strict';
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-score-'));
process.env.SLIME_ROOT = tmp;   // house pattern (score.js itself never touches state)
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../public/score.js');
const { FIGHT } = require('../scripts/demo-feed-score.js');

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('boss key is seeded deterministically from the name, minor family', () => {
  const a = S.keyFor('空指针巨龙'), b = S.keyFor('空指针巨龙');
  assert.deepEqual(a, b);
  assert.equal(S.keyName(a), 'F minor');
  assert.equal(S.keyName(a, true), 'F 小调');
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const k = S.keyFor('boss ' + i);
    assert.ok(['aeolian', 'dorian', 'phrygian', 'harmonic'].includes(k.mode));
    assert.ok(k.tonic >= 31 && k.tonic <= 42, 'tonic stays in the bass register');
    seen.add(k.pc + k.mode);
  }
  assert.ok(seen.size > 30, 'names spread over many keys');
});

test('motif and every progression chord stay diatonic in every mode', () => {
  for (const mode of Object.keys(S.MODES)) {
    const k = { pc: 9, tonic: 33, mode };
    for (const [, deg] of S.MOTIF) { const m = S.degToMidi(k, deg); assert.equal(S.snapToScale(k, m), m); }
    for (const r of S.PROG[mode] || []) for (const m of S.voice(k, [r, r + 2, r + 4], 60)) assert.equal(S.snapToScale(k, m), m);
  }
  const hk = { pc: 9, tonic: 33, mode: 'harmonic' };
  assert.deepEqual(S.voice(hk, [4, 6, 8], 60).map((m) => m % 12).sort((a, b) => a - b), [4, 8, 11],
    'tension V chord is major (E G# B in A harmonic minor)');
});

test('snapToScale re-pitches any frequency onto the key', () => {
  const k = { pc: 0, tonic: 36, mode: 'ionian' };
  assert.equal(S.snapToScale(k, 61), 60);   // C# → C (tie goes down)
  assert.equal(S.snapToScale(k, 66), 65);   // F# → F
  assert.equal(S.snapToScale(k, 64), 64);
});

test('quantization only ever waits forward to the grid', () => {
  assert.equal(S.nextGrid(10.01, 0, 0.5), 10.5);
  assert.equal(S.nextGrid(10, 0, 0.5), 10);
  assert.equal(S.nextGrid(3.3, 0.1, 2), 4.1);
  for (let t = 0; t < 5; t += 0.137) assert.ok(S.nextGrid(t, 0, 0.125) >= t - 1e-9);
});

test('combo → layers: 0–3 drums, 4–9 + bass/arp, 10+ drop', () => {
  assert.deepEqual([0, 3, 4, 9, 10, 40].map(S.levelForCombo), [1, 1, 2, 2, 3, 3]);
});

test('offline SFX mapping mirrors arena audioFor', () => {
  assert.equal(S.sfxNameFor({ kind: 'resolve', combo: 3 }), 'hit');
  assert.equal(S.sfxNameFor({ kind: 'resolve', combo: 12 }), 'crit');
  assert.equal(S.sfxNameFor({ kind: 'resolve', kill: true }), 'kill');
  assert.equal(S.sfxNameFor({ kind: 'cast', tool: 'Agent' }), 'summon');
  assert.equal(S.sfxNameFor({ kind: 'cast', tool: 'Bash' }), null);
  assert.equal(S.sfxNameFor({ kind: 'boss_down' }), null, 'victory is a score cue, not an SFX');
  for (const n of ['hit', 'crit', 'kill', 'choice', 'summon', 'potion', 'ui', 'ultimate']) assert.ok(S.SFX_RECIPES[n]);
});

test('victory fanfare reuses the motif head rhythm (3-3-2)', () => {
  assert.deepEqual(S.FANFARE.slice(0, 3).map((n) => n[0]), S.MOTIF.slice(0, 3).map((n) => n[0]));
});

test('demo fight script walks every arrangement stage in 60 s', () => {
  const kinds = FIGHT.map((b) => b.d && b.d.kind);
  for (const k of ['encounter', 'resolve', 'loot_drop', 'boss_broken', 'boss_down', 'chest_open', 'level_up']) assert.ok(kinds.includes(k), k);
  const combos = FIGHT.map((b) => (b.d && typeof b.d.combo === 'number' ? b.d.combo : 0));
  assert.ok(Math.max(...combos) >= 10, 'reaches the drop');
  assert.ok(FIGHT.some((b) => b.hp != null && b.hp < 30), 'reaches low-HP tension');
  assert.ok(FIGHT.every((b) => b.t > 0 && b.t < 60));
});
