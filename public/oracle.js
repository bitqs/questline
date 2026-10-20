/* 🔮 Token Oracle — arena "mana forecast" panel.
   Read-only: polls GET /oracle (forecast computed server-side by core/oracle.js).
   Big type for phone-sized livestream frames; all text via textContent / canvas
   fillText (numbers + locale strings only — no event data).
   Open: 🔮 button in the top bar · key "o" · ?oracle=1 | ?oracle=5h on the URL. */
(function () {
  'use strict';
  const qs = new URLSearchParams(location.search);
  const calm = () => document.body.classList.contains('calm');
  let data = null, tab = qs.get('oracle') === '5h' ? 'five' : 'week', open = false, timer = null, lastWarn = null, anim = 1;

  // ── styles (scoped by #oracle-*) ────────────────────────────────────────────
  const css = `
#oracle-btn{position:relative;z-index:4;flex-shrink:0;background:var(--btn-bg);color:var(--btn-fg);border:1px solid var(--btn-border);font-family:monospace;font-size:11px;width:19px;height:19px;cursor:pointer;padding:0;display:inline-flex;align-items:center;justify-content:center}
#oracle-btn:hover{color:#fff;box-shadow:inset 0 0 0 1px var(--accent)}
#oracle-btn.warn{border-color:#ff5a3c;box-shadow:0 0 6px #ff5a3c}
#oracle-btn.warn::before{content:"";position:absolute;top:-3px;right:-3px;width:7px;height:7px;border-radius:50%;background:#ff5a3c}
#oracle-ov{position:fixed;inset:0;z-index:900;display:none;align-items:center;justify-content:center;background:rgba(8,10,14,.95);padding:1.6vh 1.6vw;font-family:"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",system-ui,sans-serif;color:#ece6d8}
#oracle-ov.on{display:flex}
#oracle-card{width:min(97vw,1800px);height:min(96vh,1040px);display:flex;flex-direction:column;gap:1.1vh;background:#121722;border:2px solid #2c3445;border-radius:16px;padding:1.6vh 1.8vw;box-shadow:0 10px 60px rgba(0,0,0,.6)}
#oracle-head{display:flex;align-items:center;gap:1.2vw}
#oracle-title{font-size:clamp(18px,2.3vw,46px);font-weight:800;color:#f0b541;letter-spacing:1px;white-space:nowrap}
.oracle-tab{font:inherit;font-size:clamp(15px,1.75vw,34px);font-weight:700;color:#c8c0ae;background:#1b202b;border:2px solid #2c3445;border-radius:10px;padding:.25em .8em;cursor:pointer}
.oracle-tab.on{color:#121722;background:#f0b541;border-color:#f0b541}
#oracle-x{margin-left:auto;font:inherit;font-size:clamp(18px,2vw,40px);color:#c8c0ae;background:none;border:0;cursor:pointer;padding:0 .3em}
#oracle-verdict{font-size:clamp(22px,3.15vw,64px);font-weight:900;line-height:1.15;text-shadow:0 2px 0 #000}
#oracle-sub{font-size:clamp(15px,1.8vw,36px);color:#d8d0c0;font-weight:600}
#oracle-chart{flex:1;min-height:0;position:relative}
#oracle-chart canvas{position:absolute;inset:0;width:100%;height:100%}
#oracle-tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:1vw}
.oracle-tile{background:#1b202b;border:2px solid #2c3445;border-radius:12px;padding:.8vh 1vw;display:flex;flex-direction:column}
.oracle-tile b{font-size:clamp(20px,2.9vw,58px);font-weight:900;line-height:1.1}
.oracle-tile span{font-size:clamp(14px,1.6vw,32px);color:#c8c0ae;font-weight:600}
#oracle-advice{font-size:clamp(15px,1.75vw,34px);font-weight:700;color:#ffe2a8;background:#2a2112;border-left:6px solid #f0b541;border-radius:8px;padding:.5vh 1vw}
`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  // ── DOM ─────────────────────────────────────────────────────────────────────
  /** @param {string} tag @param {string} [id] @param {string} [cls] */
  const el = (tag, id, cls) => { const e = document.createElement(tag); if (id) e.id = id; if (cls) e.className = cls; return e; };
  const btn = el('button', 'oracle-btn'); btn.textContent = '🔮'; btn.setAttribute('aria-label', 'Token Oracle');
  const bar = document.getElementById('top-bar');
  const help = document.getElementById('help-btn');
  if (bar) bar.insertBefore(btn, help || null);
  const ov = el('div', 'oracle-ov'); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
  const card = el('div', 'oracle-card');
  const head = el('div', 'oracle-head');
  const title = el('div', 'oracle-title');
  const tWeek = el('button', '', 'oracle-tab'), t5h = el('button', '', 'oracle-tab');
  const x = el('button', 'oracle-x'); x.textContent = '✕'; x.setAttribute('aria-label', 'close');
  head.append(title, tWeek, t5h, x);
  const verdict = el('div', 'oracle-verdict'), sub = el('div', 'oracle-sub');
  const chartBox = el('div', 'oracle-chart'); const cv = el('canvas'); chartBox.appendChild(cv);
  const tiles = el('div', 'oracle-tiles');
  const tileEls = [0, 1, 2, 3].map(() => { const d = el('div', '', 'oracle-tile'); const b = el('b'); const s = el('span'); d.append(b, s); tiles.appendChild(d); return { b, s }; });
  const advice = el('div', 'oracle-advice');
  card.append(head, verdict, sub, chartBox, tiles, advice); ov.appendChild(card); document.body.appendChild(ov);

  // ── i18n + formatting ───────────────────────────────────────────────────────
  const lang = () => (document.documentElement.lang === 'zh' ? 'zh' : (document.documentElement.lang === 'en' ? 'en' : (data && data.lang === 'zh' ? 'zh' : 'en')));
  /** @param {string} k @param {Record<string, string|number>} [v] */
  function T(k, v) {
    const cat = (data && data.i18n && (data.i18n[lang()] || data.i18n.en)) || {};
    let s = cat[k] || (data && data.i18n && data.i18n.en && data.i18n.en[k]) || k;
    if (v) s = s.replace(/\{(\w+)\}/g, (m, n) => (v[n] != null ? String(v[n]) : m));
    return s;
  }
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (t) => { const d = new Date(t * 1000); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const wd = (t) => { try { return new Intl.DateTimeFormat(lang() === 'zh' ? 'zh-CN' : 'en-US', { weekday: 'short' }).format(new Date(t * 1000)); } catch (e) { return ''; } };
  const dayClock = (t) => `${wd(t)} ${clock(t)}`;
  const when = (f, t) => (f.kind === 'five' ? clock(t) : dayClock(t));
  function dur(s) {
    const zh = lang() === 'zh'; const m = Math.max(1, Math.round(s / 60));
    if (m < 60) return zh ? `${m} 分钟` : `${m} min`;
    const h = Math.round(m / 60); if (h < 48) return zh ? `${h} 小时` : `${h} h`;
    const d = Math.floor(h / 24), hh = h % 24; return zh ? `${d} 天${hh ? ` ${hh} 小时` : ''}` : `${d} d${hh ? ` ${hh} h` : ''}`;
  }
  const p1 = (p) => (p >= 10 ? String(Math.round(p)) : p.toFixed(1).replace(/\.0$/, ''));
  const RED = '#ff6a3d', GREEN = '#7ddc5a', GOLD = '#f0b541', TEAL = '#46b3c9', AMBER = '#ffb02e';

  // ── text panel ──────────────────────────────────────────────────────────────
  function renderText() {
    title.textContent = T('oracle.title');
    tWeek.textContent = T('oracle.tabWeek'); t5h.textContent = T('oracle.tab5h');
    tWeek.classList.toggle('on', tab === 'week'); t5h.classList.toggle('on', tab === 'five');
    btn.dataset.tip = T('oracle.btnTip');
    const f = data && data[tab];
    if (!f) {
      verdict.textContent = T('oracle.noData'); verdict.style.color = '#c8c0ae'; sub.textContent = ''; advice.textContent = '';
      tileEls.forEach((t) => { t.b.textContent = '—'; t.s.textContent = ''; }); return;
    }
    const five = f.kind === 'five';
    if (f.runsOut && f.eta != null) {
      verdict.textContent = T(five ? 'oracle.out5h' : 'oracle.outWeek', { eta: when(f, f.eta) });
      verdict.style.color = RED; sub.style.color = '';
      sub.textContent = T('oracle.outSub', { early: dur(f.earlyBy), reset: when(f, f.resetsAt), rate: p1(f.perH || 0) });
    } else {
      verdict.textContent = T(five ? 'oracle.safe5h' : 'oracle.safeWeek');
      verdict.style.color = GREEN;
      sub.textContent = T('oracle.safeSub', { atReset: Math.round(Math.min(f.atReset == null ? f.used : f.atReset, 999)), reset: when(f, f.resetsAt), rate: p1(f.perH || 0) });
      sub.style.color = '';
      if (f.sprint && f.sprint.runsOut && f.sprint.eta != null) {
        sub.textContent = T('oracle.sprint', { rate: p1(f.sprint.perH), eta: when(f, f.sprint.eta) });
        sub.style.color = AMBER;
      }
    }
    const perDay = !five && (f.resetsAt - f.now) >= 86400; // < 1 day left → per hour reads truer
    const budget = perDay ? `${p1(f.budgetPerH * 24)}${T('oracle.perDay')}` : `${p1(f.budgetPerH)}${T('oracle.perH')}`;
    const vals = [
      [`${Math.round(f.used)}%`, T('oracle.used'), f.used >= 80 ? RED : GOLD],
      [`${p1(f.perH || 0)}${T('oracle.perH')}`, T('oracle.rate'), f.runsOut ? RED : TEAL],
      [`≤${budget}`, T('oracle.budget'), GREEN],
      [when(f, f.resetsAt), T('oracle.reset'), '#e8e0d0'],
    ];
    vals.forEach((v, i) => { tileEls[i].b.textContent = v[0]; tileEls[i].b.style.color = v[2]; tileEls[i].s.textContent = v[1]; });
    const tight = f.runsOut || !!(f.sprint && f.sprint.runsOut);
    advice.textContent = T(tight ? 'oracle.adviceOut' : 'oracle.adviceSafe', { budget });
  }

  // ── chart ───────────────────────────────────────────────────────────────────
  function drawChart() {
    const f = data && data[tab];
    const r = chartBox.getBoundingClientRect();
    const W = Math.max(200, r.width), H = Math.max(120, r.height), dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d'); if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const fs = Math.max(14, Math.min(34, W * 0.0175));          // ≥24px at 1920 wide
    const font = (px, w) => `${w || 700} ${px}px "Microsoft YaHei","PingFang SC",system-ui,sans-serif`;
    const L = fs * 3.2, R = fs * 1.2, Tp = fs * 1.6, B = fs * 2.1;
    const pw = W - L - R, ph = H - Tp - B;
    if (!f) return;
    // piecewise time axis: the future always gets ≥24% of the width (a week's last
    // hours would otherwise be a sliver); the "now" line marks the scale break
    const t0 = f.start, t1 = f.resetsAt;
    const futFrac = Math.max((t1 - f.now) / (t1 - t0), Math.min(0.24, f.now > t0 ? 0.24 : 1));
    const xNow = L + pw * (1 - futFrac);
    const X = (t) => (t <= f.now ? L + ((t - t0) / Math.max(1, f.now - t0)) * (xNow - L) : xNow + ((t - f.now) / Math.max(1, t1 - f.now)) * (L + pw - xNow)), Y = (u) => Tp + ph - (Math.min(100, Math.max(0, u)) / 100) * ph;
    const label = (txt, x, y, color, align, px, plate) => {
      g.font = font(px || fs); g.textAlign = align || 'left'; g.textBaseline = 'middle';
      if (plate) {
        const w = g.measureText(txt).width, pad = (px || fs) * 0.35;
        const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
        g.fillStyle = 'rgba(10,12,18,.88)'; g.fillRect(x0 - pad, y - (px || fs) * 0.72, w + pad * 2, (px || fs) * 1.44);
      }
      g.lineWidth = Math.max(3, (px || fs) * 0.14); g.strokeStyle = '#05070a'; g.strokeText(txt, x, y);
      g.fillStyle = color; g.fillText(txt, x, y);
    };
    // future zone tint
    g.fillStyle = 'rgba(70,179,201,.07)'; g.fillRect(xNow, Tp, L + pw - xNow, ph);
    // grid + y labels
    g.lineWidth = 1;
    [0, 25, 50, 75].forEach((u) => { g.strokeStyle = 'rgba(255,255,255,.09)'; g.beginPath(); g.moveTo(L, Y(u)); g.lineTo(L + pw, Y(u)); g.stroke(); label(`${u}%`, L - fs * 0.4, Y(u), '#9aa4b8', 'right', fs * 0.85); });
    // x ticks: days (week) or hours (5h)
    const step = f.kind === 'five' ? 3600 : 86400;
    g.font = font(fs * 0.9);
    const resetTxt = `${when(f, t1)} ${T('oracle.reset')}`;
    const resetLeft = X(t1) - fs * 0.3 - g.measureText(resetTxt).width - fs * 0.6;
    const d0 = new Date(t0 * 1000); if (f.kind === 'five') d0.setMinutes(0, 0, 0); else d0.setHours(0, 0, 0, 0);
    for (let t = d0.getTime() / 1000 + step; t < t1; t += step) {
      const xx = X(t); g.strokeStyle = 'rgba(255,255,255,.07)'; g.beginPath(); g.moveTo(xx, Tp); g.lineTo(xx, Tp + ph); g.stroke();
      const lx = f.kind === 'five' ? xx : X(Math.min(t + 43200, t1)), txt = f.kind === 'five' ? clock(t) : wd(t);
      g.font = font(fs * 0.9);
      if (lx + g.measureText(txt).width / 2 < resetLeft) label(txt, lx, Tp + ph + fs * 1.05, '#c8c0ae', 'center', fs * 0.9);
    }
    // cap line
    g.strokeStyle = RED; g.lineWidth = Math.max(2, fs * 0.12); g.setLineDash([]);
    g.beginPath(); g.moveTo(L, Y(100)); g.lineTo(L + pw, Y(100)); g.stroke();
    label(T('oracle.cap'), L + fs * 0.4, Y(100) - fs * 0.85, RED, 'left', fs * 0.95, true);
    // history (area + line)
    const pts = (f.points || []).filter((p) => p[0] >= t0 - 60 && p[0] <= f.now + 60).map((p) => [p[0], p[1]]);
    pts.push([f.now, f.used]);
    if (pts.length > 1) {
      const grad = g.createLinearGradient(0, Tp, 0, Tp + ph); grad.addColorStop(0, 'rgba(240,181,65,.45)'); grad.addColorStop(1, 'rgba(240,181,65,.03)');
      g.beginPath(); g.moveTo(X(pts[0][0]), Y(0)); pts.forEach((p) => g.lineTo(X(p[0]), Y(p[1]))); g.lineTo(X(f.now), Y(0)); g.closePath(); g.fillStyle = grad; g.fill();
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
      g.strokeStyle = GOLD; g.lineWidth = Math.max(3, fs * 0.17); g.lineJoin = 'round'; g.stroke();
    }
    // projection (animated draw-in unless calm)
    const end = f.runsOut && f.eta != null ? Math.min(f.eta, t1) : t1;
    const endU = f.runsOut ? 100 : Math.min(100, f.atReset == null ? f.used : f.atReset);
    const k = calm() ? 1 : anim;
    const px = X(f.now) + (X(end) - X(f.now)) * k, py = Y(f.used) + (Y(endU) - Y(f.used)) * k;
    if (f.perH != null) {
      g.setLineDash([fs * 0.6, fs * 0.45]); g.strokeStyle = f.runsOut ? RED : GREEN; g.lineWidth = Math.max(3, fs * 0.17);
      g.beginPath(); g.moveTo(X(f.now), Y(f.used)); g.lineTo(px, py); g.stroke(); g.setLineDash([]);
    }
    // weekly sprint projection (last-hour pace) — amber, to the cap or the reset
    if (f.sprint && k >= 1) {
      const sEnd = f.sprint.eta != null ? Math.min(f.sprint.eta, t1) : t1;
      const sU = Math.min(100, f.used + f.sprint.perH * ((sEnd - f.now) / 3600));
      g.setLineDash([fs * 0.35, fs * 0.35]); g.strokeStyle = AMBER; g.lineWidth = Math.max(3, fs * 0.15);
      g.beginPath(); g.moveTo(X(f.now), Y(f.used)); g.lineTo(X(sEnd), Y(sU)); g.stroke(); g.setLineDash([]);
      if (f.sprint.runsOut && f.sprint.eta != null) {
        g.fillStyle = AMBER; g.beginPath(); g.arc(X(sEnd), Y(100), fs * 0.36, 0, Math.PI * 2); g.fill();
        label(`⚡ ${when(f, f.sprint.eta)}`, X(sEnd) - fs * 0.6, Y(100) + fs * 1.1, AMBER, 'right', fs * 0.95, true);
      }
    }
    // dry band (eta → reset)
    if (f.runsOut && f.eta != null && k >= 1) {
      const xa = X(f.eta), xb = X(t1);
      g.fillStyle = 'rgba(255,90,60,.16)'; g.fillRect(xa, Tp, xb - xa, ph);
      g.save(); g.beginPath(); g.rect(xa, Tp, xb - xa, ph); g.clip(); g.strokeStyle = 'rgba(255,90,60,.35)'; g.lineWidth = 2;
      for (let s = xa - ph; s < xb; s += fs * 0.9) { g.beginPath(); g.moveTo(s, Tp + ph); g.lineTo(s + ph, Tp); g.stroke(); }
      g.restore();
      g.fillStyle = RED; g.beginPath(); g.arc(xa, Y(100), fs * 0.42, 0, Math.PI * 2); g.fill();
      g.font = font(fs * 1.15);
      const dw = g.measureText(T('oracle.dry', { dur: dur(f.earlyBy) })).width / 2 + fs * 0.5;
      const midX = Math.max(L + dw, Math.min(L + pw - dw, (xa + xb) / 2));
      label(T('oracle.dry', { dur: dur(f.earlyBy) }), midX, Tp + ph * 0.42, '#ffd2c4', 'center', fs * 1.15, true);
      label(T('oracle.runsOut', { eta: when(f, f.eta) }), Math.max(L + fs * 5, xa - fs * 0.6), Y(100) + fs * 1.1, RED, 'right', fs, true);
    } else if (!f.runsOut && f.perH != null && k >= 1) {
      label(`≈${Math.round(endU)}%`, X(t1) - fs * 0.5, Y(endU) - fs * 0.9, GREEN, 'right', fs * 1.05, true);
    }
    // now marker
    const nx = X(f.now), ny = Y(f.used);
    g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 2; g.setLineDash([4, 5]); g.beginPath(); g.moveTo(nx, Tp); g.lineTo(nx, Tp + ph); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#fff'; g.beginPath(); g.arc(nx, ny, fs * 0.36, 0, Math.PI * 2); g.fill();
    g.strokeStyle = GOLD; g.lineWidth = 3; g.stroke();
    label(`${T('oracle.now')} ${Math.round(f.used)}%`, nx - fs * 0.6, ny - fs * 1.05, '#ffffff', 'right', fs * 1.1, true);
    // reset marker
    g.strokeStyle = TEAL; g.lineWidth = Math.max(2, fs * 0.12); g.beginPath(); g.moveTo(X(t1), Tp); g.lineTo(X(t1), Tp + ph); g.stroke();
    label(`${when(f, t1)} ${T('oracle.reset')}`, X(t1) - fs * 0.3, Tp + ph + fs * 1.05 + (f.kind === 'five' ? 0 : 0), TEAL, 'right', fs * 0.9, true);
  }

  function render() { if (!open) return; renderText(); drawChart(); }

  function animate() {
    if (calm()) { anim = 1; render(); return; }
    anim = 0; const t0 = performance.now();
    const step = (now) => { anim = Math.min(1, (now - t0) / 1200); anim = 1 - Math.pow(1 - anim, 3); render(); if (anim < 1 && open) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  async function poll() {
    try {
      const r = await fetch('/oracle'); if (!r.ok) return;
      data = await r.json();
      const warn = !!((data.five && data.five.runsOut && data.five.used >= 10) || (data.week && data.week.runsOut));
      btn.classList.toggle('warn', warn);
      btn.dataset.tip = T('oracle.btnTip');
      if (lastWarn === false && warn && window.SlimeArena && window.SlimeArena.pushLog) {
        const f = data.five && data.five.runsOut ? data.five : data.week;
        window.SlimeArena.pushLog('🔮 ' + T(f.kind === 'five' ? 'oracle.out5h' : 'oracle.outWeek', { eta: when(f, f.eta) }));
      }
      lastWarn = warn;
      render();
    } catch (e) { /* fail-soft */ }
  }

  function setOpen(v) {
    open = v; ov.classList.toggle('on', v);
    if (v) { poll().then(animate); clearInterval(timer); timer = setInterval(poll, 20000); }
    else { clearInterval(timer); timer = setInterval(poll, 60000); }
  }
  btn.addEventListener('click', () => setOpen(!open));
  x.addEventListener('click', () => setOpen(false));
  ov.addEventListener('click', (e) => { if (e.target === ov) setOpen(false); });
  tWeek.addEventListener('click', () => { tab = 'week'; animate(); });
  t5h.addEventListener('click', () => { tab = 'five'; animate(); });
  document.addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.key === 'o' || e.key === 'O') setOpen(!open);
    else if (e.key === 'Escape' && open) setOpen(false);
  });
  window.addEventListener('resize', render);
  poll();
  timer = setInterval(poll, 60000);
  if (qs.has('oracle')) setOpen(true);
  window.SlimeOracle = { open: () => setOpen(true), close: () => setOpen(false), tab: (t) => { tab = t === 'five' ? 'five' : 'week'; animate(); }, poll };
})();
