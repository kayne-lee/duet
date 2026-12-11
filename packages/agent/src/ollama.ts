import { z } from 'zod'
import {
  PatchSchema,
  SYSTEM,
  fileMessage,
  instructionMessage,
  toHunks,
  type GeneratePatch,
} from './prompt.ts'

export const DEFAULT_OLLAMA_MODEL = 'qwen3.6'

interface OllamaChatResponse {
  message?: { content?: string }
  prompt_eval_count?: number
  eval_count?: number
  error?: string
}

/**
 * A local model through Ollama's chat endpoint, for running without an Anthropic account.
 * Same prompt, same hunk schema: Ollama constrains the output to the JSON schema, and zod
 * validates it again here, since a small model's idea of "copy exactly" is looser and a
 * malformed patch should fail loudly rather than reach the rebase.
 *
 * No prompt caching to report: Ollama keeps its own KV cache and does not expose it.
 */
export const ollamaPatch =
  (model = DEFAULT_OLLAMA_MODEL, host = process.env.OLLAMA_HOST ?? 'http://localhost:11434'): GeneratePatch =>
  async ({ file, instruction }) => {
    const base = host.startsWith('http') ? host : `http://${host}`
    let res: Response
    try {
      res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          // Streamed so a slow local model cannot trip Node's 5-minute header timeout; the
          // chunks are just concatenated, nothing is applied until the whole patch is in.
          stream: true,
          // Thinking on a model that does not fit in GPU memory took over five minutes for
          // a 31-line file; without it the same model answers in seconds.
          think: false,
          format: z.toJSONSchema(PatchSchema),
          options: { temperature: 0 },
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: `${fileMessage(file)}\n\n${instructionMessage(instruction)}` },
          ],
        }),
      })
    } catch (err) {
      const refused = (err as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED'
      throw new Error(
        refused ? `no Ollama at ${base} (is \`ollama serve\` running?)` : `Ollama request failed`,
        { cause: err },
      )
    }

    if (!res.ok || !res.body) {
      const text = await res.text()
      throw new Error(`Ollama ${res.status}: ${text.slice(0, 200)}`)
    }

    // NDJSON: one object per line, the last one carrying the token counts.
    let content = ''
    let last: OllamaChatResponse = {}
    let pending = ''
    const decoder = new TextDecoder()
    const take = (line: string) => {
      if (!line.trim()) return
      const event = JSON.parse(line) as OllamaChatResponse
      if (event.error) throw new Error(`Ollama: ${event.error}`)
      content += event.message?.content ?? ''
      last = event
    }
    for await (const chunk of res.body) {
      pending += decoder.decode(chunk, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) take(line)
    }
    take(pending)

    let json: unknown
    try {
      json = JSON.parse(content)
    } catch {
      throw new Error(`${model} did not return JSON: ${content.slice(0, 200)}`)
    }
    const body = last
    const parsed = PatchSchema.safeParse(json)
    if (!parsed.success) throw new Error(`${model} returned a malformed patch: ${parsed.error.message}`)

    return {
      hunks: toHunks(parsed.data),
      usage: {
        input: body.prompt_eval_count ?? 0,
        output: body.eval_count ?? 0,
        cacheRead: 0,
        cacheWrite: 0,
      },
    }
  }
