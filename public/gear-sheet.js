// Gear character sheet — "your plugins are your gear", for real.
// Pure DOM consumer of GET /gear (built server-side from the read-only gear
// cache). Toggle with the 🎒 button or G; ?gear=1 opens it on load.
// Stream mode (?private=1 / ?stream=1 / the 🙈 button) asks the server for a
// sheet with every setup-derived name already replaced — real names never reach
// the page. All text goes through textContent; sized for a 1080p livestream.
(function () {
  'use strict';
  const qs = new URLSearchParams(location.search);
  const ls = (/** @type {string} */ k, /** @type {string=} */ v) => {
    try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { /* storage blocked */ }
    return null;
  };
  const CALM = document.body.classList.contains('calm') || qs.has('calm')
    || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  let priv = qs.has('private') || qs.has('stream') || ls('slimeGearPrivate') === '1';
  let lang = qs.get('lang') || (document.documentElement.lang === 'zh' ? 'zh' : '');
  let open = false, data = null, pollT = 0;

  const RARC = { common: '#8a919c', uncommon: '#4cd964', rare: '#3d9bff', epic: '#b866ff', legendary: '#ff9a2e' };
  const CLASSC = { berserker: '#ff5a46', summoner: '#b07cff', archmage: '#4aa8ff', scribe: '#6abe30', scout: '#f0b541', novice: '#c8ccd6' };

  // ── pixel sprites (12×12). k outline · a main · b light · c dark · w white
  //    m metal · n metal dark · o wood · p wood dark · y gold · g gem (rarity)
  const SPR = {
    sword: ['.........kkk', '........kwmk', '.......kwmnk', '......kwmnk.', '.....kwmnk..', '.kk.kwmnk...',
      '.kykwmnk....', '..kyynk.....', '..kpyyk.....', '.kpok.kyk...', 'kgpk...kk...', '.kk.........'],
    dagger: ['..........kk', '.........kwk', '........kwk.', '.......kwk..', '......kwk...', '.....kwk....',
      '..k.kwk.....', '..kykk......', '...kyk......', '..kpkyk.....', '.kgk..kk....', '..k.........'],
    staff: ['.......kkk..', '......kgggk.', '......kgwgk.', '......kgggk.', '.......kok..', '......kok...',
      '.....kok....', '....kok.....', '...kok......', '..kok.......', '.kok........', '.kk.........'],
    helm: ['....kkkk....', '..kkmmmmkk..', '.kmmwmmmmnk.', '.kmwmmmmmnk.', 'kmmmmmmmmmnk', 'kmkkkkkkkknk',
      'kmk.k..k.knk', 'kmkkkkkkkknk', 'kmmmmmmmmmnk', 'knmmmmmmmnnk', '.knnkkkknnk.', '..kk....kk..'],
    chest: ['.kk......kk.', 'kmmk....kmmk', 'kmmmkkkkmmnk', '.kmwmmmmmnk.', '.kmwmyymmnk.', '.kmmmyymmnk.',
      '.kmmmmmmmnk.', '..kmmmmmnk..', '..kmmmmmnk..', '..knmmmnnk..', '...knnnnk...', '....kkkk....'],
    cloak: ['....kkkk....', '...kaaaak...', '..kabyybak..', '..kaakkaak..', '.kabakkaack.', '.kabakkaack.',
      'kabaakkaaack', 'kabaakkaaack', 'kaaaakkaaack', 'kaacakkacack', 'kacaccaccack', 'kkkkkkkkkkkk'],
    boots: ['...kkkkk....', '...kmmnk....', '...kmmnk....', '...kyyyk....', '...kmmnk....', '...kmmnk....',
      '...kmmnkk...', '...kmmmnnkk.', '..kmmmmmmnnk', '..kwmmmmmmnk', '..knnnnnnnnk', '..kkkkkkkkkk'],
    ring: ['....kkkk....', '...kgggwk...', '...kggggk...', '....kyyk....', '..kkyyyykk..', '.kyyk..kyyk.',
      'kyk......kyk', 'kyk......kyk', 'kyk......kyk', '.kyyk..kyyk.', '..kkyyyykk..', '....kkkk....'],
    lute: ['..........kk', '.........kok', '........kok.', '.......kpk..', '......kok...', '..kkkkok....',
      '.kaabkk.....', 'kabakkak....', 'kaakkaak....', 'kaaaaaak....', '.kcaaak.....', '..kkkk......'],
    drum: ['.kk......kk.', '..kk....kk..', '...kk..kk...', '..kkkkkkkk..', '.kwwwwwwwwk.', 'kwwmmmmmmwwk',
      'kkwwwwwwwwkk', 'kaykaykaykak', 'kakyakyakyak', 'kaaaaaaaaaak', '.kcccccccck.', '..kkkkkkkk..'],
    lens: ['...kkkkk....', '..kyyyyyk...', '.kybbbwwyk..', 'kybbbbbwbyk.', 'kybbbbbbbyk.', 'kybbbbbbbyk.',
      'kybbbbbbbyk.', '.kybbbbbyk..', '..kyyyyykok.', '...kkkkk.kok', '..........kk', '............'],
    quill: ['..........kk', '........kkwk', '.......kwwbk', '......kwwbk.', '.....kwwbk..', '....kwwbk...',
      '...kwwbk....', '...kwbk.....', '..kwbk......', '..kbk.......', '.kyk........', '.k..........'],
    scroll: ['............', '.kkkkkkkkkk.', 'kwwwwwwwwwwk', '.kbbbbbbbbk.', '.kbkkkkkbbk.', '.kbbbbbbbbk.',
      '.kbkkkkbbbk.', '.kbbbbbbbbk.', '.kbkkkkkkbk.', '.kbbbbbbgbk.', 'kwwwwwwwwwwk', '.kkkkkkkkkk.'],
    slime: ['............', '............', '....kkkk....', '...kaaaak...', '..kabaaaak..', '.kabaaaaaak.',
      '.kakwaakwak.', 'kaakkaakkaak', 'kaaaaaaaaaak', 'kaaaaccaaaak', '.kcaaaaaack.', '..kkkkkkkk..'],
    bat: ['............', '............', 'k....kk....k', 'kk..kaak..kk', 'kak.kwwk.kak', 'kaakkaakkaak',
      'kaaaaaaaaaak', '.kaaaaaaaak.', '..kak..kak..', '...k....k...', '............', '............'],
    owl: ['.kk......kk.', '.kak....kak.', '.kaakkkkaak.', 'kawwwaawwwak', 'kawkwaawkwak', 'kawwwyywwwak',
      'kaaaayyaaaak', 'kabbaaaabbak', 'kabbbaabbbak', '.kabbbbbbak.', '..kkyk.kykk.', '............'],
    golem: ['...kkkkkk...', '..knnnnnnk..', '..kngnngnk..', '..knnnnnnk..', 'kkknnnnnnkkk', 'knnkmmmmknnk',
      'knnkmgmmknnk', 'knnkmmmmknnk', 'kkkkmmmmkkkk', '...knnnnk...', '..knnkknnk..', '..kkk..kkk..'],
    drake: ['............', '.k......kk..', 'kak....kaak.', 'kaak..kawkak', 'kaaakkaaaaak', '.kaaaaaaayk.',
      '..kaaaaaak..', '.kaabbbaak..', 'kaabbbbaak..', 'kak.kaak.kk.', 'kk..kk.kk...', '............'],
    wisp: ['....kkk.....', '...kbbbk....', '..kbwwbbk...', '.kbwwwbbak..', '.kbwkwkbak..', '.kbbbbbbak..',
      '.kabbbbaak..', '..kaaaaak...', '...kaaak.k..', '....kaakak..', '.....kaak...', '......kk....'],
    amulet: ['..kk....kk..', '.kyk....kyk.', '..kyk..kyk..', '...kykkyk...', '....kyyk....', '...kkyykk...',
      '..kyggggyk..', '.kygwggggyk.', '.kyggggggyk.', '.kyggggggyk.', '..kyggggyk..', '...kkkkkk...'],
    heart: ['............', '.kkk...kkk..', 'kaaak.kaaak.', 'kwbaakaaaaak', 'kbaaaaaaaaak', 'kaaaaaaaaaak',
      '.kaaaaaaaak.', '..kaaaaaak..', '...kaaaak...', '....kaak....', '.....kk.....', '............'],
  };
  // main colour per sprite kind (a/b/c derive from it)
  const MAIN = { cloak: '#7b55d0', lute: '#c07a3a', drum: '#c0453c', scroll: '#e6d3a3', slime: '#6abe30', bat: '#6a4c8c',
    owl: '#a07040', golem: '#8a8f9c', drake: '#d0503c', wisp: '#4aa8ff', heart: '#6abe30', amulet: '#f0b541' };
  const ALIAS = { key: 'ring', chalice: 'ring', horn: 'ring', compass: 'ring', prism: 'ring' };

  /** @param {string} hex @param {number} f */
  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (/** @type {number} */ s) => Math.max(0, Math.min(255, Math.round(f >= 0 ? s + (255 - s) * f : s * (1 + f))));
    return '#' + [ch(n >> 16), ch((n >> 8) & 255), ch(n & 255)].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  /** @param {string} kind @param {string} gem @param {string=} main */
  function sprite(kind, gem, main) {
    const rows = SPR[kind] || SPR[ALIAS[kind]] || SPR.ring;
    const a = main || MAIN[kind] || '#c8ccd6';
    const pal = { k: '#14161c', a, b: shade(a, 0.35), c: shade(a, -0.35), w: '#f6f2e6', m: '#cdd2dc', n: '#7d8597',
      o: '#9a6232', p: '#5e3a1c', y: '#f0b541', g: gem };
    if (kind === 'lens') pal.b = '#9fd8ff';
    if (kind === 'quill') pal.b = '#b9c6e0';
    if (kind === 'scroll') { pal.w = '#f3e6c4'; pal.b = a; }
    const cv = document.createElement('canvas');
    cv.width = 12; cv.height = 12;
    const g = cv.getContext('2d');
    if (g) rows.forEach((r, y) => { for (let x = 0; x < 12; x++) { const c = pal[r[x]]; if (c) { g.fillStyle = c; g.fillRect(x, y, 1, 1); } } });
    cv.className = 'gs-px';
    return cv;
  }
  // the arena's knight (12×14), gold trim recoloured to the class colour
  const KNIGHT = ['...22222....', '..2333332...', '..2313132...', '..2333332...', '.222222222..', '.112111211..',
    '.122222221..', '.121222121..', '.221222122..', '..1122211...', '..1144411...', '..1444441...', '.214...412..', '.22.....22..'];
  /** @param {string} cls */
  function knight(cls) {
    const pal = { 1: '#7fa8c0', 2: CLASSC[cls] || '#f0b541', 3: '#e8e0d0', 4: '#2e3547' };
    const cv = document.createElement('canvas');
    cv.width = 12; cv.height = 14;
    const g = cv.getContext('2d');
    if (g) KNIGHT.forEach((r, y) => { for (let x = 0; x < 12; x++) { const c = pal[r[x]]; if (c) { g.fillStyle = c; g.fillRect(x, y, 1, 1); } } });
    cv.className = 'gs-px gs-knight';
    return cv;
  }

  // ── styles (all sizes in --u = 1% of a 16:9 box → 19.2 px at 1920×1080) ──
  const css = `
#gear-btn{position:relative;z-index:4;flex-shrink:0;background:var(--btn-bg);color:var(--btn-fg);border:1px solid var(--btn-border);font-size:11px;width:19px;height:19px;cursor:pointer;padding:0;display:inline-flex;align-items:center;justify-content:center}
#gear-btn:hover{color:#fff;box-shadow:inset 0 0 0 1px var(--accent)}
#gear-sheet{position:fixed;inset:0;z-index:200;display:none;align-items:center;justify-content:center;background:radial-gradient(circle at 30% 30%,#1d2130,#07080c 75%);font-family:"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",system-ui,sans-serif;color:#f2ede0;--u:min(1vw,1.7778vh)}
#gear-sheet.open{display:flex}
.gs-box{width:calc(var(--u)*100);height:calc(var(--u)*56.25);display:grid;grid-template-rows:calc(var(--u)*7.4) 1fr calc(var(--u)*3.6);padding:calc(var(--u)*1.4) calc(var(--u)*2);gap:calc(var(--u)*.8);position:relative}
.gs-head{display:flex;align-items:center;gap:calc(var(--u)*1.6);border-bottom:calc(var(--u)*.2) solid #f0b54155;padding-bottom:calc(var(--u)*.6)}
.gs-title{font-size:calc(var(--u)*2.6);font-weight:800;letter-spacing:.06em;color:#f0b541;text-shadow:0 .12em 0 #000}
.gs-title small{font-size:.55em;color:#c9b98a;margin-left:.6em;letter-spacing:.12em}
.gs-score{margin-left:auto;display:flex;align-items:baseline;gap:calc(var(--u)*.8);background:#00000080;border:calc(var(--u)*.15) solid #f0b54199;padding:calc(var(--u)*.2) calc(var(--u)*1.2);border-radius:calc(var(--u)*.6)}
.gs-score span{font-size:calc(var(--u)*1.7);color:#e8d9b0;font-weight:700}
.gs-score b{font-size:calc(var(--u)*3.6);color:#ffd36b;font-weight:900;text-shadow:0 0 .4em #ff9a2e88,0 .08em 0 #000;font-variant-numeric:tabular-nums}
.gs-ctl{background:#232733;color:#f2ede0;border:calc(var(--u)*.15) solid #5a6175;font-size:calc(var(--u)*1.7);height:calc(var(--u)*3.6);min-width:calc(var(--u)*3.6);padding:0 calc(var(--u)*.8);cursor:pointer;border-radius:calc(var(--u)*.5);font-weight:700}
.gs-ctl.on{background:#f0b541;color:#16130b;border-color:#f0b541}
.gs-body{display:grid;grid-template-columns:calc(var(--u)*33) 1fr;gap:calc(var(--u)*2);min-height:0}
.gs-hero{display:flex;flex-direction:column;align-items:stretch;gap:calc(var(--u)*.3);background:linear-gradient(180deg,#ffffff0d,#00000040);border:calc(var(--u)*.15) solid #ffffff1f;border-radius:calc(var(--u)*1);padding:calc(var(--u)*1) calc(var(--u)*1.2);min-height:0}
.gs-top{display:flex;align-items:center;gap:calc(var(--u)*1.4)}
.gs-id{display:flex;flex-direction:column;gap:calc(var(--u)*.45);min-width:0}
.gs-ava{position:relative;flex-shrink:0;height:calc(var(--u)*10.5);width:calc(var(--u)*11);display:flex;align-items:flex-end;justify-content:flex-start}
.gs-ava::before{content:"";position:absolute;inset:-12%;border-radius:50%;background:radial-gradient(circle,var(--cc) 0,transparent 62%);opacity:.45}
.gs-px{image-rendering:pixelated;image-rendering:crisp-edges;display:block}
.gs-knight{height:calc(var(--u)*10);width:auto;position:relative;filter:drop-shadow(0 calc(var(--u)*.3) 0 #000)}
.gs-ava .gs-wpn{position:absolute;right:0;bottom:2%;height:calc(var(--u)*4.6);width:auto;filter:drop-shadow(0 0 calc(var(--u)*.5) var(--wc))}
#gear-sheet:not(.calm) .gs-knight{animation:gsbob 1.6s ease-in-out infinite}
@keyframes gsbob{50%{transform:translateY(calc(var(--u)*-.4))}}
.gs-cls{font-size:calc(var(--u)*4.4);font-weight:900;line-height:1;color:var(--cc);text-shadow:0 .06em 0 #000,0 0 .35em #0009;letter-spacing:.08em}
.gs-sub{font-size:calc(var(--u)*1.35);font-weight:800;color:#e8d9b0}
.gs-clsen{font-size:calc(var(--u)*1.35);font-weight:800;letter-spacing:.12em;color:#e8e0d0;opacity:.9}
.gs-why{font-size:calc(var(--u)*1.3);text-align:left;color:#f2ede0;background:#0008;padding:calc(var(--u)*.25) calc(var(--u)*.9);border-radius:calc(var(--u)*.4);line-height:1.3}
.gs-why b{color:var(--cc);display:block;font-size:1.15em}
.gs-radar{width:100%;flex:1;min-height:0}
.gs-slots{display:grid;grid-template-rows:repeat(6,1fr);gap:calc(var(--u)*.7);min-height:0}
.gs-row{display:grid;grid-template-columns:calc(var(--u)*8.2) 1fr;gap:calc(var(--u)*.8);align-items:stretch;min-height:0}
.gs-lab{display:flex;flex-direction:column;justify-content:center;background:#ffffff0f;border-left:calc(var(--u)*.35) solid #f0b541;padding-left:calc(var(--u)*.7);border-radius:calc(var(--u)*.3)}
.gs-lab b{font-size:calc(var(--u)*1.9);font-weight:900;line-height:1.1}
.gs-lab i{font-style:normal;font-size:calc(var(--u)*1.25);color:#c9b98a;letter-spacing:.08em;line-height:1.2}
.gs-tiles{display:grid;grid-template-columns:repeat(3,1fr) calc(var(--u)*5);gap:calc(var(--u)*.7);min-width:0}
.gs-tile{display:grid;grid-template-columns:calc(var(--u)*5.6) 1fr;gap:calc(var(--u)*.6);align-items:center;background:linear-gradient(90deg,color-mix(in srgb,var(--rc) 28%,#14161c),#14161ccc);border:calc(var(--u)*.18) solid var(--rc);border-radius:calc(var(--u)*.5);padding:calc(var(--u)*.3) calc(var(--u)*.6);min-width:0;box-shadow:0 0 calc(var(--u)*.9) color-mix(in srgb,var(--rc) 45%,transparent)}
.gs-tile.empty{border-style:dashed;background:#ffffff08;box-shadow:none;opacity:.75}
.gs-tile.empty .gs-px{opacity:.25;filter:grayscale(1)}
.gs-tile.r-legendary{box-shadow:0 0 calc(var(--u)*1.4) color-mix(in srgb,var(--rc) 75%,transparent)}
#gear-sheet:not(.calm) .gs-tile.r-legendary{animation:gsglow 2.4s ease-in-out infinite}
@keyframes gsglow{50%{box-shadow:0 0 calc(var(--u)*2.2) var(--rc)}}
.gs-tile .gs-px{width:calc(var(--u)*5.2);height:calc(var(--u)*5.2);background:#0007;border-radius:calc(var(--u)*.3)}
.gs-txt{min-width:0;display:flex;flex-direction:column;justify-content:center}
.gs-name{font-size:calc(var(--u)*1.7);font-weight:800;line-height:1.12;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:normal;overflow-wrap:anywhere;text-shadow:0 .08em 0 #000}
.gs-meta{font-size:calc(var(--u)*1.3);letter-spacing:-.01em;font-weight:700;color:var(--rc);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gs-more{display:flex;align-items:center;justify-content:center;font-size:calc(var(--u)*1.6);font-weight:900;color:#e8d9b0;background:#ffffff0f;border-radius:calc(var(--u)*.5);border:calc(var(--u)*.15) solid #ffffff22}
.gs-foot{display:flex;align-items:center;justify-content:space-between;gap:calc(var(--u)*1);font-size:calc(var(--u)*1.3);color:#c9b98a;min-width:0}
.gs-foot b{color:#f0b541;font-size:calc(var(--u)*1.5)}
.gs-foot .gs-dust{color:#e8e0d0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gs-foot>div:first-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1 1 auto}
.gs-foot .gs-dust{flex:0 1 auto;min-width:0}
#gear-sheet.en .gs-name{font-size:calc(var(--u)*1.5)}
#gear-sheet.en .gs-cls{font-size:calc(var(--u)*3.3);letter-spacing:.02em}
#gear-sheet.en .gs-lab b{font-size:calc(var(--u)*1.55)}
#gear-sheet.en .gs-title{font-size:calc(var(--u)*2.3)}
#gear-sheet.open:not(.calm) .gs-tile{animation:gsin .45s cubic-bezier(.2,1.4,.4,1) both;animation-delay:var(--d,0s)}
#gear-sheet.open:not(.calm) .gs-tile.r-legendary{animation:gsin .45s cubic-bezier(.2,1.4,.4,1) both,gsglow 2.4s ease-in-out .6s infinite;animation-delay:var(--d,0s),calc(var(--d,0s) + .6s)}
#gear-sheet.open:not(.calm) .gs-hero{animation:gsin .5s ease-out both}
@keyframes gsin{from{opacity:0;transform:translateY(calc(var(--u)*1.5)) scale(.92)}to{opacity:1;transform:none}}
#gear-toast{position:absolute;left:50%;top:18%;transform:translateX(-50%);z-index:25;display:none;align-items:center;gap:10px;padding:6px 16px 6px 8px;background:rgba(13,15,20,.9);border:3px solid var(--rc,#f0b541);border-radius:8px;box-shadow:0 0 18px var(--rc,#f0b541);color:#f2ede0;font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif;font-weight:900;font-size:clamp(16px,2.6vw,34px);white-space:nowrap;pointer-events:none}
#gear-toast.show{display:flex}
#gear-toast:not(.calm).show{animation:gstoast 1.8s ease-out both}
@keyframes gstoast{0%{opacity:0;transform:translate(-50%,10px) scale(.8)}12%{opacity:1;transform:translate(-50%,0) scale(1.06)}20%{transform:translate(-50%,0) scale(1)}80%{opacity:1}100%{opacity:0}}
#gear-toast .gs-px{width:clamp(28px,4vw,56px);height:clamp(28px,4vw,56px)}
#gear-toast small{display:block;font-size:.6em;color:var(--rc,#f0b541)}
.gs-msg{font-size:calc(var(--u)*3);font-weight:800;color:#f0b541;text-align:center;margin:auto}
.gs-badge{position:absolute;top:calc(var(--u)*-.2);left:50%;transform:translate(-50%,-100%);font-size:calc(var(--u)*1.3);background:#c83737;color:#fff;padding:calc(var(--u)*.15) calc(var(--u)*.8);border-radius:calc(var(--u)*.4);font-weight:800;white-space:nowrap}
`;
  const st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  /** @param {string} tag @param {string=} cls @param {string|number=} text */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }
  const num = (/** @type {number} */ n) => Number(n || 0).toLocaleString('en-US');
  const fmt = (/** @type {string} */ tpl, /** @type {Record<string, unknown>} */ v) => String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? String(v[k]) : m));

  const root = el('div');
  root.id = 'gear-sheet';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  if (CALM) root.classList.add('calm');
  document.body.appendChild(root);

  // top-bar button (before the help button)
  const btn = el('button', '', '🎒');
  btn.id = 'gear-btn';
  btn.setAttribute('aria-label', 'Character sheet (G)');
  btn.dataset.tip = 'Character sheet (G)';
  const help = document.getElementById('help-btn');
  if (help && help.parentNode) help.parentNode.insertBefore(btn, help);
  btn.addEventListener('click', () => toggle());

  /** radar chart as SVG (no innerHTML) */
  function radar(stats, color) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '-292 -160 584 318');
    svg.setAttribute('class', 'gs-radar');
    const mk = (/** @type {string} */ t, /** @type {Record<string, string|number>} */ at) => {
      const e = document.createElementNS(NS, t);
      for (const k in at) e.setAttribute(k, String(at[k]));
      svg.appendChild(e);
      return e;
    };
    const n = stats.length, R = 92;
    const pt = (/** @type {number} */ i, /** @type {number} */ r) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      return [Math.cos(ang) * r, Math.sin(ang) * r];
    };
    for (const f of [0.25, 0.5, 0.75, 1]) {
      mk('polygon', { points: stats.map((_, i) => pt(i, R * f).join(',')).join(' '), fill: f === 1 ? '#ffffff08' : 'none', stroke: '#ffffff30', 'stroke-width': 1.5 });
    }
    stats.forEach((_, i) => { const [x, y] = pt(i, R); mk('line', { x1: 0, y1: 0, x2: x, y2: y, stroke: '#ffffff26', 'stroke-width': 1.5 }); });
    mk('polygon', { points: stats.map((s, i) => pt(i, (R * Math.max(4, s.v)) / 100).join(',')).join(' '),
      fill: color, 'fill-opacity': 0.42, stroke: color, 'stroke-width': 4, 'stroke-linejoin': 'round' });
    stats.forEach((s, i) => {
      const [x, y] = pt(i, (R * Math.max(4, s.v)) / 100);
      mk('circle', { cx: x, cy: y, r: 5.5, fill: '#fff', stroke: color, 'stroke-width': 3 });
      const [lx, ly] = pt(i, R + 30);
      const anchor = Math.abs(lx) < 20 ? 'middle' : lx > 0 ? 'start' : 'end';
      const tx = mk('text', { x: lx + (anchor === 'start' ? -14 : anchor === 'end' ? 14 : 0), y: ly - 2, 'text-anchor': anchor,
        'font-size': 30, 'font-weight': 900, fill: '#f2ede0', stroke: '#000', 'stroke-width': 5, 'paint-order': 'stroke' });
      tx.textContent = (lang === 'zh' ? s.zh : s.en) + ' ' + s.v;
      const sub = mk('text', { x: lx + (anchor === 'start' ? -14 : anchor === 'end' ? 14 : 0), y: ly + 21, 'text-anchor': anchor,
        'font-size': 22, 'font-weight': 700, fill: '#c9b98a', stroke: '#000', 'stroke-width': 4, 'paint-order': 'stroke' });
      sub.textContent = (lang === 'zh' ? s.hintZh : s.hintEn) + ' ×' + num(s.n);
    });
    return svg;
  }

  let animateNext = false;
  /** @param {HTMLElement} node @param {number} to */
  function countUp(node, to) {
    const t0 = performance.now();
    const step = (/** @type {number} */ now) => {
      const k = Math.min(1, (now - t0) / 1100);
      node.textContent = num(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function render() {
    root.replaceChildren();
    const box = el('div', 'gs-box');
    root.appendChild(box);
    const L = (data && data.labels) || {};
    const zh = lang === 'zh';
    const sh = data && data.sheet;
    root.classList.toggle('en', !zh);

    const head = el('div', 'gs-head');
    const title = el('div', 'gs-title', '🎒 ' + (L.title || 'Character Sheet'));
    title.appendChild(el('small', '', zh ? 'CHARACTER SHEET' : '角色卡'));
    head.appendChild(title);
    const score = el('div', 'gs-score');
    score.appendChild(el('span', '', L.score || 'Gear Score'));
    const sb = el('b', '', sh ? num(sh.score) : '—');
    score.appendChild(sb);
    if (sh && !CALM && animateNext) countUp(sb, sh.score);
    head.appendChild(score);
    const pb = el('button', 'gs-ctl' + (priv ? ' on' : ''), priv ? '🙈' : '👁');
    pb.title = L.privacyBtn || 'Hide names';
    pb.setAttribute('aria-pressed', String(priv));
    pb.addEventListener('click', () => { priv = !priv; ls('slimeGearPrivate', priv ? '1' : '0'); load(); });
    const lb = el('button', 'gs-ctl', zh ? 'EN' : '中');
    lb.addEventListener('click', () => { lang = zh ? 'en' : 'zh'; load(); });
    const xb = el('button', 'gs-ctl', '✕');
    xb.title = L.close || 'Close';
    xb.addEventListener('click', () => toggle(false));
    head.append(pb, lb, xb);
    box.appendChild(head);

    if (!sh) {
      box.appendChild(el('div', 'gs-msg', data && data.status === 'scanning' ? (L.scanning || 'Counting your gear…') : (L.missing || 'Run /slime:gear')));
      box.appendChild(el('div'));
      return;
    }
    const rar = data.rar || {};
    const cc = CLASSC[sh.cls.key] || '#f0b541';
    box.style.setProperty('--cc', cc);

    const body = el('div', 'gs-body');
    const hero = el('div', 'gs-hero');
    const ava = el('div', 'gs-ava');
    ava.appendChild(knight(sh.cls.key));
    const w = sh.slots[0] && sh.slots[0].items[0];
    if (w) { const wc = sprite(w.kind, RARC[w.rarity]); wc.classList.add('gs-wpn'); ava.style.setProperty('--wc', RARC[w.rarity]); ava.appendChild(wc); }
    const top = el('div', 'gs-top');
    const idb = el('div', 'gs-id');
    top.append(ava, idb);
    hero.appendChild(top);
    idb.appendChild(el('div', 'gs-cls', zh ? sh.cls.zh : sh.cls.en));
    idb.appendChild(el('div', 'gs-clsen', zh ? sh.cls.en.toUpperCase() : sh.cls.zh));
    if (sh.cls.sub) idb.appendChild(el('div', 'gs-sub', fmt(L.subclass || 'Sub: {cls}', { cls: zh ? sh.cls.sub.zh : sh.cls.sub.en })));
    const parts = fmt(L.summary || '', { days: sh.days, calls: num(sh.calls), verb: zh ? sh.cls.verbZh : sh.cls.verbEn, n: num(sh.cls.n) }).split(' · ');
    const why = el('div', 'gs-why', parts.slice(0, -1).join(' '));
    why.appendChild(el('b', '', parts[parts.length - 1] || ''));
    idb.appendChild(why);
    hero.appendChild(radar(sh.stats, cc));
    body.appendChild(hero);

    const slots = el('div', 'gs-slots');
    let tileN = 0;
    for (const s of sh.slots) {
      const row = el('div', 'gs-row');
      const lab = el('div', 'gs-lab');
      lab.appendChild(el('b', '', zh ? s.zh : s.en));
      lab.appendChild(el('i', '', zh ? s.en.toUpperCase() : s.zh));
      lab.title = s.what;
      row.appendChild(lab);
      const tiles = el('div', 'gs-tiles');
      const items = s.slot === 'armour' ? s.items.slice().sort((a, b) => Number(!!a.empty) - Number(!!b.empty)) : s.items;
      const shown = items.slice(0, 3);
      for (const it of shown) {
        const t = el('div', 'gs-tile r-' + it.rarity + (it.empty ? ' empty' : ''));
        t.style.setProperty('--rc', RARC[it.rarity] || '#8a919c');
        t.style.setProperty('--d', (tileN++ * 0.05).toFixed(2) + 's');
        t.appendChild(sprite(it.kind, RARC[it.rarity] || '#8a919c'));
        const tx = el('div', 'gs-txt');
        tx.appendChild(el('div', 'gs-name', zh ? it.zh : it.en));
        const r = rar[it.rarity] || {};
        tx.appendChild(el('div', 'gs-meta', it.empty ? (zh ? it.noteZh : it.noteEn)
          : (zh ? r.zh : r.en) + ' ' + (s.slot === 'weapon' ? String(it.noteEn).split(' ')[0] : it.passive ? (zh ? '被动' : 'passive') : '×' + num(it.uses))));
        t.appendChild(tx);
        tiles.appendChild(t);
      }
      for (let i = shown.length; i < 3; i++) tiles.appendChild(el('div'));
      tiles.appendChild(s.items.length > 3 ? el('div', 'gs-more', '+' + (s.items.length - 3)) : el('div'));
      row.appendChild(tiles);
      slots.appendChild(row);
    }
    body.appendChild(slots);
    box.appendChild(body);

    const foot = el('div', 'gs-foot');
    const left = el('div');
    left.appendChild(el('b', '', '「' + (L.tagline || '') + '」 '));
    left.appendChild(document.createTextNode(sh.private ? (L.private || '') : (L.source || '')));
    foot.appendChild(left);
    if (sh.dust && sh.dust.length) {
      foot.appendChild(el('div', 'gs-dust', fmt(L.dust || '{list}', { list: sh.dust.map((d) => (zh ? d.zh : d.en)).join(zh ? '、' : ', ') }).replace(/ — .*$/, '')));
    }
    box.appendChild(foot);
  }

  async function load() {
    clearTimeout(pollT);
    try {
      if (!lang) {
        try { const s = await (await fetch('/state')).json(); lang = s && s.lang === 'zh' ? 'zh' : 'en'; } catch (e) { lang = 'en'; }
      }
      const r = await fetch('/gear?lang=' + encodeURIComponent(lang) + (priv ? '&private=1' : ''));
      data = await r.json();
    } catch (e) { data = null; }
    if (open) { render(); animateNext = false; }
    if (open && data && (data.status === 'scanning' || data.status === 'missing')) pollT = setTimeout(load, 3000);
  }

  /** @param {boolean=} force */
  function toggle(force) {
    open = force == null ? !open : force;
    root.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    if (open) { animateNext = true; render(); load(); }
  }

  document.addEventListener('keydown', (e) => {
    const tag = (e.target && /** @type {HTMLElement} */ (e.target).tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'g' || e.key === 'G') { e.preventDefault(); toggle(); }
    else if (e.key === 'Escape' && open) toggle(false);
  });

  // ── in battle: an MCP cast "activates" the ring it maps to ──
  const toast = el('div');
  toast.id = 'gear-toast';
  if (CALM) toast.classList.add('calm');
  const cw = document.getElementById('canvas-wrap');
  if (cw) cw.appendChild(toast);
  /** @type {Record<string, number>} */
  const lastToast = {};
  let toastT = 0;
  const norm = (/** @type {string} */ x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  /** @param {{kind?: string, tool?: string}} d */
  function onEvent(d) {
    if (!d || d.kind !== 'cast' || !d.tool || !String(d.tool).startsWith('mcp__')) return;
    const sh = data && data.sheet;
    if (!sh) return;
    const srv = norm(String(d.tool).split('__')[1]);
    const rings = (sh.slots.find((/** @type {{slot: string}} */ x) => x.slot === 'rings') || { items: [] }).items;
    const it = rings.find((/** @type {{real?: string}} */ r) => r.real && (norm(r.real) === srv || srv.endsWith(norm(r.real))));
    const now = Date.now();
    const key = it ? it.en : srv;
    if (now - (lastToast[key] || 0) < 6000) return; // once per ring per 6 s
    lastToast[key] = now;
    const zh = lang === 'zh';
    const rc = it ? RARC[it.rarity] : RARC.uncommon;
    toast.replaceChildren(sprite(it ? it.kind : 'ring', rc));
    const tx = el('div', '', it ? (zh ? it.zh : it.en) + (zh ? ' 发动！' : ' activated!') : (zh ? '戒指发动！' : 'Ring activated!'));
    if (it) tx.appendChild(el('small', '', (zh ? '装备 · ' : 'Gear · ') + ((data.rar || {})[it.rarity] || {})[zh ? 'zh' : 'en']));
    toast.appendChild(tx);
    toast.style.setProperty('--rc', rc);
    toast.classList.remove('show');
    void toast.offsetWidth; // restart the animation
    toast.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => toast.classList.remove('show'), 1800);
  }
  if (window.SlimeArena && window.SlimeArena.on) window.SlimeArena.on(onEvent);
  load(); // preload so battle toasts work before the sheet is ever opened

  window.SlimeGear = { open: () => toggle(true), close: () => toggle(false), reload: load, test: onEvent };
  if (qs.has('gear')) toggle(true);
})();
