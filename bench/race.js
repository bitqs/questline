#!/usr/bin/env node
'use strict';
// bench/race.js — concurrency / latency / growth measurements for Slime hooks.
// Bench-only (not loaded by the plugin). Every run uses a fresh temp SLIME_ROOT.
//
//   node bench/race.js counters [--code DIR] [--n 2,4,8,16] [--rounds 12] [--reader] [--out f.json]
//   node bench/race.js kill     [--code DIR] [--n 2,4,8,16] [--rounds 12] [--out f.json]
//   node bench/race.js latency  [--code DIR] [--runs 40] [--out f.json]
//   node bench/race.js growth   [--code DIR] [--events 50000] [--sessions 2000] [--out f.json]
//
// --code points at a Slime checkout (default: this worktree), so the same bench
// measures the pristine base and the fixed branch.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const argv = process.argv.slice(2);
const MODE = argv[0];
/** @param {string} k @param {string} d */
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
/** @param {string} k */
const flag = (k) => argv.includes('--' + k);
const CODE = path.resolve(opt('code', path.join(__dirname, '..')));
const PROBE = path.join(__dirname, 'probe.js');
const SID = 'bench-race-session';
const CWD = 'D:\\bench\\race-project';
const { hash } = require(path.join(CODE, 'core', 'mapper.js'));
const script = (/** @type {string} */ n) => path.join(CODE, 'scripts', n);

/** @param {string} tag */
function mkRoot(tag) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `slime-race-${tag}-`));
  for (const d of ['sessions', 'bosses', 'reports']) fs.mkdirSync(path.join(root, d), { recursive: true });
  return root;
}
/** @param {string} root */
const P = (root) => ({
  snap: path.join(root, 'sessions', SID + '.json'),
  jsonl: path.join(root, 'sessions', SID + '.jsonl'),
  boss: path.join(root, 'bosses', hash(CWD) + '.json'),
  prof: path.join(root, 'profile.json'),
  log: path.join(root, 'probe.log'),
});
/** @param {string} f */
const rj = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** @param {string} root @param {{ estLines?: number, dmgTaken?: number }} [boss] */
function seed(root, boss = {}) {
  const p = P(root);
  const estLines = boss.estLines ?? 1e9;
  const dmgTaken = boss.dmgTaken ?? 0;
  const hp = Math.round(100 * (1 - dmgTaken / estLines));
  fs.writeFileSync(p.snap, JSON.stringify({ sessionId: SID, turn: 1, combo: 0, kills: 0, dmg: 0, summons: 0,
    casts: 0, resolves: 0, inTurn: true, cwd: CWD, boss: { name: 'Bench Slime', hp } }));
  fs.writeFileSync(p.boss, JSON.stringify({ name: 'Bench Slime', hp, turns: 1, created: Date.now(),
    estLines, dmgTaken, fightDmg: 0, chestTier: 'common' }));
  fs.writeFileSync(p.prof, JSON.stringify({ milestones: [], totals: { turns: 0, dmg: 0, kills: 0 }, gear: {},
    xp: 0, langStats: { zh: 5 } }, null, 2));
}

/** @param {number} i */
const prePayload = (i) => ({ session_id: SID, transcript_path: 'C:\\bench\\t.jsonl', cwd: CWD,
  hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'bench:race', args: 'call ' + i },
  tool_use_id: 'toolu_pre_' + i });
/** @param {number} i */
const postPayload = (i) => {
  const f = `${CWD}\\src\\f${i}.js`;
  return { session_id: SID, transcript_path: 'C:\\bench\\t.jsonl', cwd: CWD, hook_event_name: 'PostToolUse',
    tool_name: 'Edit', tool_input: { file_path: f, old_string: 'const a = 1;', new_string: 'const a = 2;' },
    tool_response: { filePath: f, oldString: 'const a = 1;', newString: 'const a = 2;',
      structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-const a = 1;', '+const a = 2;'] }],
      userModified: false },
    tool_use_id: 'toolu_post_' + i };
};

/** @param {string} root */
const envFor = (root) => ({ ...process.env, SLIME_ROOT: root, SLIME_BENCH_LOG: P(root).log,
  HOME: root, USERPROFILE: root, CLAUDE_CONFIG_DIR: root });

/** Launch n hook processes back-to-back (as Claude Code does for a parallel batch)
 *  and resolve when all have exited.
 *  @param {string} root @param {string} name @param {(i: number) => object} payload @param {number} n */
function burst(root, name, payload, n) {
  const env = envFor(root);
  /** @type {Promise<number>[]} */
  const waits = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    const ch = spawn(process.execPath, ['-r', PROBE, script(name)], { env, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    ch.stdin.end(JSON.stringify(payload(i)));
    waits.push(new Promise((res) => ch.on('exit', () => res(performance.now() - t0))));
  }
  return Promise.all(waits);
}

/** Statusline-like reader hammering the state files (stress: ~500 Hz) until
 *  `stop` exists; writes {reads, fails:{code:n}} to `out`.
 *  @param {string} root */
function startReader(root) {
  const stop = path.join(root, 'reader.stop');
  const out = path.join(root, 'reader.json');
  const code = `
    const fs=require('fs'),path=require('path');const root=${JSON.stringify(root)};
    const files=[${JSON.stringify(P(root).snap)},${JSON.stringify(P(root).prof)},${JSON.stringify(P(root).boss)}];
    const st={reads:0,fails:{}};const sab=new Int32Array(new SharedArrayBuffer(4));
    while(!fs.existsSync(${JSON.stringify(stop)})){
      for(const f of files){st.reads++;try{JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){const c=e.code||'PARSE';st.fails[c]=(st.fails[c]||0)+1}}
      const t=performance.now();while(performance.now()-t<2){}
    }
    fs.writeFileSync(${JSON.stringify(out)},JSON.stringify(st));`;
  const ch = spawn(process.execPath, ['-e', code], { stdio: 'ignore', windowsHide: true });
  return {
    async done() {
      fs.writeFileSync(stop, '1');
      await new Promise((res) => ch.on('exit', res));
      return rj(out);
    },
  };
}

/** @param {string} root */
function probeSummary(root) {
  const lines = fs.existsSync(P(root).log) ? fs.readFileSync(P(root).log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  /** @type {Record<string, number>} */
  const renameFail = {};
  let lockHeldMs = 0, renames = 0, lockWaitMs = 0, lockTimeouts = 0, lockAcq = 0, lockBroken = 0, retries = 0, dropped = 0;
  for (const l of lines) {
    renames += l.counts.rename;
    for (const [k, v] of Object.entries(l.counts.renameFail)) renameFail[k] = (renameFail[k] || 0) + /** @type {number} */ (v);
    if (l.lock) { lockWaitMs += l.lock.waitMs || 0; lockTimeouts += l.lock.timeouts || 0; lockAcq += l.lock.acquired || 0; lockBroken += l.lock.broken || 0; lockHeldMs += l.lock.heldMs || 0; }
    if (l['safe-io']) { retries += l['safe-io'].renameRetries || 0; dropped += l['safe-io'].writeDropped || 0; }
  }
  return { procs: lines.length, renames, renameFail, lockAcq, lockTimeouts, lockBroken, lockWaitMs: Math.round(lockWaitMs), lockHeldAvgMs: lines.length ? Math.round(10 * lockHeldMs / lines.length) / 10 : 0, renameRetries: retries, writeDropped: dropped };
}

/** @param {string} f */
function jsonlStats(f) {
  /** @type {Record<string, number>} */
  const kinds = {};
  let corrupt = 0;
  if (!fs.existsSync(f)) return { kinds, corrupt, lines: 0 };
  const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
  for (const l of lines) {
    try { const e = JSON.parse(l); kinds[e.kind] = (kinds[e.kind] || 0) + 1; } catch { corrupt++; }
  }
  return { kinds, corrupt, lines: lines.length };
}

const pct = (/** @type {number} */ lost, /** @type {number} */ exp) => exp ? Math.round(1000 * lost / exp) / 10 : 0;
/** @param {number[]} a @param {number} q */
const quant = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))]; };
const r1 = (/** @type {number} */ x) => Math.round(x * 10) / 10;

// ── counters: N parallel PreToolUse (Skill) then N parallel PostToolUse (Edit) ──
async function counters() {
  const ns = opt('n', '2,4,8,16').split(',').map(Number);
  const rounds = Number(opt('rounds', '12'));
  const out = [];
  for (const n of ns) {
    const root = mkRoot('ctr' + n);
    seed(root);
    const reader = flag('reader') ? startReader(root) : null;
    const lat = [];
    for (let r = 0; r < rounds; r++) {
      lat.push(...await burst(root, 'hook-pretool.js', prePayload, n));
      lat.push(...await burst(root, 'hook-posttool.js', postPayload, n));
    }
    const rd = reader ? await reader.done() : null;
    const p = P(root);
    const snap = rj(p.snap) || {}, boss = rj(p.boss) || {}, prof = rj(p.prof) || {};
    const exp = n * rounds;
    const js = jsonlStats(p.jsonl);
    const row = {
      n, rounds, expected: exp,
      casts: snap.casts || 0, gearUse: ((prof.gearUse || {}).bench) || 0,
      dmg: snap.dmg || 0, resolves: snap.resolves || 0, fightDmg: boss.fightDmg || 0,
      castEvents: js.kinds.cast || 0, resolveEvents: js.kinds.resolve || 0, corruptLines: js.corrupt,
      loss: {
        casts: pct(exp - (snap.casts || 0), exp),
        gearUse: pct(exp - (((prof.gearUse || {}).bench) || 0), exp),
        dmg: pct(exp - (snap.dmg || 0), exp),
        fightDmg: pct(exp - (boss.fightDmg || 0), exp),
        events: pct(2 * exp - (js.kinds.cast || 0) - (js.kinds.resolve || 0), 2 * exp),
      },
      hookMs: { p50: r1(quant(lat, 0.5)), p95: r1(quant(lat, 0.95)), max: r1(Math.max(...lat)) },
      probe: probeSummary(root), reader: rd,
    };
    out.push(row);
    console.log(`N=${n}: casts ${row.loss.casts}% gearUse ${row.loss.gearUse}% dmg ${row.loss.dmg}% fightDmg ${row.loss.fightDmg}% events ${row.loss.events}% | hook p50 ${row.hookMs.p50} p95 ${row.hookMs.p95} | renameFail ${JSON.stringify(row.probe.renameFail)} lockTimeouts ${row.probe.lockTimeouts} held ${row.probe.lockHeldAvgMs}ms waitTot ${row.probe.lockWaitMs}ms retries ${row.probe.renameRetries} dropped ${row.probe.writeDropped} corrupt ${row.corruptLines}${rd ? ' | reader ' + JSON.stringify(rd) : ''}`);
    fs.rmSync(root, { recursive: true, force: true });
  }
  return out;
}

// ── kill: N parallel PostToolUse edits land the finishing blow on a 1-HP boss ──
async function kill() {
  const ns = opt('n', '2,4,8,16').split(',').map(Number);
  const rounds = Number(opt('rounds', '12'));
  const out = [];
  for (const n of ns) {
    let dup = 0, none = 0, ok = 0, extraXpRounds = 0, zombie = 0, sumDowns = 0, sumMiles = 0;
    /** @type {number[]} */
    const ms = [];
    for (let r = 0; r < rounds; r++) {
      const root = mkRoot('kill' + n);
      seed(root, { estLines: 40, dmgTaken: 39 });
      await burst(root, 'hook-posttool.js', postPayload, n);
      const p = P(root);
      const prof = rj(p.prof) || {};
      const m = (prof.milestones || []).length;
      const js = jsonlStats(p.jsonl);
      const downs = js.kinds.boss_down || 0;
      ms.push(Math.max(m, downs)); sumDowns += downs; sumMiles += m;
      if (downs > 1 || m > 1) dup++; else if (downs === 1 && m === 1) ok++; else none++;
      if (downs > m) extraXpRounds++;
      const b = rj(p.boss);
      if (b && b.broken && b.hp === 0) zombie++;
      fs.rmSync(root, { recursive: true, force: true });
    }
    const row = { n, rounds, ok, duplicateKill: dup, lostKill: none, bossDownWithoutMilestone: extraXpRounds, zombieBossLeft: zombie, maxDowns: Math.max(...ms), avgDowns: r1(sumDowns / rounds), avgMilestones: r1(sumMiles / rounds) };
    out.push(row);
    console.log(`N=${n}: ok ${ok}/${rounds} duplicate ${dup} lost ${none} downs>milestones ${extraXpRounds} zombie ${zombie} maxDowns ${row.maxDowns} avgDowns ${row.avgDowns} avgMilestones ${row.avgMilestones}`);
  }
  return out;
}

// ── latency: sequential cold runs of each hook (what blocks every tool call) ──
async function latency() {
  const runs = Number(opt('runs', '40'));
  const root = mkRoot('lat');
  seed(root);
  const env = envFor(root);
  /** @type {Record<string, {cmd: string[], input?: string, bash?: boolean}>} */
  const targets = {
    'node -e 0 (floor)': { cmd: ['-e', '0'] },
    'hook-pretool': { cmd: [script('hook-pretool.js')], input: JSON.stringify({ ...prePayload(0), tool_name: 'Read', tool_input: { file_path: 'x' } }) },
    'hook-posttool': { cmd: [script('hook-posttool.js')], input: JSON.stringify(postPayload(0)) },
    'hook-prompt': { cmd: [script('hook-prompt.js')], input: JSON.stringify({ session_id: SID, cwd: CWD, hook_event_name: 'UserPromptSubmit', prompt: '修复登录页的 bug 并补测试' }) },
    'hook-stop': { cmd: [script('hook-stop.js')], input: JSON.stringify({ session_id: SID, cwd: CWD, hook_event_name: 'Stop' }) },
    statusline: { cmd: [script('statusline.js')], input: JSON.stringify({ session_id: SID, cwd: CWD, model: { display_name: 'Opus' },
      rate_limits: { five_hour: { used_percentage: 12, resets_at: 1760000000 } }, context_window: { used_percentage: 30 } }) },
  };
  if (flag('bash')) {
    targets['bash -c "node hook-pretool" (shell form)'] = { cmd: [script('hook-pretool.js')], input: targets['hook-pretool'].input, bash: true };
  }
  const out = [];
  for (const [name, t] of Object.entries(targets)) {
    /** @type {number[]} */
    const ms = [];
    for (let i = 0; i < runs + 3; i++) {
      const t0 = performance.now();
      if (t.bash) {
        spawnSync('bash', ['-c', `node "${t.cmd[0].replace(/\\/g, '/')}"`], { env, input: t.input || '', stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
      } else {
        spawnSync(process.execPath, t.cmd, { env, input: t.input || '', stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
      }
      if (i >= 3) ms.push(performance.now() - t0); // 3 warm-up runs (disk cache, compile cache)
    }
    const row = { name, runs, p50: r1(quant(ms, 0.5)), p95: r1(quant(ms, 0.95)), mean: r1(ms.reduce((a, b) => a + b, 0) / ms.length) };
    out.push(row);
    console.log(`${name.padEnd(42)} p50 ${row.p50} ms  p95 ${row.p95} ms  mean ${row.mean} ms`);
  }
  fs.rmSync(root, { recursive: true, force: true });
  return out;
}

// ── growth: a 50k-event session + thousands of stale session files ──
async function growth() {
  const nEv = Number(opt('events', '50000'));
  const nSess = Number(opt('sessions', '2000'));
  const root = mkRoot('grow');
  seed(root);
  const p = P(root);
  const lines = [];
  for (let i = 0; i < nEv; i++) {
    const t = 1760000000000 + i * 1000;
    if (i % 60 === 59) lines.push(JSON.stringify({ t, kind: 'turn_end', text: 'Turn report\nRank B\n⚔️ 12 dmg' }));
    else if (i % 2) lines.push(JSON.stringify({ t, kind: 'resolve', tool: 'Edit', dmg: 3, combo: 2, text: '⚔️ 命中！3 伤害 🔥连击×2' }));
    else lines.push(JSON.stringify({ t, kind: 'cast', tool: 'Edit', verb: 'slash', n: i, text: '🗡️ 斩击 → src/f.js' }));
  }
  fs.writeFileSync(p.jsonl, lines.join('\n') + '\n');
  const sizeMB = r1(fs.statSync(p.jsonl).size / 1e6);
  // in-process: what the auto-down path + Stop hook do with the stream
  const code = `
    const st=require(${JSON.stringify(path.join(CODE, 'core', 'state.js'))});const rep=require(${JSON.stringify(path.join(CODE, 'core', 'report.js'))});
    const ms=[];for(let i=0;i<7;i++){const t=performance.now();rep.aggregate((st.readTurnEvents||st.readEvents)(${JSON.stringify(SID)}));ms.push(performance.now()-t)}
    ms.sort((a,b)=>a-b);process.stdout.write(JSON.stringify({p50:ms[3],max:ms[6]}));`;
  const rd = JSON.parse(spawnSync(process.execPath, ['-e', code], { env: envFor(root), encoding: 'utf8' }).stdout);
  // full Stop hook wall time at 50k events vs a fresh session
  const stopIn = JSON.stringify({ session_id: SID, cwd: CWD, hook_event_name: 'Stop' });
  const tStop = [];
  for (let i = 0; i < 6; i++) {
    const t0 = performance.now();
    spawnSync(process.execPath, [script('hook-stop.js')], { env: envFor(root), input: stopIn, stdio: ['pipe', 'ignore', 'ignore'] });
    tStop.push(performance.now() - t0);
  }
  const root2 = mkRoot('grow0');
  seed(root2);
  const tStop0 = [];
  for (let i = 0; i < 6; i++) {
    const t0 = performance.now();
    spawnSync(process.execPath, [script('hook-stop.js')], { env: envFor(root2), input: stopIn, stdio: ['pipe', 'ignore', 'ignore'] });
    tStop0.push(performance.now() - t0);
  }
  // stale sessions (last touched 40 days ago): serve.js calls newestSessionId()
  // every second per SSE client; /sessions lists them; /wrapped parses them
  const old = new Date(Date.now() - 40 * 86400000);
  for (let i = 0; i < nSess; i++) {
    const a = path.join(root, 'sessions', `old-${i}.json`), b = path.join(root, 'sessions', `old-${i}.jsonl`);
    fs.writeFileSync(a, '{"sessionId":"old","turn":3}');
    fs.writeFileSync(b, lines.slice(0, 600).join('\n') + '\n');
    fs.utimesSync(a, old, old); fs.utimesSync(b, old, old);
  }
  const code2 = `
    const st=require(${JSON.stringify(path.join(CODE, 'core', 'state.js'))});
    const ms=[];for(let i=0;i<7;i++){const t=performance.now();st.newestSessionId();ms.push(performance.now()-t)}
    const ls=[];for(let i=0;i<3;i++){const t=performance.now();st.listSessions();ls.push(performance.now()-t)}
    ms.sort((a,b)=>a-b);ls.sort((a,b)=>a-b);process.stdout.write(JSON.stringify({newest:ms[3],list:ls[1]}));`;
  const measure = () => {
    const ns = JSON.parse(spawnSync(process.execPath, ['-e', code2], { env: envFor(root), encoding: 'utf8' }).stdout);
    const t0 = performance.now();
    spawnSync(process.execPath, [script('wrapped.js')], { env: envFor(root), stdio: 'ignore' });
    let dirMB = 0, files = 0;
    for (const f of fs.readdirSync(path.join(root, 'sessions'))) { dirMB += fs.statSync(path.join(root, 'sessions', f)).size; files++; }
    return { newestSessionIdMs: r1(ns.newest), listSessionsMs: r1(ns.list), wrappedMs: r1(performance.now() - t0), sessionFiles: files, sessionsDirMB: r1(dirMB / 1e6) };
  };
  const stale = measure();
  /** @type {any} */
  let prune = null, pruned = null;
  const pruneJs = path.join(CODE, 'core', 'prune.js');
  if (fs.existsSync(pruneJs)) {
    const once = `const t=performance.now();const r=require(${JSON.stringify(pruneJs)}).pruneOld(${JSON.stringify(root)},{retainDays:30});r.ms=performance.now()-t;process.stdout.write(JSON.stringify(r));`;
    prune = JSON.parse(spawnSync(process.execPath, ['-e', once], { encoding: 'utf8' }).stdout);
    prune.ms = r1(prune.ms);
    let runs = 1;
    for (let d = prune.deleted; d > 0; runs++) d = JSON.parse(spawnSync(process.execPath, ['-e', once], { encoding: 'utf8' }).stdout).deleted;
    prune.sessionStartsToClear = runs;
    pruned = measure();
  }
  const res = {
    events: nEv, jsonlMB: sizeMB, readAggregateMs: { p50: r1(rd.p50), max: r1(rd.max) },
    stopHookMs: { at50k: r1(quant(tStop, 0.5)), fresh: r1(quant(tStop0, 0.5)) },
    staleSessions: nSess, stale, prune, pruned,
  };
  console.log(JSON.stringify(res, null, 1));
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(root2, { recursive: true, force: true });
  return res;
}

(async () => {
  /** @type {Record<string, () => Promise<unknown>>} */
  const modes = { counters, kill, latency, growth };
  if (!modes[MODE]) { console.error('usage: node bench/race.js counters|kill|latency|growth [--code DIR] ...'); process.exit(2); }
  console.log(`# ${MODE} · code=${CODE} · node ${process.version} · ${os.cpus().length} cpus · ${os.platform()}`);
  const res = await modes[MODE]();
  const outFile = opt('out', '');
  if (outFile) fs.writeFileSync(outFile, JSON.stringify({ mode: MODE, code: CODE, node: process.version, at: new Date().toISOString(), res }, null, 2));
})();
