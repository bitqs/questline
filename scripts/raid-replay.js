#!/usr/bin/env node
'use strict';
/* Raid replay adapter (read-only): turns a real session's subagent transcripts
   (~/.claude/projects/<proj>/<session>/subagents/agent-*.jsonl + .meta.json)
   into a time-compressed raid event list for SlimeRaid.loadReplay().

   Only metadata leaves the transcripts: each agent's type + short description
   (the orchestrator's label), tool names, file basenames, first command words,
   success flags and timestamps. Prompt text and tool outputs are never copied
   into the result.

     node scripts/raid-replay.js [--dir <subagents dir>] [--secs 60] [--out replay.json]
   Without --dir it picks the most recently modified <session>/subagents folder. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const raid = require('../core/raid');

const argv = process.argv.slice(2);
/** @param {string} k @param {string} d */
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

/** Most recently modified <projects>/<proj>/<session>/subagents directory. */
function newestSubagentsDir() {
  const base = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  let best = '', bestM = 0;
  for (const proj of fs.readdirSync(base)) {
    /** @type {string[]} */
    let sessions = [];
    try { sessions = fs.readdirSync(path.join(base, proj)); } catch { continue; }
    for (const s of sessions) {
      const d = path.join(base, proj, s, 'subagents');
      try { const m = fs.statSync(d).mtimeMs; if (m > bestM) { bestM = m; best = d; } } catch { /* not a session dir */ }
    }
  }
  return best;
}

/**
 * @param {string} dir
 * @returns {{ agents: Array<{ id: string, type: string, desc: string }>, events: Array<Record<string, any>> }}
 */
function readSession(dir) {
  /** @type {Array<{ id: string, type: string, desc: string }>} */
  const agents = [];
  /** @type {Array<Record<string, any>>} */
  const events = [];
  for (const f of fs.readdirSync(dir).filter((n) => /^agent-[A-Za-z0-9_-]+\.meta\.json$/.test(n))) {
    const id = f.slice(6, -10);
    /** @type {any} */
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    const type = raid.clean(meta.agentType || 'general-purpose', 40);
    const desc = raid.clean(meta.description, 64);
    agents.push({ id, type, desc });
    /** @type {string[]} */
    let lines = [];
    try { lines = fs.readFileSync(path.join(dir, `agent-${id}.jsonl`), 'utf8').split('\n'); } catch { continue; }
    /** @type {Record<string, string>} tool_use_id → act */
    const acts = {};
    let firstT = 0, lastT = 0, lastAssistantErr = false, handback = 0;
    for (const line of lines) {
      if (!line) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      const t = Date.parse(o.timestamp || '');
      if (!Number.isFinite(t)) continue;
      if (!firstT && (o.type === 'user' || o.type === 'assistant')) firstT = t;
      const content = o.message && Array.isArray(o.message.content) ? o.message.content : [];
      if (o.type === 'assistant') {
        lastAssistantErr = Boolean(o.isApiErrorMessage || o.error);
        for (const c of content) {
          if (!c || c.type !== 'tool_use') continue;
          const act = raid.actKey(c.name, c.input);
          acts[c.id] = act;
          lastT = t;
          events.push({ t, kind: 'cast', tool: String(c.name || ''), agent: id, agentType: type, act, tgt: raid.targetFor(c.name, c.input) });
          if (c.name === 'SubagentHandback') handback = t;
        }
      } else if (o.type === 'user') {
        for (const c of content) {
          if (!c || c.type !== 'tool_result' || !acts[c.tool_use_id]) continue;
          lastT = t;
          events.push({ t, kind: 'resolve', agent: id, agentType: type, act: acts[c.tool_use_id], ok: !c.is_error });
        }
      }
    }
    if (firstT) events.push({ t: firstT - 1, kind: 'raid_join', agent: id, agentType: type, agentName: desc });
    if (handback) events.push({ t: Math.max(handback, lastT) + 1, kind: 'summon_back', agent: id, agentType: type, ok: true });
    else if (lastAssistantErr) events.push({ t: lastT + 1, kind: 'summon_back', agent: id, agentType: type, ok: false });
  }
  events.sort((a, b) => a.t - b.t);
  return { agents, events };
}

/**
 * Compress real time into `secs` of playback: an intro for the joins, a linear
 * time map, a 5 s hold at the end. Joins are staggered for readability (the real
 * starts were within a second of each other).
 * @param {Array<Record<string, any>>} events @param {number} secs
 */
function compress(events, secs) {
  if (!events.length) return { events: [], realMs: 0, durationMs: secs * 1000 };
  const t0 = events[0].t, t1 = events[events.length - 1].t;
  const realMs = Math.max(1, t1 - t0);
  const intro = 2400, span = secs * 1000 - intro - 5000;
  let j = 0;
  const out = events.map((e) => {
    const { t, ...rest } = e;
    const at = e.kind === 'raid_join' ? 300 + (j++) * 120 : intro + ((t - t0) / realMs) * span;
    return { at: Math.round(at), t: Math.round(at), ...rest };
  });
  return { events: out, realMs, durationMs: secs * 1000 };
}

/** Total damage the replay deals — sizes the boss so its bar drains with the real work. @param {Array<Record<string, any>>} events */
function totalDamage(events) {
  let d = 0;
  for (const e of events) if (e.kind === 'resolve' && e.ok) d += (raid.ACTS[e.act] || raid.ACTS.other).dmg;
  return d;
}

if (require.main === module) {
  const dir = opt('dir', '') || newestSubagentsDir();
  if (!dir) { console.error('no subagents folder found'); process.exit(1); }
  const secs = Number(opt('secs', '60')) || 60;
  const { agents, events } = readSession(dir);
  const c = compress(events, secs);
  const done = events.filter((e) => e.kind === 'summon_back').length;
  const data = {
    title: opt('title', '⚔️ 真实团战回放'),
    boss: opt('boss', 'Slime 深度评审 · 16 路并行'),
    maxHp: totalDamage(events) || 1,
    realMs: c.realMs, durationMs: c.durationMs, events: c.events,
    stats: { agents: agents.length, toolCalls: events.filter((e) => e.kind === 'cast').length, done },
  };
  const out = opt('out', '');
  const json = JSON.stringify(data);
  if (out) fs.writeFileSync(out, json); else process.stdout.write(json);
  console.error(`replay: ${agents.length} agents, ${data.stats.toolCalls} tool calls, ${done} back, real ${(c.realMs / 60000).toFixed(1)} min -> ${secs}s`);
}

module.exports = { readSession, compress, totalDamage, newestSubagentsDir };
