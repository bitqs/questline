// @ts-check
/* Raid Mode engine — pure and zero-dep, UMD.
   Node: require('../core/raid')   Browser: window.SlimeRaidCore (served at /raid-core.js)

   Every Claude Code subagent is a party member; the session goal is a flex raid
   boss whose max HP grows with the party. No fs, no DOM, no clock: callers feed
   SlimeEvents in and get a list of effects back for the renderer. */

// @ts-ignore — UMD wrapper: `self` is a valid browser global; tsc doesn't know it without DOM lib
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else /** @type {any} */ (root).SlimeRaidCore = factory();
// @ts-ignore
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** @typedef {'ranger'|'mage'|'knight'|'beast'} RaidClass */
  /** @typedef {'fight'|'camp'|'fallen'} RaidStatus */
  /** @typedef {{ icon: string, zh: string, en: string, zhNoun: string, enNoun: string, dmg: number }} ActDef */
  /** @typedef {{ edit: number, cmd: number, read: number, web: number, other: number }} Tally */
  /**
   * @typedef {{ id: string, idx: number, type: string, cls: RaidClass, name: string, role: string,
   *   status: RaidStatus, act: string, tgt: string, dmg: number, hits: number, misses: number,
   *   tally: Tally, joinedAt: number, endedAt: number, lastAt: number }} Member
   */
  /** @typedef {{ edits: number, cmds: number, reads: number, dmg: number }} Loot */
  /**
   * @typedef {{ type: 'join'|'act'|'hit'|'miss'|'camp'|'fall'|'rejoin'|'phase'|'kill'|'wipe',
   *   m?: Member, dmg?: number, act?: string, phase?: number, loot?: Loot }} RaidFx
   */
  /**
   * @typedef {{ hpPerMember: number, fixedMaxHp: number,
   *   boss: { name: string, hp: number, maxHp: number, phase: number, dead: boolean },
   *   members: Member[], byId: Record<string, Member>, pending: Array<{ type: string, name: string }>,
   *   names: Record<string, string>, dmg: number, hits: number, wiped: boolean }} Raid
   */

  /** Class per agent type: Explore = ranger, Plan = mage, general = knight, custom = summoned beast. */
  const CLASSES = {
    ranger: { icon: '🏹', zh: '游侠', en: 'Ranger', color: '#4fd18b' },
    mage: { icon: '🔮', zh: '法师', en: 'Mage', color: '#a98bff' },
    knight: { icon: '🛡️', zh: '骑士', en: 'Knight', color: '#ffb547' },
    beast: { icon: '🐺', zh: '召唤兽', en: 'Beast', color: '#ff6b8b' },
  };

  /** @param {unknown} agentType @returns {RaidClass} */
  function classFor(agentType) {
    const t = String(agentType || '').trim().toLowerCase();
    if (t === 'explore') return 'ranger';
    if (t === 'plan') return 'mage';
    if (t === '' || t === 'general-purpose' || t === 'claude') return 'knight';
    return 'beast';
  }

  /** Action table: what a tool call looks like as a party member's move. @type {Record<string, ActDef>} */
  const ACTS = {
    read: { icon: '📖', zh: '阅读', en: 'Reading', zhNoun: '阅读代码', enNoun: 'Reading code', dmg: 3 },
    search: { icon: '🔍', zh: '搜索', en: 'Searching', zhNoun: '搜索代码', enNoun: 'Searching code', dmg: 3 },
    find: { icon: '🧭', zh: '查找', en: 'Finding', zhNoun: '查找文件', enNoun: 'Finding files', dmg: 2 },
    edit: { icon: '✍️', zh: '编辑', en: 'Editing', zhNoun: '编辑文件', enNoun: 'Editing a file', dmg: 10 },
    write: { icon: '📝', zh: '新建', en: 'Writing', zhNoun: '新建文件', enNoun: 'Writing a file', dmg: 12 },
    cmd: { icon: '⚡', zh: '执行', en: 'Running', zhNoun: '执行命令', enNoun: 'Running a command', dmg: 6 },
    test: { icon: '🧪', zh: '跑测试', en: 'Testing', zhNoun: '跑测试', enNoun: 'Running tests', dmg: 9 },
    commit: { icon: '📦', zh: '提交', en: 'Committing', zhNoun: '提交代码', enNoun: 'Committing', dmg: 8 },
    media: { icon: '🎬', zh: '录制', en: 'Recording', zhNoun: '录制画面', enNoun: 'Recording', dmg: 7 },
    web: { icon: '🌐', zh: '查资料', en: 'Researching', zhNoun: '查资料', enNoun: 'Researching', dmg: 5 },
    plan: { icon: '📋', zh: '排计划', en: 'Planning', zhNoun: '排计划', enNoun: 'Planning', dmg: 1 },
    skill: { icon: '📜', zh: '技能', en: 'Skill', zhNoun: '施展技能', enNoun: 'Using a skill', dmg: 4 },
    summon: { icon: '🐣', zh: '召唤', en: 'Summoning', zhNoun: '召唤帮手', enNoun: 'Summoning help', dmg: 0 },
    bag: { icon: '🎒', zh: '翻背包', en: 'Gearing up', zhNoun: '翻背包', enNoun: 'Gearing up', dmg: 1 },
    mcp: { icon: '🔌', zh: '外挂', en: 'Plugin', zhNoun: '调用外挂', enNoun: 'Plugin tool', dmg: 4 },
    done: { icon: '🏁', zh: '交差', en: 'Reporting', zhNoun: '交差', enNoun: 'Reporting back', dmg: 15 },
    other: { icon: '⚔️', zh: '出手', en: 'Acting', zhNoun: '出手', enNoun: 'Acting', dmg: 3 },
  };

  const TEST_RE = /(\bnode\s+--test\b|\bnpm\s+(run\s+)?(test|typecheck)\b|\bnpx\s+tsc\b|\bpytest\b|\bjest\b|\bvitest\b|\bmocha\b|\bgo\s+test\b|\bcargo\s+test\b)/i;
  // Strips C0/C1 controls, zero-widths and bidi overrides (state is untrusted input).
  const CTRL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g;

  /** @param {unknown} s @param {number} max @returns {string} */
  function clean(s, max) {
    let out = String(s == null ? '' : s).replace(CTRL, ' ').replace(/\s+/g, ' ').trim();
    const chars = Array.from(out);
    if (chars.length > max) out = chars.slice(0, Math.max(1, max - 1)).join('') + '…';
    return out;
  }

  /** @param {unknown} p */
  function baseName(p) {
    const parts = String(p || '').split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  }

  /** @param {unknown} input @returns {Record<string, unknown>} */
  function bag(input) { return input && typeof input === 'object' ? /** @type {Record<string, unknown>} */ (input) : {}; }

  /** First "real" command word of a shell line (skips `cd x &&`, env prefixes). @param {string} c */
  function firstWord(c) {
    for (const seg of c.split(/&&|\|\||;|\|/)) {
      const words = seg.trim().split(/\s+/).filter((w) => w && !/^[A-Z_][A-Z0-9_]*=/.test(w));
      if (!words.length || /^(cd|export|set|pushd)$/i.test(words[0])) continue;
      if (/^["']?\$/.test(words[0])) return ''; // a shell variable says nothing (and may be a path)
      if (/^(for|while|if|then|do|echo|printf|true|false|sleep|test|\[|time|env)$/i.test(words[0])) return ''; // shell plumbing
      return baseName(words[0].replace(/^["']|["']$/g, '')).replace(/\.exe$/i, '');
    }
    return '';
  }

  /** @param {unknown} tool @param {unknown} [input] @returns {string} */
  function actKey(tool, input) {
    const t = String(tool || '');
    const inp = bag(input);
    switch (t) {
      case 'Read': return 'read';
      case 'Grep': return 'search';
      case 'Glob': case 'LS': return 'find';
      case 'Edit': case 'MultiEdit': case 'NotebookEdit': return 'edit';
      case 'Write': return 'write';
      case 'WebFetch': case 'WebSearch': return 'web';
      case 'TodoWrite': return 'plan';
      case 'Skill': return 'skill';
      case 'Agent': case 'Task': return 'summon';
      case 'ToolSearch': return 'bag';
      case 'SubagentHandback': return 'done';
      case 'Bash': case 'PowerShell': {
        const c = String(inp.command || inp.cmd || '');
        if (TEST_RE.test(c)) return 'test';
        if (/\bgit\b[^|;&]*\bcommit\b/.test(c)) return 'commit';
        if (/\b(ffmpeg|shot\.mjs)\b/.test(c)) return 'media';
        const w = firstWord(c).toLowerCase();
        if (/^(cat|head|tail|less|more|sed|awk|wc|type|get-content)$/.test(w)) return 'read';
        if (/^(grep|rg|find|ls|dir|tree|select-string|get-childitem)$/.test(w)) return 'search';
        return 'cmd';
      }
      default: break;
    }
    if (t.startsWith('mcp__')) return 'mcp';
    return 'other';
  }

  /**
   * Short, privacy-light target for the action line: a file's basename, a search
   * pattern, a command's first word, a hostname — never a full path or command.
   * @param {unknown} tool @param {unknown} [input] @returns {string}
   */
  function targetFor(tool, input) {
    const inp = bag(input);
    const shell = tool === 'Bash' || tool === 'PowerShell';
    const lastArg = () => {
      const toks = String(inp.command || '').split(/&&|\|\||;|\|/)[0].trim().split(/\s+/);
      const f = baseName(String(toks[toks.length - 1] || '').replace(/^["']|["']$/g, ''));
      return /\.[A-Za-z0-9]{1,6}$/.test(f) ? f : '';
    };
    switch (actKey(tool, inp)) {
      case 'read': case 'edit': case 'write':
        return clean(shell ? lastArg() : baseName(inp.file_path || inp.notebook_path || inp.path), 22);
      case 'search': return shell ? '' : clean(inp.pattern, 16);
      case 'find': return clean(inp.pattern || baseName(inp.path), 16);
      case 'cmd': return clean(firstWord(String(inp.command || inp.cmd || '')), 14);
      case 'web': {
        try { return clean(new URL(String(inp.url)).hostname.replace(/^www\./, ''), 22); } catch { return clean(inp.query, 16); }
      }
      case 'skill': return clean(inp.skill, 18);
      case 'mcp': return clean(String(tool).split('__')[1] || '', 14);
      default: return '';
    }
  }

  /**
   * Name tag from an agent's short description ("sec: security audit" → sec / security audit).
   * Descriptions are labels the orchestrator wrote — never the agent's prompt.
   * @param {unknown} desc @returns {{ name: string, role: string }}
   */
  function nameTag(desc) {
    const d = clean(desc, 64);
    if (!d) return { name: '', role: '' };
    const m = /^([^:：]{1,18})[:：]\s*(.+)$/.exec(d);
    if (m) return { name: clean(m[1], 12), role: clean(m[2], 26) };
    return { name: clean(d, 12), role: '' };
  }

  /**
   * Hook helper: the subagent identity carried by PreToolUse/PostToolUse/Subagent*
   * payloads (`agent_id`, `agent_type`). Null on main-thread calls or junk ids.
   * @param {unknown} p @returns {{ agent: string, agentType?: string } | null}
   */
  function agentTag(p) {
    const o = bag(p);
    if (typeof o.agent_id !== 'string' || !o.agent_id) return null;
    const id = o.agent_id.replace(/^agent-/, '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
    /** @type {{ agent: string, agentType?: string }} */
    const tag = { agent: id };
    if (typeof o.agent_type === 'string' && o.agent_type) tag.agentType = clean(o.agent_type, 40);
    return tag;
  }

  /** @param {{ hpPerMember?: number, maxHp?: number, bossName?: string }} [opts] @returns {Raid} */
  function createRaid(opts) {
    const o = opts || {};
    return {
      hpPerMember: o.hpPerMember || 400,
      fixedMaxHp: o.maxHp || 0,
      boss: { name: clean(o.bossName, 40), hp: 1, maxHp: 1, phase: 1, dead: false },
      members: [], byId: {}, pending: [], names: {}, dmg: 0, hits: 0, wiped: false,
    };
  }

  /** @param {Member} m @returns {Loot} */
  function lootOf(m) {
    return { edits: m.tally.edit, cmds: m.tally.cmd, reads: m.tally.read + m.tally.web, dmg: m.dmg };
  }

  /** @param {Raid} raid @param {Record<string, unknown>} ev @param {string} id @param {RaidFx[]} fx */
  function ensureMember(raid, ev, id, fx) {
    let m = raid.byId[id];
    const type = clean(ev.agentType, 40);
    if (!m) {
      let label = clean(ev.agentName, 64) || raid.names[id] || '';
      if (!label) { // FIFO match against Agent-tool spawns seen in the parent thread
        const i = raid.pending.findIndex((p) => !type || !p.type || p.type === type);
        if (i >= 0) label = raid.pending.splice(i, 1)[0].name;
      }
      const tag = nameTag(label);
      const t = typeof ev.t === 'number' ? ev.t : 0;
      m = {
        id, idx: raid.members.length, type: type || 'general-purpose', cls: classFor(type),
        name: tag.name || `#${raid.members.length + 1}`, role: tag.role, status: 'fight',
        act: 'other', tgt: '', dmg: 0, hits: 0, misses: 0,
        tally: { edit: 0, cmd: 0, read: 0, web: 0, other: 0 }, joinedAt: t, endedAt: 0, lastAt: t,
      };
      raid.byId[id] = m;
      raid.members.push(m);
      fx.push({ type: 'join', m });
    } else if (ev.agentName && /^#\d+$/.test(m.name)) {
      const tag = nameTag(ev.agentName);
      if (tag.name) { m.name = tag.name; m.role = tag.role; }
    }
    return m;
  }

  /** @param {string} act @returns {keyof Tally} */
  function tallyKey(act) {
    if (act === 'edit' || act === 'write') return 'edit';
    if (act === 'cmd' || act === 'test' || act === 'commit' || act === 'media') return 'cmd';
    if (act === 'read' || act === 'search' || act === 'find') return 'read';
    if (act === 'web') return 'web';
    return 'other';
  }

  /** @param {Raid} raid @param {RaidFx[]} fx */
  function recompute(raid, fx) {
    const n = raid.members.length;
    const maxHp = raid.fixedMaxHp || Math.max(1, n) * raid.hpPerMember;
    const fighting = raid.members.some((m) => m.status === 'fight');
    const anyCamp = raid.members.some((m) => m.status === 'camp');
    let hp = Math.max(0, maxHp - raid.dmg);
    if (n === 0) hp = maxHp;
    // the goal isn't done while anyone is still on it: the boss clings to 5%
    else if (fighting || !anyCamp) hp = Math.max(hp, Math.ceil(maxHp * 0.05));
    else hp = 0; // everyone reported back: the boss falls
    raid.boss.maxHp = maxHp;
    raid.boss.hp = hp;
    const pct = hp / maxHp;
    const phase = pct > 2 / 3 ? 1 : pct > 1 / 3 ? 2 : 3;
    if (phase > raid.boss.phase && !raid.boss.dead) { raid.boss.phase = phase; fx.push({ type: 'phase', phase }); }
    if (hp === 0 && !raid.boss.dead) { raid.boss.dead = true; fx.push({ type: 'kill' }); }
    if (n > 0 && !fighting && !anyCamp && !raid.wiped) { raid.wiped = true; fx.push({ type: 'wipe' }); }
  }

  /**
   * Fold one SlimeEvent into the raid. Understands raid_spawn / raid_join /
   * raid_boss plus agent-tagged cast / resolve / summon_back; everything else is
   * ignored. @param {Raid} raid @param {unknown} evIn @returns {RaidFx[]}
   */
  function reduce(raid, evIn) {
    /** @type {RaidFx[]} */
    const fx = [];
    const ev = bag(evIn);
    const kind = ev.kind;
    if (kind === 'raid_spawn') {
      raid.pending.push({ type: clean(ev.agentType, 40), name: clean(ev.agentName, 64) });
      if (raid.pending.length > 64) raid.pending.shift();
      return fx;
    }
    if (kind === 'raid_boss') {
      if (ev.boss) raid.boss.name = clean(ev.boss, 40);
      if (typeof ev.maxHp === 'number' && ev.maxHp > 0) raid.fixedMaxHp = ev.maxHp;
      recompute(raid, fx);
      return fx;
    }
    const id = typeof ev.agent === 'string' ? ev.agent.replace(/^agent-/, '') : '';
    if (!id || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return fx;
    if (kind !== 'raid_join' && kind !== 'cast' && kind !== 'resolve' && kind !== 'raid_miss' && kind !== 'summon_back') return fx;
    const m = ensureMember(raid, ev, id, fx);
    if (typeof ev.t === 'number') m.lastAt = ev.t;
    if ((kind === 'cast' || kind === 'resolve' || kind === 'raid_miss') && m.status !== 'fight') {
      m.status = 'fight'; // resumed (e.g. a follow-up message woke it)
      raid.boss.dead = false; raid.wiped = false;
      fx.push({ type: 'rejoin', m });
    }
    if (kind === 'cast') {
      m.act = typeof ev.act === 'string' && ACTS[ev.act] ? ev.act : actKey(ev.tool);
      m.tgt = clean(ev.tgt, 22);
      fx.push({ type: 'act', m, act: m.act });
    } else if (kind === 'resolve' || kind === 'raid_miss') {
      const act = typeof ev.act === 'string' && ACTS[ev.act] ? ev.act : m.act;
      const ok = kind === 'raid_miss' ? false : ev.ok !== undefined ? Boolean(ev.ok) : !ev.hit;
      if (ok) {
        const dmg = ACTS[act] ? ACTS[act].dmg : 3;
        m.dmg += dmg; m.hits++; raid.dmg += dmg; raid.hits++;
        m.tally[tallyKey(act)]++;
        if (dmg > 0) fx.push({ type: 'hit', m, dmg, act });
      } else {
        m.misses++;
        fx.push({ type: 'miss', m, act });
      }
    } else if (kind === 'summon_back') {
      if (m.status === 'fight') {
        m.status = ev.ok === false ? 'fallen' : 'camp';
        m.endedAt = typeof ev.t === 'number' ? ev.t : m.lastAt;
        m.act = m.status === 'camp' ? 'done' : m.act;
        fx.push({ type: m.status === 'camp' ? 'camp' : 'fall', m, loot: lootOf(m) });
      }
    }
    recompute(raid, fx);
    return fx;
  }

  /** @param {Raid} raid */
  function summary(raid) {
    let fight = 0, camp = 0, fallen = 0;
    for (const m of raid.members) { if (m.status === 'fight') fight++; else if (m.status === 'camp') camp++; else fallen++; }
    const hpPct = raid.boss.maxHp ? Math.round((100 * raid.boss.hp) / raid.boss.maxHp) : 100;
    return { total: raid.members.length, fight, camp, fallen, hpPct, phase: raid.boss.phase, dead: raid.boss.dead };
  }

  /**
   * Did a finished subagent fail? Heuristic over SubagentStop's last message:
   * empty or an API/abort error = fallen; anything else = back at camp.
   * @param {unknown} lastMessage @returns {boolean}
   */
  function looksFailed(lastMessage) {
    if (typeof lastMessage !== 'string') return false; // field absent on older Claude Code: assume success
    const s = lastMessage.trim();
    return !s || /^(API Error|Error:|Request (was )?aborted|\[Request interrupted)/i.test(s);
  }

  return { CLASSES, ACTS, classFor, actKey, targetFor, nameTag, agentTag, clean, createRaid, reduce, summary, lootOf, looksFailed };
}));
