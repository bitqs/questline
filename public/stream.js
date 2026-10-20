'use strict';
/* Slime — stream mode: a big-type livestream layout for phone viewers.
 *
 *   /?stream=1                    landscape 1920×1080 scene (window capture)
 *   /?stream=1&layout=portrait    vertical 1080×1920 scene (phone-first streams)
 *   /?stream=1&overlay=1          transparent overlay (OBS / 抖音直播伴侣 browser source)
 *   &privacy=0   show real boss / todo names (privacy is ON by default in stream mode)
 *   &lang=en     English captions (stream default: zh)
 *   &legend=0    no "how to read" legend (or &legend=<sec> for its cadence; default 60)
 *
 * Privacy is a single choke point: in stream mode this file wraps `fetch('/state')`
 * and `EventSource` BEFORE arena.js connects, so every renderer (canvas, minion
 * rail, other extensions) only ever sees scrubbed data — no cwd, paths, file names,
 * prompt-derived boss names, todo text or cost.
 *
 * The pure core (options, captions, banners, scrubbing) is UMD so node tests can
 * require it; the DOM layer only boots in a browser when ?stream is set. Every
 * piece of event-derived text reaches the DOM through textContent.
 */
(function (factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    /** @type {any} */ (window).SlimeStream = api;
    try { api.boot(); } catch (e) { /* fail-soft: the normal arena still works */ }
  }
})(function () {
  // ── catalog (both languages; same keys — enforced by test/stream.test.js) ────
  const STR = {
    zh: {
      doc: '🟢 Slime 直播 · AI 写代码打怪',
      header: '🤖 AI 正在写代码 · 实时变成打怪游戏',
      bossTag: 'BOSS', noBoss: '等待新任务', brokenPct: '濒死！', downPct: '已击败 ✓',
      stat: { combo: '连击', dmg: '伤害', kills: '斩杀', time: '用时' },
      comboX: '连击 ×{n}',
      cast: {
        edit: '⚔️ Claude 正在编辑代码', write: '🛠️ Claude 正在写新文件', read: '🔍 Claude 正在读代码',
        grep: '🔎 Claude 正在搜索代码', bash: '💥 Claude 正在运行命令', test: '🧪 Claude 正在跑测试',
        agent: '🐺 Claude 召唤了帮手', web: '🔮 Claude 正在上网查资料', skill: '✨ Claude 正在施展技能',
        todo: '📝 Claude 正在列待办清单', plan: '📜 Claude 正在写作战计划', choice: '🤔 Claude 在等主播做选择',
        other: '🎲 Claude 正在出招',
      },
      hit: '💥 命中！伤害 {dmg}', crit: '⚡ 暴击！伤害 {dmg}',
      kill: '✅ 测试通过 · 斩杀小怪', backfire: '❌ 出错了 · 骑士受伤，连击中断',
      minionDown: '✅ 完成一项待办 · 小怪倒下', minionDownN: '✅ 完成 {n} 项待办 · 小怪倒下',
      encounter: '⚔️ 新 Boss 登场：{name}', fighting: '⚔️ 正在挑战：{name}',
      broken: '☠️ Boss 濒死 · 下一击收尾！', bossDown: '🏆 Boss 被击败！任务完成',
      plan: '📜 Claude 写好了作战计划', planOk: '✅ 计划通过 · 开打！',
      choice: '🤔 Claude 在等主播做选择', choiceMade: '✅ 主播做出了选择 · 继续战斗',
      potion: '🧪 喝下记忆药水 · 整理上下文', summonBack: '🐺 帮手完成任务归来',
      loot: '✨ 掉落战利品 · +{xp} 经验', egg: '🥚 捡到一颗史莱姆蛋', badge: '🏅 解锁新徽章',
      quest: '🎯 周常任务达成', level: '⭐ 升级啦！', prestige: '✦ 转生！经验永久加成',
      ultimate: '⚡ 必杀技！', chest: '🎁 打开宝箱！',
      turnEnd: '🏁 回合结束 · 评级 {rank}', turnEndPlain: '🏁 回合结束',
      thinking: '🤔 Claude 正在思考…', resting: '☕ 休息中 · 等待新任务', ready: '⚔️ 战斗准备中…',
      bn: {
        bossDown: '🏆 Boss 被击败！', xp: '+{xp} 经验', levelUp: '⭐ 升级！', lv: '等级 Lv{n}',
        chest: '🎁 开宝箱！', silver: '银宝箱', gold: '金宝箱 ✨', jackpot: '💰 大奖！', prestige: '✦ 转生！',
        prestigeSub: '经验永久加成', ultimate: '⚡ 必杀技！', ultimateSub: '一击清场',
      },
      legendTitle: '👀 第一次看？一秒看懂',
      legend: [['knight', '骑士', 'Claude'], ['boss', 'Boss', '当前任务'], ['minion', '小怪', '待办事项'], ['hp', '血条', '任务进度']],
      privacyOn: '🔒 隐私模式：路径 / 文件名 / 任务原文 / 花费已隐藏',
      planHidden: '📜 ……', question: '❓ ……', option: '选项 {n}',
      minion: '小怪 {n}', species: {
        adj: ['熔岩', '冰霜', '暗影', '雷霆', '剧毒', '机械', '深渊', '黄金', '翡翠', '烈焰', '幽灵', '水晶'],
        noun: ['史莱姆王', '巨龙', '魔像', '九头蛇', '骷髅王', '树妖', '狼王', '海妖', '巨魔', '魔蝎'],
      },
    },
    en: {
      doc: '🟢 Slime Live · AI coding as an RPG',
      header: '🤖 AI is coding · live as an RPG battle',
      bossTag: 'BOSS', noBoss: 'Waiting for a quest', brokenPct: 'BROKEN!', downPct: 'DEFEATED ✓',
      stat: { combo: 'Combo', dmg: 'Damage', kills: 'Kills', time: 'Time' },
      comboX: 'Combo ×{n}',
      cast: {
        edit: '⚔️ Claude is editing code', write: '🛠️ Claude is writing a file', read: '🔍 Claude is reading code',
        grep: '🔎 Claude is searching code', bash: '💥 Claude is running a command', test: '🧪 Claude is running tests',
        agent: '🐺 Claude summoned a helper', web: '🔮 Claude is researching online', skill: '✨ Claude is using a skill',
        todo: '📝 Claude is writing the todo list', plan: '📜 Claude is drafting a battle plan', choice: '🤔 Claude asks the streamer',
        other: '🎲 Claude strikes',
      },
      hit: '💥 Hit! {dmg} damage', crit: '⚡ CRIT! {dmg} damage',
      kill: '✅ Tests pass · minion slain', backfire: '❌ Error · the knight takes a hit',
      minionDown: '✅ Todo done · a minion falls', minionDownN: '✅ {n} todos done · minions fall',
      encounter: '⚔️ New boss: {name}', fighting: '⚔️ Fighting: {name}',
      broken: '☠️ Boss is broken · finish it!', bossDown: '🏆 Boss defeated! Quest complete',
      plan: '📜 Claude drafted a battle plan', planOk: '✅ Plan approved · charge!',
      choice: '🤔 Claude asks the streamer', choiceMade: '✅ The streamer chose · battle on',
      potion: '🧪 Memory potion · context compacted', summonBack: '🐺 The helper is back',
      loot: '✨ Loot drop · +{xp} XP', egg: '🥚 Found a slime egg', badge: '🏅 Badge unlocked',
      quest: '🎯 Weekly quest complete', level: '⭐ Level up!', prestige: '✦ Ascended! XP boost forever',
      ultimate: '⚡ ULTIMATE!', chest: '🎁 Chest opened!',
      turnEnd: '🏁 Turn over · rank {rank}', turnEndPlain: '🏁 Turn over',
      thinking: '🤔 Claude is thinking…', resting: '☕ Resting · waiting for a quest', ready: '⚔️ Getting ready…',
      bn: {
        bossDown: '🏆 BOSS DEFEATED!', xp: '+{xp} XP', levelUp: '⭐ LEVEL UP!', lv: 'Level {n}',
        chest: '🎁 CHEST!', silver: 'Silver chest', gold: 'Gold chest ✨', jackpot: '💰 JACKPOT!', prestige: '✦ ASCENDED!',
        prestigeSub: 'XP boost forever', ultimate: '⚡ ULTIMATE!', ultimateSub: 'one strike clears the field',
      },
      legendTitle: '👀 New here? Read it in a second',
      legend: [['knight', 'Knight', 'Claude'], ['boss', 'Boss', 'current task'], ['minion', 'Minions', 'todo items'], ['hp', 'HP bar', 'task progress']],
      privacyOn: '🔒 Privacy mode: paths / file names / task text / cost hidden',
      planHidden: '📜 ……', question: '❓ ……', option: 'Option {n}',
      minion: 'Mob {n}', species: {
        adj: ['Lava', 'Frost', 'Shadow', 'Thunder', 'Venom', 'Iron', 'Abyssal', 'Golden', 'Jade', 'Blaze', 'Phantom', 'Crystal'],
        noun: ['Slime King', 'Dragon', 'Golem', 'Hydra', 'Lich', 'Treant', 'Dire Wolf', 'Siren', 'Troll', 'Scorpion'],
      },
    },
  };

  const TEST_CMD = /\b(test|tests|spec|pytest|jest|vitest|tape|--test)\b/i;
  const SESSION_RE = /^[A-Za-z0-9_-]{1,64}$/;
  // game-generated texts (locale templates, no session data) may pass through
  const KEEP_TEXT = new Set(['level_up', 'prestige', 'badge_unlocked', 'quest_done', 'loot_drop', 'egg_drop']);

  /** @param {string} lang */
  function S(lang) { return lang === 'en' ? STR.en : STR.zh; }
  /** @param {string} tpl @param {Record<string, unknown>} vars */
  function fmt(tpl, vars) { return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] != null ? String(vars[k]) : m)); }
  /** FNV-1a — deterministic, so one real name always maps to the same alias. @param {string} s */
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /** @param {string} search */
  function parseOpts(search) {
    let q;
    try { q = new URLSearchParams(search || ''); } catch (e) { q = new URLSearchParams(''); }
    /** @param {string | null} v */
    const on = (v) => v != null && !/^(0|false|off|no)$/i.test(v);
    const layout = (q.get('layout') || '').toLowerCase();
    const leg = q.get('legend');
    let legendEvery = 60;
    if (leg != null) legendEvery = /^\d+$/.test(leg) ? (Number(leg) > 0 ? Math.max(20, Number(leg)) : 0) : (on(leg) ? 60 : 0);
    const session = q.get('session');
    return {
      stream: on(q.get('stream')),
      layout: /^(portrait|vertical|v|9x16)$/.test(layout) ? 'portrait' : 'landscape',
      overlay: on(q.get('overlay')),
      privacy: q.get('privacy') == null ? true : on(q.get('privacy')),
      lang: (q.get('lang') || 'zh').toLowerCase() === 'en' ? 'en' : 'zh',
      legendEvery,
      session: session && SESSION_RE.test(session) ? session : null,
    };
  }

  /** viewer-facing tool category (mirrors core/mapper.category, plus a few named tools) @param {unknown} tool */
  function category(tool) {
    const t = String(tool || '').toLowerCase();
    const s = t.split(/[.:]/).pop() || t;
    if (s === 'todowrite') return 'todo';
    if (s === 'exitplanmode') return 'plan';
    if (s === 'askuserquestion') return 'choice';
    if (s === 'read' || s === 'view_image' || s === 'ls') return 'read';
    if (s === 'grep' || s === 'rg' || s === 'glob') return 'grep';
    if (s === 'edit' || s === 'multiedit' || s === 'notebookedit' || s === 'apply_patch') return 'edit';
    if (s === 'write') return 'write';
    if (s === 'bash' || s === 'powershell' || s === 'exec_command' || s === 'shell_command') return 'bash';
    if (s === 'agent' || s === 'task' || t.startsWith('multi_tool_use.')) return 'agent';
    if (t.startsWith('web') || t.startsWith('browser') || s === 'open' || s === 'click') return 'web';
    if (s === 'skill') return 'skill';
    return 'other';
  }

  // ── privacy ──────────────────────────────────────────────────────────────────
  /** prompt-derived boss name → a stable generic species name @param {unknown} name @param {string} lang */
  function publicBossName(name, lang) {
    if (!name) return '';
    const sp = S(lang).species;
    const h = hashStr(String(name));
    const adj = sp.adj[h % sp.adj.length], noun = sp.noun[(h >>> 8) % sp.noun.length];
    return lang === 'en' ? `${adj} ${noun}` : `${adj}${noun}`;
  }
  /** cwd-derived minion label ("myproj·小兵 2") → "小怪 2" @param {unknown} label @param {string} lang */
  function minionAlias(label, lang) {
    const s = String(label || '');
    const m = /(\d+)\s*$/.exec(s);
    const n = m ? Number(m[1]) : (hashStr(s) % 90) + 10;
    return fmt(S(lang).minion, { n });
  }
  /** strip anything path-like from a game text @param {unknown} t */
  function stripPaths(t) { return String(t || '').replace(/[^\s"'`]*[\\/][^\s"'`]*/g, '…'); }
  /** rank letter from a turn_end card ("Rank S" / "评级 S") @param {unknown} text */
  function rankOf(text) {
    const m = /(?:rank|评级)\s*[:：]?\s*([SABCDEF][+]?)/i.exec(String(text || ''));
    return m ? m[1].toUpperCase() : '';
  }
  /** a safe replacement `text` for an event, built only from structured fields */
  function safeText(/** @type {any} */ d, /** @type {string} */ lang) {
    switch (d.kind) {
      case 'cast': return `[${String(d.tool || '?').slice(0, 32)}]`;
      case 'resolve':
        if (d.hit) return '✗';
        if (d.kill) return '💀';
        return typeof d.dmg === 'number' && d.dmg > 0 ? `-${d.dmg}${d.combo > 1 ? ` ×${d.combo}` : ''}` : '';
      case 'encounter': return `⚡ ${d.bossName || ''}`;
      case 'boss_down': return `⚡⚡⚡ ${d.boss || ''} ⚡⚡⚡`;
      case 'boss_broken': return '☠';
      case 'turn_end': { const r = rankOf(d.text); return r ? (lang === 'en' ? `🏆 Turn over — Rank ${r}` : `🏆 回合结束 — 评级 ${r}`) : '🏆'; }
      case 'minion_down': return '✄';
      default: return '';
    }
  }

  /** Scrubber with memory, so choice labels map consistently between choice_open and choice_made. */
  function createScrubber(/** @type {string} */ lang) {
    /** @type {Map<string, string>} */
    const optMap = new Map();
    const L = S(lang);
    /** @param {any} d */
    function event(d) {
      if (!d || typeof d !== 'object') return d;
      const o = Object.assign({}, d);
      if (o.kind === 'cast' && TEST_CMD.test(String(o.text || ''))) o._test = true;
      if (o.bossName) o.bossName = publicBossName(o.bossName, lang);
      if (typeof o.boss === 'string' && o.boss) o.boss = publicBossName(o.boss, lang);
      if (typeof o.minion === 'string' && o.minion) o.minion = minionAlias(o.minion, lang);
      if ('text' in o) o.text = KEEP_TEXT.has(o.kind) ? stripPaths(o.text).slice(0, 80) : safeText(Object.assign({}, o, { text: d.text }), lang);
      if ('plan' in o) o.plan = L.planHidden;
      if (Array.isArray(o.questions)) {
        optMap.clear();
        o.questions = o.questions.map((/** @type {any} */ q) => ({
          q: L.question,
          opts: (q && Array.isArray(q.opts) ? q.opts : []).map((/** @type {unknown} */ opt, /** @type {number} */ i) => {
            const alias = fmt(L.option, { n: i + 1 });
            optMap.set(String(opt), alias);
            return alias;
          }),
        }));
      }
      if (Array.isArray(o.chosen)) o.chosen = o.chosen.map((/** @type {unknown} */ c) => optMap.get(String(c)) || fmt(L.option, { n: '?' }));
      return o;
    }
    /** @param {any} data */
    function state(data) {
      if (!data || typeof data !== 'object') return data;
      const out = Object.assign({}, data);
      if (data.snapshot && typeof data.snapshot === 'object') {
        const s = Object.assign({}, data.snapshot);
        delete s.cwd; delete s.lastText; delete s.transcript; delete s.project;
        if (s.boss && typeof s.boss === 'object') s.boss = Object.assign({}, s.boss, { name: publicBossName(s.boss.name, lang) });
        if (Array.isArray(s.todos)) {
          s.todos = s.todos.map((/** @type {any} */ t, /** @type {number} */ i) => {
            const label = minionAlias(t && t.label != null ? t.label : String(i + 1), lang);
            return Object.assign({}, t, { content: label, label, activeForm: t && t.activeForm ? label : '' });
          });
        }
        out.snapshot = s;
      }
      if (data.usage && typeof data.usage === 'object') {
        const u = Object.assign({}, data.usage);
        delete u.cost;
        out.usage = u;
      }
      return out;
    }
    return { event, state };
  }

  // ── captions & banners (pure) ────────────────────────────────────────────────
  /**
   * What is happening right now, in plain words. prio: 0 idle · 1 routine · 2 hit ·
   * 3 kill/error · 4 boss-level; `hold` = ms a caption is protected from lower prio.
   * @param {any} d @param {{ combo?: number }} ctx @param {string} lang
   * @returns {{ text: string, extra?: string, tone: string, prio: number, hold: number } | null}
   */
  function captionFor(d, ctx, lang) {
    if (!d || !d.kind) return null;
    const L = S(lang);
    const combo = typeof d.combo === 'number' ? d.combo : (ctx && ctx.combo) || 0;
    const comboTxt = combo >= 2 ? fmt(L.comboX, { n: combo }) : '';
    switch (d.kind) {
      case 'cast': {
        let cat = category(d.tool);
        if (cat === 'bash' && (d._test || TEST_CMD.test(String(d.text || '')))) cat = 'test';
        return { text: /** @type {any} */ (L.cast)[cat] || L.cast.other, extra: comboTxt, tone: 'info', prio: 1, hold: 0 };
      }
      case 'resolve':
        if (d.hit) return { text: L.backfire, tone: 'bad', prio: 3, hold: 2200 };
        if (d.kill) return { text: L.kill, tone: 'good', prio: 3, hold: 2600 };
        if (typeof d.dmg === 'number' && d.dmg > 0) {
          return { text: fmt(combo >= 10 ? L.crit : L.hit, { dmg: d.dmg }), extra: comboTxt, tone: combo >= 10 ? 'gold' : 'info', prio: 2, hold: 900 };
        }
        return null;
      case 'minion_down':
        return { text: d.count > 1 ? fmt(L.minionDownN, { n: d.count }) : L.minionDown, tone: 'good', prio: 3, hold: 2600 };
      case 'encounter': return { text: fmt(L.encounter, { name: d.bossName || '???' }), tone: 'bad', prio: 4, hold: 3500 };
      case 'boss_broken': return { text: L.broken, tone: 'bad', prio: 4, hold: 2600 };
      case 'boss_down': return { text: L.bossDown, tone: 'gold', prio: 4, hold: 4500 };
      case 'turn_end': { const r = rankOf(d.text); return { text: r ? fmt(L.turnEnd, { rank: r }) : L.turnEndPlain, tone: 'gold', prio: 3, hold: 2600 }; }
      case 'plan_scroll': return { text: L.plan, tone: 'info', prio: 3, hold: 2500 };
      case 'plan_approved': return { text: L.planOk, tone: 'good', prio: 3, hold: 2200 };
      case 'choice_open': return { text: L.choice, tone: 'info', prio: 3, hold: 3000 };
      case 'choice_made': return { text: L.choiceMade, tone: 'good', prio: 3, hold: 2000 };
      case 'potion': return { text: L.potion, tone: 'good', prio: 3, hold: 2500 };
      case 'summon_back': return { text: L.summonBack, tone: 'good', prio: 2, hold: 1800 };
      case 'loot_drop': return { text: fmt(L.loot, { xp: d.xp || 0 }), tone: 'gold', prio: 3, hold: 2200 };
      case 'egg_drop': return { text: L.egg, tone: 'gold', prio: 3, hold: 2200 };
      case 'badge_unlocked': return { text: L.badge, tone: 'gold', prio: 3, hold: 2400 };
      case 'quest_done': return { text: L.quest, tone: 'gold', prio: 3, hold: 2400 };
      case 'level_up': return { text: L.level, tone: 'gold', prio: 4, hold: 3000 };
      case 'prestige': return { text: L.prestige, tone: 'gold', prio: 4, hold: 3500 };
      case 'ultimate': return { text: L.ultimate, tone: 'gold', prio: 4, hold: 2500 };
      case 'chest_open': return { text: L.chest, tone: 'gold', prio: 4, hold: 3000 };
      default: return null;
    }
  }

  /** Full-width banner for the big moments only. @param {any} d @param {string} lang */
  function bannerFor(d, lang) {
    if (!d || !d.kind) return null;
    const B = S(lang).bn;
    switch (d.kind) {
      case 'boss_down': return { main: B.bossDown, sub: d.xp ? fmt(B.xp, { xp: d.xp }) : (d.boss || ''), tone: 'gold', ms: 3600 };
      case 'level_up': { const m = /Lv\.?\s*(\d+)/i.exec(String(d.text || '')); return { main: B.levelUp, sub: m ? fmt(B.lv, { n: m[1] }) : '', tone: 'blue', ms: 3200 }; }
      case 'chest_open': {
        const tier = d.chestTier === 'jackpot' || d.chestTier === 'gold' ? d.chestTier : 'silver';
        return { main: B.chest, sub: /** @type {any} */ (B)[tier], tone: tier === 'silver' ? 'steel' : 'gold', ms: tier === 'jackpot' ? 4200 : 3000 };
      }
      case 'prestige': return { main: B.prestige, sub: B.prestigeSub, tone: 'gold', ms: 4000 };
      case 'ultimate': return { main: B.ultimate, sub: B.ultimateSub, tone: 'red', ms: 2600 };
      default: return null;
    }
  }

  /** @param {unknown} n @param {string} lang */
  function fmtNum(n, lang) {
    const v = Math.max(0, Math.round(Number(n) || 0));
    if (v >= 10000) return lang === 'en' ? `${(v / 1000).toFixed(v >= 100000 ? 0 : 1)}k` : `${(v / 10000).toFixed(v >= 100000 ? 0 : 1)}万`;
    return v.toLocaleString('en-US');
  }
  /** @param {unknown} ms */
  function fmtTime(ms) {
    const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const p2 = (/** @type {number} */ x) => String(x).padStart(2, '0');
    return h > 0 ? `${h}:${p2(m)}:${p2(sec)}` : `${m}:${p2(sec)}`;
  }

  // ── pixel icons for the legend (same art as the arena sprites) ───────────────
  const ICONS = {
    knight: { pal: ['', '#7fa8c0', '#f0b541', '#e8e0d0', '#2e3547'], px: [
      '000222220000', '002333332000', '002313132000', '002333332000', '022222222200', '011211121100', '012222222100',
      '012122212100', '022122212200', '001122211000', '001144411000', '001444441000', '021400041200', '022000002200'] },
    boss: { pal: ['', '#7fa8c0', '#3c5468', '#e8e0d0'], px: [
      '0001111111111000', '0011111111111100', '0112112112112110', '0112212212212210', '1111111111111111', '1111111111111111',
      '1121111111111211', '1111111111111111', '0111311111131110', '0111333333331110', '0011111111111100', '0011111111111100',
      '0001111111111000', '0000111111110000'] },
    minion: { pal: ['', '#6abe30', '#2e5a14', '#e8e0d0'], px: [
      '0001111000', '0011111100', '0111111110', '1112112111', '1113113111', '1111111111', '1111111111', '0111111110'] },
    hp: { pal: ['', '#6b5a2e', '#e8433a', '#0b0d12', '#ffb3a8'], px: [
      '1111111111111111', '1444444444333331', '1222222222333331', '1222222222333331', '1111111111111111'] },
  };
  /** @param {string} name */
  function iconCanvas(name) {
    const ic = /** @type {any} */ (ICONS)[name] || ICONS.hp;
    const c = document.createElement('canvas');
    c.width = ic.px[0].length; c.height = ic.px.length;
    c.className = 'st-pix st-pix-' + name;
    const g = c.getContext('2d');
    if (g) ic.px.forEach((/** @type {string} */ row, /** @type {number} */ y) => { for (let x = 0; x < row.length; x++) { const k = Number(row[x]); if (k) { g.fillStyle = ic.pal[k]; g.fillRect(x, y, 1, 1); } } });
    return c;
  }

  // ── network shims (stream mode only): scrub + inject ─────────────────────────
  /** @type {any[]} */
  const streams = [];
  /** @param {any} win @param {{ privacy: boolean, lang: string }} opts @param {{ event: Function, state: Function }} scrub */
  function installShims(win, opts, scrub) {
    const nativeFetch = win.fetch && win.fetch.bind(win);
    if (nativeFetch) {
      win.fetch = async function (/** @type {any} */ input, /** @type {any} */ init) {
        const res = await nativeFetch(input, init);
        try {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          if (new URL(url, win.location.href).pathname !== '/state' || !res.ok) return res;
          let data = await res.clone().json();
          if (opts.privacy) data = scrub.state(data);
          if (data && typeof data === 'object') data.lang = opts.lang; // the stream speaks its own language (no localStorage pin)
          return new Response(JSON.stringify(data), { status: res.status, headers: { 'Content-Type': 'application/json' } });
        } catch (e) { return res; }
      };
    }
    const NativeES = win.EventSource;
    if (!NativeES) return;
    /** @param {Function} fn */
    const wrap = (fn) => function (/** @type {any} */ ev) {
      let data = ev && ev.data;
      if (opts.privacy) { try { data = JSON.stringify(scrub.event(JSON.parse(data))); } catch (e) { return; } }
      fn.call(this, { data, type: ev && ev.type, lastEventId: ev && ev.lastEventId });
    };
    function StreamES(/** @type {string} */ url, /** @type {any} */ cfg) {
      const es = new NativeES(url, cfg);
      /** @type {Function | null} */
      let onmsg = null;
      const add = es.addEventListener.bind(es);
      Object.defineProperty(es, 'onmessage', { configurable: true, get: () => onmsg, set: (fn) => { onmsg = typeof fn === 'function' ? fn : null; } });
      add('message', (/** @type {any} */ ev) => { if (onmsg) wrap(onmsg).call(es, ev); });
      es.addEventListener = (/** @type {string} */ type, /** @type {any} */ fn, /** @type {any} */ o) => add(type, type === 'message' && typeof fn === 'function' ? wrap(fn) : fn, o);
      es._streamInject = (/** @type {string} */ data) => { if (onmsg) wrap(onmsg).call(es, { data, type: 'message' }); }; // scrubbed like real events
      streams.push(es);
      add('error', () => { if (es.readyState === 2) { const i = streams.indexOf(es); if (i >= 0) streams.splice(i, 1); } });
      return es;
    }
    StreamES.prototype = NativeES.prototype;
    StreamES.CONNECTING = 0; StreamES.OPEN = 1; StreamES.CLOSED = 2;
    win.EventSource = StreamES;
  }

  // ── DOM layer ────────────────────────────────────────────────────────────────
  /** @type {any} */
  let ui = null;

  function boot() {
    const opts = parseOpts(location.search);
    if (!opts.stream || ui) return;
    const L = S(opts.lang);
    const scrub = createScrubber(opts.lang);
    installShims(window, opts, scrub);

    const body = document.body;
    const mode = opts.overlay ? 'overlay' : opts.layout;
    body.classList.add('stream', 'stream-' + mode);
    if (opts.privacy) body.classList.add('stream-privacy');
    document.documentElement.classList.add('slime-stream', 'slime-stream-' + mode); // html too: OBS needs a transparent root
    const link = document.createElement('link');
    link.rel = 'stylesheet'; link.href = '/stream.css';
    document.head.appendChild(link);

    /** @param {string} tag @param {string} cls @param {Element | null} parent @param {string} [text] */
    const el = (tag, cls, parent, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      if (parent) parent.appendChild(e);
      return e;
    };
    const root = el('div', '', body); root.id = 'st-root';
    root.setAttribute('aria-live', 'polite');
    el('div', 'st-header', root, L.header);
    const top = el('div', 'st-top', root);
    const bossLine = el('div', 'st-bossline', top);
    el('span', 'st-tag', bossLine, L.bossTag);
    const nameEl = el('span', 'st-boss-name', bossLine, L.noBoss);
    const pctEl = el('span', 'st-hp-pct', bossLine, '');
    const bar = el('div', 'st-hp', top);
    const ghost = el('div', 'st-hp-ghost', bar);
    const fill = el('div', 'st-hp-fill', bar);
    el('div', 'st-hp-ticks', bar);

    const statsEl = el('div', 'st-stats', root);
    /** @type {Record<string, HTMLElement>} */
    const statVal = {};
    for (const [k, icon] of [['combo', '🔥'], ['dmg', '💥'], ['kills', '💀'], ['time', '⏱️']]) {
      const c = el('div', 'st-stat st-stat-' + k, statsEl);
      el('span', 'st-stat-ico', c, icon);
      statVal[k] = el('b', 'st-stat-val', c, k === 'time' ? '0:00' : '0');
      el('span', 'st-stat-lbl', c, /** @type {any} */ (L.stat)[k]);
    }

    const cap = el('div', 'st-caption tone-info', root);
    const capText = el('span', 'st-cap-text', cap, L.ready);
    const capExtra = el('span', 'st-cap-extra', cap, '');

    const ban = el('div', 'st-banner', root);
    const banMain = el('div', 'st-banner-main', ban);
    const banSub = el('div', 'st-banner-sub', ban);

    const leg = el('div', 'st-legend', root);
    el('div', 'st-legend-title', leg, L.legendTitle);
    const grid = el('div', 'st-legend-grid', leg);
    for (const [icon, term, means] of L.legend) {
      const row = el('div', 'st-legend-item', grid);
      const ic = el('span', 'st-legend-ico', row); ic.appendChild(iconCanvas(icon));
      el('b', 'st-legend-term', row, term);
      el('span', 'st-legend-eq', row, '=');
      el('span', 'st-legend-means', row, means);
    }
    const toastEl = el('div', 'st-toast', root, opts.privacy ? L.privacyOn : '');
    try { document.title = L.doc; } catch (e) { /* ignore */ }

    // ── state ──────────────────────────────────────────────────────────────────
    const st = { sid: /** @type {unknown} */ (undefined), combo: 0, dmg: 0, kills: 0, durationMs: 0, durAt: Date.now(), timeShown: 0, hp: /** @type {number | null} */ (null),
      broken: false, down: false, bossEventAt: 0, boss: '', inTurn: false, lastEventAt: 0 };
    /** @type {any} */
    let cur = null;
    /** @type {any} */
    let pending = null;
    /** @type {any[]} */
    const banQ = [];
    let banUntil = 0;
    let legendUntil = 0;
    const CALM = () => body.classList.contains('calm');

    /** @param {HTMLElement} node @param {string} v @param {boolean} [pop] */
    function setVal(node, v, pop = true) {
      if (node.textContent === v) return;
      const grew = parseFloat(v.replace(/[^\d.]/g, '')) > parseFloat(String(node.textContent).replace(/[^\d.]/g, ''));
      node.textContent = v;
      if (pop && grew && !CALM()) { node.classList.remove('pop'); void node.offsetWidth; node.classList.add('pop'); }
    }
    function renderStats() {
      setVal(statVal.combo, `×${st.combo}`);
      setVal(statVal.dmg, fmtNum(st.dmg, opts.lang));
      setVal(statVal.kills, String(st.kills));
      // the session clock ticks locally between polls (capped at +90 s without news) and never runs backwards
      st.timeShown = Math.max(st.timeShown, st.durationMs + Math.min(Date.now() - st.durAt, 90000));
      setVal(statVal.time, fmtTime(st.timeShown), false); // no pop: a clock that bounces every second is noise
    }
    function renderBoss() {
      nameEl.textContent = st.boss || L.noBoss;
      if (st.hp == null) { pctEl.textContent = ''; fill.style.width = ghost.style.width = '0%'; bar.classList.add('empty'); return; }
      bar.classList.remove('empty');
      const p = st.down ? 0 : Math.max(0, Math.min(100, Math.round(st.hp)));
      const w = p + '%';
      if (parseFloat(fill.style.width || '0') < p) ghost.style.transition = 'none';
      fill.style.width = w;
      ghost.style.width = w;
      void ghost.offsetWidth; ghost.style.transition = '';
      pctEl.textContent = st.down ? L.downPct : st.broken || p === 0 ? L.brokenPct : `${p}%`;
      top.classList.toggle('down', st.down);
      top.classList.toggle('broken', !st.down && (st.broken || p === 0));
      top.classList.toggle('low', !st.down && p > 0 && p <= 25);
    }
    /** @param {any} c */
    function showCaption(c) {
      const now = Date.now();
      if (cur && now < cur.until && c.prio < cur.prio) { pending = c; return; }
      cur = Object.assign({}, c, { until: now + (c.hold || 0) });
      pending = null;
      const text = c.text || '';
      if (capText.textContent !== text) {
        capText.textContent = text;
        if (!CALM()) { cap.classList.remove('swap'); void cap.offsetWidth; cap.classList.add('swap'); }
      }
      capExtra.textContent = c.extra || '';
      cap.classList.toggle('has-extra', !!c.extra);
      cap.className = cap.className.replace(/\btone-\w+/g, '').trim() + ' tone-' + (c.tone || 'info');
    }
    /** @param {any} b */
    function queueBanner(b) {
      if (banQ.length >= 4) banQ.shift();
      banQ.push(b);
    }
    function pumpBanner() {
      const now = Date.now();
      if (now < banUntil) return;
      if (ban.classList.contains('show')) { ban.classList.remove('show'); ban.classList.add('hide'); banUntil = now + 450; return; }
      const b = banQ.shift();
      if (!b) { ban.classList.remove('hide'); return; }
      hideLegend();
      banMain.textContent = b.main;
      banSub.textContent = b.sub || '';
      ban.className = 'st-banner tone-' + b.tone;
      void ban.offsetWidth;
      ban.classList.add('show');
      banUntil = now + b.ms;
    }
    function hideLegend() { leg.classList.remove('show'); legendUntil = 0; }
    function maybeLegend() {
      if (!opts.legendEvery) return;
      const now = Date.now();
      if (legendUntil && now > legendUntil) hideLegend();
      const due = (now - bootAt) > 4000 && (now - lastLegend) > opts.legendEvery * 1000;
      if (due && !legendUntil && now > banUntil && !ban.classList.contains('show')) {
        leg.classList.add('show'); legendUntil = now + 6000; lastLegend = now;
      }
    }
    const bootAt = Date.now();
    let lastLegend = bootAt - (opts.legendEvery ? opts.legendEvery * 1000 : 0) + 4000;

    /** one event from the arena feed (already scrubbed when privacy is on) @param {any} d */
    function onEvent(d) {
      if (!d || !d.kind) return;
      st.lastEventAt = Date.now();
      if (d.kind === 'resolve' && typeof d.combo === 'number') st.combo = d.combo;
      if (d.kind === 'resolve' && d.hit) st.combo = 0;
      // same accumulation as hook-posttool, so the numbers move on the hit, not on the next poll
      if (d.kind === 'resolve' && typeof d.dmg === 'number' && d.dmg > 0) st.dmg += d.dmg;
      if (d.kind === 'resolve' && d.kill) st.kills += 1;
      if (d.kind === 'cast' || d.kind === 'resolve') st.inTurn = true;
      if (d.kind === 'turn_end') st.inTurn = false;
      if (d.kind === 'encounter' && d.bossName) { st.boss = d.bossName; st.hp = 100; st.broken = false; st.down = false; st.bossEventAt = Date.now(); }
      if (d.kind === 'boss_broken') { st.broken = true; st.hp = 0; st.bossEventAt = Date.now(); }
      if (d.kind === 'boss_down') { st.broken = false; st.hp = 0; st.down = true; st.bossEventAt = Date.now(); }
      const c = captionFor(d, st, opts.lang);
      if (c) showCaption(c);
      const b = bannerFor(d, opts.lang);
      if (b) queueBanner(b);
      renderBoss(); renderStats();
    }
    /** @param {any} data */
    function onState(data) {
      if (!data) return;
      const s = data.snapshot;
      if (s) {
        const fresh = s.sessionId !== st.sid; // new session → its counters (and clock) start over
        st.sid = s.sessionId;
        if (fresh) st.timeShown = 0;
        if (typeof s.kills === 'number') st.kills = fresh ? s.kills : Math.max(st.kills, s.kills);
        if (typeof s.dmg === 'number') st.dmg = fresh ? s.dmg : Math.max(st.dmg, s.dmg);
        if (typeof s.inTurn === 'boolean') st.inTurn = s.inTurn;
        if (!st.lastEventAt && typeof s.combo === 'number') st.combo = s.combo;
        // a poll can race the SSE feed (snapshot written after the event): fresh boss events win for 3 s
        const eventFresh = Date.now() - st.bossEventAt < 3000;
        if (s.boss && s.boss.name && !eventFresh) {
          if (s.boss.name !== st.boss) st.down = false; // a different boss is up
          st.boss = s.boss.name;
          const pct = typeof s.boss.hpPct === 'number' ? s.boss.hpPct : s.boss.hp;
          if (typeof pct === 'number') st.hp = pct;
          st.broken = !!s.boss.broken;
        } else if (!s.boss && !eventFresh) { st.boss = ''; st.hp = null; st.broken = false; }
      }
      const u = data.usage;
      if (u && typeof u.durationMs === 'number') {
        if (u.durationMs !== st.durationMs) { st.durationMs = u.durationMs; st.durAt = Date.now(); }
      }
      if (!cur || (cur.prio === 0 && !st.lastEventAt)) { // before the first event; later idle lines come from the ticker
        showCaption({ text: st.boss ? fmt(L.fighting, { name: st.boss }) : L.ready, tone: 'info', prio: 0, hold: 0 });
      }
      renderBoss(); renderStats();
    }

    const sessQS = opts.session ? `?session=${encodeURIComponent(opts.session)}` : '';
    async function poll() {
      try { const r = await fetch('/state' + sessQS); if (r.ok) onState(await r.json()); } catch (e) { /* offline: keep last frame */ }
    }
    poll();
    setInterval(poll, 2000);
    setInterval(() => {
      const now = Date.now();
      if (pending && cur && now >= cur.until) showCaption(pending);
      else if (cur && now >= cur.until && st.lastEventAt && now - st.lastEventAt > 20000) {
        const idle = st.inTurn ? L.thinking : L.resting; // 20 s without a tool call: say so plainly
        if (cur.text !== idle) showCaption({ text: idle, tone: 'info', prio: 0, hold: 0 });
      }
      pumpBanner(); maybeLegend(); renderStats();
    }, 250);
    if (opts.privacy) { toastEl.classList.add('show'); setTimeout(() => toastEl.classList.remove('show'), 6000); }

    // events: ride the arena's own feed (frame-synced with its cutscenes); if the
    // arena never comes up (no WebGL), open our own (shimmed) stream instead
    let hooked = false;
    const hook = () => {
      const A = /** @type {any} */ (window).SlimeArena;
      if (A && typeof A.on === 'function') { A.on(onEvent); hooked = true; return; }
      if (Date.now() - bootAt > 6000) {
        try { const es = new EventSource('/events' + sessQS); es.onmessage = (/** @type {any} */ ev) => { try { onEvent(JSON.parse(ev.data)); } catch (e) { /* skip */ } }; } catch (e) { /* ignore */ }
        hooked = true; return;
      }
      setTimeout(hook, 100);
    };
    hook();

    ui = { opts, onEvent, onState, showCaption, hooked: () => hooked };
  }

  /** Feed a synthetic event through the arena's (shimmed) SSE — for setup checks + capture. @param {any} ev */
  function inject(ev) {
    const data = JSON.stringify(Object.assign({ t: Date.now() }, ev));
    if (streams.length) streams.forEach((es) => { try { es._streamInject(data); } catch (e) { /* ignore */ } });
    else if (ui) ui.onEvent(ev);
  }

  return { STR, parseOpts, category, publicBossName, minionAlias, stripPaths, rankOf, createScrubber,
    captionFor, bannerFor, fmtNum, fmtTime, boot, inject };
});
