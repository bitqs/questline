// Slime panel — the pure core: no engine calls, no imports.
//
// A pixel canvas painted into terminal Raster cells (half blocks: one cell is
// two square-ish pixels), a 5x7 pixel font for the big numbers, procedural
// slime sprites, the battle model (Slime's SLIME_ROOT snapshot + event stream
// -> one view), the zh/en captions, and the arena scene with its effects.
// Node 24 imports this file as-is (type stripping) for the standalone render.

import type { BattleView, FeedItem, Lang, Todo, Tone } from '../types'

export type { BattleView, FeedItem, Lang, Todo, Tone }

// ── colors & canvas ──────────────────────────────────────────────────────────

/** The terminal's own default color, as RasterProps spells it. */
export const DEFAULT_COLOR = 0x01000000
/** A pixel nothing was painted on. */
export const CLEAR = -1

export type Canvas = { w: number; h: number; px: Int32Array }

export function makeCanvas(w: number, h: number, fill: number = CLEAR): Canvas {
  const px = new Int32Array(Math.max(1, w * h))
  px.fill(fill)
  return { w, h, px }
}

const c255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v))
export const rgb = (r: number, g: number, b: number): number => (c255(r) << 16) | (c255(g) << 8) | c255(b)
const R = (c: number): number => (c >> 16) & 255
const G = (c: number): number => (c >> 8) & 255
const B = (c: number): number => c & 255

export function mix(a: number, b: number, t: number): number {
  const k = t < 0 ? 0 : t > 1 ? 1 : t
  return rgb(R(a) + (R(b) - R(a)) * k, G(a) + (G(b) - G(a)) * k, B(a) + (B(b) - B(a)) * k)
}

export const shade = (c: number, k: number): number => rgb(R(c) * k, G(c) * k, B(c) * k)

export function hsl(h: number, s: number, l: number): number {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number): number => {
    const k = (n + h / 30) % 12
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
  }
  return rgb(f(0), f(8), f(4))
}

export function get(c: Canvas, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= c.w || y >= c.h) return CLEAR
  return c.px[y * c.w + x] ?? CLEAR
}

export function put(c: Canvas, x: number, y: number, col: number): void {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  if (col === CLEAR || xi < 0 || yi < 0 || xi >= c.w || yi >= c.h) return
  c.px[yi * c.w + xi] = col
}

/** Paints `col` over what is there at `alpha` (0..1). */
export function blend(c: Canvas, x: number, y: number, col: number, alpha: number): void {
  const under = get(c, Math.floor(x), Math.floor(y))
  put(c, x, y, under === CLEAR ? col : mix(under, col, alpha))
}

export function rect(c: Canvas, x: number, y: number, w: number, h: number, col: number): void {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put(c, x + i, y + j, col)
}

function ellipse(c: Canvas, cx: number, cy: number, rx: number, ry: number, col: number, alpha = 1): void {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x + 0.5 - cx) / Math.max(0.5, rx)
      const dy = (y + 0.5 - cy) / Math.max(0.5, ry)
      if (dx * dx + dy * dy <= 1) alpha >= 1 ? put(c, x, y, col) : blend(c, x, y, col, alpha)
    }
  }
}

function line(c: Canvas, x0: number, y0: number, x1: number, y1: number, col: number): void {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))))
  for (let i = 0; i <= n; i++) put(c, x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, col)
}

// ── canvas -> Raster cells ───────────────────────────────────────────────────

export type Cells = { cells: string; columns: number; rows: number }

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function base64(bytes: Uint8Array): string {
  const out: string[] = []
  let i = 0
  for (; i + 2 < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out.push(B64[(n >> 18) & 63]!, B64[(n >> 12) & 63]!, B64[(n >> 6) & 63]!, B64[n & 63]!)
  }
  const rest = bytes.length - i
  if (rest === 1) {
    const n = (bytes[i] ?? 0) << 16
    out.push(B64[(n >> 18) & 63]!, B64[(n >> 12) & 63]!, '==')
  } else if (rest === 2) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8)
    out.push(B64[(n >> 18) & 63]!, B64[(n >> 12) & 63]!, B64[(n >> 6) & 63]!, '=')
  }
  return out.join('')
}

/** Snaps a color to a 5-bit grid so a frame stays well under the palette's 1024 pairs. */
const snap5 = (c: number): number => (c === CLEAR ? CLEAR : (c & 0xf8f8f8) | 0x040404)

const UPPER = 0x2580 // ▀
const LOWER = 0x2584 // ▄
const SPACE = 0x20

/** Packs a canvas (h pixels) into h/2 rows of half-block cells, little-endian u32 triplets. */
export function toCells(c: Canvas): Cells {
  const columns = c.w
  const rows = Math.ceil(c.h / 2)
  const words = new Uint32Array(columns * rows * 3)
  let k = 0
  for (let r = 0; r < rows; r++) {
    for (let x = 0; x < columns; x++) {
      const top = snap5(get(c, x, r * 2))
      const bot = snap5(get(c, x, r * 2 + 1))
      let cp = SPACE
      let fg = DEFAULT_COLOR
      let bg = DEFAULT_COLOR
      if (top === CLEAR && bot === CLEAR) {
        // both unpainted: the terminal's own background
      } else if (top === bot) {
        // a solid cell is still a half block, never a blank: ConPTY and some
        // terminals squash runs of colored blanks into erases that lose the color
        cp = UPPER
        bg = top
        fg = top
      } else if (top === CLEAR) {
        cp = LOWER
        fg = bot
      } else if (bot === CLEAR) {
        cp = UPPER
        fg = top
      } else {
        cp = UPPER
        fg = top
        bg = bot
      }
      words[k++] = cp
      words[k++] = fg >>> 0
      words[k++] = bg >>> 0
    }
  }
  const bytes = new Uint8Array(words.length * 4)
  for (let i = 0; i < words.length; i++) {
    const v = words[i] ?? 0
    bytes[i * 4] = v & 255
    bytes[i * 4 + 1] = (v >>> 8) & 255
    bytes[i * 4 + 2] = (v >>> 16) & 255
    bytes[i * 4 + 3] = (v >>> 24) & 255
  }
  return { cells: base64(bytes), columns, rows }
}

// ── 5x7 pixel font ───────────────────────────────────────────────────────────

const GLYPHS: Record<string, string> = {
  '0': '.###.|#...#|#..##|#.#.#|##..#|#...#|.###.',
  '1': '..#..|.##..|..#..|..#..|..#..|..#..|.###.',
  '2': '.###.|#...#|....#|...#.|..#..|.#...|#####',
  '3': '#####|...#.|..#..|...#.|....#|#...#|.###.',
  '4': '...#.|..##.|.#.#.|#..#.|#####|...#.|...#.',
  '5': '#####|#....|####.|....#|....#|#...#|.###.',
  '6': '..##.|.#...|#....|####.|#...#|#...#|.###.',
  '7': '#####|....#|...#.|..#..|.#...|.#...|.#...',
  '8': '.###.|#...#|#...#|.###.|#...#|#...#|.###.',
  '9': '.###.|#...#|#...#|.####|....#|...#.|.##..',
  '%': '##..#|##..#|...#.|..#..|.#...|#..##|#..##',
  'x': '.....|.....|#...#|.#.#.|..#..|.#.#.|#...#',
  '+': '.....|..#..|..#..|#####|..#..|..#..|.....',
  '-': '.....|.....|.....|####.|.....|.....|.....',
  '!': '##|##|##|##|##|..|##',
  '.': '..|..|..|..|..|##|##',
  ' ': '...|...|...|...|...|...|...',
  'A': '.###.|#...#|#...#|#####|#...#|#...#|#...#',
  'B': '####.|#...#|#...#|####.|#...#|#...#|####.',
  'C': '.###.|#...#|#....|#....|#....|#...#|.###.',
  'D': '####.|#...#|#...#|#...#|#...#|#...#|####.',
  'E': '#####|#....|#....|####.|#....|#....|#####',
  'G': '.###.|#...#|#....|#.###|#...#|#...#|.####',
  'H': '#...#|#...#|#...#|#####|#...#|#...#|#...#',
  'I': '###|.#.|.#.|.#.|.#.|.#.|###',
  'K': '#...#|#..#.|#.#..|##...|#.#..|#..#.|#...#',
  'L': '#....|#....|#....|#....|#....|#....|#####',
  'M': '#...#|##.##|#.#.#|#.#.#|#...#|#...#|#...#',
  'N': '#...#|#...#|##..#|#.#.#|#..##|#...#|#...#',
  'O': '.###.|#...#|#...#|#...#|#...#|#...#|.###.',
  'P': '####.|#...#|#...#|####.|#....|#....|#....',
  'R': '####.|#...#|#...#|####.|#.#..|#..#.|#...#',
  'S': '.####|#....|#....|.###.|....#|....#|####.',
  'T': '#####|..#..|..#..|..#..|..#..|..#..|..#..',
  'U': '#...#|#...#|#...#|#...#|#...#|#...#|.###.',
  'V': '#...#|#...#|#...#|#...#|#...#|.#.#.|..#..',
  'W': '#...#|#...#|#...#|#.#.#|#.#.#|#.#.#|.#.#.',
  'X': '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
  'Y': '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..',
  'Z': '#####|....#|...#.|..#..|.#...|#....|#####',
}

const glyph = (ch: string): string[] => (GLYPHS[ch] ?? GLYPHS[' ']!).split('|')

export function textWidth(text: string): number {
  let w = 0
  for (const ch of text) w += (glyph(ch)[0] ?? '').length + 1
  return Math.max(0, w - 1)
}

export type Paint = number | ((row: number, col: number) => number)

/**
 * Draws `text` with its top-left at (x, y), 7 pixels tall, every pixel ringed
 * by `outline` (the 3-4 px dark edge the livestream rule asks for, here one
 * pixel of a pixel font). Returns the width drawn.
 */
export function drawText(c: Canvas, text: string, x: number, y: number, paint: Paint, outline: number = CLEAR): number {
  const at = (row: number, col: number): number => (typeof paint === 'number' ? paint : paint(row, col))
  const passes = outline === CLEAR ? [1] : [0, 1]
  for (const pass of passes) {
    let cx = Math.round(x)
    for (const ch of text) {
      const g = glyph(ch)
      const gw = (g[0] ?? '').length
      for (let row = 0; row < g.length; row++) {
        const bits = g[row] ?? ''
        for (let col = 0; col < gw; col++) {
          if (bits[col] !== '#') continue
          const px = cx + col
          const py = Math.round(y) + row
          if (pass === 0) {
            for (const [dx, dy] of RING) put(c, px + dx, py + dy, outline)
          } else {
            put(c, px, py, at(row, col))
          }
        }
      }
      cx += gw + 1
    }
  }
  return textWidth(text)
}

const RING: Array<[number, number]> = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]

// ── sprites ──────────────────────────────────────────────────────────────────

export type Eyes = 'open' | 'angry' | 'x' | 'dizzy' | 'happy' | 'sleep' | 'none'

export type SlimeLook = {
  body: number
  eyes?: Eyes
  mouth?: 'smile' | 'teeth' | 'o' | 'none'
  crown?: boolean
  cracks?: boolean
  flash?: boolean
  /** -1 looks left, +1 right. */
  look?: number
}

/** A slime blob standing on `baseY` (its last row), centred on `cx`. */
export function drawSlime(c: Canvas, cx: number, baseY: number, w: number, h: number, o: SlimeLook): void {
  w = Math.max(3, Math.round(w))
  h = Math.max(2, Math.round(h))
  const top = baseY - h + 1
  const left = Math.round(cx - w / 2)
  // the blob's mask: a dome over straight sides
  const mask = new Uint8Array(w * h)
  for (let yy = 0; yy < h; yy++) {
    const v = (yy + 0.5) / h
    const t = 1 - v
    const frac = t > 0.42 ? Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.42) / 0.58, 2))) : 1
    const hw = (w / 2) * frac * (v > 0.9 ? 0.96 : 1)
    for (let xx = 0; xx < w; xx++) {
      const dx = Math.abs(xx + 0.5 - w / 2)
      if (dx <= hw + 0.15) mask[yy * w + xx] = 1
    }
  }
  const inside = (xx: number, yy: number): boolean =>
    xx >= 0 && yy >= 0 && xx < w && yy < h && mask[yy * w + xx] === 1
  const outlineCol = o.flash ? 0xffffff : shade(o.body, 0.38)
  // soft ground shadow
  ellipse(c, cx, baseY + 0.6, w * 0.55, 1.2, 0x000000, 0.35)
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      if (!inside(xx, yy)) continue
      const edge = !inside(xx - 1, yy) || !inside(xx + 1, yy) || !inside(xx, yy - 1) || (yy === h - 1)
      let col: number
      if (o.flash) col = edge ? 0xfff4d6 : 0xffffff
      else if (edge) col = outlineCol
      else {
        const v = yy / h
        const nx = (xx + 0.5 - w / 2) / (w / 2)
        const light = Math.max(0.55, Math.min(1.3, 1.22 - 0.55 * v - 0.2 * nx))
        col = shade(o.body, light)
      }
      put(c, left + xx, top + yy, col)
    }
  }
  if (o.flash) return
  // specular highlight
  ellipse(c, left + w * 0.3, top + h * 0.26, Math.max(0.8, w * 0.08), Math.max(0.6, h * 0.07), 0xffffff, 0.75)
  // eyes
  const look = o.look ?? 0
  const ew = Math.max(1, Math.round(w * 0.11))
  const eh = Math.max(2, Math.round(h * 0.22))
  const ey = top + Math.round(h * 0.38)
  const shift = Math.round(look * Math.max(1, w * 0.06))
  const eyeXs = [Math.round(cx - w * 0.2) + shift, Math.round(cx + w * 0.2) - ew + 1 + shift]
  const dark = 0x14101e
  for (const ex of eyeXs) {
    const kind = o.eyes ?? 'open'
    if (kind === 'none') continue
    if (kind === 'x') {
      line(c, ex, ey, ex + ew, ey + eh - 1, dark)
      line(c, ex + ew, ey, ex, ey + eh - 1, dark)
    } else if (kind === 'happy') {
      line(c, ex, ey + 1, ex + Math.ceil(ew / 2), ey, dark)
      line(c, ex + Math.ceil(ew / 2), ey, ex + ew, ey + 1, dark)
    } else if (kind === 'sleep') {
      line(c, ex, ey + eh - 1, ex + ew, ey + eh - 1, dark)
    } else {
      rect(c, ex, ey, ew + 1, eh, 0xffffff)
      const pw = Math.max(1, Math.round((ew + 1) / 2))
      const ph = Math.max(1, Math.round(eh * 0.6))
      let px = look >= 0 ? ex + ew + 1 - pw : ex
      let py = ey + eh - ph
      if (kind === 'dizzy') {
        px = ex + ((ex * 7) % 2)
        py = ey + ((ex * 3) % 2)
      }
      rect(c, px, py, pw, ph, dark)
      if (kind === 'angry') {
        const inner = ex === eyeXs[0] ? ex + ew + 1 : ex - 1
        const outer = ex === eyeXs[0] ? ex - 1 : ex + ew + 1
        line(c, outer, ey - 2, inner, ey - 1, dark)
      }
    }
  }
  // mouth
  const my = ey + eh + Math.max(1, Math.round(h * 0.08))
  const mouth = o.mouth ?? 'smile'
  if (mouth === 'teeth') {
    const mw = Math.max(3, Math.round(w * 0.32))
    const mx = Math.round(cx - mw / 2) + shift
    const mh = Math.max(2, Math.round(h * 0.12))
    rect(c, mx, my, mw, mh, 0x2a0f1c)
    for (let i = 0; i < mw; i += 2) put(c, mx + i, my, 0xfff8e8)
  } else if (mouth === 'smile') {
    const mw = Math.max(2, Math.round(w * 0.2))
    const mx = Math.round(cx - mw / 2) + shift
    line(c, mx, my, mx + mw, my, dark)
    put(c, mx - 1, my - 1, dark)
    put(c, mx + mw + 1, my - 1, dark)
  } else if (mouth === 'o') {
    rect(c, Math.round(cx) - 1 + shift, my, 2, 2, dark)
  }
  if (o.cracks) {
    const cy0 = top + Math.round(h * 0.15)
    let x = left + Math.round(w * 0.62)
    for (let y = cy0; y < top + h * 0.75; y++) {
      put(c, x, y, 0x1a0710)
      x += (y % 3 === 0 ? 1 : y % 3 === 1 ? -1 : 0)
    }
  }
  if (o.crown) {
    const cw = Math.max(5, Math.round(w * 0.42) | 1)
    const ch = Math.max(3, Math.round(h * 0.24))
    const cx0 = Math.round(cx - cw / 2)
    const cy1 = top + 1
    const gold = 0xf7c948
    const goldDark = 0xa8741a
    for (let i = 0; i < cw; i++) {
      const spike = i === 0 || i === cw - 1 || i === Math.floor(cw / 2)
      const hgt = spike ? ch : Math.max(2, ch - 2)
      for (let j = 0; j < hgt; j++) put(c, cx0 + i, cy1 - j, j === 0 || i === 0 || i === cw - 1 ? goldDark : gold)
    }
    put(c, cx0 + Math.floor(cw / 2), cy1 - 1, 0xe0245e)
  }
}

function drawSword(c: Canvas, x: number, y: number, len: number, swing: number): void {
  // a short blade raised toward the boss; swing 0..1 lowers it in a slash
  const ang = -0.9 + swing * 1.6
  const dx = Math.cos(ang)
  const dy = Math.sin(ang)
  for (let i = 0; i < len; i++) put(c, x + dx * i, y + dy * i, i === len - 1 ? 0xffffff : 0xdfe6f0)
  put(c, x - dy * 1, y + dx * 1, 0xc8a04a)
  put(c, x + dy * 1, y - dx * 1, 0xc8a04a)
  put(c, x - dx, y - dy, 0x7a4f22)
}

// ── the battle model ─────────────────────────────────────────────────────────

/** One event of Slime's stream, as far as the panel reads it. */
export type SlimeEv = {
  t?: number
  kind?: string
  text?: string
  dmg?: number
  combo?: number
  kill?: boolean
  hit?: boolean
  tool?: string
  boss?: string
  bossName?: string
  xp?: number
  minion?: string
  chestTier?: string
  tier?: number
  badge?: string
  loot?: string
}

export const EMPTY_VIEW: BattleView = {
  hasFight: false, sessionId: '', bossName: '', hp: 100, broken: false, won: false,
  combo: 0, kills: 0, dmg: 0, turn: 0, inTurn: false, todos: [], tool: '', feed: [], updated: 0,
}

/** Mirrors core/hud.js sanitize: drops C0/C1 controls and DEL, caps the length. */
export function clean(s: unknown, max = 60): string {
  if (s == null) return ''
  const kept: string[] = []
  for (const ch of String(s)) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp < 0x20 || cp === 0x7f || (cp >= 0x80 && cp <= 0x9f)) continue
    if (cp === 0x202e || cp === 0x202d || cp === 0x2066 || cp === 0x2067 || cp === 0x2068 || cp === 0x2069) continue
    kept.push(ch)
  }
  return kept.length > max ? kept.slice(0, max).join('') + '…' : kept.join('')
}

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)

export function parseEvents(text: string): SlimeEv[] {
  const out: SlimeEv[] = []
  for (const l of text.split('\n')) {
    if (!l.trim()) continue
    try {
      const v = JSON.parse(l)
      if (v && typeof v === 'object') out.push(v as SlimeEv)
    } catch {
      // a torn or corrupt line: skip it, as core/state.js does
    }
  }
  return out
}

/** Builds the view from a snapshot (parsed JSON, untrusted) and the stream so far. */
export function buildView(snap: unknown, events: readonly SlimeEv[], lang: Lang, privacy: boolean): BattleView {
  if (!snap || typeof snap !== 'object') return { ...EMPTY_VIEW, feed: feedOf(events, lang, privacy) }
  const s = snap as Record<string, unknown>
  const boss = (s.boss && typeof s.boss === 'object' ? s.boss : null) as Record<string, unknown> | null
  const todos: Todo[] = Array.isArray(s.todos)
    ? (s.todos as unknown[]).slice(0, 12).map(t => {
        const o = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>
        const st = o.status === 'completed' || o.status === 'in_progress' ? o.status : 'pending'
        return { status: st, label: clean(o.label ?? o.content, 24) }
      })
    : []
  let won = false
  let tool = ''
  for (const ev of events) {
    if (ev.kind === 'encounter') won = false
    if (ev.kind === 'boss_down') won = true
  }
  const inTurn = s.inTurn === true
  // the stream's newest combo this turn (a snapshot written before the resolve lags it)
  let evCombo = 0
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i]
    if (!ev || ev.kind === 'turn_end' || ev.kind === 'encounter') break
    if (ev.kind === 'resolve' && typeof ev.combo === 'number') {
      evCombo = Math.max(0, Math.round(ev.combo))
      break
    }
  }
  if (inTurn) {
    for (let i = events.length - 1; i >= 0 && i >= events.length - 8; i--) {
      const ev = events[i]
      if (ev && ev.kind === 'cast') {
        tool = clean(ev.tool, 32)
        break
      }
      if (ev && ev.kind === 'turn_end') break
    }
  }
  return {
    hasFight: true,
    sessionId: clean(s.sessionId, 64),
    bossName: boss ? clean(boss.name, 40) : '',
    hp: boss ? Math.max(0, Math.min(100, Math.round(num(boss.hp, 100)))) : 100,
    broken: boss ? boss.broken === true : false,
    won,
    combo: Math.max(0, Math.round(num(s.combo)), evCombo),
    kills: Math.max(0, Math.round(num(s.kills))),
    dmg: Math.max(0, Math.round(num(s.dmg))),
    turn: Math.max(0, Math.round(num(s.turn))),
    inTurn,
    todos,
    tool,
    feed: feedOf(events, lang, privacy),
    updated: num(s.updated),
  }
}

function feedOf(events: readonly SlimeEv[], lang: Lang, privacy: boolean): FeedItem[] {
  const out: FeedItem[] = []
  for (let i = events.length - 1; i >= 0 && out.length < 8; i--) {
    const ev = events[i]
    if (!ev) continue
    const cap = caption(ev, lang, privacy)
    if (cap) out.push(cap)
  }
  return out
}

// ── words (zh first: the livestream default) ─────────────────────────────────

const WORDS = {
  zh: {
    title: '史莱姆大作战',
    claude: 'Claude',
    doing: {
      edit: '正在改代码', write: '正在写新文件', bash: '正在跑命令', read: '正在查代码',
      web: '正在上网查资料', agent: '召唤了分身', plan: '在排任务', ask: '在等你选择',
      skill: '施展技能中', other: '正在施法', idle: '等你下指令',
    },
    bossHp: 'Boss 血量', boss: 'Boss', combo: '连击', kills: '斩杀', dmg: '伤害', turn: '回合',
    minions: '小怪', cleared: '已清', broken: 'Boss 破防！快补刀', won: 'Boss 被击败！',
    waiting: '还没有战斗 · 给 Claude 一个任务就开打', privacyOn: '直播模式：开', privacyOff: '直播模式：关',
    feed: '战报', hidden: '（已隐藏）',
    ev: {
      encounter: '新 Boss 出现！', hit: '命中 · 伤害', crit: '暴击！伤害', miss: '失手了',
      testKill: '测试通过 · 斩杀小怪！', minion: '小怪倒下！', broken: 'Boss 破防！快补刀',
      down: 'Boss 被击败！', turnEnd: '回合结束', rank: '评级', potion: '喝下药水', loot: '战利品',
      chest: '开宝箱！', quest: '任务完成', badge: '解锁徽章', level: '升级了！', prestige: '转生！',
      choiceOpen: '等你做选择', choiceMade: '已做出选择', plan: '作战计划出炉', planOk: '计划通过',
      summonBack: '分身归来', ultimate: '大招！', egg: '捡到史莱姆蛋', xp: '经验', comboSuffix: '连击',
    },
    toastPrefix: '史莱姆',
  },
  en: {
    title: 'SLIME ARENA',
    claude: 'Claude',
    doing: {
      edit: 'is editing code', write: 'is writing a file', bash: 'is running a command', read: 'is reading code',
      web: 'is searching the web', agent: 'summoned a helper', plan: 'is planning tasks', ask: 'is waiting for you',
      skill: 'is casting a skill', other: 'is casting', idle: 'awaits your order',
    },
    bossHp: 'Boss HP', boss: 'Boss', combo: 'Combo', kills: 'Kills', dmg: 'Dmg', turn: 'Turn',
    minions: 'Minions', cleared: 'cleared', broken: 'Boss broken! Finish it', won: 'Boss defeated!',
    waiting: 'No fight yet · give Claude a task', privacyOn: 'Stream mode: on', privacyOff: 'Stream mode: off',
    feed: 'Battle log', hidden: '(hidden)',
    ev: {
      encounter: 'A new boss appears!', hit: 'Hit · dmg', crit: 'CRIT! dmg', miss: 'Missed',
      testKill: 'Tests pass · minion slain!', minion: 'Minion down!', broken: 'Boss broken! Finish it',
      down: 'Boss defeated!', turnEnd: 'Turn complete', rank: 'rank', potion: 'Potion quaffed', loot: 'Loot',
      chest: 'Chest opened!', quest: 'Quest complete', badge: 'Badge unlocked', level: 'Level up!', prestige: 'Ascended!',
      choiceOpen: 'Your choice is needed', choiceMade: 'Choice made', plan: 'Battle plan drafted', planOk: 'Plan approved',
      summonBack: 'Helper returns', ultimate: 'Ultimate!', egg: 'Slime egg found', xp: 'XP', comboSuffix: 'combo',
    },
    toastPrefix: 'Slime',
  },
} as const

export const words = (lang: Lang) => WORDS[lang]

export function toolClass(tool: string): keyof (typeof WORDS)['zh']['doing'] {
  const t = tool.toLowerCase()
  if (/^(edit|multiedit|notebookedit)$/.test(t)) return 'edit'
  if (t === 'write') return 'write'
  if (/^(bash|powershell|bashoutput)$/.test(t)) return 'bash'
  if (/^(read|grep|glob|ls)$/.test(t)) return 'read'
  if (/^web/.test(t)) return 'web'
  if (/^(agent|task)$/.test(t)) return 'agent'
  if (/^(todowrite|taskcreate|taskupdate)$/.test(t)) return 'plan'
  if (/askuserquestion|exitplanmode/.test(t)) return 'ask'
  if (t === 'skill') return 'skill'
  return t ? 'other' : 'idle'
}

/** The one plain sentence a stranger reads first: who does what, how the boss is. */
export function headline(v: BattleView, lang: Lang): string {
  const w = words(lang)
  if (!v.hasFight) return w.waiting
  if (v.won) return `🏆 ${w.won}`
  const doing = v.inTurn ? w.doing[toolClass(v.tool)] : w.doing.idle
  const sep = lang === 'zh' ? ' ' : ' '
  const who = `${w.claude}${sep}${doing}`
  if (v.broken) return `${who} · ${w.broken}`
  return `${who} · ${w.bossHp} ${v.hp}%`
}

export function caption(ev: SlimeEv, lang: Lang, privacy: boolean): FeedItem | null {
  const e = words(lang).ev
  const t = num(ev.t)
  const dmg = Math.max(0, Math.round(num(ev.dmg)))
  const combo = Math.round(num(ev.combo))
  const comboTail = combo >= 3 ? ` · ${e.comboSuffix}×${combo}` : ''
  const sp = lang === 'zh' ? ' ' : ' '
  switch (ev.kind) {
    case 'encounter': {
      const name = privacy ? '' : clean(ev.bossName ?? ev.boss, 28)
      return { t, icon: '⚡', text: name ? `${e.encounter}${sp}${name}` : e.encounter, tone: 'boss' }
    }
    case 'resolve': {
      if (ev.kill) return { t, icon: '✅', text: e.testKill, tone: 'kill' }
      if (ev.hit === false) return { t, icon: '💨', text: e.miss, tone: 'miss' }
      if (dmg <= 0) return null
      const crit = isCrit(ev)
      return crit
        ? { t, icon: '💥', text: `${e.crit} ${dmg}${comboTail}`, tone: 'crit' }
        : { t, icon: '⚔', text: `${e.hit} ${dmg}${comboTail}`, tone: 'hit' }
    }
    case 'minion_down': {
      const who = privacy ? '' : clean(ev.minion, 20)
      return { t, icon: '✂', text: who ? `${e.minion}${sp}${who}` : e.minion, tone: 'kill' }
    }
    case 'boss_broken': return { t, icon: '💔', text: e.broken, tone: 'boss' }
    case 'boss_down': {
      const xp = Math.round(num(ev.xp))
      return { t, icon: '🏆', text: xp > 0 ? `${e.down} +${xp} ${e.xp}` : e.down, tone: 'boss' }
    }
    case 'turn_end': {
      const m = /Rank\s+([SABCD])/.exec(String(ev.text ?? ''))
      return { t, icon: '🏁', text: m ? `${e.turnEnd} · ${e.rank} ${m[1]}` : e.turnEnd, tone: 'info' }
    }
    case 'potion': return { t, icon: '🧪', text: e.potion, tone: 'info' }
    case 'loot_drop': {
      const xp = Math.round(num(ev.xp))
      return { t, icon: '🎁', text: xp > 0 ? `${e.loot} +${xp} ${e.xp}` : e.loot, tone: 'loot' }
    }
    case 'chest_open': return { t, icon: '🎁', text: e.chest, tone: 'loot' }
    case 'quest_done': return { t, icon: '🎯', text: e.quest, tone: 'loot' }
    case 'badge_unlocked': return { t, icon: '🏅', text: e.badge, tone: 'level' }
    case 'level_up': {
      const m = /Lv\s?(\d+)/i.exec(String(ev.text ?? ''))
      return { t, icon: '⭐', text: m ? `${e.level} Lv${m[1]}` : e.level, tone: 'level' }
    }
    case 'prestige': return { t, icon: '✦', text: e.prestige, tone: 'level' }
    case 'choice_open': return { t, icon: '❓', text: e.choiceOpen, tone: 'info' }
    case 'choice_made': return { t, icon: '👉', text: e.choiceMade, tone: 'info' }
    case 'plan_scroll': return { t, icon: '📜', text: e.plan, tone: 'info' }
    case 'plan_approved': return { t, icon: '✅', text: e.planOk, tone: 'info' }
    case 'summon_back': return { t, icon: '🐺', text: e.summonBack, tone: 'info' }
    case 'ultimate': return { t, icon: '🌟', text: e.ultimate, tone: 'crit' }
    case 'egg_drop': return { t, icon: '🥚', text: e.egg, tone: 'loot' }
    default: return null
  }
}

/** The events worth a toast: rare, big, and readable in a second. */
export function toastFor(ev: SlimeEv, lang: Lang, privacy: boolean): string | null {
  const k = ev.kind
  if (k !== 'encounter' && k !== 'boss_broken' && k !== 'boss_down' && k !== 'level_up' && k !== 'loot_drop' &&
      k !== 'chest_open' && k !== 'badge_unlocked' && k !== 'prestige' && k !== 'quest_done') return null
  const cap = caption(ev, lang, privacy)
  return cap ? `${cap.icon} ${cap.text}` : null
}

export const isCrit = (ev: SlimeEv): boolean => /CRIT/i.test(String(ev.text ?? '')) || num(ev.dmg) >= 50

// ── effects ──────────────────────────────────────────────────────────────────

export type Fx = {
  kind: 'bolt' | 'boom' | 'float' | 'flash' | 'hop' | 'pop' | 'confetti' | 'shake' | 'swing'
  t0: number
  dur: number
  color: number
  text: string
  seed: number
}

const TOOL_COLOR: Record<string, number> = {
  edit: 0xff8a3d, write: 0xffb347, bash: 0xff4d4d, read: 0x5cc8ff, web: 0x3ff0d0,
  agent: 0xb07cff, plan: 0xf7c948, ask: 0xf7c948, skill: 0xff6bd6, other: 0xfff1a8, idle: 0xfff1a8,
}

const fx = (kind: Fx['kind'], t0: number, dur: number, color = 0xffffff, text = '', seed = 0): Fx =>
  ({ kind, t0, dur, color, text, seed })

/** What one new event sets off in the arena, starting at `t` (seconds). */
export function fxFor(ev: SlimeEv, t: number): Fx[] {
  const seed = Math.round(num(ev.t)) % 997
  switch (ev.kind) {
    case 'cast': {
      const col = TOOL_COLOR[toolClass(String(ev.tool ?? ''))] ?? 0xfff1a8
      return [fx('hop', t, 0.4), fx('swing', t, 0.35), fx('bolt', t + 0.05, 0.5, col, '', seed)]
    }
    case 'resolve': {
      if (ev.kill) return [fx('float', t, 1.6, 0x7dff8a, 'KO!', seed), fx('confetti', t, 1.2, 0x7dff8a, '', seed)]
      const dmg = Math.max(0, Math.round(num(ev.dmg)))
      if (dmg <= 0) return []
      const crit = isCrit(ev)
      const out = [
        fx('boom', t, 0.45, crit ? 0xffe14d : 0xffa64d, '', seed),
        fx('flash', t, 0.12),
        fx('float', t, 1.4, crit ? 0xffe14d : 0xffffff, crit ? `CRIT ${dmg}` : `-${dmg}`, seed),
      ]
      if (crit) out.push(fx('shake', t, 0.35))
      if (num(ev.combo) >= 2) out.push(fx('pop', t, 0.5))
      return out
    }
    case 'minion_down': return [fx('confetti', t, 1.2, 0x7dff8a, '', seed), fx('float', t, 1.5, 0x7dff8a, 'KO!', seed)]
    case 'boss_broken': return [fx('shake', t, 0.7), fx('float', t, 1.8, 0xff5577, 'BREAK!', seed)]
    case 'boss_down': return [fx('confetti', t, 3.2, 0xffd84d, '', seed), fx('flash', t, 0.15)]
    case 'level_up': return [fx('float', t, 2, 0x6ff0ff, 'LV UP', seed), fx('confetti', t, 1.5, 0x6ff0ff, '', seed)]
    case 'loot_drop':
    case 'chest_open': return [fx('float', t, 1.8, 0xffd84d, `+${Math.max(0, Math.round(num(ev.xp)))} XP`, seed)]
    case 'encounter': return [fx('shake', t, 0.5), fx('float', t, 1.8, 0xff7a7a, 'BOSS!', seed)]
    default: return []
  }
}

/** Keeps flashes at three a second at most, as the arena's governor does. */
export function governFlashes(list: Fx[]): Fx[] {
  let last = -Infinity
  return list.filter(f => {
    if (f.kind !== 'flash') return true
    if (f.t0 - last < 0.34) return false
    last = f.t0
    return true
  })
}

// ── the scene ────────────────────────────────────────────────────────────────

const hash = (s: string): number => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

export function bossColor(name: string): number {
  const hues = [282, 200, 330, 150, 18, 260, 175]
  return hsl(hues[hash(name || 'boss') % hues.length] ?? 282, 0.62, 0.52)
}

export type Scene = {
  view: BattleView
  /** Seconds, any origin; drives the idle motion. */
  t: number
  fx: readonly Fx[]
  /** The HP the ghost bar trails at (eases down to view.hp). */
  ghostHp: number
}

/** The arena: sky, ground, hero, minions, boss, effects, combo. */
export function drawArena(c: Canvas, s: Scene): void {
  const { w: W, h: H } = c
  const v = s.view
  const t = s.t
  const mood = v.won ? 'won' : v.broken ? 'broken' : 'normal'
  const skyTop = mood === 'won' ? 0x141a46 : mood === 'broken' ? 0x2a0b1d : 0x0d1233
  const skyLow = mood === 'won' ? 0x8a4b2a : mood === 'broken' ? 0x601a36 : 0x33215e
  const groundY = H - Math.max(3, Math.round(H * 0.2))
  for (let y = 0; y < H; y++) {
    const col = y < groundY ? mix(skyTop, skyLow, y / groundY) : mix(0x22422f, 0x0d1a13, (y - groundY) / Math.max(1, H - groundY))
    for (let x = 0; x < W; x++) put(c, x, y, col)
  }
  // stars
  for (let i = 0; i < Math.max(8, Math.round(W / 4)); i++) {
    const hx = hash(`s${i}`)
    const x = hx % W
    const y = (hx >>> 8) % Math.max(1, Math.round(groundY * 0.6))
    const tw = 0.5 + 0.5 * Math.sin(t * 2.1 + i * 1.7)
    blend(c, x, y, 0xffffff, 0.25 + 0.6 * tw)
  }
  // far hills
  for (let x = 0; x < W; x++) {
    const hgt = Math.round(2 + 1.6 * Math.sin(x * 0.19) + 1.2 * Math.sin(x * 0.07 + 1.3))
    for (let y = groundY - hgt; y < groundY; y++) put(c, x, y, mix(skyLow, 0x05040c, 0.45))
  }
  for (let x = 0; x < W; x++) put(c, x, groundY, 0x3f7a55)
  for (let i = 0; i < W / 3; i++) {
    const hx = hash(`g${i}`)
    put(c, hx % W, groundY + 1 + ((hx >>> 9) % Math.max(1, H - groundY - 1)), 0x2c5a3d)
  }

  const shakeFx = s.fx.find(f => f.kind === 'shake' && t - f.t0 < f.dur && t >= f.t0)
  const shake = shakeFx ? Math.round(Math.sin(t * 60) * 1.4) : 0
  const hitFx = s.fx.find(f => f.kind === 'flash' && t - f.t0 < f.dur && t >= f.t0)
  const hopFx = s.fx.find(f => f.kind === 'hop' && t - f.t0 < f.dur && t >= f.t0)
  const swingFx = s.fx.find(f => f.kind === 'swing' && t - f.t0 < f.dur && t >= f.t0)

  // hero (Claude's slime)
  const heroH = Math.max(5, Math.round(H * 0.24))
  const heroW = Math.round(heroH * 1.35)
  const heroX = Math.max(heroW / 2 + 1, Math.round(W * 0.13))
  const hop = hopFx ? Math.round(Math.sin(((t - hopFx.t0) / hopFx.dur) * Math.PI) * Math.max(2, H * 0.1)) : 0
  const breathe = Math.sin(t * 3) > 0.6 ? 1 : 0
  drawSlime(c, heroX, groundY - hop, heroW, heroH - breathe, { body: 0xd97757, eyes: v.won ? 'happy' : 'open', mouth: 'smile', look: 1 })
  drawSword(c, heroX + heroW / 2 + 1, groundY - hop - heroH * 0.45, Math.max(4, Math.round(heroH * 0.9)),
    swingFx ? (t - swingFx.t0) / swingFx.dur : 0)

  // boss
  const bossH = Math.max(8, Math.round(H * 0.6))
  const bossW = Math.min(Math.round(W * 0.36), Math.round(bossH * 1.45))
  const bossX = Math.round(W * 0.74) + shake
  if (v.hasFight && !v.won) {
    const bob = Math.round(Math.sin(t * 2.4) * 0.9)
    const squash = hitFx ? 0.12 : 0
    drawSlime(c, bossX, groundY, bossW * (1 + squash), bossH * (1 - squash) + bob, {
      body: v.broken ? mix(bossColor(v.bossName), 0xff2244, 0.35) : bossColor(v.bossName),
      eyes: v.broken ? 'dizzy' : 'angry', mouth: v.broken ? 'o' : 'teeth', crown: true, cracks: v.broken,
      flash: !!hitFx, look: -1,
    })
  } else if (v.won) {
    drawSlime(c, bossX, groundY, bossW * 1.25, Math.max(3, Math.round(bossH * 0.3)), { body: 0x4a4f5c, eyes: 'x', mouth: 'none' })
  } else {
    // no fight yet: a sleepy slime waits for a task
    drawSlime(c, bossX, groundY, bossW * 0.8, bossH * 0.7, { body: 0x6c7a96, eyes: 'sleep', mouth: 'none' })
    drawText(c, 'Z', bossX + bossW * 0.35, groundY - bossH * 0.7 - 6 - Math.round((t * 2) % 3), 0xcfd8ff, 0x101020)
  }

  // minions: the todo list, between hero and boss
  const live = v.todos.slice(0, 8)
  if (live.length) {
    const mw = Math.max(5, Math.round(H * 0.17))
    const mh = Math.max(4, Math.round(mw * 0.75))
    const x0 = heroX + heroW / 2 + Math.max(5, W * 0.08)
    const x1 = bossX - bossW / 2 - mw
    const step = live.length > 1 ? Math.min(mw + 3, (x1 - x0) / (live.length - 1)) : 0
    live.forEach((todo, i) => {
      const x = x0 + step * i
      if (todo.status === 'completed') {
        drawSlime(c, x, groundY, mw + 1, 2, { body: 0x50566a, eyes: 'none', mouth: 'none' })
      } else {
        const active = todo.status === 'in_progress'
        const b = active ? Math.round(Math.abs(Math.sin(t * 5 + i)) * 2) : Math.round(Math.abs(Math.sin(t * 2 + i)) * 0.8)
        drawSlime(c, x, groundY - b, mw, mh, { body: active ? 0xf2b134 : 0x46c35a, eyes: active ? 'angry' : 'open', mouth: 'none', look: -1 })
      }
    })
  }

  // effects
  const bossTop = groundY - bossH
  for (const f of s.fx) {
    const p = (t - f.t0) / f.dur
    if (p < 0 || p >= 1) continue
    if (f.kind === 'bolt') {
      const sx = heroX + heroW / 2 + 2
      const sy = groundY - heroH * 0.6
      const ex = bossX - bossW / 2
      const ey = groundY - bossH * 0.5
      for (let k = 0; k < 6; k++) {
        const q = p - k * 0.04
        if (q < 0) continue
        const x = sx + (ex - sx) * q
        const y = sy + (ey - sy) * q - Math.sin(q * Math.PI) * H * 0.18
        const a = 1 - k / 6
        ellipse(c, x, y, k === 0 ? 1.6 : 1, k === 0 ? 1.4 : 0.8, k === 0 ? 0xffffff : f.color, a)
        if (k === 0) ellipse(c, x, y, 2.6, 2.2, f.color, 0.45)
      }
    } else if (f.kind === 'boom') {
      const r = 2 + p * Math.max(5, bossH * 0.45)
      const cx = bossX - bossW * 0.25
      const cy = groundY - bossH * 0.5
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 + f.seed
        blend(c, cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.8, k % 2 ? f.color : 0xffffff, 1 - p)
      }
      ellipse(c, cx, cy, r * 0.45, r * 0.38, f.color, (1 - p) * 0.55)
    } else if (f.kind === 'confetti') {
      const cols = [f.color, 0xffffff, 0xff6bd6, 0x5cc8ff, 0xffd84d]
      for (let k = 0; k < 26; k++) {
        const hk = hash(`${f.seed}-${k}`)
        const ang = ((hk % 360) / 180) * Math.PI
        const sp = 0.4 + ((hk >>> 9) % 100) / 100
        const x = bossX + Math.cos(ang) * sp * W * 0.3 * p
        const y = bossTop + bossH * 0.3 - Math.sin(ang) * sp * H * 0.45 * p + p * p * H * 0.6
        put(c, x, y, cols[k % cols.length] ?? 0xffffff)
      }
    } else if (f.kind === 'float') {
      const tw = textWidth(f.text)
      const x = Math.min(W - tw - 1, Math.max(1, Math.round(bossX - tw / 2 + ((f.seed % 7) - 3))))
      const y = Math.round(bossTop - 2 - p * Math.max(4, H * 0.22))
      const fade = p > 0.7 ? 1 - (p - 0.7) / 0.3 : 1
      if (fade > 0.15) drawText(c, f.text, x, Math.max(0, y), f.color, 0x10060c)
    }
  }

  // combo, top-left, big
  if (v.combo >= 2 && !v.won) {
    const pop = s.fx.some(f => f.kind === 'pop' && t - f.t0 < f.dur && t >= f.t0)
    const label = `x${v.combo}`
    const flame = (row: number): number => mix(0xfff27a, 0xff4d1a, row / 6)
    drawText(c, label, 2, pop ? 1 : 2, pop ? 0xffffff : flame, 0x1a0606)
  }
  if (v.won) {
    const msg = 'WIN!'
    drawText(c, msg, Math.round(W / 2 - textWidth(msg) / 2), 2, (row: number) => mix(0xfff6b0, 0xffb300, row / 6), 0x2a1600)
  }
}

/** The HP bar: a framed gradient with a pale ghost that trails each hit, and the big number. */
export function drawHpBar(c: Canvas, hp: number, ghostHp: number, broken: boolean, t: number): void {
  const { w: W, h: H } = c
  const label = `${hp}%`
  const numW = textWidth('100%')
  const hpW = textWidth('HP')
  const barX = hpW + 4
  const barW = Math.max(6, W - numW - barX - 3)
  const barY = Math.max(0, Math.floor((H - 7) / 2))
  const barH = Math.min(7, H)
  drawText(c, 'HP', 2, barY, (row: number) => mix(0xffb3c1, 0xff4d6d, row / 6), 0x0b0b14)
  // frame + trough
  rect(c, barX - 1, barY - 1, barW + 2, barH + 2, 0x0b0b14)
  rect(c, barX, barY, barW, barH, 0x8a7aa6)
  rect(c, barX + 1, barY + 1, barW - 2, barH - 2, 0x1c1626)
  const inner = barW - 2
  const fillW = Math.round((inner * hp) / 100)
  const ghostW = Math.round((inner * Math.max(hp, ghostHp)) / 100)
  for (let x = 0; x < ghostW; x++) {
    for (let y = 0; y < barH - 2; y++) {
      const px = barX + 1 + x
      const py = barY + 1 + y
      if (x >= fillW) {
        put(c, px, py, 0xfff0f0)
        continue
      }
      const base = hp > 50 ? mix(0x39d353, 0xb7f34a, x / Math.max(1, inner)) : hp > 25 ? 0xf2b134 : 0xff3b3b
      const lit = y === 0 ? mix(base, 0xffffff, 0.45) : y >= barH - 3 ? shade(base, 0.7) : base
      const pulse = broken ? 0.75 + 0.25 * Math.sin(t * 8) : 1
      put(c, px, py, shade(lit, pulse))
    }
  }
  // ticks every 25%
  for (const q of [0.25, 0.5, 0.75]) put(c, barX + 1 + Math.round(inner * q), barY + barH - 2, 0x0b0b14)
  const numCol = hp > 50 ? 0xffffff : hp > 25 ? 0xffe08a : 0xff8a8a
  drawText(c, label, W - numW - 1 + (numW - textWidth(label)), barY, numCol, 0x0b0b14)
}

/** The same pixels as an SVG of row runs, for surfaces with no Raster (desktop, vscode, mobile). */
export function toSvg(c: Canvas): string {
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${c.w} ${c.h}" shape-rendering="crispEdges">`,
  ]
  for (let y = 0; y < c.h; y++) {
    let x = 0
    while (x < c.w) {
      const col = snap5(get(c, x, y))
      let run = 1
      while (x + run < c.w && snap5(get(c, x + run, y)) === col) run++
      if (col !== CLEAR) {
        parts.push(`<rect x="${x}" y="${y}" width="${run}" height="1" fill="#${col.toString(16).padStart(6, '0')}"/>`)
      }
      x += run
    }
  }
  parts.push('</svg>')
  return parts.join('')
}

/** A one-row HP bar for the band above the prompt (2 pixels tall). */
export function drawBandBar(c: Canvas, hp: number, broken: boolean): void {
  const fill = Math.round((c.w * Math.max(0, Math.min(100, hp))) / 100)
  const base = broken ? 0xff3b6b : hp > 50 ? 0x39d353 : hp > 25 ? 0xf2b134 : 0xff3b3b
  for (let x = 0; x < c.w; x++) {
    const on = x < fill
    put(c, x, 0, on ? mix(base, 0xffffff, 0.25) : 0x3a3346)
    put(c, x, 1, on ? shade(base, 0.72) : 0x241f2e)
  }
}
