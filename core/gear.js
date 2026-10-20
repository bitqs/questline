'use strict';
// Gear — "your plugins are your gear", for real.
// READ-ONLY scan of the local Claude Code setup (names + counts only: never env,
// args, URLs, tokens or prompt text) + a 7-day tool-usage tally from transcripts
// (regex over raw lines, counts only), mapped deterministically to RPG equipment,
// rarity, a class and 5 stats. scan() reads up to GBs of transcripts: NEVER call
// it from a hook. The /slime:gear command (scripts/gear.js) runs it and caches
// the result in SLIME_ROOT/gear.json; serve.js only reads that cache.

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { StringDecoder } = require('node:string_decoder');

const DAY = 86400000;
const CACHE_FILE = 'gear.json';

/** @typedef {{ name: string, market?: string, enabled?: boolean, hooks?: number }} PluginRec */
/** @typedef {{ name: string, src: string, life?: number }} NamedRec */
/** @typedef {{ model: string|null, plugins: PluginRec[], skills: NamedRec[], mcp: NamedRec[], agents: NamedRec[],
 *   hooks: { events: number, handlers: number }, armour: { globalMd: boolean, projectMd: number, memoryFiles: number, memoryProjects: number },
 *   pluginLife: Record<string, number> }} GearSetup */
/** @typedef {{ tools: Record<string, number>, sub: Record<string, number>, models: Record<string, number>, skills: Record<string, number>,
 *   agents: Record<string, number>, lastModel: string|null, lastModelAt: number, sessions: number, files: number, bytes: number, ms: number,
 *   days: number, partial: boolean }} GearUsage */
/** @typedef {{ slot: string, kind: string, zh: string, en: string, rarity: string, uses: number, noteZh: string, noteEn: string, real?: string, empty?: boolean, passive?: boolean }} GearItem */

/** @param {unknown} s @param {number} [max] */
function cleanName(s, max = 48) {
  return String(s == null ? '' : s).replace(/[^\w .:@+-]/g, '').trim().slice(0, max);
}
/** @param {string} p @returns {any} */
function readJsonQuiet(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
/** @param {string} p */
function listDir(p) { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } }
/** @param {string} p */
function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }

/** @param {NodeJS.ProcessEnv} [env] */
function paths(env = process.env) {
  const home = os.homedir();
  const cfg = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const claudeJson = env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(home, '.claude.json');
  return { cfg, claudeJson, projects: path.join(cfg, 'projects') };
}

/** Count hook handlers in a `hooks` object ({Event: [{matcher, hooks:[…]}]}).
 *  @param {any} h */
function countHooks(h) {
  let events = 0, handlers = 0;
  if (h && typeof h === 'object') {
    for (const arr of Object.values(h)) {
      if (!Array.isArray(arr)) continue;
      events++;
      for (const m of arr) handlers += (m && Array.isArray(m.hooks)) ? m.hooks.length : 1;
    }
  }
  return { events, handlers };
}

/** Read-only inventory of the Claude Code setup. Names only.
 *  @param {NodeJS.ProcessEnv} [env] @returns {GearSetup} */
function scanSetup(env = process.env) {
  const P = paths(env);
  const settings = readJsonQuiet(path.join(P.cfg, 'settings.json')) || {};
  const cj = readJsonQuiet(P.claudeJson) || {};
  const installed = readJsonQuiet(path.join(P.cfg, 'plugins', 'installed_plugins.json')) || {};
  const enabled = (settings.enabledPlugins && typeof settings.enabledPlugins === 'object') ? settings.enabledPlugins : {};

  /** @type {PluginRec[]} */ const plugins = [];
  /** @type {{name: string, dir: string}[]} */ const pluginDirs = [];
  for (const [id, recs] of Object.entries(installed.plugins || {})) {
    const rec = Array.isArray(recs) ? recs[0] : recs;
    const [name, market] = String(id).split('@');
    const dir = rec && typeof rec.installPath === 'string' ? rec.installPath : '';
    const hk = dir ? countHooks((readJsonQuiet(path.join(dir, 'hooks', 'hooks.json')) || {}).hooks).handlers : 0;
    plugins.push({ name: cleanName(name), market: cleanName(market || ''), enabled: enabled[id] !== false, hooks: hk });
    if (dir) pluginDirs.push({ name: cleanName(name), dir });
  }
  for (const [id, on] of Object.entries(enabled)) {
    if (!on) continue;
    const [name, market] = String(id).split('@');
    if (!plugins.some((p) => p.name === cleanName(name))) plugins.push({ name: cleanName(name), market: cleanName(market || ''), enabled: true, hooks: 0 });
  }

  /** @type {Map<string, NamedRec>} */ const skills = new Map();
  /** @param {string} n @param {string} src @param {number} [life] */
  const addSkill = (n, src, life = 0) => {
    const k = cleanName(n, 64);
    if (!k) return;
    const prev = skills.get(k);
    if (prev) { prev.life = Math.max(prev.life || 0, life); return; }
    skills.set(k, { name: k, src, life });
  };
  const skillsDir = path.join(P.cfg, 'skills');
  for (const d of listDir(skillsDir)) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue;
    if (d.name === 'synced') {
      for (const b of listDir(path.join(skillsDir, 'synced'))) {
        if (!b.isDirectory() || b.name.startsWith('.')) continue;
        for (const s of listDir(path.join(skillsDir, 'synced', b.name))) {
          if (s.isDirectory() && !s.name.startsWith('.')) addSkill('anthropic-skills:' + s.name, 'synced');
        }
      }
      continue;
    }
    addSkill(d.name, 'user');
  }
  for (const pd of pluginDirs) {
    for (const s of listDir(path.join(pd.dir, 'skills'))) if (s.isDirectory() && !s.name.startsWith('.')) addSkill(pd.name + ':' + s.name, 'plugin');
  }
  for (const [k, v] of Object.entries(cj.skillUsage || {})) addSkill(k, 'known', Number(v && v.usageCount) || 0);

  /** @type {Map<string, NamedRec>} */ const mcp = new Map();
  /** @param {string} n @param {string} src */
  const addMcp = (n, src) => { const k = cleanName(n); if (k && !mcp.has(k)) mcp.set(k, { name: k, src }); };
  for (const k of Object.keys(cj.mcpServers || {})) addMcp(k, 'user');
  for (const k of Object.keys(settings.mcpServers || {})) addMcp(k, 'user');
  for (const proj of Object.values(cj.projects || {})) for (const k of Object.keys((proj && proj.mcpServers) || {})) addMcp(k, 'local');
  for (const pd of pluginDirs) {
    const m = readJsonQuiet(path.join(pd.dir, '.mcp.json'));
    for (const k of Object.keys((m && (m.mcpServers || m)) || {})) addMcp(k, 'plugin');
  }

  /** @type {Map<string, NamedRec>} */ const agents = new Map();
  for (const f of listDir(path.join(P.cfg, 'agents'))) {
    if (f.isFile() && f.name.endsWith('.md')) { const k = cleanName(f.name.slice(0, -3)); if (k) agents.set(k, { name: k, src: 'custom' }); }
  }
  for (const pd of pluginDirs) {
    for (const f of listDir(path.join(pd.dir, 'agents'))) {
      if (f.isFile() && f.name.endsWith('.md')) { const k = cleanName(pd.name + ':' + f.name.slice(0, -3)); if (k) agents.set(k, { name: k, src: 'plugin' }); }
    }
  }

  let projectMd = 0;
  for (const p of Object.keys(cj.projects || {})) {
    if (exists(path.join(p, 'CLAUDE.md')) || exists(path.join(p, '.claude', 'CLAUDE.md'))) projectMd++;
  }
  let memoryFiles = 0, memoryProjects = 0;
  for (const d of listDir(P.projects)) {
    if (!d.isDirectory()) continue;
    const n = listDir(path.join(P.projects, d.name, 'memory')).filter((f) => f.isFile() && f.name.endsWith('.md')).length;
    if (n) { memoryProjects++; memoryFiles += n; }
  }

  /** @type {Record<string, number>} */ const pluginLife = {};
  for (const [k, v] of Object.entries(cj.pluginUsage || {})) pluginLife[cleanName(String(k).split('@')[0])] = Number(v && v.usageCount) || 0;

  return {
    model: settings.model ? cleanName(settings.model) : null,
    plugins, skills: [...skills.values()], mcp: [...mcp.values()], agents: [...agents.values()],
    hooks: countHooks(settings.hooks),
    armour: { globalMd: exists(path.join(P.cfg, 'CLAUDE.md')), projectMd, memoryFiles, memoryProjects },
    pluginLife,
  };
}

/** Stream a file line by line in 4 MB chunks (bounded memory).
 *  @param {string} file @param {(line: string) => void} fn */
function eachLine(file, fn) {
  let fd = -1;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(1 << 22);
    const dec = new StringDecoder('utf8');
    let rest = '';
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      const parts = (rest + dec.write(buf.subarray(0, n))).split('\n');
      rest = parts.pop() || '';
      for (const l of parts) fn(l);
    }
    if (rest) fn(rest);
  } catch { /* unreadable transcript: skip */ } finally { if (fd >= 0) try { fs.closeSync(fd); } catch {} }
}

const TOOL_RE = /"type":"tool_use","id":"[^"]*","name":"([^"]+)"/g;
const SKILL_RE = /"name":"Skill","input":\{"skill":"([^"]+)"/;
const AGENT_TYPE_RE = /"subagent_type":"([^"]+)"/;
const MODEL_RE = /"model":"(claude-[^"]+)"/;

/** 7-day tool-name tally from transcripts. Counts only — never keeps text.
 *  @param {NodeJS.ProcessEnv} [env] @param {{ days?: number, now?: number, budgetMs?: number }} [o] @returns {GearUsage} */
function scanUsage(env = process.env, o = {}) {
  const days = o.days || 7, now = o.now || Date.now(), budgetMs = o.budgetMs || 90000;
  const P = paths(env);
  const cutoff = now - days * DAY;
  const t0 = Date.now();
  /** @type {GearUsage} */
  const u = { tools: {}, sub: {}, models: {}, skills: {}, agents: {}, lastModel: null, lastModelAt: 0, sessions: 0, files: 0, bytes: 0, ms: 0, days, partial: false };
  /** @param {Record<string, number>} m @param {string} k */
  const inc = (m, k) => { m[k] = (m[k] || 0) + 1; };
  /** @param {string} file @param {boolean} isSub */
  const tally = (file, isSub) => {
    if (u.partial) return;
    let st;
    try { st = fs.statSync(file); } catch { return; }
    if (st.mtimeMs < cutoff) return;
    if (Date.now() - t0 > budgetMs) { u.partial = true; return; }
    u.files++; u.bytes += st.size;
    let seen = false;
    eachLine(file, (line) => {
      if (line.indexOf('"role":"assistant"') < 0) return;
      const ti = line.lastIndexOf('"timestamp":"');
      if (ti < 0) return;
      const ts = Date.parse(line.slice(ti + 13, ti + 37));
      if (!(ts >= cutoff)) return;
      seen = true;
      const mm = MODEL_RE.exec(line);
      if (mm) {
        const id = cleanName(mm[1]);
        inc(u.models, id);
        if (!isSub && ts > u.lastModelAt) { u.lastModelAt = ts; u.lastModel = id; }
      }
      TOOL_RE.lastIndex = 0;
      let m;
      while ((m = TOOL_RE.exec(line))) {
        const name = cleanName(m[1], 80);
        inc(isSub ? u.sub : u.tools, name);
        if (name === 'Skill') { const s = SKILL_RE.exec(line); if (s) inc(u.skills, cleanName(s[1], 64)); }
        if (name === 'Agent' || name === 'Task') { const a = AGENT_TYPE_RE.exec(line); inc(u.agents, a ? cleanName(a[1]) : 'general-purpose'); }
      }
    });
    if (seen && !isSub) u.sessions++;
  };
  /** subagents/ and nested workflow dirs (subagents/workflows/wf_x/agent-y.jsonl) @param {string} dir @param {number} depth */
  const walkSub = (dir, depth) => {
    for (const s of listDir(dir)) {
      if (s.isFile() && s.name.endsWith('.jsonl')) tally(path.join(dir, s.name), true);
      else if (s.isDirectory() && depth < 3) walkSub(path.join(dir, s.name), depth + 1);
    }
  };
  for (const proj of listDir(P.projects)) {
    if (!proj.isDirectory()) continue;
    const pdir = path.join(P.projects, proj.name);
    for (const f of listDir(pdir)) {
      if (f.isFile() && f.name.endsWith('.jsonl')) tally(path.join(pdir, f.name), false);
      else if (f.isDirectory()) walkSub(path.join(pdir, f.name, 'subagents'), 0);
    }
  }
  u.ms = Date.now() - t0;
  return u;
}

// ── pure mapping: setup + usage → character sheet ─────────────────────────────

const RARITY = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
/** @type {Record<string, {zh: string, en: string, pts: number, stars: string}>} */
const RAR = {
  common: { zh: '积灰', en: 'Dusty', pts: 2, stars: '·' },
  uncommon: { zh: '优秀', en: 'Uncommon', pts: 10, stars: '★' },
  rare: { zh: '稀有', en: 'Rare', pts: 25, stars: '★★' },
  epic: { zh: '史诗', en: 'Epic', pts: 50, stars: '★★★' },
  legendary: { zh: '传说', en: 'Legendary', pts: 100, stars: '★★★★' },
};
/** min uses (7 d) for uncommon / rare / epic / legendary, per slot */
const TIERS = { ring: [1, 10, 50, 200], spell: [1, 3, 8, 20], familiar: [1, 8, 30, 100], trinket: [1, 5, 20, 60],
  chest: [1, 2, 5, 10], cloak: [1, 5, 15, 40], boots: [1, 3, 8, 15] };

/** @param {number} uses @param {number[]} tiers */
function rarityOf(uses, tiers) {
  let r = 0;
  for (let i = 0; i < 4; i++) if (uses >= tiers[i]) r = i + 1;
  return RARITY[r];
}
/** @param {string} r @param {string} min */
function atLeast(r, min) { return RARITY.indexOf(r) >= RARITY.indexOf(min) ? r : min; }

/** FNV-1a — deterministic picks. @param {string} s */
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** "claude-in-chrome" → "Chrome", "fl-studio" → "FL Studio". @param {string} raw */
function pretty(raw) {
  const base = String(raw).split(':').pop() || '';
  const s = base.replace(/^(claude[-_]ai[-_]|claude[-_]in[-_]|plugin[-_][^_]+[-_]|cc[-_]plugin[-_])/i, '');
  const words = s.split(/[-_ ]+/).filter(Boolean);
  if (words.length > 1 && /^claude$/i.test(words[0])) words.shift();
  return words.map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ') || base;
}

const RING_KINDS = /** @type {[RegExp, string, string, string][]} */ ([
  [/strudel|lute|guitar|tidal/i, 'lute', 'Lute', '鲁特琴'],
  [/fl[-_ ]?studio|ableton|daw|midi|drum|beat|music|audio|sound|synth|suno|spotify/i, 'drum', 'War Drum', '战鼓'],
  [/chrome|browser|playwright|puppeteer|selenium|scrap/i, 'lens', 'Scrying Lens', '窥视镜'],
  [/mark|doc|notion|obsidian|note|wiki|confluence|word/i, 'quill', 'Quill', '羽毛笔'],
  [/git|repo/i, 'key', 'Key', '钥匙'],
  [/sql|postgres|mongo|redis|supabase|sqlite|db$/i, 'chalice', 'Chalice', '圣杯'],
  [/slack|feishu|lark|discord|mail|telegram|wechat/i, 'horn', 'Horn', '号角'],
  [/search|exa|tavily|brave|perplexity|fetch|web/i, 'compass', 'Compass', '罗盘'],
]);

const SPELL_ZH = /** @type {Record<string, string>} */ ({
  music: '作曲', 'sound-effects': '音效', docx: 'Word', pptx: '幻灯片', xlsx: '表格', pdf: 'PDF', dataviz: '图表',
  loop: '循环', schedule: '定时', 'claude-api': 'API', 'code-review': '审码', simplify: '精简', 'deep-research': '深度研究',
  docs: '文档', 'chrome-browser': '浏览器', 'claude-in-chrome': '浏览器', 'built-in-browser': '内置浏览器', morning: '晨报',
  'skill-creator': '造技能', 'escalate-max': '算力全开', 'escalate-xhigh': '算力加码', report: '战报', 'make-video': '做视频',
  'game-design': '游戏设计', compile: '编译', think: '深思', lint: '体检', 'artifact-design': '页面设计',
  'artifact-capabilities': '页面能力', init: '开局', 'security-review': '安全审查', 'computer-use': '操控电脑',
  'google-workspace': '谷歌文档', 'import-memory': '导入记忆', run: '启动', 'plugin-authoring': '写插件',
  'workflow-authoring': '写工作流', 'update-config': '改配置', 'fewer-permission-prompts': '少弹窗', 'keybindings-help': '快捷键',
});

const FAMILIARS = /** @type {[RegExp, string, string, string][]} */ ([
  [/^general-purpose$/i, 'slime', 'Utility Slime', '万能史莱姆'],
  [/explore|search|scout/i, 'bat', 'Scout Bat', '侦察蝙蝠'],
  [/plan|architect/i, 'owl', 'Strategist Owl', '谋士猫头鹰'],
  [/^fork$/i, 'wisp', 'Mirror Wisp', '分身鬼火'],
  [/^claude$/i, 'drake', 'Claude Whelp', '克劳德幼龙'],
  [/worker|low|haiku/i, 'golem', 'Worker Golem', '劳工魔像'],
  [/guide|help/i, 'owl', 'Guide Owl', '向导猫头鹰'],
]);
const CREATURES = /** @type {[string, string, string][]} */ ([['drake', 'Drake', '幼龙'], ['golem', 'Golem', '魔像'], ['wisp', 'Wisp', '鬼火'], ['bat', 'Bat', '蝙蝠']]);
const TRINKET_NOUNS = /** @type {[string, string][]} */ ([['Amulet', '护符'], ['Totem', '图腾'], ['Charm', '挂坠'], ['Sigil', '徽记']]);
const PLUGIN_ZH = /** @type {Record<string, string>} */ ({ 'compute-ladder': '算力天梯', superpowers: '超能力', 'you-should-know': '冷知识' });

const STATS = /** @type {{key: string, cls: string, zh: string, en: string, hintZh: string, hintEn: string, w: number, re: RegExp}[]} */ ([
  { key: 'str', cls: 'berserker', zh: '力量', en: 'STR', hintZh: '敲命令', hintEn: 'Bash', w: 1, re: /^(Bash|PowerShell|BashOutput|KillShell|KillBash|Monitor)$/ },
  { key: 'int', cls: 'archmage', zh: '智力', en: 'INT', hintZh: 'MCP·联网', hintEn: 'MCP·web', w: 2, re: /^(mcp__.*|WebFetch|WebSearch|Skill)$/ },
  { key: 'cha', cls: 'summoner', zh: '魅力', en: 'CHA', hintZh: '召唤 Agent', hintEn: 'Agents', w: 10, re: /^(Agent|Task|SendMessage)$/ },
  { key: 'dex', cls: 'scribe', zh: '敏捷', en: 'DEX', hintZh: '写代码', hintEn: 'Edit/Write', w: 1.5, re: /^(Edit|Write|MultiEdit|NotebookEdit)$/ },
  { key: 'per', cls: 'scout', zh: '感知', en: 'PER', hintZh: '读代码', hintEn: 'Read/Grep', w: 1, re: /^(Read|Grep|Glob|LS|NotebookRead)$/ },
]);
const CLASSES = /** @type {Record<string, {zh: string, en: string, verbZh: string, verbEn: string}>} */ ({
  summoner: { zh: '召唤师', en: 'Summoner', verbZh: '召唤 Agent', verbEn: 'agent summons' },
  archmage: { zh: '大法师', en: 'Archmage', verbZh: '施放 MCP/联网', verbEn: 'MCP & web casts' },
  berserker: { zh: '狂战士', en: 'Berserker', verbZh: '狂敲命令行', verbEn: 'shell strikes' },
  scribe: { zh: '书记官', en: 'Scribe', verbZh: '落笔改代码', verbEn: 'edits & writes' },
  scout: { zh: '斥候', en: 'Scout', verbZh: '侦察读代码', verbEn: 'reads & greps' },
  novice: { zh: '见习冒险者', en: 'Novice', verbZh: '出手', verbEn: 'actions' },
});

/** @param {string} id */
function parseModel(id) {
  const s = String(id || '').toLowerCase();
  const fam = (s.match(/opus|sonnet|haiku|fable/) || [''])[0];
  const ver = (s.match(/\d+/g) || []).filter((n) => n.length < 6).slice(0, 2).join('.');
  return { fam, ver };
}
const WEAPONS = /** @type {Record<string, [string, string, string, string]>} */ ({
  opus: ['sword', 'Opus Greatsword', '巨作大剑', 'legendary'],
  fable: ['staff', 'Fable Staff', '寓言法杖', 'legendary'],
  sonnet: ['dagger', 'Sonnet Rapier', '十四行细剑', 'epic'],
  haiku: ['dagger', 'Haiku Dagger', '俳句短刃', 'rare'],
  '': ['sword', 'Mystery Blade', '未知之刃', 'uncommon'],
});

/** Class + 5 stats from main-session tool counts.
 *  @param {Record<string, number>} tools */
function classify(tools) {
  const raw = STATS.map((s) => {
    let n = 0;
    for (const [k, v] of Object.entries(tools || {})) if (s.re.test(k)) n += v;
    return { s, n, score: n * s.w };
  });
  const max = Math.max(0, ...raw.map((r) => r.score));
  const sorted = [...raw].sort((a, b) => b.score - a.score);
  const cls = max > 0 ? sorted[0].s.cls : 'novice';
  const sub = max > 0 && sorted[1].score > 0 ? sorted[1].s.cls : null;
  const stats = raw.map((r) => ({ key: r.s.key, zh: r.s.zh, en: r.s.en, hintZh: r.s.hintZh, hintEn: r.s.hintEn, n: r.n,
    v: max > 0 ? Math.max(6, Math.round(100 * Math.sqrt(r.score / max))) : 10 }));
  const top = raw.find((r) => r.s.cls === cls);
  return { cls, sub, stats, signature: top ? top.n : 0 };
}

/** @param {GearSetup} setup @param {GearUsage} usage */
function buildSheet(setup, usage) {
  const S = setup || /** @type {GearSetup} */ ({});
  const U = usage || /** @type {GearUsage} */ ({ tools: {}, sub: {}, models: {}, skills: {}, agents: {} });
  /** @type {Record<string, number>} */
  const all = {};
  for (const m of [U.tools || {}, U.sub || {}]) for (const [k, v] of Object.entries(m)) all[k] = (all[k] || 0) + v;
  /** @type {Record<string, number>} */
  const mcpUse = {};
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith('mcp__')) continue;
    const srv = k.split('__')[1] || '';
    if (srv) mcpUse[srv] = (mcpUse[srv] || 0) + v;
  }
  /** @param {string} n */
  const norm = (n) => n.toLowerCase().replace(/[^a-z0-9]/g, '');

  // weapon: most-used model in the window (fallback: settings alias)
  const models = Object.entries(U.models || {}).sort((a, b) => b[1] - a[1]);
  const mTotal = models.reduce((a, [, v]) => a + v, 0);
  /** @type {GearItem[]} */ const weapon = [];
  const mainId = U.lastModel || (models[0] && models[0][0]) || S.model || '';
  const pushWeapon = (/** @type {string} */ id, /** @type {number} */ n) => {
    const pm = parseModel(id);
    const w = WEAPONS[pm.fam] || WEAPONS[''];
    const share = mTotal ? Math.round((100 * n) / mTotal) : 100;
    weapon.push({ slot: 'weapon', kind: w[0], en: w[1] + (pm.ver ? ' +' + pm.ver : ''), zh: w[2] + (pm.ver ? ' +' + pm.ver : ''),
      rarity: w[3], uses: n, real: id, noteZh: share + '% 的出手', noteEn: share + '% of turns' });
  };
  if (mainId) pushWeapon(mainId, (U.models || {})[mainId] || 0);
  for (const [id, n] of models) {
    if (weapon.length >= 2) break;
    if (id === mainId || !mTotal || n / mTotal < 0.05) continue;
    pushWeapon(id, n);
  }

  // armour: CLAUDE.md / memory / hooks
  const A = S.armour || { globalMd: false, projectMd: 0, memoryFiles: 0, memoryProjects: 0 };
  const hookN = ((S.hooks && S.hooks.handlers) || 0) + (S.plugins || []).reduce((a, p) => a + (p.hooks || 0), 0);
  /** @type {GearItem[]} */
  const armour = [
    A.globalMd
      ? { slot: 'armour', kind: 'helm', en: 'Helm of House Rules', zh: '家规头盔', rarity: 'rare', uses: 1, noteZh: '全局 CLAUDE.md', noteEn: 'global CLAUDE.md' }
      : { slot: 'armour', kind: 'helm', en: 'Empty: Helm', zh: '头盔 · 空槽', rarity: 'common', uses: 0, empty: true, noteZh: '没有全局 CLAUDE.md', noteEn: 'no global CLAUDE.md' },
    { slot: 'armour', kind: 'chest', en: 'Codex Plate', zh: '法典胸甲', rarity: rarityOf(A.projectMd, TIERS.chest), uses: A.projectMd,
      empty: !A.projectMd, noteZh: A.projectMd + ' 份项目规则', noteEn: A.projectMd + ' project CLAUDE.md' },
    { slot: 'armour', kind: 'cloak', en: 'Cloak of Memory', zh: '记忆斗篷', rarity: rarityOf(A.memoryFiles, TIERS.cloak), uses: A.memoryFiles,
      empty: !A.memoryFiles, noteZh: A.memoryFiles + ' 条记忆', noteEn: A.memoryFiles + ' memories' },
    { slot: 'armour', kind: 'boots', en: 'Hook Greaves', zh: '钩子战靴', rarity: rarityOf(hookN, TIERS.boots), uses: hookN,
      empty: !hookN, noteZh: hookN + ' 个钩子', noteEn: hookN + ' hooks' },
  ];

  // rings: MCP servers (configured + any seen in use)
  /** @type {Map<string, {name: string, uses: number}>} */ const rings = new Map();
  for (const m of S.mcp || []) rings.set(norm(m.name), { name: m.name, uses: 0 });
  for (const [srv, n] of Object.entries(mcpUse)) {
    const key = norm(srv);
    const hit = rings.get(key) || [...rings.entries()].find(([k]) => key.endsWith(k))?.[1];
    if (hit) hit.uses += n; else rings.set(key, { name: srv, uses: n });
  }
  const ringItems = [...rings.values()].map((r) => {
    const kind = RING_KINDS.find(([re]) => re.test(r.name));
    const p = pretty(r.name);
    return /** @type {GearItem} */ ({ slot: 'rings', kind: kind ? kind[1] : 'ring', en: p + ' ' + (kind ? kind[2] : 'Ring'),
      zh: p + ' ' + (kind ? kind[3] : '之戒'), rarity: rarityOf(r.uses, TIERS.ring), uses: r.uses, real: r.name,
      noteZh: '7 天 ' + r.uses + ' 次', noteEn: r.uses + ' calls / 7d' });
  });

  // spellbook: skills
  /** @type {Map<string, {name: string, uses: number}>} */ const spells = new Map();
  for (const s of S.skills || []) spells.set(s.name, { name: s.name, uses: 0 });
  for (const [k, n] of Object.entries(U.skills || {})) {
    const hit = spells.get(k) || [...spells.values()].find((s) => s.name.split(':').pop() === k.split(':').pop());
    if (hit) hit.uses += n; else spells.set(k, { name: k, uses: n });
  }
  const spellItems = [...spells.values()].map((s) => {
    const base = s.name.split(':').pop() || s.name;
    return /** @type {GearItem} */ ({ slot: 'spells', kind: 'scroll', en: 'Scroll of ' + pretty(base), zh: (SPELL_ZH[base] || pretty(base)) + '卷轴',
      rarity: rarityOf(s.uses, TIERS.spell), uses: s.uses, real: s.name, noteZh: '7 天 ' + s.uses + ' 次', noteEn: s.uses + ' casts / 7d' });
  });

  // familiars: agents (custom/plugin + every subagent type summoned)
  /** @type {Map<string, {name: string, uses: number}>} */ const fams = new Map();
  for (const a of S.agents || []) fams.set(a.name, { name: a.name, uses: 0 });
  for (const [k, n] of Object.entries(U.agents || {})) {
    const hit = fams.get(k) || [...fams.values()].find((f) => f.name.split(':').pop() === k.split(':').pop());
    if (hit) hit.uses += n; else fams.set(k, { name: k, uses: n });
  }
  const famItems = [...fams.values()].map((f) => {
    const base = f.name.split(':').pop() || f.name;
    const known = FAMILIARS.find(([re]) => re.test(base));
    const c = CREATURES[hash(base) % CREATURES.length];
    return /** @type {GearItem} */ ({ slot: 'familiars', kind: known ? known[1] : c[0],
      en: known ? known[2] : pretty(base) + ' ' + c[1], zh: known ? known[3] : pretty(base) + c[2],
      rarity: rarityOf(f.uses, TIERS.familiar), uses: f.uses, real: f.name, noteZh: '召唤 ' + f.uses + ' 次', noteEn: f.uses + ' summons' });
  });

  // trinkets: plugins
  const trinketItems = (S.plugins || []).filter((p) => p.enabled !== false).map((p) => {
    const pre = p.name + ':';
    let uses = 0;
    for (const [k, v] of Object.entries(U.skills || {})) if (k.startsWith(pre)) uses += v;
    for (const [k, v] of Object.entries(U.agents || {})) if (k.startsWith(pre)) uses += v;
    for (const [k, v] of Object.entries(mcpUse)) if (k.startsWith('plugin_' + p.name)) uses += v;
    const passive = (p.hooks || 0) > 0;
    let rarity = rarityOf(uses, TIERS.trinket);
    if (passive) rarity = atLeast(rarity, 'rare');
    const isSlime = /^slime$/i.test(p.name);
    const noun = TRINKET_NOUNS[hash(p.name) % TRINKET_NOUNS.length];
    const zhBase = PLUGIN_ZH[p.name.replace(/^cc-plugin-/, '')] || pretty(p.name);
    return /** @type {GearItem} */ ({ slot: 'trinkets', kind: isSlime ? 'heart' : 'amulet',
      en: isSlime ? 'Slime Heart' : pretty(p.name) + ' ' + noun[0], zh: isSlime ? '史莱姆之心' : zhBase + noun[1],
      rarity: isSlime ? 'legendary' : rarity, uses, passive, real: p.name,
      noteZh: passive ? '被动 · 钩子常驻' : '7 天 ' + uses + ' 次', noteEn: passive ? 'passive · hooks' : uses + ' uses / 7d' });
  });

  /** @param {GearItem[]} arr */
  const byUse = (arr) => arr.sort((a, b) => RARITY.indexOf(b.rarity) - RARITY.indexOf(a.rarity) || b.uses - a.uses || a.en.localeCompare(b.en));
  const slots = [
    { slot: 'weapon', zh: '武器', en: 'Weapon', what: 'model', items: weapon },
    { slot: 'armour', zh: '护甲', en: 'Armour', what: 'CLAUDE.md · memory · hooks', items: armour },
    { slot: 'rings', zh: '戒指', en: 'Rings', what: 'MCP', items: byUse(ringItems) },
    { slot: 'spells', zh: '法术书', en: 'Spellbook', what: 'skills', items: byUse(spellItems) },
    { slot: 'familiars', zh: '使魔', en: 'Familiars', what: 'agents', items: byUse(famItems) },
    { slot: 'trinkets', zh: '饰品', en: 'Trinkets', what: 'plugins', items: byUse(trinketItems) },
  ];
  let score = 0;
  for (const s of slots) for (const it of s.items) if (!it.empty) score += RAR[it.rarity].pts;
  const c = classify(U.tools || {});
  const calls = Object.values(U.tools || {}).reduce((a, v) => a + v, 0);
  const subCalls = Object.values(U.sub || {}).reduce((a, v) => a + v, 0);
  const dust = [...ringItems, ...trinketItems].filter((i) => i.uses === 0 && !i.passive).map((i) => ({ zh: i.zh, en: i.en, slot: i.slot }));
  const cls = CLASSES[c.cls];
  const sub = c.sub ? CLASSES[c.sub] : null;
  return {
    v: 1, days: U.days || 7, sessions: U.sessions || 0, calls, subCalls, partial: !!U.partial, score,
    cls: { key: c.cls, zh: cls.zh, en: cls.en, verbZh: cls.verbZh, verbEn: cls.verbEn, n: c.signature,
      sub: sub ? { key: c.sub, zh: sub.zh, en: sub.en } : null },
    stats: c.stats, slots, dust, private: false,
  };
}

/** @typedef {ReturnType<typeof buildSheet>} GearSheet */

/** Stream-safe copy: every name derived from the user's setup becomes generic.
 *  @param {GearSheet} sheet @returns {GearSheet} */
function privatize(sheet) {
  const out = JSON.parse(JSON.stringify(sheet));
  /** @type {Record<string, [string, string]>} */
  const NOUN = { rings: ['Ring', '戒指'], spells: ['Scroll', '卷轴'], familiars: ['Familiar', '使魔'], trinkets: ['Trinket', '饰品'] };
  for (const s of out.slots) {
    const noun = NOUN[s.slot];
    s.items.forEach((/** @type {GearItem} */ it, /** @type {number} */ i) => {
      delete it.real;
      if (!noun) return;
      it.en = RAR[it.rarity].en + ' ' + noun[0] + ' #' + (i + 1);
      it.zh = RAR[it.rarity].zh + noun[1] + ' #' + (i + 1);
    });
  }
  out.dust = out.dust.map((/** @type {{slot: string}} */ d, /** @type {number} */ i) => ({ zh: '某件装备 #' + (i + 1), en: 'item #' + (i + 1), slot: d.slot }));
  out.private = true;
  return out;
}

// ── text sheet (/slime:gear) ───────────────────────────────────────────────────

const SLOT_ICON = /** @type {Record<string, string>} */ ({ weapon: '⚔', armour: '🛡', rings: '💍', spells: '📜', familiars: '🐺', trinkets: '🔮' });

/** @param {GearSheet} sh @param {'zh'|'en'} lang @param {{ maxPerSlot?: number }} [o] @returns {string} */
function renderText(sh, lang, o = {}) {
  const { t, fmt: f } = require('./locale');
  const zh = lang === 'zh';
  const max = o.maxPerSlot || 6;
  const L = [];
  /** @param {number} n */
  const fmt = (n) => Number(n || 0).toLocaleString('en-US');
  const cls = sh.cls;
  L.push(`🎒 ${t('gear.title', lang)} · ${cls.zh} ${cls.en.toUpperCase()}   ${t('gear.score', lang)} ${fmt(sh.score)}`);
  L.push('   ' + f(t('gear.summary', lang), { days: sh.days, calls: fmt(sh.calls), n: fmt(cls.n), verb: zh ? cls.verbZh : cls.verbEn })
    + ' · ' + f(t('gear.familiars', lang), { sessions: sh.sessions, n: fmt(sh.subCalls) }));
  if (cls.sub) L.push('   ' + f(t('gear.subclass', lang), { cls: zh ? cls.sub.zh : cls.sub.en }));
  const bar = (/** @type {number} */ v) => '█'.repeat(Math.round(v / 10)) + '░'.repeat(10 - Math.round(v / 10));
  for (const s of sh.stats) {
    L.push(`   ${zh ? s.zh : s.en.padEnd(3)} ${bar(s.v)} ${String(s.v).padStart(3)}  ${zh ? s.hintZh : s.hintEn} ×${fmt(s.n)}`);
  }
  L.push('');
  for (const s of sh.slots) {
    const items = s.items.slice(0, max).map((it) => {
      const tag = `〔${it.empty ? t('gear.empty', lang) : zh ? RAR[it.rarity].zh : RAR[it.rarity].en}〕`;
      return `${zh ? it.zh : it.en}${tag}${it.empty ? '' : ' ' + (zh ? it.noteZh : it.noteEn)}`;
    });
    const more = s.items.length > max ? ' … ' + f(t('gear.more', lang), { n: s.items.length - max }) : '';
    L.push(`${SLOT_ICON[s.slot] || '·'} ${zh ? s.zh : s.en} (${s.items.length}): ${items.join(' · ') || t('gear.empty', lang)}${more}`);
  }
  if (sh.dust.length) {
    L.push('');
    L.push(f(t('gear.dust', lang), { list: sh.dust.map((d) => (zh ? d.zh : d.en)).join(zh ? '、' : ', ') }));
  }
  if (sh.partial) L.push(t('gear.partial', lang));
  L.push('   ' + t('gear.tagline', lang) + ' · ' + t('gear.source', lang));
  return L.join('\n');
}

// ── arena endpoint helper (serve.js reads the cache; refresh runs out-of-process) ──

const STALE_MS = 6 * 3600 * 1000;
let lastSpawn = 0;
/** Builds the sheet from the cache. When the cache is missing/stale it spawns
 *  scripts/gear.js detached (≤1 per 5 min) so the server never blocks on the
 *  transcript scan. SLIME_GEAR_NOSCAN=1 disables the spawn (tests).
 *  @param {string} root @param {{ private?: boolean, lang?: string, now?: number }} [o] */
function forArena(root, o = {}) {
  const now = o.now || Date.now();
  const c = readCache(root);
  const stale = !c || now - c.at > STALE_MS;
  let scanning = false;
  if (stale && !process.env.SLIME_GEAR_NOSCAN && now - lastSpawn > 5 * 60 * 1000) {
    lastSpawn = now;
    try {
      require('node:child_process').spawn(process.execPath, [path.join(__dirname, '..', 'scripts', 'gear.js'), '--refresh', '--quiet'],
        { detached: true, stdio: 'ignore', windowsHide: true, env: process.env }).unref();
      scanning = true;
    } catch { /* fail-soft */ }
  }
  const lang = o.lang === 'zh' ? 'zh' : 'en';
  const { t } = require('./locale');
  /** @type {Record<string, string>} */
  const labels = {};
  for (const k of ['title', 'score', 'subclass', 'summary', 'familiars', 'empty', 'more', 'tagline', 'source', 'private',
    'privacyBtn', 'scanning', 'missing', 'close', 'dust', 'button']) labels[k] = t('gear.' + k, lang);
  if (!c) return { status: scanning ? 'scanning' : 'missing', lang, labels, rar: RAR, sheet: null };
  let sheet = buildSheet(c.setup, c.usage);
  if (o.private) sheet = privatize(sheet);
  return { status: stale ? 'stale' : 'ok', at: c.at, lang, labels, rar: RAR, sheet };
}

// ── cache (written by scripts/gear.js only) ─────────────────────────────────────

/** @param {string} root */
function cachePath(root) { return path.join(root, CACHE_FILE); }
/** @param {string} root @returns {{ at: number, setup: GearSetup, usage: GearUsage } | null} */
function readCache(root) {
  const c = readJsonQuiet(cachePath(root));
  return c && c.setup && c.usage && typeof c.at === 'number' ? c : null;
}

module.exports = { scanSetup, scanUsage, buildSheet, classify, privatize, renderText, rarityOf, parseModel, pretty, hash,
  cachePath, readCache, forArena, paths, RAR, RARITY, TIERS, STATS, CLASSES };
