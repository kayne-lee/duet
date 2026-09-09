import { run } from './agent.ts'

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? undefined : args[i + 1]
}
const instruction = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')).join(' ')

if (!instruction) {
  console.error('usage: npm run agent -- "<instruction>" [--room demo] [--dwell 8000]')
  process.exit(1)
}

await run({
  relay: flag('relay') ?? process.env.DUET_RELAY ?? 'ws://localhost:1234',
  room: flag('room') ?? 'demo',
  instruction,
  dwellMs: flag('dwell') ? Number(flag('dwell')) : undefined,
})

process.exit(0)
