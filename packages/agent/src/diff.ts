/**
 * Line-level diff, used for one specific job: working out which parts of the document a
 * human changed while the model was thinking, expressed in coordinates of the *current*
 * text so those ranges can be compared against where the agent wants to write.
 */

export interface Range {
  /** Character offset, inclusive. */
  start: number
  /** Character offset, exclusive. */
  end: number
}

export const overlaps = (a: Range, b: Range): boolean => {
  // Zero-width ranges (a pure deletion leaves no characters behind) still count as a
  // collision when they fall inside the other range, otherwise a hunk could be applied
  // straight over the spot where a human just deleted a line.
  if (a.start === a.end) return b.start <= a.start && a.start <= b.end
  if (b.start === b.end) return a.start <= b.start && b.start <= a.end
  return a.start < b.end && b.start < a.end
}

/** Split into lines, remembering where each one starts in the original string. */
export const lineOffsets = (text: string): number[] => {
  const offsets = [0]
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') offsets.push(i + 1)
  }
  return offsets
}

/** 1-based line number containing a character offset. */
export const lineAt = (text: string, offset: number): number => {
  const offsets = lineOffsets(text)
  let line = 1
  for (let i = 0; i < offsets.length; i++) {
    if (offsets[i]! <= offset) line = i + 1
    else break
  }
  return line
}

/**
 * Ranges of `current` that differ from `base`, at line granularity.
 *
 * A longest-common-subsequence walk over lines. The documents here are single files
 * being edited by hand, so the quadratic table is not worth avoiding.
 */
export const changedRanges = (base: string, current: string): Range[] => {
  const a = base.split('\n')
  const b = current.split('\n')
  const bOffsets = lineOffsets(current)

  // dp[i][j] = length of the LCS of a[i..] and b[j..]
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
    }
  }

  const ranges: Range[] = []
  let pending: Range | null = null
  const endOfLine = (line: number): number => {
    const start = bOffsets[line] ?? current.length
    return line + 1 < bOffsets.length ? bOffsets[line + 1]! : current.length
  }
  const flush = () => {
    if (pending) ranges.push(pending)
    pending = null
  }
  const touch = (start: number, end: number) => {
    if (pending && pending.end >= start) pending.end = Math.max(pending.end, end)
    else {
      flush()
      pending = { start, end }
    }
  }

  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      flush()
      i++
      j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      // A line of `base` is gone. It leaves no characters in `current`, so record the
      // seam it collapsed to.
      const at = bOffsets[j] ?? current.length
      touch(at, at)
      i++
    } else {
      // A line of `current` is new.
      touch(bOffsets[j] ?? current.length, endOfLine(j))
      j++
    }
  }
  while (i < a.length) {
    const at = bOffsets[Math.min(j, b.length - 1)] ?? current.length
    touch(at, at)
    i++
  }
  while (j < b.length) {
    touch(bOffsets[j] ?? current.length, endOfLine(j))
    j++
  }
  flush()

  return ranges
}
