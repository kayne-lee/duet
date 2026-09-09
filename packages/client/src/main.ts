import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import { yCollab } from 'y-codemirror.next'
import {
  TEXT_KEY,
  EVENTS_KEY,
  type AgentPresence,
  type HunkEvent,
} from '@duet/protocol'

const ROOM = new URLSearchParams(location.search).get('room') ?? 'demo'
const RELAY = import.meta.env.VITE_RELAY ?? 'ws://localhost:1234'

const doc = new Y.Doc()
const provider = new WebsocketProvider(RELAY, ROOM, doc)
const ytext = doc.getText(TEXT_KEY)
const yevents = doc.getArray<HunkEvent>(EVENTS_KEY)

const HUMAN_COLORS = ['#7aa2f7', '#bb9af7', '#2ac3de', '#9ece6a', '#f7768e']
const color = HUMAN_COLORS[Math.floor(Math.random() * HUMAN_COLORS.length)]!
provider.awareness.setLocalStateField('user', {
  name: `human-${Math.floor(Math.random() * 900 + 100)}`,
  color,
  colorLight: color + '33',
})

// Tracked origins start empty and yCollab adds its own sync origin, so this manager
// tracks exactly the local human's edits. The agent commits under AGENT_ORIGIN, which
// is deliberately absent: Ctrl-Z is per-actor, not per-document.
const undoManager = new Y.UndoManager(ytext, { trackedOrigins: new Set() })

new EditorView({
  parent: document.querySelector<HTMLDivElement>('#editor')!,
  state: EditorState.create({
    doc: ytext.toString(),
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      javascript(),
      yCollab(ytext, provider.awareness, { undoManager }),
      EditorView.theme(
        {
          '&': { backgroundColor: '#0e1116', color: '#d7dee8' },
          '.cm-gutters': { backgroundColor: '#0e1116', color: '#4a5568', border: 'none' },
          '.cm-activeLine': { backgroundColor: '#ffffff08' },
          '.cm-content': { padding: '14px 0' },
        },
        { dark: true },
      ),
    ],
  }),
})

const connPill = document.querySelector<HTMLSpanElement>('#conn')!
provider.on('status', ({ status }: { status: string }) => {
  connPill.textContent = status === 'connected' ? `room: ${ROOM}` : status
  connPill.dataset.state = status
})

const peersEl = document.querySelector<HTMLUListElement>('#peers')!
const renderPeers = () => {
  const states = [...provider.awareness.getStates().entries()]
  peersEl.innerHTML = states
    .map(([clientId, raw]) => {
      const state = raw as Partial<AgentPresence>
      const user = state.user ?? { name: 'anonymous', color: '#8592a3' }
      const isSelf = clientId === doc.clientID
      const status = state.status ? `<span class="status">${state.status}</span>` : ''
      return `<li><span class="dot" style="background:${user.color}"></span>${user.name}${
        isSelf ? ' (you)' : ''
      }${status}</li>`
    })
    .join('')
}
provider.awareness.on('change', renderPeers)
renderPeers()

const eventsEl = document.querySelector<HTMLUListElement>('#events')!
const renderEvents = () => {
  const events = yevents.toArray()
  if (events.length === 0) {
    eventsEl.innerHTML = '<li class="empty">No agent runs yet.</li>'
    return
  }
  eventsEl.innerHTML = events
    .slice(-20)
    .reverse()
    .map((e) => {
      const where =
        e.outcome === 'applied' && e.rebasedLine !== undefined && e.rebasedLine !== e.baseLine
          ? ` <code>line ${e.baseLine} → ${e.rebasedLine}</code>`
          : ` <code>line ${e.baseLine}</code>`
      const why = e.reason ? `<span class="why">${e.reason}</span>` : ''
      return `<li class="${e.outcome}">${e.summary}${where}${why}</li>`
    })
    .join('')
}
yevents.observe(renderEvents)
renderEvents()
