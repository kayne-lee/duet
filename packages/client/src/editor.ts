import * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import { yCollab } from 'y-codemirror.next'

const theme = EditorView.theme(
  {
    '&': { backgroundColor: '#0e1116', color: '#d7dee8' },
    '.cm-gutters': { backgroundColor: '#0e1116', color: '#4a5568', border: 'none' },
    '.cm-activeLine': { backgroundColor: '#ffffff08' },
    '.cm-content': { padding: '14px 0' },
  },
  { dark: true },
)

export interface EditorHandle {
  view: EditorView
  /**
   * Tracks the local human's edits only. The agent commits under its own origin, which is
   * deliberately absent here, so Ctrl-Z is per-actor rather than per-document: a human
   * undoing their own typing never rolls back the agent, and never the other way round.
   */
  undoManager: Y.UndoManager
}

export const createEditor = (
  parent: HTMLElement,
  ytext: Y.Text,
  awareness: Awareness,
): EditorHandle => {
  const undoManager = new Y.UndoManager(ytext, { trackedOrigins: new Set() })
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: ytext.toString(),
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        javascript(),
        yCollab(ytext, awareness, { undoManager }),
        theme,
      ],
    }),
  })
  return { view, undoManager }
}
