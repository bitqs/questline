'use strict';
// http-guard — request gate + security headers for the local arena server.
//
// serve.js binds 127.0.0.1, but a web page can still reach it:
//  • DNS rebinding — evil.example re-resolves to 127.0.0.1, so the page's own
//    origin "becomes" the arena and can read /state, /sessions, /events (cwd,
//    todo text, boss names, cost). Defence: the Host header must name loopback.
//  • CSRF — any page can fire a no-cors POST /set-lang (a simple request, no
//    preflight). Defence: POST needs a same-origin Origin / Sec-Fetch-Site.
//  • Cross-site probing of the JSON/SSE routes. Defence: fetch-metadata policy —
//    cross-site / same-site requests may only NAVIGATE to "/".
// OBS browser sources, the terminal [HUD] link and bookmarks load the arena as a
// top-level navigation (Sec-Fetch-Site: none) and its own requests are
// same-origin, so none of this touches them. The port is deliberately NOT
// pinned: rebinding can only forge the hostname, and VS Code / ssh port
// forwarding legitimately changes the port the browser sees.

/** @typedef {import('node:http').IncomingMessage} IncomingMessage */
/** @typedef {import('node:http').ServerResponse} ServerResponse */

const DEFAULT_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Lowercased allowlist: loopback names + SLIME_ALLOWED_HOSTS (comma list).
 *  @returns {Set<string>} */
function allowedHosts() {
  const extra = String(process.env.SLIME_ALLOWED_HOSTS || '')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return new Set([...DEFAULT_HOSTS, ...extra]);
}

// host[:port] where host is a DNS name, IPv4 or bracketed IPv6 — nothing else
// (no userinfo "@", no path, no spaces), so parsing can't be confused.
const HOST_RE = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/i;

/** @param {string | undefined} host @returns {string | null} lowercased hostname or null */
function hostnameOf(host) {
  const m = HOST_RE.exec(String(host || '').trim());
  if (!m) return null;
  if (m[2] !== undefined && Number(m[2]) > 65535) return null;
  return m[1].toLowerCase().replace(/\.$/, ''); // "localhost." is localhost
}

/** @param {string | undefined} host @returns {boolean} */
function isAllowedHost(host) {
  const name = hostnameOf(host);
  return !!name && allowedHosts().has(name);
}

/** Origin header names the same host:port the request was sent to.
 *  @param {string | undefined} origin @param {string | undefined} host @returns {boolean} */
function sameOrigin(origin, host) {
  try {
    const o = new URL(String(origin));
    return o.protocol === 'http:' && o.host.toLowerCase() === String(host || '').toLowerCase();
  } catch { return false; }
}

// Page CSP. 'unsafe-eval': vendored PixiJS compiles shader-uniform setters with
// new Function. 'unsafe-inline': index.html carries small inline boot scripts
// and styles (hashes would break on every merge). The real wins are
// connect-src/img-src 'self' (no exfil beacons), object-src/base-uri/form-action
// lock-down, and frame-ancestors (local dashboards / OBS docks may frame the
// arena; arbitrary websites may not — OBS browser sources are top-level loads).
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self' http://localhost:* http://127.0.0.1:* http://[::1]:*",
].join('; ');

/** Headers every response gets (page-only ones when path is "/").
 *  @param {string} path @returns {Record<string, string>} */
function securityHeaders(path) {
  /** @type {Record<string, string>} */
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  if (path === '/') h['Content-Security-Policy'] = CSP;
  if (path === '/state' || path === '/sessions') h['Cache-Control'] = 'no-store';
  return h;
}

/**
 * Decide whether a request may proceed. Pure — no IO.
 * @param {{ method?: string, headers: Record<string, string | string[] | undefined> }} req
 * @param {string} path URL path without query
 * @returns {{ ok: true } | { ok: false, status: number, reason: string }}
 */
function verdict(req, path) {
  const hdr = (/** @type {string} */ k) => {
    const v = req.headers[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const host = hdr('host');
  if (!isAllowedHost(host)) return { ok: false, status: 403, reason: 'forbidden host' };
  const site = hdr('sec-fetch-site');
  const mode = hdr('sec-fetch-mode');
  const method = String(req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    // state-changing: same-origin browser request or a non-browser client only
    const origin = hdr('origin');
    if (origin !== undefined && !sameOrigin(origin, host)) return { ok: false, status: 403, reason: 'cross-origin write' };
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return { ok: false, status: 403, reason: 'cross-site write' };
    return { ok: true };
  }
  if (site === 'cross-site' || site === 'same-site') {
    // other sites may link to (or frame) the arena page, nothing else
    if (!(path === '/' && mode === 'navigate')) return { ok: false, status: 403, reason: 'cross-site read' };
  }
  return { ok: true };
}

/**
 * Gate + headers for serve.js. Returns false after answering a rejected request.
 * @param {IncomingMessage} req @param {ServerResponse} res @param {string} path
 * @returns {boolean}
 */
function check(req, res, path) {
  try {
    for (const [k, v] of Object.entries(securityHeaders(path))) res.setHeader(k, v);
    const v = verdict(req, path);
    if (v.ok) return true;
    res.writeHead(v.status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Slime arena: ${v.reason}\n`);
    return false;
  } catch {
    try { res.writeHead(403); res.end(); } catch { /* socket gone */ }
    return false;
  }
}

module.exports = { check, verdict, isAllowedHost, hostnameOf, sameOrigin, securityHeaders, CSP };
