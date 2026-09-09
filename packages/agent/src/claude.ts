import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import type { Hunk } from './patch.ts'

const MODEL = 'claude-opus-5'

const HunkSchema = z.object({
  base_line: z
    .number()
    .int()
    .describe('1-based line number where `find` begins, in the numbered file you were given'),
  find: z
    .string()
    .describe('The exact existing lines to replace, copied character for character, no line numbers'),
  replace: z.string().describe('The lines to put in their place. Empty string to delete.'),
  summary: z.string().describe('Six words or fewer, describing this edit in plain language'),
})

const PatchSchema = z.object({
  hunks: z.array(HunkSchema),
})

/**
 * Stable, so it sits in front of the cache breakpoint and is read from cache on every
 * subsequent run against the same file.
 */
const SYSTEM = `You are one of several people editing a file at the same time.

You are not the only writer. While you are reading and thinking, a human is typing in this
same document, and your edits will be rebased onto whatever the file has become by the time
you finish. Two consequences:

- Keep hunks small and independent. A large hunk is more likely to collide with something
  the human touched and be dropped entirely; three small hunks can partly survive.
- Copy \`find\` exactly as it appears, including indentation, and give enough of it to be
  unambiguous in the file. If the same text appears twice, include a surrounding line.

Never include line numbers in \`find\` or \`replace\` — they are shown to you for reference
only. Make only the edits the instruction asks for.`

const numbered = (text: string): string =>
  text
    .split('\n')
    .map((line, i) => `${String(i + 1).padStart(4, ' ')}  ${line}`)
    .join('\n')

export interface PatchRequest {
  file: string
  instruction: string
}

export interface PatchResponse {
  hunks: Hunk[]
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number }
}

/**
 * Ask Claude for a patch against the file as it stood at capture time.
 *
 * Prompt layout is ordered for caching: the frozen system prompt and the file body come
 * first behind a cache breakpoint, the instruction — the only part that changes between
 * runs on the same file — comes last. Repeated runs on one document read the body from
 * cache; `usage.cacheRead` reports it.
 */
export const requestPatch = async (
  { file, instruction }: PatchRequest,
  client = new Anthropic(),
): Promise<PatchResponse> => {
  const response = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    thinking: { type: 'adaptive' },
    system: [{ type: 'text', text: SYSTEM }],
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Here is the file, with line numbers for reference:\n\n${numbered(file)}`,
            cache_control: { type: 'ephemeral' },
          },
          { type: 'text', text: `Edit request: ${instruction}` },
        ],
      },
    ],
    output_config: { format: zodOutputFormat(PatchSchema) },
  })

  const parsed = response.parsed_output
  if (!parsed) throw new Error('the model did not return a parseable patch')

  return {
    hunks: parsed.hunks.map(
      (h): Hunk => ({
        baseLine: h.base_line,
        find: h.find,
        replace: h.replace,
        summary: h.summary,
      }),
    ),
    usage: {
      input: response.usage.input_tokens,
      output: response.usage.output_tokens,
      cacheRead: response.usage.cache_read_input_tokens ?? 0,
      cacheWrite: response.usage.cache_creation_input_tokens ?? 0,
    },
  }
}
