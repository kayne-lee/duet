import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { TEXT_KEY, AGENT_ORIGIN, type AgentStatus } from './protocol.ts'
import { capture, applyRebased, planRebase, type Hunk } from './patch.ts'
import { requestPatch } from './claude.ts'
import type { GeneratePatch } from './prompt.ts'

const AGENT_COLOR = '#e0af68'

export interface RunOptions {
  relay: string
  room: string
  instruction: string
  /**
   * Extra pause between reading the document and applying the patch. Real model latency
   * already opens this window; the flag just widens it enough to type into on purpose.
   */
  dwellMs?: number
  /** The model backend. Defaults to Claude; Ollama and the stub plug in here. */
  generate?: GeneratePatch
  /** The name other peers see on the agent's cursor. */
  name?: string
}

export const run = async (opts: RunOptions): Promise<void> => {
  const doc = new Y.Doc()
  // BroadcastChannel is a browser optimisation for peers sharing a process. The agent is a
  // network peer, and leaving it on means a same-process peer can satisfy the initial sync
  // over the channel, after which the provider never reports itself synced.
  const provider = new WebsocketProvider(opts.relay, opts.room, doc, { disableBc: true })
  const ytext = doc.getText(TEXT_KEY)

  const setStatus = (status: AgentStatus) =>
    provider.awareness.setLocalStateField('status', status)

  provider.awareness.setLocalState({
    user: { name: opts.name ?? 'claude', color: AGENT_COLOR, colorLight: AGENT_COLOR + '33' },
    status: 'reading' satisfies AgentStatus,
    instruction: opts.instruction,
  })

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no relay at ${opts.relay}`)), 10_000)
    provider.once('sync', () => {
      clearTimeout(timer)
      resolve()
    })
  })

  // Read the document. Everything after this point is racing the human.
  const snapshot = capture(ytext)
  console.log(`[duet] read ${snapshot.base.split('\n').length} lines from room "${opts.room}"`)

  setStatus('thinking')
  const generate: GeneratePatch = opts.generate ?? ((req) => requestPatch(req))
  const { hunks, usage } = await generate({ file: snapshot.base, instruction: opts.instruction })
  console.log(
    `[duet] ${hunks.length} hunk(s) · ${usage.input} in / ${usage.output} out · ` +
      `${usage.cacheRead} cached`,
  )

  if (opts.dwellMs) {
    console.log(`[duet] holding ${opts.dwellMs}ms: type into the file now`)
    await new Promise((r) => setTimeout(r, opts.dwellMs))
  }

  setStatus('patching')
  const decisions = planRebase(doc, ytext, snapshot, hunks)
  showSelection(provider, ytext, decisions)
  const events = applyRebased(doc, ytext, decisions)

  for (const event of events) {
    const where =
      event.rebasedLine !== undefined && event.rebasedLine !== event.baseLine
        ? `line ${event.baseLine} → ${event.rebasedLine}`
        : `line ${event.baseLine}`
    console.log(
      event.outcome === 'applied'
        ? `[duet]   applied  ${event.summary} (${where})`
        : `[duet]   rejected ${event.summary} (${where}): ${event.reason}`,
    )
  }

  // Leave the selection up briefly so a human watching can see where it wrote.
  await new Promise((r) => setTimeout(r, 2000))
  setStatus('idle')
  provider.awareness.setLocalStateField('cursor', null)
  await new Promise((r) => setTimeout(r, 200))
  provider.destroy()
}

/** Put the agent's cursor over the region it is about to write, so humans can see it coming. */
const showSelection = (
  provider: WebsocketProvider,
  ytext: Y.Text,
  decisions: ReturnType<typeof planRebase>,
): void => {
  const applied = decisions.filter((d) => d.kind === 'apply')
  const first = applied[0]
  if (!first || first.kind !== 'apply') return
  const last = applied[applied.length - 1]
  const end = last && last.kind === 'apply' ? last.target.end : first.target.end
  provider.awareness.setLocalStateField('cursor', {
    anchor: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(ytext, first.target.start)),
    head: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(ytext, end)),
  })
}

export { AGENT_ORIGIN, type Hunk }
