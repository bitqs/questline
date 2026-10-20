#!/usr/bin/env node
'use strict';
// /slime:oracle — Token 预言家 weekly analytics. Offline + read-only over
// ~/.claude/projects/**/*.jsonl (never run from a hook). Optional outputs:
//   --json            machine-readable summary on stdout
//   --html <file>     a big-type report page (for a screenshot / sharing)
//   --backfill        seed SLIME_ROOT/usage-history.json with the reconstructed
//                     weekly curve (only with a calibration; keeps real samples)
// Calibration: the official seven_day % from usage.json (relayed by the
// statusline), or --week-used <pct>[@<ISO time>].

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const state = require('../core/state');
const usage = require('../core/usage');
const locale = require('../core/locale');
const ledger = require('../core/oracle-ledger');
const oracle = require('../core/oracle');
const { safeWrite } = require('../core/safe-io');

/** @param {string[]} argv */
function parseArgs(argv) {
  /** @type {Record<string, string | boolean>} */
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith('--')) continue;
    const nx = argv[i + 1];
    if (nx != null && !nx.startsWith('--')) { a[k.slice(2)] = nx; i++; } else a[k.slice(2)] = true;
  }
  return a;
}

/** @param {number} e @returns {string} */
function fmtEq(e) {
  if (e >= 1e9) return (e / 1e9).toFixed(2) + 'B';
  if (e >= 1e6) return (e / 1e6).toFixed(1) + 'M';
  if (e >= 1e3) return (e / 1e3).toFixed(1) + 'k';
  return String(Math.round(e));
}
/** @param {number | null | undefined} p @param {number} [d] */
const pc = (p, d = 1) => (p == null ? '—' : (p * 100).toFixed(d) + '%');
/** @param {number | null | undefined} p */
const pp = (p) => (p == null ? '—' : (p >= 10 ? p.toFixed(0) : p.toFixed(1)) + '%');
/** @param {number} ms @param {string} lang */
function stamp(ms, lang) {
  const d = new Date(ms);
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} ${oracle.dayClock(ms / 1000, lang)}`;
}
/** @param {number} share @param {number} [w] */
const bar = (share, w = 12) => '█'.repeat(Math.max(share > 0 ? 1 : 0, Math.round(share * w))).padEnd(w, '·');
/** @param {string} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);

/** @param {ReturnType<typeof ledger.aggregate>} S @param {number} files @param {string} lang @param {any} fc */
function renderText(S, files, lang, fc) {
  /** @param {string} k @param {Record<string, unknown>} [v] */
  const T = (k, v) => locale.fmt(locale.t(k, lang), v);
  const L = [];
  L.push(T('oracle.r.title'));
  L.push(T('oracle.r.since', { since: stamp(S.sinceMs, lang), files, reqs: S.requests.toLocaleString('en-US') }));
  L.push('');
  L.push(`${T('oracle.r.total').padEnd(14)} ${fmtEq(S.total)} eq${S.estNowPct != null ? `  ≈ ${pp(S.estNowPct)}` : ''}`);
  L.push(`  ${T('oracle.r.formula')}`);
  L.push(`${T('oracle.r.cacheHit').padEnd(14)} ${pc(S.cacheHit)}`);
  L.push(`${T('oracle.r.subShare').padEnd(14)} ${pc(S.subShare)}`);
  if (S.calib && S.calib.eqPerPct) {
    L.push(T('oracle.r.calib', { eqPerPct: fmtEq(S.calib.eqPerPct), pct: S.calib.pct, at: stamp(S.calib.atMs, lang), full: fmtEq(S.calib.fullWeek || 0) }));
    if (S.agentHour.subEqPerH) L.push(T('oracle.r.agentHour', { pct: pp(S.agentHour.subEqPerH / S.calib.eqPerPct) }));
  } else L.push(T('oracle.r.calibNone'));
  if (fc) L.push('', `🔮 ${fc}`);
  L.push('', `▸ ${T('oracle.r.projects')}`);
  for (const p of S.projects) L.push(`  ${p.k.slice(0, 18).padEnd(18)} ${bar(p.share)} ${pc(p.share, 0).padStart(4)}  ${fmtEq(p.eq).padStart(7)}${p.pct != null ? `  ≈${pp(p.pct)}` : ''}`);
  L.push('', `▸ ${T('oracle.r.sessions')}`);
  S.sessions.forEach((s, i) => L.push(`  ${i + 1}. ${s.id}  ${s.project.slice(0, 14).padEnd(14)} ${stamp(s.first, lang)} · ${T('oracle.r.subs', { n: s.agents })} · ${fmtEq(s.eq)}${s.pct != null ? ` ≈${pp(s.pct)}` : ''}`));
  L.push('', `▸ ${T('oracle.r.models')}`);
  for (const m of S.models.filter((x) => x.share >= 0.0005)) L.push(`  ${m.k.padEnd(10)} ${bar(m.share)} ${pc(m.share, m.share < 0.01 ? 1 : 0)}`);
  L.push('', `▸ ${T('oracle.r.days')}`);
  const maxDay = Math.max(1, ...S.days.map((d) => d.eq));
  for (const d of S.days) L.push(`  ${d.k.padEnd(6)} ${bar(d.eq / maxDay, 16)} ${fmtEq(d.eq).padStart(7)}${d.pct != null ? `  ≈${pp(d.pct)}` : ''}`);
  return L.join('\n');
}

/** Big-type standalone page (phone-readable). All dynamic text escaped.
 *  @param {ReturnType<typeof ledger.aggregate>} S @param {number} files @param {string} lang @param {any} fc */
function renderHtml(S, files, lang, fc) {
  /** @param {string} k @param {Record<string, unknown>} [v] */
  const T = (k, v) => esc(locale.fmt(locale.t(k, lang), v));
  const tile = (/** @type {string} */ big, /** @type {string} */ lbl, /** @type {string} */ c) => `<div class="tile"><b style="color:${c}">${esc(big)}</b><span>${lbl}</span></div>`;
  const rows = (/** @type {{k:string, share:number, eq:number, pct:number|null}[]} */ arr, /** @type {string} */ c) => arr.map((p) =>
    `<div class="row"><span class="k">${esc(p.k)}</span><span class="bar"><i style="width:${Math.max(1, p.share * 100).toFixed(1)}%;background:${c}"></i></span><span class="v">${esc(pc(p.share, p.share < 0.01 ? 1 : 0))}${p.pct != null ? ` <em>≈${esc(pp(p.pct))}</em>` : ''}</span></div>`).join('');
  const sess = S.sessions.slice(0, 5).map((s, i) => `<div class="row srow"><span class="k">${i + 1}. ${esc(s.project)}</span><span class="m">${esc(stamp(s.first, lang).replace(/ \d\d:\d\d$/, ''))} · ${T('oracle.r.subs', { n: s.agents })}</span><span class="v">${esc(s.pct != null ? pp(s.pct) : fmtEq(s.eq))}</span></div>`).join('');
  const maxDay = Math.max(1, ...S.days.map((d) => d.eq));
  const days = S.days.map((d) => `<div class="day"><em>${esc(d.pct != null ? pp(d.pct) : fmtEq(d.eq))}</em><i style="height:${Math.max(2, (d.eq / maxDay) * 100).toFixed(1)}%"></i><span>${esc(d.k)}</span></div>`).join('');
  return `<!doctype html><html lang="${lang === 'zh' ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><title>Token Oracle</title><style>
*{box-sizing:border-box;margin:0;padding:0}body{background:#0f1218;color:#ece6d8;font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif;padding:44px 56px;width:1600px}
h1{font-size:60px;color:#f0b541;letter-spacing:2px}h1 small{font-size:30px;color:#9aa4b8;margin-left:18px;font-weight:normal}
.sub{font-size:26px;color:#9aa4b8;margin:10px 0 26px}.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;margin-bottom:24px}
.tile{background:#1b202b;border:2px solid #2c3445;border-radius:14px;padding:18px 22px;display:flex;flex-direction:column;gap:6px}.tile b{font-size:64px;line-height:1.05}.tile span{font-size:28px;color:#c8c0ae}
.fc{font-size:36px;font-weight:bold;background:#2a1a12;border:2px solid #e8842c;border-radius:14px;padding:16px 22px;margin-bottom:24px;color:#ffd7a8}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:28px}h2{font-size:34px;color:#f0b541;margin:4px 0 12px}
.row{display:grid;grid-template-columns:200px 1fr 190px;align-items:center;gap:14px;font-size:28px;margin:8px 0}.row .k{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bar{height:26px;background:#1b202b;border-radius:6px;overflow:hidden}.bar i{display:block;height:100%}.v{text-align:right;font-weight:bold}.v em{font-style:normal;color:#9aa4b8;font-size:24px}
.m{font-size:24px;color:#9aa4b8;white-space:nowrap}.srow{grid-template-columns:200px 1fr 110px}
.days{display:flex;align-items:flex-end;gap:14px;height:230px;margin-top:6px}.day{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:6px}.day i{display:block;width:100%;background:#e8842c;border-radius:6px 6px 0 0}.day em{font-style:normal;font-size:24px;font-weight:bold}.day span{font-size:24px;color:#c8c0ae}.foot{font-size:24px;color:#7d879a;margin-top:22px}</style></head><body>
<h1>${T('oracle.title')}<small>${esc(String(locale.t('oracle.r.title', lang).split('—').pop()).trim())}</small></h1>
<div class="sub">${T('oracle.r.since', { since: stamp(S.sinceMs, lang), files, reqs: S.requests.toLocaleString('en-US') })}</div>
<div class="tiles">${tile(fmtEq(S.total), `${T('oracle.r.total')} (eq)`, '#f0b541')}${tile(S.estNowPct != null ? pp(S.estNowPct) : '—', T('oracle.r.estUsed'), '#e8842c')}${tile(pc(S.cacheHit), T('oracle.r.cacheHit'), '#6abe30')}${tile(pc(S.subShare, 0), T('oracle.r.subShare'), '#46b3c9')}</div>
${fc ? `<div class="fc">🔮 ${esc(fc)}</div>` : ''}
<div class="cols"><div><h2>${T('oracle.r.projects')}</h2>${rows(S.projects.slice(0, 5), '#f0b541')}<h2 style="margin-top:18px">${T('oracle.r.days')}</h2><div class="days">${days}</div></div><div><h2>${T('oracle.r.sessions')}</h2>${sess}<h2 style="margin-top:18px">${T('oracle.r.models')}</h2>${rows(S.models.filter((x) => x.share >= 0.0005).slice(0, 3), '#46b3c9')}</div></div>
<div class="foot">${S.calib && S.calib.eqPerPct ? T('oracle.r.calib', { eqPerPct: fmtEq(S.calib.eqPerPct), pct: S.calib.pct, at: stamp(S.calib.atMs, lang), full: fmtEq(S.calib.fullWeek || 0) }) + (S.agentHour.subEqPerH ? ' · ' + T('oracle.r.agentHour', { pct: pp(S.agentHour.subEqPerH / S.calib.eqPerPct) }) : '') : T('oracle.r.calibNone')}<br>${T('oracle.r.formula')}</div>
</body></html>`;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  const lang = typeof a.lang === 'string' ? a.lang : locale.current();
  const nowMs = Date.now();
  const cache = usage.readCache();
  const sd = cache.sevenDay;
  let sinceMs = typeof a.since === 'string' ? Date.parse(a.since) : NaN;
  if (!Number.isFinite(sinceMs) && sd && sd.resetsAt && sd.resetsAt * 1000 > nowMs) sinceMs = (sd.resetsAt - 7 * 86400) * 1000;
  if (!Number.isFinite(sinceMs)) sinceMs = nowMs - 7 * 86400000;
  /** @type {{ pct: number, atMs: number } | null} */
  let calib = null;
  if (typeof a['week-used'] === 'string') {
    const [p, at] = a['week-used'].split('@');
    const atMs = at ? Date.parse(at) : nowMs;
    if (Number(p) > 0 && Number.isFinite(atMs)) calib = { pct: Number(p), atMs };
  } else if (sd && typeof sd.used === 'number' && sd.used > 0 && cache.t >= sinceMs) {
    calib = { pct: sd.used, atMs: cache.t };
  }
  const resetS = sd && sd.resetsAt && sd.resetsAt * 1000 > nowMs ? sd.resetsAt : Math.round(sinceMs / 1000) + 7 * 86400;
  const projectsDir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  const { recs, files } = ledger.scan({ projectsDir, sinceMs, untilMs: nowMs });
  if (!recs.length) { console.log(locale.fmt(locale.t('oracle.r.empty', lang), { since: stamp(sinceMs, lang) })); return; }
  const S = ledger.aggregate(recs, { sinceMs, nowMs, calib, top: Number(a.top) || 6 });

  // forecast line from the reconstructed curve (same engine as the arena chart)
  let fcLine = '';
  /** @type {Array<[number, number]>} */
  let curve = [];
  if (S.calib && S.calib.eqPerPct && S.estNowPct != null) {
    curve = ledger.weekCurve(S.hourly, sinceMs, nowMs, S.calib.eqPerPct, S.fine);
    /** @type {any[]} */
    const ring = curve.map(([t, u]) => [t, null, null, u, resetS]);
    const f = oracle.forecast('week', { used: S.estNowPct, resetsAt: resetS }, ring, Math.round(nowMs / 1000));
    if (f && f.perH != null) {
      /** @param {string} k @param {Record<string, unknown>} [v] */
      const T = (k, v) => locale.fmt(locale.t(k, lang), v);
      fcLine = f.runsOut && f.eta != null
        ? `${T('oracle.outWeek', { eta: oracle.dayClock(f.eta, lang) })} · ${T('oracle.outSub', { early: oracle.dur(f.earlyBy, lang), reset: oracle.dayClock(f.resetsAt, lang), rate: oracle.pct1(f.perH) })}`
        : `${T('oracle.safeWeek')} · ${T('oracle.safeSub', { atReset: Math.round(f.atReset || 0), reset: oracle.dayClock(f.resetsAt, lang), rate: oracle.pct1(f.perH) })}`;
      if (!f.runsOut && f.sprint && f.sprint.runsOut && f.sprint.eta != null) fcLine += ` · ${T('oracle.sprint', { rate: oracle.pct1(f.sprint.perH), eta: oracle.dayClock(f.sprint.eta, lang) })}`;
    }
  }

  if (a.backfill && curve.length) {
    const have = oracle.readHistory();
    const firstReal = have.length ? have[0][0] : Infinity;
    /** @type {import('../core/oracle').Sample[]} */
    const seeded = curve.filter(([t]) => t < firstReal - 60).map(([t, u]) => [t, null, null, Math.round(u * 10) / 10, resetS]);
    const next = oracle.thin(seeded.concat(have), Math.round(nowMs / 1000));
    state.ensureDirs();
    safeWrite(oracle.historyPath(), JSON.stringify({ v: 1, s: next }));
  }

  if (a.json) { process.stdout.write(JSON.stringify({ ...S, files, forecast: fcLine, hourly: undefined, fine: undefined }, null, 2) + '\n'); return; }
  if (typeof a.html === 'string') fs.writeFileSync(a.html, renderHtml(S, files, lang, fcLine));
  console.log(renderText(S, files, lang, fcLine));
}

if (require.main === module) {
  try { main(); } catch (e) { console.error('oracle:', e instanceof Error ? e.message : e); process.exitCode = 1; }
}

module.exports = { renderText, renderHtml, parseArgs, fmtEq };
