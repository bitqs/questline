#!/usr/bin/env node
// Detached boss-portrait painter (opt-in: config.json `portraits`). Hooks can't
// wait (2s cap) — hook-prompt spawns this out-of-band, exactly like namer.js.
// It asks a LOCAL image model (ComfyUI + Z-Image Turbo) for a trading-card
// portrait and caches it at SLIME_ROOT/art/<key>.png + <key>.json. Any failure
// leaves a short-lived .fail marker; the arena keeps its procedural card.
// No shell, no LLM, loopback-only by default (see core/portrait.readConfig).
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const portrait = require('../core/portrait');
const { safeWrite } = require('../core/safe-io');

/** @param {string} method @param {string} url @param {unknown} [body] @param {number} [timeout]
 *  @returns {Promise<{ status: number, body: Buffer }>} */
function request(method, url, body, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, {
      method, timeout,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, (res) => {
      /** @type {Buffer[]} */
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Paint one boss. Resolves to the PNG path, or null on any failure.
 *  @param {string} name @param {{ deadlineMs?: number, log?: (s: string) => void }} [opts]
 *  @returns {Promise<string | null>} */
async function paint(name, opts = {}) {
  const cfg = portrait.readConfig();
  if (!cfg || !name) return null;
  const spec = portrait.specFor(name);
  const png = portrait.artPath(spec.key, 'png');
  const lock = portrait.artPath(spec.key, 'lock');
  const fail = portrait.artPath(spec.key, 'fail');
  const log = opts.log || (() => {});
  try { fs.mkdirSync(portrait.artDir(), { recursive: true }); } catch {}
  if (fs.existsSync(png)) return png;
  // single painter per boss: exclusive create; a stale lock (>5 min) is taken over
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); }
  catch {
    try { if (Date.now() - fs.statSync(lock).mtimeMs < 5 * 60 * 1000) return null; fs.writeFileSync(lock, String(process.pid)); }
    catch { return null; }
  }
  const t0 = Date.now();
  try {
    const q = await request('POST', `${cfg.url}/prompt`, { prompt: portrait.comfyGraph(spec, cfg), client_id: 'slime-portrait' });
    const id = q.status === 200 ? JSON.parse(q.body.toString()).prompt_id : null;
    if (!id) throw new Error(`queue failed (${q.status})`);
    log(`queued ${spec.key} ${spec.species}/${spec.epithet}`);
    const deadline = t0 + (opts.deadlineMs || 240000); // first model load can take ~30 s; a queue ahead of us more
    /** @type {{ filename: string, subfolder?: string, type?: string } | null} */
    let img = null;
    while (!img && Date.now() < deadline) {
      await sleep(1500);
      const h = await request('GET', `${cfg.url}/history/${encodeURIComponent(id)}`);
      if (h.status !== 200) continue;
      const entry = JSON.parse(h.body.toString())[id];
      if (!entry || !entry.status || entry.status.completed == null) continue;
      if (entry.status.status_str === 'error') throw new Error('model error');
      for (const o of Object.values(entry.outputs || {})) {
        const ims = /** @type {{ images?: Array<{ filename: string, subfolder?: string, type?: string }> }} */ (o).images;
        if (ims && ims[0]) { img = ims[0]; break; }
      }
      if (!img) throw new Error('no image output');
    }
    if (!img) throw new Error('deadline');
    const qs = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder || '', type: img.type || 'temp' });
    const v = await request('GET', `${cfg.url}/view?${qs}`, undefined, 30000);
    const isPng = v.body.length > 1000 && v.body.readUInt32BE(0) === 0x89504e47;
    if (v.status !== 200 || !isPng) throw new Error('bad image');
    // safeWrite hands content straight to fs.writeFileSync, which takes a Buffer as-is
    if (!safeWrite(png, /** @type {string} */ (/** @type {unknown} */ (v.body)))) throw new Error('write failed');
    safeWrite(portrait.artPath(spec.key, 'json'), JSON.stringify({
      name: spec.name, species: spec.species, epithet: spec.epithet, seed: spec.seed,
      provider: cfg.provider, model: 'z-image-turbo', created: Date.now(), ms: Date.now() - t0,
    }));
    try { fs.unlinkSync(fail); } catch {}
    log(`painted ${spec.key} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return png;
  } catch (e) {
    log(`failed ${spec.key}: ${e instanceof Error ? e.message : e}`);
    safeWrite(fail, String(Date.now()));
    return null;
  } finally {
    try { fs.unlinkSync(lock); } catch {}
  }
}

module.exports = { paint, request };

if (require.main === module) {
  // usage: node scripts/portrait.js "<boss name>" [more names…]   (--verbose logs to stderr)
  const args = process.argv.slice(2);
  const verbose = args.includes('--verbose');
  const names = args.filter((a) => a !== '--verbose');
  (async () => {
    for (const n of names) {
      try { await paint(n, { log: verbose ? (s) => process.stderr.write(s + '\n') : undefined }); } catch {}
    }
  })().finally(() => process.exit(0));
}
