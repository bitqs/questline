'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-replay-test-'));
process.env.SLIME_ROOT = tmp;                       // before requiring libs
const replay = require('../core/replay');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const T = 1_700_000_000_000;
const ev = (s, o) => ({ t: T + s * 1000, ...o });
const SESSION = [
  ev(0, { kind: 'encounter', bossName: 'Boss X', est: 90000 }),
  ev(1, { kind: 'cast', tool: 'Edit' }), ev(2, { kind: 'resolve', tool: 'Edit', dmg: 40, combo: 1 }),
  ev(3, { kind: 'resolve', tool: 'Edit', dmg: 30, combo: 2 }),
  ev(4, { kind: 'resolve', tool: 'Bash', hit: true, combo: 0 }),          // backfire resets
  ev(5, { kind: 'resolve', tool: 'Edit', dmg: 10, combo: 1 }), ev(6, { kind: 'resolve', tool: 'Write', dmg: 20, combo: 2 }),
  ev(7, { kind: 'resolve', tool: 'Edit', dmg: 5, combo: 3 }),
  ev(8, { kind: 'resolve', tool: 'Bash', kill: true, combo: 3 }),
  ev(9, { kind: 'minion_down', minion: 'm1' }),
  ev(10, { kind: 'turn_end' }),
  ev(600, { kind: 'boss_down', boss: 'Boss X', xp: 300 }),
  ev(601, { kind: 'chest_open', chestTier: 'gold', xp: 120 }),
  ev(602, { kind: 'badge_unlocked', badge: 'combo-king' }),
];

test('parseJsonl skips torn lines and sorts by time', () => {
  const text = [JSON.stringify(SESSION[2]), '{"kind":"resol', JSON.stringify(SESSION[0]), '', 'null'].join('\n');
  const out = replay.parseJsonl(text);
  assert.equal(out.length, 2);
  assert.equal(out[0].kind, 'encounter');
});

test('summarize counts only true facts from the stream', () => {
  const s = replay.summarize(SESSION);
  assert.equal(s.lines, 105);
  assert.equal(s.hits, 5);
  assert.equal(s.errors, 1);
  assert.equal(s.kills, 2);                          // 1 green test + 1 minion
  assert.equal(s.bestCombo, 3);
  assert.deepEqual(s.streak.map((h) => h.dmg), [10, 20, 5]);   // the run after the backfire
  assert.equal(s.linesBeforeStreak, 70);
  assert.equal(s.minutes, 10);
  assert.ok(s.bossDown);
  assert.deepEqual(s.chest, { tier: 'gold', xp: 120, perk: '' });
  assert.ok(s.tokensEstimated);
  assert.equal(s.tokens, 90000);
  assert.equal(s.cost, null);
});

test('usage only counts when it belongs to this session window', () => {
  const fresh = { fiveHour: null, sevenDay: null, contextPct: null, source: null, ctxTokens: 1000, outTokens: 500, cost: 1.5, t: T + 601000 };
  const s = replay.summarize(SESSION, { usage: fresh });
  assert.equal(s.tokens, 1500);
  assert.equal(s.cost, 1.5);
  const stale = { ...fresh, t: T - 86400000 };
  assert.equal(replay.summarize(SESSION, { usage: stale }).cost, null);
});

test('claim is backed by the data', () => {
  const s = replay.summarize(SESSION);
  const c = replay.claim(s);
  assert.equal(c.key, 'replay.claim.lines');
  assert.equal(c.big, '105');
  const small = replay.summarize(SESSION.slice(0, 3));
  assert.notEqual(replay.claim(small).big, '105');
});

test('plan is 30–45 s for a full fight, beat-aligned, and drops empty scenes', () => {
  const s = replay.summarize(SESSION);
  const p = replay.plan(s);
  assert.ok(p.duration >= 30 && p.duration <= 45, `duration ${p.duration}`);
  assert.equal(p.scenes[0].id, 'hook');
  assert.equal(p.scenes[0].at, 0);
  assert.ok(p.scenes[1].at <= 2, 'layout changes by 2 s');
  for (const sc of p.scenes) assert.ok(Math.abs(sc.at / p.beat - Math.round(sc.at / p.beat)) < 1e-3, `${sc.id} on the beat grid`);
  const bare = replay.plan(replay.summarize(SESSION.slice(0, 2)));
  assert.ok(!bare.scenes.some((x) => x.id === 'chest' || x.id === 'victory'));
});

test('schedule keeps combo hits inside the combo scene with falling HP', () => {
  const s = replay.summarize(SESSION);
  const p = replay.plan(s);
  const sc = replay.schedule(s, p);
  const combo = p.scenes.find((x) => x.id === 'combo');
  assert.ok(combo);
  assert.equal(sc.combo.length, 3);
  for (const h of sc.combo) assert.ok(h.at >= combo.at && h.at < combo.at + combo.dur);
  assert.ok(sc.combo[0].hp > sc.combo[2].hp);
  assert.ok(Math.abs(sc.hpBeforeStreak - (100 - (70 / 105) * 100)) < 1e-6);
  assert.equal(sc.kills.length, 2);
});

test('fmtTokens reads naturally in zh and en', () => {
  assert.equal(replay.fmtTokens(238700, 'zh'), '23.9 万');
  assert.equal(replay.fmtTokens(238700, 'en'), '239K');
});

test('every replay.* locale key exists in both en and zh', () => {
  const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'locales', 'en.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'locales', 'zh.json'), 'utf8'));
  const ke = Object.keys(en).filter((k) => k.startsWith('replay.')).sort();
  const kz = Object.keys(zh).filter((k) => k.startsWith('replay.')).sort();
  assert.ok(ke.length > 20);
  assert.deepEqual(ke, kz);
});

test('music bed renders a valid WAV of the plan length', () => {
  const s = replay.summarize(SESSION);
  const p = replay.plan(s);
  const wav = require('../scripts/replay-audio').render(p, replay.schedule(s, p));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  const secs = (wav.length - 44) / 4 / 44100;
  assert.ok(secs >= p.duration && secs <= p.duration + 2);
});
