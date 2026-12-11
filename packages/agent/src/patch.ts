import * as Y from 'yjs'
import { AGENT_ORIGIN, EVENTS_KEY, type HunkEvent } from './protocol.ts'
import { changedRanges, lineAt, lineOffsets, overlaps, type Range } from './diff.ts'

/**
 * A search/replace edit, produced by the model against the document as it was at capture
 * time. Search/replace rather than line-number diffs on purpose: the text itself is a
 * second, content-based way to re-locate the edit once the positions have moved.
 */
export interface Hunk {
  /** 1-based line in the captured document where `find` begins. */
  baseLine: number
  find: string
  replace: string
  summary: string
}

/**
 * A snapshot of the document taken *before* the model call, holding a relative position
 * for the start of every line.
 *
 * This is the crux of the whole project. A relative position in Yjs names a place in the
 * document by the character it sits next to, not by an integer offset, so it survives
 * concurrent insertions and deletions elsewhere. Capturing them up front is what lets a
 * patch computed against a stale version be re-aimed at the live one. Capture after the
 * model call and there is nothing left to re-aim.
 */
export interface Capture {
  base: string
  /** Index i holds the anchor for base line i + 1. */
  anchors: Y.RelativePosition[]
}

export const capture = (ytext: Y.Text): Capture => {
  const base = ytext.toString()
  const anchors = lineOffsets(base).map((offset) =>
    // assoc 1 binds the anchor to the character that follows it, so text inserted
    // immediately above a line does not drag the anchor along with it.
    Y.createRelativePositionFromTypeIndex(ytext, offset, 1),
  )
  return { base, anchors }
}

export type Decision =
  | { kind: 'apply'; hunk: Hunk; target: Range; rebasedLine: number }
  | { kind: 'reject'; hunk: Hunk; reason: string }

const describeCollision = (current: string, edit: Range): string => {
  const from = lineAt(current, edit.start)
  // The range ends at the start of the following line, so step back inside it before
  // naming the last line the human touched.
  const to = lineAt(current, Math.max(edit.start, edit.end - 1))
  return from === to ? `you were editing line ${from}` : `you were editing lines ${from} to ${to}`
}

/** How far either side of the anchor to look before searching the whole document. */
const SEARCH_WINDOW = 2000

const occurrences = (haystack: string, needle: string, from = 0, to = haystack.length): number[] => {
  const found: number[] = []
  if (needle.length === 0) return found
  let at = haystack.indexOf(needle, from)
  while (at !== -1 && at < to) {
    found.push(at)
    at = haystack.indexOf(needle, at + 1)
  }
  return found
}

/**
 * Decide, for each hunk, where it should land in the live document — or that it should not
 * land at all.
 *
 * The policy on a collision is always the same: the human wins. A hunk whose target the
 * human has touched is dropped and reported, never applied over the top. Losing a
 * suggestion costs the user one retry; losing their keystrokes costs their trust.
 */
export const planRebase = (doc: Y.Doc, ytext: Y.Text, snapshot: Capture, hunks: Hunk[]): Decision[] => {
  const current = ytext.toString()
  const humanEdits = changedRanges(snapshot.base, current)
  const decisions: Decision[] = []
  const claimed: Range[] = []

  for (const hunk of hunks) {
    const anchor = snapshot.anchors[hunk.baseLine - 1]
    const resolved = anchor
      ? Y.createAbsolutePositionFromRelativePosition(anchor, doc)
      : null

    if (!resolved || resolved.type !== ytext) {
      decisions.push({ kind: 'reject', hunk, reason: `line ${hunk.baseLine} no longer exists` })
      continue
    }

    let start = -1
    if (current.startsWith(hunk.find, resolved.index)) {
      // The common case: the anchor still points straight at the text the model read.
      start = resolved.index
    } else {
      // The anchor moved but the text may still be intact nearby, then anywhere. Only an
      // unambiguous single match is trusted — two candidates means guessing, and guessing
      // is how agents overwrite the wrong function.
      const near = occurrences(
        current,
        hunk.find,
        Math.max(0, resolved.index - SEARCH_WINDOW),
        Math.min(current.length, resolved.index + SEARCH_WINDOW),
      )
      const candidates = near.length > 0 ? near : occurrences(current, hunk.find)
      if (candidates.length === 1) start = candidates[0]!
      else {
        // The usual reason the text is gone is that the human rewrote it. Say so, rather
        // than reporting the symptom — the anchor still knows where to look.
        const where: Range = { start: resolved.index, end: resolved.index + hunk.find.length }
        const culprit = candidates.length === 0 ? humanEdits.find((r) => overlaps(r, where)) : undefined
        decisions.push({
          kind: 'reject',
          hunk,
          reason: culprit
            ? describeCollision(current, culprit)
            : candidates.length === 0
              ? 'the text it matched has changed'
              : 'the text it matched now appears in more than one place',
        })
        continue
      }
    }

    const target: Range = { start, end: start + hunk.find.length }

    const collision = humanEdits.find((r) => overlaps(r, target))
    if (collision) {
      decisions.push({ kind: 'reject', hunk, reason: describeCollision(current, collision) })
      continue
    }

    if (claimed.some((r) => overlaps(r, target))) {
      decisions.push({ kind: 'reject', hunk, reason: 'it overlaps another hunk in the same patch' })
      continue
    }

    claimed.push(target)
    decisions.push({ kind: 'apply', hunk, target, rebasedLine: lineAt(current, start) })
  }

  return decisions
}

/**
 * Apply the surviving hunks in one transaction stamped with the agent's origin, and append
 * the outcome of every hunk to the shared rebase log.
 *
 * Applied back to front so that each edit lands before anything ahead of it has shifted the
 * offsets behind it.
 */
export const applyRebased = (doc: Y.Doc, ytext: Y.Text, decisions: Decision[]): HunkEvent[] => {
  const events: HunkEvent[] = decisions.map((d) =>
    d.kind === 'apply'
      ? {
          outcome: 'applied' as const,
          baseLine: d.hunk.baseLine,
          rebasedLine: d.rebasedLine,
          summary: d.hunk.summary,
          at: Date.now(),
        }
      : {
          outcome: 'rejected' as const,
          baseLine: d.hunk.baseLine,
          summary: d.hunk.summary,
          reason: d.reason,
          at: Date.now(),
        },
  )

  const toApply = decisions
    .filter((d): d is Extract<Decision, { kind: 'apply' }> => d.kind === 'apply')
    .sort((a, b) => b.target.start - a.target.start)

  doc.transact(() => {
    for (const { target, hunk } of toApply) {
      ytext.delete(target.start, target.end - target.start)
      if (hunk.replace.length > 0) ytext.insert(target.start, hunk.replace)
    }
    doc.getArray<HunkEvent>(EVENTS_KEY).push(events)
  }, AGENT_ORIGIN)

  return events
}

/** Capture, rebase, apply. The whole loop, minus the model. */
export const patch = (doc: Y.Doc, ytext: Y.Text, snapshot: Capture, hunks: Hunk[]): HunkEvent[] =>
  applyRebased(doc, ytext, planRebase(doc, ytext, snapshot, hunks))
