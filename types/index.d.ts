export type Status = 'idle' | 'working'
export type Style = 'detailed' | 'short' | 'steps'

/** One rewrite: the draft before it, the text it put in the box, and what it added. */
export type Rewrite = { before: string; after: string; changes: string[]; assumptions: string[] }

export type Panel = { isOpen: boolean; lines: string[] }

declare module 'claude-code' {
  interface PluginState {
    'prompt-master': {
      /** 'working' while Haiku is rewriting the draft. */
      status: Status
      /** The last few rewrites, newest first, for Undo and history. */
      history: Rewrite[]
      /** How the next rewrite is written. */
      style: Style
      /** A hint about the draft in the box, or ''. */
      hint: string
      /** The "what changed" panel. */
      panel: Panel
    }
  }
}
