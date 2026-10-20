#!/usr/bin/env node
/* PostToolUseFailure → a raid member's attack misses (Raid Mode).
   Failed tool calls arrive here instead of PostToolUse. Only subagent calls are
   recorded, as an additive `raid_miss` event the main arena ignores — the
   existing combo/backfire game logic is untouched. Fail-soft, prints nothing. */
/** @typedef {import('../core/types').HookPayload} HookPayload */
const state = require('../core/state');
const raidHook = require('../core/raid-hook');
const { runHook } = require('../core/hook-runner');

runHook((/** @type {HookPayload} */ p) => {
  if (!p || !p.session_id) return;
  const ev = raidHook.missEvent(p);
  if (ev) state.appendEvent(p.session_id, ev);
});
