'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-watchdog-'));
process.env.SLIME_ROOT = TMP;
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const { isOrphaned } = require('../core/arena-watchdog');
const REPO = path.join(__dirname, '..');

/** copy the runtime parts of the plugin into a fake versioned cache dir */
function fakeInstall(name) {
  const dir = path.join(TMP, 'cache', 'slime', 'slime', name);
  for (const d of ['core', 'scripts', 'public', 'data']) fs.cpSync(path.join(REPO, d), path.join(dir, d), { recursive: true });
  return dir;
}

test('isOrphaned: live install no, deleted or .orphaned_at-tagged install yes', () => {
  assert.strictEqual(isOrphaned(REPO), false);
  const dir = fakeInstall('0.0.1');
  assert.strictEqual(isOrphaned(dir), false);
  fs.writeFileSync(path.join(dir, '.orphaned_at'), String(Date.now()));
  assert.strictEqual(isOrphaned(dir), true);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.strictEqual(isOrphaned(dir), true);
});

/** @returns {Promise<number>} */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const a = /** @type {net.AddressInfo} */ (s.address()); s.close(() => resolve(a.port)); });
  });
}

test('orphaned arena retires itself and clears its marker (plugin update)', async (t) => {
  const dir = fakeInstall('0.0.2');
  const port = await freePort();
  const marker = path.join(TMP, 'marker.json');
  const child = spawn(process.execPath, [path.join(dir, 'scripts', 'serve.js')], {
    env: { ...process.env, SLIME_ROOT: TMP, SLIME_PORT: String(port), SLIME_ARENA_MARKER: marker, SLIME_WATCHDOG_MS: '100' },
    stdio: 'ignore',
  });
  t.after(() => { try { child.kill(); } catch {} });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  for (let i = 0; i < 50 && !fs.existsSync(marker); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(fs.existsSync(marker), 'server came up');
  assert.strictEqual((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
  fs.writeFileSync(path.join(dir, '.orphaned_at'), String(Date.now()));   // what Claude Code does on update
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 5000))]);
  assert.strictEqual(code, 0);
  assert.strictEqual(fs.existsSync(marker), false, 'marker cleared → next launch starts the new version');
});
