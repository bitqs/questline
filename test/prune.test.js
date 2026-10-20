const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-prune-'));
process.env.SLIME_ROOT = tmp;
const { pruneOld } = require('../core/prune');
const state = require('../core/state');

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const DAY = 86400000;
/** @param {string} rel @param {number} ageDays */
function file(rel, ageDays) {
  const p = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, '{}');
  const t = new Date(Date.now() - ageDays * DAY);
  fs.utimesSync(p, t, t);
  return p;
}

test('pruneOld deletes only stale session/report files, keeps the live session', () => {
  const oldJson = file('sessions/old.json', 40);
  const oldJsonl = file('sessions/old.jsonl', 40);
  const oldReport = file('reports/old.txt', 40);
  const fresh = file('sessions/fresh.jsonl', 2);
  const live = file('sessions/live.jsonl', 99);
  const orphan = file('sessions/fresh.json.tmp.1234', 1);
  const foreign = file('sessions/notes.md', 99);
  const prof = file('profile.json', 99);
  const r = pruneOld(tmp, { retainDays: 30, keepId: 'live' });
  for (const p of [oldJson, oldJsonl, oldReport, orphan]) assert.ok(!fs.existsSync(p), `pruned ${p}`);
  for (const p of [fresh, live, foreign, prof]) assert.ok(fs.existsSync(p), `kept ${p}`);
  assert.equal(r.deleted, 4);
});

test('retainDays 0 (or non-positive) disables pruning', () => {
  const p = file('sessions/ancient.jsonl', 400);
  assert.equal(pruneOld(tmp, { retainDays: 0 }).deleted, 0);
  assert.ok(fs.existsSync(p));
});

test('pruneOld is bounded by maxDeletes', () => {
  for (let i = 0; i < 5; i++) file(`sessions/b${i}.jsonl`, 60);
  assert.equal(pruneOld(tmp, { retainDays: 30, maxDeletes: 2 }).deleted, 2);
});

test('pruneOld tolerates a missing state dir', () => {
  assert.deepEqual(pruneOld(path.join(tmp, 'nope')), { deleted: 0, scanned: 0 });
});

test('readTurnEvents equals readEvents sliced after the last turn_end', () => {
  const id = 'turns';
  /** @type {any[]} */
  const evs = [];
  for (let i = 0; i < 3000; i++) {
    evs.push(i % 97 === 96 ? { t: i, kind: 'turn_end', text: 'card\n' + 'x'.repeat(i % 50) }
      : { t: i, kind: i % 2 ? 'resolve' : 'cast', dmg: i % 5, text: '⚔️ 命中 '.repeat(1 + (i % 7)) });
  }
  // a payload that merely mentions the marker must not fool the tail reader
  evs.push({ t: 9998, kind: 'cast', meta: { kind: 'turn_end' } }); // raw marker, nested → exact fallback
  evs.push({ t: 9999, kind: 'cast', text: 'quoted "kind":"turn_end" inside text' });
  evs.push({ t: 10000, kind: 'resolve', dmg: 3 });
  state.ensureDirs();
  fs.writeFileSync(state.eventsPath(id), evs.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const all = state.readEvents(id);
  const want = all.slice(all.map((e) => e.kind).lastIndexOf('turn_end') + 1);
  assert.deepEqual(state.readTurnEvents(id), want);
  // no turn_end at all → every event; missing file → []
  fs.writeFileSync(state.eventsPath('noend'), '{"t":1,"kind":"cast"}\n{"t":2,"kind":"resolve"}\n');
  assert.equal(state.readTurnEvents('noend').length, 2);
  assert.deepEqual(state.readTurnEvents('missing'), []);
  // turn_end as the very last line → empty current turn
  fs.writeFileSync(state.eventsPath('ended'), '{"t":1,"kind":"cast"}\n{"t":2,"kind":"turn_end","text":"x"}\n');
  assert.deepEqual(state.readTurnEvents('ended'), []);
});

test('default (no retainDays) keeps every session file', () => {
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-prune-default-'));
  fs.mkdirSync(path.join(tmp2, 'sessions'), { recursive: true });
  const f = path.join(tmp2, 'sessions', 'old.jsonl');
  fs.writeFileSync(f, '{}');
  const old = (Date.now() - 400 * 86400000) / 1000;
  fs.utimesSync(f, old, old);
  assert.equal(pruneOld(tmp2).deleted, 0);
  assert.ok(fs.existsSync(f));
  fs.rmSync(tmp2, { recursive: true, force: true });
});
