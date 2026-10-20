'use strict';
// Pure core of the slime-panel mod (mod/hooks/core.ts): cells encoding,
// captions, privacy, headline, flash governor. Node 24 strips the types.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-panel-'));
process.env.SLIME_ROOT = tmp;

/** @type {any} */
let core;
before(async () => { core = await import('../mod/hooks/core.ts'); });
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

test('toCells packs two pixels per cell as little-endian [codePoint, fg, bg]', () => {
  const c = core.makeCanvas(2, 2);
  core.put(c, 0, 0, 0xff0000); core.put(c, 0, 1, 0x0000ff); // half/half
  core.put(c, 1, 0, 0x00ff00); core.put(c, 1, 1, 0x00ff00); // solid
  const { cells, columns, rows } = core.toCells(c);
  assert.equal(columns, 2); assert.equal(rows, 1);
  const w = new Uint32Array(new Uint8Array(Buffer.from(cells, 'base64')).buffer);
  assert.equal(w[0], 0x2580);
  assert.equal(w[1], (0xff0000 & 0xf8f8f8) | 0x040404);
  assert.equal(w[2], (0x0000ff & 0xf8f8f8) | 0x040404);
  assert.equal(w[3], 0x2580, 'a solid cell is a half block too (never a squashable blank)');
  assert.equal(w[4], w[5]);
});

test('an unpainted cell keeps the terminal default colors', () => {
  const w = new Uint32Array(new Uint8Array(Buffer.from(core.toCells(core.makeCanvas(1, 2)).cells, 'base64')).buffer);
  assert.deepEqual([...w], [0x20, 0x01000000, 0x01000000]);
});

const SNAP = { sessionId: 's', turn: 2, combo: 0, kills: 1, dmg: 40, inTurn: true,
  boss: { name: 'Secret Project Dragon', hp: 62 },
  todos: [{ content: 'fix login.ts', label: 'fix login.ts', status: 'in_progress' }] };
const EVENTS = [
  { t: 1, kind: 'encounter', bossName: 'Secret Project Dragon' },
  { t: 2, kind: 'cast', tool: 'Edit', text: '⚔️ Carves with [Edit] → login.ts' },
  { t: 3, kind: 'resolve', dmg: 64, combo: 7, text: '⚔️ CRIT! 64 dmg' },
];

test('stream mode hides the boss name and todo text; captions never echo event text', () => {
  const hidden = core.buildView(SNAP, EVENTS, 'zh', true);
  const shown = core.buildView(SNAP, EVENTS, 'zh', false);
  const all = (v) => JSON.stringify(v.feed);
  assert.ok(!all(hidden).includes('Dragon'));
  assert.ok(all(shown).includes('Dragon'));
  assert.ok(!all(shown).includes('login.ts'), 'file names in event text never reach the feed');
  assert.equal(hidden.combo, 7, 'combo follows the stream when the snapshot lags');
});

test('headline says in plain words who does what and how the boss is', () => {
  const v = core.buildView(SNAP, EVENTS, 'zh', true);
  assert.equal(core.headline(v, 'zh'), 'Claude 正在改代码 · Boss 血量 62%');
  assert.equal(core.headline(v, 'en'), 'Claude is editing code · Boss HP 62%');
  assert.equal(core.headline(core.buildView(null, [], 'zh', true), 'zh').startsWith('还没有战斗'), true);
});

test('clean drops control characters like hud.sanitize', () => {
  assert.equal(core.clean('a\x1b[31mb\x07c‮', 60), 'a[31mbc');
});

test('flashes stay at three a second or fewer', () => {
  const burst = [];
  for (let i = 0; i < 10; i++) burst.push(...core.fxFor({ t: i, kind: 'resolve', dmg: 20 }, i * 0.05));
  const flashes = core.governFlashes(burst).filter((f) => f.kind === 'flash');
  assert.ok(flashes.length <= 2, `got ${flashes.length} flashes in 0.5 s`);
});

test('toasts only for the big moments', () => {
  assert.equal(core.toastFor({ kind: 'resolve', dmg: 5 }, 'zh', true), null);
  assert.match(String(core.toastFor({ kind: 'boss_down', xp: 380 }, 'zh', true)), /Boss 被击败/);
});
