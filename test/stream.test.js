'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.SLIME_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-stream-'));
after(() => fs.rmSync(process.env.SLIME_ROOT, { recursive: true, force: true }));
const SS = require('../public/stream.js');
const { createServer } = require('../scripts/serve');

test('parseOpts: off by default; stream=1 → landscape, privacy ON, zh, legend 60s', () => {
  assert.equal(SS.parseOpts('').stream, false);
  assert.equal(SS.parseOpts('?stream=0').stream, false);
  const o = SS.parseOpts('?stream=1');
  assert.deepEqual([o.stream, o.layout, o.overlay, o.privacy, o.lang, o.legendEvery], [true, 'landscape', false, true, 'zh', 60]);
  assert.equal(SS.parseOpts('?stream=1&layout=portrait').layout, 'portrait');
  assert.equal(SS.parseOpts('?stream=1&overlay=1').overlay, true);
  assert.equal(SS.parseOpts('?stream=1&privacy=0').privacy, false);
  assert.equal(SS.parseOpts('?stream=1&lang=en').lang, 'en');
  assert.equal(SS.parseOpts('?stream=1&legend=0').legendEvery, 0);
  assert.equal(SS.parseOpts('?stream=1&legend=5').legendEvery, 20, 'legend cadence is clamped (no strobe)');
  assert.equal(SS.parseOpts('?stream=1&session=../../etc').session, null, 'session id is regex-guarded');
});

test('zh and en catalogs have identical key shapes', () => {
  /** @param {any} o @param {string} p @returns {string[]} */
  const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) ? keys(v, `${p}${k}.`) : [`${p}${k}`]);
  assert.deepEqual(keys(SS.STR.zh).sort(), keys(SS.STR.en).sort());
  assert.equal(SS.STR.zh.legend.length, SS.STR.en.legend.length);
});

test('privacy: events lose paths, file names, prompt-derived names and todo text', () => {
  const sc = SS.createScrubber('zh');
  const real = 'Fix the login bug in /home/qs/secret-proj';
  const enc = sc.event({ kind: 'encounter', bossName: real, text: `⚡ ${real} appears!` });
  assert.notEqual(enc.bossName, real);
  assert.equal(enc.bossName, SS.publicBossName(real, 'zh'), 'deterministic alias');
  assert.doesNotMatch(JSON.stringify(enc), /login|secret|home/);

  const cast = sc.event({ kind: 'cast', tool: 'Edit', text: '⚔️ carves [Edit] → C:\\Users\\qs\\proj\\auth.ts…' });
  assert.equal(cast.tool, 'Edit');
  assert.doesNotMatch(cast.text, /auth|Users|proj/);
  const test1 = sc.event({ kind: 'cast', tool: 'Bash', text: '💥 [Bash] → npm test' });
  assert.equal(test1._test, true, 'test intent survives as a flag, not as text');
  assert.doesNotMatch(test1.text, /npm/);

  const md = sc.event({ kind: 'minion_down', minion: 'secret-proj·小兵 2', text: '✄ slain: rotate the API keys' });
  assert.equal(md.minion, '小怪 2');
  assert.doesNotMatch(JSON.stringify(md), /secret|API/);

  const plan = sc.event({ kind: 'plan_scroll', plan: '1. migrate prod db', est: 1000 });
  assert.doesNotMatch(plan.plan, /prod/);
  const q = sc.event({ kind: 'choice_open', questions: [{ q: 'Deploy to prod?', opts: ['Yes, deploy', 'No'] }] });
  assert.deepEqual(q.questions[0].opts, ['选项 1', '选项 2']);
  assert.doesNotMatch(q.questions[0].q, /prod/);
  assert.deepEqual(sc.event({ kind: 'choice_made', chosen: ['No'] }).chosen, ['选项 2'], 'chosen maps to the same alias');

  const te = sc.event({ kind: 'turn_end', text: '🏆 回合 3 结束 — 评级 S\n(edited auth.ts, db.ts)' });
  assert.match(te.text, /评级 S/, 'rank kept so the S-rank ceremony still fires');
  assert.doesNotMatch(te.text, /auth/);
  assert.equal(sc.event({ kind: 'potion', text: 'last thing claude said about /etc/passwd' }).text, '');
  assert.equal(sc.event({ kind: 'level_up', text: '⭐ 升级 — 现为 老兵 (Lv10)' }).text, '⭐ 升级 — 现为 老兵 (Lv10)', 'game texts pass');
});

test('privacy: /state loses cwd, cost, lastText, todo text; boss alias matches the event alias', () => {
  const sc = SS.createScrubber('zh');
  const data = {
    lang: 'en',
    snapshot: { sessionId: 's', cwd: 'D:/work/secret', lastText: 'reading .env', kills: 2, dmg: 40,
      boss: { name: 'Refactor billing', hp: 62 },
      todos: [{ content: 'rotate keys', status: 'pending', label: 'secret·小兵 1', activeForm: 'Rotating keys', form: 0 }] },
    usage: { cost: 12.34, durationMs: 1000 },
  };
  const out = sc.state(data);
  const s = JSON.stringify(out);
  assert.doesNotMatch(s, /secret|rotate|Rotating|billing|\.env|12\.34/);
  assert.equal(out.snapshot.boss.name, sc.event({ kind: 'encounter', bossName: 'Refactor billing' }).bossName);
  assert.equal(out.snapshot.boss.hp, 62);
  assert.equal(out.snapshot.todos[0].label, '小怪 1');
  assert.equal(out.snapshot.kills, 2);
  assert.equal(out.usage.durationMs, 1000);
  assert.equal(data.snapshot.cwd, 'D:/work/secret', 'input is not mutated');
});

test('captions say what is happening in plain words', () => {
  assert.match(SS.captionFor({ kind: 'cast', tool: 'Edit' }, { combo: 12 }, 'zh').text, /正在编辑代码/);
  assert.equal(SS.captionFor({ kind: 'cast', tool: 'Edit' }, { combo: 12 }, 'zh').extra, '连击 ×12');
  assert.match(SS.captionFor({ kind: 'cast', tool: 'Bash', _test: true }, {}, 'zh').text, /跑测试/);
  const kill = SS.captionFor({ kind: 'resolve', kill: true }, {}, 'zh');
  assert.equal(kill.text, '✅ 测试通过 · 斩杀小怪');
  assert.ok(kill.prio > SS.captionFor({ kind: 'cast', tool: 'Read' }, {}, 'zh').prio, 'a kill outranks routine casts');
  assert.equal(SS.captionFor({ kind: 'resolve', hit: true }, {}, 'zh').tone, 'bad');
  assert.match(SS.captionFor({ kind: 'resolve', dmg: 64, combo: 11 }, {}, 'zh').text, /暴击/);
  assert.equal(SS.captionFor({ kind: 'resolve', dmg: 0, combo: 1 }, {}, 'zh'), null, 'no-op resolves keep the last caption');
  assert.match(SS.captionFor({ kind: 'boss_down' }, {}, 'zh').text, /Boss 被击败/);
  assert.match(SS.captionFor({ kind: 'cast', tool: 'Edit' }, {}, 'en').text, /editing code/);
  assert.equal(SS.captionFor({ kind: 'mystery' }, {}, 'zh'), null);
});

test('banners only for the big moments', () => {
  assert.equal(SS.bannerFor({ kind: 'boss_down', xp: 380 }, 'zh').sub, '+380 经验');
  assert.equal(SS.bannerFor({ kind: 'level_up', text: '⭐ LEVEL UP — now Veteran (Lv10)' }, 'zh').sub, '等级 Lv10');
  assert.equal(SS.bannerFor({ kind: 'chest_open', chestTier: 'jackpot' }, 'zh').sub, '💰 大奖！');
  assert.equal(SS.bannerFor({ kind: 'chest_open', chestTier: 'weird' }, 'zh').sub, '银宝箱');
  for (const kind of ['cast', 'resolve', 'minion_down', 'encounter', 'turn_end']) assert.equal(SS.bannerFor({ kind }, 'zh'), null, kind);
});

test('number formats stay short at stream size', () => {
  assert.equal(SS.fmtNum(1240, 'zh'), '1,240');
  assert.equal(SS.fmtNum(12345, 'zh'), '1.2万');
  assert.equal(SS.fmtNum(12345, 'en'), '12.3k');
  assert.equal(SS.fmtTime(754000), '12:34');
  assert.equal(SS.fmtTime(3723000), '1:02:03');
});

test('stream.js never writes event data through innerHTML', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'stream.js'), 'utf8');
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});

test('/slime:stream documents all three stream URLs and the plugin-root launcher', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', 'commands', 'stream.md'), 'utf8');
  assert.match(doc, /CLAUDE_PLUGIN_ROOT/);
  for (const q of ['?stream=1', '?stream=1&layout=portrait', '?stream=1&overlay=1', '&privacy=0']) assert.ok(doc.includes(q), q);
});

test('serve: /stream.js and /stream.css are whitelisted with the right mime', async () => {
  const srv = createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(undefined)));
  const addr = srv.address();
  const port = addr && typeof addr === 'object' ? addr.port : 0;
  const js = await fetch(`http://127.0.0.1:${port}/stream.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type') || '', /javascript/);
  const css = await fetch(`http://127.0.0.1:${port}/stream.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') || '', /text\/css/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/stream.css.map`)).status, 404);
  await new Promise((r) => srv.close(() => r(undefined)));
});
