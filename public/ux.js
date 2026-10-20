'use strict';
/* ux.js — big-type, plain-language arena chrome (pairs with ux.css).
   · A−/A+ UI scale (localStorage 'slimeUiScale', try/catch) → --ui on :root
   · plain-language status labels + tooltips, zh/en, from the locale files (/ui-strings)
   · boss banner on top of the stage: name + big HP bar + HP %
   · a one-line "what's happening now" caption built ONLY from event kind / tool /
     numbers — never file names or prompt text, so it is safe to show on a stream
   · fits the 16:9 canvas into whatever box the layout gives the stage
   Pure DOM consumer; event-derived values reach the DOM via textContent only. */
(function () {
  const $ = (id) => document.getElementById(id);
  const stage = $('stage-wrap'), cw = $('canvas-wrap'), nameEl = $('boss-name'), bar = $('top-bar');
  if (!stage || !cw || !nameEl || !bar) return;
  // the dedicated live layout (?stream=1, its own files) owns its DOM — stay out of its way
  if (new URLSearchParams(location.search).get('stream') === '1') return;
  const CALM = document.body.classList.contains('calm');

  // ── strings (data/locales/*.json → arena.ux.*) ──
  /** @type {{en?: Record<string,string>, zh?: Record<string,string>} | null} */
  let S = null;
  const lang = () => (document.documentElement.lang === 'zh' ? 'zh' : 'en');
  function t(k, vars) {
    if (!S) return null;
    const cat = S[lang()] || {};
    let s = cat[k] != null ? cat[k] : (S.en && S.en[k]);
    if (s == null) return null;
    if (vars) s = String(s).replace(/\{(\w+)\}/g, (m, v) => (vars[v] != null ? String(vars[v]) : m));
    return String(s);
  }

  // ── UI scale (A− / A+) ──
  const MIN = 0.8, MAX = 1.8;
  let scale = 1;
  try { const v = parseFloat(localStorage.getItem('slimeUiScale') || ''); if (v >= MIN && v <= MAX) scale = v; } catch (e) { /* private mode */ }
  function mkBtn(id, label, tip, fn) {
    const b = document.createElement('button');
    b.id = id; b.className = 'ux-btn'; b.type = 'button'; b.textContent = label;
    b.dataset.tip = tip; b.setAttribute('aria-label', tip);
    b.addEventListener('click', fn);
    return b;
  }
  const decBtn = mkBtn('ux-dec', 'A−', 'Smaller text (−)', () => bump(-0.1));
  const incBtn = mkBtn('ux-inc', 'A+', 'Bigger text (+)', () => bump(0.1));
  const anchor = $('music-btn');
  bar.insertBefore(decBtn, anchor); bar.insertBefore(incBtn, anchor);
  function applyScale() {
    document.documentElement.style.setProperty('--ui', String(scale));
    fitStage();
  }
  function bump(d) {
    scale = Math.round(Math.max(MIN, Math.min(MAX, scale + d)) * 10) / 10;
    try { localStorage.setItem('slimeUiScale', String(scale)); } catch (e) { /* private mode */ }
    applyScale();
  }
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;            // leave browser zoom alone
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
    if (e.key === '+' || e.key === '=') bump(0.1);
    else if (e.key === '-' || e.key === '_') bump(-0.1);
  });

  // ── boss banner: [name] HP [██████░░░] 62% ──
  const boss = document.createElement('div');
  boss.id = 'ux-boss'; boss.className = 'ux-none';
  const hp = document.createElement('div'); hp.id = 'ux-hp';
  const hpLbl = document.createElement('span'); hpLbl.className = 'ux-hp-lbl'; hpLbl.textContent = 'HP';
  const track = document.createElement('span'); track.className = 'ux-hp-track';
  const fill = document.createElement('span'); fill.className = 'ux-hp-fill'; track.appendChild(fill);
  const pctEl = document.createElement('b'); pctEl.className = 'ux-hp-pct';
  hp.append(hpLbl, track, pctEl);
  stage.insertBefore(boss, stage.firstChild);
  boss.append(nameEl, hp);

  let curBoss = null, downBoss = null, lastPct = null, lastBroken = false;
  function renderHp() {
    if (lastPct == null) { hp.style.display = 'none'; return; }
    hp.style.display = '';
    const pct = Math.max(0, Math.min(100, Math.round(lastPct)));
    const down = downBoss != null && downBoss === curBoss;
    const broken = !down && (lastBroken || pct === 0);
    boss.style.setProperty('--hpc', down ? '#7fa8c0' : pct > 50 ? '#6abe30' : pct > 20 ? '#f0b541' : '#ff4a4a');
    fill.style.width = (down ? 0 : pct) + '%';
    boss.classList.toggle('ux-broken', broken);
    pctEl.textContent = down ? (t('hpDown') || '✔') : broken ? (t('hpBroken') || '☠ 0%') : pct + '%';
  }
  function onState(data) {
    const b = data && data.snapshot && data.snapshot.boss;
    if (!b || !b.name) { boss.classList.add('ux-none'); curBoss = null; return; }
    boss.classList.remove('ux-none');
    if (b.name !== curBoss) { curBoss = b.name; if (downBoss !== curBoss) downBoss = null; }
    lastPct = typeof b.hpPct === 'number' ? b.hpPct : typeof b.hp === 'number' ? b.hp : null;
    lastBroken = !!b.broken;
    renderHp();
  }

  // ── "what's happening now" caption (lower third on the canvas floor) ──
  const cap = document.createElement('div');
  cap.id = 'ux-caption'; cap.setAttribute('role', 'status'); cap.setAttribute('aria-live', 'polite');
  cw.appendChild(cap);
  const TOOL_CAP = [
    [/^(Edit|Write|MultiEdit|NotebookEdit)$/, 'edit'], [/^(Bash|PowerShell|BashOutput|KillShell)$/, 'bash'],
    [/^Read$/, 'read'], [/^(Grep|Glob|LS)$/, 'search'], [/^(WebFetch|WebSearch)$/, 'web'],
    [/^(Agent|Task)$/, 'agent'], [/^TodoWrite$/, 'todo'], [/^Skill$/, 'skill'],
  ];
  const SIMPLE = { encounter: 'encounter', minion_down: 'minion', boss_broken: 'broken', boss_down: 'bossDown',
    choice_open: 'choice', choice_made: 'chosen', plan_scroll: 'plan', plan_approved: 'planOk', turn_end: 'turnEnd',
    potion: 'potion', summon_back: 'summonBack', ultimate: 'ultimate', level_up: 'levelUp', loot_drop: 'loot',
    quest_done: 'quest', badge_unlocked: 'badge', chest_open: 'chest', egg_drop: 'egg', prestige: 'prestige' };
  const BIG = /^(kill|broken|bossDown|levelUp|chest|prestige|ultimate|encounter)$/;
  /** @returns {[string, Record<string, unknown>?] | null} */
  function capFor(d) {
    if (d.kind === 'cast') {
      const tool = String(d.tool || '');
      const m = TOOL_CAP.find(([re]) => re.test(tool));
      return [m ? m[1] : 'tool'];
    }
    if (d.kind === 'resolve') {
      if (d.kill) return ['kill'];
      if (d.hit) return ['backfire'];
      const dmg = Number(d.dmg), combo = Number(d.combo);
      if (dmg > 0) return combo > 1 ? ['hitCombo', { dmg: Math.round(dmg), combo: Math.round(combo) }] : ['hit', { dmg: Math.round(dmg) }];
      return null;
    }
    return SIMPLE[d.kind] ? [SIMPLE[d.kind]] : null;
  }
  let shown = null, pending = null, holdUntil = 0, timer = 0, lastEventAt = Date.now();
  function render(c) {
    const s = t('cap.' + c[0], c[1]);
    if (s == null) return;
    shown = c;
    cap.textContent = s;
    if (!CALM) { cap.classList.remove('ux-pop'); void cap.offsetWidth; cap.classList.add('ux-pop'); }
  }
  // hold each caption long enough to read (big moments longer); the newest waiting one wins
  function setCap(c) {
    const now = Date.now();
    if (now < holdUntil) {
      pending = c;
      if (!timer) timer = setTimeout(() => { timer = 0; const p = pending; pending = null; if (p) setCap(p); }, holdUntil - now);
      return;
    }
    render(c);
    holdUntil = now + (BIG.test(c[0]) ? 2600 : 1200);
  }
  function onEvent(d) {
    if (!d || !d.kind) return;
    if (d.kind === 'boss_down') { downBoss = curBoss; renderHp(); }
    if (d.kind === 'encounter') { downBoss = null; }
    const c = capFor(d);
    if (c) { lastEventAt = Date.now(); setCap(c); }
  }
  setInterval(() => { if (Date.now() - lastEventAt > 90000 && (!shown || shown[0] !== 'idle')) setCap(['idle']); }, 5000);

  // ── plain-language labels + tooltips for the status panel ──
  const ROWS = { 'us-dtk': 'dtk', 'us-dtkcd': 'dtkcd', 'us-wtk': 'wtk', 'us-wtkcd': 'wtkcd', 'us-ctx': 'ctx',
    gold: 'gold', weapon: 'weapon', timer: 'timer', ttime: 'ttime', 'pg-turn': 'turn', 'pg-tokens': 'tokens',
    atk: 'atk', 'pg-dmg': 'dmg', 'pg-combo': 'combo', 'pg-kills': 'kills', 'pg-summons': 'summons', 'pg-streak': 'streak' };
  function applyStrings() {
    if (!S) return;
    for (const id of Object.keys(ROWS)) {
      const el = $(id);
      const row = el && el.closest('.us-meter, .srow');
      if (!row) continue;
      const lbl = row.querySelector('.lbl');
      const L = t('lbl.' + ROWS[id]), T = t('tip.' + ROWS[id]);
      if (lbl && L) lbl.textContent = L;
      if (T) row.dataset.tip = T;
    }
    const dn = t('scaleDown'), up = t('scaleUp'), bt = t('bossTip');
    if (dn) { decBtn.dataset.tip = dn; decBtn.setAttribute('aria-label', dn); }
    if (up) { incBtn.dataset.tip = up; incBtn.setAttribute('aria-label', up); }
    if (bt) boss.dataset.tip = bt;
    hpLbl.textContent = t('hp') || 'HP';
    renderHp();
    if (shown) render(shown); else setCap(['idle']);
    fitStage();
  }
  try { new MutationObserver(applyStrings).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] }); } catch (e) { /* static labels */ }
  fetch('/ui-strings').then((r) => (r.ok ? r.json() : null)).then((j) => { if (j && j.en) { S = j; applyStrings(); } }).catch(() => {});

  // ── fit the 16:9 canvas (+ banner) into the stage box ──
  function fitStage() {
    if (!stage.clientHeight) return; // collapsed
    const gap = parseFloat(getComputedStyle(stage).rowGap) || 0;
    const availH = stage.clientHeight - boss.offsetHeight - gap;
    const w = Math.max(160, Math.floor(Math.min(stage.clientWidth, availH * 16 / 9)));
    cw.style.width = w + 'px';
    boss.style.width = w + 'px';
  }
  try { new ResizeObserver(fitStage).observe(stage); } catch (e) { window.addEventListener('resize', fitStage); }
  applyScale();

  // ── hook into the arena once it has booted (arena.js awaits PIXI init) ──
  (function wait(n) {
    const A = window.SlimeArena;
    if (A && A.on) {
      A.on(onEvent);
      if (A.onState) A.onState(onState);
      // the arena's first /state poll may have landed before we subscribed
      const sid = new URLSearchParams(location.search).get('session');
      fetch('/state' + (sid ? '?session=' + encodeURIComponent(sid) : '')).then((r) => (r.ok ? r.json() : null)).then(onState).catch(() => {});
      return;
    }
    if (n > 0) setTimeout(() => wait(n - 1), 100);
  })(600);
})();
