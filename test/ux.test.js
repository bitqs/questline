const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.SLIME_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-'));
after(() => fs.rmSync(process.env.SLIME_ROOT, { recursive: true, force: true }));
const { createServer } = require('../scripts/serve');

/** @param {(port: number) => Promise<void>} fn */
async function withServer(fn) {
  const srv = createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(undefined)));
  const addr = /** @type {import('node:net').AddressInfo} */ (srv.address());
  try { await fn(addr.port); } finally { await new Promise((r) => srv.close(() => r(undefined))); }
}

test('serves ux.css as text/css and ux.js as JS', async () => {
  await withServer(async (port) => {
    const css = await fetch(`http://127.0.0.1:${port}/ux.css`);
    assert.equal(css.status, 200);
    assert.match(String(css.headers.get('content-type')), /text\/css/);
    const js = await fetch(`http://127.0.0.1:${port}/ux.js`);
    assert.equal(js.status, 200);
    assert.match(String(js.headers.get('content-type')), /javascript/);
  });
});

test('/ui-strings returns the arena.ux.* keys for en AND zh with identical key sets', async () => {
  await withServer(async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/ui-strings`);
    assert.equal(res.status, 200);
    const body = /** @type {{en: Record<string,string>, zh: Record<string,string>}} */ (await res.json());
    const en = Object.keys(body.en).sort(), zh = Object.keys(body.zh).sort();
    assert.ok(en.length >= 40, 'expected the full caption + label catalog');
    assert.deepEqual(zh, en, 'every arena.ux key must exist in both languages');
    for (const k of ['cap.idle', 'cap.hit', 'cap.kill', 'lbl.dtk', 'tip.dtk', 'hp']) assert.ok(body.zh[k], k);
    assert.ok(!en.some((k) => k.startsWith('arena.')), 'prefix is stripped');
  });
});

test('every caption key ux.js can emit exists in the catalog', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'ux.js'), 'utf8');
  const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'locales', 'en.json'), 'utf8'));
  const used = new Set();
  for (const m of src.matchAll(/'(edit|bash|read|search|web|agent|todo|skill|tool|kill|backfire|hit|hitCombo|idle)'/g)) used.add(m[1]);
  const simple = src.match(/const SIMPLE = \{([\s\S]*?)\};/);
  assert.ok(simple, 'SIMPLE map found');
  for (const m of simple[1].matchAll(/:\s*'(\w+)'/g)) used.add(m[1]);
  for (const k of used) assert.ok(en['arena.ux.cap.' + k], 'missing arena.ux.cap.' + k);
});
