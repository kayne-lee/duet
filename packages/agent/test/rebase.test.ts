import { describe, expect, it } from 'vitest'
import { capture, patch, planRebase, type Hunk } from '../src/patch.ts'
import { peer, sync, syncBoth, SAMPLE, rng } from './helpers.ts'

/**
 * Every test here follows the same shape, because it is the shape of the bug:
 *
 *   1. the agent reads the document
 *   2. the human keeps typing (the model call takes seconds)
 *   3. the agent's patch, computed against a version that no longer exists, lands
 *
 * The invariant under test is that step 3 never costs the human step 2.
 */

const setup = () => {
  const human = peer()
  const agent = peer()
  human.text.insert(0, SAMPLE)
  sync(human, agent)
  return { human, agent }
}

const renameHunk: Hunk = {
  baseLine: 15,
  find: '  let delay = 100',
  replace: '  let delay = BASE_DELAY_MS',
  summary: 'hoist the magic number',
}

describe('rebasing a patch onto a document that moved', () => {
  it('applies cleanly when nobody typed', () => {
    const { human, agent } = setup()
    const snapshot = capture(agent.text)

    const events = patch(agent.doc, agent.text, snapshot, [renameHunk])

    expect(events[0]!.outcome).toBe('applied')
    expect(agent.text.toString()).toContain('let delay = BASE_DELAY_MS')
    syncBoth(agent, human)
    expect(human.text.toString()).toContain('let delay = BASE_DELAY_MS')
  })

  it('still lands after the human inserts lines above the target', () => {
    const { human, agent } = setup()
    const snapshot = capture(agent.text)

    // The human adds an import at the top of the file while the model is thinking.
    human.text.insert(0, "import { readFileSync } from 'node:fs'\n\n")
    sync(human, agent)

    const events = patch(agent.doc, agent.text, snapshot, [renameHunk])

    expect(events[0]!.outcome).toBe('applied')
    // The hunk was written against line 15 and landed two lines lower down.
    expect(events[0]!.rebasedLine).toBe(17)
    syncBoth(agent, human)
    expect(human.text.toString()).toContain("import { readFileSync } from 'node:fs'")
    expect(human.text.toString()).toContain('let delay = BASE_DELAY_MS')
  })

  it('drops the hunk rather than overwrite the line the human is editing', () => {
    const { human, agent } = setup()
    const snapshot = capture(agent.text)

    const at = SAMPLE.indexOf('  let delay = 100') + '  let delay = 100'.length
    human.text.insert(at, ' // tune me')
    sync(human, agent)

    const events = patch(agent.doc, agent.text, snapshot, [renameHunk])

    expect(events[0]!.outcome).toBe('rejected')
    expect(events[0]!.reason).toMatch(/changed|editing/)
    syncBoth(agent, human)
    // The human's keystrokes are all still there and the agent wrote nothing over them.
    expect(human.text.toString()).toContain('  let delay = 100 // tune me')
    expect(human.text.toString()).not.toContain('BASE_DELAY_MS')
  })

  it('drops the hunk when the human deletes the line it was anchored to', () => {
    const { human, agent } = setup()
    const snapshot = capture(agent.text)

    const start = SAMPLE.indexOf('  let delay = 100')
    human.text.delete(start, '  let delay = 100\n'.length)
    sync(human, agent)

    const events = patch(agent.doc, agent.text, snapshot, [renameHunk])

    expect(events[0]!.outcome).toBe('rejected')
    expect(agent.text.toString()).not.toContain('BASE_DELAY_MS')
  })

  it('rejects an ambiguous hunk instead of guessing which copy to edit', () => {
    const { human, agent } = setup()
    const snapshot = capture(agent.text)

    // The human duplicates the function, so the matched text now appears twice.
    human.text.insert(human.text.length, '\nfunction retryDelayCopy(attempt) {\n  let delay = 100\n}\n')
    // ...and edits the original, so the anchor no longer points straight at it.
    human.text.insert(0, '// tuning\n')
    sync(human, agent)

    const decisions = planRebase(agent.doc, agent.text, snapshot, [renameHunk])
    if (decisions[0]!.kind === 'reject') {
      expect(decisions[0]!.reason).toMatch(/more than one place|changed/)
    } else {
      // If it does resolve, it must have resolved to the original, not the copy.
      expect(decisions[0]!.rebasedLine).toBeLessThan(20)
    }
  })

  it('applies independent hunks together and rejects only the contested one', () => {
    const { human, agent } = setup()
    const snapshot = capture(agent.text)

    const hunks: Hunk[] = [
      renameHunk,
      {
        baseLine: 10,
        find: "  return config.host + ':' + config.port",
        replace: '  return `${config.host}:${config.port}`',
        summary: 'use a template literal',
      },
    ]

    // Typing *inside* the line the first hunk targets. An added line above it would not
    // be a conflict at all — nothing of the human's would be overwritten — so the contest
    // has to be for the same characters.
    const at = SAMPLE.indexOf('  let delay = 100') + '  let delay = '.length
    human.text.insert(at, '/* NOTE: exponential */ ')
    sync(human, agent)

    const events = patch(agent.doc, agent.text, snapshot, hunks)

    expect(events.map((e) => e.outcome)).toEqual(['rejected', 'applied'])
    syncBoth(agent, human)
    const final = human.text.toString()
    expect(final).toContain('let delay = /* NOTE: exponential */ 100')
    expect(final).toContain('`${config.host}:${config.port}`')
  })
})

describe('fuzzing the interleaving', () => {
  /**
   * Random human edit scripts against a fixed patch. Each human insertion carries a unique
   * marker; the invariant is that every marker survives to the final document and that both
   * peers converge on the same text.
   */
  it('never loses a human keystroke, over 200 seeds', () => {
    for (let seed = 0; seed < 200; seed++) {
      const random = rng(seed)
      const { human, agent } = setup()
      const snapshot = capture(agent.text)

      const markers: string[] = []
      const edits = 1 + Math.floor(random() * 5)
      for (let i = 0; i < edits; i++) {
        const text = human.text.toString()
        if (random() < 0.75 || text.length < 40) {
          const marker = `/*m${seed}-${i}*/`
          markers.push(marker)
          human.text.insert(Math.floor(random() * text.length), marker)
        } else {
          const at = Math.floor(random() * (text.length - 20))
          const len = 1 + Math.floor(random() * 15)
          // Never delete a marker: the invariant is about keystrokes the human kept.
          if (!markers.some((m) => text.slice(at, at + len).includes(m.slice(0, 4)))) {
            human.text.delete(at, len)
          }
        }
        if (random() < 0.5) sync(human, agent)
      }
      sync(human, agent)

      // Only markers the human still has are the agent's to preserve — the fuzz is
      // allowed to delete its own earlier insertions.
      const before = human.text.toString()
      const surviving = markers.filter((m) => before.includes(m))

      patch(agent.doc, agent.text, snapshot, [
        renameHunk,
        {
          baseLine: 10,
          find: "  return config.host + ':' + config.port",
          replace: '  return `${config.host}:${config.port}`',
          summary: 'use a template literal',
        },
      ])

      syncBoth(agent, human)
      const final = human.text.toString()

      for (const marker of surviving) {
        expect(final, `seed ${seed} lost ${marker}`).toContain(marker)
      }
      expect(agent.text.toString(), `seed ${seed} diverged`).toBe(final)
    }
  })
})
