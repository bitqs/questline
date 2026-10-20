#!/usr/bin/env node
/* SubagentStart → a party member joins the raid (Raid Mode).
   Observer: fail-soft via runHook, append-only, never blocks, and prints
   NOTHING — SubagentStart stdout could become context for the subagent. */
/** @typedef {import('../core/types').HookPayload} HookPayload */
const state = require('../core/state');
const raidHook = require('../core/raid-hook');
const { runHook } = require('../core/hook-runner');

runHook((/** @type {HookPayload} */ p) => {
  if (!p || !p.session_id) return;
  const snap = state.readSnapshot(p.session_id);
  const ev = raidHook.joinEvent(p, snap);
  if (!ev) return;
  state.appendEvent(p.session_id, ev);
  if (snap) state.writeSnapshot(p.session_id, snap); // persists the raidNames cache
});
