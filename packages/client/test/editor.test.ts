// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import { createEditor } from '../src/editor.ts'
import { AGENT_ORIGIN, TEXT_KEY } from '../../agent/src/protocol.ts'

/**
 * The editor's job is to be one more peer. These tests check the binding both ways and,
 * more importantly, that undo is scoped per actor — an editor whose Ctrl-Z rolls back the
 * agent's work would undermine the whole point of letting the agent write at all.
 */
const mount = () => {
  const doc = new Y.Doc()
  const ytext = doc.getText(TEXT_KEY)
  ytext.insert(0, 'const a = 1\nconst b = 2\n')
  const parent = document.createElement('div')
  document.body.appendChild(parent)
  const handle = createEditor(parent, ytext, new Awareness(doc))
  return { doc, ytext, ...handle }
}

describe('the editor as a peer', () => {
  it('renders what is in the shared document', () => {
    const { view } = mount()
    expect(view.state.doc.toString()).toBe('const a = 1\nconst b = 2\n')
  })

  it('sends local typing into the shared document', () => {
    const { view, ytext } = mount()
    view.dispatch({ changes: { from: 0, insert: '// hello\n' } })
    expect(ytext.toString()).toContain('// hello')
  })

  it('shows an agent write that arrives from elsewhere', () => {
    const { view, doc, ytext } = mount()
    doc.transact(() => ytext.insert(0, '// from the agent\n'), AGENT_ORIGIN)
    expect(view.state.doc.toString()).toContain('// from the agent')
  })

  it('undoes the human without undoing the agent', () => {
    const { view, doc, ytext, undoManager } = mount()

    view.dispatch({ changes: { from: 0, insert: '// mine\n' } })
    doc.transact(() => ytext.insert(ytext.length, '// theirs\n'), AGENT_ORIGIN)

    undoManager.undo()

    const text = ytext.toString()
    expect(text).not.toContain('// mine')
    expect(text).toContain('// theirs')
    expect(view.state.doc.toString()).toBe(text)
  })
})
