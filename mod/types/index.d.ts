// The slime-panel mod's state contract: what its drawings read.

export type Lang = 'zh' | 'en'

export type Tone = 'hit' | 'crit' | 'kill' | 'boss' | 'info' | 'loot' | 'level' | 'miss'

/** One line of the kill feed, already worded (no event text is shown raw). */
export type FeedItem = { t: number; icon: string; text: string; tone: Tone }

/** A todo as a minion: its status, and its label (hidden in stream mode). */
export type Todo = { status: 'pending' | 'in_progress' | 'completed'; label: string }

/** The fight as the panel shows it, built from Slime's snapshot + event stream. */
export type BattleView = {
  hasFight: boolean
  sessionId: string
  bossName: string
  hp: number
  broken: boolean
  won: boolean
  combo: number
  kills: number
  dmg: number
  turn: number
  inTurn: boolean
  todos: Todo[]
  tool: string
  feed: FeedItem[]
  updated: number
}

declare module 'claude-code' {
  interface PluginState {
    'slime-panel': {
      view: BattleView
      /** Stream mode: hides boss names, todo text and file names. */
      privacy: boolean
      lang: Lang
      bandHidden: boolean
    }
  }
}
