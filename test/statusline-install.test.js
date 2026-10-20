const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-inst-'));
process.env.SLIME_ROOT = path.join(BASE, 'root');
after(() => fs.rmSync(BASE, { recursive: true, force: true }));
const inst = require('../core/statusline-install');

const ROOT = process.env.SLIME_ROOT;
const CFG = path.join(BASE, 'claude');
const env = { ...process.env, CLAUDE_CONFIG_DIR: CFG };
const o = { env, root: ROOT };
const PLUGIN = path.resolve(__dirname, '..');
const settingsFile = path.join(CFG, 'settings.json');
const readSettings = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
/** @param {unknown} obj */
const writeSettings = (obj) => { fs.mkdirSync(CFG, { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(obj)); };
const USER_SL = { type: 'command', command: 'bash ~/.claude/statusline-command.sh', padding: 1 };

beforeEach(() => {
  fs.rmSync(CFG, { recursive: true, force: true });
  fs.rmSync(ROOT, { recursive: true, force: true });
});

test('fresh install points settings.json at the stable shim, not the versioned plugin dir', () => {
  assert.strictEqual(inst.ensureForSession(PLUGIN, o), 'installed');
  const sl = readSettings().statusLine;
  assert.strictEqual(sl.command, `node "${path.join(ROOT, 'bin', 'statusline.js').replace(/\\/g, '/')}"`);
  assert.ok(!sl.command.includes('\\'), 'forward slashes only (Git Bash eats backslashes)');
  assert.strictEqual(sl.refreshInterval, 2);
  assert.ok(fs.existsSync(path.join(ROOT, 'bin', 'statusline.js')));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ROOT, 'bin', 'install.json'), 'utf8')).root, PLUGIN);
});

test('legacy version-hashed path is migrated to the shim, keeping padding/refreshInterval', () => {
  writeSettings({ statusLine: { type: 'command', command: 'node "C:\\Users\\u\\.claude\\plugins\\cache\\slime\\slime\\80ff83a55d2e\\scripts\\statusline.js"', padding: 2, refreshInterval: 5 } });
  assert.strictEqual(inst.ensureForSession(PLUGIN, o), 'migrated');
  const sl = readSettings().statusLine;
  assert.match(sl.command, /\/bin\/statusline\.js"$/);
  assert.strictEqual(sl.padding, 2);
  assert.strictEqual(sl.refreshInterval, 5);
});

test('a Slime dev-clone path is left alone (stable); only cache paths are migrated', () => {
  const dev = { type: 'command', command: 'node "D:/Projects/Slime/scripts/statusline.js"' };
  writeSettings({ statusLine: dev });
  assert.strictEqual(inst.classify(dev, ROOT), 'slime');
  assert.strictEqual(inst.ensureForSession(PLUGIN, o), null);
  assert.deepStrictEqual(readSettings(), { statusLine: dev });
});

test("the user's own statusline is never touched by the hook — only a hint", () => {
  writeSettings({ statusLine: USER_SL, theme: 'dark' });
  assert.strictEqual(inst.ensureForSession(PLUGIN, o), 'hint');
  assert.deepStrictEqual(readSettings(), { statusLine: USER_SL, theme: 'dark' });
});

test('combine → restore round-trips the original exactly; restore opts out of auto-install', () => {
  writeSettings({ statusLine: USER_SL, theme: 'dark' });
  const r = inst.apply('combine', PLUGIN, o);
  assert.ok(r.ok);
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  assert.strictEqual(cfg.statusline.mode, 'combine');
  assert.strictEqual(cfg.statusline.chain, USER_SL.command);
  assert.deepStrictEqual(cfg.statusline.original, USER_SL);
  assert.strictEqual(inst.classify(readSettings().statusLine, ROOT), 'slime');
  assert.strictEqual(readSettings().statusLine.padding, 1, 'user padding kept');
  // running combine again must not save Slime's own command as "original"
  assert.ok(inst.apply('combine', PLUGIN, o).ok);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')).statusline.chain, USER_SL.command);
  assert.ok(inst.apply('restore', PLUGIN, o).ok);
  assert.deepStrictEqual(readSettings(), { statusLine: USER_SL, theme: 'dark' });
  fs.rmSync(settingsFile);
  assert.strictEqual(inst.ensureForSession(PLUGIN, o), null, 'skip mode: no silent re-install');
});

test('combine without an own statusline is refused; corrupt settings are never written', () => {
  assert.deepStrictEqual(inst.apply('combine', PLUGIN, o), { ok: false, reason: 'nothing-to-combine' });
  fs.mkdirSync(CFG, { recursive: true });
  fs.writeFileSync(settingsFile, '{ "statusLine": ');
  assert.strictEqual(inst.apply('replace', PLUGIN, o).reason, 'unreadable');
  assert.strictEqual(inst.ensureForSession(PLUGIN, o), null);
  assert.strictEqual(fs.readFileSync(settingsFile, 'utf8'), '{ "statusLine": ');
});

/** run the installed shim the way Claude Code would */
function runShim() {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'statusline.js')], {
    input: JSON.stringify({ session_id: 'x' }), encoding: 'utf8', timeout: 15000,
    env: { ...env, SLIME_ROOT: ROOT },
  });
  return { code: r.status, out: r.stdout };
}

test('shim follows installed_plugins.json across updates and falls back to the original after uninstall', () => {
  // fake marketplace install: v1 dir with a stub HUD
  const cache = path.join(CFG, 'plugins', 'cache', 'slime', 'slime');
  /** @param {string} ver */
  const mkVer = (ver) => {
    const dir = path.join(cache, ver, 'scripts');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'statusline.js'), `process.stdout.write('HUD ${ver}')`);
    fs.writeFileSync(path.join(CFG, 'plugins', 'installed_plugins.json'),
      JSON.stringify({ version: 2, plugins: { 'slime@slime': [{ installPath: path.join(cache, ver) }] } }));
    return path.join(cache, ver);
  };
  const origJs = path.join(BASE, 'orig.js');
  fs.writeFileSync(origJs, "process.stdout.write('MY OWN BAR')");
  writeSettings({ statusLine: { type: 'command', command: `node "${origJs.replace(/\\/g, '/')}"` } });
  const v1 = mkVer('aaaaaaaaaaaa');
  assert.ok(inst.apply('combine', v1, o).ok);
  assert.deepStrictEqual(runShim(), { code: 0, out: 'HUD aaaaaaaaaaaa' });
  // auto-update: new sha dir, old one deleted, pointer still says v1
  mkVer('bbbbbbbbbbbb');
  fs.rmSync(v1, { recursive: true, force: true });
  assert.deepStrictEqual(runShim(), { code: 0, out: 'HUD bbbbbbbbbbbb' });
  // disabled in settings → the user's own bar, untouched
  writeSettings({ ...readSettings(), enabledPlugins: { 'slime@slime': false } });
  assert.deepStrictEqual(runShim(), { code: 0, out: 'MY OWN BAR' });
  // uninstalled: entry gone (dir may linger) → the user's own bar
  writeSettings({ ...readSettings(), enabledPlugins: {} });
  fs.writeFileSync(path.join(CFG, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {} }));
  assert.deepStrictEqual(runShim(), { code: 0, out: 'MY OWN BAR' });
});
