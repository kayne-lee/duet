import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { defaultKeymap } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import { capture, planRebase, applyRebased, type Hunk, type Decision } from '@duet/agent/patch.ts'
import { TEXT_KEY } from '@duet/agent/protocol.ts'
import { SAMPLE_FILE } from '@duet/server/sample.ts'

/**
 * The same canned patch as `--stub` in the CLI, against the same sample file the relay
 * seeds every room with. Only the model is missing; the rebase below is duet's own code.
 */
const HUNKS: Hunk[] = [
  { baseLine: 25, find: '  let delay = 100', replace: '  let delay = BASE_DELAY_MS', summary: 'Name the magic number' },
  {
    baseLine: 21,
    find: "  return config.host + ':' + config.port",
    replace: '  return `${config.host}:${config.port}`',
    summary: 'Use a template literal',
  },
  {
    baseLine: 3,
    find: 'export function loadConfig(path) {',
    replace: 'export function loadConfig(path: string) {',
    summary: 'Type the parameter',
  },
]

const THINK_SECONDS = 8
/** Each page sets the two voices' colours in CSS (--you, --you-wash, --agent, --agent-wash). */
const voice = (name: string, fallback: string, fallbackWash: string) => {
  const css = getComputedStyle(document.documentElement)
  const color = css.getPropertyValue(`--${name}`).trim() || fallback
  const colorLight = css.getPropertyValue(`--${name}-wash`).trim() || fallbackWash
  return { name, color, colorLight }
}
let YOU = { name: 'you', color: '#0f7f88', colorLight: '#0f7f8826' }
let AGENT = { name: 'agent', color: '#b7791f', colorLight: '#e0af6855' }

interface Peer {
  doc: Y.Doc
  text: Y.Text
  awareness: Awareness
}

const peer = (): Peer => {
  const doc = new Y.Doc()
  return { doc, text: doc.getText(TEXT_KEY), awareness: new Awareness(doc) }
}

/** Stand in for the relay: forward every document and presence update to the other peer. */
const connect = (a: Peer, b: Peer): (() => void) => {
  const unhooks = [
    [a, b],
    [b, a],
  ].flatMap(([from, to]) => {
    const onDoc = (update: Uint8Array, origin: unknown) => {
      if (origin !== 'relay') Y.applyUpdate(to!.doc, update, 'relay')
    }
    const onPresence = (
      { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown,
    ) => {
      if (origin === 'relay') return
      const changed = [...added, ...updated, ...removed]
      applyAwarenessUpdate(to!.awareness, encodeAwarenessUpdate(from!.awareness, changed), 'relay')
    }
    from!.doc.on('update', onDoc)
    from!.awareness.on('update', onPresence)
    return [() => from!.doc.off('update', onDoc), () => from!.awareness.off('update', onPresence)]
  })
  return () => unhooks.forEach((off) => off())
}

const makeTheme = () => EditorView.theme({
  '&': { maxHeight: 'var(--editor-max)', fontSize: '14px', backgroundColor: 'var(--sheet)' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6' },
  '.cm-content': { padding: '16px 0', caretColor: YOU.color, fontVariantLigatures: 'none' },
  '.cm-gutters': { backgroundColor: 'var(--sheet)', color: 'var(--faint)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 14px 0 18px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor': { borderLeftColor: YOU.color, borderLeftWidth: '2px' },
  '.cm-ySelectionInfo': { fontFamily: 'var(--sans)', fontSize: '12px', padding: '1px 5px', opacity: '1', color: 'var(--label-ink, #fff)' },
})

/** Token colours come from the page too, with quiet defaults that suit a light sheet. */
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--tok-keyword, #7c3aed)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--tok-string, #0f766e)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--tok-number, #b45309)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--tok-function, inherit)' },
  { tag: [t.comment], color: 'var(--tok-comment, #94a3b8)', fontStyle: 'italic' },
  { tag: [t.propertyName], color: 'var(--tok-property, inherit)' },
])

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!

export const mountDemo = (): void => {
  YOU = voice('you', YOU.color, YOU.colorLight)
  AGENT = voice('agent', AGENT.color, AGENT.colorLight)
  const theme = makeTheme()
  const editorEl = $('#editor')
  const runBtn = $<HTMLButtonElement>('#run')
  const resetBtn = $<HTMLButtonElement>('#reset')
  const statusEl = $('#status')
  const logEl = $<HTMLOListElement>('#log')

  let teardown = () => {}
  let you: Peer
  let agent: Peer
  let timers: number[] = []

  const setStatus = (text: string, state: string) => {
    statusEl.textContent = text
    statusEl.dataset.state = state
  }

  const start = () => {
    teardown()
    timers.forEach(clearTimeout)
    timers = []

    you = peer()
    agent = peer()
    you.text.insert(0, SAMPLE_FILE)
    const disconnect = connect(you, agent)
    Y.applyUpdate(agent.doc, Y.encodeStateAsUpdate(you.doc), 'relay')

    you.awareness.setLocalStateField('user', YOU)
    agent.awareness.setLocalState({ user: AGENT })

    // Undo tracks your edits only. The agent writes under its own origin, so Cmd-Z never
    // rolls back the agent, and the agent never rolls back you.
    const undoManager = new Y.UndoManager(you.text, { trackedOrigins: new Set() })
    const view = new EditorView({
      parent: editorEl,
      state: EditorState.create({
        doc: you.text.toString(),
        extensions: [
          lineNumbers(),
          keymap.of([...yUndoManagerKeymap, ...defaultKeymap]),
          javascript(),
          syntaxHighlighting(highlight),
          yCollab(you.text, you.awareness, { undoManager }),
          theme,
          EditorView.contentAttributes.of({ 'aria-label': 'Sample file, editable' }),
        ],
      }),
    })

    teardown = () => {
      view.destroy()
      disconnect()
      you.awareness.destroy()
      agent.awareness.destroy()
    }

    logEl.replaceChildren()
    runBtn.disabled = false
    setStatus('The agent is idle.', 'idle')
  }

  const run = () => {
    runBtn.disabled = true
    logEl.replaceChildren()

    // Read the file and anchor every line before the model is asked anything.
    const snapshot = capture(agent.text)
    agent.awareness.setLocalStateField('status', 'thinking')

    let left = THINK_SECONDS
    const tick = () => {
      setStatus(`Thinking for ${left}s more. Type in the file now.`, 'thinking')
      if (left-- > 0) timers.push(window.setTimeout(tick, 1000))
      else land()
    }

    const land = () => {
      const decisions = planRebase(agent.doc, agent.text, snapshot, HUNKS)
      showSelection(decisions)
      setStatus('Writing the patch.', 'patching')

      timers.push(
        window.setTimeout(() => {
          const events = applyRebased(agent.doc, agent.text, decisions)
          for (const e of events) {
            const li = document.createElement('li')
            li.dataset.outcome = e.outcome
            const moved = e.rebasedLine !== undefined && e.rebasedLine !== e.baseLine
            const head = document.createElement('strong')
            head.textContent = `${e.outcome === 'applied' ? 'Applied' : 'Dropped'}: ${e.summary}`
            const detail = document.createElement('span')
            detail.textContent =
              e.outcome === 'applied'
                ? moved
                  ? `Written at line ${e.rebasedLine}, moved from line ${e.baseLine}.`
                  : `Written at line ${e.baseLine}.`
                : `Not written: ${e.reason}.`
            li.append(head, detail)
            logEl.append(li)
          }
          const dropped = events.filter((e) => e.outcome === 'rejected').length
          setStatus(
            dropped
              ? `Done. ${dropped} of ${events.length} edits dropped to keep your typing.`
              : `Done. All ${events.length} edits applied.`,
            'done',
          )
          timers.push(
            window.setTimeout(() => agent.awareness.setLocalStateField('cursor', null), 2500),
          )
        }, 700),
      )
    }

    tick()
  }

  /** Put the agent's selection over what it is about to rewrite, as the CLI does. */
  const showSelection = (decisions: Decision[]) => {
    const applied = decisions.filter((d): d is Extract<Decision, { kind: 'apply' }> => d.kind === 'apply')
    if (!applied.length) return
    const start = Math.min(...applied.map((d) => d.target.start))
    const end = Math.max(...applied.map((d) => d.target.end))
    agent.awareness.setLocalStateField('cursor', {
      anchor: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(agent.text, start)),
      head: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(agent.text, end)),
    })
  }

  runBtn.addEventListener('click', run)
  resetBtn.addEventListener('click', start)
  start()
}
