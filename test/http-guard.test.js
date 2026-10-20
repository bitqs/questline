'use strict';
// sec audit: DNS-rebinding Host allowlist, CSRF gate, fetch-metadata policy and
// security headers for the local arena server (core/http-guard.js + serve.js).
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

process.env.SLIME_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-'));
process.env.SLIME_ARENA_MARKER = path.join(process.env.SLIME_ROOT, 'arena-marker.json');
after(() => fs.rmSync(process.env.SLIME_ROOT, { recursive: true, force: true }));
const guard = require('../core/http-guard');
const { createServer } = require('../scripts/serve');

/** @param {Record<string, string>} headers @param {string} [method] */
const R = (headers, method = 'GET') => ({ method, headers });

test('Host allowlist: loopback names pass, any other hostname is refused', () => {
  for (const h of ['127.0.0.1:4117', 'localhost:4117', '[::1]:4117', 'LOCALHOST:4117', 'localhost', 'localhost.:4117', '127.0.0.1:61234']) {
    assert.ok(guard.isAllowedHost(h), h);
  }
  for (const h of ['attacker.example:4117', 'attacker.example', '127.0.0.1.nip.io:4117', 'evil.com@127.0.0.1:4117',
    'localhost:99999', '127.0.0.1:4117/x', 'localhost evil', '', undefined]) {
    assert.ok(!guard.isAllowedHost(h), String(h));
  }
});

test('SLIME_ALLOWED_HOSTS opts extra hostnames in', () => {
  process.env.SLIME_ALLOWED_HOSTS = 'my-pc, Stream-Box ';
  try {
    assert.ok(guard.isAllowedHost('my-pc:4117'));
    assert.ok(guard.isAllowedHost('stream-box:4117'));
    assert.ok(!guard.isAllowedHost('other:4117'));
  } finally { delete process.env.SLIME_ALLOWED_HOSTS; }
});

test('POST needs same-origin (CSRF): foreign Origin / cross-site fetch metadata refused', () => {
  const host = '127.0.0.1:4117';
  assert.ok(guard.verdict(R({ host }, 'POST'), '/set-lang').ok, 'non-browser client (no Origin)');
  assert.ok(guard.verdict(R({ host, origin: 'http://127.0.0.1:4117', 'sec-fetch-site': 'same-origin' }, 'POST'), '/set-lang').ok);
  for (const extra of [{ origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'http://localhost:3000' },
    { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) {
    const v = guard.verdict(R({ host, ...extra }, 'POST'), '/set-lang');
    assert.ok(!v.ok && v.status === 403, JSON.stringify(extra));
  }
});

test('fetch metadata: other sites may navigate to "/" but not read data routes', () => {
  const host = '127.0.0.1:4117';
  assert.ok(guard.verdict(R({ host, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }), '/').ok);
  assert.ok(guard.verdict(R({ host, 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' }), '/').ok, 'OBS / bookmark / [HUD] link');
  assert.ok(guard.verdict(R({ host, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' }), '/state').ok, 'arena itself');
  for (const p of ['/state', '/sessions', '/events', '/arena.js']) {
    assert.ok(!guard.verdict(R({ host, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' }), p).ok, p);
    assert.ok(!guard.verdict(R({ host, 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'cors' }), p).ok, p);
  }
});

/** @param {number} port @param {{ method?: string, path?: string, headers?: Record<string, string> }} o */
function request(port, { method = 'GET', path: p = '/state', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      resolve({ status: res.statusCode, headers: res.headers });
      res.destroy(); // /events streams forever — headers are all we need
    });
    r.on('error', reject);
    r.end();
  });
}

test('serve.js: forged Host (DNS rebinding) gets 403 on every route; loopback still served', async () => {
  const srv = createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(null)));
  const port = /** @type {import('node:net').AddressInfo} */ (srv.address()).port;
  try {
    for (const p of ['/', '/state', '/sessions', '/events', '/arena.js']) {
      const bad = /** @type {any} */ (await request(port, { path: p, headers: { Host: `attacker.example:${port}` } }));
      assert.equal(bad.status, 403, `forged host ${p}`);
    }
    for (const h of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) {
      const ok = /** @type {any} */ (await request(port, { path: '/state', headers: { Host: h } }));
      assert.equal(ok.status, 200, h);
      assert.equal(ok.headers['cache-control'], 'no-store');
    }
    const page = /** @type {any} */ (await request(port, { path: '/' }));
    assert.equal(page.status, 200);
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.match(page.headers['content-security-policy'], /frame-ancestors 'self' http:\/\/localhost:\*/);
    assert.match(page.headers['content-security-policy'], /connect-src 'self'/);
  } finally { await new Promise((r) => srv.close(() => r(null))); }
});

test('serve.js: cross-origin POST /set-lang is refused and writes nothing', async () => {
  const cfg = path.join(/** @type {string} */ (process.env.SLIME_ROOT), 'config.json');
  try { fs.unlinkSync(cfg); } catch { /* none yet */ }
  const srv = createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(null)));
  const port = /** @type {import('node:net').AddressInfo} */ (srv.address()).port;
  try {
    const bad = /** @type {any} */ (await request(port, { method: 'POST', path: '/set-lang?lang=zh',
      headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' } }));
    assert.equal(bad.status, 403);
    assert.ok(!fs.existsSync(cfg), 'CSRF must not write config.json');
    const ok = /** @type {any} */ (await request(port, { method: 'POST', path: '/set-lang?lang=zh',
      headers: { Origin: `http://127.0.0.1:${port}`, 'Sec-Fetch-Site': 'same-origin' } }));
    assert.equal(ok.status, 200);
    assert.equal(JSON.parse(fs.readFileSync(cfg, 'utf8')).lang, 'zh');
  } finally { await new Promise((r) => srv.close(() => r(null))); }
});
