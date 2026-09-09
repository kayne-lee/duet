import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      // The agent and the editor are two peers speaking the same protocol, so the
      // protocol module lives in one place and both sides import the same source.
      '@duet/protocol': fileURLToPath(new URL('../agent/src/protocol.ts', import.meta.url)),
    },
  },
  server: { port: 5173 },
})
