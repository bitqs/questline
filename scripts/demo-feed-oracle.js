#!/usr/bin/env node
'use strict';
// Demo data for the 🔮 Token Oracle panel (demo/dev only — never run by hooks).
// Writes an official-shaped usage.json + a usage-history ring into SLIME_ROOT:
//   • 5-hour window: a synthetic "parallel agents" burn that runs dry before the reset
//   • 7-day window : keeps a ring already seeded by `scripts/oracle.js --backfill`
//                    (real transcripts), else synthesizes a plausible week
// Run AFTER demo-feed.js (which writes its own usage.json at start).
//   SLIME_ROOT=/tmp/x node scripts/demo-feed-oracle.js [--week-used 70.4] [--five-used 62]

const fs = require('node:fs');
const path = require('node:path');
const state = require('../core/state');
const oracle = require('../core/oracle');

const args = process.argv.slice(2);
/** @param {string} k @param {number} d */
const arg = (k, d) => { const i = args.indexOf(k); const v = i >= 0 ? Number(args[i + 1]) : NaN; return Number.isFinite(v) ? v : d; };

const nowS = Math.round(Date.now() / 1000);
const d = new Date(); // next Wednesday 10:00 local = the user's weekly reset
const daysToWed = (3 - d.getDay() + 7) % 7 || (d.getHours() >= 10 ? 7 : 0);
const wk = new Date(d.getFullYear(), d.getMonth(), d.getDate() + daysToWed, 10, 0, 0);
const weekReset = Math.round(wk.getTime() / 1000);
const fiveUsed = arg('--five-used', 62);
const fiveStart = nowS - (3 * 3600 + 10 * 60);
const fiveReset = fiveStart + 5 * 3600;

/** @type {import('../core/oracle').Sample[]} */
let ring = oracle.readHistory();
const haveWeek = ring.some((s) => s[3] != null && s[4] != null && Math.abs(s[4] - weekReset) < 6 * 3600);
if (!haveWeek) {
  // plausible week: day bursts, quiet nights
  ring = [];
  let u = 0;
  for (let t = weekReset - 7 * 86400; t < nowS; t += 3600) {
    const h = new Date(t * 1000).getHours();
    u += h >= 10 && h <= 23 ? 0.55 + 0.45 * Math.sin(t / 7200) ** 2 : 0.05;
    ring.push([t, null, null, Math.min(99, Math.round(u * 10) / 10), weekReset]);
  }
}
const weekUsed = arg('--week-used', (ring.filter((s) => s[3] != null).pop() || [0, 0, 0, 40])[3] || 40);
// 5h burn: slow start, then a fleet of parallel agents (convex curve)
for (let t = fiveStart + 120; t <= nowS; t += 300) {
  const x = (t - fiveStart) / (nowS - fiveStart);
  ring.push([t, Math.round(fiveUsed * (0.35 * x + 0.65 * x ** 2.6) * 10) / 10, fiveReset, null, null]);
}
ring.sort((a, b) => a[0] - b[0]);
state.ensureDirs();
fs.writeFileSync(oracle.historyPath(), JSON.stringify({ v: 1, s: oracle.thin(ring, nowS) }));
const up = path.join(state.ROOT, 'usage.json');
/** @type {Record<string, unknown>} */
let prev = {};
try { prev = JSON.parse(fs.readFileSync(up, 'utf8')); } catch {}
fs.writeFileSync(up, JSON.stringify({
  ...prev,
  fiveHour: { used: fiveUsed, resetsAt: fiveReset },
  sevenDay: { used: weekUsed, resetsAt: weekReset },
  source: 'official', t: Date.now(),
}));
const fc = oracle.forecastAll(JSON.parse(fs.readFileSync(up, 'utf8')), null, Date.now());
console.log(JSON.stringify({ five: fc.five && { used: fc.five.used, perH: fc.five.perH, eta: fc.five.eta && oracle.clock(fc.five.eta), reset: oracle.clock(fiveReset), runsOut: fc.five.runsOut },
  week: fc.week && { used: fc.week.used, perH: fc.week.perH, basis: fc.week.basis, eta: fc.week.eta && oracle.dayClock(fc.week.eta, 'zh'), atReset: fc.week.atReset, runsOut: fc.week.runsOut } }));
