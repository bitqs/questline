#!/usr/bin/env node
'use strict';
// /slime:setup backend.
//   node setup-statusline.js            → show the current statusline + options
//   node setup-statusline.js combine    → your statusline on top + Slime row below
//   node setup-statusline.js replace    → Slime HUD only (yours is saved)
//   node setup-statusline.js skip       → leave settings alone, stop the hint
//   node setup-statusline.js restore    → put your original statusline back
// Writes only settings.json → statusLine and <SLIME_ROOT>/config.json → statusline.
const path = require('node:path');
const inst = require('../core/statusline-install');
const locale = require('../core/locale');
const { sanitize } = require('../core/hud');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const lang = locale.current();
/** @param {string} k @param {Record<string, unknown>} [v] */
const T = (k, v) => locale.fmt(locale.t(k, lang), v);
const out = /** @type {string[]} */ ([]);

const arg = String(process.argv[2] || '').toLowerCase();
const MODES = /** @type {const} */ (['combine', 'replace', 'skip', 'restore']);
const mode = MODES.find((m) => m === arg);

if (!mode) {
  const st = inst.status();
  if (!st.readable) out.push(T('setup.err.unreadable'));
  else if (st.kind === 'none') out.push(T('setup.none'));
  else if (st.kind === 'slime') {
    out.push(T('setup.isSlime', { mode: T(`setup.mode.${st.mode || 'replace'}`) }));
    if (st.original && st.original.command) out.push(T('setup.current', { cmd: sanitize(st.original.command, 120) }));
  } else {
    if (st.kind === 'legacy') out.push(T('setup.isLegacy'));
    else out.push(T('setup.current', { cmd: sanitize(st.current && st.current.command, 120) }));
  }
  if (st.readable) out.push('', T('setup.ask'));
} else {
  const r = inst.apply(mode, PLUGIN_ROOT);
  if (!r.ok) {
    out.push(T(r.reason === 'unreadable' ? 'setup.err.unreadable'
      : r.reason === 'nothing-to-combine' ? 'setup.err.nothing' : 'setup.err.write'));
  } else {
    out.push(T(mode === 'restore' && !r.statusLine ? 'setup.done.removed' : `setup.done.${mode}`));
    if (mode !== 'skip') out.push(T('setup.refresh'));
  }
}
process.stdout.write(out.join('\n') + '\n');
