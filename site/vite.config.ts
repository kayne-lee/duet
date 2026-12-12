import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      // The demo runs duet's real rebase, not a copy of it.
      '@duet/agent': here('../packages/agent/src'),
      '@duet/server': here('../packages/server/src'),
    },
    // The rebase code lives outside this folder. Resolve its imports from the site's own
    // node_modules so there is one Yjs in the bundle (two copies break Yjs), and so the
    // build works when only this folder's dependencies are installed, as on Vercel.
    dedupe: ['yjs', 'y-protocols'],
  },
  // The page is one bundle on purpose: the demo is the page. CodeMirror plus Yjs is about
  // 170 kB gzipped, just past Vite's default warning size.
  build: { chunkSizeWarningLimit: 700 },
})
