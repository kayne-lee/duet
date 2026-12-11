import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import {
  PatchSchema,
  SYSTEM,
  fileMessage,
  instructionMessage,
  toHunks,
  type PatchRequest,
  type PatchResponse,
} from './prompt.ts'

export type { PatchRequest, PatchResponse } from './prompt.ts'

const MODEL = 'claude-opus-5'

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
          { type: 'text', text: fileMessage(file), cache_control: { type: 'ephemeral' } },
          { type: 'text', text: instructionMessage(instruction) },
        ],
      },
    ],
    output_config: { format: zodOutputFormat(PatchSchema) },
  })

  const parsed = response.parsed_output
  if (!parsed) throw new Error('the model did not return a parseable patch')

  return {
    hunks: toHunks(parsed),
    usage: {
      input: response.usage.input_tokens,
      output: response.usage.output_tokens,
      cacheRead: response.usage.cache_read_input_tokens ?? 0,
      cacheWrite: response.usage.cache_creation_input_tokens ?? 0,
    },
  }
}
