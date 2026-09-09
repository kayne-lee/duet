import http from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import * as Y from 'yjs'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import * as syncProtocol from 'y-protocols/sync'
import * as awarenessProtocol from 'y-protocols/awareness'
import { SAMPLE_FILE } from './sample.ts'

/**
 * A minimal y-websocket relay: one in-memory document per room, updates fanned out to every
 * other peer, awareness relayed alongside.
 *
 * Written out rather than pulled in because the published server package is built against a
 * Yjs 14 prerelease. Mixing it with the Yjs 13 the editor and agent use silently corrupted
 * updates on the way in — the room appeared to accept writes and then served the original
 * document to the next peer to connect.
 */

const PORT = Number(process.env.PORT ?? 1234)
const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1

interface Room {
  doc: Y.Doc
  awareness: awarenessProtocol.Awareness
  conns: Map<WebSocket, Set<number>>
}

const rooms = new Map<string, Room>()

const send = (conn: WebSocket, message: Uint8Array): void => {
  if (conn.readyState === conn.OPEN) conn.send(message, (err) => err && conn.close())
}

const getRoom = (name: string): Room => {
  const existing = rooms.get(name)
  if (existing) return existing

  const doc = new Y.Doc()
  doc.getText('file').insert(0, SAMPLE_FILE)
  const awareness = new awarenessProtocol.Awareness(doc)
  awareness.setLocalState(null)
  const room: Room = { doc, awareness, conns: new Map() }

  doc.on('update', (update: Uint8Array, origin: unknown) => {
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    syncProtocol.writeUpdate(encoder, update)
    const message = encoding.toUint8Array(encoder)
    for (const conn of room.conns.keys()) {
      if (conn !== origin) send(conn, message)
    }
  })

  awareness.on(
    'update',
    (
      { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown,
    ) => {
      const changed = added.concat(updated, removed)
      const controlled = room.conns.get(origin as WebSocket)
      if (controlled) {
        for (const id of added) controlled.add(id)
        for (const id of removed) controlled.delete(id)
      }
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changed),
      )
      const message = encoding.toUint8Array(encoder)
      for (const conn of room.conns.keys()) send(conn, message)
    },
  )

  rooms.set(name, room)
  return room
}

const onConnection = (conn: WebSocket, req: http.IncomingMessage): void => {
  const name = (req.url ?? '/').slice(1).split('?')[0] || 'demo'
  const room = getRoom(name)
  room.conns.set(conn, new Set())
  conn.binaryType = 'arraybuffer'
  console.log(`[duet] peer joined "${name}" (${room.conns.size} in room)`)

  conn.on('message', (data: ArrayBuffer) => {
    try {
      const decoder = decoding.createDecoder(new Uint8Array(data))
      const encoder = encoding.createEncoder()
      switch (decoding.readVarUint(decoder)) {
        case MESSAGE_SYNC:
          encoding.writeVarUint(encoder, MESSAGE_SYNC)
          syncProtocol.readSyncMessage(decoder, encoder, room.doc, conn)
          // Length 1 means the reply holds only the message type and nothing to say.
          if (encoding.length(encoder) > 1) send(conn, encoding.toUint8Array(encoder))
          break
        case MESSAGE_AWARENESS:
          awarenessProtocol.applyAwarenessUpdate(
            room.awareness,
            decoding.readVarUint8Array(decoder),
            conn,
          )
          break
      }
    } catch (err) {
      console.error(`[duet] bad message in "${name}"`, err)
    }
  })

  conn.on('close', () => {
    const controlled = room.conns.get(conn)
    room.conns.delete(conn)
    if (controlled) {
      awarenessProtocol.removeAwarenessStates(room.awareness, [...controlled], null)
    }
    console.log(`[duet] peer left "${name}" (${room.conns.size} in room)`)
  })

  // Open with sync step 1 and whoever else is already here.
  const sync = encoding.createEncoder()
  encoding.writeVarUint(sync, MESSAGE_SYNC)
  syncProtocol.writeSyncStep1(sync, room.doc)
  send(conn, encoding.toUint8Array(sync))

  const states = room.awareness.getStates()
  if (states.size > 0) {
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(room.awareness, [...states.keys()]),
    )
    send(conn, encoding.toUint8Array(encoder))
  }
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        ok: true,
        rooms: [...rooms.entries()].map(([name, r]) => ({
          name,
          peers: r.conns.size,
          chars: r.doc.getText('file').length,
        })),
      }),
    )
    return
  }
  res.writeHead(404)
  res.end()
})

const wss = new WebSocketServer({ noServer: true })
wss.on('connection', onConnection)
server.on('upgrade', (req, socket, head) => {
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
})

server.listen(PORT, () => console.log(`[duet] relay listening on ws://localhost:${PORT}`))
