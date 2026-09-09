import type { PatchResponse } from './claude.ts'

/**
 * A canned patch against the sample document, for exercising the rebase without an API key.
 * The rebase is the part worth watching, and it does not care where the hunks came from.
 */
export const stubPatch = async (): Promise<PatchResponse> => ({
  hunks: [
    {
      baseLine: 25,
      find: '  let delay = 100',
      replace: '  let delay = BASE_DELAY_MS',
      summary: 'hoist the magic number',
    },
    {
      baseLine: 21,
      find: "  return config.host + ':' + config.port",
      replace: '  return `${config.host}:${config.port}`',
      summary: 'use a template literal',
    },
    {
      baseLine: 3,
      find: 'export function loadConfig(path) {',
      replace: 'export function loadConfig(path: string) {',
      summary: 'annotate the parameter',
    },
  ],
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
})
