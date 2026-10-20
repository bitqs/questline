// slime-panel: Slime drawn inside Claude Code.
//
// A pure reader of Slime's SLIME_ROOT (the classic hooks stay the only
// writers): it polls this session's snapshot + event stream, and draws
//   - a pane beside the chat: plain-language headline, pixel boss arena with
//     big pixel numbers (HP %, combo), HP bar with a ghost trail, minions,
//     stats and a worded kill feed; animated by blitting its Rasters;
//   - a band above the prompt with the boss HP while the pane is not shown;
//   - toasts for the big moments (new boss, break, boss down, level up, loot).
// Stream mode (default on) hides boss names, todo text and file names.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BattleView, FeedItem, Lang } from '../types'
import {
  EMPTY_VIEW, buildView, drawArena, drawBandBar, drawHpBar, fxFor, governFlashes, headline, makeCanvas,
  parseEvents, toCells, toSvg, toastFor, words,
} from './core'
import type { Fx, SlimeEv } from './core'

const PANE = 'slime'
const view = atom({ plugin: 'slime-panel', key: 'view' } as const, EMPTY_VIEW)
const privacy = atom({ plugin: 'slime-panel', key: 'privacy' } as const, true)
const lang = atom({ plugin: 'slime-panel', key: 'lang' } as const, 'zh' as Lang)
const bandHidden = atom({ plugin: 'slime-panel', key: 'bandHidden' } as const, false)

type Prefs = { privacy: boolean; lang: Lang; autoOpen: boolean; bandHidden: boolean }
const DEFAULT_PREFS: Prefs = { privacy: true, lang: 'zh', autoOpen: true, bandHidden: false }

/** A Raster this module drew and keeps animated. */
type Mounted = { requestId: string; key: string; columns: number; rows: number; kind: 'arena' | 'hp' }

const TONE_COLOR: Record<FeedItem['tone'], string> = {
  hit: '#ffffff', crit: '#ffe14d', kill: '#7dff8a', boss: '#ff8fa3', info: '#b8c4ff',
  loot: '#ffd84d', level: '#6ff0ff', miss: '#9aa0b4',
}

// Module state: lost on a reload, rebuilt by the next poll.
let root = ''
let ownId = ''
let followId = ''
let snapMtime = -1
let snapText = ''
let evSize = -1
let evCount = 0
let events: SlimeEv[] = []
let primed = false
let polling = false
let listCache: { at: number; id: string } = { at: 0, id: '' }
let fx: Fx[] = []
let t0 = Date.now()
let ghostHp = 100
let ghostHoldUntil = 0
let lastTick = 0
let cur: BattleView = EMPTY_VIEW
let curPrivacy = true
let curLang: Lang = 'zh'
const mounted = new Map<string, Mounted>()
const lastCells = new Map<string, string>()

const seconds = (): number => (Date.now() - t0) / 1000

async function resolveRoot($: EngineInterface): Promise<string> {
  const explicit = await $.env.get('SLIME_ROOT')
  if (explicit) return explicit.replace(/\\/g, '/')
  const cfg = await $.env.get('CLAUDE_CONFIG_DIR')
  if (cfg) return `${cfg.replace(/\\/g, '/')}/slime`
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
  return `${home.replace(/\\/g, '/')}/.claude/slime`
}

async function savePrefs($: EngineInterface, patch: Partial<Prefs>): Promise<Prefs> {
  const prev = await loadPrefs($)
  const next = { ...prev, ...patch }
  await $.store.set('prefs', next)
  return next
}

async function loadPrefs($: EngineInterface): Promise<Prefs> {
  const raw = await $.store.get('prefs')
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<Prefs>
  return {
    privacy: typeof o.privacy === 'boolean' ? o.privacy : DEFAULT_PREFS.privacy,
    lang: o.lang === 'en' ? 'en' : 'zh',
    autoOpen: typeof o.autoOpen === 'boolean' ? o.autoOpen : DEFAULT_PREFS.autoOpen,
    bandHidden: typeof o.bandHidden === 'boolean' ? o.bandHidden : DEFAULT_PREFS.bandHidden,
  }
}

/** This session's files when Slime wrote them; else the newest live session (a demo, another window). */
async function pickSession($: EngineInterface): Promise<string> {
  if (ownId && (await $.fs.exists(`${root}/sessions/${ownId}.json`))) return ownId
  const now = Date.now()
  if (now - listCache.at < 2000) return listCache.id
  let best = ''
  let bestAt = 0
  try {
    for (const ent of await $.fs.list(`${root}/sessions`)) {
      if (ent.kind !== 'file' || !ent.name.endsWith('.json')) continue
      if (ent.mtimeMs > bestAt) {
        bestAt = ent.mtimeMs
        best = ent.name.slice(0, -5)
      }
    }
  } catch {
    // no sessions yet
  }
  const id = best && now - bestAt < 10 * 60 * 1000 ? best : ''
  listCache = { at: now, id }
  return id
}

async function poll($: EngineInterface): Promise<void> {
  if (polling || !root) return
  polling = true
  try {
    const id = await pickSession($)
    if (id !== followId) {
      followId = id
      snapMtime = -1
      snapText = ''
      evSize = -1
      evCount = 0
      events = []
      primed = false
      if (!id) await publish($)
    }
    if (!id) return
    let changed = false
    const snapPath = `${root}/sessions/${id}.json`
    const evPath = `${root}/sessions/${id}.jsonl`
    const st = await $.fs.stat(snapPath).catch(() => null)
    if (st && st.kind === 'file' && st.mtimeMs !== snapMtime) {
      snapMtime = st.mtimeMs
      snapText = await $.fs.read(snapPath).catch(() => snapText)
      changed = true
    }
    const es = await $.fs.stat(evPath).catch(() => null)
    if (es && es.kind === 'file' && es.size !== evSize && es.size < 3_500_000) {
      const text = await $.fs.read(evPath).catch(() => '')
      const all = parseEvents(text)
      const fresh = es.size < evSize ? [] : all.slice(evCount)
      evSize = es.size
      evCount = all.length
      events = all.slice(-400)
      if (primed) react($, fresh)
      changed = true
    }
    primed = true
    if (changed) await publish($)
  } catch {
    // observer: a failed poll draws the last good frame
  } finally {
    polling = false
  }
}

async function publish($: EngineInterface): Promise<void> {
  let snap: unknown = null
  try {
    snap = snapText ? JSON.parse(snapText) : null
  } catch {
    snap = null
  }
  const next = followId ? buildView(snap, events, curLang, curPrivacy) : EMPTY_VIEW
  if (next.hp < cur.hp) ghostHoldUntil = seconds() + 0.45
  if (!cur.hasFight || next.hp > cur.hp) ghostHp = next.hp
  cur = next
  await update($, view, () => next)
}

/** New events: arena effects now, a toast for the one big moment. */
function react($: EngineInterface, fresh: SlimeEv[]): void {
  const t = seconds()
  let toast: string | null = null
  fresh.forEach((ev, i) => {
    fx.push(...fxFor(ev, t + i * 0.12))
    toast = toastFor(ev, curLang, curPrivacy) ?? toast
  })
  fx = governFlashes(fx.slice(-60))
  if (toast) $.ui.toast(toast, { timeoutMs: 5000 })
}

function frameCells(m: Mounted): string {
  const t = seconds()
  if (m.kind === 'hp') {
    const c = makeCanvas(m.columns, m.rows * 2)
    drawHpBar(c, cur.hp, ghostHp, cur.broken, t)
    return toCells(c).cells
  }
  const c = makeCanvas(m.columns, m.rows * 2)
  drawArena(c, { view: cur, t, fx, ghostHp })
  return toCells(c).cells
}

function animate($: EngineInterface): void {
  if (mounted.size === 0) return
  const t = seconds()
  const dt = Math.min(0.5, Math.max(0, t - lastTick))
  lastTick = t
  if (t > ghostHoldUntil && ghostHp > cur.hp) ghostHp = Math.max(cur.hp, ghostHp - dt * 28)
  fx = fx.filter(f => t - f.t0 < f.dur + 0.1)
  for (const [id, m] of mounted) {
    const cells = frameCells(m)
    if (lastCells.get(id) === cells) continue
    lastCells.set(id, cells)
    void $.ui.blit({ requestId: m.requestId, key: m.key, cells, columns: m.columns, rows: m.rows }).then(
      r => {
        if (r && 'deny' in r && r.deny) mounted.delete(id)
      },
      () => mounted.delete(id),
    )
  }
}

async function openPane($: EngineInterface): Promise<boolean> {
  const opened = await $.ui.open({ id: PANE, title: '⚔ Slime', columns: 72 })
  return opened.isPlaced
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({
      name: 'slime-panel',
      description: 'Slime battle pane beside the chat. Args: stream (toggle stream-safe mode), lang, band, close',
      argumentHint: '[stream|lang|band|close]',
      immediate: true,
    })
    root = await resolveRoot($)
    ownId = await $.session.id()
    t0 = Date.now()
    const prefs = await loadPrefs($)
    curPrivacy = prefs.privacy
    curLang = prefs.lang
    await update($, privacy, () => prefs.privacy)
    await update($, lang, () => prefs.lang)
    await update($, bandHidden, () => prefs.bandHidden)
    $.clock.every(250, () => void poll($))
    $.clock.every(80, () => animate($))
    void poll($)
    if (prefs.autoOpen) void openPane($)
    return result
  })

  on('command.run', { command: 'slime-panel' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'stream' || arg === 'privacy') {
      const nextPriv = !(await read($, privacy))
      curPrivacy = nextPriv
      await update($, privacy, () => nextPriv)
      await savePrefs($, { privacy: nextPriv })
      await publish($)
      return { text: nextPriv ? 'Slime stream mode ON: boss names, todo text and file names are hidden.' : 'Slime stream mode OFF.' }
    }
    if (arg === 'lang' || arg === 'en' || arg === 'zh') {
      const nextLang: Lang = arg === 'en' || arg === 'zh' ? arg : (await read($, lang)) === 'zh' ? 'en' : 'zh'
      curLang = nextLang
      await update($, lang, () => nextLang)
      await savePrefs($, { lang: nextLang })
      await publish($)
      return { text: `Slime panel language: ${nextLang}` }
    }
    if (arg === 'band') {
      const nextHidden = !(await read($, bandHidden))
      await update($, bandHidden, () => nextHidden)
      await savePrefs($, { bandHidden: nextHidden })
      return { text: nextHidden ? 'Slime band hidden.' : 'Slime band shown.' }
    }
    if (arg === 'close' || arg === 'off') {
      await $.ui.close({ id: PANE })
      mounted.clear()
      await savePrefs($, { autoOpen: false })
      return { text: 'Slime panel closed (it stays closed until /slime-panel).' }
    }
    await savePrefs($, { autoOpen: true })
    const placed = await openPane($)
    return { text: placed ? 'Slime panel opened.' : 'Slime panel opens when the terminal is wide enough.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const v = await read($, view)
    const hidden = await read($, bandHidden)
    if (!v.hasFight || hidden) return next(e)
    const panes = await $.ui.panes()
    if (panes.some(p => p.id === PANE && p.isShown)) return next(e)
    const priv = await read($, privacy)
    const lg = await read($, lang)
    const w = words(lg)
    const name = priv || !v.bossName ? w.boss : v.bossName
    const tail = `${v.combo >= 2 ? `🔥×${v.combo}  ` : ''}💀${v.kills}  ${headline(v, lg)}`
    if (e.surface === 'terminal') {
      const { Box, Text, Raster } = $.ui.resolve(e)
      const barCols = Math.max(10, Math.min(30, Math.floor(e.props.bodyColumns * 0.22)))
      const c = makeCanvas(barCols, 2)
      drawBandBar(c, v.hp, v.broken)
      return (
        <Box>
          <Text bold color="#1b1030" backgroundColor="#ffd66b">{' ⚔ Slime '}</Text>
          <Text bold color="#ff8fa3">{` 👑 ${name} `}</Text>
          <Raster key="bandhp" columns={barCols} rows={1} cells={toCells(c).cells} />
          <Text bold color="#ffffff">{` ${v.hp}%  `}</Text>
          <Text color="#ffd66b" wrap="truncate-end">{tail}</Text>
        </Box>
      )
    }
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box>
        <Text weight="bold">{`⚔ ${name} ${v.hp}%  ${tail}`}</Text>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const v = await read($, view)
    const priv = await read($, privacy)
    const lg = await read($, lang)
    cur = v
    curPrivacy = priv
    curLang = lg
    const w = words(lg)
    const cols = Math.max(24, Math.min(160, e.props.bodyColumns))
    const bodyRows = e.props.scroll.bodyRows
    const docked = e.props.placement === 'dock'
    const arenaRows = docked
      ? Math.max(9, Math.min(20, Math.round(bodyRows * 0.42)))
      : Math.max(6, Math.min(12, bodyRows - 9))
    const feedRows = docked ? Math.max(2, Math.min(8, bodyRows - arenaRows - 12)) : 2
    const bossLabel = priv || !v.bossName ? w.boss : v.bossName
    const done = v.todos.filter(t => t.status === 'completed').length
    const stats = `🔥 ${w.combo} ×${v.combo}   💀 ${w.kills} ${v.kills}   ⚔ ${w.dmg} ${v.dmg}   ${lg === 'zh' ? `第 ${v.turn} ${w.turn}` : `${w.turn} ${v.turn}`}`
    const minionLine = v.todos.length
      ? `${w.minions} ${v.todos.map(t => (t.status === 'completed' ? '✕' : t.status === 'in_progress' ? '◉' : '●')).join(' ')}  ${done}/${v.todos.length} ${w.cleared}` +
        (priv ? '' : (() => {
          const now = v.todos.find(t => t.status === 'in_progress')
          return now ? ` · ${now.label}` : ''
        })())
      : ''
    const head = headline(v, lg)

    if (e.surface === 'terminal') {
      const { Box, Text, Raster, Button } = $.ui.resolve(e)
      const arena: Mounted = { requestId: PANE, key: 'arena', columns: cols, rows: arenaRows, kind: 'arena' }
      const hpBar: Mounted = { requestId: PANE, key: 'hp', columns: cols, rows: 4, kind: 'hp' }
      mounted.set('pane-arena', arena)
      mounted.set('pane-hp', hpBar)
      const arenaCells = frameCells(arena)
      const hpCells = frameCells(hpBar)
      lastCells.set('pane-arena', arenaCells)
      lastCells.set('pane-hp', hpCells)
      return (
        <Box flexDirection="column">
          <Box>
            <Text bold color="#1b1030" backgroundColor="#ffd66b">{` ⚔ ${w.title} `}</Text>
            <Text> </Text>
            <Text bold color="#ffffff" wrap="truncate-end">{head}</Text>
          </Box>
          <Box>
            <Text bold color="#ff8fa3" wrap="truncate-end">{`👑 ${bossLabel}`}</Text>
            {v.broken && !v.won && <Text bold color="#1b1030" backgroundColor="#ff5577">{` ${w.broken} `}</Text>}
          </Box>
          <Raster key="hp" columns={cols} rows={4} cells={hpCells} />
          <Raster key="arena" columns={cols} rows={arenaRows} cells={arenaCells} />
          <Text bold color="#ffd66b" wrap="truncate-end">{stats}</Text>
          {minionLine !== '' && <Text color="#9be89b" wrap="truncate-end">{minionLine}</Text>}
          <Text dimColor>{`── ${w.feed} ──`}</Text>
          {v.feed.length === 0 && <Text dimColor>{w.waiting}</Text>}
          {v.feed.slice(0, feedRows).map((item, i) => (
            <Text bold={i === 0} color={TONE_COLOR[item.tone]} dimColor={i > 2} wrap="truncate-end">
              {`${item.icon} ${item.text}`}
            </Text>
          ))}
          <Box>
            <Button key="privacy" hotkey="p" label={priv ? w.privacyOn : w.privacyOff}
              onPress={async () => {
                const nextPriv = !(await read($, privacy))
                curPrivacy = nextPriv
                await update($, privacy, () => nextPriv)
                await savePrefs($, { privacy: nextPriv })
                await publish($)
              }} />
            <Text> </Text>
            <Button key="lang" hotkey="l" label={lg === 'zh' ? 'EN' : '中文'}
              onPress={async () => {
                const nextLang: Lang = (await read($, lang)) === 'zh' ? 'en' : 'zh'
                curLang = nextLang
                await update($, lang, () => nextLang)
                await savePrefs($, { lang: nextLang })
                await publish($)
              }} />
          </Box>
        </Box>
      )
    }

    // desktop, vscode, mobile: no Raster; the same pixels as an SVG, the numbers as titles
    const { Box, Text, Svg } = $.ui.resolve(e)
    const c = makeCanvas(96, 40)
    drawArena(c, { view: v, t: seconds(), fx, ghostHp })
    return (
      <Box flexDirection="column" gap={1}>
        <Text weight="bold" size="heading">{`⚔ ${w.title} · ${head}`}</Text>
        <Text weight="bold" size="title" color={v.hp > 50 ? '#39d353' : v.hp > 25 ? '#f2b134' : '#ff3b3b'}>
          {`${w.bossHp} ${v.hp}%`}
        </Text>
        <Svg source={toSvg(c)} alt={head} />
        <Text weight="bold" size="heading">{stats}</Text>
        {minionLine !== '' && <Text>{minionLine}</Text>}
        {v.feed.slice(0, 6).map(item => <Text color={TONE_COLOR[item.tone]}>{`${item.icon} ${item.text}`}</Text>)}
      </Box>
    )
  })
}
