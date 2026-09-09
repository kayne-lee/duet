// The document every room opens with. Deliberately a bit sloppy: it gives the agent
// something obvious to improve while a human is typing somewhere else in the file.
export const SAMPLE_FILE = `import { readFileSync } from 'node:fs'

export function loadConfig(path) {
  const raw = readFileSync(path, 'utf8')
  const parsed = JSON.parse(raw)

  if (parsed.port === undefined) {
    throw new Error('missing port')
  }
  if (parsed.host === undefined) {
    throw new Error('missing host')
  }
  if (parsed.retries === undefined) {
    throw new Error('missing retries')
  }

  return parsed
}

export function describe(config) {
  return config.host + ':' + config.port
}

export function retryDelay(attempt) {
  let delay = 100
  for (let i = 0; i < attempt; i++) {
    delay = delay * 2
  }
  return delay
}
`
