// Logic audit (lab/logic) — one regression test per verified real-world bug.
// Each test reproduces what current Claude Code (2.1.30x) actually sends.
const { test, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-logic-'));
process.env.SLIME_ROOT = ROOT;
delete process.env.CLAUDE_PROJECT_DIR;
const ENV = { ...process.env, SLIME_ROOT: ROOT, SLIME_LANG: 'en' };
const S = (f) => path.join(__dirname, '..', 'scripts', f);
after(() => { try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {} });

/** @param {string} script @param {object} payload @param {Record<string,string>} [env] */
function run(script, payload, env = {}) {
  return execFileSync('node', [S(script)], { input: JSON.stringify(payload), env: { ...ENV, ...env } }).toString();
}
const kinds = (sid) => require('../core/state').readEvents(sid).map((e) => e.kind);
const count = (sid, k) => kinds(sid).filter((x) => x === k).length;

// ── 🔴 todos arrive as TaskCreate/TaskUpdate (TodoWrite is off by default) ──
test('TaskCreate/TaskUpdate drive the minion rail, minion kills and the boss break', () => {
  const state = require('../core/state');
  const sid = 'tasks1', cwd = '/p/tasks';
  run('hook-prompt.js', { session_id: sid, cwd, prompt: 'add a login page' });
  const create = (id, subject) => run('hook-posttool.js', { session_id: sid, cwd, hook_event_name: 'PostToolUse',
    tool_name: 'TaskCreate', tool_input: { subject, description: 'd', activeForm: subject + 'ing' },
    tool_response: { task: { id, subject } } });
  const update = (taskId, status) => run('hook-posttool.js', { session_id: sid, cwd, hook_event_name: 'PostToolUse',
    tool_name: 'TaskUpdate', tool_input: { taskId, status },
    tool_response: { success: true, taskId, updatedFields: ['status'], statusChange: { from: 'pending', to: status } } });
  create('1', 'Build form');
  create('2', 'Wire API');
  let snap = state.readSnapshot(sid);
  assert.ok(Array.isArray(snap.todos), 'TaskCreate must populate snap.todos');
  assert.deepEqual(snap.todos.map((t) => [t.content, t.status]), [['Build form', 'pending'], ['Wire API', 'pending']]);
  update('1', 'in_progress');
  update('1', 'completed');
  snap = state.readSnapshot(sid);
  assert.deepEqual(snap.todos.map((t) => t.status), ['completed', 'pending']);
  assert.equal(count(sid, 'minion_down'), 1, 'completing a task slays one minion');
  update('2', 'completed');
  assert.equal(count(sid, 'boss_broken'), 1, 'all tasks done breaks the boss guard');
});

test('TaskUpdate status "deleted" removes the minion instead of counting it', () => {
  const state = require('../core/state');
  const sid = 'tasks2', cwd = '/p/tasks2';
  run('hook-prompt.js', { session_id: sid, cwd, prompt: 'fix crash' });
  for (const [id, s] of [['1', 'A'], ['2', 'B']]) run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'TaskCreate',
    tool_input: { subject: s, description: '' }, tool_response: { task: { id, subject: s } } });
  run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'TaskUpdate', tool_input: { taskId: '2', status: 'deleted' },
    tool_response: { success: true, taskId: '2', updatedFields: ['deleted'] } });
  assert.deepEqual(state.readSnapshot(sid).todos.map((t) => t.content), ['A']);
});

// ── 🟠 phantom second kill: all-done todos after an auto-down ──────────────
test('all-done todos after an auto-down do not spawn and kill a phantom boss', () => {
  const state = require('../core/state');
  const boss = require('../core/boss');
  const sid = 'phantom', cwd = '/p/phantom';
  run('hook-prompt.js', { session_id: sid, cwd, prompt: 'refactor parser' });
  const b = boss.loadOrCreate(cwd, '');
  b.estLines = 40; b.dmgTaken = 39; b.hp = 3; boss.save(cwd, b);
  run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'Edit',
    tool_input: { file_path: 'a.js', new_string: 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj' } });
  assert.equal(count(sid, 'boss_down'), 1, 'the edit finishes the boss');
  run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'TodoWrite',
    tool_input: { todos: [{ content: 'x', status: 'completed', activeForm: 'x' }] } });
  run('hook-stop.js', { session_id: sid, cwd });
  assert.equal(count(sid, 'boss_down'), 1, 'exactly one kill for one fight');
  assert.equal(state.readProfile().milestones.filter((m) => m.boss === b.name || m.project === cwd).length, 1);
});

test('a boss spawned only by a test run after an auto-down is not killed by all-done todos', () => {
  const state = require('../core/state');
  const boss = require('../core/boss');
  const sid = 'phantom2', cwd = '/p/phantom2';
  run('hook-prompt.js', { session_id: sid, cwd, prompt: 'refactor parser' });
  const b = boss.loadOrCreate(cwd, '');
  b.estLines = 40; b.dmgTaken = 39; b.hp = 3; boss.save(cwd, b);
  run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'Edit',
    tool_input: { file_path: 'a.js', new_string: 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj' } });
  run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'Bash', tool_input: { command: 'npm test' } });
  run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'TaskUpdate', tool_input: { taskId: '1', status: 'completed' },
    tool_response: { success: true, taskId: '1', updatedFields: ['status'] } });
  run('hook-stop.js', { session_id: sid, cwd });
  assert.equal(count(sid, 'boss_down'), 1, 'one fight, one kill');
  assert.equal(state.readProfile().milestones.filter((m) => m.project === cwd).length, 1);
});

// ── 🟡 test kills never reached the fight totals ───────────────────────────
test('a test kill in an earlier turn still pays out when the boss dies later', () => {
  const state = require('../core/state');
  const boss = require('../core/boss');
  const sid = 'fightkills', cwd = '/p/fightkills';
  run('hook-prompt.js', { session_id: sid, cwd, prompt: 'add export' });
  run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'Bash', tool_input: { command: 'npm test' } });
  assert.equal(boss.loadOrCreate(cwd, '').fightKills, 1, 'the kill is part of the fight');
  run('hook-stop.js', { session_id: sid, cwd });
  run('hook-prompt.js', { session_id: sid, cwd, prompt: 'add export' });
  const b = boss.loadOrCreate(cwd, '');
  b.estLines = 40; b.dmgTaken = 39; b.hp = 3; boss.save(cwd, b);
  run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'Edit', tool_input: { file_path: 'a.js', new_string: '1\n2\n3\n4\n5\n6\n7\n8\n9\n10' } });
  const m = state.readProfile().milestones.find((x) => x.boss === b.name);
  assert.ok(m, 'boss recorded');
  assert.equal(m.kills, 1, 'turn-1 test kill counted at the turn-2 kill');
});

test('a second boss killed in the same turn is paid only for its own fight', () => {
  const state = require('../core/state');
  const boss = require('../core/boss');
  const sid = 'twokills', cwd = '/p/twokills';
  run('hook-prompt.js', { session_id: sid, cwd, prompt: 'build importer' });
  run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'Bash', tool_input: { command: 'npm test' } });
  const a = boss.loadOrCreate(cwd, '');
  a.estLines = 40; a.dmgTaken = 39; a.hp = 3; boss.save(cwd, a);
  const edit = (n) => run('hook-posttool.js', { session_id: sid, cwd, tool_name: 'Edit',
    tool_input: { file_path: 'a.js', new_string: Array.from({ length: n }, (_, i) => 'l' + i).join('\n') } });
  edit(10); // boss A down
  for (let i = 0; i < 6 && count(sid, 'boss_down') < 2; i++) edit(20); // fresh boss B, 18-line hit cap
  assert.equal(count(sid, 'boss_down'), 2);
  const ms = state.readProfile().milestones.filter((x) => x.project === cwd);
  assert.equal(ms.length, 2);
  assert.equal(ms[1].kills, 0, 'boss B saw no test kill — A\'s kill must not be paid twice');
  assert.ok(ms[1].dmg < 10 + 4 * 20, 'boss B is not paid for boss A\'s damage');
});

// ── 🟠 cwd follows `cd` → a subdirectory must not spawn a second boss ──────
test('cd into a subdirectory keeps hitting the project boss (CLAUDE_PROJECT_DIR anchor)', () => {
  const boss = require('../core/boss');
  const sid = 'subdir';
  const proj = path.join(ROOT, 'proj'), sub = path.join(proj, 'src', 'lib');
  const env = { CLAUDE_PROJECT_DIR: proj };
  run('hook-prompt.js', { session_id: sid, cwd: proj, prompt: 'add search' }, env);
  run('hook-posttool.js', { session_id: sid, cwd: sub, tool_name: 'Edit',
    tool_input: { file_path: 'x.js', new_string: '1\n2\n3\n4\n5' } }, env);
  process.env.CLAUDE_PROJECT_DIR = proj;
  try {
    assert.equal(boss.bossPath(sub), boss.bossPath(proj), 'subdir maps to the project boss file');
  } finally { delete process.env.CLAUDE_PROJECT_DIR; }
  const files = fs.readdirSync(path.join(ROOT, 'bosses'));
  const mine = files.filter((f) => f === path.basename(boss.bossPath(proj)) || f === path.basename(boss.bossPath(sub)));
  assert.equal(mine.length, 1, 'only one boss file for the project');
  const b = JSON.parse(fs.readFileSync(boss.bossPath(proj), 'utf8'));
  assert.ok((b.dmgTaken || 0) > 0, 'damage from the subdirectory landed on the prompt boss');
});

// ── 🟠 "tests pass" kills from any command containing the word test ────────
test('only real test-runner invocations count as a green test kill', () => {
  const mapper = require('../core/mapper');
  const kill = (command, tool = 'Bash') => Boolean(mapper.resolve({ tool_name: tool, tool_input: { command } }, {}).kill);
  for (const c of ['cd test && ls', 'ls test/', 'cat test/hud.test.js', 'mkdir -p test', 'grep -rn "test" src',
    'git commit -m "test: add cases"', 'echo spec', 'cp a.js test/', 'curl https://x/test', 'rm -rf test-output']) {
    assert.equal(kill(c), false, `not a test run: ${c}`);
  }
  for (const c of ['npm test', 'npm run test:unit', 'cd app && npm test -- --watch=false', 'node --test ./test/*.test.js',
    'pytest -q', 'python -m pytest tests', 'python3 -m unittest', 'go test ./...', 'cargo test', 'npx vitest run',
    'yarn test', 'pnpm test', 'bun test', 'node test/hud.test.js', 'npx jest --ci', 'CI=1 npm test', 'make test']) {
    assert.equal(kill(c), true, `test run: ${c}`);
  }
});

// ── 🟠 PowerShell tool (Windows) is a shell, not "other" ───────────────────
test('PowerShell maps to the bash/shell category and can land a test kill', () => {
  const mapper = require('../core/mapper');
  assert.equal(mapper.category('PowerShell'), 'bash');
  assert.equal(Boolean(mapper.resolve({ tool_name: 'PowerShell', tool_input: { command: 'npm test' } }, {}).kill), true);
});

// ── 🟠 failures arrive via PostToolUseFailure — backfire was dead code ─────
test('PostToolUseFailure backfires (combo broken, no kill); interrupts do not', () => {
  const mapper = require('../core/mapper');
  const fail = mapper.resolve({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash',
    tool_input: { command: 'npm test' }, error: 'Exit code 1\nfailed' }, { combo: 5 });
  assert.equal(fail.hit, true);
  assert.equal(fail.combo, 0);
  assert.ok(!fail.kill, 'a failing test run never slays a minion');
  const intr = mapper.resolve({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash',
    tool_input: { command: 'npm test' }, error: 'aborted', is_interrupt: true }, { combo: 5 });
  assert.ok(!intr.hit, 'user interrupt is not a hit');
  const hooks = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.ok(Array.isArray(hooks.PostToolUseFailure), 'hooks.json registers PostToolUseFailure');
});

// ── 🟠 stale quota after the 5h window resets ──────────────────────────────
test('an expired rate-limit window reads as reset, not as the old usage', () => {
  const usage = require('../core/usage');
  const past = Math.floor(Date.now() / 1000) - 600;
  const cache = { fiveHour: { used: 100, resetsAt: past }, sevenDay: { used: 97, resetsAt: past }, contextPct: null, source: 'official', t: 0 };
  assert.equal(usage.hp(cache), 100, 'quota is full again after resets_at');
  assert.equal(usage.week(cache), 100);
  assert.equal(usage.restTime(cache), null, 'no "rest until <past time>" banner');
  const hud = require('../core/hud');
  const line = hud.render(null, {}, [], Date.now(), cache, 'en');
  assert.ok(!/rest/i.test(line), 'HUD must not tell the player to rest: ' + line);
});

// ── 🟠 drop rolls: sequential seeds must not cluster ───────────────────────
test('loot and egg rolls behave like independent draws across a session', () => {
  const eggs = require('../core/eggs');
  const loot = require('../core/loot');
  const N = 2000;
  let anyEgg = 0, zeroLoot = 0;
  for (let s = 0; s < N; s++) {
    const id = crypto.randomUUID();
    let e = 0; for (let k = 1; k <= 20; k++) if (eggs.roll(id + ':egg:' + k, 0)) e++;
    if (e > 0) anyEgg++;
    let l = 0; for (let r = 1; r <= 200; r++) if (loot.roll(id + ':' + r)) l++;
    if (l === 0) zeroLoot++;
  }
  // independent 3%: P(>=1 egg in 20 kills) = 45.6%; independent 4%: P(0 drops in 200) = 0.03%
  assert.ok(anyEgg / N > 0.38 && anyEgg / N < 0.53, `P(>=1 egg) = ${(anyEgg / N * 100).toFixed(1)}%`);
  assert.ok(zeroLoot / N < 0.01, `P(0 loot in 200 hits) = ${(zeroLoot / N * 100).toFixed(1)}%`);
});

// ── 🟡 partial profile kills the Stop hook (no report, no streak) ──────────
test('a partial profile.json does not crash the Stop hook', () => {
  const state = require('../core/state');
  const sid = 'partial', cwd = '/p/partial';
  fs.writeFileSync(path.join(ROOT, 'profile.json'), JSON.stringify({ xp: 120 }));
  try {
    run('hook-prompt.js', { session_id: sid, cwd, prompt: 'docs' });
    run('hook-stop.js', { session_id: sid, cwd });
    assert.equal(count(sid, 'turn_end'), 1, 'Stop still closes the turn');
    const p = state.readProfile();
    assert.equal(p.xp, 120, 'existing xp kept');
    assert.ok(Array.isArray(p.milestones) && p.totals && p.totals.turns === 1);
  } finally { fs.rmSync(path.join(ROOT, 'profile.json'), { force: true }); }
});

// ── 🟡 string numbers in profile.json concatenate instead of adding ───────
test('a string xp in profile.json adds numerically on a kill', () => {
  const state = require('../core/state');
  const boss = require('../core/boss');
  fs.writeFileSync(path.join(ROOT, 'profile.json'), JSON.stringify({ xp: '120', chestCount: '3', milestones: [], totals: { turns: 0, dmg: 0, kills: 0 } }));
  try {
    const b = boss.loadOrCreate('/p/strxp', 'fix bug');
    boss.recordDefeat('/p/strxp', b, { dmg: 42, kills: 1, maxCombo: 3 });
    const p = state.readProfile();
    assert.equal(typeof p.xp, 'number');
    assert.ok(p.xp > 120 && p.xp < 2000, `xp ${p.xp}`); // was "12038515100" → level 15517
    assert.equal(p.chestCount, 4);
  } finally { fs.rmSync(path.join(ROOT, 'profile.json'), { force: true }); }
});

// ── 🟡 levelFor on a huge xp value (hand-edited/corrupt profile) ───────────
test('levelFor is O(1): a huge xp value cannot hang a hook', () => {
  const prog = path.join(__dirname, '..', 'core', 'progression.js').replace(/\\/g, '/');
  const out = execFileSync('node', ['-e', `const p=require(${JSON.stringify(prog)});process.stdout.write(String(p.levelFor(1e300).level))`],
    { timeout: 3000, env: ENV }).toString();
  assert.ok(Number(out) > 1);
  const { levelFor, xpToReach } = require('../core/progression');
  for (let n = 1; n < 200; n++) {
    assert.equal(levelFor(xpToReach(n)).level, n);
    assert.equal(levelFor(xpToReach(n) - 1).level, Math.max(1, n - 1));
  }
});

// ── 🟡 prestige says "Level reset to 1" but the HUD kept the old level ─────
test('prestige resets the stored level along with xp', () => {
  const { prestige, xpToReach } = require('../core/progression');
  const p = { xp: xpToReach(12), level: 12, milestones: [], totals: { turns: 0, dmg: 0, kills: 0 } };
  assert.equal(prestige(p).ok, true);
  assert.equal(p.level, 1);
});

// ── tool-name census (drift guard): counts names, never content ────────────
test('tool-census counts tool_use names and maps them to Slime roles', () => {
  const { census, slimeRole } = require('../scripts/tool-census');
  const dir = fs.mkdtempSync(path.join(ROOT, 'proj-'));
  const now = new Date().toISOString();
  const line = (names) => JSON.stringify({ type: 'assistant', timestamp: now,
    message: { content: names.map((name, i) => ({ type: 'tool_use', id: 't' + i, name, input: { command: 'secret' } })) } });
  fs.writeFileSync(path.join(dir, 's.jsonl'), [line(['Bash', 'TaskCreate']), line(['PowerShell', 'mcp__vmark__document']), '{bad json'].join('\n'));
  const r = census(dir, Date.now() - 864e5);
  assert.equal(r.uses, 4);
  assert.deepEqual(Object.fromEntries(r.counts), { Bash: 1, TaskCreate: 1, PowerShell: 1, 'mcp__vmark__*': 1 });
  assert.equal(slimeRole('TaskCreate'), 'minions');
  assert.equal(slimeRole('PowerShell'), 'bash');
});

// ── 🟡 untrusted numeric profile fields reach the terminal unsanitized ─────
test('HUD coerces level/prestige from profile.json before printing', () => {
  const hud = require('../core/hud');
  const snap = { inTurn: false, lastText: 'ok', updated: Date.now() };
  const line = hud.render(snap, {}, [], Date.now(), null, 'en', null, '\u001b]0;pwn\u0007', undefined, 0, '\u001b[31m', 0);
  // Slime's own OSC 8 [HUD] hyperlink is the only escape sequence allowed
  const rest = line.replace(/\u001b\]8;;[^\u0007]*\u0007/g, '');
  assert.ok(!/\u001b|\u0007/.test(rest), 'no injected escape sequences in the statusline: ' + JSON.stringify(rest));
});
