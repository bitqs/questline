'use strict';
/**
 * serve.js — local battle viewer server
 * Serves public/index.html and live session state/events over SSE.
 * Reads game state only; the single write is handleSetLang (a UI preference
 * in config.json — never game state).
 */

/** @typedef {import('node:http').IncomingMessage} IncomingMessage */
/** @typedef {import('node:http').ServerResponse} ServerResponse */

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { readSnapshot, readEvents, eventsPath, newestSessionId, listSessions, ROOT, readProfile } = require('../core/state');
const { readCache } = require('../core/usage');
const { safeWrite, readJson } = require('../core/safe-io');
const locale = require('../core/locale');
const arenaStatus = require('../core/arena-status');
const httpGuard = require('../core/http-guard');

// cap concurrent SSE viewers so a leaked/abusive client can't pile up timers
let sseCount = 0;
const SSE_MAX = 16;

// Pin id: the regex is the whole guard — no slashes/dots, so building
// eventsPath(id) from it can never traverse (same pattern as AUDIO_RE).
const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** @param {string | undefined} reqUrl @returns {string | null} */
function pinnedId(reqUrl) {
  try {
    const v = new URL(reqUrl || '', 'http://localhost').searchParams.get('session');
    return v && SESSION_ID_RE.test(v) ? v : null; // invalid → null → fall back to newest
  } catch { return null; }
}

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const portraitRoutes = require('./portrait-routes');
const PORT = Number(process.env.SLIME_PORT) || 4117;

// ── route handlers ────────────────────────────────────────────────────────────

/** @param {ServerResponse} res */
function handleIndex(res) {
  const file = path.join(PUBLIC_DIR, 'index.html');
  try {
    const body = fs.readFileSync(file);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

/** @param {IncomingMessage} req @param {ServerResponse} res */
function handleState(req, res) {
  try {
    const id = pinnedId(req.url) || newestSessionId();
    const snapshot = id ? readSnapshot(id) : null;
    const usage = readCache();
    const lang = locale.current();
    const prof = readProfile();
    const streak = prof.streak || null;
    const eggCounts = require('../core/eggs').counts(prof);
    let bestiary = null;
    try { bestiary = require('../core/bestiary').summary(); } catch {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ snapshot, usage, lang, streak, eggs: eggCounts, bestiary, harness: 'claude-code' }));
  } catch {
    res.writeHead(500);
    res.end('{}');
  }
}

/**
 * @param {IncomingMessage} req
 * @param {ServerResponse} res
 */
function handleEvents(req, res) {
  if (sseCount >= SSE_MAX) { res.writeHead(503); res.end('too many arena viewers'); return; }
  sseCount++;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write('retry: 3000\n\n');  // tell EventSource to auto-reconnect ~3s after a drop (sleep/wake, proxy timeout)
  res.write(': connected\n\n');

  // Track byte offset for the pinned (or newest) jsonl at connection time
  const pinned = pinnedId(req.url);
  let trackedId = pinned || newestSessionId();
  let byteOffset = 0;
  if (trackedId) {
    try {
      const st = fs.statSync(eventsPath(trackedId));
      byteOffset = st.size;
    } catch { byteOffset = 0; }
  }

  let lastHb = Date.now();

  const pollTimer = setInterval(() => {
    try {
      const now = Date.now();

      // Heartbeat every 15s
      if (now - lastHb >= 15000) {
        res.write(': hb\n\n');
        lastHb = now;
      }

      // Check for a newer session (auto-follow mode only; a pinned viewer stays put)
      if (!pinned) {
        const currentId = newestSessionId();
        if (currentId && currentId !== trackedId) {
          trackedId = currentId;
          byteOffset = 0;
        }
      }

      if (!trackedId) return;

      const filePath = eventsPath(trackedId);
      let stat;
      try { stat = fs.statSync(filePath); } catch { return; }

      if (stat.size <= byteOffset) return;

      // Read new bytes only
      const buf = Buffer.alloc(stat.size - byteOffset);
      const fd = fs.openSync(filePath, 'r');
      try {
        fs.readSync(fd, buf, 0, buf.length, byteOffset);
      } finally {
        fs.closeSync(fd);
      }
      byteOffset = stat.size;

      if (res.writableEnded) { cleanup(); return; }
      const chunk = buf.toString('utf8');
      const lines = chunk.split('\n').filter(Boolean);
      for (const line of lines) {
        res.write(`data: ${line}\n\n`);
      }
    } catch { /* fail-soft: skip tick on any error */ }
  }, 1000);

  let done = false;
  const cleanup = () => {
    if (done) return; // close + error + writableEnded can all fire
    done = true;
    clearInterval(pollTimer);
    sseCount--;
    try { res.end(); } catch { /* already gone */ }
  };

  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('close', cleanup);
}

/** @param {ServerResponse} res */
function handleSessions(res) {
  try {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ sessions: listSessions(), newest: newestSessionId() }));
  } catch { res.writeHead(500); res.end('{}'); }
}

/** 🔮 Token Oracle: forecast for both rate windows + the panel's strings (read-only).
 *  @param {ServerResponse} res */
function handleOracle(res) {
  try {
    const oracle = require('../core/oracle');
    const fc = oracle.forecastAll(readCache(), oracle.readHistory(), Date.now());
    /** @type {Record<string, Record<string, string>>} */
    const i18n = { en: {}, zh: {} };
    for (const l of ['en', 'zh']) {
      const cat = /** @type {Record<string, unknown>} */ (locale.catalog(l));
      for (const k of Object.keys(cat)) if (k.startsWith('oracle.') && !k.startsWith('oracle.r.')) i18n[l][k] = String(cat[k]);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ now: Math.round(Date.now() / 1000), lang: locale.current(), five: fc.five, week: fc.week, i18n }));
  } catch { res.writeHead(500); res.end('{}'); }
}

// ── world map (/world): project dungeon + campaign overworld ──────────────────
/** @param {ServerResponse} res */
function handleWorldPage(res) {
  try {
    const body = fs.readFileSync(path.join(PUBLIC_DIR, 'world.html'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(body);
  } catch { res.writeHead(404); res.end('Not found'); }
}

/** Dungeon payload. The project tree comes from the session snapshot's cwd —
 *  never from request input (only ?session= and ?lang= are read, both validated).
 *  @param {IncomingMessage} req @param {ServerResponse} res */
function handleWorldData(req, res) {
  try {
    const id = pinnedId(req.url) || newestSessionId();
    const snap = id ? readSnapshot(id) : null;
    const data = require('../core/world').build(snap, id ? readEvents(id) : [], readProfile());
    const q = new URL(req.url || '', 'http://localhost').searchParams.get('lang');
    const lang = q === 'en' || q === 'zh' ? q : 'zh'; // stream surfaces default to zh
    /** @type {Record<string, string>} */
    const strings = {};
    for (const [k, v] of Object.entries(locale.catalog('en'))) if (k.startsWith('world.')) strings[k] = String(v);
    for (const [k, v] of Object.entries(locale.catalog(lang))) if (k.startsWith('world.')) strings[k] = String(v);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ...data, session: id, lang, strings }));
  } catch { res.writeHead(500); res.end('{}'); }
}

/** @param {ServerResponse} res */
function handle404(res) {
  res.writeHead(404);
  res.end('Not found');
}

// Exact-match whitelist: no fs paths are derived from user input, so
// traversal is structurally impossible.
const STATIC_WHITELIST = new Set(['/arena.js', '/sequencer.js', '/moves.js', '/minions.js', '/audio.js', '/score.js', '/vendor/pixi.min.js', '/ux.js', '/ux.css', '/oracle.js', '/gear-sheet.js', '/portrait.js', '/world.js', '/stream.js', '/stream.css', '/bestiary.js', '/raid.js']);
// raid: the pure UMD raid engine lives in core/ (shared with the hooks) — one fixed file, no path derivation
const RAID_CORE = path.join(__dirname, '..', 'core', 'raid.js');

// Vendored audio (optional, dropped in later — e.g. ElevenLabs-generated SFX/BGM).
// The regex is the whole guard: a flat filename, fixed extensions, no slashes or
// dots beyond the suffix, so path traversal is structurally impossible.
const AUDIO_RE = /^\/audio\/[a-z0-9_-]+\.(mp3|ogg|wav)$/i;
/** @type {Record<string, string>} */
const AUDIO_TYPES = { mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };
/** @param {string} url @param {ServerResponse} res */
function handleAudio(url, res) {
  try {
    const ext = url.slice(url.lastIndexOf('.') + 1).toLowerCase();
    const body = fs.readFileSync(path.join(PUBLIC_DIR, url));
    res.writeHead(200, { 'Content-Type': AUDIO_TYPES[ext] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

/**
 * @param {string} url
 * @param {ServerResponse} res
 */
function handleStatic(url, res) {
  try {
    const body = fs.readFileSync(path.join(PUBLIC_DIR, url));
    res.writeHead(200, { 'Content-Type': url.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

/**
 * Plain-language arena chrome strings (`arena.ux.*` locale keys) for BOTH
 * languages in one response, so the viewer can switch language live.
 * @param {ServerResponse} res
 */
function handleUiStrings(res) {
  try {
    /** @type {Record<string, Record<string, string>>} */
    const out = {};
    for (const lang of ['en', 'zh']) {
      const cat = locale.catalog(lang);
      out[lang] = {};
      for (const k of Object.keys(cat)) if (k.startsWith('arena.ux.')) out[lang][k.slice(9)] = String(cat[k]);
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(out));
  } catch { res.writeHead(500); res.end('{}'); }
}

/**
 * Set the language preference (the one place the viewer writes: a user UI
 * preference in config.json — NOT game state, and it never affects the real
 * session, so the observer principle holds). 127.0.0.1-only, validated.
 * @param {IncomingMessage} req @param {ServerResponse} res
 */
function handleSetLang(req, res) {
  try {
    const lang = new URL(req.url || '', 'http://localhost').searchParams.get('lang');
    if (lang !== 'en' && lang !== 'zh') { res.writeHead(400); res.end('bad lang'); return; }
    const cfgPath = path.join(ROOT, 'config.json');
    const cfg = /** @type {Record<string, unknown>} */ (readJson(cfgPath, {}) || {});
    cfg.lang = lang;
    safeWrite(cfgPath, JSON.stringify(cfg, null, 2));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, lang }));
  } catch { res.writeHead(500); res.end('{}'); }
}

/** Character sheet from the gear cache (scan runs out-of-process, see core/gear.js).
 *  ?private=1 strips every setup-derived name server-side (stream mode).
 *  @param {IncomingMessage} req @param {ServerResponse} res */
function handleGear(req, res) {
  try {
    const q = new URL(req.url || '', 'http://localhost').searchParams;
    const lang = q.get('lang') || locale.current();
    const body = require('../core/gear').forArena(ROOT, { private: q.get('private') === '1', lang });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  } catch { res.writeHead(500); res.end('{}'); }
}

// ── server factory ────────────────────────────────────────────────────────────

function createServer() {
  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    // sec: Host allowlist (DNS rebinding), same-origin POST (CSRF), fetch-metadata + security headers
    if (!httpGuard.check(req, res, url)) return;
    if (req.method === 'GET' && url === '/') {
      handleIndex(res);
    } else if (req.method === 'GET' && url === '/state') {
      handleState(req, res);
    } else if (req.method === 'GET' && url === '/ui-strings') {
      handleUiStrings(res);
    } else if (req.method === 'GET' && url === '/oracle') {
      handleOracle(res);
    } else if (req.method === 'GET' && url === '/sessions') {
      handleSessions(res);
    } else if (req.method === 'GET' && url === '/events') {
      handleEvents(req, res);
    } else if (req.method === 'GET' && url === '/gear') {
      handleGear(req, res);
    } else if (req.method === 'GET' && url === '/world') {
      handleWorldPage(res);
    } else if (req.method === 'GET' && url === '/world-data') {
      handleWorldData(req, res);
    } else if (req.method === 'POST' && url === '/set-lang') {
      handleSetLang(req, res);
    } else if (req.method === 'GET' && STATIC_WHITELIST.has(url)) {
      handleStatic(url, res);
    } else if (req.method === 'GET' && url === '/raid-core.js') {
      handleStatic(path.relative(PUBLIC_DIR, RAID_CORE), res);
    } else if (req.method === 'GET' && AUDIO_RE.test(url)) {
      handleAudio(url, res);
    } else if ((req.method === 'GET' || req.method === 'HEAD') && portraitRoutes.match(url)) {
      portraitRoutes.handle(url, res); // boss portraits + /gallery (scripts/portrait-routes.js)
    } else {
      handle404(res);
    }
  });
  return server;
}

module.exports = { createServer };

if (require.main === module) {
  const srv = createServer();

  srv.on('error', (/** @type {NodeJS.ErrnoException} */ err) => {
    // Port busy: if a live arena already owns it, point at it and leave quietly
    // instead of crashing with a raw stack trace.
    if (err.code === 'EADDRINUSE') {
      const live = arenaStatus.readLive();
      const port = live ? live.port : PORT;
      console.log(`Slime Arena already running: http://127.0.0.1:${port}`);
      process.exit(0);
    }
    console.error(err.message);
    process.exit(1);
  });

  srv.listen(PORT, '127.0.0.1', () => {
    arenaStatus.writeMarker(PORT);
    console.log(`Slime Arena: http://127.0.0.1:${PORT}`);
  });

  const shutdown = () => { arenaStatus.clearMarker(); process.exit(0); };
  // retire once this plugin version is orphaned/deleted by an update (core/arena-watchdog.js)
  require('../core/arena-watchdog').watch(path.join(__dirname, '..'), shutdown, Number(process.env.SLIME_WATCHDOG_MS) || 15000);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', () => arenaStatus.clearMarker());
}
