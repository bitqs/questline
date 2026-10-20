/** @typedef {import('./types').UsageCache} UsageCache */
/** @typedef {import('./types').RateWindow} RateWindow */
/** @typedef {import('./types').StatuslineStdin} StatuslineStdin */
const path = require('node:path');
const state = require('./state');
const { safeWrite, readJson } = require('./safe-io');

/** @param {string} [root] @returns {string} */
const cachePath = (root) => path.join(root || state.ROOT, 'usage.json');

/** A rate-limit window whose `resets_at` (epoch SECONDS, per the statusline
 *  docs) has passed is a fresh, unused window. Claude Code drops an expired
 *  window from statusline stdin until the next API response, so the cache
 *  would otherwise replay the old usage — e.g. "rest until 14:00" at 15:30, or
 *  yesterday's empty quota at the start of today's session.
 *  resetsAt 0 = "no reset pending" (restTime → null, arena countdown hidden).
 *  @param {RateWindow | null | undefined} w @param {number} [now] epoch ms
 *  @returns {RateWindow | null | undefined} */
function live(w, now = Date.now()) {
  if (w && typeof w.resetsAt === 'number' && w.resetsAt > 0 && w.resetsAt * 1000 <= now) {
    return { used: 0, resetsAt: 0 };
  }
  return w;
}

/** The cache exactly as stored (the writer's dirty check compares raw data).
 *  @param {string} [root] @returns {UsageCache} */
function readRaw(root) {
  // `||`: a file containing literal `null` parses successfully — fallback won't fire
  return readJson(cachePath(root), null)
    || { fiveHour: null, sevenDay: null, contextPct: null, source: null, t: 0 };
}

/** The cache as consumers should see it: expired windows read as reset.
 *  @param {string} [root] @returns {UsageCache} */
function readCache(root) {
  const c = readRaw(root);
  if (c && typeof c === 'object') {
    if (c.fiveHour) c.fiveHour = live(c.fiveHour) || null;
    if (c.sevenDay) c.sevenDay = live(c.sevenDay) || null;
  }
  return c;
}

/** @param {StatuslineStdin | null | undefined} stdin @param {string} [root] @returns {void} */
function cacheFromStatusline(stdin, root) {
  if (!stdin) return;
  const prev = readRaw(root);
  const rl = stdin.rate_limits || {};
  const cost = stdin.cost || {};
  const next = {
    fiveHour: rl.five_hour
      ? { used: rl.five_hour.used_percentage, resetsAt: rl.five_hour.resets_at }
      : prev.fiveHour,
    sevenDay: rl.seven_day
      ? { used: rl.seven_day.used_percentage, resetsAt: rl.seven_day.resets_at }
      : prev.sevenDay,
    contextPct: stdin.context_window && stdin.context_window.used_percentage != null
      ? stdin.context_window.used_percentage
      : prev.contextPct,
    source: rl.five_hour ? 'official' : prev.source,
    cost: cost.total_cost_usd != null ? cost.total_cost_usd : prev.cost ?? null,
    model: stdin.model && stdin.model.display_name ? stdin.model.display_name : prev.model ?? null,
    lines: cost.total_lines_added != null || cost.total_lines_removed != null
      ? { added: cost.total_lines_added || 0, removed: cost.total_lines_removed || 0 }
      : prev.lines ?? null,
    durationMs: cost.total_duration_ms != null ? cost.total_duration_ms : prev.durationMs ?? null,
    // uplink: input tokens (incl. cache) currently in context, from the latest API response
    ctxTokens: stdin.context_window && stdin.context_window.total_input_tokens != null
      ? stdin.context_window.total_input_tokens : prev.ctxTokens ?? null,
    // downlink: output tokens from the latest response
    outTokens: stdin.context_window && stdin.context_window.total_output_tokens != null
      ? stdin.context_window.total_output_tokens : prev.outTokens ?? null,
    // context window size (200k / 1M) — denominator for the token bars
    ctxSize: stdin.context_window && stdin.context_window.context_window_size != null
      ? stdin.context_window.context_window_size : prev.ctxSize ?? null,
    t: Date.now(),
  };
  const same = JSON.stringify([prev.fiveHour, prev.sevenDay, prev.contextPct, prev.source, prev.cost, prev.model, prev.lines, prev.durationMs, prev.ctxTokens, prev.outTokens, prev.ctxSize])
            === JSON.stringify([next.fiveHour, next.sevenDay, next.contextPct, next.source, next.cost, next.model, next.lines, next.durationMs, next.ctxTokens, next.outTokens, next.ctxSize]);
  if (same) return;
  state.ensureDirs();
  safeWrite(cachePath(root), JSON.stringify(next));
}

/** @param {UsageCache | null | undefined} cache @param {number} [now] @returns {number | null} */
function hp(cache, now) {
  const w = live(cache && cache.fiveHour, now);
  if (!w || w.used == null) return null;
  return Math.max(0, Math.round(100 - w.used));
}

/** Weekly Token % left (7-day window) — mirrors hp() for the 5h window.
 *  @param {UsageCache | null | undefined} cache @param {number} [now] @returns {number | null} */
function week(cache, now) {
  const w = live(cache && cache.sevenDay, now);
  if (!w || w.used == null) return null;
  return Math.max(0, Math.round(100 - w.used));
}

/** @param {UsageCache | null | undefined} cache @param {number} [now] @returns {string | null} */
function restTime(cache, now) {
  const w = live(cache && cache.fiveHour, now);
  if (!w || !w.resetsAt) return null;
  const d = new Date(w.resetsAt * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

module.exports = { readCache, cacheFromStatusline, hp, week, restTime, cachePath, live };
