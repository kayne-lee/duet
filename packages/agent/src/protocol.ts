/**
 * The contract between the editor and the agent. Both are peers on the same Y.Doc,
 * so "the protocol" is just the shape of the shared types plus the origin tag the
 * agent stamps on its transactions.
 */

/** The collaboratively edited file. */
export const TEXT_KEY = 'file'

/** Append-only log of what the agent tried and what survived the rebase. */
export const EVENTS_KEY = 'events'

/**
 * Origin tag on every transaction the agent commits. The editor's UndoManager
 * deliberately does not track it, so a human pressing Ctrl-Z never undoes the
 * agent's work and vice versa.
 */
export const AGENT_ORIGIN = 'agent'

export type AgentStatus = 'idle' | 'reading' | 'thinking' | 'patching'

/** Awareness state the agent publishes so humans can watch it work. */
export interface AgentPresence {
  user: { name: string; color: string; colorLight: string }
  status: AgentStatus
  instruction?: string
}

export type HunkOutcome = 'applied' | 'rejected'

/** One entry in the rebase log, written after a run resolves. */
export interface HunkEvent {
  outcome: HunkOutcome
  /** Line number in the document as the agent read it, 1-based. */
  baseLine: number
  /** Line number the hunk actually landed on after rebasing, 1-based. */
  rebasedLine?: number
  summary: string
  /** Present on rejections: why the hunk was dropped instead of applied. */
  reason?: string
  at: number
}
