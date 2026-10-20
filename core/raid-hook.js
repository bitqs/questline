// @ts-check
'use strict';
/* Raid Mode hook glue (Node side). Decorates existing hook events with the
   subagent identity Claude Code puts on tool-call payloads (`agent_id`,
   `agent_type`) and builds the two new append-only events (raid_spawn,
   raid_join). Every export swallows its own errors: a raid bug must never cost
   the original event, and hooks stay observers. */
/** @typedef {import('./types').HookPayload} HookPayload */
/** @typedef {import('./types').SlimeEvent} SlimeEvent */
/** @typedef {import('./types').Snapshot} Snapshot */
const fs = require('node:fs');
const path = require('node:path');
const raid = require('./raid');

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * An agent's short description from Claude Code's own sidecar file (read-only):
 * <project dir>/<session_id>/subagents/agent-<id>.meta.json. The description is
 * the orchestrator's label for the agent, never its prompt.
 * @param {HookPayload} p @param {string} agentId @returns {string}
 */
function readMetaName(p, agentId) {
  try {
    const tp = p.transcript_path;
    const sid = p.session_id;
    if (typeof tp !== 'string' || typeof sid !== 'string' || !ID_RE.test(agentId) || !ID_RE.test(sid)) return '';
    const dir = path.dirname(tp);
    const file = `agent-${agentId}.meta.json`;
    // tool hooks inside a subagent may carry either the parent's or the subagent's transcript path
    const candidates = [path.join(dir, sid, 'subagents', file), path.join(dir, file)];
    for (const f of candidates) {
      try {
        const st = fs.statSync(f);
        if (!st.isFile() || st.size > 64 * 1024) continue;
        const meta = JSON.parse(fs.readFileSync(f, 'utf8'));
        const d = raid.clean(meta && meta.description, 64);
        if (d) return d;
      } catch { /* try the next candidate */ }
    }
  } catch { /* fail-soft */ }
  return '';
}

/**
 * Name for an agent: snapshot cache first, then the sidecar file (cached back
 * into the snapshot, bounded to 32 agents).
 * @param {HookPayload} p @param {string} agentId @param {Snapshot | null} snap @returns {string}
 */
function nameFor(p, agentId, snap) {
  const s = /** @type {any} */ (snap);
  const names = s && s.raidNames && typeof s.raidNames === 'object' ? s.raidNames : {};
  if (typeof names[agentId] === 'string' && names[agentId]) return names[agentId];
  const n = readMetaName(p, agentId);
  if (n && s) {
    names[agentId] = n;
    const keys = Object.keys(names);
    if (keys.length > 32) delete names[keys[0]];
    s.raidNames = names;
  }
  return n;
}

/** PreToolUse: tag a subagent's cast with who did it and what it looks like.
 *  @param {SlimeEvent} ev @param {HookPayload} p @param {Snapshot | null} snap */
function decorateCast(ev, p, snap) {
  try {
    const tag = raid.agentTag(p);
    if (!tag) return;
    const e = /** @type {any} */ (ev);
    Object.assign(e, tag, { act: raid.actKey(p.tool_name, p.tool_input), tgt: raid.targetFor(p.tool_name, p.tool_input) });
    const name = nameFor(p, tag.agent, snap);
    if (name) e.agentName = name;
  } catch { /* fail-soft */ }
}

/** PostToolUse: tag a subagent's resolve with who and whether it landed.
 *  @param {SlimeEvent} ev @param {HookPayload} p */
function decorateResolve(ev, p) {
  try {
    const tag = raid.agentTag(p);
    if (!tag) return;
    Object.assign(/** @type {any} */ (ev), tag, {
      act: raid.actKey(p.tool_name, p.tool_input),
      ok: !(p.tool_response && p.tool_response.is_error),
    });
  } catch { /* fail-soft */ }
}

/** PreToolUse in the parent thread: an Agent/Task call queues a named spawn.
 *  @param {HookPayload} p @returns {SlimeEvent | null} */
function spawnEvent(p) {
  try {
    if (p.tool_name !== 'Agent' && p.tool_name !== 'Task') return null;
    const inp = p.tool_input || {};
    return /** @type {SlimeEvent} */ (/** @type {any} */ ({
      t: Date.now(), kind: 'raid_spawn',
      agentType: raid.clean(inp.subagent_type || 'general-purpose', 40),
      agentName: raid.clean(inp.description, 64),
    }));
  } catch { return null; }
}

/** SubagentStart: a party member joins. @param {HookPayload} p @param {Snapshot | null} snap @returns {SlimeEvent | null} */
function joinEvent(p, snap) {
  try {
    const tag = raid.agentTag(p);
    if (!tag) return null;
    const ev = /** @type {any} */ ({ t: Date.now(), kind: 'raid_join', ...tag });
    const name = nameFor(p, tag.agent, snap);
    if (name) ev.agentName = name;
    return ev;
  } catch { return null; }
}

/** PostToolUseFailure: a subagent's tool call failed — the member's attack misses.
 *  @param {HookPayload} p @returns {SlimeEvent | null} */
function missEvent(p) {
  try {
    const tag = raid.agentTag(p);
    if (!tag) return null;
    return /** @type {SlimeEvent} */ (/** @type {any} */ ({ t: Date.now(), kind: 'raid_miss', ...tag, act: raid.actKey(p.tool_name, p.tool_input) }));
  } catch { return null; }
}

/** SubagentStop: identity + outcome fields for the summon_back event. @param {HookPayload} p @returns {Record<string, unknown>} */
function stopFields(p) {
  try {
    const tag = raid.agentTag(p);
    if (!tag) return {};
    return { ...tag, ok: !raid.looksFailed(p.last_assistant_message) };
  } catch { return {}; }
}

module.exports = { readMetaName, nameFor, decorateCast, decorateResolve, spawnEvent, joinEvent, missEvent, stopFields };
