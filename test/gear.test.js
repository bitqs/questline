const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-gear-'));
process.env.SLIME_ROOT = ROOT;
process.env.SLIME_GEAR_NOSCAN = '1';
const CFG = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-gear-cfg-'));
const ENV = { ...process.env, CLAUDE_CONFIG_DIR: CFG };
after(() => { fs.rmSync(ROOT, { recursive: true, force: true }); fs.rmSync(CFG, { recursive: true, force: true }); });

const gear = require('../core/gear');

const SECRET = 'sk-SECRET-TOKEN-123';
/** @param {string} p @param {unknown} v */
const put = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v)); };

// ── fake Claude config ──
const plugDir = path.join(CFG, 'plugins', 'cache', 'mk', 'tuner', '1.0.0');
put(path.join(CFG, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'tuner@mk': [{ scope: 'user', installPath: plugDir, version: '1.0.0' }] } });
put(path.join(plugDir, 'skills', 'retune', 'SKILL.md'), '# x');
put(path.join(plugDir, 'hooks', 'hooks.json'), { hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'x' }] }] } });
put(path.join(plugDir, 'agents', 'helper.md'), '# helper');
put(path.join(CFG, 'skills', 'music', 'SKILL.md'), '# music');
put(path.join(CFG, 'agents', 'critic.md'), '# critic');
put(path.join(CFG, 'settings.json'), { model: 'opus', enabledPlugins: { 'tuner@mk': true }, hooks: { Stop: [{ hooks: [{ type: 'command', command: SECRET }] }] } });
put(path.join(CFG, '.claude.json'), { mcpServers: { strudel: { command: 'npx', args: ['--token', SECRET], env: { API_KEY: SECRET } } },
  projects: { [path.join(CFG, 'proj')]: { mcpServers: { 'my-db': { url: 'https://x/?key=' + SECRET } } } } });
put(path.join(CFG, 'proj', 'CLAUDE.md'), '# rules');
put(path.join(CFG, 'projects', 'p1', 'memory', 'MEMORY.md'), '- a');
put(path.join(CFG, 'projects', 'p1', 'memory', 'note.md'), '- b');

const NOW = Date.parse('2026-10-20T12:00:00Z');
const iso = (/** @type {number} */ msAgo) => new Date(NOW - msAgo).toISOString();
/** @param {string} name @param {object} input @param {number} ago */
const toolLine = (name, input, ago, model = 'claude-opus-5-5') => JSON.stringify({ type: 'assistant',
  message: { model, id: 'm', type: 'message', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name, input }] },
  uuid: 'u', timestamp: iso(ago) });
const lines = [];
for (let i = 0; i < 230; i++) lines.push(toolLine('mcp__strudel__playback', { action: 'play' }, 3600e3));
for (let i = 0; i < 4; i++) lines.push(toolLine('Agent', { description: 'x', prompt: 'y', subagent_type: 'Explore' }, 7200e3));
lines.push(toolLine('Skill', { skill: 'tuner:retune' }, 7200e3));
lines.push(toolLine('Bash', { command: 'ls' }, 9 * 86400e3)); // outside the 7-day window
// tool_use text quoted inside a string must NOT count
lines.push(JSON.stringify({ type: 'user', message: { role: 'user', content: '"type":"tool_use","id":"t","name":"Bash"' }, timestamp: iso(1000) }));
put(path.join(CFG, 'projects', 'p1', 's1.jsonl'), lines.join('\n') + '\n');
put(path.join(CFG, 'projects', 'p1', 's1', 'subagents', 'workflows', 'wf_1', 'agent-a.jsonl'),
  [toolLine('Read', { file_path: '/x' }, 1000, 'claude-sonnet-5-5'), toolLine('Read', { file_path: '/y' }, 1000, 'claude-sonnet-5-5')].join('\n'));

test('scanSetup reads names only — never env, args, URLs or hook commands', () => {
  const setup = gear.scanSetup(ENV);
  const json = JSON.stringify(setup);
  assert.ok(!json.includes(SECRET), 'secret leaked into scan');
  assert.ok(!json.includes('npx'), 'command leaked into scan');
  assert.deepEqual(setup.mcp.map((m) => m.name).sort(), ['my-db', 'strudel']);
  assert.ok(setup.skills.some((s) => s.name === 'music' && s.src === 'user'));
  assert.ok(setup.skills.some((s) => s.name === 'tuner:retune' && s.src === 'plugin'));
  assert.ok(setup.agents.some((a) => a.name === 'critic'));
  assert.ok(setup.agents.some((a) => a.name === 'tuner:helper'));
  assert.equal(setup.plugins[0].name, 'tuner');
  assert.equal(setup.plugins[0].hooks, 1);
  assert.equal(setup.hooks.handlers, 1);
  assert.equal(setup.armour.projectMd, 1);
  assert.equal(setup.armour.memoryFiles, 2);
  assert.equal(setup.model, 'opus');
});

test('scanUsage tallies 7 days of tool names (incl. nested subagents), counts only', () => {
  const u = gear.scanUsage(ENV, { now: NOW });
  assert.equal(u.tools['mcp__strudel__playback'], 230);
  assert.equal(u.tools.Agent, 4);
  assert.equal(u.tools.Bash, undefined, 'old or quoted tool_use must not count');
  assert.equal(u.sub.Read, 2);
  assert.equal(u.agents.Explore, 4);
  assert.equal(u.skills['tuner:retune'], 1);
  assert.equal(u.lastModel, 'claude-opus-5-5');
  assert.ok(!JSON.stringify(u).includes('/x'), 'tool input leaked');
});

test('buildSheet: heavy strudel use → legendary Strudel Lute; deterministic', () => {
  const setup = gear.scanSetup(ENV);
  const u = gear.scanUsage(ENV, { now: NOW });
  const a = gear.buildSheet(setup, u);
  const b = gear.buildSheet(setup, u);
  assert.deepEqual(a, b);
  const rings = a.slots.find((s) => s.slot === 'rings');
  assert.ok(rings);
  const lute = rings.items[0];
  assert.equal(lute.en, 'Strudel Lute');
  assert.equal(lute.zh, 'Strudel 鲁特琴');
  assert.equal(lute.rarity, 'legendary');
  assert.equal(lute.kind, 'lute');
  const dbRing = rings.items.find((i) => i.real === 'my-db');
  assert.ok(dbRing && dbRing.rarity === 'common', 'unused server is dusty');
  assert.ok(a.dust.some((d) => d.en === dbRing.en));
  const weapon = a.slots[0].items[0];
  assert.equal(weapon.en, 'Opus Greatsword +5.5');
  const fam = a.slots.find((s) => s.slot === 'familiars');
  assert.ok(fam && fam.items.some((i) => i.en === 'Scout Bat' && i.uses === 4));
  const trinket = a.slots.find((s) => s.slot === 'trinkets');
  assert.ok(trinket && trinket.items[0].passive && trinket.items[0].rarity === 'rare');
  assert.ok(a.score > 0);
});

test('classify: play style → class', () => {
  assert.equal(gear.classify({ Agent: 40, Bash: 100, Read: 50 }).cls, 'summoner');
  assert.equal(gear.classify({ Bash: 400, Read: 50, Edit: 20 }).cls, 'berserker');
  assert.equal(gear.classify({ Edit: 300, Write: 100, Bash: 100, Read: 80 }).cls, 'scribe');
  assert.equal(gear.classify({ Read: 500, Grep: 200, Bash: 50 }).cls, 'scout');
  assert.equal(gear.classify({ mcp__strudel__compose: 200, WebSearch: 50, Bash: 100 }).cls, 'archmage');
  const none = gear.classify({});
  assert.equal(none.cls, 'novice');
  assert.equal(none.stats.length, 5);
});

test('rarityOf + parseModel', () => {
  assert.equal(gear.rarityOf(0, gear.TIERS.ring), 'common');
  assert.equal(gear.rarityOf(1, gear.TIERS.ring), 'uncommon');
  assert.equal(gear.rarityOf(200, gear.TIERS.ring), 'legendary');
  assert.deepEqual(gear.parseModel('claude-opus-4-1-20250805'), { fam: 'opus', ver: '4.1' });
  assert.deepEqual(gear.parseModel('claude-3-5-sonnet-20241022'), { fam: 'sonnet', ver: '3.5' });
  assert.equal(gear.pretty('claude-in-chrome'), 'Chrome');
  assert.equal(gear.pretty('fl-studio'), 'FL Studio');
});

test('privatize strips every setup-derived name', () => {
  const sheet = gear.privatize(gear.buildSheet(gear.scanSetup(ENV), gear.scanUsage(ENV, { now: NOW })));
  const json = JSON.stringify(sheet);
  for (const leak of ['Strudel', 'strudel', 'my-db', 'My DB', 'tuner', 'Tuner', 'Retune', 'critic', 'Critic', 'music']) {
    assert.ok(!json.includes(leak), 'leaked ' + leak);
  }
  assert.equal(sheet.private, true);
  assert.equal(sheet.slots.find((s) => s.slot === 'rings')?.items[0].rarity, 'legendary');
});

test('renderText bilingual + forArena reads the cache only', () => {
  const setup = gear.scanSetup(ENV);
  const usage = gear.scanUsage(ENV, { now: NOW });
  const sheet = gear.buildSheet(setup, usage);
  assert.match(gear.renderText(sheet, 'zh'), /Strudel 鲁特琴〔传说〕/);
  assert.match(gear.renderText(sheet, 'en'), /Strudel Lute〔Legendary〕/);
  assert.equal(gear.forArena(ROOT, { now: NOW }).status, 'missing');
  fs.writeFileSync(gear.cachePath(ROOT), JSON.stringify({ at: NOW, setup, usage }));
  const r = gear.forArena(ROOT, { now: NOW, lang: 'zh' });
  assert.equal(r.status, 'ok');
  assert.equal(r.labels.title, '角色卡');
  const p = gear.forArena(ROOT, { now: NOW, private: true });
  assert.ok(p.sheet && !JSON.stringify(p.sheet).includes('Strudel'));
});

test('serve /gear returns the sheet; ?private=1 hides names', async () => {
  const { createServer } = require('../scripts/serve');
  const srv = createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(null)));
  const addr = srv.address();
  const port = addr && typeof addr === 'object' ? addr.port : 0;
  try {
    const a = await (await fetch(`http://127.0.0.1:${port}/gear?lang=en`)).json();
    assert.ok(a.sheet && JSON.stringify(a.sheet).includes('Strudel Lute'));
    const b = await (await fetch(`http://127.0.0.1:${port}/gear?private=1`)).json();
    assert.ok(b.sheet && !JSON.stringify(b.sheet).includes('Strudel'));
    const js = await fetch(`http://127.0.0.1:${port}/gear-sheet.js`);
    assert.equal(js.status, 200);
  } finally { srv.close(); }
});
