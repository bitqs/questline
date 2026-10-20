const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.SLIME_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-oracle-'));
after(() => fs.rmSync(process.env.SLIME_ROOT, { recursive: true, force: true }));
const oracle = require('../core/oracle');
const ledger = require('../core/oracle-ledger');

const H = 3600;
const NOW = 1_800_000_000; // fixed epoch s

/** @param {number} used @param {number} reset @param {number} [wUsed] @param {number} [wReset] */
const stdin = (used, reset, wUsed = 40, wReset = NOW + 3 * 86400) => ({
  rate_limits: { five_hour: { used_percentage: used, resets_at: reset }, seven_day: { used_percentage: wUsed, resets_at: wReset } },
});

test('record: throttles samples (≥60 s unless a window rolls over) and writes a separate file', () => {
  oracle._reset();
  const reset = NOW + 2 * H;
  assert.ok(oracle.record(stdin(10, reset), NOW * 1000));
  oracle.record(stdin(11, reset), (NOW + 20) * 1000);          // too soon → skipped
  oracle.record(stdin(12, reset), (NOW + 90) * 1000);          // moved + ≥60 s → kept
  oracle.record(stdin(0, reset + 5 * H), (NOW + 100) * 1000);  // rollover → kept even if soon
  const ring = oracle.readHistory();
  assert.deepEqual(ring.map((s) => s[1]), [10, 12, 0]);
  assert.ok(fs.existsSync(path.join(process.env.SLIME_ROOT, 'usage-history.json')));
  assert.ok(!fs.existsSync(path.join(process.env.SLIME_ROOT, 'usage.json')), 'oracle never writes usage.json');
});

test('record: no rate_limits → no-op (API-key users)', () => {
  assert.equal(oracle.record({}, NOW * 1000), null);
  assert.equal(oracle.record({ rate_limits: {} }, NOW * 1000), null);
});

test('readHistory: corrupt file → empty ring, never throws', () => {
  const p = oracle.historyPath();
  const keep = fs.readFileSync(p, 'utf8');
  fs.writeFileSync(p, '{"s":[["x"],null,[1,2,3,4,5],"oops"]}');
  assert.deepEqual(oracle.readHistory().map((s) => s[0]), [1]);
  fs.writeFileSync(p, 'not json');
  assert.deepEqual(oracle.readHistory(), []);
  fs.writeFileSync(p, keep);
});

test('thin: bounded, keeps recent full resolution and the oldest sample', () => {
  /** @type {any[]} */
  const ring = [];
  for (let t = NOW - 7 * 86400; t <= NOW; t += 300) ring.push([t, 1, 1, 1, 1]);
  const out = oracle.thin(ring, NOW, 600);
  assert.ok(out.length <= 600);
  assert.equal(out[0][0], ring[0][0], 'oldest kept');
  const recent = out.filter((s) => s[0] >= NOW - 6 * H);
  assert.equal(recent.length, ring.filter((s) => s[0] >= NOW - 6 * H).length, 'last 6 h untouched');
});

test('forecast: 5h window runs dry before reset → eta + earlyBy', () => {
  const reset = NOW + 2 * H, start = reset - 5 * H; // 3 h into the window
  /** @type {any[]} */
  const ring = [[NOW - H, 30, reset, 40, NOW + 86400], [NOW - 1800, 45, reset, 40, NOW + 86400]];
  const f = oracle.forecast('five', { used: 60, resetsAt: reset }, ring, NOW);
  assert.ok(f);
  assert.equal(f.basis, 'recent');
  assert.equal(Math.round(f.perH || 0), 30);           // 30 → 60 in 1 h
  assert.equal(f.eta, NOW + (40 / 30) * H);            // 40 % left at 30 %/h
  assert.equal(f.runsOut, true);
  assert.ok(Math.abs(f.earlyBy - (2 * H - (40 / 30) * H)) < 1);
  assert.equal(f.start, start);
});

test('forecast: no history → falls back to the since-window-start average', () => {
  const reset = NOW + 4 * 86400; // 3 days into the week
  const f = oracle.forecast('week', { used: 30, resetsAt: reset }, [], NOW);
  assert.ok(f);
  assert.equal(f.basis, 'average');
  assert.ok(Math.abs((f.perH || 0) - 30 / 72) < 1e-9);
  assert.equal(f.runsOut, false);                     // 30 % in 3 d → ~70 % at reset
  assert.ok(Math.abs((f.atReset || 0) - 70) < 0.01);
});

test('forecast: ignores samples from another window; stale/absent windows → null', () => {
  const reset = NOW + 2 * H;
  /** @type {any[]} */
  const ring = [[NOW - H, 90, reset - 5 * H, null, null]]; // previous 5h window
  const f = oracle.forecast('five', { used: 20, resetsAt: reset }, ring, NOW);
  assert.ok(f);
  assert.equal(f.points.length, 0);
  assert.equal(oracle.forecast('five', { used: 20, resetsAt: NOW - 1 }, ring, NOW), null);
  assert.equal(oracle.forecast('five', null, ring, NOW), null);
});

test('forecast: weekly sprint flags a burst hidden in the 24 h average', () => {
  const reset = NOW + 12 * H;
  /** @type {any[]} */
  const ring = [[NOW - 24 * H, null, null, 60, reset], [NOW - H, null, null, 62, reset]];
  const f = oracle.forecast('week', { used: 67, resetsAt: reset }, ring, NOW);
  assert.ok(f && f.sprint);
  assert.equal(Math.round(f.sprint.perH), 5);         // 62 → 67 in the last hour
  assert.equal(f.runsOut, false);                     // 7 %/24 h pace is fine…
  assert.equal(f.sprint.runsOut, true);               // …but 5 %/h empties 33 % in 6.6 h
});

test('sageLine + glyph: speak only when a window runs dry, in both languages', () => {
  const reset = NOW + 2 * H;
  /** @type {any[]} */
  const ring = [[NOW - H, 30, reset, 10, NOW + 3 * 86400]];
  const cache = { fiveHour: { used: 60, resetsAt: reset }, sevenDay: { used: 10, resetsAt: NOW + 3 * 86400 }, contextPct: 0, source: 'official', t: NOW * 1000 };
  const zh = oracle.sageLine(cache, ring, NOW * 1000, 'zh');
  assert.match(zh || '', /照这个速度，5 小时额度 \d\d:\d\d 用完/);
  assert.match(oracle.sageLine(cache, ring, NOW * 1000, 'en') || '', /5-hour Token runs dry at \d\d:\d\d/);
  const calm = { ...cache, fiveHour: { used: 5, resetsAt: reset } };
  assert.equal(oracle.sageLine(calm, [], NOW * 1000, 'zh'), null);
});

test('dur / pct1 formatting', () => {
  assert.equal(oracle.dur(40 * 60, 'zh'), '40 分钟');
  assert.equal(oracle.dur(18 * H, 'zh'), '18 小时');
  assert.equal(oracle.dur(54 * H, 'en'), '2 d 6 h');
  assert.equal(oracle.pct1(1.04), '1');
  assert.equal(oracle.pct1(12.6), '13');
});

// ── ledger (offline analytics) ────────────────────────────────────────────────

test('eqOf: the weighted formula', () => {
  assert.equal(ledger.eqOf({ inp: 100, cw5: 1000, cw1h: 1000, cr: 10000, out: 10 }), 100 + 1250 + 2000 + 1000 + 50);
});

test('projectKey: MSYS and Windows cwd forms agree; only a short label leaks', () => {
  assert.equal(ledger.projectKey('/d/projects/kepu-music/gl/song14/app'), 'kepu-music');
  assert.equal(ledger.projectKey('D:\\Projects\\kepu-music'), 'kepu-music');
  assert.equal(ledger.projectKey('/d/qs'), 'qs');
  assert.equal(ledger.projectKey('C:\\Users\\me\\work\\x'), 'work');
  assert.equal(ledger.projectKey(undefined), '?');
});

test('scan: dedupes by requestId keeping max output; subagents roll up to the parent session', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slime-ledger-'));
  try {
    const sid = '11111111-2222-3333-4444-555555555555';
    const proj = path.join(dir, 'D--x');
    fs.mkdirSync(path.join(proj, sid, 'subagents', 'workflows', 'wf_1'), { recursive: true });
    /** @param {string} req @param {number} out @param {string} ts @param {object} [extra] */
    const line = (req, out, ts, extra = {}) => JSON.stringify({ type: 'assistant', requestId: req, timestamp: ts, sessionId: sid, cwd: '/d/projects/demo',
      message: { model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: out, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 0 } } }, ...extra });
    fs.writeFileSync(path.join(proj, `${sid}.jsonl`), [
      line('r1', 5, '2026-10-20T10:00:00Z'), line('r1', 50, '2026-10-20T10:00:01Z'), // streamed twice
      line('r0', 9, '2026-10-01T10:00:00Z'),                                         // before since
      '{"type":"user","message":{"content":"hi"}}', 'garbage',
    ].join('\n'));
    fs.writeFileSync(path.join(proj, sid, 'subagents', 'workflows', 'wf_1', 'agent-a1.jsonl'),
      line('r2', 20, '2026-10-20T10:05:00Z', { isSidechain: true }));
    const { recs, files } = ledger.scan({ projectsDir: dir, sinceMs: Date.parse('2026-10-14T02:00:00Z') });
    assert.equal(files, 2);
    assert.equal(recs.length, 2);
    const r1 = recs.find((r) => r.key === 'r1');
    assert.equal(r1 && r1.out, 50);
    const r2 = recs.find((r) => r.key === 'r2');
    assert.ok(r2 && r2.sub && r2.session === sid, 'workflow subagent rolls up to its parent session');
    const S = ledger.aggregate(recs, { sinceMs: Date.parse('2026-10-14T02:00:00Z'), nowMs: Date.parse('2026-10-20T11:00:00Z'), calib: { pct: 1, atMs: Date.parse('2026-10-20T10:30:00Z') } });
    assert.equal(S.sessionCount, 1);
    assert.equal(S.projects[0].k, 'demo');
    const e1 = 10 + 125 + 100 + 250, e2 = 10 + 125 + 100 + 100;
    assert.ok(Math.abs(S.total - (e1 + e2)) < 1e-9);
    assert.ok(Math.abs(S.subShare - e2 / (e1 + e2)) < 1e-9);
    assert.ok(Math.abs(S.cacheHit - 2000 / (2 * 1110)) < 1e-9);
    assert.ok(S.calib && Math.abs((S.calib.eqPerPct || 0) - (e1 + e2)) < 1e-9);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('weekCurve: monotone, capped at 100, ends at now', () => {
  const since = Date.parse('2026-10-14T02:00:00Z'), now = since + 30 * 3600000;
  const hourly = /** @type {Array<[number, number]>} */ ([[since / 3600000 + 2, 50], [since / 3600000 + 20, 500]]);
  const c = ledger.weekCurve(hourly, since, now, 1, [[Math.floor((now - 600000) / 600000), 25]]);
  for (let i = 1; i < c.length; i++) assert.ok(c[i][1] >= c[i - 1][1] && c[i][0] >= c[i - 1][0]);
  assert.equal(c[c.length - 1][0], now / 1000);
  assert.equal(c[c.length - 1][1], 100);
});
