const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.SLIME_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-'));
const PROJ = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-proj-'));
after(() => {
  fs.rmSync(process.env.SLIME_ROOT, { recursive: true, force: true });
  fs.rmSync(PROJ, { recursive: true, force: true });
});
const mapper = require('../core/mapper');
const world = require('../core/world');
const state = require('../core/state');
const { createServer } = require('../scripts/serve');

/** @param {string} rel @param {string} body */
function put(rel, body) {
  const f = path.join(PROJ, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body);
}
put('README.md', '# hi\n');
put('src/app.js', 'a\nb\nc\n');
put('src/util/index.js', 'x\n');
put('test/index.js', 'y\n');
put('node_modules/dep/index.js', 'nope\n');
put('.git/config', 'nope\n');
put('assets/logo.png', 'PNG');

test('relFile: path inside cwd, "/"-separated; outside or odd → undefined', () => {
  const p = (fp, cwd = PROJ) => mapper.relFile({ tool_name: 'Read', tool_input: { file_path: fp }, cwd });
  assert.equal(p(path.join(PROJ, 'src', 'app.js')), 'src/app.js');
  assert.equal(p('src/app.js'), 'src/app.js'); // relative to cwd
  assert.equal(p(path.join(os.tmpdir(), 'elsewhere.js')), undefined);
  assert.equal(p(path.join(PROJ, '..', 'x.js')), undefined);
  assert.equal(p(path.join(PROJ, 'a.js'), ''), undefined);
  assert.equal(mapper.relFile(null), undefined);
  assert.equal(mapper.relFile({ tool_input: 'str', cwd: PROJ }), undefined);
  assert.equal(mapper.relFile({ tool_input: { file_path: 42 }, cwd: PROJ }), undefined);
});

test('cast + resolve carry `file` for file tools only', () => {
  const read = { tool_name: 'Read', tool_input: { file_path: path.join(PROJ, 'README.md') }, cwd: PROJ };
  assert.equal(mapper.cast(read, 1).file, 'README.md');
  assert.equal(mapper.resolve(read, {}).file, 'README.md');
  const bad = { ...read, tool_response: { is_error: true } };
  const ev = mapper.resolve(bad, {});
  assert.equal(ev.file, 'README.md');
  assert.equal(ev.hit, true);
  const bash = { tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: PROJ };
  assert.equal('file' in mapper.cast(bash, 1), false);
  assert.equal('file' in mapper.resolve(bash, {}), false);
});

test('scanTree: bounded walk, skips deps/dot-dirs/binaries, counts lines', () => {
  const { files, truncated } = world.scanTree(PROJ);
  assert.equal(truncated, false);
  assert.deepEqual(files.map((f) => f.p), ['README.md', 'src/app.js', 'src/util/index.js', 'test/index.js']);
  assert.equal(files.find((f) => f.p === 'src/app.js').n, 3);
  assert.deepEqual(world.scanTree('relative/path').files, []);
  assert.deepEqual(world.scanTree(path.join(PROJ, 'missing')).files, []);
  assert.deepEqual(world.scanTree(null).files, []);
});

test('visits: resolve `file` wins, backfires are misses, legacy casts backfill unique basenames', () => {
  const { files } = world.scanTree(PROJ);
  const evs = [
    { t: 1, kind: 'cast', tool: 'Read', text: '🔍 Peers into [Read] → app.js…' },             // legacy, unique
    { t: 2, kind: 'cast', tool: 'Read', text: '🔍 Peers into [Read] → index.js…' },           // legacy, ambiguous
    { t: 3, kind: 'cast', tool: 'Edit', file: 'src/app.js', text: 'x' },                       // new cast: resolve covers it
    { t: 4, kind: 'resolve', tool: 'Edit', file: 'src/app.js', dmg: 7, combo: 1 },
    { t: 5, kind: 'resolve', tool: 'Write', file: 'README.md', hit: true },
    { t: 6, kind: 'resolve', tool: 'Read', file: 'not/in/tree.js' },
    { t: 7, kind: 'resolve', tool: 'Bash', file: 'README.md' },
    null, 'junk',
  ];
  // @ts-ignore deliberately malformed entries
  const v = world.visits(evs, files);
  assert.deepEqual(v, [
    { t: 1, f: 'src/app.js', a: 'read', d: 0 },
    { t: 4, f: 'src/app.js', a: 'edit', d: 7 },
    { t: 5, f: 'README.md', a: 'miss', d: 0 },
  ]);
  // @ts-ignore
  assert.deepEqual(world.visits(null, files), []);
});

test('kingdoms: one per project (folder name only), flags with dates, current marked', () => {
  const prof = { milestones: [
    { boss: 'B', date: '2026-09-02', turns: 1, project: '/w/beta', at: 2000 },
    { boss: 'A', date: '2026-09-01', turns: 1, project: '/w/alpha', at: 1000 },
    { boss: 'C', date: '2026-09-03', turns: 1, project: '/w/alpha', at: 3000 },
  ], totals: { turns: 0, dmg: 0, kills: 0 }, gear: {} };
  const ks = world.kingdoms(prof, '/w/gamma');
  assert.deepEqual(ks.map((k) => k.name), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(ks[0].bosses.map((b) => b.date), ['2026-09-01', '2026-09-03']);
  assert.equal(ks[2].current, true);
  assert.equal(JSON.stringify(ks).includes('/w/'), false); // no full paths leave the server
  assert.deepEqual(world.kingdoms(null, ''), []);
});

test('/world, /world.js and /world-data (tree from the snapshot cwd, never the request)', async () => {
  state.writeSnapshot('w1', { sessionId: 'w1', turn: 1, combo: 0, kills: 0, dmg: 0, summons: 0, cwd: PROJ, boss: { name: 'Rat', hp: 40 } });
  state.appendEvent('w1', { t: 1, kind: 'resolve', tool: 'Edit', file: 'src/app.js', dmg: 3 });
  const srv = createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(undefined)));
  const addr = srv.address();
  const port = addr && typeof addr === 'object' ? addr.port : 0;
  try {
    const page = await fetch(`http://127.0.0.1:${port}/world`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type') || '', /html/);
    const js = await fetch(`http://127.0.0.1:${port}/world.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type') || '', /javascript/);
    const res = await fetch(`http://127.0.0.1:${port}/world-data?session=w1&lang=en&cwd=/etc`);
    const j = await res.json();
    assert.equal(j.session, 'w1');
    assert.deepEqual(j.files.map((/** @type {{p:string}} */ f) => f.p), ['README.md', 'src/app.js', 'src/util/index.js', 'test/index.js']);
    assert.deepEqual(j.visits, [{ t: 1, f: 'src/app.js', a: 'edit', d: 3 }]);
    assert.equal(j.boss.hp, 40);
    assert.equal(j.lang, 'en');
    assert.equal(j.strings['world.title'], 'Project Dungeon');
    const zh = await (await fetch(`http://127.0.0.1:${port}/world-data?session=w1`)).json();
    assert.equal(zh.lang, 'zh'); // stream surfaces default to Chinese
    assert.equal(zh.strings['world.title'], '项目地下城');
  } finally {
    await new Promise((r) => srv.close(() => r(undefined)));
  }
});

test('every world.* key exists in both locales', () => {
  const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'locales', 'en.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'locales', 'zh.json'), 'utf8'));
  const keys = (/** @type {object} */ o) => Object.keys(o).filter((k) => k.startsWith('world.')).sort();
  assert.ok(keys(en).length > 20);
  assert.deepEqual(keys(en), keys(zh));
});
