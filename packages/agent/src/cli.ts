import { run } from './agent.ts'
import { stubPatch } from './stub.ts'
import { DEFAULT_OLLAMA_MODEL, ollamaPatch } from './ollama.ts'
import type { GeneratePatch } from './prompt.ts'

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? undefined : args[i + 1]
}
const BOOLEAN_FLAGS = new Set(['--stub'])
const instruction = args
  .filter((a, i) => {
    if (a.startsWith('--')) return false
    const prev = args[i - 1]
    return !prev?.startsWith('--') || BOOLEAN_FLAGS.has(prev)
  })
  .join(' ')

const usage =
  'usage: npm run agent -- "<instruction>" [--room demo] [--dwell 8000]\n' +
  '                        [--provider claude|ollama|stub] [--model <ollama model>]'

if (!instruction) {
  console.error(usage)
  process.exit(1)
}

// --stub is kept as shorthand for --provider stub.
const provider = args.includes('--stub') ? 'stub' : (flag('provider') ?? 'claude')

let generate: GeneratePatch | undefined
let name = 'claude'
switch (provider) {
  case 'claude':
    break
  case 'ollama': {
    // A local model, so the full loop runs without an Anthropic account.
    const model = flag('model') ?? process.env.DUET_OLLAMA_MODEL ?? DEFAULT_OLLAMA_MODEL
    generate = ollamaPatch(model)
    name = model
    console.log(`[duet] using Ollama model ${model}`)
    break
  }
  case 'stub':
    // A canned patch: exercises the rebase without any model at all.
    generate = stubPatch
    name = 'stub'
    break
  default:
    console.error(`unknown provider "${provider}"\n${usage}`)
    process.exit(1)
}

await run({
  relay: flag('relay') ?? process.env.DUET_RELAY ?? 'ws://localhost:1234',
  room: flag('room') ?? 'demo',
  instruction,
  dwellMs: flag('dwell') ? Number(flag('dwell')) : undefined,
  generate,
  name,
})

process.exit(0)
