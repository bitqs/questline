const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-lock-'));
process.env.SLIME_ROOT = tmp;
const { withLock, stats } = require('../core/lock');

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('withLock runs fn, returns its value and releases the lock', () => {
  const lockPath = path.join(tmp, '.state.lock');
  const v = withLock(tmp, () => {
    assert.ok(fs.existsSync(lockPath), 'lock held during fn');
    return 42;
  });
  assert.equal(v, 42);
  assert.ok(!fs.existsSync(lockPath), 'lock released');
});

test('withLock releases the lock when fn throws', () => {
  assert.throws(() => withLock(tmp, () => { throw new Error('boom'); }), /boom/);
  assert.ok(!fs.existsSync(path.join(tmp, '.state.lock')));
});

test('a held lock is waited on boundedly, then fn runs anyway (fail-open)', () => {
  const lockPath = path.join(tmp, '.state.lock');
  fs.writeFileSync(lockPath, 'someone-else');
  const before = stats.timeouts;
  const t0 = performance.now();
  let ran = false;
  withLock(tmp, () => { ran = true; }, { maxWaitMs: 40, staleMs: 60000 });
  const waited = performance.now() - t0;
  assert.ok(ran, 'fn still runs — the session is never blocked');
  assert.equal(stats.timeouts, before + 1);
  assert.ok(waited < 40 + 50, `bounded wait (${waited.toFixed(1)} ms)`);
  assert.equal(fs.readFileSync(lockPath, 'utf8'), 'someone-else', 'never deletes a lock it does not own');
  fs.unlinkSync(lockPath);
});

test('a stale lock (crashed holder) is broken and taken over', () => {
  const lockPath = path.join(tmp, '.state.lock');
  fs.writeFileSync(lockPath, 'dead-holder');
  const old = new Date(Date.now() - 10000);
  fs.utimesSync(lockPath, old, old);
  const before = stats.broken;
  let ran = false;
  withLock(tmp, () => { ran = true; assert.notEqual(fs.readFileSync(lockPath, 'utf8'), 'dead-holder'); },
    { maxWaitMs: 500, staleMs: 1000 });
  assert.ok(ran);
  assert.equal(stats.broken, before + 1);
  assert.ok(!fs.existsSync(lockPath));
});

test('withLock creates a missing state dir instead of failing', () => {
  const fresh = path.join(tmp, 'not-yet', 'root');
  assert.equal(withLock(fresh, () => 'ok'), 'ok');
});

test('concurrent processes never lose a read-modify-write update', async () => {
  const counter = path.join(tmp, 'counter.json');
  fs.writeFileSync(counter, '{"n":0}');
  const lockJs = JSON.stringify(require.resolve('../core/lock'));
  const ioJs = JSON.stringify(require.resolve('../core/safe-io'));
  const code = `
    const { withLock } = require(${lockJs}); const io = require(${ioJs});
    for (let i = 0; i < 25; i++) withLock(${JSON.stringify(tmp)}, () => {
      const c = io.readJson(${JSON.stringify(counter)}, { n: 0 });
      c.n++; io.safeWrite(${JSON.stringify(counter)}, JSON.stringify(c));
    }, { maxWaitMs: 5000 });`;
  const kids = Array.from({ length: 4 }, () => spawn(process.execPath, ['-e', code], { stdio: 'ignore' }));
  await Promise.all(kids.map((k) => new Promise((res) => k.on('exit', res))));
  assert.equal(JSON.parse(fs.readFileSync(counter, 'utf8')).n, 100);
});
