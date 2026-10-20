'use strict';
// oracle — "Token 预言家": burn-rate forecast for the official 5h / 7-day
// rate windows that Claude Code hands the statusline (rate_limits).
//
// Data flow (observer principle): the ONLY writer of the history ring is the
// statusline consumer (scripts/statusline.js → record()). Hooks never write it;
// sage/hud/serve only read. The ring is a separate file (usage-history.json)
// so usage.json keeps its shape.
//
// Sample = [t, fiveUsed, fiveResetsAt, weekUsed, weekResetsAt] (epoch seconds, %).
// Bounded "decimating ring": full resolution for the last FINE_S, older samples
// are thinned 2:1 whenever the ring overflows → recent detail + a whole week.

const path = require('node:path');
const state = require('./state');
const { safeWrite, readJson } = require('./safe-io');

/** @typedef {[number, number | null, number | null, number | null, number | null]} Sample */
/** @typedef {import('./types').UsageCache} UsageCache */
/** @typedef {import('./types').StatuslineStdin} StatuslineStdin */
/**
 * @typedef {Object} Forecast
 * @property {'five'|'week'} kind
 * @property {number} used          current used %
 * @property {number} resetsAt      epoch s
 * @property {number} start         window start, epoch s
 * @property {number} now           epoch s
 * @property {number | null} perH   burn rate, % per hour (null = not enough data)
 * @property {'recent'|'average'|'none'} basis
 * @property {number | null} avgPerH average since window start, %/h
 * @property {number | null} eta    epoch s when used hits 100 % (null = never at this pace)
 * @property {boolean} runsOut      eta lands before the reset
 * @property {number} earlyBy       seconds between eta and reset (0 unless runsOut)
 * @property {number | null} atReset projected used % at reset (may exceed 100)
 * @property {number} budgetPerH    % per hour that lands exactly on 100 % at reset
 * @property {Array<[number, number]>} points [t, used] history inside this window
 * @property {{ perH: number, eta: number | null, runsOut: boolean, earlyBy: number } | null} sprint
 *           weekly only: the last-hour pace (parallel-agent bursts), when it differs
 */

const FILE = 'usage-history.json';
const MAX = 600;              // ring cap (~24 KB on disk)
const MIN_GAP_S = 60;         // never sample more than once a minute…
const IDLE_GAP_S = 600;       // …but at least every 10 min while the statusline runs
const FINE_S = 6 * 3600;      // keep full resolution for the last 6 h

/** @type {Record<'five'|'week', { len: number, u: 1|3, r: 2|4, look: number, minSpan: number, tol: number }>} */
const WIN = {
  five: { len: 5 * 3600, u: 1, r: 2, look: 3600, minSpan: 600, tol: 1800 },
  week: { len: 7 * 86400, u: 3, r: 4, look: 86400, minSpan: 3 * 3600, tol: 6 * 3600 },
};

/** @param {string} [root] @returns {string} */
const historyPath = (root) => path.join(root || state.ROOT, FILE);

/** @param {unknown} v @returns {number | null} */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Tolerant read: anything malformed is dropped, never thrown.
 *  @param {string} [root] @returns {Sample[]} */
function readHistory(root) {
  const raw = /** @type {{ s?: unknown } | null} */ (readJson(historyPath(root), /** @type {unknown} */ (null)));
  const arr = raw && Array.isArray(raw.s) ? raw.s : [];
  /** @type {Sample[]} */
  const out = [];
  for (const s of arr) {
    if (!Array.isArray(s) || num(s[0]) == null) continue;
    out.push([/** @type {number} */ (num(s[0])), num(s[1]), num(s[2]), num(s[3]), num(s[4])]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

/** @param {Sample | undefined} last @param {Sample} s @returns {boolean} */
function shouldSample(last, s) {
  if (!last) return true;
  const dt = s[0] - last[0];
  if (dt < 5) return false;
  // window rollover (new resets_at) is always worth a point
  if (s[2] !== last[2] || s[4] !== last[4]) return true;
  if (dt < MIN_GAP_S) return false;
  const moved = Math.abs((s[1] ?? 0) - (last[1] ?? 0)) >= 0.5 || Math.abs((s[3] ?? 0) - (last[3] ?? 0)) >= 0.5;
  return moved || dt >= IDLE_GAP_S;
}

/** Bound the ring: thin samples older than FINE_S 2:1, then drop the oldest.
 *  @param {Sample[]} ring @param {number} nowS @param {number} [max] @returns {Sample[]} */
function thin(ring, nowS, max = MAX) {
  let r = ring.slice();
  let guard = 0;
  while (r.length > max && guard++ < 20) {
    const cut = nowS - FINE_S;
    const old = r.filter((s) => s[0] < cut);
    const recent = r.filter((s) => s[0] >= cut);
    if (old.length < 3) break;
    // keep first + last old sample, every other one in between
    const kept = old.filter((_, i) => i === 0 || i === old.length - 1 || i % 2 === 0);
    if (kept.length === old.length) break;
    r = kept.concat(recent);
  }
  if (r.length > max) r = r.slice(r.length - max);
  return r;
}

/** @type {Sample[] | null} */
let memo = null;

/**
 * Statusline-side recorder. Cheap: one small read, a write at most once a minute.
 * @param {StatuslineStdin | null | undefined} stdin
 * @param {number} [nowMs]
 * @param {string} [root]
 * @returns {Sample[] | null}
 */
function record(stdin, nowMs = Date.now(), root) {
  const rl = stdin && stdin.rate_limits;
  if (!rl || (!rl.five_hour && !rl.seven_day)) return null;
  const f = rl.five_hour || null, w = rl.seven_day || null;
  /** @type {Sample} */
  const s = [Math.round(nowMs / 1000),
    f ? num(f.used_percentage) : null, f ? num(f.resets_at) : null,
    w ? num(w.used_percentage) : null, w ? num(w.resets_at) : null];
  const ring = readHistory(root);
  memo = ring;
  if (!shouldSample(ring[ring.length - 1], s)) return ring;
  const next = thin(ring.concat([s]), s[0]);
  state.ensureDirs();
  safeWrite(historyPath(root), JSON.stringify({ v: 1, s: next }));
  memo = next;
  return next;
}

/**
 * Forecast one window from the current official reading + the history ring.
 * Pure: no IO. Returns null when there's no live window to talk about.
 * @param {'five'|'week'} kind
 * @param {{ used?: number | null, resetsAt?: number | null } | null | undefined} cur
 * @param {Sample[] | null | undefined} ring
 * @param {number} nowS
 * @returns {Forecast | null}
 */
function forecast(kind, cur, ring, nowS) {
  const W = WIN[kind];
  const used0 = cur ? num(cur.used) : null;
  const resetsAt = cur ? num(cur.resetsAt) : null;
  if (used0 == null || resetsAt == null || resetsAt <= nowS) return null;
  const used = Math.max(0, Math.min(100, used0));
  const start = resetsAt - W.len;
  /** @type {Array<[number, number]>} */
  const points = [];
  for (const s of ring || []) {
    const u = s[W.u], r = s[W.r];
    if (u == null || r == null || Math.abs(r - resetsAt) > W.tol) continue;
    if (s[0] < start - 60 || s[0] > nowS + 60) continue;
    points.push([s[0], u]);
  }
  // recent pace: from the last sample at/before (now - lookback) — or the first
  // sample of the window — to the current reading. Idle stretches count (honest
  // average over the lookback, not a peak).
  /** @type {number | null} */
  let perH = null;
  /** @type {'recent'|'average'|'none'} */
  let basis = 'none';
  let anchor = null;
  for (const p of points) { if (p[0] <= nowS - W.look) anchor = p; else break; }
  if (!anchor && points.length) anchor = points[0];
  if (anchor && nowS - anchor[0] >= W.minSpan) {
    perH = Math.max(0, (used - anchor[1]) / ((nowS - anchor[0]) / 3600));
    basis = 'recent';
  }
  const elapsed = nowS - start;
  const avgPerH = elapsed >= 300 ? used / (elapsed / 3600) : null;
  if (perH == null && avgPerH != null) { perH = avgPerH; basis = 'average'; }
  const left = 100 - used;
  const remainS = resetsAt - nowS;
  let eta = null;
  if (used >= 100) eta = nowS;
  else if (perH != null && perH > 1e-6) eta = nowS + (left / perH) * 3600;
  const runsOut = eta != null && eta < resetsAt;
  // weekly sprint: last-hour pace — a 16-agent burst hides inside a 24 h average
  let sprint = null;
  if (kind === 'week' && used < 100) {
    let a2 = null;
    for (const p of points) { if (p[0] <= nowS - 3600) a2 = p; else break; }
    if (a2 && nowS - a2[0] >= 1200 && nowS - a2[0] <= 3 * 3600) {
      const sp = Math.max(0, (used - a2[1]) / ((nowS - a2[0]) / 3600));
      const sEta = sp > 1e-6 ? nowS + (left / sp) * 3600 : null;
      if (perH != null && sp > perH * 1.5) {
        sprint = { perH: sp, eta: sEta, runsOut: sEta != null && sEta < resetsAt, earlyBy: sEta != null && sEta < resetsAt ? resetsAt - sEta : 0 };
      }
    }
  }
  return {
    sprint,
    kind, used, resetsAt, start, now: nowS, perH, basis, avgPerH, eta, runsOut,
    earlyBy: runsOut && eta != null ? resetsAt - eta : 0,
    atReset: perH != null ? used + perH * (remainS / 3600) : null,
    budgetPerH: left / Math.max(remainS / 3600, 1 / 60),
    points,
  };
}

/** Both windows from a usage cache (+ ring; reads it when not given).
 *  @param {UsageCache | null | undefined} cache @param {Sample[] | null} [ring] @param {number} [nowMs]
 *  @returns {{ five: Forecast | null, week: Forecast | null }} */
function forecastAll(cache, ring, nowMs = Date.now()) {
  const r = ring || memo || readHistory();
  const nowS = Math.round(nowMs / 1000);
  return {
    five: forecast('five', cache && cache.fiveHour, r, nowS),
    week: forecast('week', cache && cache.sevenDay, r, nowS),
  };
}

// ── formatting (locale-aware, numbers only — never state-derived text) ────────

/** @param {number} n @returns {string} */
const pad = (n) => String(n).padStart(2, '0');
/** @param {number} tS @returns {string} */
function clock(tS) { const d = new Date(tS * 1000); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
/** @param {number} tS @param {string} lang @returns {string} */
function dayClock(tS, lang) {
  const d = new Date(tS * 1000);
  let wd;
  try { wd = new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-US', { weekday: 'short' }).format(d); }
  catch { wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]; }
  return `${wd} ${clock(tS)}`;
}
/** @param {number} s @param {string} lang @returns {string} */
function dur(s, lang) {
  const zh = lang === 'zh';
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return zh ? `${m} 分钟` : `${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return zh ? `${h} 小时` : `${h} h`;
  const d = Math.floor(h / 24), hh = h % 24;
  return zh ? `${d} 天${hh ? ` ${hh} 小时` : ''}` : `${d} d${hh ? ` ${hh} h` : ''}`;
}
/** @param {number} p @returns {string} */
const pct1 = (p) => (p >= 10 ? String(Math.round(p)) : p.toFixed(1).replace(/\.0$/, ''));

/**
 * One Sage line — only when a window is forecast to run dry before its reset.
 * 5h beats 7d (it bites sooner). Silent otherwise.
 * @param {UsageCache | null | undefined} cache @param {Sample[] | null} [ring]
 * @param {number} [nowMs] @param {string} [lang] @returns {string | null}
 */
function sageLine(cache, ring, nowMs = Date.now(), lang) {
  const locale = require('./locale');
  const l = lang || locale.current();
  const fc = forecastAll(cache, ring || null, nowMs);
  const f = fc.five, w = fc.week;
  if (f && f.runsOut && f.eta != null && f.used < 100 && f.used >= 10) {
    return locale.fmt(locale.t('oracle.sage5h', l), { eta: clock(f.eta), reset: clock(f.resetsAt), rate: pct1(f.perH || 0) });
  }
  if (w && w.runsOut && w.eta != null && w.used < 100) {
    return locale.fmt(locale.t('oracle.sage7d', l), {
      eta: dayClock(w.eta, l), early: dur(w.earlyBy, l), perDay: pct1(w.budgetPerH * 24),
    });
  }
  if (w && !w.runsOut && w.sprint && w.sprint.runsOut && w.sprint.eta != null) {
    return locale.fmt(locale.t('oracle.sageSprint', l), { rate: pct1(w.sprint.perH), eta: dayClock(w.sprint.eta, l) });
  }
  return null;
}

/**
 * Compact HUD glyph: 🔮⚡23:40 (5h runs dry) or 🔮🏕Tue 16:00 (week runs dry), else ''.
 * @param {UsageCache | null | undefined} cache @param {number} [nowMs] @param {string} [lang] @returns {string}
 */
function glyph(cache, nowMs = Date.now(), lang = 'en') {
  try {
    const fc = forecastAll(cache, null, nowMs);
    if (fc.five && fc.five.runsOut && fc.five.eta != null && fc.five.used < 100 && fc.five.used >= 10) return `🔮⚡${clock(fc.five.eta)}`;
    if (fc.week && fc.week.runsOut && fc.week.eta != null && fc.week.used < 100) return `🔮🏕${dayClock(fc.week.eta, lang).replace(' ', '')}`;
  } catch {}
  return '';
}

/** Test seam: forget the per-process ring memo. */
function _reset() { memo = null; }

module.exports = {
  FILE, MAX, historyPath, readHistory, shouldSample, thin, record,
  forecast, forecastAll, sageLine, glyph, clock, dayClock, dur, pct1, _reset,
};
