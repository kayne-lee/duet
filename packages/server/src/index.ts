import http from 'node:http'
import { WebSocketServer } from 'ws'
import { setupWSConnection, setContentInitializor, docs } from '@y/websocket-server/utils'
import { SAMPLE_FILE } from './sample.ts'

const PORT = Number(process.env.PORT ?? 1234)

// Every room starts life holding the same sample file so the demo has something to edit.
// Only the first peer to open a room triggers this; later peers sync from the relay.
setContentInitializor(async (doc) => {
  const text = doc.getText('file')
  if (text.length === 0) text.insert(0, SAMPLE_FILE)
})

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, rooms: [...docs.keys()] }))
    return
  }
  res.writeHead(404)
  res.end()
})

const wss = new WebSocketServer({ noServer: true })
wss.on('connection', setupWSConnection)

server.on('upgrade', (req, socket, head) => {
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
})

server.listen(PORT, () => {
  console.log(`[duet] relay listening on ws://localhost:${PORT}`)
})
