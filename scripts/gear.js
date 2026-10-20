#!/usr/bin/env node
'use strict';
// /slime:gear — scan your real Claude Code setup (read-only, names + counts
// only), cache it in SLIME_ROOT/gear.json and print the character sheet.
//   --refresh   ignore a fresh cache and rescan
//   --private   stream-safe names (hide plugin / MCP / skill / agent names)
//   --json      print the sheet as JSON
//   --quiet     write the cache, print nothing (used by the arena's refresh)
//   --days N    usage window (default 7)
//   --lang zh|en
// Never invoked from a hook: the transcript tally can read GBs.

const state = require('../core/state');
const gear = require('../core/gear');
const locale = require('../core/locale');
const { safeWrite } = require('../core/safe-io');
const { sanitize } = require('../core/hud');

const FRESH_MS = 30 * 60 * 1000;

/** @param {string[]} argv */
function main(argv) {
  const has = (/** @type {string} */ f) => argv.includes(f);
  const li = argv.indexOf('--lang');
  const langArg = li >= 0 ? argv[li + 1] : null;
  const lang = /** @type {'zh'|'en'} */ (langArg === 'zh' || langArg === 'en' ? langArg : locale.current() === 'zh' ? 'zh' : 'en');

  let cache = gear.readCache(state.ROOT);
  if (!cache || has('--refresh') || argv.includes('--days') || Date.now() - cache.at > FRESH_MS) {
    const setup = gear.scanSetup();
    const di = argv.indexOf('--days');
    const days = di >= 0 ? Math.max(1, Math.min(90, Number(argv[di + 1]) || 7)) : 7;
    const usage = gear.scanUsage(process.env, { days });
    cache = { at: Date.now(), setup, usage };
    safeWrite(gear.cachePath(state.ROOT), JSON.stringify(cache));
  }
  if (has('--quiet')) return;
  let sheet = gear.buildSheet(cache.setup, cache.usage);
  if (has('--private')) sheet = gear.privatize(sheet);
  if (has('--json')) { process.stdout.write(JSON.stringify(sheet, null, 2) + '\n'); return; }
  const text = gear.renderText(sheet, lang).split('\n').map((l) => sanitize(l, 600)).join('\n');
  process.stdout.write(text + '\n');
}

try { main(process.argv.slice(2)); } catch (e) {
  process.stderr.write('slime gear: ' + (e && /** @type {Error} */ (e).message) + '\n');
}
