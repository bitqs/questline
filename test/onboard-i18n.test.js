const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.env.SLIME_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-i18n-'));
after(() => fs.rmSync(process.env.SLIME_ROOT, { recursive: true, force: true }));
const tw = require('../core/text-width');

const ROOT = process.env.SLIME_ROOT;
const S = (f) => path.join(__dirname, '..', 'scripts', f);
/** run a command script with a forced language */
function run(script, lang, args = []) {
  fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify({ lang }));
  return execFileSync(process.execPath, [S(script), ...args], { env: { ...process.env, SLIME_ROOT: ROOT } }).toString();
}

test('locale catalogs have the same keys (verbs.* pools are zh-only by design)', () => {
  const en = require('../data/locales/en.json');
  const zh = require('../data/locales/zh.json');
  const enKeys = Object.keys(en).filter((k) => !k.startsWith('verbs.'));
  const zhKeys = Object.keys(zh).filter((k) => !k.startsWith('verbs.'));
  assert.deepStrictEqual(enKeys.filter((k) => !(k in zh)), [], 'missing in zh');
  assert.deepStrictEqual(zhKeys.filter((k) => !(k in en)), [], 'missing in en');
});

test('command outputs follow the language (no English leftovers in zh)', () => {
  assert.match(run('milestones.js', 'zh'), /里程碑墙[\s\S]*生涯/);
  assert.doesNotMatch(run('milestones.js', 'zh'), /MILESTONE WALL|Career/);
  assert.match(run('prestige.js', 'zh'), /转生.*not yet/);
  assert.match(run('prestige.js', 'en'), /PRESTIGE — not yet/);
  assert.match(run('battlelog.js', 'zh'), /战报/);
});

test('display width: CJK and emoji take two columns', () => {
  assert.strictEqual(tw.displayWidth('abc'), 3);
  assert.strictEqual(tw.displayWidth('史莱姆'), 6);
  assert.strictEqual(tw.displayWidth('🟢 Slime'), 8);
  assert.strictEqual(tw.displayWidth(tw.truncateWidth('史莱姆周报史莱姆周报', 7)), 7);
});

test('wrapped box rows all have the same terminal width in zh', () => {
  const rows = run('wrapped.js', 'zh').split('\n').filter((l) => /^[║╔╚╠]/.test(l));
  assert.ok(rows.length > 4);
  const widths = new Set(rows.map((l) => tw.displayWidth(l)));
  assert.strictEqual(widths.size, 1, `ragged box: ${[...widths].join(',')}`);
});
