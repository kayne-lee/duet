import * as Y from 'yjs'
import { TEXT_KEY } from '../src/protocol.ts'

/** Two peers on the same document, synced by hand so tests control the interleaving. */
export interface Peer {
  doc: Y.Doc
  text: Y.Text
}

export const peer = (): Peer => {
  const doc = new Y.Doc()
  return { doc, text: doc.getText(TEXT_KEY) }
}

export const sync = (from: Peer, to: Peer): void => {
  Y.applyUpdate(to.doc, Y.encodeStateAsUpdate(from.doc, Y.encodeStateVector(to.doc)))
}

export const syncBoth = (a: Peer, b: Peer): void => {
  sync(a, b)
  sync(b, a)
}

/** A deterministic PRNG so a failing fuzz seed can be replayed exactly. */
export const rng = (seed: number) => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

export const SAMPLE = `function loadConfig(path) {
  const raw = readFileSync(path, 'utf8')
  const parsed = JSON.parse(raw)
  if (parsed.port === undefined) {
    throw new Error('missing port')
  }
  return parsed
}

function describe(config) {
  return config.host + ':' + config.port
}

function retryDelay(attempt) {
  let delay = 100
  for (let i = 0; i < attempt; i++) {
    delay = delay * 2
  }
  return delay
}
`
