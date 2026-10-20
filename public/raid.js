/* Slime Raid Mode — public/raid.js (browser, no deps).
   Every Claude Code subagent is a party member (class sprite by agent type), the
   session goal is a three-phase flex raid boss. Feeds: SlimeArena.on (arena page),
   its own SSE (standalone), or SlimeRaid.loadReplay(...) (transcript replays on a
   virtual clock). Event-derived text only ever reaches the DOM via textContent
   and the canvas via fillText — never innerHTML.
     /?raid=1            full-screen raid stage (1920×1080 logical, scaled to fit)
     &privacy=1          hide agent names + file/command targets (livestream safe)
     &calm=1             no flashes / shake / confetti (prefers-reduced-motion too)
     &lang=en            English (default zh for stream surfaces)                    */
(function () {
  'use strict';
  const C = window.SlimeRaidCore;
  if (!C) return;
  const QS = new URLSearchParams(location.search);
  const FULL = QS.has('raid') && QS.get('raid') !== '0';
  const CAPTURE = QS.has('capture');
  const storedLang = (() => { try { return localStorage.getItem('slimeLang'); } catch (e) { return null; } })();
  const LANG = (QS.get('lang') || storedLang || 'zh') === 'en' ? 'en' : 'zh';
  const calmStored = (() => { try { return localStorage.getItem('slimeCalm'); } catch (e) { return null; } })();
  const CALM = QS.has('calm') || calmStored === '1'
    || (calmStored !== '0' && !!window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const privacy = () => QS.get('privacy') === '1' || document.body.classList.contains('privacy')
    || document.body.classList.contains('stream-privacy');

  const T = {
    zh: {
      badge: '⚔️ 团战模式', sub: (n) => `${n} 个 Claude 分身并行作战`, waiting: '等待 Claude 召唤分身…',
      phase: (p) => `阶段 ${p}/3 · ${['', '侦察', '猛攻', '狂暴'][p]}`,
      caption: (f, hp) => `${f} 个分身正在并行干活 · Boss 血量 ${hp}%`,
      allBack: (n) => `全员归营 · ${n} 人凯旋 · Boss 已击败`, wiped: '全员倒下 · 团灭',
      camp: (nm) => `🏕️ ${nm} 交差归营 · 带回战利品`, fall: (nm) => `💀 ${nm} 倒下了`, join: (nm) => `⚔️ ${nm} 加入团战`,
      banner: ['', '', '⚠️ 第二阶段 · 猛攻', '🔥 第三阶段 · 狂暴'], kill: '🏆 团队击杀！', wipe: '💀 团灭…',
      camped: '🏕️ 已归营', fallen: '💀 倒下', bossDefault: '本次任务 · 团本 Boss', open: '⚔️ 团战视图',
      camp0: '营地', miniHead: (n, hp) => `⚔️ 团战 ${n} 人 · Boss ${hp}%`, go: (n) => `⚔️ ${n} 人团 · 开打！`, testOk: '✅ 测试通过', committed: '📦 已提交',
    },
    en: {
      badge: '⚔️ RAID MODE', sub: (n) => `${n} Claude agents fighting in parallel`, waiting: 'Waiting for Claude to summon agents…',
      phase: (p) => `Phase ${p}/3 · ${['', 'Scout', 'Assault', 'Enrage'][p]}`,
      caption: (f, hp) => `${f} agents working in parallel · Boss HP ${hp}%`,
      allBack: (n) => `All ${n} back at camp · Boss defeated`, wiped: 'Everyone fell · wipe',
      camp: (nm) => `🏕️ ${nm} reported back with loot`, fall: (nm) => `💀 ${nm} has fallen`, join: (nm) => `⚔️ ${nm} joins the raid`,
      banner: ['', '', '⚠️ PHASE 2 · ASSAULT', '🔥 PHASE 3 · ENRAGE'], kill: '🏆 RAID KILL!', wipe: '💀 WIPE…',
      camped: '🏕️ at camp', fallen: '💀 fallen', bossDefault: 'Session goal · Raid boss', open: '⚔️ Raid view',
      camp0: 'Camp', miniHead: (n, hp) => `⚔️ Raid ×${n} · Boss ${hp}%`, go: (n) => `⚔️ ${n}-agent raid · GO!`, testOk: '✅ tests pass', committed: '📦 committed',
    },
  }[LANG];

  // one body colour per member (class reads from the gear + row icon), so 16 knights stay tellable apart
  const PALETTE = ['#ffb547', '#4fd18b', '#6fc3ff', '#ff6b8b', '#b49bff', '#ffe066', '#5fe0d0', '#ff8f5a'];
  const mcol = (m) => PALETTE[m.idx % PALETTE.length];
  const BOSS_COL = ['', '#6c4ce0', '#e0782c', '#d92f4a'];
  const W = 1920, H = 1080, BX = 1490, BY = 640, BR = 190; // boss base point (blob sits on BY)

  let raid = C.createRaid();
  /** visual state per member id */
  const V = {};
  let clock = 0, lastPaint = 0;
  const shots = [], floaters = [], confetti = [];
  let bossHitT = -1e9, lastFlash = -1e9, bossShown = 1;
  let toast = { text: '', until: 0 }, banner = { text: '', until: 0 };
  let replay = null, clockLabel = '';
  let dirtyRows = true;
  let mvp = null;
  let campN = 0, hitN = 0;
  // damage numbers cycle through fixed spots on the boss's party-facing flank, so live ones never stack
  const HIT_SPOTS = [[-0.95, -1.3], [-0.45, -1.45], [-1.2, -0.9], [-0.7, -1.0], [-1.1, -0.45], [-0.5, -0.6], [-0.85, -0.15], [-0.15, -1.2]];

  // ── DOM ─────────────────────────────────────────────────────────────────────
  const css = document.createElement('style');
  css.textContent = `
  #raid-root{position:fixed;inset:0;z-index:60;display:none;background:#0b0820;overflow:hidden;font-family:"Microsoft YaHei","PingFang SC","Noto Sans CJK SC","Segoe UI",system-ui,sans-serif}
  #raid-root.on{display:block}
  #raid-root .rs{position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform-origin:0 0}
  #raid-root canvas{position:absolute;left:0;top:0;width:${W}px;height:${H}px}
  #raid-root .ol{paint-order:stroke fill;-webkit-text-stroke:7px #07040f;color:#fff}
  #raid-root .r-top{position:absolute;left:28px;right:28px;top:22px;height:150px;display:flex;gap:36px;align-items:flex-start}
  #raid-root .r-badge{flex:0 0 560px;background:rgba(7,4,18,.82);border:3px solid #f0b541;border-radius:18px;padding:14px 22px}
  #raid-root .r-badge b{display:block;font-size:46px;line-height:56px;color:#ffd166;letter-spacing:2px}
  #raid-root .r-sub{display:block;font-size:32px;line-height:42px;color:#fff;font-weight:700}
  #raid-root .r-clock{display:block;font-size:28px;line-height:36px;color:#9fe7ff;font-weight:700}
  #raid-root .r-boss{flex:1;position:relative;background:rgba(7,4,18,.82);border:3px solid #3a2f63;border-radius:18px;padding:12px 22px 14px}
  #raid-root .r-bname{font-size:38px;line-height:48px;font-weight:800;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:820px}
  #raid-root .r-phase{position:absolute;right:22px;top:14px;font-size:32px;line-height:42px;font-weight:800;color:#ffd166}
  #raid-root .r-bar{position:relative;height:58px;margin-top:8px;border-radius:12px;background:#22163f;border:3px solid #000;overflow:hidden}
  #raid-root .r-fill{position:absolute;left:0;top:0;bottom:0;width:100%;background:linear-gradient(180deg,#ff5a6e,#c21d3c);transition:width .25s linear}
  #raid-root .r-mark{position:absolute;top:0;bottom:0;width:4px;background:rgba(255,255,255,.75)}
  #raid-root .r-hp{position:absolute;right:16px;top:-4px;font-size:60px;line-height:64px;font-weight:900}
  #raid-root .r-cap{position:absolute;left:50%;top:700px;transform:translateX(-50%);max-width:1780px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
    font-size:42px;line-height:58px;font-weight:800;color:#fff;background:rgba(7,4,18,.86);border:3px solid #f0b541;border-radius:16px;padding:4px 30px}
  #raid-root .r-ban{position:absolute;left:0;right:0;top:300px;text-align:center;font-size:104px;line-height:120px;font-weight:900;color:#ffd166;opacity:0;transition:opacity .3s}
  #raid-root .r-ban.show{opacity:1}
  #raid-root .r-end{position:absolute;left:50%;top:250px;transform:translateX(-50%);display:none;text-align:center;background:rgba(7,4,18,.9);border:4px solid #f0b541;border-radius:24px;padding:22px 56px}
  #raid-root .r-end.show{display:block}
  #raid-root .r-end b{display:block;font-size:76px;line-height:92px;color:#ffd166;white-space:nowrap}
  #raid-root .r-end span{display:block;font-size:44px;line-height:60px;color:#fff;font-weight:800;white-space:nowrap}
  #raid-root:not(.calm) .r-ban.show{animation:raidPop .5s ease-out}
  @keyframes raidPop{0%{transform:scale(1.6)}100%{transform:scale(1)}}
  #raid-root .r-frame{position:absolute;left:24px;right:24px;top:776px;bottom:16px;display:grid;grid-template-columns:repeat(4,1fr);grid-auto-rows:68px;gap:8px 12px;align-content:start}
  #raid-root .r-frame.dense{grid-auto-rows:54px}
  .raid-row{display:flex;align-items:center;gap:10px;background:rgba(10,7,24,.9);border:3px solid #2b2350;border-left-width:12px;border-radius:12px;padding:0 14px 0 8px;min-width:0;overflow:hidden}
  .raid-row .ri{font-size:38px;line-height:1;flex:0 0 auto}
  .raid-row .rm{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center}
  .raid-row .rn{font-size:32px;line-height:34px;font-weight:800;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .raid-row .ra{font-size:26px;line-height:29px;font-weight:700;color:#cfd3ff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .raid-row .rd{font-size:36px;font-weight:900;flex:0 0 auto}
  .raid-row.s-camp{background:rgba(14,48,30,.92);border-color:#2f8f5b}
  .raid-row.s-camp .ra{color:#9dffc6}
  .raid-row.s-fallen{filter:grayscale(1);opacity:.6}
  .raid-row.pulse{border-color:#fff}
  .raid-row.mvp{border-top-color:#ffd166;border-right-color:#ffd166;border-bottom-color:#ffd166;box-shadow:0 0 18px rgba(255,209,102,.45)}
  .r-frame.dense .raid-row .rn{font-size:26px;line-height:28px}.r-frame.dense .raid-row .ra{font-size:24px;line-height:24px}.r-frame.dense .raid-row .ri{font-size:30px}
  #raid-mini{position:fixed;right:12px;bottom:12px;z-index:55;width:340px;display:none;background:rgba(7,4,18,.92);border:2px solid #f0b541;border-radius:12px;padding:8px;font-family:inherit;color:#fff}
  #raid-mini.on{display:block}
  #raid-mini .mh{font-size:18px;font-weight:800;margin:0 0 6px;color:#ffd166}
  #raid-mini .raid-row{border-left-width:6px;border-width:2px;margin-bottom:4px;padding:2px 8px;gap:6px}
  #raid-mini .raid-row .ri{font-size:20px} #raid-mini .raid-row .rn{font-size:16px;line-height:19px} #raid-mini .raid-row .ra{font-size:14px;line-height:17px} #raid-mini .raid-row .rd{font-size:18px}
  #raid-mini button{margin-top:4px;width:100%;font-size:18px;font-weight:800;padding:6px;border-radius:8px;border:0;background:#f0b541;color:#1b1030;cursor:pointer}`;
  document.head.appendChild(css);

  const el = (tag, cls, parent) => { const e = document.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; };
  const root = el('div', CALM ? 'calm' : '', document.body); root.id = 'raid-root';
  const stage = el('div', 'rs', root);
  const cv = el('canvas', '', stage); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const top = el('div', 'r-top', stage);
  const badge = el('div', 'r-badge', top);
  const bTitle = el('b', '', badge); bTitle.textContent = T.badge;
  const bSub = el('span', 'r-sub', badge);
  const bClock = el('span', 'r-clock', badge);
  const boss = el('div', 'r-boss', top);
  const bName = el('div', 'r-bname ol', boss);
  const bPhase = el('div', 'r-phase ol', boss);
  const bar = el('div', 'r-bar', boss);
  const fill = el('div', 'r-fill', bar);
  [1 / 3, 2 / 3].forEach((f) => { const m = el('div', 'r-mark', bar); m.style.left = `${f * 100}%`; });
  const hpNum = el('div', 'r-hp ol', bar);
  const cap = el('div', 'r-cap', stage);
  const ban = el('div', 'r-ban ol', stage);
  const frame = el('div', 'r-frame', stage);
  const endCard = el('div', 'r-end', stage);
  const endBig = el('b', '', endCard);
  const endSmall = el('span', '', endCard);
  const mini = el('div', '', document.body); mini.id = 'raid-mini';
  const miniHead = el('div', 'mh', mini);
  const miniRows = el('div', '', mini);
  const miniBtn = el('button', '', mini); miniBtn.textContent = T.open;
  miniBtn.addEventListener('click', () => { const sp = new URLSearchParams(location.search); sp.set('raid', '1'); location.search = sp.toString(); });

  function fit() {
    const s = Math.min(innerWidth / W, innerHeight / H);
    stage.style.transform = `translate(${(innerWidth - W * s) / 2}px,${(innerHeight - H * s) / 2}px) scale(${s})`;
  }
  addEventListener('resize', fit); fit();
  if (FULL) root.classList.add('on');

  // ── labels ──────────────────────────────────────────────────────────────────
  const clsName = (m) => C.CLASSES[m.cls][LANG];
  const label = (m) => (privacy() || !m.name || /^#\d+$/.test(m.name) ? `${clsName(m)} #${m.idx + 1}` : m.name);
  function actLine(m) {
    if (m.status === 'camp') {
      const l = C.lootOf(m);
      return `🏕️ ✍️${l.edits} ⚡${l.cmds} 📖${l.reads}`;
    }
    if (m.status === 'fallen') return T.fallen;
    const a = C.ACTS[m.act] || C.ACTS.other;
    if (!m.tgt || privacy()) return `${a.icon} ${LANG === 'zh' ? a.zhNoun : a.enNoun}`;
    return `${a.icon} ${a[LANG]} ${m.tgt}`;
  }
  const fmt = (n) => Math.round(n).toLocaleString('en-US');

  // ── layout ──────────────────────────────────────────────────────────────────
  function slot(i, n) {
    const cols = Math.max(1, Math.ceil(n / 3));
    const step = Math.min(138, 690 / Math.max(1, cols - 1));
    const row = i % 3, col = Math.floor(i / 3);
    return { x: 1180 - col * step + (row === 1 ? 55 : 0), y: [330, 470, 610][row] };
  }
  function campSlot(k) { return { x: 95 + (k % 8) * 50, y: k < 8 ? 650 : 700 }; }

  function vis(m) {
    let v = V[m.id];
    if (!v) {
      const s = slot(m.idx, Math.max(raid.members.length, 3));
      v = V[m.id] = { x: -80, y: s.y, tx: s.x, ty: s.y, seed: (m.idx * 1.7) % 6.28, lunge: -1, emoji: '', emojiT: -1e9, campK: -1, pulseT: -1e9, born: clock };
    }
    return v;
  }
  function relayout() {
    const n = Math.max(raid.members.length, 3);
    for (const m of raid.members) {
      const v = vis(m);
      if (m.status === 'camp') { if (v.campK < 0) v.campK = campN++; const c = campSlot(v.campK); v.tx = c.x; v.ty = c.y; } else { const s = slot(m.idx, n); v.tx = s.x; v.ty = s.y; }
    }
  }

  // ── effects from the reducer ────────────────────────────────────────────────
  function say(text, ms) { toast = { text, until: clock + (ms || 2600) }; }
  function shout(text, ms) { banner = { text, until: clock + (ms || 2200) }; ban.textContent = text; ban.classList.remove('show'); void ban.offsetWidth; ban.classList.add('show'); }
  function apply(fx) {
    for (const f of fx) {
      const m = f.m;
      if (m) dirtyRows = true;
      switch (f.type) {
        case 'join': relayout(); if (raid.members.length <= 6) say(T.join(label(m)), 1600); break;
        case 'act': { const v = vis(m); v.emoji = (C.ACTS[f.act] || C.ACTS.other).icon; v.emojiT = clock; break; }
        case 'hit':
          fire(m, f.dmg || 0);
          if ((f.act === 'test' || f.act === 'commit') && floaters.length < 14 && clock - (vis(m).msT || -1e9) > 1500) {
            const v = vis(m);
            v.msT = clock;
            floaters.push({ x: v.tx, y: v.ty + 58, text: f.act === 'test' ? T.testOk : T.committed, color: '#9dffc6', size: 28, t0: clock, dur: 1400, rise: 18 });
          }
          break;
        case 'miss': floaters.length < 14 && floaters.push({ x: vis(m).tx + 70, y: vis(m).ty - 30, text: 'MISS', color: '#c9c9d6', size: 30, t0: clock, dur: 900, rise: 30 }); break;
        case 'camp': vis(m).campK = -1; relayout(); say(T.camp(label(m))); vis(m).pulseT = clock; break;
        case 'fall': say(T.fall(label(m))); vis(m).pulseT = clock; break;
        case 'rejoin': vis(m).campK = -1; relayout(); break;
        case 'phase': shout(T.banner[f.phase] || ''); break;
        case 'kill': shout(T.kill, 3200); finisher(); if (!CALM) burst(); break;
        case 'wipe': shout(T.wipe, 3200); break;
        default: break;
      }
    }
  }
  function feed(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (ev.kind === 'raid_reset') { window.SlimeRaid.reset(); return; }
    // a brand-new agent after the boss fell = the next raid (multi-turn sessions)
    if (raid.boss.dead && typeof ev.agent === 'string' && !raid.byId[ev.agent.replace(/^agent-/, '')] && !replay) window.SlimeRaid.reset();
    const fx = C.reduce(raid, ev);
    if (fx.length) apply(fx);
    if (raid.members.length && !FULL) mini.classList.add('on');
  }

  // A member's attack: one projectile in flight per member; extra damage rides the next one.
  function fire(m, dmg) {
    const v = vis(m);
    v.pend = (v.pend || 0) + dmg;
    if (v.inFlight || m.status !== 'fight') return;
    launch(m, v);
  }
  function launch(m, v) {
    const dmg = v.pend; v.pend = 0; if (!dmg) return;
    v.inFlight = true; v.lunge = clock;
    const tx = BX - BR * 1.15 + Math.random() * BR * 0.95, ty = BY - BR * 1.35 + Math.random() * BR * 1.15;
    shots.push({ m, v, x0: v.x + 30, y0: v.y - 40, x1: tx, y1: ty, t0: clock, dur: m.cls === 'beast' ? 300 : 480, dmg });
  }
  function land(s) {
    s.v.inFlight = false;
    bossHitT = clock;
    const big = s.dmg >= 30;
    const spot = HIT_SPOTS[hitN++ % HIT_SPOTS.length];
    if (s.dmg && floaters.length < 8) floaters.push({ x: BX + spot[0] * BR, y: BY + spot[1] * BR, text: `-${fmt(s.dmg)}`, color: mcol(s.m), size: big ? 76 : 60, t0: clock, dur: 1000 });
    if (s.v.pend) launch(s.m, s.v);
  }
  function finisher() {
    for (const m of raid.members) {
      if (m.status !== 'camp') continue;
      const v = vis(m);
      shots.push({ m, v, x0: v.x + 20, y0: v.y - 30, x1: BX - BR * 0.6 + Math.random() * BR * 1.2, y1: BY - BR * 0.95 + Math.random() * BR * 0.8, t0: clock + Math.random() * 400, dur: 700, dmg: 0 });
    }
  }
  function burst() { for (let i = 0; i < 140; i++) confetti.push({ x: BX + (Math.random() - 0.5) * 300, y: BY - 300, vx: (Math.random() - 0.5) * 0.9, vy: -Math.random() * 0.9 - 0.3, c: ['#ffd166', '#4fd18b', '#a98bff', '#ff6b8b', '#9fe7ff'][i % 5], t0: clock }); }

  // ── canvas drawing ──────────────────────────────────────────────────────────
  function blobPath(x, y, r, sq) {
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.bezierCurveTo(x - r, y - r * 1.3 * sq, x + r, y - r * 1.3 * sq, x + r, y);
    ctx.quadraticCurveTo(x + r * 0.5, y + r * 0.2, x, y + r * 0.1);
    ctx.quadraticCurveTo(x - r * 0.5, y + r * 0.2, x - r, y);
    ctx.closePath();
  }
  function outlinedText(text, x, y, size, color, align) {
    ctx.font = `900 ${size}px "Microsoft YaHei","PingFang SC","Noto Sans CJK SC","Segoe UI",sans-serif`;
    ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(6, size / 7); ctx.strokeStyle = '#07040f'; ctx.strokeText(text, x, y);
    ctx.fillStyle = color; ctx.fillText(text, x, y);
  }
  const stars = Array.from({ length: 70 }, (_, i) => ({ x: (i * 397) % W, y: 170 + ((i * 211) % 520), r: 1 + (i % 3), p: i }));
  function drawBg() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#120a2e'); g.addColorStop(0.62, '#241552'); g.addColorStop(1, '#0b0820');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    for (const s of stars) { ctx.globalAlpha = 0.25 + 0.25 * Math.sin(clock / 900 + s.p); ctx.fillStyle = '#c9b8ff'; ctx.fillRect(s.x, s.y, s.r, s.r); }
    ctx.globalAlpha = 1;
    const fl = ctx.createRadialGradient(980, 690, 60, 980, 690, 900);
    fl.addColorStop(0, 'rgba(120,80,220,.35)'); fl.addColorStop(1, 'rgba(120,80,220,0)');
    ctx.fillStyle = fl; ctx.beginPath(); ctx.ellipse(980, 690, 960, 120, 0, 0, Math.PI * 2); ctx.fill();
  }
  function drawCamp() {
    const x = 270, y = 575;
    ctx.fillStyle = '#5b3a1e'; ctx.fillRect(x - 40, y - 6, 80, 12); ctx.save(); ctx.translate(x, y); ctx.rotate(0.5); ctx.fillRect(-40, -6, 80, 12); ctx.restore();
    const fl = CALM ? 1 : 1 + 0.15 * Math.sin(clock / 90) + 0.1 * Math.sin(clock / 37);
    const g = ctx.createRadialGradient(x, y - 30, 4, x, y - 30, 120);
    g.addColorStop(0, 'rgba(255,190,80,.55)'); g.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y - 30, 120, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ff8a2a'; ctx.beginPath(); ctx.moveTo(x - 26, y); ctx.quadraticCurveTo(x - 20, y - 50 * fl, x, y - 70 * fl); ctx.quadraticCurveTo(x + 20, y - 50 * fl, x + 26, y); ctx.fill();
    ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.moveTo(x - 13, y); ctx.quadraticCurveTo(x - 8, y - 30 * fl, x, y - 42 * fl); ctx.quadraticCurveTo(x + 8, y - 30 * fl, x + 13, y); ctx.fill();
    outlinedText(`🏕️ ${T.camp0}`, x, y - 110, 30, '#ffe3a3');
  }
  function drawBoss() {
    const ph = raid.boss.phase, dead = raid.boss.dead;
    const col = BOSS_COL[ph] || BOSS_COL[1];
    const since = clock - bossHitT;
    const shake = !CALM && since < 140 ? (Math.random() - 0.5) * 16 : 0;
    const breath = CALM ? 1 : 1 + Math.sin(clock / 520) * 0.025 + (ph === 3 ? Math.sin(clock / 140) * 0.012 : 0);
    let alpha = 1, sink = 0;
    if (dead) { bossShown = Math.max(0, bossShown - 0.012); alpha = bossShown; sink = (1 - bossShown) * 120; } else bossShown = 1;
    if (alpha <= 0) return;
    ctx.save(); ctx.globalAlpha = alpha; ctx.translate(shake, sink);
    const aura = ctx.createRadialGradient(BX, BY - BR * 0.6, BR * 0.4, BX, BY - BR * 0.6, BR * 1.9);
    aura.addColorStop(0, col + 'aa'); aura.addColorStop(1, col + '00');
    ctx.fillStyle = aura; ctx.beginPath(); ctx.arc(BX, BY - BR * 0.6, BR * 1.9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.beginPath(); ctx.ellipse(BX, BY + 10, BR * 1.05, 26, 0, 0, Math.PI * 2); ctx.fill();
    const r = BR * breath;
    blobPath(BX, BY, r, 1 / breath);
    const body = ctx.createLinearGradient(BX, BY - r * 1.2, BX, BY);
    body.addColorStop(0, col); body.addColorStop(1, '#1a0d33');
    ctx.fillStyle = body; ctx.fill(); ctx.lineWidth = 8; ctx.strokeStyle = '#07040f'; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.beginPath(); ctx.ellipse(BX - r * 0.45, BY - r * 0.75, r * 0.18, r * 0.3, -0.5, 0, Math.PI * 2); ctx.fill();
    // eyes + brows (angry, looking at the party on the left)
    for (const s of [-1, 1]) {
      const ex = BX + s * r * 0.33, ey = BY - r * 0.55;
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(ex, ey, r * 0.15, r * 0.12, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = ph === 3 ? '#ff2a2a' : '#ffcf3a'; ctx.beginPath(); ctx.arc(ex - r * 0.05, ey + 2, r * 0.07, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#07040f'; ctx.lineWidth = 12; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(ex - s * r * 0.17, ey - r * 0.2); ctx.lineTo(ex + s * r * 0.15, ey - r * 0.1); ctx.stroke();
    }
    ctx.fillStyle = '#07040f'; ctx.beginPath(); ctx.moveTo(BX - r * 0.32, BY - r * 0.25);
    for (let i = 0; i <= 8; i++) ctx.lineTo(BX - r * 0.32 + i * r * 0.08, BY - r * (i % 2 ? 0.17 : 0.27));
    ctx.lineTo(BX + r * 0.32, BY - r * 0.12); ctx.quadraticCurveTo(BX, BY - r * 0.02, BX - r * 0.32, BY - r * 0.12); ctx.closePath(); ctx.fill();
    // crown
    const cy = BY - r * 1.0;
    ctx.fillStyle = '#ffcf3a'; ctx.strokeStyle = '#07040f'; ctx.lineWidth = 6; ctx.beginPath();
    ctx.moveTo(BX - r * 0.36, cy + 26);
    [[-0.36, -50], [-0.18, -10], [0, -70], [0.18, -10], [0.36, -50]].forEach(([dx, dy]) => ctx.lineTo(BX + dx * r, cy + dy));
    ctx.lineTo(BX + r * 0.36, cy + 26); ctx.closePath(); ctx.fill(); ctx.stroke();
    if (ph >= 2) { // cracks
      ctx.strokeStyle = 'rgba(7,4,15,.8)'; ctx.lineWidth = 5; ctx.beginPath();
      ctx.moveTo(BX + r * 0.55, BY - r * 0.8); ctx.lineTo(BX + r * 0.42, BY - r * 0.6); ctx.lineTo(BX + r * 0.6, BY - r * 0.45);
      if (ph === 3) { ctx.moveTo(BX - r * 0.62, BY - r * 0.5); ctx.lineTo(BX - r * 0.48, BY - r * 0.35); ctx.lineTo(BX - r * 0.66, BY - r * 0.2); }
      ctx.stroke();
    }
    if (!CALM && since < 110 && clock - lastFlash >= 0) { // hit flash, governed to ≤3/s
      if (since < 16 && clock - lastFlash > 334) lastFlash = clock;
      if (clock - lastFlash < 110) { ctx.globalAlpha = alpha * 0.35; blobPath(BX, BY, r, 1 / breath); ctx.fillStyle = '#fff'; ctx.fill(); }
    }
    ctx.restore();
  }
  function drawMember(m, v) {
    const r = m.status === 'camp' ? 28 : 40;
    const bob = CALM ? 0 : Math.sin(clock / 260 + v.seed) * (m.status === 'fight' ? 4 : 1.5);
    const lk = clock - v.lunge;
    const lunge = !CALM && lk >= 0 && lk < 260 ? Math.sin((lk / 260) * Math.PI) * 22 : 0;
    const col = m.status === 'fallen' ? '#6b6f7a' : mcol(m);
    const sq = m.status === 'fallen' ? 0.45 : 1;
    ctx.save(); ctx.translate(v.x + lunge, v.y + (m.status === 'fallen' ? 0 : bob));
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(0, 4, r * 0.95, 7, 0, 0, Math.PI * 2); ctx.fill();
    blobPath(0, 0, r, sq); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#07040f'; ctx.stroke();
    if (m.status !== 'fallen') {
      for (const ex of [r * 0.12, r * 0.5]) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(ex, -r * 0.5, r * 0.13, r * 0.17, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#07040f'; ctx.beginPath(); ctx.arc(ex + r * 0.04, -r * 0.48, r * 0.07, 0, Math.PI * 2); ctx.fill(); }
      gear(m.cls, r);
    } else outlinedText('💀', 0, -r * 1.1, 30, '#fff');
    ctx.restore();
    // name tag + action bubble (fighting members only — campers are listed in the raid frame)
    if (m.status === 'fight') {
      const tag = privacy() || !m.name || /^#\d+$/.test(m.name) ? `#${m.idx + 1}` : C.clean(m.name, 9);
      outlinedText(tag, v.x, v.y - r * 2.45, 26, m === mvp ? '#ffd166' : '#fff');
      if (m === mvp) outlinedText('👑', v.x, v.y - r * 3.25, 30, '#ffd166');
      if (clock - v.emojiT < 700) outlinedText(v.emoji, v.x + r * 1.15, v.y - r * 1.6, 30, '#fff');
    }
  }
  function gear(cls, r) {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (cls === 'knight') {
      ctx.fillStyle = '#c9d3e0'; ctx.strokeStyle = '#07040f'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-r * 0.92, -r * 0.62); ctx.bezierCurveTo(-r * 0.9, -r * 1.35, r * 0.9, -r * 1.35, r * 0.92, -r * 0.62); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#e8463c'; ctx.beginPath(); ctx.moveTo(-r * 0.1, -r * 1.12); ctx.quadraticCurveTo(-r * 0.6, -r * 1.7, -r * 0.9, -r * 1.25); ctx.quadraticCurveTo(-r * 0.4, -r * 1.3, -r * 0.1, -r * 1.12); ctx.fill();
      ctx.strokeStyle = '#e9eef6'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(r * 0.85, -r * 0.2); ctx.lineTo(r * 1.55, -r * 1.25); ctx.stroke();
      ctx.strokeStyle = '#8a5a12'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(r * 0.68, -r * 0.5); ctx.lineTo(r * 1.08, -r * 0.2); ctx.stroke();
    } else if (cls === 'mage') {
      ctx.fillStyle = '#3b1f8f'; ctx.strokeStyle = '#07040f'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(0, -r * 0.92, r * 0.95, r * 0.2, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-r * 0.55, -r * 0.95); ctx.lineTo(r * 0.55, -r * 0.95); ctx.lineTo(-r * 0.25, -r * 2.05); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(-r * 0.05, -r * 1.35, r * 0.1, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#7a4b22'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(r * 1.15, r * 0.05); ctx.lineTo(r * 1.15, -r * 1.55); ctx.stroke();
      const g = ctx.createRadialGradient(r * 1.15, -r * 1.7, 2, r * 1.15, -r * 1.7, r * 0.45);
      g.addColorStop(0, '#e8fbff'); g.addColorStop(0.5, '#6fe3ff'); g.addColorStop(1, 'rgba(111,227,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(r * 1.15, -r * 1.7, r * 0.45, 0, Math.PI * 2); ctx.fill();
    } else if (cls === 'ranger') {
      ctx.fillStyle = '#1d6b45'; ctx.strokeStyle = '#07040f'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-r * 0.95, -r * 0.55); ctx.bezierCurveTo(-r * 0.9, -r * 1.4, r * 0.7, -r * 1.45, r * 0.95, -r * 0.62); ctx.lineTo(r * 0.3, -r * 0.85); ctx.lineTo(-r * 1.35, -r * 1.3); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#a0662a'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(r * 0.95, -r * 0.45, r * 0.75, -1.15, 1.15); ctx.stroke();
      ctx.strokeStyle = '#f2f2f2'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(r * 0.95 + Math.cos(-1.15) * r * 0.75, -r * 0.45 + Math.sin(-1.15) * r * 0.75); ctx.lineTo(r * 0.95 + Math.cos(1.15) * r * 0.75, -r * 0.45 + Math.sin(1.15) * r * 0.75); ctx.stroke();
    } else {
      ctx.fillStyle = '#f3ead8'; ctx.strokeStyle = '#07040f'; ctx.lineWidth = 3;
      for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * r * 0.25, -r * 0.95); ctx.quadraticCurveTo(s * r * 0.9, -r * 1.2, s * r * 0.85, -r * 1.75); ctx.quadraticCurveTo(s * r * 0.6, -r * 1.25, s * r * 0.62, -r * 0.82); ctx.closePath(); ctx.fill(); ctx.stroke(); }
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(r * 0.15, -r * 0.18); ctx.lineTo(r * 0.24, r * 0.02); ctx.lineTo(r * 0.33, -r * 0.18); ctx.fill();
    }
  }
  function drawShot(s, k) {
    const x = s.x0 + (s.x1 - s.x0) * k;
    const arc = s.m.cls === 'mage' ? -Math.sin(k * Math.PI) * 120 : s.m.cls === 'knight' ? -Math.sin(k * Math.PI) * 60 : 0;
    const y = s.y0 + (s.y1 - s.y0) * k + arc;
    const c = mcol(s.m);
    ctx.save(); ctx.translate(x, y);
    if (s.m.cls === 'ranger') {
      ctx.rotate(Math.atan2(s.y1 - s.y0, s.x1 - s.x0));
      ctx.strokeStyle = '#f5f0e0'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-46, 0); ctx.lineTo(10, 0); ctx.stroke();
      ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(22, 0); ctx.lineTo(6, -9); ctx.lineTo(6, 9); ctx.fill();
    } else if (s.m.cls === 'mage') {
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 30);
      g.addColorStop(0, '#fff'); g.addColorStop(0.4, c); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.fill();
    } else if (s.m.cls === 'knight') {
      ctx.rotate(clock / 60);
      ctx.strokeStyle = c; ctx.lineWidth = 9; ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 1.2); ctx.stroke();
    } else {
      ctx.strokeStyle = c; ctx.lineWidth = 7;
      for (const o of [-14, 0, 14]) { ctx.beginPath(); ctx.moveTo(-18, o - 10); ctx.lineTo(18, o + 10); ctx.stroke(); }
    }
    ctx.restore();
  }

  // ── DOM refresh (throttled) ─────────────────────────────────────────────────
  const rows = {};
  const miniRowEls = {};
  function rowFor(m, parent, store) {
    let r = store[m.id];
    if (!r) {
      const e = el('div', 'raid-row', parent);
      r = store[m.id] = { e, i: el('span', 'ri', e), m: null, n: null, a: null, d: null };
      const main = el('span', 'rm', e); r.n = el('b', 'rn', main); r.a = el('span', 'ra', main); r.d = el('b', 'rd', e);
    }
    r.e.className = `raid-row s-${m.status}${clock - vis(m).pulseT < 900 ? ' pulse' : ''}${m === mvp ? ' mvp' : ''}`;
    r.e.style.borderLeftColor = mcol(m); r.d.style.color = mcol(m);
    r.i.textContent = C.CLASSES[m.cls].icon;
    r.n.textContent = (m === mvp ? '👑 ' : '') + label(m);
    r.a.textContent = actLine(m);
    r.d.textContent = fmt(m.dmg);
    return r;
  }
  function refreshDom() {
    const s = C.summary(raid);
    const hp = s.total ? s.hpPct : 100;
    bSub.textContent = s.total ? T.sub(s.total) : T.waiting;
    bClock.textContent = clockLabel;
    const arenaBoss = document.getElementById('boss-name');
    const bn = raid.boss.name || (arenaBoss && arenaBoss.textContent && arenaBoss.textContent !== '—' ? arenaBoss.textContent : '') || T.bossDefault;
    bName.textContent = `👑 ${privacy() && !raid.boss.name ? T.bossDefault : bn}`;
    bPhase.textContent = T.phase(s.phase);
    fill.style.transition = raid.boss.dead ? 'width 1.3s ease-in' : '';
    fill.style.width = `${Math.max(0, Math.min(100, (raid.boss.hp / raid.boss.maxHp) * 100))}%`;
    hpNum.textContent = `${hp}%`;
    cap.textContent = clock < toast.until ? toast.text
      : !s.total ? T.waiting : s.dead ? T.allBack(s.camp) : (s.fight === 0 ? T.wiped : T.caption(s.fight, hp));
    if (clock > banner.until) ban.classList.remove('show');
    frame.classList.toggle('dense', raid.members.length > 16);
    for (const m of raid.members) rowFor(m, frame, rows);
    if (!FULL && raid.members.length) {
      miniHead.textContent = T.miniHead(s.total, hp);
      const recent = raid.members.slice().sort((a, b) => (b.status === 'fight') - (a.status === 'fight') || b.lastAt - a.lastAt).slice(0, 6);
      for (const id of Object.keys(miniRowEls)) if (!recent.some((m) => m.id === id)) { miniRowEls[id].e.remove(); delete miniRowEls[id]; }
      for (const m of recent) { const r = rowFor(m, miniRows, miniRowEls); miniRows.appendChild(r.e); }
    }
  }

  // ── frame loop ──────────────────────────────────────────────────────────────
  function tick(dt) {
    clock += dt;
    if (replay) {
      replay.head += dt;
      while (replay.i < replay.events.length && replay.events[replay.i].at <= replay.head) feed(replay.events[replay.i++]);
      const k = Math.min(1, replay.head / replay.dur);
      clockLabel = replay.fmtClock(k);
      if (!replay.opened && replay.head >= 2300 && raid.members.length) { replay.opened = true; shout(T.go(raid.members.length), 1700); }
      if (replay.end && !replay.ended && replay.head >= replay.dur - 4600) {
        replay.ended = true;
        endBig.textContent = replay.end[0]; endSmall.textContent = replay.end[1];
        endCard.classList.add('show');
      }
    }
    mvp = null;
    for (const m of raid.members) if (m.dmg > 0 && (!mvp || m.dmg > mvp.dmg)) mvp = m;
    for (const m of raid.members) {
      const v = vis(m);
      const e = 1 - Math.pow(0.004, dt / 1000);
      v.x += (v.tx - v.x) * e; v.y += (v.ty - v.y) * e;
    }
    if (!FULL && !root.classList.contains('on')) { if (clock - lastPaint > 250) { lastPaint = clock; refreshDom(); } return; }
    drawBg(); drawCamp(); drawBoss();
    const order = raid.members.slice().sort((a, b) => vis(a).y - vis(b).y);
    for (const m of order) drawMember(m, vis(m));
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i]; const k = (clock - s.t0) / s.dur;
      if (k >= 1) { shots.splice(i, 1); land(s); continue; }
      if (k >= 0) drawShot(s, k);
    }
    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i]; const k = (clock - f.t0) / f.dur;
      if (k >= 1) { floaters.splice(i, 1); continue; }
      ctx.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      outlinedText(f.text, f.x, f.y - k * (f.rise || 90), f.size, f.color);
      ctx.globalAlpha = 1;
    }
    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i]; const age = clock - c.t0;
      if (age > 3200) { confetti.splice(i, 1); continue; }
      ctx.fillStyle = c.c; ctx.fillRect(c.x + c.vx * age, c.y + c.vy * age + 0.00035 * age * age, 10, 16);
    }
    if (dirtyRows || clock - lastPaint > 200) { dirtyRows = false; lastPaint = clock; refreshDom(); }
  }
  let prev = performance.now();
  function loop(now) { const dt = Math.min(100, now - prev); prev = now; try { tick(dt); } catch (e) { /* never break the page */ } requestAnimationFrame(loop); }
  if (!CAPTURE) requestAnimationFrame(loop);

  // ── feeds ───────────────────────────────────────────────────────────────────
  function seedFromState() {
    fetch('/state').then((r) => r.json()).then((s) => {
      const snap = s && (s.snapshot || s.snap || s);
      const names = snap && snap.raidNames;
      if (names && typeof names === 'object') for (const k of Object.keys(names)) if (typeof names[k] === 'string') raid.names[k] = names[k];
    }).catch(() => {});
  }
  if (!CAPTURE) {
    if (window.SlimeArena && typeof window.SlimeArena.on === 'function') { window.SlimeArena.on(feed); seedFromState(); }
    else if (FULL && window.EventSource) {
      seedFromState();
      const es = new EventSource('/events');
      es.onmessage = (m) => { try { feed(JSON.parse(m.data)); } catch (e) { /* skip junk */ } };
    }
  }

  window.SlimeRaid = {
    feed,
    reset(opts) { raid = C.createRaid(opts); campN = 0; hitN = 0; for (const k of Object.keys(V)) delete V[k]; for (const k of Object.keys(rows)) { rows[k].e.remove(); delete rows[k]; } shots.length = 0; floaters.length = 0; dirtyRows = true; },
    /** data: { events: [{at, ...SlimeEvent}], durationMs, realMs, boss, maxHp, title } */
    loadReplay(data) {
      this.reset({ bossName: data.boss || '', maxHp: data.maxHp || 0 });
      root.classList.add('on');
      const realMs = data.realMs || data.durationMs;
      const mmss = (ms) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
      replay = {
        events: data.events.slice().sort((a, b) => a.at - b.at), i: 0, head: 0, dur: data.durationMs,
        fmtClock: (k) => (!data.realMs ? '' : LANG === 'zh' ? `⏱ 真实回放 ${mmss(k * realMs)} / ${mmss(realMs)}` : `⏱ Real replay ${mmss(k * realMs)} / ${mmss(realMs)}`),
      };
      if (data.title) bTitle.textContent = data.title;
      endCard.classList.remove('show');
      const st = data.stats;
      if (st) {
        const mins = Math.round(realMs / 60000), secs = Math.round(data.durationMs / 1000);
        replay.end = LANG === 'zh'
          ? [`${st.agents} 个分身 · ${st.toolCalls} 次出手`, `${mins} 分钟真实工作 → ${secs} 秒 · ${st.done ? `${st.done} 人已交差` : '战斗仍在继续'}`]
          : [`${st.agents} agents · ${st.toolCalls} tool calls`, `${mins} real minutes → ${secs}s · ${st.done ? `${st.done} reported back` : 'still fighting'}`];
      }
    },
    step(dtMs) { tick(dtMs); },
    state() { return C.summary(raid); },
  };
}());
