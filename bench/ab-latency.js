#!/usr/bin/env node
// bench/ab-latency.js — interleaved A/B cold-start latency of two Slime checkouts.
//   node bench/ab-latency.js <baseDir> <fixedDir> [runs=60]
const { spawnSync } = require('child_process'); const fs = require('fs'); const os = require('os'); const path = require('path');
const [base, fixed, runs = '60'] = process.argv.slice(2);
const SID = 'ab-session', CWD = 'D:\bench\ab';
const mk = (tag) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-ab-' + tag + '-')); for (const d of ['sessions', 'bosses', 'reports']) fs.mkdirSync(path.join(r, d)); return r; };
const pre = JSON.stringify({ session_id: SID, cwd: CWD, hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'x' } });
const post = JSON.stringify({ session_id: SID, cwd: CWD, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: 'f.js', old_string: 'a', new_string: 'b' }, tool_response: { filePath: 'f.js' } });
const stop = JSON.stringify({ session_id: SID, cwd: CWD, hook_event_name: 'Stop' });
const out = {};
for (const [name, input] of [['hook-pretool.js', pre], ['hook-posttool.js', post], ['hook-stop.js', stop]]) {
  const res = { base: [], fixed: [] };
  const roots = { base: mk('b'), fixed: mk('f') };
  for (let i = 0; i < Number(runs) + 4; i++) {
    for (const k of (i % 2 ? ['base', 'fixed'] : ['fixed', 'base'])) {
      const code = k === 'base' ? base : fixed;
      const env = { ...process.env, SLIME_ROOT: roots[k], HOME: roots[k], USERPROFILE: roots[k], CLAUDE_CONFIG_DIR: roots[k] };
      const t = performance.now();
      spawnSync(process.execPath, [path.join(code, 'scripts', name)], { env, input, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
      if (i >= 4) res[k].push(performance.now() - t);
    }
  }
  const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return Math.round(10 * s[Math.floor(p * (s.length - 1) + 0.5)]) / 10; };
  out[name] = { base: { p50: q(res.base, .5), p95: q(res.base, .95) }, fixed: { p50: q(res.fixed, .5), p95: q(res.fixed, .95) } };
  console.log(name.padEnd(18), 'base p50', out[name].base.p50, 'p95', out[name].base.p95, '| fixed p50', out[name].fixed.p50, 'p95', out[name].fixed.p95);
  for (const r of Object.values(roots)) fs.rmSync(r, { recursive: true, force: true });
}
