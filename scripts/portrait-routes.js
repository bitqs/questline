'use strict';
// serve.js routes for boss portraits — read-only, like the rest of serve.js.
//   GET /gallery          → public/gallery.html (fixed path)
//   GET /art/index.json   → { enabled, items } this week's painted bosses
//   GET|HEAD /art/<8 hex>.png → SLIME_ROOT/art/<key>.png
// The ART_RE regex is the whole guard: 8 hex chars + fixed suffix, so the fs
// path can never traverse (same pattern as AUDIO_RE / SESSION_ID_RE).
/** @typedef {import('node:http').ServerResponse} ServerResponse */
const fs = require('node:fs');
const path = require('node:path');
const portrait = require('../core/portrait');
const { readProfile } = require('../core/state');

const ART_RE = /^\/art\/([0-9a-f]{8})\.png$/;
const GALLERY_FILE = path.join(__dirname, '..', 'public', 'gallery.html');

/** @param {string} url @returns {boolean} */
function match(url) {
  return url === '/gallery' || url === '/art/index.json' || ART_RE.test(url);
}

/** @param {ServerResponse} res @param {number} code @param {string} type @param {string | Buffer} body */
function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

/** @param {string} url @param {ServerResponse} res */
function handle(url, res) {
  try {
    if (url === '/gallery') return send(res, 200, 'text/html; charset=utf-8', fs.readFileSync(GALLERY_FILE));
    if (url === '/art/index.json') {
      /** @type {Set<string>} */
      const down = new Set();
      try { for (const m of readProfile().milestones || []) if (m && typeof m.boss === 'string') down.add(m.boss); } catch {}
      const items = portrait.gallery().map((it) => ({
        key: it.key, name: it.name, species: it.species, created: it.created, defeated: down.has(it.name),
      }));
      return send(res, 200, 'application/json', JSON.stringify({ enabled: !!portrait.readConfig(), items }));
    }
    const m = ART_RE.exec(url);
    if (m) return send(res, 200, 'image/png', fs.readFileSync(portrait.artPath(m[1], 'png')));
  } catch {}
  send(res, 404, 'text/plain', 'Not found');
}

module.exports = { match, handle, ART_RE };
