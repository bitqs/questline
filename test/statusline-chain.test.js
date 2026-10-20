const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.SLIME_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-chain-'));
after(() => fs.rmSync(process.env.SLIME_ROOT, { recursive: true, force: true }));
const chain = require('../core/statusline-chain');

const TMP = process.env.SLIME_ROOT;
/** write a helper script and return a shell command running it (forward slashes: Git Bash safe) */
function script(name, body) {
  const p = path.join(TMP, name);
  fs.writeFileSync(p, body);
  return `node "${p.replace(/\\/g, '/')}"`;
}

test('shellFor: POSIX uses /bin/sh -c', () => {
  assert.deepStrictEqual(chain.shellFor('echo hi', 'linux', {}), { file: '/bin/sh', args: ['-c', 'echo hi'] });
});

test('shellFor: Windows prefers Git Bash (CLAUDE_CODE_GIT_BASH_PATH), else PowerShell', () => {
  const fakeBash = path.join(TMP, 'bash.exe');
  fs.writeFileSync(fakeBash, '');
  const env = { CLAUDE_CODE_GIT_BASH_PATH: fakeBash, PATH: '' };
  assert.deepStrictEqual(chain.shellFor('x', 'win32', env), { file: fakeBash, args: ['-c', 'x'] });
  const none = chain.findGitBash({ PATH: '' });
  if (!none) { // only assertable on machines without a standard Git install
    assert.strictEqual(chain.shellFor('x', 'win32', { PATH: '' }).file, 'powershell.exe');
  }
});

test('findGitBash never returns WSL bash from System32', () => {
  const env = { CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Windows\\System32\\bash.exe', PATH: '' };
  const got = chain.findGitBash(env);
  assert.ok(!got || !/system32/i.test(got));
});

test('runChain passes stdin through and keeps every line of the original output', async () => {
  const cmd = script('orig.js', `
    let s=''; process.stdin.on('data',d=>s+=d).on('end',()=>{
      const j=JSON.parse(s); process.stdout.write('\\x1b[2m'+j.model.display_name+'\\x1b[0m line1\\r\\nline2\\n');
    });`);
  const out = await chain.runChain(cmd, JSON.stringify({ model: { display_name: 'Opus' } }), { timeoutMs: 5000 });
  assert.strictEqual(out, '\x1b[2mOpus\x1b[0m line1\nline2'); // ANSI kept verbatim, CRLF + trailing newline tidied
});

test('runChain times out fail-soft (null), never hangs', async () => {
  const cmd = script('slow.js', 'setTimeout(()=>process.stdout.write("late"), 3000);');
  const t0 = Date.now();
  const out = await chain.runChain(cmd, '{}', { timeoutMs: 300 });
  assert.strictEqual(out, null);
  assert.ok(Date.now() - t0 < 2500, 'resolved near the timeout');
});

test('runChain: failing / silent command → null', async () => {
  assert.strictEqual(await chain.runChain(script('quiet.js', 'process.exit(3)'), '{}', { timeoutMs: 5000 }), null);
});

test('compose stacks original above Slime by default', () => {
  assert.strictEqual(chain.compose('mine', 'slime'), 'mine\nslime');
  assert.strictEqual(chain.compose('mine', 'slime', 'above'), 'slime\nmine');
  assert.strictEqual(chain.compose(null, 'slime'), 'slime');
});

test('tidy caps runaway output', () => {
  const many = Array.from({ length: 50 }, (_, i) => `l${i}`).join('\n');
  assert.strictEqual(chain.tidy(many).split('\n').length, chain.MAX_LINES);
});

test('last good output is reused only while fresh', () => {
  const now = Date.now();
  chain.writeCached(TMP, 'cached line', now);
  assert.strictEqual(chain.readCached(TMP, now + 1000), 'cached line');
  assert.strictEqual(chain.readCached(TMP, now + 120_000), null);
});
