#!/usr/bin/env node
'use strict';
/* /slime:replay — render a session's event stream into a 9:16 highlight video.
     node scripts/replay.js [sessionId|path.jsonl] [--out file.mp4] [--cover file.png]
        [--lang zh|en] [--no-cost] [--private] [--no-music] [--calm] [--fps 30] [--preview file.html]
   Read-only consumer: reads SLIME_ROOT/sessions/<id>.jsonl (+ usage.json), never
   writes game state. Needs Chrome (CHROME env or the usual install paths) and
   ffmpeg on PATH; both are optional extras, not runtime deps of the plugin.
   The page (public/replay.html) draws on a virtual clock: every frame is
   seeked + read straight from the canvas, so output is a smooth 30 fps no
   matter how fast this machine captures. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const state = require('../core/state');
const locale = require('../core/locale');
const replay = require('../core/replay');

const argv = process.argv.slice(2);
/** @param {string} k */
const flag = (k) => argv.includes('--' + k);
/** @param {string} k @param {string} [d] @returns {string} */
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] ? argv[i + 1] : (d || ''); };
const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && !['--no-cost', '--private', '--no-music', '--calm'].includes(argv[i - 1])));
const LANG = opt('lang', locale.current()) || 'en';
const FPS = Math.max(1, Math.min(60, Number(opt('fps', '30')) || 30));

/** newest session jsonl in SLIME_ROOT/sessions */
/** @param {string} [arg] @returns {string | null} */
function findSession(arg) {
  if (arg && fs.existsSync(arg) && arg.endsWith('.jsonl')) return arg;
  const dir = path.join(state.ROOT, 'sessions');
  if (arg) { const p = path.join(dir, `${path.basename(arg)}.jsonl`); if (fs.existsSync(p)) return p; }
  let best = null, bestM = -1;
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.jsonl')) continue;
    const m = fs.statSync(path.join(dir, f)).mtimeMs;
    if (m > bestM) { bestM = m; best = path.join(dir, f); }
  }
  return best;
}

/** Everything the page needs, computed here so the page only draws. */
/** @param {string} evPath */
function buildData(evPath) {
  const events = replay.parseJsonl(fs.readFileSync(evPath, 'utf8'));
  let usage = null;
  try { usage = JSON.parse(fs.readFileSync(path.join(state.ROOT, 'usage.json'), 'utf8')); } catch {}
  const s = replay.summarize(events, { usage });
  const p = replay.plan(s);
  const sched = replay.schedule(s, p);
  const cat = { ...locale.catalog('en'), ...locale.catalog(LANG) };
  /** @type {Record<string, string>} */
  const strings = {};
  for (const [k, v] of Object.entries(cat)) if (k.startsWith('replay.') && typeof v === 'string') strings[k] = v;
  const c = replay.claim(s);
  const claim = { pre: locale.fmt(strings[`${c.key}.pre`] || '', c.vars), big: c.big, post: locale.fmt(strings[`${c.key}.post`] || '', c.vars) };
  /** @type {string[]} */
  let badges = [];
  try {
    const defs = /** @type {Array<{ id: string, nameKey: string }>} */ (JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'badges.json'), 'utf8')));
    badges = s.badges.map((id) => { const d = defs.find((x) => x.id === id); return d ? locale.t(d.nameKey, LANG) : ''; }).filter(Boolean);
  } catch {}
  const priv = flag('private');
  return {
    summary: s, plan: p, schedule: sched, claim, strings,
    badgeNames: badges,
    levelText: s.levelUp.replace(/^[^\p{L}\p{N}]+/u, '').trim(),
    linesText: replay.fmtInt(s.lines),
    tokensText: replay.fmtTokens(s.tokens, LANG),
    costText: priv || flag('no-cost') || s.cost == null ? '' : `$${s.cost.toFixed(2)}`,
    private: priv, calm: flag('calm'),
  };
}

function findChrome() {
  const c = [process.env.CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return c.find((p) => p && fs.existsSync(p)) || null;
}
/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Minimal CDP session over Node's global WebSocket (Node ≥ 22). */
/** @param {string} chromePath @param {string} url */
async function openPage(chromePath, url) {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-replay-'));
  const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run',
    '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--allow-file-access-from-files', '--window-size=1080,1920', 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 150 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch {} }
  if (!port) throw new Error('Chrome did not start');
  const ver = /** @type {{ webSocketDebuggerUrl: string }} */ (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json());
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0; const pending = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(typeof m.data === 'string' ? m.data : m.data.toString());
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result); }
  };
  /** @param {string} method @param {Record<string, unknown>} [params] @param {string} [sessionId] @returns {Promise<any>} */
  const send = (method, params = {}, sessionId) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); return new Promise((res, rej) => pending.set(id, { res, rej })); };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Page.navigate', { url }, sessionId);
  /** @param {string} expression */
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  for (let i = 0; i < 100; i++) { await sleep(100); try { if (await evaluate('typeof window.__load === "function"')) break; } catch {} }
  const close = async () => { try { ws.close(); } catch {} try { chrome.kill(); } catch {} await sleep(300); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} };
  return { evaluate, close };
}

async function main() {
  const evPath = findSession(positional[0]);
  if (!evPath) { console.error('replay: no session found under ' + path.join(state.ROOT, 'sessions')); process.exitCode = 1; return; }
  const data = buildData(evPath);
  const sid = path.basename(evPath, '.jsonl');
  const out = path.resolve(opt('out', `slime-replay-${sid}.mp4`));
  const cover = path.resolve(opt('cover', out.replace(/\.mp4$/i, '') + '-cover.png'));
  const pageUrl = 'file:///' + path.join(__dirname, '..', 'public', 'replay.html').replace(/\\/g, '/') + '?capture=1';

  if (opt('preview')) {               // standalone HTML with the data baked in (show it on stream)
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'replay.html'), 'utf8')
      .replace('<script src="minions.js"></script>', `<script>${fs.readFileSync(path.join(__dirname, '..', 'public', 'minions.js'), 'utf8')}</script>`)
      .replace('<script src="replay.js"></script>', `<script>window.__REPLAY_DATA=${JSON.stringify(data).replace(/</g, '\\u003c')};</script><script>${fs.readFileSync(path.join(__dirname, '..', 'public', 'replay.js'), 'utf8')}</script>`);
    fs.writeFileSync(path.resolve(opt('preview')), html);
    console.log('preview: ' + path.resolve(opt('preview')));
    if (!opt('out')) return;
  }

  const chromePath = findChrome();
  if (!chromePath) { console.error('replay: Chrome not found (set CHROME=/path/to/chrome)'); process.exitCode = 1; return; }
  if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) { console.error('replay: ffmpeg not found on PATH'); process.exitCode = 1; return; }

  const page = await openPage(chromePath, pageUrl);
  try {
    const { duration } = await page.evaluate(`window.__load(${JSON.stringify(data)})`);
    if (opt('stills')) {              // --stills dir --at 0,3,8 : PNG frames for checking layouts
      const dir = path.resolve(opt('stills')); fs.mkdirSync(dir, { recursive: true });
      for (const at of String(opt('at', '0.5,3.5,7,13,20,25,28.5,32,38')).split(',').map(Number)) {
        const png = await page.evaluate(`window.__png(${at})`);
        fs.writeFileSync(path.join(dir, `still-${String(at).replace('.', '_')}.png`), Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'));
      }
      console.log('stills: ' + dir);
      return;
    }
    const frames = Math.round(duration * FPS);
    const tmpVideo = out + '.video.mp4';
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-maxrate', '5M', '-bufsize', '10M', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmpVideo],
    { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((r) => ff.on('close', r));
    const t0 = Date.now();
    for (let i = 0; i < frames; i++) {
      const url = await page.evaluate(`window.__frame(${(i / FPS).toFixed(5)}, 0.94)`);
      const buf = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
      if (i % 150 === 0) process.stdout.write(`  frame ${i}/${frames}\r`);
    }
    ff.stdin.end();
    if ((await done) !== 0) throw new Error('ffmpeg encode failed');
    // cover: the hook frame once the number has settled — the claim is the thumbnail
    const png = await page.evaluate('window.__png(0.9)');
    fs.mkdirSync(path.dirname(cover), { recursive: true });
    fs.writeFileSync(cover, Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'));
    // music bed, cut to the same plan, mixed to −14 LUFS
    if (!flag('no-music')) {
      const wav = out + '.bed.wav';
      fs.writeFileSync(wav, require('./replay-audio').render(data.plan, data.schedule));
      const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmpVideo, '-i', wav, '-filter:a', 'loudnorm=I=-14:TP=-1.5:LRA=9',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-shortest', '-movflags', '+faststart', out], { stdio: 'inherit' });
      fs.rmSync(wav, { force: true });
      if (r.status !== 0) throw new Error('ffmpeg mux failed');
      fs.rmSync(tmpVideo, { force: true });
    } else fs.renameSync(tmpVideo, out);
    const mb = (fs.statSync(out).size / 1048576).toFixed(1);
    console.log(`replay: ${out}  (${duration.toFixed(1)} s, ${frames} frames @${FPS}, ${mb} MB, rendered in ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    console.log(`cover:  ${cover}`);
  } finally { await page.close(); }
}

module.exports = { buildData, findSession };
if (require.main === module) main().catch((e) => { console.error('replay:', e.message); process.exitCode = 1; });
