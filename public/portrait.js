/* portrait.js — boss trading cards (opt-in AI art + procedural pixel fallback).
   Pure DOM consumer: hooks in via SlimeArena.on, never writes state. Every
   event-derived string goes through textContent. The AI PNG (if any) is served
   by serve.js at /art/<key>.png; without it each boss still gets a
   deterministic pixel portrait drawn from the same key — everyone gets a card.
   Also loaded by gallery.html (no SlimeArena there) → window.SlimePortrait. */
(function () {
  'use strict';
  const CALM = (() => {
    try {
      if (new URLSearchParams(location.search).has('calm')) return true;
      const s = localStorage.getItem('slimeCalm');
      if (s === '1') return true;
      return s !== '0' && !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return false; }
  })();

  // mirror of core/mapper.hash → core/portrait.keyFor
  function hash(s) { let h = 0; for (const c of String(s || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
  function keyFor(name) { return hash(name).toString(16).padStart(8, '0'); }

  // species table — mirrors core/boss.js TYPES_EN/TYPES_ZH (+ the task it stands for)
  const SPECIES = {
    Bugbear:  { re: /Glitch Slime|错虫史莱姆/, zh: '错虫史莱姆', en: 'Glitch Slime', icon: '🐛', task: { zh: '修 Bug', en: 'Bug fix' },
      pal: ['#07140c', '#12301c', '#3f9c2c', '#8fe04a', '#d9ff7a', '#ff3b3b', '#38e8ff'] },
    Colossus: { re: /Forge Slime|重构史莱姆/, zh: '重构史莱姆', en: 'Forge Slime', icon: '🔨', task: { zh: '重构', en: 'Refactor' },
      pal: ['#1a0b06', '#3a160a', '#c2410c', '#f97316', '#fed7aa', '#fff200', '#9aa3ad'] },
    Hydra:    { re: /Hydra Slime|九头史莱姆/, zh: '九头史莱姆', en: 'Hydra Slime', icon: '🐉', task: { zh: '做新功能', en: 'New feature' },
      pal: ['#04161a', '#0b3036', '#0f766e', '#2dd4bf', '#a7f3d0', '#facc15', '#5eead4'] },
    Wraith:   { re: /Trial Slime|试炼史莱姆/, zh: '试炼史莱姆', en: 'Trial Slime', icon: '👻', task: { zh: '跑测试', en: 'Tests' },
      pal: ['#0d0718', '#1e1236', '#6d28d9', '#a78bfa', '#e9d5ff', '#f5f3ff', '#c4b5fd'] },
    Sphinx:   { re: /Scroll Slime|文档史莱姆/, zh: '文档史莱姆', en: 'Scroll Slime', icon: '📜', task: { zh: '写文档', en: 'Docs' },
      pal: ['#160f04', '#33240a', '#b7791f', '#f6c445', '#fff1b8', '#2563eb', '#fde68a'] },
    Golem:    { re: /Rock Slime|岩石史莱姆/, zh: '岩石史莱姆', en: 'Rock Slime', icon: '🪨', task: { zh: '杂项任务', en: 'Misc task' },
      pal: ['#0c0f0c', '#1f2620', '#57605a', '#8d978f', '#cfd8cf', '#f59e0b', '#4ade80'] },
  };
  const ORDER = ['Bugbear', 'Colossus', 'Hydra', 'Wraith', 'Sphinx', 'Golem'];
  function classify(name) {
    const n = String(name || '');
    for (const id of ORDER) if (SPECIES[id].re.test(n)) return id;
    return ORDER[hash(n) % ORDER.length]; // haiku-named bosses: stable pick
  }
  /** split a template name into its title + species ("「剧毒・Slime」" + "错虫史莱姆") */
  function splitName(name, sp) {
    const n = String(name || '');
    const s = SPECIES[sp];
    for (const suffix of [s.zh, s.en]) {
      const i = n.lastIndexOf(suffix);
      if (i > 0) return n.slice(0, i).trim();
    }
    return n;
  }

  // stream / privacy mode: drop the project part of template names, and show
  // only the species for free-form (haiku, prompt-derived) names.
  function privacyOn() {
    try {
      const q = new URLSearchParams(location.search);
      return q.has('privacy') || q.has('stream') || localStorage.getItem('slimePrivacy') === '1'
        || document.body.classList.contains('privacy') || document.body.classList.contains('stream');
    } catch (e) { return false; }
  }
  function publicTitle(title, sp, lg) {
    const zh = /^「([^・」]+)・[^」]*」$/.exec(title);
    if (zh) return `「${zh[1]}」`;
    const en = /^The (\S+) \S/.exec(title);
    if (en) return `The ${en[1]}`;
    return lg === 'zh' ? SPECIES[sp].zh : SPECIES[sp].en;
  }

  const L = {
    zh: { appears: '⚔ 新 Boss 出现', ai: 'AI 绘制', pixel: '像素版', painting: 'AI 绘制中…', hp: 'HP', est: '预计', tok: 'Token',
      down: '已击败', alive: '战斗中', raid: '团战 BOSS', elite: '精英', title: '本周 Boss 图鉴', empty: '这周还没有遇到 Boss' },
    en: { appears: '⚔ A NEW BOSS APPEARS', ai: 'AI art', pixel: 'Pixel', painting: 'AI painting…', hp: 'HP', est: 'Est.', tok: 'Token',
      down: 'DEFEATED', alive: 'In battle', raid: 'RAID BOSS', elite: 'ELITE', title: 'Boss Gallery · this week', empty: 'No bosses met this week yet' },
  };
  function lang() { return (document.documentElement.lang || '').indexOf('zh') === 0 ? 'zh' : 'en'; }
  function T() { return L[lang()]; }
  function fmtTok(n) { return `≈${Math.round(n / 10000) * 10}k`; } // = arena fmtTokensJs
  function tierFor(est) { return est >= 120000 ? 'raid' : est >= 45000 ? 'elite' : 'normal'; } // = arena bossTierFor

  // ── procedural pixel portrait (32×32, seeded from the boss name) ───────────
  function rng(seed) {
    let s = (seed >>> 0) || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }
  const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
  function pixelPortrait(name) {
    const sp = classify(name), P = SPECIES[sp].pal, r = rng(hash(String(name) + ':px'));
    const N = 32, cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const g = cv.getContext('2d');
    const px = (x, y, c) => { if (x >= 0 && y >= 0 && x < N && y < N) { g.fillStyle = c; g.fillRect(x | 0, y | 0, 1, 1); } };
    // backdrop: dithered two-tone gradient + a glow behind the boss + motes
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const d = Math.hypot(x - 16, y - 17) / 18;
      const t = 1 - d + (BAYER[y % 4][x % 4] / 16 - 0.5) * 0.35;
      px(x, y, t > 0.55 ? P[1] : P[0]);
    }
    for (let i = 0; i < 9; i++) px(r() * N, r() * 20, P[6]);
    // body: a dome with drips, sized by seed
    const cx = 16, base = 28, w = 9 + Math.floor(r() * 3), h = 14 + Math.floor(r() * 4);
    const body = new Set();
    const inBody = (x, y) => body.has(y * N + x);
    for (let y = base - h; y <= base; y++) for (let x = cx - w - 1; x <= cx + w + 1; x++) {
      const dx = (x + 0.5 - cx) / w, dy = (y + 0.5 - base) / h;
      if (dx * dx + dy * dy <= 1 || (y >= base - 2 && Math.abs(x + 0.5 - cx) <= w + 0.6)) body.add(y * N + x);
    }
    const drips = 2 + Math.floor(r() * 3);
    for (let i = 0; i < drips; i++) { const x = cx - w + 2 + Math.floor(r() * (2 * w - 3)); const len = 1 + Math.floor(r() * 3); for (let k = 1; k <= len; k++) body.add((base + k) * N + x); }
    if (sp === 'Hydra') { // two extra heads on necks
      for (const side of [-1, 1]) {
        const hx = cx + side * (w + 1), hy = base - h + 2;
        for (let y = hy - 3; y <= hy + 2; y++) for (let x = hx - 3; x <= hx + 3; x++) if (Math.hypot(x - hx, (y - hy) * 1.2) <= 3.2) body.add(y * N + x);
        for (let y = hy; y <= base - 4; y++) { body.add(y * N + (hx - side)); body.add(y * N + (hx - side * 2)); }
      }
    }
    body.forEach((v) => {
      const x = v % N, y = (v / N) | 0;
      const shade = (x - cx) / w * 0.6 + (y - (base - h)) / h * 0.5;
      let c = shade > 0.75 ? P[2] : shade < -0.15 ? P[4] : P[3];
      if (sp === 'Wraith' && y > base - 4 && (x + y) % 2) c = P[1]; // ghostly hem
      px(x, y, c);
    });
    // outline
    const out = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (inBody(x, y)) continue;
      if (inBody(x + 1, y) || inBody(x - 1, y) || inBody(x, y + 1) || inBody(x, y - 1)) out.push([x, y]);
    }
    out.forEach(([x, y]) => px(x, y, '#05060a'));
    // gloss highlight
    for (let i = 0; i < 3; i++) px(cx - w + 3 + i, base - h + 3 + (i === 0 ? 1 : 0), '#ffffff');
    px(cx - w + 3, base - h + 5, '#ffffff');
    // species accessories (behind/around the face)
    const top = base - h;
    if (sp === 'Bugbear') {
      for (const side of [-1, 1]) for (let k = 0; k < 4; k++) px(cx + side * (3 + k), top - k, '#05060a');
      px(cx - 7, top - 4, P[5]); px(cx + 7, top - 4, P[5]);
      for (let i = 0; i < 4; i++) { const gx = Math.floor(r() * N), gy = Math.floor(6 + r() * 20); for (let k = 0; k < 3; k++) px(gx + k, gy, P[6]); }
    } else if (sp === 'Colossus') {
      for (let x = cx - w + 1; x <= cx + w - 1; x++) { px(x, top + 3, P[6]); px(x, top + 4, '#5b616b'); }
      for (let x = cx - w + 2; x <= cx + w - 2; x += 3) px(x, top + 3, '#e5e7eb');
      for (const dx of [-4, 0, 4]) { px(cx + dx, top - 1, P[5]); px(cx + dx, top - 2, P[5]); px(cx + dx, top, P[6]); }
    } else if (sp === 'Wraith') {
      for (let y = top - 1; y < top + 7; y++) for (let x = cx - w; x <= cx + w; x++) {
        const dx = (x + 0.5 - cx) / (w + 0.5), dy = (y + 0.5 - (top + 7)) / 8.5;
        if (dx * dx + dy * dy <= 1 && !(dx * dx + (dy * 1.3 + 0.1) ** 2 <= 0.42)) px(x, y, '#2a1650');
      }
    } else if (sp === 'Sphinx') {
      for (let k = 0; k < 9; k++) { const c = k % 2 ? P[5] : P[3]; px(cx - w - 1, top + 3 + k, c); px(cx - w, top + 3 + k, c); px(cx + w + 1, top + 3 + k, c); px(cx + w, top + 3 + k, c); }
      for (let x = cx - 3; x <= cx + 3; x++) px(x, top - 1, P[3]);
      px(cx, top - 2, P[5]); px(cx, top - 3, P[3]);
    } else if (sp === 'Golem') {
      for (let i = 0; i < 4; i++) { const rx = cx - w + 2 + Math.floor(r() * (2 * w - 5)), ry = top + 6 + Math.floor(r() * (h - 9)); for (let a = 0; a < 3; a++) for (let b = 0; b < 2; b++) px(rx + a, ry + b, a === 0 ? P[2] : '#6b7280'); }
      for (let x = cx - w + 2; x <= cx + w - 2; x++) if (r() < 0.6) px(x, top + 1 + (r() < 0.5 ? 0 : 1), P[6]);
    }
    // face: angry brows, glowing eyes, fanged mouth
    const ey = top + Math.round(h * 0.42) + (sp === 'Wraith' ? 1 : 0), eo = 3 + Math.floor(r() * 2);
    const eye = sp === 'Wraith' ? '#f5f3ff' : P[5];
    for (const side of [-1, 1]) {
      const ex = cx + side * eo;
      px(ex, ey, eye); px(ex + side, ey, eye); px(ex, ey + 1, eye); px(ex + side, ey + 1, eye);
      px(ex, ey, '#ffffff');
      px(ex - side, ey - 2, '#05060a'); px(ex, ey - 2, '#05060a'); px(ex + side, ey - 1, '#05060a'); // brow slants down to the centre
    }
    const my = ey + 4;
    for (let x = cx - 3; x <= cx + 3; x++) px(x, my, '#05060a');
    px(cx - 2, my + 1, '#ffffff'); px(cx + 2, my + 1, '#ffffff'); if (r() < 0.5) px(cx, my + 1, '#ffffff');
    return cv;
  }

  // ── styles (injected once; sizes scale with the card width --w) ──────────
  function injectStyle() {
    if (document.getElementById('spc-style')) return;
    const st = document.createElement('style');
    st.id = 'spc-style';
    st.textContent = `
.spc{--w:600px;--f0:#cfd6e0;--f1:#6b7685;--glow:rgba(207,214,224,.35);position:relative;width:var(--w);box-sizing:border-box;padding:calc(var(--w)*.035);
  border-radius:calc(var(--w)*.045);border:calc(var(--w)*.016) solid transparent;color:#f4efe4;
  background:linear-gradient(170deg,#1b2030,#0c0f17 55%,#141826) padding-box,linear-gradient(135deg,var(--f0),var(--f1) 45%,var(--f0) 70%,var(--f1)) border-box;
  box-shadow:0 0 0 calc(var(--w)*.004) #000,0 calc(var(--w)*.03) calc(var(--w)*.09) rgba(0,0,0,.65),0 0 calc(var(--w)*.08) var(--glow);
  font-family:"Microsoft YaHei","PingFang SC","Noto Sans CJK SC","Source Han Sans SC",system-ui,sans-serif;text-align:left;overflow:hidden}
.spc.t-elite{--f0:#ffe28a;--f1:#a8741a;--glow:rgba(240,181,65,.45)}
.spc.t-raid{--f0:#ff8a8a;--f1:#7f1d2d;--glow:rgba(255,70,70,.5)}
.spc-rib{display:flex;align-items:center;justify-content:space-between;gap:calc(var(--w)*.02);margin:0 0 calc(var(--w)*.03)}
.spc-rib b{font-size:calc(var(--w)*.058);font-weight:900;letter-spacing:.04em;color:#fff;text-shadow:0 2px 0 #000}
.spc-tier{font-size:calc(var(--w)*.046);font-weight:900;padding:.12em .55em;border-radius:99px;background:linear-gradient(135deg,var(--f0),var(--f1));color:#140d02;white-space:nowrap}
.spc-art{position:relative;width:100%;aspect-ratio:1/1;border-radius:calc(var(--w)*.028);overflow:hidden;background:#05060a;
  box-shadow:inset 0 0 0 calc(var(--w)*.006) var(--f0),0 0 0 calc(var(--w)*.006) #000}
.spc-art canvas,.spc-art img{position:absolute;inset:0;width:100%;height:100%;display:block}
.spc-art canvas{image-rendering:pixelated}
.spc-art img{object-fit:cover;transform:scale(1.12);opacity:0;transition:opacity 1.2s ease}
.spc-art.ai img{opacity:1}
.spc-art::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,transparent 62%,rgba(5,6,10,.72));pointer-events:none}
.spc-badge{position:absolute;z-index:2;left:calc(var(--w)*.025);top:calc(var(--w)*.025);font-size:calc(var(--w)*.05);font-weight:800;padding:.18em .55em;border-radius:.5em;background:rgba(5,6,10,.78);color:#fff;border:1px solid rgba(255,255,255,.35)}
.spc-art.ai .spc-badge{background:linear-gradient(135deg,#7c3aed,#db2777);border-color:transparent}
.spc-stamp{position:absolute;z-index:3;right:6%;bottom:8%;transform:rotate(-12deg);font-size:calc(var(--w)*.085);font-weight:900;color:#ff4d4d;border:calc(var(--w)*.012) solid #ff4d4d;
  border-radius:.25em;padding:.02em .3em;background:rgba(20,0,0,.55);text-shadow:0 2px 0 #000;letter-spacing:.06em}
.spc-name{margin:calc(var(--w)*.03) 0 0;font-size:calc(var(--w)*.092);font-weight:900;line-height:1.12;color:#fff;
  text-shadow:0 3px 0 #000,0 0 calc(var(--w)*.03) var(--glow);overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-all}
.spc-name.long{font-size:calc(var(--w)*.07)}
.spc-sp{margin:calc(var(--w)*.012) 0 0;font-size:calc(var(--w)*.058);font-weight:800;color:var(--f0);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.spc-sp i{font-style:normal;color:#cbd5e1;font-weight:700}
.spc-stats{display:flex;gap:calc(var(--w)*.03);margin-top:calc(var(--w)*.035);align-items:stretch}
.spc-stat{flex:1;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:calc(var(--w)*.025);padding:calc(var(--w)*.018) calc(var(--w)*.03)}
.spc-stat small{display:block;font-size:calc(var(--w)*.05);font-weight:800;color:#cbd5e1;line-height:1.1}
.spc-stat b{display:block;font-size:calc(var(--w)*.106);font-weight:900;line-height:1.05;color:#fff;text-shadow:0 2px 0 #000}
.spc-hp b{color:#ff6b6b}
.spc-bar{height:calc(var(--w)*.022);border-radius:99px;background:#2a0d12;margin-top:calc(var(--w)*.012);overflow:hidden}
.spc-bar span{display:block;height:100%;width:100%;background:linear-gradient(90deg,#ff3b3b,#ff9f43);transition:width .6s ease}
.spc-shine{position:absolute;inset:-20%;pointer-events:none;background:linear-gradient(115deg,transparent 40%,rgba(255,255,255,.28) 48%,rgba(255,255,255,.06) 54%,transparent 60%);transform:translateX(-80%)}
.spc-stage{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;pointer-events:none;perspective:1600px;
  background:radial-gradient(ellipse at center,rgba(5,6,10,.55),rgba(5,6,10,.15) 70%);transition:opacity .5s ease}
.spc-stage.out{opacity:0}
.spc-stage .spc{--w:min(50vh,88vw)}
.spc-flip{animation:spcFlip .9s cubic-bezier(.2,.9,.25,1.15) both}
.spc-flip .spc-shine{animation:spcShine 1.1s .8s ease-out both}
@keyframes spcFlip{0%{transform:rotateY(170deg) scale(.55);opacity:0}35%{opacity:1}100%{transform:rotateY(0) scale(1);opacity:1}}
@keyframes spcShine{to{transform:translateX(80%)}}
.spc-fade{animation:spcFade .5s ease both}
@keyframes spcFade{from{opacity:0}to{opacity:1}}
.spc-dock{position:fixed;z-index:30;top:50%;transform:translateY(-50%);pointer-events:none;transition:opacity .6s ease}
.spc-dock.hide{opacity:0}
`;
    document.head.appendChild(st);
  }

  // ── card builder (shared by the arena intro, the dock and the gallery) ────
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; }
  /** @param {{name:string, hp?:number, est?:number, defeated?:boolean, gallery?:boolean, ribbon?:string}} o */
  function buildCard(o) {
    injectStyle();
    const t = T(), lg = lang();
    const sp = classify(o.name), S = SPECIES[sp];
    const tier = tierFor(o.est || 0);
    const card = el('div', `spc t-${tier}`);
    if (tier === 'normal') { // species-coloured foil for regular bosses; elite/raid keep gold/crimson
      card.style.setProperty('--f0', S.pal[4]); card.style.setProperty('--f1', S.pal[2]); card.style.setProperty('--glow', S.pal[3] + '59');
    }
    const rib = el('div', 'spc-rib');
    rib.appendChild(el('b', '', o.ribbon != null ? o.ribbon : t.appears));
    if (tier !== 'normal') rib.appendChild(el('span', 'spc-tier', tier === 'raid' ? t.raid : t.elite));
    if (o.ribbon !== '' || tier !== 'normal') card.appendChild(rib);
    const art = el('div', 'spc-art');
    art.appendChild(pixelPortrait(o.name));
    const img = el('img'); img.alt = '';
    art.appendChild(img);
    const badge = el('span', 'spc-badge', t.pixel);
    art.appendChild(badge);
    if (o.defeated) art.appendChild(el('span', 'spc-stamp', t.down));
    card.appendChild(art);
    const full = splitName(o.name, sp);
    const templated = full !== String(o.name || ''); // ends in a species suffix → a template name
    const title = privacyOn() ? (templated ? publicTitle(full, sp, lg) : (lg === 'zh' ? S.zh : S.en)) : full;
    const nm = el('div', 'spc-name', title);
    if (title.length > (lg === 'zh' ? 10 : 22)) nm.classList.add('long');
    card.appendChild(nm);
    const spl = el('div', 'spc-sp', `${S.icon} ${lg === 'zh' ? S.zh : S.en} `);
    spl.appendChild(el('i', '', `· ${S.task[lg]}`));
    card.appendChild(spl);
    let hpB = null, hpBar = null;
    if (!o.gallery) {
      const stats = el('div', 'spc-stats');
      const hp = el('div', 'spc-stat spc-hp');
      hp.appendChild(el('small', '', t.hp));
      hpB = el('b', '', `${Math.max(0, Math.round(o.hp == null ? 100 : o.hp))}%`);
      hp.appendChild(hpB);
      const bar = el('div', 'spc-bar'); hpBar = el('span'); hpBar.style.width = `${o.hp == null ? 100 : o.hp}%`; bar.appendChild(hpBar); hp.appendChild(bar);
      stats.appendChild(hp);
      if (o.est) {
        const es = el('div', 'spc-stat');
        es.appendChild(el('small', '', `${t.est} ${t.tok}`));
        es.appendChild(el('b', '', fmtTok(o.est)));
        stats.appendChild(es);
      }
      card.appendChild(stats);
    }
    card.appendChild(el('div', 'spc-shine'));
    const api = {
      el: card, key: keyFor(o.name), name: o.name,
      setHp(v) { if (!hpB || typeof v !== 'number') return; const p = Math.max(0, Math.min(100, Math.round(v))); hpB.textContent = `${p}%`; hpBar.style.width = `${p}%`; },
      setPainting(on) { if (!art.classList.contains('ai')) badge.textContent = on ? t.painting : t.pixel; },
      setDefeated() { if (!art.querySelector('.spc-stamp')) art.appendChild(el('span', 'spc-stamp', t.down)); api.setHp(0); },
      loadArt(src) {
        img.onload = () => { art.classList.add('ai'); badge.textContent = t.ai; };
        img.src = src;
      },
    };
    return api;
  }

  // AI art loader with polling: the painter runs out-of-band (~15–60 s)
  let artIndex = null; // { enabled, items } from /art/index.json
  async function fetchIndex() {
    try { const r = await fetch('/art/index.json', { cache: 'no-store' }); if (r.ok) artIndex = await r.json(); } catch (e) {}
    return artIndex;
  }
  function attachArt(card, untilMs) {
    const url = `/art/${card.key}.png`;
    let alive = true;
    const tryOnce = async () => {
      if (!alive) return;
      try {
        const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
        if (r.ok) { card.loadArt(url + '?t=' + Date.now()); card.setPainting(false); return; }
      } catch (e) {}
      if (artIndex && artIndex.enabled && Date.now() < untilMs) { card.setPainting(true); setTimeout(tryOnce, 3000); }
      else card.setPainting(false);
    };
    tryOnce();
    return () => { alive = false; };
  }

  // ── arena integration ─────────────────────────────────────────────────────
  function sessionQS() {
    try { const s = new URLSearchParams(location.search).get('session'); return s ? `?session=${encodeURIComponent(s)}` : ''; } catch (e) { return ''; }
  }
  let dock = null, dockCard = null, stopArt = null, hpTimer = null, shownBoss = null;
  function gutter() {
    const ref = document.getElementById('stage-wrap');
    if (!ref) return 0;
    return window.innerWidth - ref.getBoundingClientRect().right;
  }
  function clearDock() {
    if (stopArt) stopArt();
    if (hpTimer) clearInterval(hpTimer);
    stopArt = null; hpTimer = null;
    if (dock) { const d = dock; d.classList.add('hide'); setTimeout(() => d.remove(), 700); }
    dock = null; dockCard = null;
  }
  function placeDock() {
    if (!dock) return;
    const gw = gutter();
    if (gw < 340) { dock.style.display = 'none'; return; }
    const w = Math.min(gw - 64, 520, window.innerHeight * 0.6);
    dock.style.display = '';
    dockCard.el.style.setProperty('--w', `${Math.round(w)}px`);
    dock.style.right = `${Math.round((gw - w) / 2)}px`;
  }
  async function showEncounter(d) {
    const name = d.bossName;
    if (!name || name === shownBoss) return;
    shownBoss = name;
    clearDock();
    await fetchIndex();
    let hp = 100;
    try { const r = await fetch('/state' + sessionQS(), { cache: 'no-store' }); const s = await r.json(); if (s && s.snapshot && s.snapshot.boss && s.snapshot.boss.name === name) hp = s.snapshot.boss.hp; } catch (e) {}
    const until = Date.now() + 120000;
    // 1) the reveal: a big flipped trading card, centre stage, ~3.6 s
    const stage = el('div', 'spc-stage');
    const intro = buildCard({ name, hp, est: d.est });
    intro.el.classList.add(CALM ? 'spc-fade' : 'spc-flip');
    stage.appendChild(intro.el);
    document.body.appendChild(stage);
    const stopIntroArt = attachArt(intro, until);
    setTimeout(() => { stage.classList.add('out'); setTimeout(() => { stopIntroArt(); stage.remove(); }, 600); }, CALM ? 3200 : 3600);
    // 2) the dock: the same card parks in the side gutter for the whole fight (wide screens / stream layouts)
    setTimeout(() => {
      if (shownBoss !== name) return;
      dock = el('div', 'spc-dock');
      dockCard = buildCard({ name, hp, est: d.est, ribbon: '' });
      dockCard.el.classList.add('spc-fade');
      dock.appendChild(dockCard.el);
      document.body.appendChild(dock);
      placeDock();
      stopArt = attachArt(dockCard, until);
      hpTimer = setInterval(async () => {
        try {
          const r = await fetch('/state' + sessionQS(), { cache: 'no-store' });
          const s = await r.json();
          if (dockCard && s && s.snapshot && s.snapshot.boss && s.snapshot.boss.name === name) dockCard.setHp(s.snapshot.boss.hp);
        } catch (e) {}
      }, 3000);
    }, CALM ? 3300 : 3900);
  }
  function onBossDown() {
    if (!dockCard) return;
    dockCard.setDefeated();
    const was = dock;
    setTimeout(() => { if (dock === was) { clearDock(); shownBoss = null; } }, 6000);
  }

  window.SlimePortrait = { keyFor, classify, splitName, pixelPortrait, buildCard, attachArt, fetchIndex, tierFor, SPECIES, L, lang, show: showEncounter };
  if (window.SlimeArena && typeof window.SlimeArena.on === 'function') {
    window.SlimeArena.on((d) => {
      if (!d || !d.kind) return;
      if (d.kind === 'encounter') showEncounter(d);
      else if (d.kind === 'boss_down') onBossDown();
    });
    window.addEventListener('resize', placeDock);
  }
})();
