// raid-capture.mjs — dev-only: render a raid replay to a smooth MP4 by stepping the
// page's virtual clock frame by frame over CDP (zero deps; needs Chrome + ffmpeg).
//
//   node scripts/raid-replay.js --out replay.json
//   node scripts/raid-capture.mjs replay.json out.mp4 [--fps 30 --w 1920 --h 1080 --crf 24 --from 0 --png-at 40]
//
// The stage page is a throwaway HTML file in the OS temp dir that loads core/raid.js
// and public/raid.js straight from this checkout (?raid=1&capture=1) — no server.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
if (argv.length < 2) { console.error('usage: node raid-capture.mjs <replay.json> <out.mp4> [--fps --w --h --crf --png-at secs]'); process.exit(2); }
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const [replayPath, outArg] = argv;
const out = path.resolve(outArg);
const FPS = +opt('fps', 30), W = +opt('w', 1920), H = +opt('h', 1080), CRF = opt('crf', '24');
const PNG_AT = opt('png-at', '');
const LANG = opt('lang', 'zh');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'raidcap-'));
const data = JSON.parse(fs.readFileSync(replayPath, 'utf8'));
fs.writeFileSync(path.join(work, 'replay-data.js'), `window.RAID_REPLAY=${JSON.stringify(data)};`);
fs.writeFileSync(path.join(work, 'stage.html'), `<!doctype html><html><head><meta charset="utf-8"><title>raid</title>
<style>html,body{margin:0;background:#0b0820;overflow:hidden}</style></head><body>
<script src="${pathToFileURL(path.join(repo, 'core', 'raid.js')).href}"></script>
<script src="${pathToFileURL(path.join(repo, 'public', 'raid.js')).href}"></script>
<script src="replay-data.js"></script></body></html>`);

const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'raidcap-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run',
  '--hide-scrollbars', '--mute-audio', '--allow-file-access-from-files', `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
let ws, seq = 0;
const pending = new Map();
const send = (method, params = {}, sessionId) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  return new Promise((res, rej) => pending.set(id, { res, rej, method }));
};

async function main() {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch {} }
  if (!port) throw new Error('chrome did not start');
  const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => {
    const msg = JSON.parse(typeof m.data === 'string' ? m.data : m.data.toString());
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(`${p.method}: ${msg.error.message}`)) : p.res(msg.result); }
    else if (msg.method === 'Runtime.exceptionThrown') console.error('[exception]', msg.params.exceptionDetails.exception?.description);
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, s); await send('Runtime.enable', {}, s);
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }, s);
  await send('Page.navigate', { url: `${pathToFileURL(path.join(work, 'stage.html')).href}?raid=1&capture=1&lang=${LANG}` }, s);
  await sleep(1500);
  const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed'); return r.result.value; };
  await ev('SlimeRaid.loadReplay(window.RAID_REPLAY); true');
  const total = Math.round((data.durationMs / 1000) * FPS);
  const frames = path.join(work, 'frames'); fs.mkdirSync(frames);
  const dt = 1000 / FPS;
  for (let n = 0; n < total; n++) {
    await ev(`SlimeRaid.step(${dt}); true`);
    const { data: jpg } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 }, s);
    fs.writeFileSync(path.join(frames, `f${String(n).padStart(5, '0')}.jpg`), Buffer.from(jpg, 'base64'));
    if (PNG_AT && n === Math.round(+PNG_AT * FPS)) {
      const { data: png } = await send('Page.captureScreenshot', { format: 'png' }, s);
      fs.writeFileSync(out.replace(/\.mp4$/i, `-at${PNG_AT}s.png`), Buffer.from(png, 'base64'));
    }
    if (n % (FPS * 5) === 0) console.log(`frame ${n}/${total}`, JSON.stringify(await ev('SlimeRaid.state()')));
  }
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(frames, 'f%05d.jpg'),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', CRF, '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('ffmpeg failed');
  console.log(`wrote ${out} (${total} frames @ ${FPS} fps, ${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
}

main().catch((e) => { console.error('raid-capture:', e.message); process.exitCode = 1; }).finally(async () => {
  try { ws && ws.close(); } catch {}
  try { chrome.kill(); } catch {}
  await sleep(400);
  for (const d of [work, prof]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  process.exit(process.exitCode || 0);
});
