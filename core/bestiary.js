/** Boss bestiary — archetype classifier + collection store.
 *
 *  Observer-only: the archetype is a pure, deterministic function of the goal
 *  text (no LLM, no randomness), it only changes how the boss LOOKS in the
 *  arena, and the collection file is display data. Nothing here can affect
 *  Claude's behaviour or combat numbers.
 *
 *  @typedef {import('./types').BossState} BossState
 *  @typedef {'hydra'|'golem'|'dragon'|'wraith'|'clockwork'|'sphinx'|'titan'|'slime'} ArchetypeId
 *  @typedef {{ firstSeen?: number; lastSeen?: number; seen?: number; kills?: number; fastestMs?: number; lastKill?: number }} SpeciesEntry
 *  @typedef {{ v: number; species: Record<string, SpeciesEntry> }} BestiaryFile
 */
const path = require('node:path');
const state = require('./state');
const { safeWrite, readJson } = require('./safe-io');

/** Display order (also the bestiary panel order). @type {ArchetypeId[]} */
const IDS = ['hydra', 'golem', 'dragon', 'wraith', 'clockwork', 'sphinx', 'titan', 'slime'];

/** Tie-break: the specific domains beat the generic "build a feature". */
const PRIORITY = ['hydra', 'titan', 'clockwork', 'golem', 'wraith', 'sphinx', 'dragon'];

/** Keyword rules: [pattern, weight]. English patterns are word-bounded (JS \b
 *  treats CJK as non-word, so "修复bug" still matches \bbug); Chinese patterns
 *  are plain substrings. Weights: 3 = unambiguous domain word, 2 = strong,
 *  1 = generic verb that should only win when nothing specific is present.
 *  @type {Record<string, Array<[RegExp, number]>>} */
const RULES = {
  hydra: [
    [/\bbugs?\b|\bbuggy\b|\bdebug/, 3],
    [/\bcrash(es|ed|ing)?\b|\bregressions?\b|\bexceptions?\b|\bstack ?traces?\b|\btraceback|\bsegfault|\bpanick?(s|ed|ing)?\b/, 3],
    [/\b(hot)?fix(es|ed|ing)?\b/, 2],
    [/\berrors?\b|\bbroken\b|\bfail(s|ed|ing|ures?)?\b|\bnot working\b|\bdoes ?n[o']?t work/, 2],
    [/报错|修复|修\s*bug|崩溃|闪退|修个\s*bug/, 3],
    [/错误|异常|故障|失败|挂了|坏了|不工作|不能用|跑不通|修一下/, 2],
  ],
  golem: [
    [/\brefactor/, 3],
    [/\brewrit(e|es|ing|ten)\b|\brestructur|\breorgani[sz]|\bdecoupl|\bmodulari[sz]|\btech(nical)? debt/, 3],
    [/\bclean ?up\b|\bcleanup|\btidy|\bsimplif(y|ies|ied|ication)|\bdedup|\brenam(e|es|ed|ing)\b|\bmigrat(e|es|ed|ing|ion)\b/, 2],
    [/重构|重写|解耦|技术债/, 3],
    [/整理|清理|拆分|简化|重命名|迁移|抽取|抽离/, 2],
  ],
  dragon: [
    [/\bfeatures?\b|\bimplement(s|ed|ing|ation)?\b/, 2],
    [/\badd(s|ed|ing)?\b|\bbuild(s|ing)?\b|\bcreat(e|es|ed|ing)\b|\bintroduc(e|es|ed|ing)\b|\bnew\b|\bsupport for\b|\bscaffold|\bprototype|\bmake (a|an|the)\b/, 1],
    [/新增|实现|新功能|开发/, 2],
    [/添加|加一个|加个|做一个|做个|写一个|写个|创建|支持|功能/, 1],
  ],
  wraith: [
    [/\bdocs?\b|\bdocument(ation|s|ing|ed)?\b|\breadme|\bchangelog|\bdocstrings?\b|\bjsdoc|\btsdoc|\bwiki\b/, 3],
    [/\bcomments?\b|\btutorials?\b|\bguides?\b|\bmanual\b|\bfaq\b/, 2],
    [/\btypos?\b/, 1],
    [/文档|注释|说明书|教程|手册|更新日志|使用说明/, 3],
    [/说明|指南|错别字/, 2],
  ],
  clockwork: [
    [/\bperf\b|\bperformance\b|\boptimi[sz](e|es|ed|ing|ation|ations)\b/, 3],
    [/\bspeed ?up\b|\bfaster\b|\bslow(er|ness|ly|s)?\b|\blatency\b|\bthroughput\b|\bbottlenecks?\b|\bmemory leaks?\b|\bprofil(e|er|ing)\b|\bbenchmarks?\b|\blaggy\b|\bfps\b/, 2],
    [/\bcach(e|es|ing)\b/, 1],
    [/性能|优化|提速|加速|卡顿|内存泄漏/, 3],
    [/太慢|很慢|变慢|延迟|耗时|基准|缓存|内存|帧率/, 2],
  ],
  sphinx: [
    [/\bresearch|\binvestigat|\bexplor(e|es|ed|ing)\b|\blook into\b|\bfind out\b|\bsurvey/, 3],
    [/\bsearch|\bcompar(e|es|ed|ing|ison)\b|\bevaluat|\banaly[sz]|\bunderstand|\bexplain|\blearn about\b|\bread up\b/, 2],
    [/\bwhy\b|\bhow (does|do|to|can|is)\b|\bwhat (is|are|does)\b/, 1],
    [/调研|研究|搜索|探索|查一下|查查|查资料|搜一下/, 3],
    [/了解|分析|对比|比较|解释|为什么|怎么回事|是什么/, 2],
    [/看看|看一下/, 1],
  ],
  titan: [
    [/\bdeploy|\breleas(e|es|ed|ing)\b|\bpublish|\bgo live\b|\blaunch(es|ed|ing)?\b|\broll ?out\b|\bship (it|this|the)\b/, 3],
    [/\bci\/cd\b|\bpipelines?\b|\bdocker|\bkubernetes|\bk8s\b|\bhelm\b|\bterraform|\bvercel|\bnetlify|\bwrangler|\bheroku|\bversion bump|\bbump (the )?version/, 2],
    [/发布|上线|部署|发版|上架/, 3],
    [/打包|构建|镜像|流水线|推送到/, 2],
  ],
};

/** @param {unknown} text @returns {string} */
function norm(text) {
  let s = String(text == null ? '' : text);
  try { s = s.normalize('NFKC'); } catch {}
  return s.toLowerCase().slice(0, 4000);
}

/** Per-archetype keyword score (+0.5 for the archetype whose keyword appears
 *  FIRST — the leading verb usually states the intent).
 *  @param {unknown} text @returns {Record<string, number>} */
function scores(text) {
  const s = norm(text);
  /** @type {Record<string, number>} */
  const out = {};
  let firstAt = Infinity; let firstId = '';
  for (const id of PRIORITY) {
    let sc = 0;
    for (const [re, w] of RULES[id]) {
      const m = re.exec(s);
      if (!m) continue;
      sc += w;
      if (m.index < firstAt) { firstAt = m.index; firstId = id; }
    }
    out[id] = sc;
  }
  if (firstId) out[firstId] += 0.5;
  return out;
}

/** Deterministic bilingual classifier: goal text → archetype id.
 *  @param {unknown} text @returns {ArchetypeId} */
function classify(text) {
  const sc = scores(text);
  let best = 'slime'; let bestScore = 0;
  for (const id of PRIORITY) {
    if (sc[id] > bestScore) { best = id; bestScore = sc[id]; } // strict > keeps PRIORITY order on ties
  }
  return /** @type {ArchetypeId} */ (bestScore >= 1 ? best : 'slime');
}

/** @param {unknown} id @returns {id is ArchetypeId} */
function valid(id) { return typeof id === 'string' && IDS.includes(/** @type {ArchetypeId} */ (id)); }

/** Bosses forged before archetypes existed carry the old type label in their
 *  name — map it so legacy fights still land in a sensible species.
 *  @type {Array<[RegExp, ArchetypeId]>} */
const LEGACY = [
  [/Glitch Slime|错虫史莱姆/, 'hydra'],
  [/Trial Slime|试炼史莱姆/, 'hydra'],
  [/Forge Slime|重构史莱姆/, 'golem'],
  [/Hydra Slime|九头史莱姆/, 'dragon'],
  [/Scroll Slime|文档史莱姆/, 'wraith'],
];
/** @param {unknown} name @returns {ArchetypeId} */
function legacyFromName(name) {
  const s = String(name || '');
  const hit = LEGACY.find(([re]) => re.test(s));
  return hit ? hit[1] : 'slime';
}

/** @param {{ archetype?: unknown; name?: unknown } | null | undefined} b @returns {ArchetypeId} */
function archetypeOf(b) {
  if (!b) return 'slime';
  return valid(b.archetype) ? b.archetype : legacyFromName(b.name);
}

// ── collection store: SLIME_ROOT/bestiary.json (hook-written, display-only) ──

function file() { return path.join(state.ROOT, 'bestiary.json'); }

/** @param {unknown} n @returns {number | undefined} */
function num(n) { return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined; }

/** Tolerant read: unknown species and garbage fields are dropped.
 *  @returns {BestiaryFile} */
function read() {
  const raw = /** @type {{ species?: Record<string, Record<string, unknown>> } | null} */ (readJson(file(), null));
  /** @type {BestiaryFile} */
  const out = { v: 1, species: {} };
  const sp = raw && typeof raw === 'object' && raw.species && typeof raw.species === 'object' ? raw.species : {};
  for (const id of IDS) {
    const e = sp[id];
    if (!e || typeof e !== 'object') continue;
    /** @type {SpeciesEntry} */
    const clean = {};
    for (const k of /** @type {Array<keyof SpeciesEntry>} */ (['firstSeen', 'lastSeen', 'seen', 'kills', 'fastestMs', 'lastKill'])) {
      const v = num(e[k]);
      if (v !== undefined) clean[k] = v;
    }
    out.species[id] = clean;
  }
  return out;
}

/** @param {BestiaryFile} d @returns {boolean} */
function write(d) {
  state.ensureDirs();
  return safeWrite(file(), JSON.stringify(d));
}

/** @param {BestiaryFile} d @param {ArchetypeId} id @returns {SpeciesEntry} */
function entry(d, id) { return (d.species[id] = d.species[id] || {}); }

/** A boss of this species just appeared. @param {unknown} id @param {number} [now] @returns {boolean} */
function markSeen(id, now = Date.now()) {
  if (!valid(id)) return false;
  const d = read();
  const e = entry(d, id);
  if (!e.firstSeen) e.firstSeen = now;
  e.lastSeen = now;
  e.seen = (e.seen || 0) + 1;
  return write(d);
}

/** A boss of this species was confirmed killed after `durMs` alive.
 *  @param {unknown} id @param {number} durMs @param {number} [now] @returns {boolean} */
function recordKill(id, durMs, now = Date.now()) {
  if (!valid(id)) return false;
  const d = read();
  const e = entry(d, id);
  const dur = num(durMs);
  if (!e.firstSeen) e.firstSeen = dur !== undefined ? now - dur : now; // legacy boss never marked seen
  e.kills = (e.kills || 0) + 1;
  if (dur !== undefined && dur > 0 && (!e.fastestMs || dur < e.fastestMs)) e.fastestMs = dur;
  e.lastKill = now;
  return write(d);
}

/** Give a boss its species once, at spawn: keep an existing one, else inherit
 *  the turn's archetype (mid-turn respawns), else classify the goal text.
 *  Records the sighting. Mutates `b`; caller saves it.
 *  @param {BossState} b @param {unknown} text @param {unknown} [inherit] @returns {ArchetypeId} */
function tagBoss(b, text, inherit) {
  if (valid(b.archetype)) return b.archetype;
  const id = valid(inherit) ? inherit : (text ? classify(text) : legacyFromName(b.name));
  b.archetype = id;
  try { markSeen(id); } catch {}
  return id;
}

/** Collection summary for the arena panel and `/slime:bestiary`.
 *  @returns {{ total: number; discovered: number; kills: number; species: Array<SpeciesEntry & { id: ArchetypeId; found: boolean }> }} */
function summary() {
  const d = read();
  const species = IDS.map((id) => {
    const e = d.species[id] || {};
    return { id, found: Boolean(e.firstSeen || e.seen || e.kills), ...e };
  });
  return {
    total: IDS.length,
    discovered: species.filter((s) => s.found).length,
    kills: species.reduce((n, s) => n + (s.kills || 0), 0),
    species,
  };
}

// ── test signal (Hydra heads): did this Bash call run tests, and did they pass? ──

const TEST_CMD = /\b(test|tests|spec|pytest|jest|vitest|mocha|tape|ava|rspec|phpunit|ctest|tox|unittest|--test)\b/i;
// Failures that still exit 0 (e.g. `npm test 2>&1 | tail`) are caught from the
// runner's own summary line. Case-sensitive FAIL = jest/go/pytest/cargo banners.
const FAIL_RES = [
  /\b[1-9]\d*\s+(failed|failing|failures?)\b/i,
  /\b[1-9]\d*\s+errors?\b/i,
  /^#\s*fail\s+[1-9]/im,
  /^not ok \d+/m,
  /\bFAIL(ED)?\b/,
];

/** @param {unknown} r @returns {string} */
function outputText(r) {
  if (typeof r === 'string') return r.slice(-6000);
  if (!r || typeof r !== 'object') return '';
  const o = /** @type {Record<string, unknown>} */ (r);
  /** @type {string[]} */
  const parts = [];
  for (const k of ['stdout', 'stderr', 'output', 'result']) if (typeof o[k] === 'string') parts.push(/** @type {string} */ (o[k]));
  if (Array.isArray(o.content)) {
    for (const c of o.content) {
      if (typeof c === 'string') parts.push(c);
      else if (c && typeof c === 'object' && typeof (/** @type {{ text?: unknown }} */ (c)).text === 'string') parts.push(String((/** @type {{ text: string }} */ (c)).text));
    }
  }
  return parts.join('\n').slice(-6000);
}

/** 'pass' | 'fail' for a test-runner Bash call, null for anything else.
 *  Display-only (feeds the Hydra's heads); never changes combat.
 *  @param {{ tool_name?: unknown; tool_input?: unknown; tool_response?: unknown } | null | undefined} p
 *  @returns {'pass' | 'fail' | null} */
function testSignal(p) {
  if (!p || typeof p !== 'object') return null;
  if (require('./mapper').category(String(p.tool_name || '')) !== 'bash') return null;
  const inp = p.tool_input;
  const cmd = typeof inp === 'string' ? inp
    : inp && typeof inp === 'object' ? String((/** @type {Record<string, unknown>} */ (inp)).command || (/** @type {Record<string, unknown>} */ (inp)).cmd || '') : '';
  if (!TEST_CMD.test(cmd)) return null;
  const r = p.tool_response;
  if (r && typeof r === 'object') {
    const o = /** @type {Record<string, unknown>} */ (r);
    if (o.is_error === true || o.interrupted === true) return 'fail';
    for (const k of ['exitCode', 'exit_code', 'returnCode', 'code']) {
      if (typeof o[k] === 'number' && o[k] !== 0) return 'fail';
    }
  }
  const out = outputText(r);
  return FAIL_RES.some((re) => re.test(out)) ? 'fail' : 'pass';
}

module.exports = {
  IDS, RULES, classify, scores, valid, legacyFromName, archetypeOf,
  read, markSeen, recordKill, tagBoss, summary, testSignal, file,
};
