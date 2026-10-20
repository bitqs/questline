// rec.mjs — record the arena during the scripted fight + render the adaptive score offline
// from the events the page actually received (so audio and picture share one clock).
//   node rec.mjs render  <outdir>            offline render from the FIGHT script only (fast check)
//   node rec.mjs record  <outdir>            serve + feed + screencast 61 s + offline render
// Env: WT (worktree), PORT
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const [mode, outDir] = process.argv.slice(2);
const WT = process.env.WT || 'D:/Projects/slime-lab/wt/score';
const PORT = +(process.env.PORT || 4139);
const W = 1280, H = 720, DUR = 60;
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(outDir, { recursive: true });
const require = createRequire(import.meta.url);
const { FIGHT } = require(path.join(WT, 'scripts/demo-feed-score.js'));

const ROOT = path.join(os.tmpdir(), 'slime-score');
fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(path.join(ROOT, 'sessions'), { recursive: true });
const ENV = { ...process.env, SLIME_ROOT: ROOT, SLIME_PORT: String(PORT), HOME: ROOT, USERPROFILE: ROOT, CLAUDE_CONFIG_DIR: ROOT };
// pre-seed the session so the idle phase shows the boss (the feed rewrites the same snapshot at t0)
fs.writeFileSync(path.join(ROOT, 'sessions/score-demo.json'), JSON.stringify({ sessionId: 'score-demo', turn: 1, combo: 0, kills: 0, dmg: 0, summons: 0, inTurn: true,
  boss: { name: '空指针巨龙', hp: 100 }, est: 240000, todos: [{ content: 'fix', status: 'in_progress', label: 'mob 1', activeForm: 'Fixing', form: 0 }, { content: 'tests', status: 'pending', label: 'mob 2', activeForm: '', form: 1 }], updated: Date.now() }));
fs.writeFileSync(path.join(ROOT, 'sessions/score-demo.jsonl'), '');
fs.writeFileSync(path.join(ROOT, 'usage.json'), JSON.stringify({ fiveHour: { used: 35, resetsAt: Math.floor(Date.now() / 1000) + 7200 }, contextPct: 45, model: 'Opus', t: Date.now() }));

const kids = [];
const server = spawn(process.execPath, [path.join(WT, 'scripts/serve.js')], { env: ENV, stdio: 'ignore' });
kids.push(server);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', '--no-default-browser-check',
  '--hide-scrollbars', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
kids.push(chrome);

let ws, seq = 0; const pending = new Map(); const listeners = [];
const send = (method, params = {}, sessionId) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); return new Promise((res, rej) => pending.set(id, { res, rej, method })); };
async function evaluate(s, expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s);
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}

async function main() {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch {} }
  const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => {
    const msg = JSON.parse(typeof m.data === 'string' ? m.data : m.data.toString());
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(`${p.method}: ${msg.error.message}`)) : p.res(msg.result); }
    else if (msg.method === 'Runtime.exceptionThrown') console.error('[page exception]', msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') console.error('[console.error]', msg.params.args.map((a) => a.value ?? a.description).join(' '));
    else listeners.forEach((fn) => fn(msg));
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, s); await send('Runtime.enable', {}, s);
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }, s);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('slimeLang','zh')}catch(e){}" }, s);
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/state`); break; } catch { await sleep(100); } }
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }, s);
  await sleep(4000);

  let timeline;
  if (mode === 'render') {
    timeline = [];
    for (const b of FIGHT) {
      if (b.d) timeline.push({ t: b.t, d: b.d });
      if (b.hp != null) timeline.push({ t: b.t + 2.5, d: { kind: 'boss_pct', pct: b.hp } });
    }
  } else {
    await evaluate(s, `(() => { window.__log = []; SlimeArena.on((d) => __log.push({ t: Date.now(), d }));
      let last; setInterval(() => { const p = SlimeArena.stats.bossPct; if (p !== last) { last = p; __log.push({ t: Date.now(), d: { kind: 'boss_pct', pct: p } }); } }, 40); return true; })()`);
    const frames = []; const fdir = path.join(outDir, 'frames'); fs.rmSync(fdir, { recursive: true, force: true }); fs.mkdirSync(fdir);
    listeners.push((msg) => {
      if (msg.method !== 'Page.screencastFrame') return;
      const { data, metadata, sessionId: fsid } = msg.params;
      const f = path.join(fdir, `f${String(frames.length).padStart(5, '0')}.jpg`);
      fs.writeFileSync(f, Buffer.from(data, 'base64'));
      frames.push({ f, ts: metadata.timestamp * 1000 });
      send('Page.screencastFrameAck', { sessionId: fsid }, s).catch(() => {});
    });
    await send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: W, maxHeight: H, everyNthFrame: 1 }, s);
    await sleep(300);
    const t0 = Date.now();
    kids.push(spawn(process.execPath, [path.join(WT, 'scripts/demo-feed-score.js')], { env: ENV, stdio: 'ignore' }));
    await sleep((DUR + 0.6) * 1000);
    await send('Page.stopScreencast', {}, s);
    const log = await evaluate(s, 'JSON.stringify(__log)');
    timeline = JSON.parse(log).map((e) => ({ t: (e.t - t0) / 1000, d: e.d })).filter((e) => e.t >= -1);
    fs.writeFileSync(path.join(outDir, 'frames.json'), JSON.stringify({ t0, frames }));
    console.log(`frames: ${frames.length} (${(frames.length / DUR).toFixed(1)} fps)`);
  }
  fs.writeFileSync(path.join(outDir, 'timeline.json'), JSON.stringify(timeline, null, 1));
  for (const stem of (process.env.STEMS || 'mix').split(',')) {
    const t1 = Date.now();
    await evaluate(s, `SlimeScore.renderOffline({ timeline: ${JSON.stringify(timeline.map((e) => ({ t: Math.max(0, e.t), d: e.d })))}, duration: ${DUR}, stem: '${stem}', calm: ${process.env.CALM === '1'} }).then((r) => { window.__r = r; return r.wav.length; })`);
    const len = await evaluate(s, '__r.wav.length');
    let b64 = '';
    for (let i = 0; i < len; i += 4e6) b64 += await evaluate(s, `__r.wav.slice(${i}, ${i + 4e6})`);
    fs.writeFileSync(path.join(outDir, `score-${stem}.wav`), Buffer.from(b64, 'base64'));
    const meta = await evaluate(s, 'JSON.stringify({ peak: __r.peak, log: __r.log })');
    fs.writeFileSync(path.join(outDir, `score-${stem}.json`), meta);
    console.log(`rendered ${stem} in ${((Date.now() - t1) / 1000).toFixed(1)} s, peak ${JSON.parse(meta).peak.toFixed(3)}`);
  }
}

main().catch((e) => { console.error('rec.mjs:', e.message); process.exitCode = 1; }).finally(async () => {
  try { ws && ws.close(); } catch {}
  for (const k of kids) { try { k.kill(); } catch {} }
  await sleep(400);
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
  process.exit(process.exitCode || 0);
});
