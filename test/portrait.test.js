const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');

process.env.SLIME_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-'));
const ROOT = process.env.SLIME_ROOT;
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const portrait = require('../core/portrait');
const { hash } = require('../core/mapper');
const { paint } = require('../scripts/portrait');
const { createServer } = require('../scripts/serve');

const cfgPath = path.join(ROOT, 'config.json');
/** @param {unknown} portraits */
const setCfg = (portraits) => fs.writeFileSync(cfgPath, JSON.stringify(portraits === undefined ? {} : { portraits }));
const resetArt = () => fs.rmSync(portrait.artDir(), { recursive: true, force: true });

test('keyFor = mapper.hash as 8 hex chars (public/portrait.js mirrors it)', () => {
  const n = '「剧毒・Slime」错虫史莱姆';
  assert.equal(portrait.keyFor(n), hash(n).toString(16).padStart(8, '0'));
  assert.match(portrait.keyFor(''), portrait.KEY_RE);
});

test('classify maps zh + en template names back to species + English epithet', () => {
  assert.deepEqual(portrait.classify('「剧毒・Slime」错虫史莱姆'), { species: 'Bugbear', epithet: 'Venomous' });
  assert.deepEqual(portrait.classify('The Towering AF Forge Slime'), { species: 'Colossus', epithet: 'Towering' });
  assert.deepEqual(portrait.classify('「墨染・Qs」文档史莱姆'), { species: 'Sphinx', epithet: 'Inkstained' });
  const free = portrait.classify('混沌代码魔王'); // haiku-named: stable pick, still a real species
  assert.ok(portrait.SPECIES.includes(free.species));
  assert.deepEqual(portrait.classify('混沌代码魔王'), free);
});

test('specFor is deterministic and never leaks the project/prompt-derived name into the image prompt', () => {
  const a = portrait.specFor('「双首・Wanderen」九头史莱姆');
  assert.deepEqual(a, portrait.specFor('「双首・Wanderen」九头史莱姆'));
  assert.equal(a.species, 'Hydra');
  assert.ok(!a.prompt.includes('Wanderen'));
  assert.ok(!/[一-鿿]/.test(a.prompt), 'prompt stays English');
  assert.match(a.prompt, /no text/);
});

test('readConfig: off by default, loopback-only unless allowRemote, size clamped', () => {
  setCfg(undefined);
  assert.equal(portrait.readConfig(), null);
  setCfg({ provider: 'comfyui', url: 'http://127.0.0.1:8191/' });
  const c = portrait.readConfig();
  assert.ok(c);
  assert.equal(c.url, 'http://127.0.0.1:8191');
  assert.equal(c.size, 1024);
  setCfg({ provider: 'comfyui', url: 'http://10.0.0.5:8188' });
  assert.equal(portrait.readConfig(), null);
  setCfg({ provider: 'comfyui', url: 'http://10.0.0.5:8188', allowRemote: true, size: 9999 });
  assert.equal(/** @type {any} */ (portrait.readConfig()).size, 1024);
  setCfg({ provider: 'dall-e' });
  assert.equal(portrait.readConfig(), null);
});

test('wantsRequest: only when enabled and not cached / locked / recently failed', () => {
  resetArt();
  const n = 'The Sleepless KM Trial Slime';
  setCfg(undefined);
  assert.equal(portrait.wantsRequest(n), false);
  setCfg({ provider: 'comfyui', url: 'http://127.0.0.1:8191' });
  assert.equal(portrait.wantsRequest(n), true);
  fs.mkdirSync(portrait.artDir(), { recursive: true });
  const key = portrait.keyFor(n);
  fs.writeFileSync(portrait.artPath(key, 'lock'), '1');
  assert.equal(portrait.wantsRequest(n), false);
  assert.equal(portrait.wantsRequest(n, Date.now() + 6 * 60 * 1000), true, 'stale lock is ignored');
  fs.unlinkSync(portrait.artPath(key, 'lock'));
  fs.writeFileSync(portrait.artPath(key, 'fail'), '1');
  assert.equal(portrait.wantsRequest(n), false);
  fs.unlinkSync(portrait.artPath(key, 'fail'));
  fs.writeFileSync(portrait.artPath(key, 'png'), 'x');
  assert.equal(portrait.wantsRequest(n), false);
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2048, 7)]);
/** fake ComfyUI: /prompt → id, /history/<id> → done, /view → png */
function fakeComfy(/** @type {{ fail?: boolean }} */ opt = {}) {
  /** @type {any[]} */
  const graphs = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://x');
    if (opt.fail) { res.writeHead(500); res.end('boom'); return; }
    if (req.method === 'POST' && u.pathname === '/prompt') {
      let b = ''; req.on('data', (c) => { b += c; });
      req.on('end', () => { graphs.push(JSON.parse(b).prompt); res.end(JSON.stringify({ prompt_id: 'p1' })); });
      return;
    }
    if (u.pathname === '/history/p1') {
      res.end(JSON.stringify({ p1: { status: { completed: true, status_str: 'success' }, outputs: { 11: { images: [{ filename: 'a.png', subfolder: '', type: 'temp' }] } } } }));
      return;
    }
    if (u.pathname === '/view' && u.searchParams.get('filename') === 'a.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(PNG); return; }
    res.writeHead(404); res.end();
  });
  return { srv, graphs };
}

test('painter: queues the Z-Image graph, caches png + sidecar, clears the lock', async () => {
  resetArt();
  const { srv, graphs } = fakeComfy();
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(null)));
  const port = /** @type {import('node:net').AddressInfo} */ (srv.address()).port;
  setCfg({ provider: 'comfyui', url: `http://127.0.0.1:${port}` });
  const n = '「崩坏・AD4」错虫史莱姆';
  const out = await paint(n);
  srv.close();
  const key = portrait.keyFor(n);
  assert.equal(out, portrait.artPath(key, 'png'));
  assert.deepEqual(fs.readFileSync(out), PNG);
  const side = JSON.parse(fs.readFileSync(portrait.artPath(key, 'json'), 'utf8'));
  assert.equal(side.name, n);
  assert.equal(side.species, 'Bugbear');
  assert.ok(!fs.existsSync(portrait.artPath(key, 'lock')));
  const g = graphs[0];
  assert.equal(g[8].inputs.steps, 8);
  assert.equal(g[8].inputs.cfg, 1);
  assert.equal(g[8].inputs.sampler_name, 'res_multistep');
  assert.equal(g[7].inputs.shift, 3);
  assert.equal(g[6].inputs.width, 1024);
  assert.deepEqual(portrait.gallery().map((x) => x.name), [n]);
});

test('painter: a broken model leaves a .fail marker and no png', async () => {
  resetArt();
  const { srv } = fakeComfy({ fail: true });
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(null)));
  const port = /** @type {import('node:net').AddressInfo} */ (srv.address()).port;
  setCfg({ provider: 'comfyui', url: `http://127.0.0.1:${port}` });
  const n = 'The Coiling AE Hydra Slime';
  assert.equal(await paint(n), null);
  srv.close();
  const key = portrait.keyFor(n);
  assert.ok(fs.existsSync(portrait.artPath(key, 'fail')));
  assert.ok(!fs.existsSync(portrait.artPath(key, 'png')));
  assert.equal(portrait.wantsRequest(n), false, 'no retry storm while the model is down');
});

test('gallery: newest first, png required, older than 7 days dropped', () => {
  resetArt();
  fs.mkdirSync(portrait.artDir(), { recursive: true });
  const now = Date.now();
  /** @param {string} key @param {string} name @param {number} created @param {boolean} png */
  const put = (key, name, created, png) => {
    fs.writeFileSync(portrait.artPath(key, 'json'), JSON.stringify({ name, species: 'Golem', created }));
    if (png) fs.writeFileSync(portrait.artPath(key, 'png'), PNG);
  };
  put('00000001', 'old', now - 8 * 86400000, true);
  put('00000002', 'mid', now - 3600000, true);
  put('00000003', 'new', now - 60000, true);
  put('00000004', 'nopng', now, false);
  assert.deepEqual(portrait.gallery(7, now).map((x) => x.name), ['new', 'mid']);
});

test('serve: /art/<key>.png is regex-guarded; /art/index.json marks defeated bosses; /gallery + /portrait.js served', async () => {
  resetArt();
  fs.mkdirSync(portrait.artDir(), { recursive: true });
  const n = 'The Stoneheart Studio Rock Slime';
  const key = portrait.keyFor(n);
  fs.writeFileSync(portrait.artPath(key, 'png'), PNG);
  fs.writeFileSync(portrait.artPath(key, 'json'), JSON.stringify({ name: n, species: 'Golem', created: Date.now() }));
  fs.writeFileSync(path.join(ROOT, 'profile.json'), JSON.stringify({ milestones: [{ boss: n, date: '2026-10-20', turns: 3, project: 'x' }] }));
  setCfg({ provider: 'comfyui', url: 'http://127.0.0.1:8191' });
  const srv = createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(null)));
  const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (srv.address()).port}`;
  try {
    const img = await fetch(`${base}/art/${key}.png`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    for (const bad of ['/art/../config.json', '/art/%2e%2e%2fconfig.png', '/art/ZZZZZZZZ.png', '/art/abc.png', `/art/${key}.json`]) {
      assert.equal((await fetch(base + bad)).status, 404, bad);
    }
    const idx = await (await fetch(`${base}/art/index.json`)).json();
    assert.equal(idx.enabled, true);
    assert.deepEqual(idx.items.map((/** @type {any} */ i) => [i.name, i.defeated]), [[n, true]]);
    assert.equal((await fetch(`${base}/gallery`)).status, 200);
    const js = await fetch(`${base}/portrait.js`);
    assert.equal(js.status, 200);
    assert.match(String(js.headers.get('content-type')), /javascript/);
  } finally { await new Promise((r) => srv.close(() => r(null))); }
});

test('hook-prompt stays instant and exit 0 with portraits on (painter is detached)', () => {
  resetArt();
  setCfg({ provider: 'comfyui', url: 'http://127.0.0.1:9' }); // nothing listens: painter fails out-of-band
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'hook-prompt.js')], {
    input: JSON.stringify({ session_id: 'ptest', cwd: path.join(ROOT, 'proj'), prompt: 'fix the crash' }),
    env: { ...process.env, SLIME_ROOT: ROOT }, timeout: 5000,
  });
  assert.equal(r.status, 0);
  assert.ok(Date.now() - t0 < 2000, 'hook must not wait on the painter');
});
