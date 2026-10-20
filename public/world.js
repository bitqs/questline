/* world.js — /world: the project as a pixel-art dungeon the knight conquers.
   Data: GET /world-data (file tree + visits + kingdoms, computed server-side from
   the session snapshot's cwd) + SSE /events for live cast/resolve `file` visits.
   Event-derived text only ever goes through PIXI.Text / textContent. */
(async function () {
  'use strict';
  const P = { bg: '#1a1d24', gold: '#f0b541', ember: '#e8842c', red: '#c83737', bone: '#e8e0d0',
    steel: '#7fa8c0', dark: '#2e3547', green: '#6abe30' };
  const qs = new URLSearchParams(location.search);
  let reduced = false;
  try { reduced = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* old browser */ }
  const calm = qs.get('calm') === '1' || reduced;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  };
  const qLang = qs.get('lang');
  const lang = qLang === 'en' || qLang === 'zh' ? qLang : (store.get('slimeLang') === 'en' ? 'en' : 'zh');
  const qSession = qs.get('session') || '';
  const session = /^[A-Za-z0-9_-]{1,64}$/.test(qSession) ? qSession : '';
  let privacy = qs.get('privacy') === '1' || (qs.get('privacy') !== '0' && store.get('slimeWorldPrivacy') === '1');
  let follow = qs.get('follow') === '1';
  let view = qs.get('view') === 'campaign' ? 'campaign' : 'dungeon';
  const replay = qs.get('replay') === '1';
  /** @type {Record<string,string>} */
  let S = {};
  const t = (k, vars) => String(S[k] != null ? S[k] : k).replace(/\{(\w+)\}/g, (m, n) => (vars && vars[n] != null ? String(vars[n]) : m));

  // ── small utils ───────────────────────────────────────────────────────────
  function hash(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; }
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const base = (p) => p.slice(p.lastIndexOf('/') + 1);
  function action(tool) {
    const s = String(tool || '').toLowerCase().split(/[.:]/).pop();
    if (s === 'read' || s === 'glob' || s === 'view_image' || s === 'grep' || s === 'rg') return 'read';
    if (s === 'edit' || s === 'multiedit' || s === 'notebookedit' || s === 'apply_patch' || s === 'write') return 'edit';
    return null;
  }
  const $ = (id) => document.getElementById(id);

  // ── biomes: top-level dir → region look ─────────────────────────────────────
  const BIOMES = {
    hall:    { icon: '🏰', floor: [58, 52, 44], room: [112, 98, 76], wall: [30, 25, 20], hi: 0xf0b541 },
    lava:    { icon: '🌋', floor: [62, 30, 24], room: [128, 62, 40], wall: [32, 14, 10], hi: 0xe8842c },
    forest:  { icon: '🌲', floor: [30, 50, 34], room: [62, 100, 54], wall: [14, 26, 16], hi: 0x6abe30 },
    crystal: { icon: '💎', floor: [36, 40, 70], room: [70, 84, 146], wall: [16, 18, 36], hi: 0x9ad0ff },
    swamp:   { icon: '🐸', floor: [40, 48, 28], room: [86, 100, 46], wall: [18, 22, 12], hi: 0xb5d334 },
    ice:     { icon: '❄️', floor: [34, 54, 64], room: [78, 124, 144], wall: [14, 28, 36], hi: 0xbfe8ff },
    library: { icon: '📜', floor: [54, 40, 34], room: [116, 86, 60], wall: [26, 18, 14], hi: 0xe8c890 },
    sand:    { icon: '🏜️', floor: [60, 52, 34], room: [130, 110, 66], wall: [30, 24, 14], hi: 0xf0d070 },
  };
  const BIOME_BY_DIR = { '': 'hall', core: 'lava', src: 'lava', lib: 'lava', app: 'lava', server: 'lava', engine: 'lava',
    scripts: 'forest', bin: 'forest', tools: 'forest', cli: 'forest', hooks: 'forest',
    public: 'crystal', web: 'crystal', static: 'crystal', assets: 'crystal', ui: 'crystal', client: 'crystal', frontend: 'crystal',
    test: 'swamp', tests: 'swamp', spec: 'swamp', __tests__: 'swamp',
    data: 'ice', config: 'ice', locales: 'ice', i18n: 'ice',
    docs: 'library', doc: 'library', commands: 'library',
    demo: 'sand', examples: 'sand', samples: 'sand' };
  const POOL = ['lava', 'forest', 'crystal', 'ice', 'library', 'sand', 'swamp'];
  const biomeFor = (dir) => BIOME_BY_DIR[dir.toLowerCase()] || POOL[hash(dir) % POOL.length];

  // ── layout: regions (top-level dirs) of shelf-packed rooms + corridor graph ──
  const HEAD = 6, GAP = 2;
  function roomDims(f) {
    const side = clamp(Math.round(2 + Math.sqrt(f.n || 0) * 0.42), 3, 12);
    const j = (hash(f.p) % 3) - 1;
    return { w: Math.max(3, side + j), h: Math.max(3, side - j) };
  }
  function layout(files) {
    const groups = new Map();
    for (const f of files) {
      const i = f.p.indexOf('/');
      const dir = i < 0 ? '' : f.p.slice(0, i);
      if (!groups.has(dir)) groups.set(dir, []);
      groups.get(dir).push(f);
    }
    const regions = [];
    for (const [dir, list] of groups) {
      const rooms = list.map((f) => Object.assign({ f, p: f.p }, roomDims(f)));
      const area = rooms.reduce((s, r) => s + (r.w + GAP) * (r.h + GAP + 1), 0);
      const target = Math.max(12, Math.ceil(Math.sqrt(area * 1.4)));
      let x = 3, y = HEAD, rowH = 0, maxW = 0, row = [];
      const rows = [];
      for (const r of rooms) {
        if (row.length && x + r.w > target + 3) { rows.push({ y, h: rowH, rooms: row }); y += rowH + GAP + 1; x = 3; rowH = 0; row = []; }
        r.lx = x; r.ly = y; x += r.w + GAP; rowH = Math.max(rowH, r.h); maxW = Math.max(maxW, x); row.push(r);
      }
      if (row.length) rows.push({ y, h: rowH, rooms: row });
      const minW = Math.ceil((dir === '' ? 9 : dir.length + 3) * 1.55) + 2; // the region label must fit
      regions.push({ dir, biome: biomeFor(dir), rooms, rows, w: Math.max(maxW + 1, minW), h: y + rowH + GAP + 1 });
    }
    regions.sort((a, b) => b.h - a.h || (a.dir < b.dir ? -1 : 1));
    const total = regions.reduce((s, r) => s + (r.w + 3) * (r.h + 3), 0);
    const targetW = Math.max(40, Math.ceil(Math.sqrt(total * 2.2)));
    let X = 3, Y = 3, rowH = 0, W = 0;
    const shelves = [];
    let shelf = null;
    for (const rg of regions) {
      if (X > 3 && X + rg.w > targetW) { X = 3; Y += rowH + 3; rowH = 0; shelf = null; }
      if (!shelf) { shelf = { y: Y, regions: [] }; shelves.push(shelf); }
      rg.x = X; rg.y = Y; rg.shelf = shelf; shelf.regions.push(rg);
      X += rg.w + 3; rowH = Math.max(rowH, rg.h); W = Math.max(W, X);
    }
    const H = Y + rowH + 2;
    /** @type {Map<string, any>} */
    const byPath = new Map();
    for (const rg of regions) {
      for (const row of rg.rows) {
        row.hallY = rg.y + row.y + row.h + 1;
        for (const r of row.rooms) {
          r.x = rg.x + r.lx; r.y = rg.y + r.ly; r.rg = rg; r.row = row;
          r.doorX = r.x + Math.floor(r.w / 2);
          r.cx = r.x + r.w / 2; r.cy = r.y + r.h / 2;
          byPath.set(r.p, r);
        }
        row.endX = Math.max.apply(null, row.rooms.map((r) => r.doorX));
      }
      rg.spineX = rg.x + 1;
      rg.gateY = rg.y - 2;
    }
    return { regions, shelves, W, H, byPath };
  }

  /** Waypoints (tile centres) from room a (or null = world gate) to room b. */
  function route(a, b) {
    const pts = [];
    const c = (x, y) => pts.push({ x: x + 0.5, y: y + 0.5 });
    if (a) { pts.push({ x: a.cx, y: a.cy }); c(a.doorX, a.y + a.h - 1); c(a.doorX, a.row.hallY); }
    if (a && a.rg === b.rg && a.row === b.row) { c(b.doorX, b.row.hallY); }
    else if (a && a.rg === b.rg) { c(a.rg.spineX, a.row.hallY); c(b.rg.spineX, b.row.hallY); c(b.doorX, b.row.hallY); }
    else {
      if (a) { c(a.rg.spineX, a.row.hallY); c(a.rg.spineX, a.rg.gateY); }
      const fromY = a ? a.rg.gateY : 1;
      if (!a) c(1, 1);
      if (a && a.rg.y === b.rg.y) c(b.rg.spineX, b.rg.gateY);
      else { if (a) c(1, fromY); c(1, b.rg.gateY); c(b.rg.spineX, b.rg.gateY); }
      c(b.rg.spineX, b.row.hallY); c(b.doorX, b.row.hallY);
    }
    c(b.doorX, b.y + b.h - 1); pts.push({ x: b.cx, y: b.cy });
    return pts;
  }

  // ── paint the static map (4 px per tile, nearest-scaled → crisp pixel art) ──
  const PX = 4;
  function paintMap(L) {
    const cv = document.createElement('canvas');
    cv.width = L.W * PX; cv.height = L.H * PX;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(cv.width, cv.height);
    const d = img.data;
    const R = rng(1234);
    const put = (px, py, c, j) => {
      if (px < 0 || py < 0 || px >= cv.width || py >= cv.height) return;
      const i = (py * cv.width + px) * 4;
      d[i] = clamp(c[0] + j, 0, 255); d[i + 1] = clamp(c[1] + j, 0, 255); d[i + 2] = clamp(c[2] + j, 0, 255); d[i + 3] = 255;
    };
    const tile = (tx, ty, c, style) => {
      for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
        let j = Math.floor(R() * 10) - 5;
        if (style === 'brick') j += (y === 0 || (x === ((ty & 1) ? 1 : 3) && y < PX)) ? -14 : 4;
        else if (style === 'floor') j += ((tx + ty) & 1) ? 6 : -2;
        else if (style === 'path') j += (x === 0 || y === 0) ? -6 : 3;
        else if (style === 'rock') j = R() < 0.06 ? 10 : j;
        put(tx * PX + x, ty * PX + y, c, j);
      }
    };
    for (let ty = 0; ty < L.H; ty++) for (let tx = 0; tx < L.W; tx++) tile(tx, ty, [13, 14, 19], 'rock');
    const PATH = [74, 70, 64];
    // regions: cave floor + wall ring with clipped corners
    for (const rg of L.regions) {
      const B = BIOMES[rg.biome];
      for (let y = 0; y < rg.h; y++) for (let x = 0; x < rg.w; x++) {
        const edge = x === 0 || y === 0 || x === rg.w - 1 || y === rg.h - 1;
        if ((x === 0 || x === rg.w - 1) && (y === 0 || y === rg.h - 1)) continue; // clipped corners
        tile(rg.x + x, rg.y + y, edge ? B.wall : B.floor, edge ? 'brick' : 'cave');
      }
    }
    // corridors: world spine + shelf gates, region spines, row halls, room stubs
    const path = (x0, y0, x1, y1, c) => {
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) tile(x, y, c, 'path');
    };
    const lastGate = Math.max.apply(null, L.regions.map((r) => r.gateY));
    path(1, 1, 1, lastGate, PATH);
    for (const sh of L.shelves) path(1, sh.y - 2, Math.max.apply(null, sh.regions.map((r) => r.spineX)), sh.y - 2, PATH);
    for (const rg of L.regions) {
      const B = BIOMES[rg.biome];
      const pc = [Math.min(255, B.floor[0] + 36), Math.min(255, B.floor[1] + 34), Math.min(255, B.floor[2] + 30)];
      const lastHall = rg.rows.length ? rg.rows[rg.rows.length - 1].hallY : rg.y + 2;
      path(rg.spineX, rg.gateY, rg.spineX, lastHall, pc);
      for (const row of rg.rows) {
        path(rg.spineX, row.hallY, row.endX, row.hallY, pc);
        for (const r of row.rooms) path(r.doorX, r.y + r.h - 1, r.doorX, row.hallY, pc);
      }
    }
    // rooms: brick wall ring + checker floor + a door + a prop or two
    for (const rg of L.regions) {
      const B = BIOMES[rg.biome];
      for (const r of rg.rooms) {
        for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
          const edge = x === 0 || y === 0 || x === r.w - 1 || y === r.h - 1;
          tile(r.x + x, r.y + y, edge ? B.wall : B.room, edge ? 'brick' : 'floor');
        }
        tile(r.doorX, r.y + r.h - 1, [Math.min(255, B.room[0] + 30), Math.min(255, B.room[1] + 26), Math.min(255, B.room[2] + 20)], 'path');
        const rr = rng(hash(r.p));
        const props = r.w * r.h > 30 ? 2 : 1;
        for (let k = 0; k < props; k++) {
          const px = (r.x + 1 + Math.floor(rr() * (r.w - 2))) * PX + 1, py = (r.y + 1 + Math.floor(rr() * (r.h - 2))) * PX + 1;
          const kind = Math.floor(rr() * 3);
          const pc = kind === 0 ? [150, 110, 60] : kind === 1 ? [210, 200, 180] : [90, 96, 110];
          put(px, py, pc, 0); put(px + 1, py, pc, -20); put(px, py + 1, pc, -30); put(px + 1, py + 1, pc, -40);
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  }

  // ── pixel sprites ───────────────────────────────────────────────────────────
  function matrixTex(rows, colors) {
    const cv = document.createElement('canvas');
    cv.width = rows[0].length; cv.height = rows.length;
    const ctx = cv.getContext('2d');
    rows.forEach((row, y) => row.forEach((v, x) => { if (v) { ctx.fillStyle = colors[v]; ctx.fillRect(x, y, 1, 1); } }));
    const tx = PIXI.Texture.from(cv);
    tx.source.scaleMode = 'nearest';
    return tx;
  }
  const KNIGHT = [
    [0,0,0,2,2,2,2,2,0,0,0,0],[0,0,2,3,3,3,3,3,2,0,0,0],[0,0,2,3,1,3,1,3,2,0,0,0],[0,0,2,3,3,3,3,3,2,0,0,0],
    [0,2,2,2,2,2,2,2,2,2,0,0],[0,1,1,2,1,1,1,2,1,1,0,0],[0,1,2,2,2,2,2,2,2,1,0,0],[0,1,2,1,2,2,2,1,2,1,0,0],
    [0,2,2,1,2,2,2,1,2,2,0,0],[0,0,1,1,2,2,2,1,1,0,0,0],[0,0,1,1,4,4,4,1,1,0,0,0],[0,0,1,4,4,4,4,4,1,0,0,0],
    [0,2,1,4,0,0,0,4,1,2,0,0],[0,2,2,0,0,0,0,0,2,2,0,0]];
  const BOSS = [
    [0,0,0,1,1,1,1,1,1,1,1,1,1,0,0,0],[0,0,1,1,1,1,1,1,1,1,1,1,1,1,0,0],[0,1,1,2,1,1,2,1,1,2,1,1,2,1,1,0],
    [0,1,1,2,2,1,2,2,1,2,2,1,2,2,1,0],[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
    [1,1,2,1,1,1,1,1,1,1,1,1,1,2,1,1],[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],[0,1,1,1,3,1,1,1,1,1,1,3,1,1,1,0],
    [0,1,1,1,3,3,3,3,3,3,3,3,1,1,1,0],[0,0,1,1,1,1,1,1,1,1,1,1,1,1,0,0],[0,0,1,1,1,1,1,1,1,1,1,1,1,1,0,0],
    [0,0,0,1,1,1,1,1,1,1,1,1,1,0,0,0],[0,0,0,0,1,1,1,1,1,1,1,1,0,0,0,0]];
  const BANNER = [[1,2,2,2,2],[1,2,3,3,2],[1,2,3,3,2],[1,2,2,2,2],[1,2,2,2,0],[1,2,0,0,0],[1,0,0,0,0],[1,0,0,0,0],[1,0,0,0,0]];
  const TORCH = [[0,2,0],[2,3,2],[0,2,0],[0,1,0],[0,1,0]];
  const CASTLE = [
    [1,0,1,0,0,0,0,0,0,0,1,0,1],[1,1,1,0,0,0,4,0,0,0,1,1,1],[1,2,1,0,0,4,4,4,0,0,1,2,1],
    [1,1,1,1,0,1,0,1,0,1,1,1,1],[1,1,1,1,1,1,1,1,1,1,1,1,1],[1,2,1,1,1,2,1,2,1,1,1,2,1],
    [1,1,1,1,1,1,1,1,1,1,1,1,1],[1,1,1,1,3,3,3,3,3,1,1,1,1],[1,1,1,1,3,3,3,3,3,1,1,1,1],[1,1,1,1,3,3,3,3,3,1,1,1,1]];
  const PENNANT = [[1,2,2,2],[1,2,2,0],[1,2,0,0],[1,0,0,0],[1,0,0,0],[1,0,0,0]];

  // ── PIXI app ────────────────────────────────────────────────────────────────
  PIXI.TextureSource.defaultOptions.scaleMode = 'nearest';
  const app = new PIXI.Application();
  await app.init({ resizeTo: window, backgroundAlpha: 0, antialias: false, autoDensity: true, resolution: Math.min(2, window.devicePixelRatio || 1) });
  $('stage').appendChild(app.canvas);
  const dungeon = new PIXI.Container();
  const campaign = new PIXI.Container();
  const labels = new PIXI.Container();   // screen space
  const popLayer = new PIXI.Container();
  app.stage.addChild(dungeon, campaign, labels, popLayer);
  /** @type {Map<string, any>} label objects reused across rebuilds (Text creation is costly) */
  const labelCache = new Map();
  function getLabel(id, text, size, color, plate) {
    const k = id + '|' + text + '|' + size + '|' + color + '|' + plate;
    let c = labelCache.get(k);
    if (!c) { c = label(text, size, color, plate); labelCache.set(k, c); }
    c.used = true;
    return c;
  }
  const knightTex = matrixTex(KNIGHT, ['', P.steel, P.gold, P.bone, P.dark]);
  const bossTex = matrixTex(BOSS, ['', '#b8323a', '#5a1018', '#ffe0a0']);
  const bossDeadTex = matrixTex(BOSS, ['', '#6a6a72', '#3a3a40', '#c8c8c8']);
  const bannerTex = matrixTex(BANNER, ['', '#8a6a3a', P.gold, P.green]);
  const torchTex = matrixTex(TORCH, ['', '#6a4a2a', '#ff9a2a', '#fff0a0']);
  const pennantTex = matrixTex(PENNANT, ['', '#8a6a3a', P.red]);
  function glowTex(r, g, b) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const ctx = cv.getContext('2d');
    const gr = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${r},${g},${b},0.9)`); gr.addColorStop(0.4, `rgba(${r},${g},${b},0.35)`); gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = gr; ctx.fillRect(0, 0, 64, 64);
    const tx = PIXI.Texture.from(cv); tx.source.scaleMode = 'linear'; return tx;
  }
  const warmGlow = glowTex(255, 170, 70);
  const redGlow = glowTex(220, 40, 50);
  const coolGlow = glowTex(255, 230, 160);

  const vh = () => app.screen.height / 100;
  const font = (min, vhK) => Math.round(Math.max(min, vhK * vh()));
  function label(text, size, color, plate) {
    const c = new PIXI.Container();
    const tx = new PIXI.Text({ text, style: { fontFamily: '"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif', fontSize: size,
      fontWeight: '900', fill: color || '#ffffff', stroke: { color: '#05060a', width: Math.max(3, Math.round(size / 7)) } } });
    if (plate) {
      const g = new PIXI.Graphics().roundRect(-size * 0.35, -size * 0.18, tx.width + size * 0.7, tx.height + size * 0.3, size * 0.25)
        .fill({ color: 0x0d0f14, alpha: 0.82 }).stroke({ color: plate, width: 2, alpha: 0.9 });
      c.addChild(g);
    }
    c.addChild(tx);
    c.w = tx.width + (plate ? size * 0.7 : 0); c.h = tx.height + (plate ? size * 0.3 : 0);
    return c;
  }

  // ── dungeon state ───────────────────────────────────────────────────────────
  let data = null, L = null;
  let mapSprite = null, fogSprite = null, fogCv = null, fogCtx = null, fogImg = null;
  const fx = new PIXI.Container();        // glows, banners, torches (world space)
  const trailG = new PIXI.Graphics();
  const lairGlow = new PIXI.Sprite(redGlow); lairGlow.anchor.set(0.5); lairGlow.blendMode = 'add'; lairGlow.visible = false;
  const bossSpr = new PIXI.Sprite(bossTex); bossSpr.anchor.set(0.5, 1); bossSpr.visible = false;
  const knightGlow = new PIXI.Sprite(coolGlow); knightGlow.anchor.set(0.5); knightGlow.blendMode = 'add'; knightGlow.alpha = 0.55;
  const knight = new PIXI.Sprite(knightTex); knight.anchor.set(0.5, 1);
  const particles = new PIXI.Graphics();
  /** @type {Map<string, any>} per-room progress, kept across relayouts */
  const roomState = new Map();
  const st = (p) => { let s = roomState.get(p); if (!s) { s = { reads: 0, edits: 0, misses: 0, dmg: 0, rev: 0, revT: 0, conq: 0, conqT: 0, miss: 0, deco: null }; roomState.set(p, s); } return s; };
  const queue = [];
  const K = { x: 2, y: 2, room: null, path: [], seg: 0, busy: null, bob: 0 };
  const trail = [];
  let lair = null, pops = [], parts = [];
  let cam = { x: 0, y: 0, s: 1, init: false };
  let now = { text: '', cls: '' };

  function buildDungeon() {
    dungeon.removeChildren();
    fx.removeChildren();
    // no project tree yet (no session / no cwd): keep the empty state, build nothing — a 0×0 fog canvas throws
    if (!data.files || !data.files.length) { L = null; return; }
    L = layout(data.files);
    const mapCv = paintMap(L);
    const mt = PIXI.Texture.from(mapCv); mt.source.scaleMode = 'nearest';
    mapSprite = new PIXI.Sprite(mt); mapSprite.width = L.W; mapSprite.height = L.H;
    fogCv = document.createElement('canvas'); fogCv.width = L.W; fogCv.height = L.H;
    fogCtx = fogCv.getContext('2d'); fogImg = fogCtx.createImageData(L.W, L.H);
    const ft = PIXI.Texture.from(fogCv); ft.source.scaleMode = 'linear';
    fogSprite = new PIXI.Sprite(ft); fogSprite.width = L.W; fogSprite.height = L.H;
    dungeon.addChild(mapSprite, fx, fogSprite, trailG, lairGlow, bossSpr, knightGlow, knight, particles); // the walked trail stays visible above the fog
    for (const s of roomState.values()) s.deco = null;
    for (const [p, s] of roomState) { const r = L.byPath.get(p); if (r && s.conqT > 0) decorate(r, s); }
    if (K.busy) { const r = L.byPath.get(K.busy.r.p); K.room = r || K.room; if (r && K.busy.a !== 'walk') apply(r, K.busy.a, true, K.busy.d); K.busy = null; }
    for (let i = queue.length - 1; i >= 0; i--) { const r = L.byPath.get(queue[i].r.p); if (r) queue[i].r = r; else queue.splice(i, 1); }
    K.room = K.room ? L.byPath.get(K.room.p) || null : null;
    if (K.room) { K.x = K.room.cx; K.y = K.room.cy + K.room.h / 2 - 0.6; }
    cam.init = false;
    labelsDirty = true;
  }

  function decorate(r, s) {
    if (s.deco) return;
    const B = BIOMES[r.rg.biome];
    const c = new PIXI.Container();
    const glow = new PIXI.Sprite(warmGlow); glow.anchor.set(0.5); glow.blendMode = 'add';
    glow.position.set(r.cx, r.cy); glow.width = r.w * 2.2; glow.height = r.h * 2.2; glow.alpha = 0.55;
    const edge = new PIXI.Graphics().rect(r.x + 0.15, r.y + 0.15, r.w - 0.3, r.h - 0.3).stroke({ color: 0xf0b541, width: 0.5, alpha: 1 });
    const sz = clamp(Math.min(r.w, r.h) * 0.55, 2.2, 4.2);
    const ban = new PIXI.Sprite(bannerTex); ban.anchor.set(0, 1); ban.width = sz * 5 / 9; ban.height = sz;
    ban.position.set(r.x + 0.9, r.y + r.h - 0.9);
    const t1 = new PIXI.Sprite(torchTex); t1.anchor.set(0.5, 1); t1.width = 1.2; t1.height = 2; t1.position.set(r.x + 0.9, r.y + 2.1);
    const t2 = new PIXI.Sprite(torchTex); t2.anchor.set(0.5, 1); t2.width = 1.2; t2.height = 2; t2.position.set(r.x + r.w - 0.9, r.y + 2.1);
    c.addChild(glow, edge, ban, t1, t2);
    s.deco = { c, glow, ban, t1, t2, banH: sz };
    fx.addChild(c);
  }

  // ── fog: 1 px per tile, linear-scaled → soft edges; knight carries a light ──
  const FOG = 0.8;
  function paintFog(time) {
    if (!L) return;
    const a = new Float32Array(L.W * L.H).fill(FOG);
    const clear = (x0, y0, w, h, v) => {
      for (let y = Math.max(0, y0); y < Math.min(L.H, y0 + h); y++) for (let x = Math.max(0, x0); x < Math.min(L.W, x0 + w); x++) {
        const i = y * L.W + x; a[i] = Math.min(a[i], v);
      }
    };
    for (const [p, s] of roomState) {
      const r = L.byPath.get(p);
      if (!r || s.rev <= 0) continue;
      clear(r.x - 1, r.y - 1, r.w + 2, r.h + 2, FOG * (1 - s.rev) + 0.32 * s.rev);
      clear(r.x, r.y, r.w, r.h, FOG * (1 - s.rev));
    }
    for (const pt of trail) clear(Math.floor(pt.x), Math.floor(pt.y), 1, 1, 0.3);
    const lr = 4.5;
    for (let y = Math.floor(K.y - lr); y <= K.y + lr; y++) for (let x = Math.floor(K.x - lr); x <= K.x + lr; x++) {
      if (x < 0 || y < 0 || x >= L.W || y >= L.H) continue;
      const dd = Math.hypot(x + 0.5 - K.x, y + 0.5 - K.y) / lr;
      if (dd < 1) { const i = y * L.W + x; a[i] = Math.min(a[i], FOG * dd * dd); }
    }
    const d = fogImg.data;
    for (let i = 0; i < a.length; i++) {
      const n = ((i * 2654435761) >>> 24) / 255 * 0.05;
      d[i * 4] = 6; d[i * 4 + 1] = 7; d[i * 4 + 2] = 11; d[i * 4 + 3] = Math.round(clamp(a[i] + (a[i] > 0.5 ? n : 0), 0, 1) * 255);
    }
    fogCtx.putImageData(fogImg, 0, 0);
    fogSprite.texture.source.update();
  }

  // ── visits → knight movement, reveal, conquest ──────────────────────────────
  function regionName(r) { return BIOMES[r.rg.biome].icon + ' ' + t('world.biome.' + r.rg.biome); }
  function setNow(text, cls) {
    if (now.text === text && now.cls === cls) return;
    now = { text, cls };
    const el = $('now'); el.textContent = text; el.className = 'plate' + (cls ? ' ' + cls : '');
  }
  function captionFor(r, a) {
    if (privacy) return a === 'edit' ? t('world.now.editAnon', { region: regionName(r) }) : t('world.now.readAnon', { region: regionName(r) });
    const f = base(r.p);
    return a === 'edit' ? t('world.now.edit', { file: f }) : a === 'miss' ? t('world.now.miss', { file: f }) : t('world.now.read', { file: f });
  }
  function apply(r, a, instant, dmg) {
    const s = st(r.p);
    s.dmg += Number(dmg) || 0;
    const first = s.rev === 0 && s.revT === 0;
    if (a === 'read') s.reads++;
    else if (a === 'edit') s.edits++;
    else if (a === 'miss') { s.misses++; s.miss = instant ? 0 : 1; }
    if (instant) { s.rev = 1; s.revT = 1; } else if (first || s.revT < 1) s.revT = 1;
    if (a === 'edit' && s.conqT < 1) {
      s.conqT = 1;
      if (instant) s.conq = 1;
      decorate(r, s);
      if (!instant) {
        pops.push({ text: t('world.conquerPop'), x: r.cx, y: r.y, age: 0 });
        if (!calm) for (let i = 0; i < 26; i++) {
          const ang = Math.random() * Math.PI * 2, sp = 3 + Math.random() * 7;
          parts.push({ x: r.cx, y: r.cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 4, life: 1, c: i % 3 ? 0xf0b541 : 0x6abe30 });
        }
      }
    }
    lair = hottest();
    statsDirty = true; labelsDirty = true;
  }
  function hottest() {
    let best = null, bs = 0;
    for (const [p, s] of roomState) {
      const r = L && L.byPath.get(p);
      if (!r) continue;
      const sc = s.edits * 3 + s.reads + s.misses + s.dmg / 40;
      if (sc >= bs && s.edits > 0) { bs = sc; best = r; } // the lair is where the fighting (editing) is
    }
    return best;
  }
  /** append a waypoint path to the trail as evenly spaced dots */
  function pushPath(pts) {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 0.9));
      for (let k = 0; k < n; k++) trail.push({ x: lerp(a.x, b.x, k / n), y: lerp(a.y, b.y, k / n) });
    }
    if (trail.length > 900) trail.splice(0, trail.length - 900);
  }
  function enqueue(f, a, d) {
    if (!L) return;
    const r = L.byPath.get(f);
    if (!r) { scheduleRefetch(); return; }
    queue.push({ r, a, d: d || 0 });
  }
  function step(dt) {
    if (!L) return;
    if (!K.busy && queue.length) {
      const q = queue.shift();
      K.busy = q; K.seg = 0;
      K.path = K.room === q.r ? [{ x: q.r.cx, y: q.r.cy }] : route(K.room, q.r);
      // a trip never takes long: the knight keeps pace with real tool calls (bursts speed it up)
      let len = 0, px = K.x, py = K.y;
      for (const w of K.path) { len += Math.hypot(w.x - px, w.y - py); px = w.x; py = w.y; }
      K.speed = Math.max(calm ? 14 : 20, len / ((calm ? 1.4 : 1.0) / (1 + Math.min(4, queue.length * 0.5))));
      setNow(captionFor(q.r, q.a === 'walk' ? 'read' : q.a), '');
      labelsDirty = true;
    }
    if (!K.busy) return;
    let move = (K.speed || 20) * dt;
    while (move > 0 && K.seg < K.path.length) {
      const tgt = K.path[K.seg];
      const dx = tgt.x - K.x, dy = tgt.y - K.y, dist = Math.hypot(dx, dy);
      if (dist <= move) { K.x = tgt.x; K.y = tgt.y; move -= dist; K.seg++; }
      else { K.x += dx / dist * move; K.y += dy / dist * move; move = 0; }
      const last = trail[trail.length - 1];
      if (!last || Math.hypot(last.x - K.x, last.y - K.y) >= 0.9) trail.push({ x: K.x, y: K.y });
    }
    if (trail.length > 900) trail.splice(0, trail.length - 900);
    K.bob += dt * 12;
    if (K.seg >= K.path.length) {
      const q = K.busy; K.busy = null; K.room = q.r;
      if (q.a !== 'walk') { apply(q.r, q.a, false, q.d); setNow(captionFor(q.r, q.a), q.a === 'edit' ? 'edit' : q.a === 'miss' ? 'miss' : ''); }
      else st(q.r.p).revT = 1;
      labelsDirty = true;
    }
  }

  // ── camera + labels ─────────────────────────────────────────────────────────
  let labelsDirty = true, statsDirty = true;
  function camTarget() {
    const sw = app.screen.width, sh = app.screen.height;
    const top = sh * 0.19, bottom = sh * 0.1;
    const fit = Math.min((sw * 0.97) / L.W, (sh - top - bottom) / L.H);
    if (follow) {
      const s = fit * 2.6;
      return { s, x: sw / 2 - K.x * s, y: top + (sh - top - bottom) / 2 - K.y * s };
    }
    return { s: fit, x: (sw - L.W * fit) / 2, y: top + (sh - top - bottom - L.H * fit) / 2 };
  }
  function updateCamera(dt) {
    if (!L) return;
    const tg = camTarget();
    if (!cam.init) { cam = Object.assign(tg, { init: true }); labelsDirty = true; }
    else {
      const k = 1 - Math.exp(-dt * 6);
      const moved = Math.abs(tg.x - cam.x) + Math.abs(tg.y - cam.y) + Math.abs(tg.s - cam.s) * 50 > 0.3;
      cam.x = lerp(cam.x, tg.x, k); cam.y = lerp(cam.y, tg.y, k); cam.s = lerp(cam.s, tg.s, k);
      if (moved) labelsDirty = true;
    }
    dungeon.position.set(cam.x, cam.y); dungeon.scale.set(cam.s);
  }
  const toScreen = (x, y) => ({ x: cam.x + x * cam.s, y: cam.y + y * cam.s });
  function buildLabels() {
    for (const c of labelCache.values()) c.used = false;
    labels.removeChildren();
    if (view === 'campaign') buildCampaignLabels();
    else if (L) buildDungeonLabels();
    for (const [k, c] of labelCache) if (!c.used) { c.destroy({ children: true }); labelCache.delete(k); }
  }
  function buildDungeonLabels() {
    const placed = [];
    const hits = (b) => placed.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
    const minY = app.screen.height * 0.17; // keep clear of the top bar + stat chips
    const add = (c, x, y, force) => {
      if (y < minY) { if (!force) return false; y = minY; }
      const b = { x, y, w: c.w, h: c.h };
      if (!force && hits(b)) return false;
      if (x < 4) x = 4; if (x + c.w > app.screen.width - 4) x = app.screen.width - 4 - c.w;
      c.position.set(x, y); labels.addChild(c); placed.push({ x, y, w: c.w, h: c.h }); return true;
    };
    // boss lair first: it is the focal point
    if (lair) {
      const s0 = toScreen(lair.cx, lair.y);
      const hp = data.boss ? (data.boss.broken || data.boss.hp <= 0 ? t('world.lairDown') : t('world.lairHp', { hp: data.boss.hp })) : '';
      const txt = t('world.lair') + (privacy ? '' : ' · ' + base(lair.p)) + (hp ? ' · ' + hp : '');
      const c = getLabel('lair', txt, font(16, 2.9), '#ffd0d0', 0xc83737);
      const bossPx = Math.max(36, vh() * 7);
      const below = toScreen(lair.cx, lair.y + lair.h);
      add(c, s0.x - c.w / 2, s0.y - bossPx - c.h - 6, false) || add(c, below.x - c.w / 2, below.y + 6, false) || add(c, s0.x - c.w / 2, s0.y - bossPx - c.h - 6, true);
    }
    // region names (always shown, biome icon first)
    const rsz = font(18, 3.3);
    for (const rg of L.regions) {
      const B = BIOMES[rg.biome];
      const name = privacy || rg.dir === '' ? B.icon + ' ' + t('world.biome.' + rg.biome) : B.icon + ' ' + rg.dir + '/';
      const c = getLabel('rg:' + rg.dir, name, rsz, '#' + B.hi.toString(16).padStart(6, '0'), 0x3a4256);
      const p = toScreen(rg.x + 1.2, rg.y + 0.6);
      add(c, p.x, p.y, false) || add(c, p.x, p.y + c.h + 4, false); // hidden only if the lair plate sits on it
    }
    const fsz = font(14, 2.5);
    // current room + conquered rooms (names hidden in privacy mode)
    if (!privacy) {
      const cands = [];
      if (K.busy) cands.push({ r: K.busy.r, pr: 3 });
      else if (K.room) cands.push({ r: K.room, pr: 3 });
      for (const [p, s] of roomState) { const r = L.byPath.get(p); if (r && s.edits > 0 && r !== lair) cands.push({ r, pr: 1 + Math.min(1, s.edits / 5) }); }
      cands.sort((a, b) => b.pr - a.pr);
      const seen = new Set();
      for (const { r, pr } of cands) {
        if (seen.has(r) || r === lair) continue; seen.add(r);
        const c = getLabel('room:' + r.p, (st(r.p).edits ? '🚩 ' : '🔍 ') + base(r.p), fsz, pr >= 3 ? '#ffffff' : '#ffe7a8', pr >= 3 ? 0xf0b541 : 0);
        const p = toScreen(r.cx, r.y + r.h);
        add(c, p.x - c.w / 2, p.y + 4, false) || add(c, p.x - c.w / 2, toScreen(0, r.y).y - c.h - 4, false);
      }
    }
  }
  function updateStats() {
    if (view === 'campaign') {
      const ks = data ? data.kingdoms : [];
      $('n-expl').textContent = String(ks.length); $('l-expl').textContent = t('world.stat.kingdoms');
      $('n-conq').textContent = String(ks.reduce((s, k) => s + k.bosses.length, 0)); $('l-conq').textContent = t('world.stat.bosses');
      return;
    }
    let ex = 0, cq = 0;
    for (const [p, s] of roomState) { if (!L || !L.byPath.has(p)) continue; if (s.reads + s.edits + s.misses > 0) ex++; if (s.edits > 0) cq++; }
    const total = L ? L.byPath.size : 0;
    const ne = $('n-expl'); ne.textContent = String(ex);
    const sm = document.createElement('small'); sm.textContent = '/' + total; ne.appendChild(sm);
    $('l-expl').textContent = t('world.explored');
    $('n-conq').textContent = String(cq); $('l-conq').textContent = t('world.conquered');
  }

  // ── per-frame animation ─────────────────────────────────────────────────────
  let clock = 0;
  function animate(dt) {
    clock += dt;
    if (view !== 'dungeon' || !L) return;
    step(dt);
    for (const [p, s] of roomState) {
      if (s.rev < s.revT) s.rev = Math.min(s.revT, s.rev + dt * (calm ? 3 : 1.6));
      if (s.conq < s.conqT) s.conq = Math.min(s.conqT, s.conq + dt * 1.8);
      if (s.miss > 0) s.miss = Math.max(0, s.miss - dt * 1.5);
      if (s.deco) {
        const e = s.conq;
        s.deco.c.alpha = Math.min(1, e * 1.5);
        const bh = Math.max(s.deco.banH, vh() * 3.6 / cam.s);
        s.deco.ban.height = bh * (calm ? 1 : Math.min(1, e * 1.2)); s.deco.ban.width = bh * 5 / 9;
        const fl = calm ? 1 : 0.85 + 0.15 * Math.sin(clock * 13 + hash(p) % 7) * Math.sin(clock * 7.3);
        s.deco.t1.scale.y = s.deco.t1.scale.x * 5 / 3 * fl; s.deco.t2.scale.y = s.deco.t2.scale.x * 5 / 3 * (calm ? 1 : 1.7 - fl * 0.7);
        s.deco.glow.alpha = 0.45 + (calm ? 0 : 0.12 * fl);
      }
    }
    // knight + its light
    const px = Math.max(30, vh() * 5.6) / cam.s;
    knight.height = px; knight.width = px * 12 / 14;
    knight.position.set(K.x, K.y + 0.6 + (K.busy && !calm ? -Math.abs(Math.sin(K.bob)) * 0.35 : 0));
    knightGlow.position.set(K.x, K.y); knightGlow.width = knightGlow.height = 9;
    // boss lair
    if (lair) {
      const bpx = Math.max(36, vh() * 7) / cam.s;
      bossSpr.visible = true; lairGlow.visible = true;
      bossSpr.texture = data.boss && (data.boss.broken || data.boss.hp <= 0) ? bossDeadTex : bossTex;
      bossSpr.height = bpx * (calm ? 1 : 1 + 0.04 * Math.sin(clock * 3)); bossSpr.width = bpx * 16 / 14;
      bossSpr.position.set(lair.cx, lair.y - 0.2);
      lairGlow.position.set(lair.cx, lair.cy); lairGlow.width = lair.w * 3; lairGlow.height = lair.h * 3;
      lairGlow.alpha = calm ? 0.5 : 0.42 + 0.12 * Math.sin(clock * 2.4);
    } else { bossSpr.visible = false; lairGlow.visible = false; }
    // trail: gold dots, older ones fade
    trailG.clear();
    const n = trail.length, dot = Math.max(0.3, 5 / cam.s);
    for (let i = Math.max(0, n - 700); i < n; i++) {
      const pt = trail[i], age = (n - i) / 700;
      trailG.rect(pt.x - dot / 2, pt.y - dot / 2, dot, dot).fill({ color: 0xf0b541, alpha: clamp(0.95 - age * 0.7, 0.35, 0.95) });
    }
    // revealed rooms: lit outline in the biome colour
    for (const [p, s] of roomState) if (s.rev > 0 && !s.deco) {
      const r = L.byPath.get(p); if (!r) continue;
      trailG.rect(r.x + 0.1, r.y + 0.1, r.w - 0.2, r.h - 0.2).stroke({ color: BIOMES[r.rg.biome].hi, width: 0.3, alpha: 0.85 * s.rev });
    }
    // miss shake tint
    for (const [p, s] of roomState) if (s.miss > 0) {
      const r = L.byPath.get(p); if (!r) continue;
      trailG.rect(r.x, r.y, r.w, r.h).fill({ color: 0xc83737, alpha: 0.35 * s.miss });
    }
    // particles + pops
    particles.clear();
    for (const q of parts) {
      q.life -= dt * 1.2; q.vy += 9 * dt; q.x += q.vx * dt; q.y += q.vy * dt;
      if (q.life > 0) particles.rect(q.x - 0.25, q.y - 0.25, 0.5, 0.5).fill({ color: q.c, alpha: q.life });
    }
    parts = parts.filter((q) => q.life > 0);
    paintFog(clock);
  }
  function drawPops(dt) {
    for (const pp of pops) {
      pp.age += dt;
      if (!pp.c) { pp.c = label(pp.text, font(24, 5.2), '#ffe07a', 0); popLayer.addChild(pp.c); }
      const s = toScreen(pp.x, pp.y);
      pp.c.position.set(s.x - pp.c.w / 2, s.y - pp.c.h - (calm ? 20 : 20 + pp.age * 40));
      pp.c.alpha = clamp(1.6 - pp.age, 0, 1);
    }
    pops = pops.filter((pp) => { if (pp.age > 1.6) { pp.c && pp.c.destroy(); return false; } return true; });
  }

  // ── campaign overworld ──────────────────────────────────────────────────────
  let cmap = null, kSprites = [];
  const CW = 320, CH = 180;
  function kingdomPos(i, n) {
    if (n === 1) return { x: CW / 2, y: CH / 2 + 6 };
    return { x: 34 + (i + 0.5) * ((CW - 68) / n), y: CH / 2 + 8 + Math.sin(i * 2.1 + 0.7) * 36 };
  }
  function buildCampaign() {
    campaign.removeChildren(); kSprites = [];
    const ks = data ? data.kingdoms : [];
    const pos = ks.map((_, i) => kingdomPos(i, ks.length));
    const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH;
    const ctx = cv.getContext('2d'); const img = ctx.createImageData(CW, CH); const d = img.data;
    const R = rng(77);
    const grid = []; for (let i = 0; i < 18 * 12; i++) grid.push(R());
    const vn = (x, y) => { const gx = x / 20, gy = y / 16; const x0 = Math.floor(gx), y0 = Math.floor(gy), fx_ = gx - x0, fy = gy - y0;
      const g = (a, b) => grid[((b % 12) * 18 + (a % 18)) % grid.length];
      const s = (v) => v * v * (3 - 2 * v);
      return lerp(lerp(g(x0, y0), g(x0 + 1, y0), s(fx_)), lerp(g(x0, y0 + 1), g(x0 + 1, y0 + 1), s(fx_)), s(fy)); };
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
      let h = vn(x, y) * 0.6 + vn(x * 2.3 + 40, y * 2.3 + 17) * 0.25 - 0.42;
      let near = Infinity;
      for (const p of pos) { const d2 = (x - p.x) ** 2 + (y - p.y) ** 2; near = Math.min(near, d2); h += 0.5 * Math.exp(-d2 / (2 * 26 * 26)); }
      if (near < 22 * 22) h = Math.min(h, 0.12 + 0.16 * Math.sqrt(near) / 22); // castles stand on green meadows
      const j = (R() * 10 - 5) | 0;
      let c;
      if (h < -0.1) c = [22, 48, 66]; else if (h < 0) c = [34, 74, 98];
      else if (h < 0.05) c = [196, 176, 120]; else if (h < 0.3) c = ((x + y) & 1) ? [80, 134, 58] : [74, 126, 54];
      else if (h < 0.45) c = R() < 0.3 ? [34, 84, 40] : [46, 100, 48]; else if (h < 0.6) c = [104, 100, 76];
      else c = h > 0.72 ? [232, 232, 240] : [138, 136, 132];
      const i = (y * CW + x) * 4; d[i] = clamp(c[0] + j, 0, 255); d[i + 1] = clamp(c[1] + j, 0, 255); d[i + 2] = clamp(c[2] + j, 0, 255); d[i + 3] = 255;
    }
    // road between kingdoms in the order they were first fought
    for (let k = 1; k < pos.length; k++) {
      const a = pos[k - 1], b = pos[k], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 + (k % 2 ? -16 : 16);
      for (let s = 0; s <= 1; s += 0.004) {
        const x = Math.round((1 - s) * (1 - s) * a.x + 2 * (1 - s) * s * mx + s * s * b.x), y = Math.round((1 - s) * (1 - s) * a.y + 2 * (1 - s) * s * my + s * s * b.y);
        if (Math.floor(s * 120) % 3 === 2) continue;
        const i = (y * CW + x) * 4; d[i] = 236; d[i + 1] = 212; d[i + 2] = 150;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tx = PIXI.Texture.from(cv); tx.source.scaleMode = 'nearest';
    cmap = new PIXI.Sprite(tx);
    campaign.addChild(cmap);
    ks.forEach((k, i) => {
      const c = new PIXI.Container();
      const roof = k.current ? P.gold : ['#c83737', '#3a7bd5', '#8a4bd0', '#2fa38a', '#d06a2a'][hash(k.name) % 5];
      const glow = new PIXI.Sprite(k.current ? warmGlow : coolGlow); glow.anchor.set(0.5); glow.blendMode = 'add'; glow.width = glow.height = k.current ? 46 : 26; glow.alpha = k.current ? 0.7 : 0.25;
      const castle = new PIXI.Sprite(matrixTex(CASTLE, ['', '#b9b4a8', '#3a3a48', '#4a3020', roof])); castle.anchor.set(0.5, 1); castle.width = 13 * 1.25; castle.height = 10 * 1.25;
      c.addChild(glow, castle);
      const shown = k.bosses.slice(-10);
      shown.forEach((b, j) => {
        const ang = Math.PI + (j + 0.5) / Math.max(shown.length, 1) * Math.PI;
        const f = new PIXI.Sprite(pennantTex); f.anchor.set(0, 1); f.width = 4; f.height = 6;
        f.position.set(Math.cos(ang) * 14, -4 + Math.sin(ang) * 11);
        c.addChild(f);
      });
      if (k.current) { const kn = new PIXI.Sprite(knightTex); kn.anchor.set(0.5, 1); kn.width = 8.6; kn.height = 10; kn.position.set(12, 2); c.addChild(kn); }
      c.position.set(pos[i].x, pos[i].y);
      kSprites.push({ c, glow, k, i });
      campaign.addChild(c);
    });
  }
  let ccam = { x: 0, y: 0, s: 1 };
  function campaignCamera() {
    const sw = app.screen.width, sh = app.screen.height;
    const s = Math.max(sw / CW, sh / CH);
    ccam = { s, x: (sw - CW * s) / 2, y: (sh - CH * s) / 2 };
    campaign.position.set(ccam.x, ccam.y); campaign.scale.set(s);
  }
  function buildCampaignLabels() {
    const ks = data ? data.kingdoms : [];
    const nsz = font(16, 3.1), ssz = font(14, 2.4);
    const placed = [];
    kSprites.forEach(({ k, i }) => {
      const p = { x: ccam.x + kingdomPos(i, ks.length).x * ccam.s, y: ccam.y + kingdomPos(i, ks.length).y * ccam.s };
      const name = privacy ? t('world.kingdomAnon', { n: i + 1 }) : k.name;
      const c1 = getLabel('k1:' + i, (k.current ? '⚔️ ' : '🏰 ') + name, nsz, k.current ? '#ffe07a' : '#ffffff', k.current ? 0xf0b541 : 0x3a4256);
      const last = k.bosses.length ? k.bosses[k.bosses.length - 1].date.slice(5) : '';
      const sub = k.bosses.length ? t('world.flags', { n: k.bosses.length }) + ' · ' + t('world.lastWin', { date: last }) : (k.current ? t('world.current') : t('world.noWins'));
      const c2 = getLabel('k2:' + i, sub, ssz, '#ffd9a0', 0);
      let y = p.y + 4 * ccam.s;
      for (const o of placed) if (Math.abs(o.x - p.x) < Math.max(c1.w, o.w) / 2 + 20 && Math.abs(o.y - y) < c1.h + c2.h) y = o.y + c1.h + c2.h + 6;
      c1.position.set(clamp(p.x - c1.w / 2, 4, app.screen.width - c1.w - 4), y);
      c2.position.set(clamp(p.x - c2.w / 2, 4, app.screen.width - c2.w - 4), y + c1.h + 2);
      labels.addChild(c1, c2); placed.push({ x: p.x, y, w: c1.w });
    });
    const tot = ks.reduce((s, k) => s + k.bosses.length, 0);
    setNow(t('world.kingdoms', { n: ks.length, b: tot }), 'edit');
  }

  // ── chrome: buttons, language, privacy ─────────────────────────────────────
  function chrome() {
    document.documentElement.lang = lang;
    $('title').textContent = '🗺️ ' + t('world.title') + (data && data.project && !privacy ? ' · ' + data.project : '');
    $('back-btn').textContent = t('world.back');
    $('tab-dungeon').textContent = t('world.tab.dungeon'); $('tab-campaign').textContent = t('world.tab.campaign');
    $('follow-btn').textContent = t('world.follow');
    $('privacy-btn').textContent = privacy ? t('world.privacyOn') : t('world.privacy');
    $('legend').textContent = t('world.legend');
    $('tab-dungeon').classList.toggle('on', view === 'dungeon'); $('tab-campaign').classList.toggle('on', view === 'campaign');
    $('follow-btn').classList.toggle('on', follow); $('privacy-btn').classList.toggle('on', privacy);
    $('follow-btn').style.display = view === 'dungeon' ? '' : 'none';
    $('legend').style.display = view === 'dungeon' ? '' : 'none';
    dungeon.visible = view === 'dungeon'; campaign.visible = view === 'campaign';
    labelsDirty = true; statsDirty = true;
    if (view === 'dungeon' && K.room) setNow(captionFor(K.room, st(K.room.p).edits ? 'edit' : 'read'), '');
    else if (view === 'dungeon' && !K.room) setNow(t('world.now.idle'), '');
  }
  $('tab-dungeon').onclick = () => { view = 'dungeon'; chrome(); };
  $('tab-campaign').onclick = () => { view = 'campaign'; campaignCamera(); chrome(); };
  $('follow-btn').onclick = () => { follow = !follow; chrome(); };
  $('privacy-btn').onclick = () => { privacy = !privacy; store.set('slimeWorldPrivacy', privacy ? '1' : '0'); chrome(); };
  $('back-btn').href = '/' + (session ? '?session=' + encodeURIComponent(session) : '');
  window.addEventListener('resize', () => { cam.init = false; campaignCamera(); labelsDirty = true; });

  // ── data: initial load, periodic resync, live SSE ──────────────────────────
  const dataUrl = () => '/world-data?lang=' + lang + (session ? '&session=' + encodeURIComponent(session) : '');
  async function fetchData() {
    const r = await fetch(dataUrl(), { cache: 'no-store' });
    if (!r.ok) throw new Error('world-data ' + r.status);
    return r.json();
  }
  let refetchTimer = null;
  function scheduleRefetch() {
    if (refetchTimer) return;
    refetchTimer = setTimeout(async () => {
      refetchTimer = null;
      try {
        const nd = await fetchData();
        const changed = !data || nd.files.length !== data.files.length || nd.files.some((f, i) => f.p !== data.files[i].p);
        data = nd; S = nd.strings || S;
        if (changed) buildDungeon();
        buildCampaign(); campaignCamera(); chrome();
      } catch (e) { /* server away — keep the last map */ }
    }, 3000);
  }
  try { data = await fetchData(); } catch (e) { data = { files: [], visits: [], kingdoms: [], boss: null, strings: {} }; }
  S = data.strings || {};
  if (!data.files.length) { const em = $('empty'); em.style.display = 'flex'; em.textContent = t('world.empty'); }
  buildDungeon(); buildCampaign(); campaignCamera();
  // history: applied instantly (or replayed walk-by-walk with ?replay=1)
  if (replay) for (const v of data.visits) enqueue(v.f, v.a, v.d);
  else {
    let prev = null;
    for (const v of data.visits) {
      const r = L.byPath.get(v.f); if (!r) continue;
      apply(r, v.a, true, v.d);
      if (r !== prev) pushPath(route(prev, r));
      prev = r;
    }
    K.room = prev;
    if (K.room) { K.x = K.room.cx; K.y = K.room.cy; }
  }
  chrome();
  try {
    const es = new EventSource('/events' + (session ? '?session=' + encodeURIComponent(session) : ''));
    es.onmessage = (m) => {
      let ev; try { ev = JSON.parse(m.data); } catch (e) { return; }
      if (!ev || typeof ev.file !== 'string') { if (ev && (ev.kind === 'boss_broken' || ev.kind === 'boss_down' || ev.kind === 'encounter')) scheduleRefetch(); return; }
      const a = action(ev.tool);
      if (!a) return;
      if (ev.kind === 'cast') enqueue(ev.file, 'walk');
      else if (ev.kind === 'resolve') { enqueue(ev.file, ev.hit ? 'miss' : a, ev.dmg); if (ev.dmg) scheduleRefetch(); } // boss HP lives in the snapshot
    };
  } catch (e) { /* no SSE — the periodic resync still updates */ }
  setInterval(scheduleRefetch, 20000);

  app.ticker.add((tk) => {
    const dt = Math.min(0.05, tk.deltaMS / 1000);
    if (view === 'dungeon') { updateCamera(dt); animate(dt); }
    if (labelsDirty) { buildLabels(); labelsDirty = false; }
    drawPops(dt);
    if (statsDirty) { updateStats(); statsDirty = false; }
    popLayer.visible = view === 'dungeon';
  });
  window.SlimeWorld = { enqueue, get state() { return { rooms: L ? L.byPath.size : 0, queue: queue.length, busy: !!K.busy }; } };
})();
