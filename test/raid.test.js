const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-raid-'));
process.env.SLIME_ROOT = TMP;
const raid = require('../core/raid');
const raidHook = require('../core/raid-hook');
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('classFor: Explore=ranger, Plan=mage, general=knight, custom=beast', () => {
  assert.equal(raid.classFor('Explore'), 'ranger');
  assert.equal(raid.classFor('Plan'), 'mage');
  assert.equal(raid.classFor('general-purpose'), 'knight');
  assert.equal(raid.classFor(undefined), 'knight');
  assert.equal(raid.classFor('security-reviewer'), 'beast');
});

test('actKey + targetFor: verbs, basenames only, no full commands', () => {
  assert.equal(raid.actKey('Edit'), 'edit');
  assert.equal(raid.actKey('Bash', { command: 'node --test ./test/*.test.js' }), 'test');
  assert.equal(raid.actKey('Bash', { command: 'git -C x commit -m "y"' }), 'commit');
  assert.equal(raid.actKey('mcp__strudel__play'), 'mcp');
  assert.equal(raid.targetFor('Edit', { file_path: 'C:\\Users\\me\\secret\\hud.js' }), 'hud.js');
  assert.equal(raid.targetFor('Bash', { command: 'cd /d/x && FOO=1 git status' }), 'git');
  assert.equal(raid.targetFor('WebFetch', { url: 'https://www.example.com/a?b' }), 'example.com');
  assert.equal(raid.targetFor('Grep', { pattern: 'a\u001b[31mb' }), 'a [31mb');
});

test('nameTag splits "label: role" and caps length', () => {
  assert.deepEqual(raid.nameTag('sec: security audit'), { name: 'sec', role: 'security audit' });
  assert.equal(raid.nameTag('x'.repeat(40)).name.length <= 12, true);
  assert.deepEqual(raid.nameTag(''), { name: '', role: '' });
});

test('agentTag validates ids and strips the agent- prefix', () => {
  assert.deepEqual(raid.agentTag({ agent_id: 'agent-abc123', agent_type: 'Explore' }), { agent: 'abc123', agentType: 'Explore' });
  assert.equal(raid.agentTag({ agent_id: '../../etc' }), null);
  assert.equal(raid.agentTag({ tool_name: 'Read' }), null);
});

test('reduce: join → cast → hit → camp with loot; boss clings to 5% until all are back', () => {
  const r = raid.createRaid({ hpPerMember: 100 });
  raid.reduce(r, { kind: 'raid_spawn', agentType: 'Explore', agentName: 'scout: map the repo' });
  const fx1 = raid.reduce(r, { t: 1, kind: 'raid_join', agent: 'a1', agentType: 'Explore' });
  assert.equal(fx1[0].type, 'join');
  assert.equal(r.members[0].name, 'scout'); // FIFO-matched from the parent's spawn
  assert.equal(r.members[0].cls, 'ranger');
  raid.reduce(r, { t: 2, kind: 'raid_join', agent: 'a2', agentType: 'general-purpose', agentName: 'fixer: patch it' });
  assert.equal(r.boss.maxHp, 200); // flex: grows with the party
  raid.reduce(r, { t: 3, kind: 'cast', agent: 'a1', tool: 'Edit', act: 'edit', tgt: 'hud.js' });
  assert.equal(r.members[0].tgt, 'hud.js');
  const fx = raid.reduce(r, { t: 4, kind: 'resolve', agent: 'a1', tool: 'Edit', act: 'edit', ok: true });
  assert.equal(fx.find((f) => f.type === 'hit')?.dmg, 10);
  for (let i = 0; i < 30; i++) raid.reduce(r, { t: 5, kind: 'resolve', agent: 'a2', act: 'write', ok: true });
  assert.equal(r.boss.hp, 10); // 5% floor while anyone still fights
  assert.equal(r.boss.phase, 3);
  raid.reduce(r, { t: 6, kind: 'resolve', agent: 'a2', act: 'cmd', ok: false });
  assert.equal(r.members[1].misses, 1);
  const back = raid.reduce(r, { t: 7, kind: 'summon_back', agent: 'a1', ok: true });
  assert.equal(back[0].type, 'camp');
  assert.deepEqual(back[0].loot, { edits: 1, cmds: 0, reads: 0, dmg: 10 });
  const end = raid.reduce(r, { t: 8, kind: 'summon_back', agent: 'a2', ok: false });
  assert.ok(end.some((f) => f.type === 'fall'));
  assert.ok(end.some((f) => f.type === 'kill'));
  assert.equal(raid.summary(r).dead, true);
});

test('reduce: everyone falls = wipe, boss survives; junk events are ignored', () => {
  const r = raid.createRaid();
  raid.reduce(r, { kind: 'cast', agent: 'z', tool: 'Read' }); // auto-join on first sight
  assert.equal(r.members.length, 1);
  const fx = raid.reduce(r, { kind: 'summon_back', agent: 'z', ok: false });
  assert.ok(fx.some((f) => f.type === 'wipe'));
  assert.equal(r.boss.dead, false);
  assert.deepEqual(raid.reduce(r, null), []);
  assert.deepEqual(raid.reduce(r, { kind: 'cast', agent: '<script>' }), []);
  assert.deepEqual(raid.reduce(r, { kind: 'cast' }), []); // main-thread cast: not a raid member
});

test('looksFailed: API errors and empty endings fall, real answers camp', () => {
  assert.equal(raid.looksFailed('API Error: 529 overloaded'), true);
  assert.equal(raid.looksFailed('   '), true);
  assert.equal(raid.looksFailed('Done. Found 3 issues.'), false);
  assert.equal(raid.looksFailed(undefined), false);
});

test('raid-hook: decorates subagent casts, reads the sidecar name, leaves main-thread events alone', () => {
  const proj = path.join(TMP, 'proj');
  fs.mkdirSync(path.join(proj, 's1', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(proj, 's1', 'subagents', 'agent-abc.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'scout: map it' }));
  const p = { session_id: 's1', transcript_path: path.join(proj, 's1.jsonl'), agent_id: 'abc', agent_type: 'Explore', tool_name: 'Read', tool_input: { file_path: '/x/y/z.js' } };
  const snap = /** @type {any} */ ({ sessionId: 's1' });
  const ev = /** @type {any} */ ({ t: 1, kind: 'cast', tool: 'Read' });
  raidHook.decorateCast(ev, /** @type {any} */ (p), snap);
  assert.equal(ev.agent, 'abc');
  assert.equal(ev.act, 'read');
  assert.equal(ev.tgt, 'z.js');
  assert.equal(ev.agentName, 'scout: map it');
  assert.equal(snap.raidNames.abc, 'scout: map it');
  const main = /** @type {any} */ ({ t: 1, kind: 'cast', tool: 'Read' });
  raidHook.decorateCast(main, /** @type {any} */ ({ session_id: 's1', tool_name: 'Read' }), snap);
  assert.equal(main.agent, undefined);
  const sp = raidHook.spawnEvent(/** @type {any} */ ({ tool_name: 'Agent', tool_input: { description: 'sec: audit', subagent_type: 'Plan' } }));
  assert.equal(sp && sp.kind, 'raid_spawn');
  assert.deepEqual(raidHook.stopFields(/** @type {any} */ ({ agent_id: 'abc', last_assistant_message: 'ok' })), { agent: 'abc', ok: true });
});

test('hooks end-to-end: SubagentStart → tagged cast/resolve → summon_back land in the session stream', () => {
  const { spawnSync } = require('node:child_process');
  const run = (script, payload) => {
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', script)], { input: JSON.stringify(payload), env: { ...process.env, SLIME_ROOT: TMP }, encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, ''); // observers print nothing (SubagentStart stdout could become context)
  };
  const proj = path.join(TMP, 'proj2');
  fs.mkdirSync(path.join(proj, 'e2e', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'e2e', 'subagents', 'agent-x1.meta.json'), JSON.stringify({ description: 'ux: bigger text' }));
  const base = { session_id: 'e2e', transcript_path: path.join(proj, 'e2e.jsonl'), cwd: TMP };
  run('hook-pretool.js', { ...base, tool_name: 'Agent', tool_input: { description: 'ux: bigger text', subagent_type: 'general-purpose', prompt: 'SECRET PROMPT' } });
  run('hook-subagentstart.js', { ...base, hook_event_name: 'SubagentStart', agent_id: 'x1', agent_type: 'general-purpose' });
  run('hook-pretool.js', { ...base, agent_id: 'x1', agent_type: 'general-purpose', tool_name: 'Edit', tool_input: { file_path: '/a/b/hud.js', old_string: 'a', new_string: 'b' } });
  run('hook-posttool.js', { ...base, agent_id: 'x1', agent_type: 'general-purpose', tool_name: 'Edit', tool_input: { file_path: '/a/b/hud.js', old_string: 'a', new_string: 'b' }, tool_response: {} });
  run('hook-posttoolfailure.js', { ...base, hook_event_name: 'PostToolUseFailure', agent_id: 'x1', agent_type: 'general-purpose', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 1' });
  run('hook-posttoolfailure.js', { ...base, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'main thread' });
  run('hook-subagentstop.js', { ...base, agent_id: 'x1', agent_type: 'general-purpose', last_assistant_message: 'done' });
  const raw = fs.readFileSync(path.join(TMP, 'sessions', 'e2e.jsonl'), 'utf8');
  assert.ok(!raw.includes('SECRET PROMPT'));
  const evs = raw.trim().split('\n').map((l) => JSON.parse(l));
  const r = raid.createRaid();
  for (const e of evs) raid.reduce(r, e);
  assert.equal(r.members.length, 1);
  assert.equal(r.members[0].name, 'ux');
  assert.equal(r.members[0].status, 'camp');
  assert.equal(r.members[0].tally.edit, 1);
  assert.equal(r.members[0].misses, 1); // only the subagent's failure counts
  assert.equal(evs.filter((e) => e.kind === 'raid_miss').length, 1);
  assert.equal(r.boss.dead, true);
});

test('reduce: the last call\'s result after summon_back keeps the member at camp; a new cast wakes it', () => {
  const r = raid.createRaid();
  raid.reduce(r, { kind: 'cast', agent: 'q', tool: 'SubagentHandback', act: 'done' });
  raid.reduce(r, { kind: 'summon_back', agent: 'q', ok: true });
  const fx = raid.reduce(r, { kind: 'resolve', agent: 'q', act: 'done', ok: true });
  assert.equal(r.members[0].status, 'camp');
  assert.ok(!fx.some((f) => f.type === 'rejoin'));
  const wake = raid.reduce(r, { kind: 'cast', agent: 'q', tool: 'Read' });
  assert.equal(r.members[0].status, 'fight');
  assert.ok(wake.some((f) => f.type === 'rejoin'));
});
