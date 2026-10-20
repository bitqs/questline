/* Slime bestiary — boss archetypes in the arena + the 图鉴 (bestiary) panel.
 *
 * Observer-only display module. It reads SSE events (SlimeArena.on) and
 * /state, draws a procedural pixel boss in place of the arena's slime, and
 * never writes anything. Species/labels come from the fixed table below keyed
 * by a validated id; event-derived values are numbers only, and every DOM
 * write is textContent. ?calm=1 / reduced-motion: no pulsing, no particles,
 * floaters and banners fade instead of popping.
 *
 *   ?bestiary=1   open the 图鉴 panel on load      B / Esc   toggle / close
 *   ?stall=<s>    stall threshold for the enrage look (default 90 s)
 */
(function () {
  'use strict';
  const IDS = ['hydra', 'golem', 'dragon', 'wraith', 'clockwork', 'sphinx', 'titan', 'slime'];
  const QS = new URLSearchParams(location.search);
  const STALL_MS = Math.max(5, Number(QS.get('stall')) || 90) * 1000;
  const isCalm = () => document.body.classList.contains('calm');
  const L = () => (document.documentElement.lang === 'zh' ? 'zh' : 'en');
  const valid = (id) => typeof id === 'string' && IDS.indexOf(id) >= 0;

  // ── species table ─────────────────────────────────────────────────────────
  // box = art-pixel footprint (w,h) the arena's HP bar / dais / FX anchor to.
  const SP = {
    hydra: { icon: '🐍', zh: '九头蛇', en: 'Hydra', col: '#57d38c', box: [46, 38],
      kw: { zh: '修复 bug', en: 'fix the bug' },
      mech: { zh: '测试失败 → 长头 · 测试通过 → 砍头', en: 'Failing test grows a head · passing test cuts one' },
      short: { zh: '测试挂 → 长头 · 过 → 砍头', en: 'Fail grows a head · pass cuts one' } },
    golem: { icon: '🗿', zh: '石魔像', en: 'Golem', col: '#a9b4c8', box: [40, 43],
      kw: { zh: '重构', en: 'refactor' },
      mech: { zh: '每次改代码 → 护甲碎一块', en: 'Every edit cracks its armour' },
      short: { zh: '改一次代码 → 护甲碎一块', en: 'Every edit cracks armour' } },
    dragon: { icon: '🐉', zh: '巨龙', en: 'Dragon', col: '#ff6b57', box: [52, 42],
      kw: { zh: '实现新功能', en: 'add a feature' },
      mech: { zh: '血量 66% / 33% → 变身下一阶段', en: 'Changes phase at 66% / 33% HP' },
      short: { zh: '血量 66% / 33% → 变身', en: 'Shifts phase at 66% / 33%' } },
    wraith: { icon: '📜', zh: '卷轴幽灵', en: 'Scroll Wraith', col: '#b9a7ff', box: [44, 43],
      kw: { zh: '写文档', en: 'write docs' },
      mech: { zh: '每写一段 → 卷轴多一行墨迹', en: 'Every write inks a line on its scroll' },
      short: { zh: '写一段 → 卷轴长一行', en: 'Every write inks the scroll' } },
    clockwork: { icon: '⚙️', zh: '发条巨兽', en: 'Clockwork Beast', col: '#f2c14e', box: [52, 38],
      kw: { zh: '性能优化', en: 'optimize perf' },
      mech: { zh: '连击越高齿轮越快 · 报错会卡死', en: 'Combo spins its gears · errors jam them' },
      short: { zh: '连击加速齿轮 · 报错卡死', en: 'Combo spins gears · errors jam' } },
    sphinx: { icon: '🦁', zh: '斯芬克斯', en: 'Sphinx', col: '#5fd7ff', box: [54, 34],
      kw: { zh: '调研一下', en: 'research' },
      mech: { zh: '每次搜索 = 一道谜题 · 查到 = 破解', en: 'Each search is a riddle · an answer solves it' },
      short: { zh: '搜索 = 谜题 · 查到 = 破解', en: 'Searches are riddles' } },
    titan: { icon: '🏰', zh: '攻城泰坦', en: 'Siege Titan', col: '#ff9f43', box: [50, 49],
      kw: { zh: '发布上线', en: 'deploy' },
      mech: { zh: '命令成功 → 攻破城墙 · 报错 → 重筑', en: 'Green command breaks a wall · error rebuilds it' },
      short: { zh: '命令成功 → 攻破城墙', en: 'Green commands breach walls' } },
    slime: { icon: '👑', zh: '史莱姆王', en: 'Slime King', col: '#f0c43a', box: null,
      kw: { zh: '任何别的事', en: 'anything else' },
      mech: { zh: '每斩一个小兵 → 王冠掉一颗宝石', en: 'Each minion slain knocks a jewel off the crown' },
      short: { zh: '斩小兵 → 王冠掉宝石', en: 'Slain minions cost jewels' } },
  };
  const LEGACY = [[/Glitch Slime|错虫史莱姆|Trial Slime|试炼史莱姆/, 'hydra'], [/Forge Slime|重构史莱姆/, 'golem'],
    [/Hydra Slime|九头史莱姆/, 'dragon'], [/Scroll Slime|文档史莱姆/, 'wraith']];
  const legacy = (name) => { const s = String(name || ''); const h = LEGACY.find((x) => x[0].test(s)); return h ? h[1] : 'slime'; };

  const T = {
    zh: { title: '📖 Boss 图鉴', sum: '已发现 {f}/{t} 种 · 累计击杀 {k}', kills: '⚔ 击杀 ×{n}', fastest: '⏱ 最快 {d}', first: '初见 {d}',
      unknown: '？？？', notyet: '尚未遭遇 · 试试说「{kw}」', hint: '按 B 或 Esc 关闭', btn: 'Boss 图鉴 (B)', newBoss: '新 Boss 登场',
      phase2: '第二阶段！巨龙展翼', phase3: '最终阶段！巨龙暴走', rageErr: '😡 Boss 暴怒！连续报错 ×{n}', rageStall: '😤 Boss 蓄力中 · 已卡住 {d}',
      calm: '💥 破怒！Boss 冷静下来了', killed: '📖 图鉴更新：{name} 击杀 ×{n}', pillErr: '😡 暴怒 · {why}', pillStall: '😤 蓄力 · 已卡住 {why}',
      heads: '{n} 个头', plates: '护甲 {n}/6', phase: '第 {n} 阶段', ink: '墨迹 {n} 行', rpm: '转速 ×{n}', jam: '齿轮卡死！',
      riddles: '已破 {s} · 待解 {p}', walls: '城墙 {n}/3', jewels: '宝石 {n}/5',
      fHeadUp: '测试失败 · 长出新头！', fHeadCut: '测试通过 · 砍掉一头！', fPlate: '护甲碎裂！', fCrack: '咔嚓！', fInk: '+1 行墨迹',
      fJam: '齿轮卡死！', fRiddle: '新谜题！', fSolve: '谜题破解！', fWall: '攻破城墙！', fRebuild: '城墙重筑！', fJewel: '宝石掉落！',
      s: '{n}秒', m: '{m}分{s}秒', h: '{h}小时{m}分', d: '{n}天' },
    en: { title: '📖 Boss Bestiary', sum: '{f}/{t} species found · {k} kills', kills: '⚔ Kills ×{n}', fastest: '⏱ Best {d}', first: 'First {d}',
      unknown: '???', notyet: 'Not met yet · try "{kw}"', hint: 'B or Esc to close', btn: 'Boss bestiary (B)', newBoss: 'A new boss appears',
      phase2: 'Phase 2! The dragon takes wing', phase3: 'Final phase! The dragon rages', rageErr: '😡 Boss enraged! {n} errors in a row', rageStall: '😤 Boss charging · stalled {d}',
      calm: '💥 Rage broken! The boss calms down', killed: '📖 Bestiary: {name} kills ×{n}', pillErr: '😡 ENRAGED · {why}', pillStall: '😤 CHARGING · stalled {why}',
      heads: '{n} heads', plates: 'Armour {n}/6', phase: 'Phase {n}', ink: '{n} lines inked', rpm: 'Gears ×{n}', jam: 'Gears jammed!',
      riddles: 'Solved {s} · open {p}', walls: 'Walls {n}/3', jewels: 'Jewels {n}/5',
      fHeadUp: 'Test failed · a head grows!', fHeadCut: 'Test passed · head cut!', fPlate: 'Armour shattered!', fCrack: 'Crack!', fInk: '+1 line inked',
      fJam: 'Gears jammed!', fRiddle: 'New riddle!', fSolve: 'Riddle solved!', fWall: 'Wall breached!', fRebuild: 'Wall rebuilt!', fJewel: 'Jewel knocked off!',
      s: '{n}s', m: '{m}m{s}s', h: '{h}h{m}m', d: '{n}d' },
  };
  const t = (k, v) => String(T[L()][k] || T.en[k] || k).replace(/\{(\w+)\}/g, (_, n) => (v && v[n] != null ? String(v[n]) : ''));
  function dur(ms) {
    const s = Math.max(1, Math.round(ms / 1000));
    if (s < 60) return t('s', { n: s });
    if (s < 3600) return t('m', { m: Math.floor(s / 60), s: String(s % 60).padStart(2, '0') });
    if (s < 86400) return t('h', { h: Math.floor(s / 3600), m: String(Math.floor((s % 3600) / 60)).padStart(2, '0') });
    return t('d', { n: Math.floor(s / 86400) });
  }

  // ── pixel painter (2D canvas, integer rects only → crisp under 'nearest') ──
  const CW = 72, CH = 60, GX = 36, GY = 59; // canvas size, ground-centre anchor
  const ART_SCALE = 1.5;                     // art px → world px at the normal tier (bosses must loom)
  const O = '#12141a';
  function painter(ctx) {
    const R = (x, y, w, h, c) => { if (w <= 0 || h <= 0) return; ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
    const E = (cx, cy, rx, ry, c) => {
      ctx.fillStyle = c;
      for (let y = -ry; y <= ry; y++) {
        const hw = Math.round(rx * Math.sqrt(Math.max(0, 1 - (y * y) / (ry * ry))));
        ctx.fillRect(Math.round(cx - hw), Math.round(cy + y), hw * 2 + 1, 1);
      }
    };
    const EO = (cx, cy, rx, ry, c) => { E(cx, cy, rx + 1, ry + 1, O); E(cx, cy, rx, ry, c); };
    const RO = (x, y, w, h, c) => { R(x - 1, y - 1, w + 2, h + 2, O); R(x, y, w, h, c); };
    const Ln = (x0, y0, x1, y1, c, w) => {
      const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1); const o = (w || 1) / 2;
      ctx.fillStyle = c;
      for (let i = 0; i <= n; i++) ctx.fillRect(Math.round(x0 + ((x1 - x0) * i) / n - o), Math.round(y0 + ((y1 - y0) * i) / n - o), w || 1, w || 1);
    };
    const Tri = (ax, ay, bx, by, cx2, cy2, c) => { // scanline triangle
      ctx.fillStyle = c;
      const y0 = Math.round(Math.min(ay, by, cy2)), y1 = Math.round(Math.max(ay, by, cy2));
      const ed = [[ax, ay, bx, by], [bx, by, cx2, cy2], [cx2, cy2, ax, ay]];
      for (let y = y0; y <= y1; y++) {
        let lo = Infinity, hi = -Infinity;
        for (const [x0, ya, x1, yb] of ed) {
          if ((y < Math.min(ya, yb)) || (y > Math.max(ya, yb)) || ya === yb) continue;
          const x = x0 + ((y - ya) * (x1 - x0)) / (yb - ya);
          lo = Math.min(lo, x); hi = Math.max(hi, x);
        }
        if (lo <= hi) ctx.fillRect(Math.round(lo), y, Math.max(1, Math.round(hi - lo) + 1), 1);
      }
    };
    return { R, E, EO, RO, Ln, Tri };
  }
  // 3×5 glyphs for the Sphinx's riddles
  const GLYPH = { '?': ['111', '001', '011', '000', '010'], '!': ['010', '010', '010', '000', '010'] };
  function glyph(P, ch, x, y, c) {
    const g = GLYPH[ch];
    for (let r = 0; r < 5; r++) for (let k = 0; k < 3; k++) if (g[r][k] === '1') P.R(x + k - 1, y + r - 1, 3, 3, O);
    for (let r = 0; r < 5; r++) for (let k = 0; k < 3; k++) if (g[r][k] === '1') P.R(x + k, y + r, 1, 1, c);
  }

  // ── species art: draw(P, st, f, calm) — st = mechanic state, f = frame ──
  const sin = Math.sin, cos = Math.cos;
  const EYE_RAGE = '#ff3b3b';
  const ART = {
    hydra(P, st, f, calm) {
      const base = '#3fa86b', dark = '#1f5e3d', light = '#8ee0a5', eye = st.rage > 0.5 ? EYE_RAGE : '#ffef6b';
      const cx = GX + 2;
      P.Ln(cx + 12, 52, cx + 22, 46, O, 4); P.Ln(cx + 12, 52, cx + 22, 46, base, 2); P.R(cx + 22, 44, 3, 3, dark); // tail
      const n = Math.max(1, Math.min(9, st.heads));
      const spread = Math.min(2.2, 0.42 * n);
      for (let i = 0; i < n; i++) {
        const a = n === 1 ? -0.15 : -spread / 2 + (spread * i) / (n - 1) - 0.15;
        const bx = cx - 2 + a * 8, by = 47;
        const len = 20 - Math.abs(a) * 5;
        const sw = calm ? 0 : sin(f / 16 + i * 1.7) * 1.6;
        const hx = bx + sin(a) * len + sw - 2, hy = by - cos(a) * len + (calm ? 0 : cos(f / 21 + i) * 0.8);
        const fresh = st.growT > 0 && i === n - 1;
        P.Ln(bx, by, hx + 2, hy + 1, O, 5); P.Ln(bx, by, hx + 2, hy + 1, fresh ? light : base, 3);
        P.RO(hx - 5, hy - 2, 8, 5, fresh ? light : base);                  // head (snout faces the knight)
        P.R(hx - 5, hy + 1, 5, 1, dark); P.R(hx - 5, hy + 2, 1, 1, '#ffffff'); // jaw + fang
        P.R(hx, hy - 1, 2, 1, eye); P.R(hx + 1, hy - 3, 2, 1, light);       // eye + crest
      }
      P.EO(cx, 52, 13, 6, base); P.E(cx - 2, 50, 9, 2, light); P.R(cx - 9, 56, 18, 1, dark); // body
      for (const lx of [-10, -4, 4, 9]) { P.RO(cx + lx, 56, 3, 3, dark); }
      for (const h of st.parts) if (h.kind === 'head') { P.RO(h.x - 4, h.y - 2, 7, 4, base); P.R(h.x, h.y - 1, 1, 1, '#555'); }
    },
    golem(P, st, f, calm) {
      const base = '#8b8f9c', dark = '#4a4e5a', light = '#c4c8d2', plate = '#5f7896', plateL = '#9bb3d1', rivet = '#e2c46b';
      const cx = GX, glow = st.rage > 0.5 ? EYE_RAGE : '#ff9a3c';
      P.RO(cx - 9, 47, 7, 12, dark); P.RO(cx + 2, 47, 7, 12, dark);             // legs
      P.RO(cx - 19, 27, 7, 19, base); P.RO(cx + 12, 27, 7, 19, base);           // arms
      P.RO(cx - 20, 45, 9, 6, dark); P.RO(cx + 11, 45, 9, 6, dark);             // fists
      P.RO(cx - 12, 26, 24, 22, base); P.R(cx - 12, 26, 24, 2, light); P.R(cx - 12, 44, 24, 4, dark); // torso
      P.RO(cx - 5, 17, 11, 9, base); P.R(cx - 5, 17, 11, 1, light);            // head
      P.R(cx - 3, 21, 2, 1, glow); P.R(cx + 2, 21, 2, 1, glow);
      for (const [mx, my] of [[-10, 30], [8, 40], [-15, 33], [14, 29]]) P.R(cx + mx, my, 2, 1, '#6fa35a'); // moss
      const exposed = st.plates <= 0;
      const pulse = calm ? 0 : Math.round((sin(f / 12) + 1) * 0.6);
      P.R(cx - 2 - (exposed ? 1 + pulse : 0), 33 - (exposed ? 1 + pulse : 0), 5 + (exposed ? 2 + pulse * 2 : 0), 5 + (exposed ? 2 + pulse * 2 : 0), glow); // core
      const SLOTS = [[cx + 3, 29, 9, 8], [cx - 11, 29, 9, 8], [cx + 1, 47, 9, 6], [cx - 10, 47, 9, 6], [cx + 11, 24, 9, 7], [cx - 20, 24, 9, 7]];
      const broken = 6 - Math.max(0, Math.min(6, st.plates));
      for (let i = broken; i < 6; i++) {
        const [x, y, w, h] = SLOTS[i];
        P.RO(x, y, w, h, plate); P.R(x, y, w, 1, plateL);
        P.R(x + 1, y + 1, 1, 1, rivet); P.R(x + w - 2, y + 1, 1, 1, rivet); P.R(x + 1, y + h - 2, 1, 1, rivet); P.R(x + w - 2, y + h - 2, 1, 1, rivet);
        if (i === broken && st.crack > 0) { // the next plate to go shows the crack
          P.Ln(x + 2, y + 1, x + 4, y + h - 2, O, 1); P.Ln(x + 4, y + 3, x + w - 2, y + 2, O, 1);
          if (st.crack > 1) P.Ln(x + 5, y + h - 1, x + w - 1, y + h - 3, O, 1);
        }
      }
      for (const s of st.parts) if (s.kind === 'shard') P.R(s.x, s.y, 2, 2, s.c);
    },
    dragon(P, st, f, calm) {
      const p = st.phase;
      const base = p >= 3 ? '#9e2a2a' : '#c8423a', dark = p >= 3 ? '#4a0f12' : '#6e1f1f', light = '#f08a5d', belly = '#f2c46d';
      const wing = p >= 3 ? '#5c1724' : '#8e2b3a', eye = (st.rage > 0.5 || p >= 3) ? EYE_RAGE : '#ffe45c';
      const cx = GX + 6;
      if (p >= 2) { // spread wings, flapping (faster in phase 3)
        const fl = calm ? 0 : Math.round(sin(f / (p >= 3 ? 6 : 11)) * 3);
        P.Tri(cx + 2, 40, cx - 8, 10 + fl, cx + 12, 6 + fl, O); P.Tri(cx + 2, 40, cx + 12, 6 + fl, cx + 26, 18 + fl, O);
        P.Tri(cx + 3, 39, cx - 6, 12 + fl, cx + 12, 8 + fl, wing); P.Tri(cx + 3, 39, cx + 12, 8 + fl, cx + 24, 19 + fl, wing);
        P.Ln(cx + 3, 39, cx - 6, 12 + fl, dark, 1); P.Ln(cx + 3, 39, cx + 12, 8 + fl, dark, 1); P.Ln(cx + 3, 39, cx + 24, 19 + fl, dark, 1);
      }
      P.Ln(cx + 12, 50, cx + 22, 46, O, 5); P.Ln(cx + 22, 46, cx + 25, 37, O, 4);       // tail
      P.Ln(cx + 12, 50, cx + 22, 46, base, 3); P.Ln(cx + 22, 46, cx + 25, 37, base, 2);
      P.Tri(cx + 23, 37, cx + 29, 33, cx + 26, 39, dark);
      P.EO(cx + 3, 48, 12, 8, base); P.E(cx + 1, 51, 8, 4, belly);                      // body + belly
      for (let k = -6; k <= 8; k += 3) P.R(cx + k, 49, 1, 6, '#d9a24f');
      P.RO(cx - 6, 54, 5, 5, dark); P.RO(cx + 8, 54, 5, 5, dark);                         // legs
      P.Ln(cx - 4, 44, cx - 12, 30, O, 7); P.Ln(cx - 4, 44, cx - 12, 30, base, 5);       // neck
      P.RO(cx - 26, 24, 15, 8, base); P.R(cx - 26, 29, 10, 2, dark); P.R(cx - 26, 31, 9, 1, belly); // head + jaw
      P.R(cx - 14, 19, 2, 5, '#f4ead2'); P.R(cx - 11, 20, 2, 4, '#f4ead2');             // horns
      P.R(cx - 18, 26, 3, 2, eye); P.R(cx - 25, 26, 1, 1, O);
      if (p === 1) P.Tri(cx + 1, 41, cx + 9, 30, cx + 14, 42, wing);                     // folded wing
      if (p >= 2 && !calm) {                                                            // fire breath
        for (let k = 0; k < (p >= 3 ? 12 : 7); k++) {
          const fx = cx - 28 - ((f * 1.5 + k * 5) % 22), fy = 29 + sin(f / 5 + k) * 2;
          P.R(fx, fy, 3, 2, k % 3 ? '#ffb02e' : '#ffe57a');
        }
      } else if (p >= 2) P.R(cx - 31, 28, 4, 3, '#ffb02e');
      if (p >= 3) for (const [gx2, gy2] of [[cx - 2, 46], [cx + 6, 44], [cx + 2, 50]]) P.R(gx2, gy2, 2, 1, '#ff7a1a'); // glowing cracks
    },
    wraith(P, st, f, calm) {
      const base = '#6c5aa8', dark = '#3a2e66', light = '#b9a7ff', paper = '#efe2bd', rod = '#9b6b2f', ink = '#2b2340';
      const eye = st.rage > 0.5 ? EYE_RAGE : '#7ef9ff';
      const cx = GX + 6, b = calm ? 0 : Math.round(sin(f / 22) * 2);
      P.E(cx, 30 + b, 15, 18, 'rgba(150,120,255,0.18)');                                  // ghost glow
      P.Tri(cx - 9, 22 + b, cx + 9, 22 + b, cx + 14, 50 + b, O); P.Tri(cx - 9, 22 + b, cx - 14, 50 + b, cx + 14, 50 + b, O);
      P.Tri(cx - 8, 22 + b, cx + 8, 22 + b, cx + 13, 49 + b, base); P.Tri(cx - 8, 22 + b, cx - 13, 49 + b, cx + 13, 49 + b, base);
      for (let x = cx - 13; x <= cx + 13; x++) {                                          // tattered hem
        const h = 2 + Math.round((sin((x + (calm ? 0 : f / 3)) / 2.2) + 1) * 1.5);
        P.R(x, 49 + b, 1, h, (x & 1) ? base : dark);
      }
      P.EO(cx, 18 + b, 9, 9, base); P.E(cx - 1, 20 + b, 6, 6, '#120d1f');                 // hood
      P.R(cx - 4, 19 + b, 2, 2, eye); P.R(cx + 1, 19 + b, 2, 2, eye);
      const len = 6 + Math.min(14, st.ink) * 2;                                           // the scroll grows
      const sx = cx - 31, sy = 20 + b;
      P.Ln(cx - 8, 30 + b, sx + 16, sy + 8, O, 4); P.Ln(cx - 8, 30 + b, sx + 16, sy + 8, light, 2);
      P.RO(sx + 1, sy + 2, 15, len, paper);
      P.RO(sx, sy, 17, 2, rod); P.RO(sx, sy + len + 2, 17, 2, rod);
      for (let k = 0; k < Math.min(14, st.ink); k++) {
        const fresh = st.inkT > 0 && k === Math.min(14, st.ink) - 1;
        P.R(sx + 3, sy + 4 + k * 2, 7 + ((k * 5) % 5), 1, fresh ? '#25c6d9' : ink);
      }
    },
    clockwork(P, st, f, calm) {
      const base = '#c99a3a', dark = '#6b4c1c', light = '#f2d48a', steel = '#8aa0b0', gear = '#b07a2a';
      const cx = GX + 5, rpm = st.jamT > 0 ? 0 : Math.min(12, st.rpm);
      const eye = st.rage > 0.5 || st.jamT > 0 ? EYE_RAGE : '#ff7a3a';
      for (let i = 0; i < 4; i++) {                                                        // piston legs
        const off = rpm && !calm ? Math.round((sin(f * (0.12 + rpm * 0.03) + i * 1.6) + 1) * 1.2) : 0;
        P.RO(cx - 15 + i * 9, 48 + off, 3, 11 - off, steel);
      }
      P.RO(cx - 18, 32, 36, 17, base); P.R(cx - 18, 32, 36, 2, light); P.R(cx - 18, 46, 36, 3, dark); // body
      for (let k = cx - 16; k < cx + 17; k += 4) P.R(k, 35, 1, 1, dark);
      P.RO(cx - 28, 34, 10, 10, steel); P.R(cx - 31, 33, 4, 2, '#dfe7ec'); P.R(cx - 26, 37, 3, 3, eye); // head
      P.RO(cx + 11, 22, 4, 10, dark);                                                       // smokestack
      const drawGear = (gx, gy, r, th, c) => {
        for (let k = 0; k < 8; k++) { const a = th + (k * Math.PI) / 4; P.R(gx + cos(a) * (r + 1) - 1, gy + sin(a) * (r + 1) - 1, 3, 3, c); }
        P.EO(gx, gy, r, r, c); P.E(gx, gy, Math.max(1, r - 3), Math.max(1, r - 3), dark); P.R(gx, gy, 1, 1, light);
      };
      drawGear(cx + 1, 40, 6, st.rot, gear); drawGear(cx - 9, 27, 3, -st.rot * 1.8, steel);
      for (const s of st.parts) if (s.kind === 'steam') P.R(s.x, s.y, 2, 2, 'rgba(232,238,242,' + Math.max(0, s.life / 40).toFixed(2) + ')');
      if (st.jamT > 0 && !calm && f % 4 < 2) for (let k = 0; k < 4; k++) P.R(cx + 1 + ((f * 7 + k * 13) % 15) - 7, 33 + ((f * 5 + k * 11) % 14), 1, 1, '#fff27a');
    },
    sphinx(P, st, f, calm) {
      const base = '#d9a95b', dark = '#8a6430', light = '#f6d9a0', blue = '#2f5aa8', gold = '#f2c94c';
      const eye = st.rage > 0.5 ? EYE_RAGE : '#3fe0ff';
      const cx = GX + 4;
      P.Ln(cx + 22, 53, cx + 29, 45, O, 3); P.Ln(cx + 22, 53, cx + 29, 45, base, 1); P.R(cx + 28, 43, 3, 3, dark); // tail
      P.EO(cx + 6, 51, 17, 7, base); P.E(cx + 6, 47, 12, 2, light); P.EO(cx + 17, 49, 6, 6, base); // body + haunch
      P.RO(cx - 22, 55, 19, 4, base); for (let k = cx - 21; k < cx - 4; k += 4) P.R(k, 57, 1, 2, dark); // paws
      P.RO(cx - 10, 38, 11, 16, base);                                                     // chest
      P.RO(cx - 12, 30, 9, 10, light);                                                     // face
      P.RO(cx - 15, 25, 15, 6, gold); for (let k = 0; k < 15; k += 3) P.R(cx - 15 + k, 25, 1, 6, blue); // nemes
      P.RO(cx - 15, 30, 3, 12, gold); P.RO(cx - 3, 30, 3, 12, gold);
      for (let y = 31; y < 42; y += 3) { P.R(cx - 15, y, 3, 1, blue); P.R(cx - 3, y, 3, 1, blue); }
      P.R(cx - 11, 33, 2, 1, eye); P.R(cx - 7, 33, 2, 1, eye); P.R(cx - 9, 40, 3, 4, blue); // eyes + beard
      const open = st.riddles;
      for (let j = 0; j < open; j++) {
        const a = (calm ? 0 : f / 40) + j * 1.26;
        glyph(P, '?', Math.round(cx - 4 + cos(a) * 20), Math.round(10 + sin(a) * 5), '#ffe66b');
      }
      for (const s of st.parts) if (s.kind === 'solve') glyph(P, '!', Math.round(s.x), Math.round(s.y), '#7dffb0');
    },
    titan(P, st, f, calm) {
      const base = '#6e6a63', dark = '#37342f', light = '#a9a39a', wood = '#8a5a2b', fire = '#ffb347';
      const eye = st.rage > 0.5 ? EYE_RAGE : fire;
      const cx = GX + 8;
      P.RO(cx - 10, 50, 7, 9, dark); P.RO(cx + 4, 50, 7, 9, dark);                        // legs
      P.RO(cx - 12, 14, 24, 37, base);                                                      // tower
      for (let y = 17; y < 50; y += 4) { P.R(cx - 12, y, 24, 1, dark); for (let x = cx - 12 + ((y >> 2) & 1) * 3; x < cx + 12; x += 6) P.R(x, y - 3, 1, 3, dark); }
      P.R(cx - 12, 14, 24, 1, light);
      for (const mx of [-12, -2, 8]) P.RO(cx + mx, 9, 4, 5, base);                         // merlons
      const fl = calm ? 0 : (f >> 2) & 1;
      for (const mx of [-12, 8]) { P.R(cx + mx + 1, 6 - fl, 2, 3 + fl, fire); P.R(cx + mx + 1, 8, 2, 1, '#ffe08a'); }
      P.R(cx - 6, 22, 2, 4, eye); P.R(cx + 4, 22, 2, 4, eye);                              // arrow-slit eyes
      P.RO(cx - 5, 38, 10, 12, '#3a2614'); for (let k = cx - 4; k < cx + 5; k += 3) P.R(k, 38, 1, 12, '#5a3d22'); // gate
      P.R(cx + 10, 0, 1, 10, dark); const w = calm ? 0 : Math.round(sin(f / 9) * 1);       // banner
      P.R(cx + 11, 1 + w, 7, 4, '#c83737'); P.R(cx + 11, 3 + w, 7, 1, '#ffd166');
      P.Ln(cx - 12, 33, cx - 22, 36, O, 4); P.Ln(cx - 12, 33, cx - 22, 36, wood, 2); P.RO(cx - 26, 34, 4, 5, '#4d5560'); // ram
      for (let i = 0; i < Math.max(0, Math.min(3, st.walls)); i++) {                       // ramparts in front
        const y = 53 - i * 6;
        P.RO(cx - 40, y, 12, 6, '#9c8f7a'); P.R(cx - 40, y, 12, 1, '#c9bda5'); P.R(cx - 34, y + 1, 1, 5, '#6d6352');
        if (i === Math.min(3, st.walls) - 1) { P.RO(cx - 40, y - 2, 3, 2, '#9c8f7a'); P.RO(cx - 35, y - 2, 3, 2, '#9c8f7a'); P.RO(cx - 30, y - 2, 2, 2, '#9c8f7a'); }
      }
      for (const s of st.parts) if (s.kind === 'shard') P.R(s.x, s.y, 2, 2, s.c);
    },
    slime(P, st) { // the Slime King keeps its procedural slime; we only crown it
      const gold = '#f0c43a', dk = '#9a6a12', cx = GX, y = 52;
      P.Tri(cx - 9, y, cx - 9, y - 6, cx - 5, y, O); P.Tri(cx - 3, y, cx, y - 8, cx + 3, y, O); P.Tri(cx + 5, y, cx + 9, y - 6, cx + 9, y, O);
      P.Tri(cx - 8, y, cx - 8, y - 5, cx - 5, y, gold); P.Tri(cx - 2, y, cx, y - 7, cx + 2, y, gold); P.Tri(cx + 5, y, cx + 8, y - 5, cx + 8, y, gold);
      P.RO(cx - 9, y, 19, 5, gold); P.R(cx - 9, y + 4, 19, 1, dk);
      const J = ['#e0405a', '#3fa9f5', '#5fd068', '#b06ce0', '#ffffff'];
      for (let k = 0; k < Math.max(0, Math.min(5, st.jewels)); k++) P.R(cx - 7 + k * 3.5, y + 1, 2, 2, J[k]);
      for (const s of st.parts) if (s.kind === 'jewel') P.R(s.x, s.y, 2, 2, s.c);
    },
  };

  /** Full frame: enrage aura behind, species art, anger mark on top. */
  function drawSpecies(ctx, id, st, f, calm) {
    ctx.clearRect(0, 0, CW, CH);
    const P = painter(ctx);
    if (st.rage > 0.02 && id !== 'slime') {
      const a = (calm ? 0.3 : 0.26 + 0.12 * sin(f / 18)) * st.rage; // slow 0.35 Hz swell, never a flash
      P.E(GX, 38, 32, 22, 'rgba(220,40,40,' + a.toFixed(3) + ')');
      P.E(GX, 40, 24, 16, 'rgba(255,70,40,' + (a * 0.7).toFixed(3) + ')');
    }
    (ART[id] || ART.slime)(P, st, f, calm);
    if (st.rage > 0.5 && id !== 'slime') { // 💢 mark, steady (no blink)
      const mx = GX - 18, my = 8;
      for (const [dx, dy] of [[0, 0], [4, 0], [0, 4], [4, 4]]) { P.R(mx + dx, my + dy + 1, 3, 1, EYE_RAGE); P.R(mx + dx + 1, my + dy, 1, 3, EYE_RAGE); }
      if (!calm) for (const s of st.parts) if (s.kind === 'puff') P.R(s.x, s.y, 2, 2, 'rgba(255,200,200,' + Math.max(0, s.life / 50).toFixed(2) + ')');
    }
  }

  // ── mechanic state ───────────────────────────────────────────────────────
  function fresh(arch, name) {
    return { arch, name, heads: 3, plates: 6, crack: 0, edits: 0, phase: 1, ink: 0, inkT: 0, rpm: 0, rot: 0, jamT: 0,
      riddles: 0, solved: 0, walls: 3, jewels: 5, hp: 100, growT: 0, errs: 0, rage: 0, rageOn: false, rageWhy: '', rageKind: '',
      lastAct: Date.now(), inTurn: true, parts: [] };
  }
  let st = null;
  const demoAll = QS.get('bestiary') === 'all';

  function stepParts(s, calm) {
    for (const p of s.parts) { p.x += p.vx; p.y += p.vy; p.vy += p.g || 0; p.life--; }
    s.parts = s.parts.filter((p) => p.life > 0 && p.y < CH + 4);
    if (calm) s.parts = s.parts.filter((p) => p.kind === 'solve');
  }
  function addPart(s, o) { if (s.parts.length < 60) s.parts.push(o); }

  // ── DOM: plate, banner, floaters, panel ──────────────────────────────────
  const FONT = '"Microsoft YaHei","PingFang SC","Noto Sans CJK SC","Noto Sans SC",system-ui,sans-serif';
  const css = document.createElement('style');
  css.textContent = `
#canvas-wrap{container-type:inline-size}
.bst-plate{position:absolute;left:50%;top:9%;transform:translateX(-50%);z-index:7;display:none;flex-direction:column;align-items:center;gap:.35cqw;pointer-events:none;white-space:nowrap;font-family:${FONT}}
.bst-plate.on{display:flex}
.bst-plate.on.hush{display:none}
.bst-name{font-weight:900;font-size:clamp(15px,4.6cqw,60px);line-height:1.12;color:#fff;background:rgba(10,12,18,.86);border:.35cqw solid var(--c,#f0b541);border-radius:1cqw;padding:.25cqw 1.6cqw;text-shadow:0 .3cqw 0 #000}
.bst-name small{font-size:.58em;font-weight:800;opacity:.8;margin-left:.5em}
.bst-mech{font-weight:800;font-size:clamp(13px,3.4cqw,44px);line-height:1.15;color:#ffe9a8;background:rgba(10,12,18,.82);border-radius:.8cqw;padding:.2cqw 1.2cqw}
.bst-mech b{color:var(--c,#f0b541)}
.bst-rage{display:none;font-weight:900;font-size:clamp(13px,3.4cqw,44px);color:#fff;background:#c62828;border:.3cqw solid #ff8a80;border-radius:.8cqw;padding:.15cqw 1.2cqw}
.bst-rage.on{display:block}
.bst-banner{position:absolute;left:50%;top:30%;transform:translate(-50%,-50%);z-index:9;pointer-events:none;text-align:center;font-family:${FONT};display:none}
.bst-banner.on{display:block;animation:bstpop 3.2s ease-out forwards}
body.calm .bst-banner.on{animation:bstfade 3.2s linear forwards}
.bst-banner .k{display:inline-block;font-weight:900;font-size:clamp(12px,3.2cqw,40px);color:#1a1d24;background:var(--c,#f0b541);border-radius:.8cqw;padding:.1cqw 1.2cqw;margin-bottom:.6cqw}
.bst-banner .b{font-weight:900;font-size:clamp(18px,6.6cqw,84px);line-height:1.1;color:#fff;background:rgba(10,12,18,.88);border:.4cqw solid var(--c,#f0b541);border-radius:1.2cqw;padding:.6cqw 2.4cqw;white-space:nowrap;text-shadow:0 .4cqw 0 #000}
.bst-banner .s{margin-top:.8cqw;font-weight:800;font-size:clamp(13px,3.6cqw,46px);color:#ffe9a8;background:rgba(10,12,18,.86);border-radius:.8cqw;padding:.2cqw 1.4cqw;display:inline-block;white-space:nowrap}
@keyframes bstpop{0%{opacity:0;transform:translate(-50%,-50%) scale(.6)}8%{opacity:1;transform:translate(-50%,-50%) scale(1.06)}14%{transform:translate(-50%,-50%) scale(1)}85%{opacity:1}100%{opacity:0}}
@keyframes bstfade{0%{opacity:0}6%{opacity:1}88%{opacity:1}100%{opacity:0}}
.bst-float{position:absolute;z-index:8;pointer-events:none;transform:translate(-50%,-100%);font-family:${FONT};font-weight:900;font-size:clamp(14px,4.2cqw,54px);color:#fff;white-space:nowrap;text-shadow:-.3cqw 0 #000,.3cqw 0 #000,0 -.3cqw #000,0 .3cqw #000,.3cqw .3cqw #000,-.3cqw .3cqw #000,.3cqw -.3cqw #000,-.3cqw -.3cqw #000;animation:bstfloat 1.6s ease-out forwards}
body.calm .bst-float{animation:bstfade 1.6s linear forwards}
@keyframes bstfloat{0%{opacity:0;margin-top:2cqw}12%{opacity:1;margin-top:0}75%{opacity:1}100%{opacity:0;margin-top:-5cqw}}
#bst-btn{position:relative;z-index:4;flex-shrink:0;background:var(--btn-bg);color:var(--btn-fg);border:1px solid var(--btn-border);font-size:11px;width:19px;height:19px;cursor:pointer;padding:0;display:inline-flex;align-items:center;justify-content:center}
#bst-btn:hover{box-shadow:inset 0 0 0 1px var(--accent)}
#bst-panel{position:fixed;inset:0;z-index:200;display:none;flex-direction:column;gap:1.6vh;padding:2.4vh 2.4vw;background:radial-gradient(circle at 50% 0,#202634,#0b0d12 70%);color:#f4ecd8;font-family:${FONT};overflow:auto}
#bst-panel.on{display:flex}
.bst-ph{display:flex;align-items:baseline;gap:2.4vw;flex-wrap:wrap}
.bst-ph h2{font-size:clamp(24px,3.6vw,76px);font-weight:900;color:#f0b541;letter-spacing:.04em}
.bst-ph .sum{font-size:clamp(16px,2.1vw,44px);font-weight:800}
.bst-ph .hint{margin-left:auto;font-size:clamp(14px,1.4vw,28px);opacity:.7}
.bst-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-auto-rows:minmax(0,1fr);gap:1.2vw;flex:1;min-height:0}
@media (max-aspect-ratio:1/1){.bst-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.bst-card{background:#151922;border:.3vw solid #2c3343;border-radius:1vw;padding:1vh .6vw;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.4vh;text-align:center;min-width:0;min-height:0;overflow:hidden}
.bst-card.found{border-color:var(--c);box-shadow:0 0 2vw -0.6vw var(--c) inset}
.bst-card canvas{height:clamp(56px,17.5vh,220px);width:auto;max-width:100%;image-rendering:pixelated}
.bst-cn{font-size:clamp(20px,2.6vw,52px);font-weight:900;line-height:1.1;color:#fff}
.bst-card.found .bst-cn{color:var(--c)}
.bst-en{font-size:clamp(13px,1.35vw,28px);font-weight:700;opacity:.72}
.bst-st{font-size:clamp(15px,1.7vw,36px);line-height:1.15;font-weight:900;color:#ffe9a8;white-space:nowrap}
.bst-mx{font-size:clamp(13px,1.4vw,30px);font-weight:800;opacity:.92;line-height:1.2;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
`;
  document.head.appendChild(css);

  const mk = (tag, cls, parent) => { const e = document.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; };
  const wrap = document.getElementById('canvas-wrap') || document.body;
  const plate = mk('div', 'bst-plate', wrap);
  const pName = mk('div', 'bst-name', plate);
  const pMech = mk('div', 'bst-mech', plate);
  const pRage = mk('div', 'bst-rage', plate);
  const banner = mk('div', 'bst-banner', wrap);

  function setName(el, s) {
    el.textContent = '';
    el.appendChild(document.createTextNode(SP[s.arch].icon + ' ' + SP[s.arch][L() === 'zh' ? 'zh' : 'en']));
    if (L() === 'zh') { const sm = mk('small', '', el); sm.textContent = SP[s.arch].en; }
  }
  function statusLine(s) {
    switch (s.arch) {
      case 'hydra': return t('heads', { n: s.heads });
      case 'golem': return t('plates', { n: s.plates });
      case 'dragon': return t('phase', { n: s.phase });
      case 'wraith': return t('ink', { n: s.ink });
      case 'clockwork': return s.jamT > 0 ? t('jam') : t('rpm', { n: Math.min(12, s.rpm) });
      case 'sphinx': return t('riddles', { s: s.solved, p: s.riddles });
      case 'titan': return t('walls', { n: s.walls });
      default: return t('jewels', { n: s.jewels });
    }
  }
  let lastPlateKey = '';
  function renderPlate() {
    if (!st || !visibleNow) { plate.classList.remove('on'); return; }
    const key = [L(), st.arch, statusLine(st), st.rageOn, st.rageWhy].join('|');
    plate.classList.add('on');
    if (key === lastPlateKey) return;
    lastPlateKey = key;
    plate.style.setProperty('--c', SP[st.arch].col);
    setName(pName, st);
    pMech.textContent = '';
    const b = mk('b', '', pMech); b.textContent = statusLine(st);
    pMech.appendChild(document.createTextNode(' · ' + SP[st.arch].mech[L()].split(' · ')[0]));
    pRage.classList.toggle('on', !!st.rageOn);
    pRage.textContent = st.rageOn ? t(st.rageKind === 'stall' ? 'pillStall' : 'pillErr', { why: st.rageWhy }) : '';
  }
  let bannerTimer = 0;
  function showBanner(kicker, big, sub, col) {
    banner.classList.remove('on'); void banner.offsetWidth; // restart the animation
    banner.style.setProperty('--c', col || '#f0b541');
    banner.textContent = '';
    if (kicker) { mk('div', 'k', banner).textContent = kicker; }
    mk('div', 'b', banner).textContent = big;
    if (sub) { mk('div', 's', banner).textContent = sub; }
    banner.classList.add('on'); plate.classList.add('hush'); // one focal point at a time
    clearTimeout(bannerTimer); bannerTimer = setTimeout(() => { banner.classList.remove('on'); plate.classList.remove('hush'); }, 3300);
  }
  let lastFloatAt = 0;
  function floatText(text, col) {
    const now = Date.now();
    const delay = Math.max(0, lastFloatAt + 420 - now); lastFloatAt = now + delay; // stagger, never stack
    setTimeout(() => {
      if (!A || !A.stage) return;
      const cv = A.stage.app.canvas, r = cv.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
      const bs = A.stage.boss;
      const el = mk('div', 'bst-float', wrap);
      el.textContent = text;
      el.style.color = col || '#fff';
      el.style.left = (r.left - wr.left + ((bs.x + bs.width / 2) / A.stage.W) * r.width - r.width * 0.06) + 'px';
      const yMid = Math.max(70, bs.y + bs.height * 0.4); // mid-body: clear of the top plate even mid-fall
      el.style.top = (r.top - wr.top + (yMid / A.stage.H) * r.height) + 'px';
      setTimeout(() => el.remove(), 1700);
    }, delay);
  }

  // ── events → mechanics ───────────────────────────────────────────────────
  const isWeb = (tool) => /^web|^browser|search|fetch/i.test(String(tool || ''));
  const isBash = (tool) => /^(bash|exec_command|shell_command)$/i.test(String(tool || '').split(/[.:]/).pop() || '');
  function startRage(kind, why) {
    if (!st || st.arch === 'slime') return;
    st.rageWhy = why;
    if (!st.rageOn || st.rageKind !== kind) {
      const was = st.rageOn;
      st.rageOn = true; st.rageKind = kind;
      if (!was) showBanner(SP[st.arch].icon + ' ' + SP[st.arch][L()], kind === 'err' ? t('rageErr', { n: st.errs }) : t('rageStall', { d: why }), '', '#ff5252');
    }
  }
  function endRage() {
    if (st && st.rageOn) { st.rageOn = false; st.rageWhy = ''; st.rageKind = ''; showBanner('', t('calm'), '', '#7dffb0'); }
  }
  function onEvent(d) {
    if (!d || typeof d.kind !== 'string') return;
    if (d.kind === 'encounter') {
      const arch = valid(d.archetype) ? d.archetype : legacy(d.bossName);
      if (!st || st.name !== d.bossName || st.arch !== arch) {
        st = fresh(arch, d.bossName);
        const sp = SP[arch];
        setTimeout(() => showBanner(t('newBoss'), sp.icon + ' ' + sp[L()] + (L() === 'zh' ? ' · ' + sp.en : ''), sp.mech[L()], sp.col), 1600); // after the intro cutscene
      }
      st.inTurn = true; st.lastAct = Date.now();
      return;
    }
    if (!st) return;
    if (d.kind === 'turn_end') { st.inTurn = false; st.errs = 0; if (st.rageOn) { st.rageOn = false; st.rageWhy = ''; } return; }
    if (d.kind === 'cast') {
      st.lastAct = Date.now();
      if (st.rageOn && st.rageKind === 'stall') endRage();
      if (st.arch === 'sphinx' && isWeb(d.tool)) { st.riddles = Math.min(5, st.riddles + 1); floatText('❓ ' + t('fRiddle'), '#ffe66b'); }
      return;
    }
    if (d.kind === 'choice_open' && st.arch === 'sphinx') { st.riddles = Math.min(5, st.riddles + 1); floatText('❓ ' + t('fRiddle'), '#ffe66b'); return; }
    if (d.kind === 'choice_made' && st.arch === 'sphinx') { solveRiddle(); return; }
    if (d.kind === 'minion_down' && st.arch === 'slime') {
      const n = Math.max(1, Math.min(5, Number(d.count) || 1));
      for (let k = 0; k < n && st.jewels > 0; k++) {
        st.jewels--; addPart(st, { kind: 'jewel', x: GX - 7 + st.jewels * 3.5, y: 53, vx: (k - 1) * 0.4, vy: -1.2, g: 0.12, life: 60, c: ['#e0405a', '#3fa9f5', '#5fd068', '#b06ce0', '#ffffff'][st.jewels] });
      }
      floatText('💎 ' + t('fJewel'), '#ffd166');
      return;
    }
    if (d.kind === 'boss_down') {
      const s = st; visibleNow = false;
      setTimeout(async () => {
        await pollState();
        const e = summary && summary.species ? summary.species.find((x) => x.id === s.arch) : null;
        if (e) showBanner('', t('killed', { name: SP[s.arch][L()], n: e.kills || 1 }), '', SP[s.arch].col);
      }, 2600);
      return;
    }
    if (d.kind !== 'resolve') return;
    st.lastAct = Date.now();
    if (d.hit) {
      st.errs++;
      if (st.arch === 'clockwork') { st.jamT = 150; floatText('⚙️ ' + t('fJam'), '#ff8a80'); }
      if (st.arch === 'titan' && st.walls < 3) { st.walls++; floatText('🧱 ' + t('fRebuild'), '#ff8a80'); }
      if (st.errs >= 3) startRage('err', L() === 'zh' ? '连续报错 ×' + st.errs : st.errs + ' errors in a row');
    } else {
      if (st.rageOn) endRage();
      st.errs = 0;
    }
    const testFail = d.test === 'fail';
    const testPass = !testFail && (d.test === 'pass' || d.kill === true);
    if (st.arch === 'hydra' && testFail) { st.heads = Math.min(9, st.heads + 1); st.growT = 90; floatText('🐍 ' + t('fHeadUp'), '#ff8a80'); }
    if (st.arch === 'hydra' && testPass && st.heads > 1) {
      st.heads--;
      addPart(st, { kind: 'head', x: GX - 6, y: 24, vx: -0.5, vy: -1.4, g: 0.12, life: 70 });
      floatText('⚔️ ' + t('fHeadCut'), '#7dffb0');
    }
    if (typeof d.dmg === 'number' && d.dmg > 0) {
      st.edits++;
      if (st.arch === 'golem' && st.plates > 0) {
        st.crack++;
        if (st.crack >= 2) {
          st.crack = 0; st.plates--;
          for (let k = 0; k < 6; k++) addPart(st, { kind: 'shard', x: GX + (k % 3) * 3 - 3, y: 32, vx: (k - 2.5) * 0.35, vy: -1 - (k % 2) * 0.6, g: 0.14, life: 50, c: k % 2 ? '#5f7896' : '#9bb3d1' });
          floatText('🛡️ ' + t('fPlate'), '#9bb3d1');
        } else floatText('💥 ' + t('fCrack'), '#dfe7ec');
      }
      if (st.arch === 'wraith') { st.ink++; st.inkT = 70; floatText('🖋️ ' + t('fInk'), '#b9a7ff'); }
    }
    if (st.arch === 'clockwork' && typeof d.combo === 'number') st.rpm = d.hit ? 0 : d.combo;
    if (st.arch === 'titan' && !d.hit && isBash(d.tool) && st.walls > 0) {
      st.walls--;
      for (let k = 0; k < 6; k++) addPart(st, { kind: 'shard', x: GX - 26 + (k % 3) * 4, y: 50 - st.walls * 6, vx: (k - 2.5) * 0.4, vy: -1.2, g: 0.15, life: 45, c: k % 2 ? '#9c8f7a' : '#c9bda5' });
      floatText('🏰 ' + t('fWall'), '#ffb347');
    }
    if (st.arch === 'sphinx' && !d.hit && isWeb(d.tool)) solveRiddle();
  }
  function solveRiddle() {
    if (!st || st.riddles <= 0) return;
    st.riddles--; st.solved++;
    addPart(st, { kind: 'solve', x: GX - 4, y: 6, vx: -0.12, vy: 0.45, g: 0, life: 40 });
    floatText('💡 ' + t('fSolve'), '#7dffb0');
  }

  // ── /state poll: HP (dragon phases, golem armour floor), archetype, collection ──
  let summary = null;
  const sess = QS.get('session');
  async function pollState() {
    try {
      const r = await fetch('/state' + (sess ? '?session=' + encodeURIComponent(sess) : ''));
      if (!r.ok) return;
      const data = await r.json();
      if (data && data.bestiary && Array.isArray(data.bestiary.species)) { summary = data.bestiary; if (panel.classList.contains('on')) renderPanel(); }
      const snap = data && data.snapshot;
      if (!snap || !snap.boss || typeof snap.boss.name !== 'string') return;
      const arch = valid(snap.archetype) ? snap.archetype : legacy(snap.boss.name);
      if (!st || st.name !== snap.boss.name || st.arch !== arch) st = fresh(arch, snap.boss.name);
      const hp = typeof snap.boss.hp === 'number' ? Math.max(0, Math.min(100, snap.boss.hp)) : 100;
      st.hp = hp;
      const ph = hp > 66 ? 1 : hp > 33 ? 2 : 3;
      if (st.arch === 'dragon' && ph > st.phase) showBanner(SP.dragon.icon + ' ' + SP.dragon[L()], t(ph === 2 ? 'phase2' : 'phase3'), '', ph === 2 ? '#ff9f43' : '#ff5252');
      st.phase = ph;
      if (st.arch === 'golem') st.plates = Math.min(st.plates, Math.ceil((6 * hp) / 100));
    } catch (e) { /* server gone — keep the last picture */ }
  }

  // ── arena integration ────────────────────────────────────────────────────
  let A = null, visibleNow = false, frame = 0;
  const blanks = {};
  function blankTex(id) { // invisible stand-in so the arena's bar / dais / FX hug our art
    if (!blanks[id]) {
      const b = SP[id].box, c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((b[0] * ART_SCALE) / 3)); c.height = Math.max(1, Math.round((b[1] * ART_SCALE) / 3));
      blanks[id] = PIXI.Texture.from(c);
    }
    return blanks[id];
  }
  function boot() {
    A = window.SlimeArena;
    if (!A || !A.stage || typeof PIXI === 'undefined') { setTimeout(boot, 120); return; }
    const S = A.stage;
    const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH;
    const ctx = cv.getContext('2d');
    const tex = PIXI.Texture.from(cv);
    const spr = new PIXI.Sprite(tex);
    spr.anchor.set(0.5, 1);
    S.world.addChildAt(spr, S.world.getChildIndex(S.boss) + 1);
    let slimeTex = null;
    S.app.ticker.add(() => {
      frame++;
      const calm = isCalm();
      const b = S.boss;
      if (!st || !b.visible) {
        spr.visible = false; visibleNow = false;
        if (b.alpha !== 1) b.alpha = 1;
        S.tentacleGfx.visible = true;
        renderPlate();
        return;
      }
      visibleNow = true;
      const crown = st.arch === 'slime';
      if (crown) {
        if (slimeTex && b.texture !== slimeTex && Object.values(blanks).indexOf(b.texture) >= 0) b.texture = slimeTex;
        b.alpha = 1; S.tentacleGfx.visible = true;
      } else {
        const bt = blankTex(st.arch);
        if (b.texture !== bt) { if (Object.values(blanks).indexOf(b.texture) < 0) slimeTex = b.texture; b.texture = bt; }
        b.alpha = 0; S.tentacleGfx.visible = false;
      }
      // tick mechanics
      const now = Date.now();
      if (st.inTurn && now - st.lastAct > STALL_MS && st.arch !== 'slime') {
        const secs = Math.round((now - st.lastAct) / 1000);
        startRage('stall', secs >= 60 ? (L() === 'zh' ? Math.floor(secs / 60) + ' 分钟' : Math.floor(secs / 60) + ' min') : (L() === 'zh' ? secs + ' 秒' : secs + ' s'));
      }
      st.rage += ((st.rageOn ? 1 : 0) - st.rage) * 0.05;
      if (st.growT > 0) st.growT--;
      if (st.inkT > 0) st.inkT--;
      if (st.jamT > 0) st.jamT--;
      if (st.arch === 'clockwork' && st.jamT <= 0) st.rot += 0.03 + Math.min(12, st.rpm) * 0.025;
      if (!calm && st.arch === 'clockwork' && st.jamT <= 0 && frame % Math.max(4, 22 - st.rpm * 2) === 0) addPart(st, { kind: 'steam', x: GX + 17, y: 20, vx: 0.15, vy: -0.45, g: 0, life: 40 });
      if (!calm && st.rageOn && frame % 9 === 0) addPart(st, { kind: 'puff', x: GX - 6 + ((frame * 7) % 14), y: 12, vx: 0, vy: -0.4, g: 0, life: 50 });
      stepParts(st, calm);
      drawSpecies(ctx, st.arch, st, frame, calm);
      tex.source.update();
      // follow the arena's (invisible) boss box: feet on its floor line, scaled with its tier
      const k = ART_SCALE * Math.max(1, b.scale.x / 3);
      spr.scale.set(k);
      spr.tint = b.tint;
      spr.visible = true;
      spr.x = Math.round(b.x + b.width / 2);
      spr.y = crown ? Math.round(b.y + 8 * k) : Math.round(b.y + b.height);
      if (S.world.getChildIndex(spr) < S.world.getChildIndex(b)) S.world.addChildAt(spr, S.world.getChildIndex(b) + 1);
      if (frame % 15 === 0) renderPlate();
    });
    A.on(onEvent);
    pollState();
    setInterval(pollState, 2000);
  }

  // ── the 图鉴 panel ────────────────────────────────────────────────────────
  const panel = mk('div', '', document.body); panel.id = 'bst-panel';
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'bestiary');
  const head = mk('div', 'bst-ph', panel);
  const hTitle = mk('h2', '', head), hSum = mk('div', 'sum', head), hHint = mk('div', 'hint', head);
  const grid = mk('div', 'bst-grid', panel);
  const cards = IDS.map((id) => {
    const c = mk('div', 'bst-card', grid);
    c.style.setProperty('--c', SP[id].col);
    const cv = mk('canvas', '', c); cv.width = CW; cv.height = CH;
    return { id, c, cv, ctx: cv.getContext('2d'), cn: mk('div', 'bst-cn', c), en: mk('div', 'bst-en', c), st1: mk('div', 'bst-st', c), st2: mk('div', 'bst-st', c), mx: mk('div', 'bst-mx', c),
      st: Object.assign(fresh(id, ''), { heads: 5, plates: 4, crack: 1, phase: 2, ink: 6, rpm: 6, riddles: 3, walls: 2, jewels: 3 }) };
  });
  function fmtDate(ms) { const d = new Date(ms); return (d.getMonth() + 1) + '-' + String(d.getDate()).padStart(2, '0'); }
  function renderPanel() {
    const sp = (summary && summary.species) || [];
    const found = (id) => demoAll || !!(sp.find((x) => x.id === id) || {}).found;
    hTitle.textContent = t('title');
    hSum.textContent = t('sum', { f: IDS.filter(found).length, t: IDS.length, k: sp.reduce((n, x) => n + (Number(x.kills) || 0), 0) });
    hHint.textContent = t('hint');
    for (const cd of cards) {
      const e = sp.find((x) => x.id === cd.id) || {};
      const ok = found(cd.id);
      cd.c.classList.toggle('found', ok);
      cd.cn.textContent = ok ? SP[cd.id].icon + ' ' + SP[cd.id][L() === 'zh' ? 'zh' : 'en'] : t('unknown');
      cd.en.textContent = ok ? (L() === 'zh' ? SP[cd.id].en : '') + (e.firstSeen ? (L() === 'zh' ? ' · ' : '') + t('first', { d: fmtDate(e.firstSeen) }) : '') : '';
      cd.st1.textContent = ok ? t('kills', { n: Number(e.kills) || 0 }) : '';
      cd.st2.textContent = ok && e.fastestMs ? t('fastest', { d: dur(e.fastestMs) }) : '';
      cd.mx.textContent = ok ? SP[cd.id].short[L()] : t('notyet', { kw: SP[cd.id].kw[L()] });
    }
  }
  function panelFrame() {
    if (!panel.classList.contains('on')) return;
    frame++;
    const sp = (summary && summary.species) || [];
    for (const cd of cards) {
      const ok = demoAll || !!(sp.find((x) => x.id === cd.id) || {}).found;
      if (cd.id === 'clockwork') cd.st.rot += 0.12;
      if (cd.id === 'slime') { // the king's own body for the card
        drawSlimeCard(cd.ctx, cd.st, frame);
      } else drawSpecies(cd.ctx, cd.id, cd.st, frame, isCalm());
      if (!ok) { cd.ctx.globalCompositeOperation = 'source-in'; cd.ctx.fillStyle = '#343c52'; cd.ctx.fillRect(0, 0, CW, CH); cd.ctx.globalCompositeOperation = 'source-over'; }
    }
    requestAnimationFrame(panelFrame);
  }
  function drawSlimeCard(ctx, s, f) {
    ctx.clearRect(0, 0, CW, CH);
    const P = painter(ctx);
    const sq = isCalm() ? 0 : Math.round(sin(f / 14));
    P.EO(GX, 47 + sq, 17, 12 - sq, '#5fbf3a'); P.E(GX - 5, 42 + sq, 6, 3, '#9be27a'); P.R(GX - 17, 57, 35, 2, '#3f8a24');
    P.R(GX - 8, 46, 3, 4, O); P.R(GX + 5, 46, 3, 4, O); P.R(GX - 3, 52, 7, 1, O);
    ctx.save(); ctx.translate(0, -17 + sq); ART.slime(P, s); ctx.restore();
  }
  function togglePanel(on) {
    const want = on == null ? !panel.classList.contains('on') : on;
    panel.classList.toggle('on', want);
    if (want) { renderPanel(); pollState(); requestAnimationFrame(panelFrame); }
  }
  panel.addEventListener('click', () => togglePanel(false));
  document.addEventListener('keydown', (e) => {
    if (e.target && /input|select|textarea/i.test(e.target.tagName || '')) return;
    if (e.key === 'b' || e.key === 'B') togglePanel();
    else if (e.key === 'Escape' && panel.classList.contains('on')) togglePanel(false);
  });
  const bar = document.getElementById('top-bar');
  if (bar) {
    const btn = document.createElement('button'); btn.id = 'bst-btn'; btn.textContent = '📖';
    btn.setAttribute('aria-label', 'Boss bestiary'); btn.setAttribute('data-tip', t('btn'));
    btn.addEventListener('click', () => togglePanel());
    bar.insertBefore(btn, document.getElementById('help-btn'));
  }
  if (QS.get('bestiary')) setTimeout(() => togglePanel(true), 300);

  window.SlimeBestiary = { SP, IDS, drawSpecies, onEvent, togglePanel, get state() { return st; } };
  boot();
})();
