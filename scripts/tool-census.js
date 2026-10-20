#!/usr/bin/env node
'use strict';
/* Tool-name census — which tools does Claude Code really call, and how does
   Slime map them? Re-run after a Claude Code update to catch tool renames
   (e.g. TodoWrite → TaskCreate/TaskUpdate). Read-only: scans local
   transcripts (<config>/projects/**.jsonl) and prints COUNTS of tool_use
   names only — never prompt, command or file content.
   usage: node scripts/tool-census.js [days=7] */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { category } = require('../core/mapper');

/** Tools whose name the hooks special-case beyond the verb category. */
const SPECIAL = /** @type {Record<string, string>} */ ({
  TaskCreate: 'minions', TaskUpdate: 'minions', TodoWrite: 'minions (legacy)',
  AskUserQuestion: 'choice', ExitPlanMode: 'plan', Agent: 'summon', Skill: 'gear',
});

/**
 * @param {string} dir transcripts root
 * @param {number} sinceMs only lines newer than this (epoch ms)
 * @returns {{ files: number, uses: number, counts: Map<string, number> }}
 */
function census(dir, sinceMs) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  let files = 0, uses = 0;
  /** @param {string} d */
  const walk = (d) => {
    /** @type {fs.Dirent[]} */
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith('.jsonl')) continue;
      try { if (fs.statSync(p).mtimeMs < sinceMs) continue; } catch { continue; }
      files++;
      let text = '';
      try { text = fs.readFileSync(p, 'utf8'); } catch { continue; }
      for (const line of text.split('\n')) {
        if (!line.includes('"tool_use"')) continue;
        let o;
        try { o = JSON.parse(line); } catch { continue; }
        if (!o || o.type !== 'assistant' || !o.message || !Array.isArray(o.message.content)) continue;
        if (Date.parse(o.timestamp || '') < sinceMs) continue;
        for (const b of o.message.content) {
          if (!b || b.type !== 'tool_use' || typeof b.name !== 'string') continue;
          uses++;
          const name = b.name.startsWith('mcp__') ? `mcp__${b.name.split('__')[1]}__*` : b.name;
          counts.set(name, (counts.get(name) || 0) + 1);
        }
      }
    }
  };
  walk(dir);
  return { files, uses, counts };
}

/** @param {string} name @returns {string} */
function slimeRole(name) {
  return SPECIAL[name] || category(name);
}

if (require.main === module) {
  const days = Math.max(1, Number(process.argv[2]) || 7);
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const { files, uses, counts } = census(path.join(base, 'projects'), Date.now() - days * 864e5);
  process.stdout.write(`${uses} tool calls in ${files} transcripts (last ${days} days)\n`);
  for (const [name, n] of [...counts].sort((a, b) => b[1] - a[1])) {
    const role = slimeRole(name);
    process.stdout.write(`${String(n).padStart(8)}  ${name.padEnd(34)} ${role}${role === 'other' && n >= 50 ? '   <- unmapped, check' : ''}\n`);
  }
}

module.exports = { census, slimeRole };
