#!/usr/bin/env node
/* SubagentStart → a party member joins the raid (Raid Mode).
   Observer: fail-soft via runHook, append-only, never blocks, and prints
   NOTHING — SubagentStart stdout could become context for the subagent.
   It never writes the snapshot: 16 agents start at once, and a read-modify-
   write here would race the siblings' PreToolUse hooks. The name rides on the
   append-only raid_join event; PreToolUse caches it in the snapshot it already
   writes. */
/** @typedef {import('../core/types').HookPayload} HookPayload */
const state = require('../core/state');
const raidHook = require('../core/raid-hook');
const { runHook } = require('../core/hook-runner');

runHook((/** @type {HookPayload} */ p) => {
  if (!p || !p.session_id) return;
  const ev = raidHook.joinEvent(p, state.readSnapshot(p.session_id));
  if (ev) state.appendEvent(p.session_id, ev);
});
