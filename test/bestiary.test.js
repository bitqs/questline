const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-bestiary-'));
process.env.SLIME_ROOT = TMP; // before requiring libs (ROOT is captured at require time)

/** @type {typeof import('../core/bestiary')} */
let best;
before(() => { best = require('../core/bestiary'); });
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });

/** @param {Array<[string, string]>} cases */
function expectAll(cases) {
  for (const [text, want] of cases) assert.equal(best.classify(text), want, `classify(${JSON.stringify(text)})`);
}

test('classify: one archetype per goal family, English', () => {
  expectAll([
    ['fix the login bug', 'hydra'],
    ['the app crashes when I click save', 'hydra'],
    ['debug the flaky websocket test', 'hydra'],
    ['refactor the parser into smaller modules', 'golem'],
    ['clean up and rename the helpers', 'golem'],
    ['implement dark mode', 'dragon'],
    ['add a new feature: export to CSV', 'dragon'],
    ['update the README and docs', 'wraith'],
    ['write docstrings for the API', 'wraith'],
    ['optimize the render loop, it is slow', 'clockwork'],
    ['improve performance of the query', 'clockwork'],
    ['research how other plugins handle hooks', 'sphinx'],
    ['investigate which library to use', 'sphinx'],
    ['deploy to production', 'titan'],
    ['publish v0.4 to npm', 'titan'],
  ]);
});

test('classify: Chinese prompts (no word boundaries)', () => {
  expectAll([
    ['修复登录报错', 'hydra'],
    ['这个页面崩溃了，帮我修一下', 'hydra'],
    ['重构一下 state.js', 'golem'],
    ['新增一个导出功能', 'dragon'],
    ['实现暗色模式', 'dragon'],
    ['补充文档和注释', 'wraith'],
    ['优化启动性能', 'clockwork'],
    ['调研一下竞品的做法', 'sphinx'],
    ['搜索相关资料', 'sphinx'],
    ['发布到线上', 'titan'],
    ['部署新版本并上线', 'titan'],
  ]);
});

test('classify: mixed language and CJK-adjacent English words', () => {
  expectAll([
    ['修复bug', 'hydra'],
    ['帮我 refactor 一下', 'golem'],
    ['deploy 一下', 'titan'],
    ['ＢＵＧ 修一下', 'hydra'], // full-width letters fold via NFKC
  ]);
});

test('classify: specific domain beats the generic "add/build" verb', () => {
  expectAll([
    ['add docs for the CLI', 'wraith'],
    ['add caching to speed up the API', 'clockwork'],
    ['add a test for the crash', 'hydra'],
    ['build and deploy the site', 'titan'],
    ['新增部署脚本并发布', 'titan'],
  ]);
});

test('classify: ties go to the keyword stated first, then fixed priority', () => {
  // equal weights — the leading word wins
  assert.equal(best.classify('调研性能'), 'sphinx');
  assert.equal(best.classify('性能调研'), 'clockwork');
  // fix typo in README is a docs job, not a bug hunt
  assert.equal(best.classify('fix typo in README'), 'wraith');
});

test('classify: word boundaries avoid false hits', () => {
  expectAll([
    ['address the reviewer notes', 'slime'], // "add" inside "address"
    ['update the prefix table', 'slime'],    // "fix" inside "prefix"
    ['documentary night', 'slime'],          // not "document"
    ['the ladder is broken', 'hydra'],
  ]);
});

test('classify: fallback is the Slime King', () => {
  expectAll([
    ['', 'slime'],
    ['hello', 'slime'],
    ['继续', 'slime'],
    ['/compact', 'slime'],
  ]);
  assert.equal(best.classify(null), 'slime');
  assert.equal(best.classify(undefined), 'slime');
  assert.equal(best.classify(12345), 'slime');
});

test('classify: deterministic and bounded on huge input', () => {
  const big = 'lorem ipsum '.repeat(20000) + ' deploy';
  const t0 = Date.now();
  const a = best.classify(big);
  assert.ok(Date.now() - t0 < 200, 'classifier must stay fast inside the 2 s hook budget');
  assert.equal(a, 'slime'); // only the first 4000 chars are read
  assert.equal(best.classify('fix the bug'), best.classify('fix the bug'));
});

test('every archetype id is reachable and the id list is stable', () => {
  assert.deepEqual(best.IDS, ['hydra', 'golem', 'dragon', 'wraith', 'clockwork', 'sphinx', 'titan', 'slime']);
  const hit = new Set(['fix bug', 'refactor', 'implement feature', 'docs', 'performance', 'research', 'deploy', 'hi'].map((t) => best.classify(t)));
  assert.equal(hit.size, best.IDS.length);
});

test('legacyFromName maps the old slime type labels', () => {
  assert.equal(best.legacyFromName('The Rabid Slime-Lab Glitch Slime'), 'hydra');
  assert.equal(best.legacyFromName('「远古・SL」重构史莱姆'), 'golem');
  assert.equal(best.legacyFromName('The Wild SL Hydra Slime'), 'dragon');
  assert.equal(best.legacyFromName('The Dusty SL Scroll Slime'), 'wraith');
  assert.equal(best.legacyFromName('The Heavy SL Rock Slime'), 'slime');
  assert.equal(best.archetypeOf({ name: 'x', archetype: 'sphinx' }), 'sphinx');
  assert.equal(best.archetypeOf({ name: 'The Iron SL Forge Slime', archetype: 'bogus' }), 'golem');
});

test('testSignal: pass / fail / not-a-test', () => {
  const bash = (/** @type {string} */ command, /** @type {unknown} */ tool_response) => ({ tool_name: 'Bash', tool_input: { command }, tool_response });
  assert.equal(best.testSignal(bash('npm test', { stdout: '# pass 12\n# fail 0' })), 'pass');
  assert.equal(best.testSignal(bash('node --test ./test/*.test.js 2>&1 | tail -5', { stdout: '# tests 9\n# pass 7\n# fail 2' })), 'fail');
  assert.equal(best.testSignal(bash('npx jest', { stdout: 'Tests:       1 failed, 4 passed, 5 total' })), 'fail');
  assert.equal(best.testSignal(bash('pytest -q', { stdout: '3 passed in 0.12s' })), 'pass');
  assert.equal(best.testSignal(bash('pytest -q', { stdout: '1 failed, 2 passed in 0.3s' })), 'fail');
  assert.equal(best.testSignal(bash('go test ./...', { stdout: '--- FAIL: TestX\nFAIL' })), 'fail');
  assert.equal(best.testSignal(bash('cargo test', { stdout: 'test result: ok. 5 passed; 0 failed' })), 'pass');
  assert.equal(best.testSignal(bash('npm test', { is_error: true })), 'fail');
  assert.equal(best.testSignal(bash('npm test', { stdout: '', exitCode: 1 })), 'fail');
  assert.equal(best.testSignal(bash('ls -la', { stdout: '2 failed' })), null);       // not a test command
  assert.equal(best.testSignal({ tool_name: 'Edit', tool_input: { command: 'npm test' } }), null);
  assert.equal(best.testSignal(null), null);
});

test('store: sightings, kills, fastest kill, first seen', () => {
  assert.equal(best.summary().discovered, 0);
  /** @type {import('../core/types').BossState} */
  const b = { name: 'B1', hp: 100 };
  assert.equal(best.tagBoss(b, 'fix the crash'), 'hydra');
  assert.equal(b.archetype, 'hydra');
  assert.equal(best.tagBoss(b, 'deploy it'), 'hydra'); // species is fixed at spawn
  /** @type {import('../core/types').BossState} */
  const respawn = { name: 'B2', hp: 100 };
  assert.equal(best.tagBoss(respawn, '', 'hydra'), 'hydra'); // mid-turn respawn inherits the turn's species
  best.recordKill('hydra', 90000, 1000000);
  best.recordKill('hydra', 30000, 2000000);
  best.recordKill('hydra', 60000, 3000000);
  best.recordKill('nonsense', 1, 1); // ignored
  const s = best.summary();
  const h = s.species.find((x) => x.id === 'hydra');
  assert.ok(h);
  assert.equal(h.kills, 3);
  assert.equal(h.fastestMs, 30000);
  assert.equal(h.seen, 2);
  assert.ok(h.found);
  assert.equal(s.discovered, 1);
  assert.equal(s.kills, 3);
  assert.equal(s.total, 8);
});

test('store: corrupt or hostile file reads as empty, never throws', () => {
  fs.writeFileSync(best.file(), '{"species":{"hydra":{"kills":"lots","fastestMs":-5},"__proto__":{"x":1},"evil":{"kills":9}}}');
  const s = best.summary();
  const h = s.species.find((x) => x.id === 'hydra');
  assert.ok(h);
  assert.equal(h.kills, undefined);
  assert.equal(h.fastestMs, undefined);
  assert.equal(s.kills, 0);
  fs.writeFileSync(best.file(), 'not json');
  assert.equal(best.summary().discovered, 0);
});

test('/slime:bestiary render: zh + en, found vs unknown, no control chars', () => {
  const { render } = require('../scripts/bestiary');
  const sum = {
    total: 8, discovered: 1, kills: 3,
    species: best.IDS.map((id) => (id === 'hydra'
      ? { id, found: true, kills: 3, fastestMs: 192000, firstSeen: Date.UTC(2026, 9, 12, 12) }
      : { id, found: false })),
  };
  const zh = render(/** @type {any} */ (sum), 'zh');
  assert.match(zh, /已发现 1\/8 种 · 累计击杀 3/);
  assert.match(zh, /🐍 九头蛇 {2}⚔ 击杀 ×3 · ⏱ 最快 3分12秒 · 初见 2026-10-12/);
  assert.match(zh, /尚未遭遇（试试说「重构」）/);
  const en = render(/** @type {any} */ (sum), 'en');
  assert.match(en, /1\/8 species found · 3 kills/);
  assert.match(en, /Hydra {2}⚔ kills ×3 · ⏱ best 3m12s/);
  assert.doesNotMatch(en, /[\u4e00-\u9fff]/); // English mode shows zero Chinese
  assert.doesNotMatch(zh + en, /[\x00-\x08\x0b-\x1f\x7f]/);
});
