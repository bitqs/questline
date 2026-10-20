/** @typedef {import('./types').Snapshot} Snapshot */
/** @typedef {import('./types').UsageCache} UsageCache */
/** @typedef {import('./types').StatuslineStdin} StatuslineStdin */

const { bar } = require('./report');
const usage = require('./usage');

// OSC 8 hyperlink: terminals that support it make [HUD] clickable → local arena.
// Always shown so the arena is one click away; the port is the live arena's when
// one is running, else the default arena port. Built from a numeric port +
// constants only — never from state files (sanitize strips ESC).
/** @param {{ port: number } | null | undefined} live @returns {string} */
function uiLink(live) {
  const port = (live && Number.isInteger(live.port)) ? live.port : (Number(process.env.SLIME_PORT) || 4117);
  return `]8;;http://127.0.0.1:${port}[HUD]]8;;`;
}

// Invisible / reordering code points that are not controls but still let state
// text lie on screen: bidi embeddings, overrides and isolates (Trojan-Source
// style "exe.txt" spoofing), zero-width chars, soft hyphen, line/paragraph
// separators (they break the one-line HUD) and Unicode tag chars (invisible
// "ASCII smuggling"). ZWJ (U+200D) is handled separately: emoji need it.
const INVISIBLE_RE = /[\u00AD\u061C\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2028\u2029\u2060-\u2064\u2066-\u2069\uFEFF\uFFF9-\uFFFB]|[\u{E0000}-\u{E007F}]/u;
const PICTO_RE = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F/u;

// Strip C0/C1 controls (incl. ESC and the 8-bit CSI U+009B → kills ANSI/OSC)
// plus the invisible set above; preserve emoji/CJK; truncate by code point.
// Statusline runs on every keystroke — a planted escape sequence in any state
// file would replay into the terminal forever.
/** @param {unknown} s @param {number} [max] @returns {string} */
function sanitize(s, max = 60) {
  if (s == null) return '';
  const chars = Array.from(String(s));
  const kept = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x20 || cp === 0x7f || (cp >= 0x80 && cp <= 0x9f)) continue;
    if (cp === 0x200d) {
      // ZWJ survives only inside an emoji sequence (👩‍💻, 🏳️‍🌈)
      if (!PICTO_RE.test(kept[kept.length - 1] || '') || !PICTO_RE.test(chars[i + 1] || '')) continue;
    } else if (INVISIBLE_RE.test(ch)) continue;
    kept.push(ch);
  }
  if (kept.length > max) return kept.slice(0, max).join('') + '…';
  return kept.join('');
}

// Numeric HUD slots (level, kills, boss HP…) are printed straight into the
// terminal line, so a state file holding a *string* there would bypass
// sanitize. Coerce: finite number or 0.
/** @param {unknown} v @returns {number} */
function num(v) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isFinite(n) ? n : 0;
}
/** HP for bar(): clamped so a planted 1000 can't throw (repeat(-n)) and blank the HUD. @param {unknown} v */
const pct = (v) => Math.max(0, Math.min(100, num(v)));

/** ms → "Xm Ys" / "Ys" (mirrors Claude Code's own elapsed display). @param {number} ms @returns {string} */
function fmtDur(ms) {
  const s = Math.round(ms / 1000), m = Math.floor(s / 60);
  return m > 0 ? `${m}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}
/** token count → compact "24.5k" / "1.2M". @param {number} n @returns {string} */
function fmtTok(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(n);
}

/**
 * @param {Snapshot | null | undefined} snap
 * @param {StatuslineStdin | null | undefined} stdinJson
 * @param {string[]} tips
 * @param {number} now
 * @param {UsageCache | null | undefined} usageCache
 * @param {string} [lang]
 * @param {{ port: number } | null} [live] live arena info → renders clickable [HUD] link
 * @param {number} [level] player level → shown as a ✦Lv badge
 * @param {string} [quest] nearest quest "progress/target" → shown as a 🎯 badge
 * @param {number} [streak] current daily streak in days → shown as a 🔥 badge (≥2)
 * @param {number} [prestige] prestige/New Game+ tier → shown as a ⟳ badge
 * @param {number} [eggs] total slime eggs → shown as a 🥚 badge
 * @returns {string}
 */
function render(snap, stdinJson, tips, now, usageCache, lang, live, level, quest, streak, prestige, eggs) {
  const locale = require('./locale');
  const l = lang || locale.current();
  /** @param {string} key @param {Record<string, unknown>} [vars] @returns {string} */
  const T = (key, vars) => locale.fmt(locale.t(key, l), vars);
  // profile.json is untrusted state replayed on every keystroke: badge slots are positive integers only
  /** @param {unknown} v @returns {number} */
  const posInt = (v) => { const n = Math.floor(num(v)); return n > 0 ? n : 0; };
  prestige = posInt(prestige); level = posInt(level); streak = posInt(streak); eggs = posInt(eggs);
  const pr = prestige ? ` ⟳${prestige}` : '';
  const lv = level ? ` ✦Lv${level}` : '';
  const q = quest ? ` 🎯${sanitize(quest, 12)}` : '';
  // daily streak badge (only once it's a real streak, so a single day isn't noise)
  const st = streak >= 2 ? ` 🔥${streak}d` : '';
  const eg = eggs ? ` 🥚${eggs}` : '';
  const hpVal = usage.hp(usageCache, now);
  const wtkVal = usage.week(usageCache, now);
  // DTK (daily, 5h window) + WTK (weekly, 7-day window) meters, labelled.
  const meters = [hpVal != null ? `⚡ DTK${hpVal}%` : '', wtkVal != null ? `🏕 WTK${wtkVal}%` : ''].filter(Boolean).join('  ');
  const og = require('./oracle').glyph(usageCache, now, l); // 🔮 forecast: shown only when a window runs dry before its reset
  const mSuffix = (meters ? ' ' + meters : '') + (og ? ' ' + sanitize(og, 16) : '');
  if (hpVal === 0) {
    const t = usage.restTime(usageCache, now);
    return t ? T('hud.restAt', { time: t }) : T('hud.restSoon');
  }
  if (!snap) return T('hud.idle');
  const idleMs = now - (snap.updated || 0);

  if (snap.inTurn && idleMs > 20000 && tips.length) {
    return sanitize(tips[Math.floor(now / 20000) % tips.length], 120);
  }

  // Between turns: still lead with the badge + live arena link, then the result.
  if (!snap.inTurn) {
    const body = sanitize(snap.lastText, 120) || T('hud.yourTurn');
    return `🟢${uiLink(live)}${pr}${lv}${q}${st}${eg}${mSuffix} ${body}`;
  }

  const parts = [];
  // plugin badge + arena link lead the line, then DTK/WTK meters; boss is a slime icon + hp
  parts.push(`🟢${uiLink(live)}${pr}${lv}${q}${st}${eg}${mSuffix}`);
  const todos = Array.isArray(snap.todos) ? snap.todos : [];
  const doneCnt = todos.filter((t) => t.status === 'completed').length;
  const cnt = todos.length ? ` ⚔${doneCnt}/${todos.length}` : '';
  if (snap.boss && snap.boss.broken) {
    parts.push(T('hud.broken') + cnt);
  } else if (snap.boss) {
    parts.push(`👾 ${bar(pct(snap.boss.hp))} ${num(snap.boss.hp)}%${cnt}`);
  }
  const next = todos.find((t) => t.status === 'in_progress') || todos.find((t) => t.status === 'pending');
  if (next) parts.push(T('hud.next', { step: sanitize(next.activeForm || next.content, 40) }));
  if (num(snap.combo) > 1) parts.push(`🔥×${num(snap.combo)}`);
  if (num(snap.summons) > 0) parts.push(`🐺×${num(snap.summons)}`);
  parts.push(`💀${num(snap.kills)} ⚔️${num(snap.dmg)}`);
  const cost = stdinJson && stdinJson.cost && stdinJson.cost.total_cost_usd;
  if (typeof cost === 'number' && Number.isFinite(cost)) parts.push(`💰$${cost.toFixed(2)}`);
  // turn telemetry, wrapped from the statusline stdin (elapsed + ↑ input / ↓ output tokens).
  // elapsed ticks live between events: last known duration + wall-clock since it was cached.
  const dur = (usageCache && usageCache.durationMs != null)
    ? num(usageCache.durationMs) + Math.max(0, now - (num(usageCache.t) || now))
    : null;
  const up = usageCache && num(usageCache.ctxTokens);
  const dn = usageCache && num(usageCache.outTokens);
  const tele = [dur ? `⏱${fmtDur(dur)}` : '', up ? `↑${fmtTok(up)}` : '', dn ? `↓${fmtTok(dn)}` : ''].filter(Boolean).join(' ');
  if (tele) parts.push(tele);
  if (snap.lastText) parts.push(sanitize(snap.lastText, 120));
  return parts.join(' | ');
}

module.exports = { render, sanitize, num, pct };
