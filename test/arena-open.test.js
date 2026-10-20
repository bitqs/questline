'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Isolate state + the arena liveness marker before requiring libs.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-arena-open-'));
process.env.SLIME_ROOT = TMP;
const MARKER = path.join(TMP, 'marker.json');
process.env.SLIME_ARENA_MARKER = MARKER;
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const arena = require('../core/arena-status');
const { main, browserCommand } = require('../scripts/arena-open');

function fakeSpawn(onServe) {
  const calls = [];
  const fn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    if (onServe && /serve\.js$/.test(String(args[0]))) onServe();
    return { unref() {}, on() {} };
  };
  fn.calls = calls;
  return fn;
}

test('browserCommand: rundll32 on Windows, open on macOS, xdg-open elsewhere', () => {
  const url = 'http://127.0.0.1:4117/';
  assert.deepStrictEqual(browserCommand('win32', url), ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]);
  assert.deepStrictEqual(browserCommand('darwin', url), ['open', [url]]);
  assert.deepStrictEqual(browserCommand('linux', url), ['xdg-open', [url]]);
});

test('live arena → reuses it (no serve spawn), opens the browser at its real port', () => {
  arena.writeMarker(4999); // our own pid → live
  const spawnFn = fakeSpawn();
  const logs = [];
  const r = main({ argv: ['--calm'], spawnFn, platform: 'win32', lang: 'en', log: (s) => logs.push(s) });
  assert.strictEqual(r.spawned, false);
  assert.strictEqual(r.url, 'http://127.0.0.1:4999/?calm=1');
  assert.strictEqual(spawnFn.calls.length, 1);              // only the browser opener
  assert.strictEqual(spawnFn.calls[0].cmd, 'rundll32.exe');
  assert.strictEqual(spawnFn.calls[0].opts.windowsHide, true);
  assert.match(logs[0], /Arena live — open http:\/\/127\.0\.0\.1:4999\/\?calm=1/);
  arena.clearMarker();
});

test('dead arena → spawns serve.js detached + hidden, waits for the marker, --no-open skips the browser', () => {
  arena.clearMarker();
  const spawnFn = fakeSpawn(() => arena.writeMarker(4888)); // "server" binds immediately
  const r = main({ argv: ['--no-open'], spawnFn, platform: 'win32', lang: 'zh', log: () => {} });
  assert.strictEqual(r.spawned, true);
  assert.strictEqual(r.opened, false);
  assert.strictEqual(r.url, 'http://127.0.0.1:4888/');
  const c = spawnFn.calls[0];
  assert.match(c.args[0], /scripts[/\\]serve\.js$/);
  assert.strictEqual(c.opts.detached, true);
  assert.strictEqual(c.opts.stdio, 'ignore');
  assert.strictEqual(c.opts.windowsHide, true);
  assert.strictEqual(spawnFn.calls.length, 1);
  arena.clearMarker();
});

test('server never comes up → honest failure, never "Arena live"', () => {
  arena.clearMarker();
  const logs = [];
  const r = main({ argv: [], spawnFn: fakeSpawn(), waitMs: 200, lang: 'en', log: (s) => logs.push(s) });
  assert.strictEqual(r.url, null);
  assert.strictEqual(r.opened, false);
  assert.doesNotMatch(logs.join('\n'), /Arena live/);
  assert.match(logs[0], /did not start on port \d+/);
});

/** @returns {Promise<number>} */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const a = /** @type {net.AddressInfo} */ (s.address()); s.close(() => resolve(a.port)); });
  });
}

test('real launch: server outlives the launcher and serves the arena (path with a space)', async (t) => {
  const port = await freePort();
  // run the launcher from a copy whose path contains a space + CJK (C:\Users\张 三\…)
  const spacey = path.join(TMP, '张 三', 'slime');
  for (const d of ['core', 'scripts', 'public', 'data']) {
    fs.cpSync(path.join(__dirname, '..', d), path.join(spacey, d), { recursive: true });
  }
  const env = { ...process.env, SLIME_ROOT: TMP, SLIME_ARENA_MARKER: MARKER, SLIME_PORT: String(port), SLIME_NO_BROWSER: '1' };
  const out = execFileSync(process.execPath, [path.join(spacey, 'scripts', 'arena-open.js')], { env, encoding: 'utf8' });
  const m = /** @type {{ pid: number, port: number }} */ (JSON.parse(fs.readFileSync(MARKER, 'utf8')));
  t.after(() => { try { process.kill(m.pid); } catch {} });
  assert.match(out, new RegExp(`http://127\\.0\\.0\\.1:${port}/`));
  assert.strictEqual(m.port, port);
  assert.notStrictEqual(m.pid, process.pid);
  const res = await fetch(`http://127.0.0.1:${port}/`);       // launcher has exited by now
  assert.strictEqual(res.status, 200);
  assert.match(await res.text(), /<html/i);
});
