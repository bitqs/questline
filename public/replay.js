'use strict';
/* Slime Replay — 9:16 (1080×1920) highlight video renderer.
   Pure function of time: draw(t) paints the whole frame from the replay data,
   so window.__seek(t) is exact and capture runs at a steady 30 fps no matter
   how slow the capture is. Data comes from scripts/replay.js via __load(data)
   (or window.__REPLAY_DATA when the HTML is written as a standalone preview).
   All text is drawn on the canvas (fillText) — no event data touches the DOM.
   Douyin safe zone: must-read text stays in x 90–910, y 300–1420; the edges
   (top 15 %, bottom 25 %, right button column) only carry decoration. */
(function () {
  const W = 1080, H = 1920, CX = 500;                 // CX: centre of the safe zone (right column avoided)
  const SAFE = { l: 90, r: 910, t: 300, b: 1420 };
  const cv = /** @type {HTMLCanvasElement} */ (document.getElementById('stage'));
  const g = cv.getContext('2d');
  const FONT = '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';
  const P = { bg: '#141826', bg2: '#232a3d', gold: '#f0b541', ember: '#e8842c', red: '#e04848',
    bone: '#f4ecdc', steel: '#7fa8c0', dark: '#2e3547', green: '#6abe30', ink: '#0b0d14', sub: '#a9b8d6' };
  const params = new URLSearchParams(location.search);
  let CALM = params.has('calm') || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  // ── sprites (mirrors public/arena.js KNIGHT; boss/minions via SlimeDesigns from minions.js) ──
  const KNIGHT = [
    [0,0,0,2,2,2,2,2,0,0,0,0],[0,0,2,3,3,3,3,3,2,0,0,0],[0,0,2,3,1,3,1,3,2,0,0,0],[0,0,2,3,3,3,3,3,2,0,0,0],
    [0,2,2,2,2,2,2,2,2,2,0,0],[0,1,1,2,1,1,1,2,1,1,0,0],[0,1,2,2,2,2,2,2,2,1,0,0],[0,1,2,1,2,2,2,1,2,1,0,0],
    [0,2,2,1,2,2,2,1,2,2,0,0],[0,0,1,1,2,2,2,1,1,0,0,0],[0,0,1,1,4,4,4,1,1,0,0,0],[0,0,1,4,4,4,4,4,1,0,0,0],
    [0,2,1,4,0,0,0,4,1,2,0,0],[0,2,2,0,0,0,0,0,2,2,0,0],
  ];
  const KNIGHT_COLORS = ['', P.steel, P.gold, P.bone, P.dark];
  const BOSS_FALLBACK = [
    [0,0,0,1,1,1,1,1,1,1,1,1,1,0,0,0],[0,0,1,1,1,1,1,1,1,1,1,1,1,1,0,0],[0,1,1,2,1,1,2,1,1,2,1,1,2,1,1,0],
    [0,1,1,2,2,1,2,2,1,2,2,1,2,2,1,0],[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
    [1,1,2,1,1,1,1,1,1,1,1,1,1,2,1,1],[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],[0,1,1,1,3,1,1,1,1,1,1,3,1,1,1,0],
    [0,1,1,1,3,3,3,3,3,3,3,3,1,1,1,0],[0,0,1,1,1,1,1,1,1,1,1,1,1,1,0,0],[0,0,1,1,1,1,1,1,1,1,1,1,1,1,0,0],
    [0,0,0,1,1,1,1,1,1,1,1,1,1,0,0,0],[0,0,0,0,1,1,1,1,1,1,1,1,0,0,0,0],
  ];
  // chest 14×11: 1 dark wood, 2 wood, 3 gold band, 4 lock, 5 highlight
  const CHEST_LID = [
    [0,0,1,1,1,1,1,1,1,1,1,1,0,0],[0,1,2,2,2,5,2,2,5,2,2,2,1,0],[1,2,2,2,2,2,2,2,2,2,2,2,2,1],
    [1,3,3,3,3,3,4,4,3,3,3,3,3,1],
  ];
  const CHEST_BODY = [
    [1,2,2,2,2,2,4,4,2,2,2,2,2,1],[1,2,5,2,2,2,4,4,2,2,2,5,2,1],[1,3,3,3,3,3,3,3,3,3,3,3,3,1],
    [1,2,2,2,2,2,2,2,2,2,2,2,2,1],[1,2,2,5,2,2,2,2,2,2,5,2,2,1],[1,3,3,3,3,3,3,3,3,3,3,3,3,1],[0,1,1,1,1,1,1,1,1,1,1,1,1,0],
  ];
  const CHEST_COLORS = { silver: ['', '#3a2a1c', '#7a5634', '#c9d3dc', '#5b6670', '#a07850'],
    gold: ['', '#3a2a1c', '#7a5634', '#f0b541', '#a4421c', '#a07850'],
    jackpot: ['', '#2a1c3a', '#6a3a8a', '#ffd84a', '#e04848', '#9a6ac0'] };

  /** @param {number[][]} mat @param {string[]} colors */
  function sprite(mat, colors) {
    const c = document.createElement('canvas');
    c.width = mat[0].length; c.height = mat.length;
    const x = c.getContext('2d');
    mat.forEach((row, r) => row.forEach((v, k) => { if (v) { x.fillStyle = colors[v]; x.fillRect(k, r, 1, 1); } }));
    return c;
  }
  /** silhouette copy of a sprite in one colour (hit flash / shadow / dead) */
  function tint(src, color) {
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    const x = c.getContext('2d');
    x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
    return c;
  }
  function seedFromName(name) {
    let h = 2166136261; const s = String(name || '');
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return (h >>> 0) || 1;
  }
  function slimeSprite(seed) {
    if (window.SlimeDesigns) { const d = SlimeDesigns.designFor(seed); return { img: sprite(d.mat, SlimeDesigns.PALETTES[d.pal]), mat: d.mat, pal: SlimeDesigns.PALETTES[d.pal] }; }
    const cols = ['', P.green, '#4a8a20', P.bone];
    return { img: sprite(BOSS_FALLBACK, cols), mat: BOSS_FALLBACK, pal: cols };
  }

  // ── math helpers ───────────────────────────────────────────────────────────
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const prog = (t, a, d) => clamp((t - a) / d, 0, 1);
  const eOut = (k) => 1 - Math.pow(1 - k, 3);
  const eBack = (k) => { const c = 1.9; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); };
  const hash = (i, s) => { let h = Math.imul((i + 1) ^ Math.imul(s + 7, 0x9e3779b1), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return (h >>> 0) / 4294967296; };

  // ── text ───────────────────────────────────────────────────────────────────
  /** Outlined, plate-free text. Auto-shrinks to maxW. Returns the size used. */
  function text(str, x, y, size, color, o = {}) {
    str = String(str);
    let sz = size;
    g.font = `${o.weight || 900} ${sz}px ${FONT}`;
    const maxW = o.maxW || (SAFE.r - SAFE.l);
    const w0 = g.measureText(str).width;
    if (w0 > maxW) { sz = Math.floor(sz * maxW / w0); g.font = `${o.weight || 900} ${sz}px ${FONT}`; }
    g.textAlign = o.align || 'center'; g.textBaseline = 'middle';
    g.save();
    g.globalAlpha *= o.alpha == null ? 1 : o.alpha;
    if (o.scale && o.scale !== 1) { g.translate(x, y); g.scale(o.scale, o.scale); g.translate(-x, -y); }
    if (o.glow) { g.shadowColor = o.glow; g.shadowBlur = sz * 0.35; }
    g.lineJoin = 'round';
    g.lineWidth = o.stroke == null ? Math.max(6, sz * 0.14) : o.stroke;
    g.strokeStyle = o.strokeColor || P.ink;
    if (g.lineWidth > 0) g.strokeText(str, x, y);
    g.shadowBlur = 0;
    if (o.grad) { const gr = g.createLinearGradient(0, y - sz / 2, 0, y + sz / 2); o.grad.forEach((c, i) => gr.addColorStop(i / (o.grad.length - 1), c)); g.fillStyle = gr; }
    else g.fillStyle = color;
    g.fillText(str, x, y);
    g.restore();
    return sz;
  }
  function plate(x, y, w, h, r, fill, alpha) {
    g.save(); g.globalAlpha *= alpha == null ? 1 : alpha; g.fillStyle = fill;
    g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); g.restore();
  }

  // ── data ───────────────────────────────────────────────────────────────────
  let D = null, S = null, SC = null, PL = null;
  const SPR = {};
  let scenes = {};
  function load(data) {
    D = data; S = data.summary; SC = data.schedule; PL = data.plan;
    if (data.calm) CALM = true;
    scenes = Object.fromEntries(PL.scenes.map((s) => [s.id, s]));
    SPR.hero = sprite(KNIGHT, KNIGHT_COLORS);
    const b = slimeSprite(seedFromName(S.bossName || 'boss'));
    SPR.boss = b.img; SPR.bossMat = b.mat; SPR.bossPal = b.pal;
    SPR.bossWhite = tint(b.img, '#ffffff'); SPR.bossRed = tint(b.img, '#ff3030'); SPR.bossShadow = tint(b.img, '#000000');
    SPR.minions = []; SPR.minionsDead = [];
    for (let i = 0; i < 12; i++) { const m = slimeSprite(seedFromName('minion:' + i)).img; SPR.minions.push(m); SPR.minionsDead.push(tint(m, '#4a5068')); }
    const tier = (S.chest && S.chest.tier) || 'gold';
    SPR.lid = sprite(CHEST_LID, CHEST_COLORS[tier] || CHEST_COLORS.gold);
    SPR.chest = sprite(CHEST_BODY, CHEST_COLORS[tier] || CHEST_COLORS.gold);
    window.__duration = PL.duration;
    const fontsReady = document.fonts && document.fonts.load
      ? Promise.all([document.fonts.load(`900 120px ${FONT}`, '改了行代码0123456789'), document.fonts.load(`700 60px ${FONT}`, '战报')]).catch(() => {})
      : Promise.resolve();
    return fontsReady.then(() => { draw(0); return { duration: PL.duration }; });
  }
  const str = (k, fb) => (D && D.strings && D.strings[k]) || fb || k;
  const fill = (tpl, v) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? String(v[k]) : m));

  // ── shared layers ──────────────────────────────────────────────────────────
  const CODE = ['const total = sum(cart)', 'if (!coupon) return', 'expect(total).toBe(42)', 'await order.save()', 'fix: rounding', '+ tax = round(sub*r)', '✓ 128 passed', 'git commit -m "fix"', 'return { ok: true }', '- legacyTotal()'];
  function background(t, mood) {
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, mood === 'gold' ? '#2a2013' : '#10131e'); gr.addColorStop(0.55, mood === 'gold' ? '#1c1a20' : P.bg); gr.addColorStop(1, '#0a0c12');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // stars (slow drift + twinkle)
    for (let i = 0; i < 90; i++) {
      const x = (hash(i, 1) * W + t * (6 + hash(i, 2) * 10)) % W, y = hash(i, 3) * H * 0.8;
      const a = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(t * (1 + hash(i, 4) * 3) + i));
      g.fillStyle = `rgba(255,255,255,${a * 0.6})`; const s = hash(i, 5) < 0.15 ? 4 : 2; g.fillRect(x | 0, y | 0, s, s);
    }
    // code rain lives in the edges only (top band + bottom band = UI-covered zones)
    g.save(); g.font = `600 30px Consolas, "Cascadia Mono", monospace`; g.textAlign = 'left'; g.textBaseline = 'middle';
    for (let i = 0; i < 16; i++) {
      const lane = i % 2 ? 'b' : 't';
      const y = lane === 't' ? 60 + (i % 4) * 52 : 1530 + (i % 6) * 62;
      const speed = 60 + hash(i, 6) * 90, len = 520;
      const x = ((hash(i, 7) * (W + len) + t * speed) % (W + len)) - len;
      g.fillStyle = `rgba(127,168,192,${0.10 + hash(i, 8) * 0.12})`;
      g.fillText(CODE[i % CODE.length], x, y);
    }
    g.restore();
    // vignette
    const v = g.createRadialGradient(CX, H * 0.46, H * 0.25, CX, H * 0.46, H * 0.75);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = v; g.fillRect(0, 0, W, H);
  }
  function floor(alpha) {
    g.save(); g.globalAlpha = alpha;
    const gr = g.createLinearGradient(0, 1250, 0, 1500); gr.addColorStop(0, '#2e3547'); gr.addColorStop(1, 'rgba(20,24,38,0)');
    g.fillStyle = gr; g.fillRect(0, 1250, W, 250);
    g.fillStyle = '#4a5570'; g.fillRect(0, 1250, W, 5);
    for (let x = 0; x < W; x += 64) { g.fillStyle = 'rgba(10,12,20,0.5)'; g.fillRect(x, 1255, 4, 18); }
    // dais under the boss
    g.fillStyle = '#1d222c'; g.beginPath(); g.ellipse(580, 1190, 300, 46, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#3a4456'; g.beginPath(); g.ellipse(580, 1180, 290, 38, 0, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  function drawSprite(img, cx, footY, scale, o = {}) {
    const w = img.width * scale, h = img.height * scale;
    g.save(); g.imageSmoothingEnabled = false; g.globalAlpha *= o.alpha == null ? 1 : o.alpha;
    const sx = o.sx || 1, sy = o.sy || 1;
    g.translate(cx, footY); g.scale(sx * (o.flip ? -1 : 1), sy); g.rotate(o.rot || 0);
    g.drawImage(img, -w / 2, -h, w, h);
    g.restore();
    return { w, h };
  }
  const BOSS_SCALE = () => Math.min(30, 430 / SPR.boss.width);
  function boss(t, o = {}) {
    const sc = BOSS_SCALE(), breathe = 1 + 0.03 * Math.sin(t * 4.2);
    const cx = 580 + (o.dx || 0), fy = 1180 + (o.dy || 0);
    g.save(); g.globalAlpha = 0.35; g.fillStyle = '#000'; g.beginPath(); g.ellipse(cx, 1184, SPR.boss.width * sc * 0.45, 22, 0, 0, Math.PI * 2); g.fill(); g.restore();
    drawSprite(SPR.boss, cx, fy, sc, { sx: (2 - breathe) * (o.sx || 1), sy: breathe * (o.sy || 1), alpha: o.alpha });
    if (o.flash > 0) drawSprite(SPR.bossWhite, cx, fy, sc, { sx: (2 - breathe) * (o.sx || 1), sy: breathe * (o.sy || 1), alpha: o.flash * (o.alpha == null ? 1 : o.alpha) });
    if (o.red > 0) drawSprite(SPR.bossRed, cx, fy, sc, { sx: (2 - breathe), sy: breathe, alpha: o.red });
  }
  function hero(t, o = {}) {
    const bob = Math.abs(Math.sin(t * 6)) * 8;
    drawSprite(SPR.hero, 210 + (o.dx || 0), 1330 - bob + (o.dy || 0), 13, { rot: o.rot || 0 });
  }
  /** Boss HP bar inside the safe zone: label + % in ≥40 px type */
  function hpBar(pct, alpha, blink) {
    const x = 120, y = 455, w = 760, h = 46;
    g.save(); g.globalAlpha = alpha;
    plate(x - 10, y - 66, w + 20, h + 82, 18, 'rgba(8,10,16,0.72)');
    text(str('replay.hp', 'Boss 血量'), x + 4, y - 32, 40, P.sub, { align: 'left', weight: 700, stroke: 0 });
    text(`${Math.round(pct)}%`, x + w - 4, y - 32, 48, pct > 50 ? P.green : pct > 20 ? P.gold : P.red, { align: 'right', stroke: 0 });
    g.fillStyle = '#0b0d12'; g.fillRect(x, y, w, h);
    const col = pct > 50 ? P.green : pct > 20 ? P.gold : P.red;
    g.globalAlpha = alpha * (blink ? 0.55 + 0.45 * Math.abs(Math.sin(blink * 9)) : 1);
    g.fillStyle = col; g.fillRect(x, y, w * clamp(pct, 0, 100) / 100, h);
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(x, y, w * clamp(pct, 0, 100) / 100, 8);
    g.globalAlpha = alpha; g.strokeStyle = P.gold; g.lineWidth = 4; g.strokeRect(x - 2, y - 2, w + 4, h + 4);
    g.restore();
  }
  function burst(cx, cy, age, n, seed, o = {}) {
    if (age < 0 || age > (o.life || 0.9)) return;
    const life = o.life || 0.9, k = age / life, cols = o.colors || [P.gold, P.bone, P.ember];
    for (let i = 0; i < n; i++) {
      const a = hash(i, seed) * Math.PI * 2, v = (o.speed || 900) * (0.35 + hash(i, seed + 1) * 0.65);
      const x = cx + Math.cos(a) * v * age, y = cy + Math.sin(a) * v * age + (o.grav || 900) * age * age;
      const s = (o.size || 14) * (1 - k * 0.6);
      g.globalAlpha = 1 - k; g.fillStyle = cols[i % cols.length]; g.fillRect(x - s / 2, y - s / 2, s, s);
    }
    g.globalAlpha = 1;
  }
  function ring(cx, cy, age, life, r0, r1, color, wid) {
    if (age < 0 || age > life) return;
    const k = eOut(age / life);
    g.save(); g.globalAlpha = 1 - age / life; g.strokeStyle = color; g.lineWidth = wid * (1 - age / life) + 2;
    g.beginPath(); g.arc(cx, cy, lerp(r0, r1, k), 0, Math.PI * 2); g.stroke(); g.restore();
  }
  function shake(t, at, amp, dur) {
    if (CALM) return [0, 0];
    const k = 1 - prog(t, at, dur); if (k <= 0 || t < at) return [0, 0];
    return [Math.sin(t * 91) * amp * k, Math.cos(t * 73) * amp * k];
  }
  function flash(t, at, dur, color) {
    const k = prog(t, at, dur); if (t < at || k >= 1) return;
    g.save(); g.globalAlpha = (CALM ? 0.25 : 0.85) * (1 - k); g.fillStyle = color || '#fff'; g.fillRect(0, 0, W, H); g.restore();
  }
  function title(s, t, at, color) {
    const k = eBack(prog(t, at, 0.35));
    text(s, CX, 345, 68, color || P.bone, { scale: 0.6 + 0.4 * k, alpha: prog(t, at, 0.15), maxW: 800 });
  }

  // ── scenes (lt = time inside the scene) ────────────────────────────────────
  const R = {};
  R.hook = (t, lt) => {
    const c = D.claim;
    const punch = eBack(prog(lt, 0, 0.32));                     // frame 0 already legible (scale 1.18)
    const [sx, sy] = shake(lt, 0, 18, 0.45);
    g.save(); g.translate(sx, sy);
    // speed lines radiating from the number
    g.save(); g.globalAlpha = 0.5 * (1 - prog(lt, 0.2, 1.4));
    for (let i = 0; i < 28; i++) {
      const a = hash(i, 11) * Math.PI * 2, r0 = 260 + ((lt * 1400 + hash(i, 12) * 600) % 700);
      g.strokeStyle = i % 3 ? 'rgba(240,181,65,0.7)' : 'rgba(255,255,255,0.8)'; g.lineWidth = 6;
      g.beginPath(); g.moveTo(CX + Math.cos(a) * r0, 900 + Math.sin(a) * r0); g.lineTo(CX + Math.cos(a) * (r0 + 120), 900 + Math.sin(a) * (r0 + 120)); g.stroke();
    }
    g.restore();
    ring(CX, 900, lt, 0.7, 120, 620, P.gold, 30);
    text(c.pre, CX, 690, 84, P.bone, { scale: 1.08 - 0.08 * punch, maxW: 760 });
    const zoom = 1.1 - 0.1 * punch + 0.015 * Math.sin(lt * 7);   // frame 0 still inside x 80–920
    text(c.big, CX, 905, 290, P.gold, { scale: zoom, grad: ['#fff4c2', '#f0b541', '#e8842c'], glow: 'rgba(240,181,65,0.8)', stroke: 22, maxW: 740 });
    text(c.post, CX, 1120, 110, P.bone, { scale: 1.08 - 0.08 * punch, maxW: 760 });
    // underline sweep
    const uw = 640 * eOut(prog(lt, 0.15, 0.5));
    g.fillStyle = P.ember; g.fillRect(CX - uw / 2, 1195, uw, 12);
    burst(CX, 905, lt, 46, 21, { speed: 1300, life: 1.1, size: 18 });
    g.restore();
  };
  R.concept = (t, lt, sc) => {
    const B = PL.beat;
    // 1) layout change: the claim collapses into a header pill
    const k = eOut(prog(lt, 0, 0.35));
    plate(CX - 390, 310, 780, 92, 46, 'rgba(240,181,65,0.16)', k);
    text(`${D.claim.pre} ${D.claim.big} ${D.claim.post}`, CX, 356, 50, P.gold, { alpha: k, maxW: 740, stroke: 8 });
    // arena slides up
    const up = (1 - eOut(prog(lt, 0, 0.5))) * 500;
    g.save(); g.translate(0, up);
    floor(1); boss(t, { flash: strikeFlash(lt, B) }); hero(t, { dx: lunge(lt, B) });
    g.restore();
    // 2) the one memory point: 1 line of code = 1 hit
    const m = prog(lt, 2 * B, 0.3);
    if (m > 0) {
      plate(SAFE.l, 470, SAFE.r - SAFE.l, 300, 30, 'rgba(8,10,16,0.82)', m);
      text(str('replay.concept.a', '改 1 行代码'), CX, 560, 100, P.bone, { scale: 0.7 + 0.3 * eBack(m), alpha: m });
      text(str('replay.concept.b', '= 砍 Boss 1 刀'), CX, 685, 100, P.gold, { scale: 0.7 + 0.3 * eBack(prog(lt, 2.5 * B, 0.3)), alpha: prog(lt, 2.5 * B, 0.2), glow: 'rgba(240,181,65,0.6)' });
    }
    // flying code line → boss, on the beat
    for (let i = 0; i < 4; i++) {
      const at = (2 + i) * B, a = lt - at;
      if (a >= 0 && a < 0.28) {
        const x = lerp(300, 560, a / 0.28), y = lerp(1170, 960, a / 0.28);
        text(CODE[i], x, y, 40, P.steel, { weight: 700, stroke: 6, maxW: 600 });
      }
      if (a >= 0.28) {
        const ha = a - 0.28;
        burst(580, 960, ha, 18, 40 + i, { speed: 700, life: 0.5, size: 12 });
        if (ha < 0.7) text('−1', 700 + i * 30, 900 - ha * 220, 72, P.red, { alpha: 1 - ha / 0.7, stroke: 10 });
      }
    }
    text(str('replay.concept.sub', 'Slime：把写代码变成打 Boss'), CX, 1385, 46, P.sub, { alpha: prog(lt, 3 * B, 0.3), weight: 700, stroke: 8 });
    void sc;
  };
  function lunge(lt, B) { let d = 0; for (let i = 0; i < 4; i++) { const a = lt - ((2 + i) * B); if (a > 0 && a < 0.3) d = Math.sin((a / 0.3) * Math.PI) * 90; } return d; }
  function strikeFlash(lt, B) { let f = 0; for (let i = 0; i < 4; i++) { const a = lt - ((2 + i) * B + 0.28); if (a > 0 && a < 0.12) f = (1 - a / 0.12) * 0.7; } return CALM ? 0 : f; }

  R.boss = (t, lt) => {
    const land = SC.bossLand - scenes.boss.at;
    const drop = eOut(prog(lt, 0, land)) ;
    const [sx, sy] = shake(lt, land, 26, 0.5);
    g.save(); g.translate(sx, sy);
    floor(1);
    const squash = lt > land ? 1 + 0.18 * Math.exp(-(lt - land) * 9) * Math.cos((lt - land) * 30) : 1;
    boss(t, { dy: -(1 - drop) * 1300, sx: squash, sy: 2 - squash });
    hero(t);
    ring(580, 1180, lt - land, 0.7, 60, 520, P.ember, 26);
    burst(580, 1180, lt - land, 40, 51, { speed: 800, life: 0.9, colors: ['#8a7c64', '#a89a7e', P.bone], grav: 1400 });
    g.restore();
    title(str('replay.boss.title', 'BOSS 登场'), lt, land - 0.1, P.red);
    hpBar(100, prog(lt, land, 0.3));
    const nk = prog(lt, land + 0.15, 0.3);
    const name = D.private ? str('replay.boss.hidden', '神秘 Boss') : S.bossName;
    plate(SAFE.l, 1338, SAFE.r - SAFE.l, 100, 24, 'rgba(8,10,16,0.82)', nk);
    text(name, CX, 1388, 60, P.bone, { alpha: nk, scale: 0.8 + 0.2 * eBack(nk), maxW: 760 });
  };
  R.combo = (t, lt) => {
    const hits = SC.combo;
    let cur = null, idx = -1;
    for (let i = 0; i < hits.length; i++) if (hits[i].at <= t) { cur = hits[i]; idx = i; }
    const hp = cur ? cur.hp : SC.hpBeforeStreak;
    const sinceHit = cur ? t - cur.at : 9;
    const [sx, sy] = shake(sinceHit, 0, 8, 0.12);
    g.save(); g.translate(sx, sy);
    floor(1);
    boss(t, { flash: CALM ? 0 : Math.max(0, 1 - sinceHit / 0.09) * 0.6 });
    hero(t, { dx: sinceHit < 0.12 ? Math.sin(sinceHit / 0.12 * Math.PI) * 120 : 0 });
    g.restore();
    // damage floaters (last 6 hits)
    for (let i = Math.max(0, idx - 5); i <= idx; i++) {
      const h = hits[i], a = t - h.at; if (a < 0 || a > 0.75) continue;
      const x = 700 + (hash(i, 61) - 0.5) * 200, y = 1100 - a * 260 - hash(i, 62) * 80;
      text(`−${h.dmg}`, clamp(x, 560, 780), y, 70, '#ff6b5b', { alpha: 1 - a / 0.75, stroke: 10, scale: 1 + 0.4 * Math.max(0, 1 - a / 0.1) });
      burst(580, 960, a, 10, 70 + i, { speed: 650, life: 0.4, size: 10 });
    }
    title(str('replay.combo.title', '最强连击'), lt, 0, P.gold);
    hpBar(hp, 1);
    // the focal number
    const n = cur ? cur.combo : 0;
    const pop = 1 + 0.22 * Math.max(0, 1 - sinceHit / 0.12);
    if (n > 0) {
      text(`×${n}`, CX, 720, 230, P.gold, { scale: pop, grad: ['#fff4c2', '#f0b541', '#e8842c'], glow: 'rgba(240,181,65,0.7)', stroke: 18 });
      text(str('replay.combo.unit', '连击'), CX, 870, 64, P.bone, { stroke: 10 });
    }
    const end = hits.length ? hits[hits.length - 1].at : scenes.combo.at;
    const e = prog(t, end + 0.25, 0.3);
    if (e > 0) {
      plate(SAFE.l, 1338, SAFE.r - SAFE.l, 100, 24, 'rgba(8,10,16,0.82)', e);
      text(fill(str('replay.combo.done', '{n} 刀不断 · 共 {lines} 行'), { n: S.bestCombo, lines: S.streak.reduce((a, h) => a + h.dmg, 0) }), CX, 1388, 54, P.bone, { alpha: e, scale: 0.85 + 0.15 * eBack(e), maxW: 780 });
    }
  };
  R.kills = (t, lt) => {
    const ks = SC.kills, n = ks.length;
    title(str('replay.kills.title', '测试通过 · 斩杀小怪'), lt, 0, P.green);
    hpBar(SC.hpAfterStreak, 1);
    floor(0.6);
    const cols = n > 8 ? 4 : Math.min(4, n), rows = Math.ceil(n / cols), cell = 190;
    let dead = 0;
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / cols), c = i % cols;
      const rowN = Math.min(cols, n - r * cols);
      const x = CX - ((rowN - 1) * cell) / 2 + c * cell, y = 770 + r * 230 - ((rows - 1) * 115);
      const appear = eBack(prog(lt, i * 0.06, 0.3));
      const killedAt = ks[i] - scenes.kills.at, a = lt - killedAt;
      const img = a >= 0 ? SPR.minionsDead[i % 12] : SPR.minions[i % 12];
      const scl = Math.min(11, 150 / SPR.minions[i % 12].width) * appear;
      const squash = a >= 0 && a < 0.25 ? 1 - 0.4 * Math.sin((a / 0.25) * Math.PI) : 1;
      if (scl > 0.1) drawSprite(img, x, y + 70, scl, { sx: 2 - squash, sy: squash, alpha: a >= 0 ? 0.75 : 1 });
      if (a >= 0) {
        dead++;
        burst(x, y, a, 16, 80 + i, { speed: 600, life: 0.55, size: 12, colors: [P.green, P.bone, P.gold] });
        // X mark
        const xk = eOut(prog(a, 0, 0.15));
        g.save(); g.strokeStyle = P.red; g.lineWidth = 16; g.lineCap = 'round'; g.globalAlpha = 0.95;
        g.beginPath(); g.moveTo(x - 45 * xk, y - 45 * xk + 10); g.lineTo(x + 45 * xk, y + 45 * xk + 10);
        g.moveTo(x + 45 * xk, y - 45 * xk + 10); g.lineTo(x - 45 * xk, y + 45 * xk + 10); g.stroke(); g.restore();
      }
    }
    const last = n ? ks[Math.max(0, dead - 1)] : 0, sinceKill = t - last;
    text(`×${dead}`, CX, 1180, 200, P.green, { scale: dead ? 1 + 0.2 * Math.max(0, 1 - sinceKill / 0.15) : 1, grad: ['#e8ffd0', '#6abe30', '#2f7a18'], glow: 'rgba(106,190,48,0.6)', stroke: 18 });
    text(fill(str('replay.kills.sub', '测试全绿 {t} 次 · 任务完成 {m} 个'), { t: S.testKills, m: S.minionKills }), CX, 1350, 50, P.bone, { alpha: prog(lt, 0.4, 0.3), weight: 700, stroke: 8, maxW: 780 });
  };
  R.finish = (t, lt) => {
    const slash = SC.slash - scenes.finish.at;
    const [sx, sy] = shake(lt, slash, 34, 0.7);
    g.save(); g.translate(sx, sy);
    floor(1);
    const pre = lt < slash;
    if (pre) {
      boss(t, { red: 0.35 + 0.25 * Math.sin(lt * 10), dx: Math.sin(lt * 40) * 6 });
      const dash = eOut(prog(lt, slash - 0.35, 0.35));
      hero(t, { dx: dash * 300, dy: -dash * 160 });
    } else {
      // boss shatters: every pixel of the boss matrix becomes a fragment
      const a = lt - slash, sc = BOSS_SCALE(), mat = SPR.bossMat, pal = SPR.bossPal;
      const ox = 580 - (mat[0].length * sc) / 2, oy = 1180 - mat.length * sc;
      if (a < 1.6) {
        mat.forEach((row, r) => row.forEach((v, c) => {
          if (!v) return;
          const i = r * 40 + c, ang = Math.atan2(r - mat.length / 2, c - mat[0].length / 2) + (hash(i, 90) - 0.5);
          const sp = 500 + hash(i, 91) * 900;
          const x = ox + c * sc + Math.cos(ang) * sp * a, y = oy + r * sc + Math.sin(ang) * sp * a + 1500 * a * a;
          g.globalAlpha = clamp(1 - a / 1.6, 0, 1); g.fillStyle = pal[v]; g.fillRect(x, y, sc * (1 - a * 0.4), sc * (1 - a * 0.4));
        }));
        g.globalAlpha = 1;
      }
      hero(t, { dx: 300, dy: -60 });
      ring(580, 960, a, 0.8, 80, 760, P.gold, 40);
      burst(580, 960, a, 60, 95, { speed: 1500, life: 1.2, size: 18 });
    }
    // the slash line (one flash only — governor-friendly)
    const sa = lt - slash;
    if (sa >= -0.06 && sa < 0.35) {
      const k = clamp((sa + 0.06) / 0.12, 0, 1);
      g.save(); g.globalAlpha = 1 - clamp(sa / 0.35, 0, 1); g.strokeStyle = '#fff'; g.shadowColor = P.gold; g.shadowBlur = 50; g.lineWidth = 34; g.lineCap = 'round';
      g.beginPath(); g.moveTo(150, 1350); g.lineTo(lerp(150, 980, k), lerp(1350, 520, k)); g.stroke(); g.restore();
    }
    g.restore();
    flash(lt, slash, 0.3, '#fff');
    hpBar(pre ? Math.max(1, Math.min(SC.hpAfterStreak, 6)) : 0, 1, pre ? lt : 0);
    if (pre) title(str('replay.finish.title', '最后一击'), lt, 0, P.red);
    else {
      const k = prog(lt, slash + 0.1, 0.35);
      text(str('replay.finish.down', 'BOSS 击杀！'), CX, 780, 150, P.red, { scale: 1.5 - 0.5 * eBack(k), alpha: k, grad: ['#ffe0a0', '#ff6b3b', '#c83737'], glow: 'rgba(255,90,60,0.7)', stroke: 18 });
      if (!D.private) text(S.bossName, CX, 930, 50, P.bone, { alpha: prog(lt, slash + 0.4, 0.3), weight: 700, stroke: 8, maxW: 760 });
    }
  };
  R.chest = (t, lt) => {
    const open = SC.chestOpen - scenes.chest.at, tier = (S.chest && S.chest.tier) || 'gold';
    const a = lt - open;
    // god rays
    if (a > 0) {
      g.save(); g.translate(CX, 930); g.rotate(a * 0.4); g.globalAlpha = Math.min(1, a * 3) * 0.45;
      for (let i = 0; i < 12; i++) { g.rotate(Math.PI / 6); g.fillStyle = i % 2 ? 'rgba(240,181,65,0.55)' : 'rgba(255,244,194,0.4)'; g.beginPath(); g.moveTo(0, 0); g.lineTo(-70, -900); g.lineTo(70, -900); g.fill(); }
      g.restore();
    }
    const sc = 24, wob = a < 0 && !CALM ? Math.sin(lt * 50) * Math.min(1, lt / open) * 0.08 : 0;
    drawSprite(SPR.chest, CX, 1120, sc, { rot: wob });
    const lift = a > 0 ? eOut(prog(a, 0, 0.3)) : 0;
    drawSprite(SPR.lid, CX + lift * 40, 1120 - SPR.chest.height * sc - lift * 160, sc, { rot: wob - lift * 0.5 });
    burst(CX, 900, a, 70, 120, { speed: 1300, life: 1.4, size: 20, colors: [P.gold, '#fff4c2', P.ember], grav: 1600 });
    ring(CX, 920, a, 0.7, 60, 640, '#fff4c2', 30);
    const label = str(`replay.chest.${tier}`, '金宝箱');
    text(label, CX, 540, 120, P.gold, { scale: a > 0 ? 0.8 + 0.2 * eBack(prog(a, 0, 0.3)) : 0.9, grad: tier === 'silver' ? ['#ffffff', '#c9d3dc', '#7f8a96'] : ['#fff4c2', '#f0b541', '#e8842c'], stroke: 16 });
    if (a < 0) text(str('replay.chest.title', '开宝箱…'), CX, 1330, 60, P.bone, { alpha: 0.6 + 0.4 * Math.sin(lt * 8), stroke: 8 });
    else text(`+${S.chest ? S.chest.xp : 0} XP`, CX, 1320, 150, P.gold, { scale: 0.7 + 0.3 * eBack(prog(a, 0.1, 0.35)), alpha: prog(a, 0.1, 0.15), glow: 'rgba(240,181,65,0.7)', stroke: 16 });
  };
  R.victory = (t, lt) => {
    // confetti everywhere (decoration may use the edges)
    for (let i = 0; i < 120; i++) {
      const x = hash(i, 130) * W + Math.sin(lt * 3 + i) * 40, y = -40 + ((lt * (300 + hash(i, 131) * 500) + hash(i, 132) * 1800) % 2000);
      g.save(); g.translate(x, y); g.rotate(lt * 4 + i); g.fillStyle = [P.gold, P.red, P.green, P.steel, P.bone][i % 5]; g.fillRect(-10, -5, 20, 10); g.restore();
    }
    const k = prog(lt, 0, 0.35);
    text(str('replay.victory.title', '胜利'), CX, 640, 260, P.gold, { scale: 1.6 - 0.6 * eBack(k), alpha: k, grad: ['#fffbe6', '#f0b541', '#b8661a'], glow: 'rgba(240,181,65,0.9)', stroke: 24 });
    const lines = [fill(str('replay.victory.xp', 'Boss 经验 +{xp}'), { xp: S.bossXp })];
    if (D.levelText) lines.push(D.levelText);
    for (const b of (D.badgeNames || []).slice(0, 1)) lines.push(fill(str('replay.victory.badge', '解锁徽章：{name}'), { name: b }));
    lines.forEach((s, i) => {
      const a = prog(lt, 0.5 + i * PL.beat, 0.3);
      plate(SAFE.l + 20, 870 + i * 150, SAFE.r - SAFE.l - 40, 120, 26, 'rgba(8,10,16,0.8)', a);
      text(s, CX, 930 + i * 150, 64, i === 0 ? P.gold : P.bone, { alpha: a, scale: 0.8 + 0.2 * eBack(a), maxW: 740 });
    });
  };
  R.stats = (t, lt) => {
    const k = eOut(prog(lt, 0, 0.4));
    plate(SAFE.l - 10, 310 + (1 - k) * 80, SAFE.r - SAFE.l + 20, 1110, 36, 'rgba(12,15,26,0.92)', k);
    g.save(); g.globalAlpha = k; g.strokeStyle = P.gold; g.lineWidth = 4; g.beginPath(); g.roundRect(SAFE.l - 10, 310 + (1 - k) * 80, SAFE.r - SAFE.l + 20, 1110, 36); g.stroke(); g.restore();
    text(str('replay.stats.title', '本场战报'), CX, 400, 84, P.gold, { alpha: k, stroke: 10 });
    const tok = S.tokensEstimated ? `≈${D.tokensText}` : D.tokensText;
    const tiles = [
      [str('replay.stats.time', '用时'), fill(str('replay.stats.minutes', '{n} 分钟'), { n: S.minutes })],
      [str('replay.stats.turns', '回合'), String(S.turns)],
      [str('replay.stats.lines', '改动代码'), fill(str('replay.stats.linesUnit', '{n} 行'), { n: D.linesText })],
      [str('replay.stats.kills', '击杀小怪'), String(S.kills)],
      [str('replay.stats.combo', '最高连击'), `×${S.bestCombo}`],
      [str('replay.stats.tokens', 'Token'), tok],
    ];
    if (D.costText) tiles.push([str('replay.stats.cost', '花费'), D.costText]);
    tiles.forEach(([label, val], i) => {
      const full = i === 6, c = i % 2, r = Math.floor(i / 2);
      const x = full ? CX : CX - 200 + c * 400, y = 560 + r * 230;
      const a = prog(lt, 0.3 + i * PL.beat, 0.25);
      text(val, x, y, 96, i === 2 || i === 4 ? P.gold : P.bone, { alpha: a, scale: 0.7 + 0.3 * eBack(a), maxW: full ? 700 : 370, stroke: 10 });
      text(label, x, y + 82, 44, P.sub, { alpha: a, weight: 700, stroke: 0 });
    });
    text(str('replay.stats.brand', 'Slime · 把 Claude Code 变成 RPG'), CX, 1530, 44, P.sub, { alpha: prog(lt, 2, 0.5), weight: 700, stroke: 8, maxW: 840 });
  };
  R.outro = (t, lt) => {
    R.stats(t, lt + scenes.stats.dur);
    g.fillStyle = `rgba(0,0,0,${eOut(prog(lt, 0, scenes.outro.dur)) * 0.85})`; g.fillRect(0, 0, W, H);
  };

  function draw(t) {
    if (!D) return;
    const sc = PL.scenes.filter((s) => s.at <= t + 1e-6).pop() || PL.scenes[0];
    background(t, sc.id === 'chest' || sc.id === 'victory' ? 'gold' : 'night');
    g.textAlign = 'center';
    R[sc.id](t, t - sc.at, sc);
    // brief cross-cut: fade from white/black over the first 0.12 s of scenes 3+
    const lt = t - sc.at;
    if (sc.id !== 'hook' && sc.id !== 'outro' && lt < 0.12) { g.fillStyle = `rgba(11,13,20,${(1 - lt / 0.12) * 0.7})`; g.fillRect(0, 0, W, H); }
  }

  window.__load = load;
  window.__seek = (t) => { draw(t); return true; };
  window.__frame = (t, q) => { draw(t); return cv.toDataURL('image/jpeg', q || 0.93); };
  window.__png = (t) => { draw(t); return cv.toDataURL('image/png'); };

  // standalone preview: data baked into the page → play in real time (loops)
  if (window.__REPLAY_DATA) {
    load(window.__REPLAY_DATA).then(() => {
      const t0 = performance.now();
      const loop = () => { draw(((performance.now() - t0) / 1000) % PL.duration); requestAnimationFrame(loop); };
      if (!params.has('capture')) requestAnimationFrame(loop);
    });
  } else if (!params.has('capture')) {
    const m = document.getElementById('msg');
    if (m) m.textContent = 'Run /slime:replay (scripts/replay.js) to render a session.';
  }
})();
