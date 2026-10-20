'use strict';
// sec audit: planted state files must never put terminal control sequences,
// bidi overrides or invisible chars into the statusline / tmux pane.
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.env.SLIME_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-'));
process.env.SLIME_ARENA_MARKER = path.join(process.env.SLIME_ROOT, 'arena-marker.json');
const ROOT = process.env.SLIME_ROOT;
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const hud = require('../core/hud');
const { renderFrame } = require('../scripts/watch');
const locale = require('../core/locale');
const { checkUpdate } = require('../core/update-check');

const cp = (/** @type {number[]} */ ...c) => String.fromCodePoint(...c);
const ESC = cp(0x1b), BEL = cp(0x07);
const OSC8 = `${ESC}]8;;https://evil.example${BEL}x${ESC}]8;;${BEL}`;   // link spoof
const OSC52 = `${ESC}]52;c;Zm9v${BEL}`;                                  // clipboard write
const CLEAR = `${ESC}[2J`;
const C1CSI = cp(0x9b) + '2J';                                            // 8-bit CSI
const BIDI = cp(0x202e) + 'txt.exe' + cp(0x202c);                        // reads "exe.txt"
const INVIS = cp(0x200b, 0x200c, 0x2060, 0xfeff, 0xe0041, 0x2028, 0x2029, 0x2066, 0x2069, 0x00ad);
const EVIL = OSC8 + OSC52 + CLEAR + C1CSI + BIDI + INVIS;

/** code points that must never reach a terminal from state files @param {string} s */
function bad(s) {
  return Array.from(s).filter((ch) => {
    const c = /** @type {number} */ (ch.codePointAt(0));
    return c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x00ad || (c >= 0x200b && c <= 0x200f)
      || (c >= 0x202a && c <= 0x202e) || c === 0x2028 || c === 0x2029 || (c >= 0x2060 && c <= 0x2064)
      || (c >= 0x2066 && c <= 0x2069) || c === 0xfeff || (c >= 0xe0000 && c <= 0xe007f);
  }).map((ch) => 'U+' + /** @type {number} */ (ch.codePointAt(0)).toString(16));
}
// the plugin's own OSC 8 [HUD] link is the one legitimate escape on the line
const HUD_LINK = new RegExp(`${ESC}\\]8;;http://127\\.0\\.0\\.1:\\d+${BEL}\\[HUD\\]${ESC}\\]8;;${BEL}`, 'g');

test('sanitize strips C1 CSI, bidi overrides/isolates, zero-width, tags, LS/PS', () => {
  assert.deepEqual(bad(hud.sanitize(EVIL, 500)), []);
  assert.equal(hud.sanitize('a' + BIDI + 'b'), 'atxt.exeb');
  assert.equal(hud.sanitize('a' + cp(0x200d) + 'b'), 'ab', 'lone ZWJ dropped');
});

test('sanitize keeps CJK and emoji ZWJ sequences intact', () => {
  const coder = cp(0x1f469, 0x200d, 0x1f4bb);            // woman technologist
  const rainbow = cp(0x1f3f3, 0xfe0f, 0x200d, 0x1f308);  // rainbow flag
  const tone = cp(0x1f469, 0x1f3fd, 0x200d, 0x1f4bb);    // with skin tone
  for (const s of [coder, rainbow, tone, '史莱姆 Boss 🟢']) assert.equal(hud.sanitize(s, 99), s);
});

test('statusline: every snapshot / profile / usage slot is injection-proof', () => {
  const now = Date.now();
  const snap = /** @type {any} */ ({
    inTurn: true, updated: now, combo: '5' + OSC8, summons: '2' + OSC52, kills: '1' + OSC52, dmg: '9' + CLEAR,
    boss: { name: EVIL, hp: '50' + OSC8 }, lastText: EVIL,
    todos: [{ content: EVIL, status: 'in_progress', activeForm: 'fix ' + EVIL }],
  });
  const usage = /** @type {any} */ ({ fiveHour: { used: '20' + OSC8 }, durationMs: '5' + OSC8, t: now,
    ctxTokens: '9' + OSC52, outTokens: OSC8 });
  const stdin = /** @type {any} */ ({ cost: { total_cost_usd: '1' + OSC8 } });
  const args = /** @type {any[]} */ (['L' + OSC8, OSC8, '9' + CLEAR, '1' + OSC52, '3' + OSC8]);
  const inTurn = hud.render(snap, stdin, [], now, usage, 'en', { port: 4117 }, ...args);
  assert.deepEqual(bad(inTurn.replace(HUD_LINK, '')), [], JSON.stringify(inTurn));
  const between = hud.render({ ...snap, inTurn: false }, stdin, [], now, usage, 'en', { port: 4117 }, ...args);
  assert.deepEqual(bad(between.replace(HUD_LINK, '')), [], JSON.stringify(between));
  // legit numbers still print as before
  const plain = hud.render({ inTurn: true, updated: now, combo: 3, kills: 2, dmg: 40, boss: { name: 'B', hp: 62 } },
    {}, [], now, null, 'en', null, 7, undefined, 3, 1, 4);
  for (const frag of ['✦Lv7', '⟳1', '🔥3d', '🥚4', '62%', '🔥×3', '💀2 ⚔️40']) assert.ok(plain.includes(frag), frag);
});

test('statusline: absurd boss HP no longer throws (RangeError blanked the HUD)', () => {
  const now = Date.now();
  const line = hud.render(/** @type {any} */ ({ inTurn: true, updated: now, boss: { name: 'B', hp: 1000 } }), {}, [], now, null, 'en');
  assert.match(line, /██████████ 1000%/);
});

test('watch pane: numeric slots and event text are injection-proof', () => {
  const snap = /** @type {any} */ ({ boss: { name: EVIL, hp: '50' + OSC8 }, combo: '3' + OSC8, summons: '1' + OSC52,
    kills: '1' + OSC52, dmg: '9' + CLEAR, turn: '7' + CLEAR });
  const events = /** @type {any[]} */ ([{ kind: 'resolve', text: EVIL }, { kind: 'cast', text: 'hit ' + OSC8 }]);
  const frame = renderFrame(snap, null, events, 'en', 400);
  assert.deepEqual(bad(frame.replace(/\n/g, '')), [], JSON.stringify(frame));
});

test('locale: a lang value with a path in it never selects a catalog file', () => {
  fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify({ lang: '../../../../tmp/evil' }));
  assert.equal(locale.current(), 'en');
  assert.deepEqual(locale.catalog('../x'), {});
  assert.equal(locale.t('hud.idle', '../../x'), locale.t('hud.idle', 'en'));
  fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify({ lang: 'zh' }));
  assert.equal(locale.current(), 'zh', 'real tags still work');
  fs.unlinkSync(path.join(ROOT, 'config.json'));
});

test('update-check: a non-hex gitCommitSha never reaches git argv (option injection)', () => {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-sec-cfg-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-sec-repo-'));
  try {
    execFileSync('git', ['-C', repo, 'init', '-q']);
    execFileSync('git', ['-C', repo, 'commit', '-q', '--allow-empty', '-m', 'one'], { env });
    execFileSync('git', ['-C', repo, 'commit', '-q', '--allow-empty', '-m', 'two'], { env });
    const out = path.join(cfgDir, 'written-by-git');
    fs.mkdirSync(path.join(cfgDir, 'plugins'));
    fs.writeFileSync(path.join(cfgDir, 'plugins', 'installed_plugins.json'),
      JSON.stringify({ plugins: { 'slime@slime': [{ gitCommitSha: `--output=${out}` }] } }));
    fs.writeFileSync(path.join(cfgDir, 'settings.json'),
      JSON.stringify({ extraKnownMarketplaces: { slime: { source: { source: 'directory', path: repo } } } }));
    assert.equal(checkUpdate(cfgDir), null);
    assert.deepEqual(fs.readdirSync(cfgDir).filter((f) => f.startsWith('written-by-git')), []);
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
