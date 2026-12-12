# duet

A coding agent that edits **alongside** you, not instead of you.

An LLM takes seconds to produce a patch. In a multiplayer editor, the human keeps typing for
every one of those seconds, so the patch arrives written against a version of the file that
no longer exists. Most agents apply it anyway, and the human's keystrokes disappear.

`duet` makes the agent a first-class CRDT peer that **rebases** its patch onto the live
document before applying it. The rule it enforces, in code and in tests:

> No human keystroke is ever lost to an agent write.

```
[duet] read 31 lines from room "demo"
[duet] 3 hunk(s)
[duet] holding 4000ms: type into the file now
[duet]   rejected hoist the magic number (line 25): you were editing line 25
[duet]   applied  use a template literal (line 21)
[duet]   applied  annotate the parameter (line 3)
```

Three hunks, one human typing in the middle of the file. The hunk that collided was dropped
and reported. The other two landed, rebased onto lines that had moved underneath them.

## How it works

The agent joins the same Yjs document as the browser tabs, over the same websocket relay. One
run is four steps:

**1. Capture, before the model call.** Read the file, and create a `Y.RelativePosition` for
the start of every line. A relative position names a place in the document by the character it
sits beside rather than by an integer offset, so it survives insertions and deletions
elsewhere. This is the whole trick, and the ordering is not negotiable: capture after the model
call and there is nothing left to re-aim the patch with.

**2. Think.** Claude (`claude-opus-5`) returns search/replace hunks as structured output:
`{ base_line, find, replace, summary }`. Search/replace rather than a line-number diff on
purpose: the matched text is a second, content-based way to re-locate an edit once positions
have moved. The system prompt tells the model it is not the only writer and that small
independent hunks survive collisions better than large ones.

**3. Rebase.** For each hunk, resolve its anchor into the *current* document. If the anchor
still points at the matched text, that is the target. If not, look for the text near the
anchor, then anywhere. Only an unambiguous single match is accepted. Two candidates means
guessing, and guessing is how agents rewrite the wrong function.

**4. Apply, or don't.** Diff the captured text against the live text to find what the human
changed while the model was thinking. Any hunk whose target overlaps one of those ranges is
**dropped and reported**, never applied over the top. Survivors go in back-to-front inside one
transaction stamped with the agent's origin.

That origin tag is also why undo behaves. The editor's `UndoManager` tracks the local human's
origins and not the agent's, so Ctrl-Z is per-actor: undoing your own typing never rolls back
the agent's edits, and the agent can never roll back yours.

Throughout, the agent publishes to the awareness protocol: a named cursor, a selection over
the region it is about to write, and a status (`reading` → `thinking` → `patching`). You can
watch it work, and type over it on purpose if you disagree.

## The conflict policy

The human always wins. A dropped suggestion costs one retry; a lost keystroke costs trust.
Every hunk resolves to exactly one of:

| Outcome | When |
|---|---|
| applied | the anchor resolved and nothing the human touched overlaps it |
| rejected: *you were editing line N* | the human changed the text the hunk targets |
| rejected: *line N no longer exists* | the anchor was deleted outright |
| rejected: *appears in more than one place* | the match is ambiguous after the rebase |
| rejected: *overlaps another hunk* | two hunks in one patch contest the same range |

## Running it

```bash
npm install
npm run dev:server          # the relay, on ws://localhost:1234
npm run dev:client          # the editor, on http://localhost:5173
```

Open `http://localhost:5173` in two tabs. They are already co-editing. Then, with
`ANTHROPIC_API_KEY` set:

```bash
npm run agent -- "extract the validation into a helper" --dwell 8000
```

`--dwell` holds after reading so you have time to type into the file on purpose and watch the
rebase happen. `--room <name>` picks a room; the editor takes `?room=<name>`.

No Anthropic account? Two other backends feed the same rebase:

```bash
npm run agent -- "extract the validation into a helper" --provider ollama --model qwen3.6
npm run agent -- "anything" --stub
```

`--provider ollama` sends the same prompt and hunk schema to a local model through Ollama
(`OLLAMA_HOST`, default `http://localhost:11434`; model from `--model` or `DUET_OLLAMA_MODEL`).
Local models follow the "keep hunks small" instruction less reliably, and one large hunk is
all-or-nothing against a typing human, so expect more rejections than with Claude. `--stub`
skips the model entirely and applies a canned patch.

## Tests

```bash
npm test
```

The suite is the argument. Each test follows the shape of the bug (the agent reads, the human
types, the patch lands) and asserts what the human ends up with:

- a patch still lands after the human inserts lines above its target, on a line number that
  has moved
- a hunk contesting a line the human is editing is dropped, and the human's text is intact
- an anchor deleted out from under a hunk rejects rather than landing somewhere plausible
- 200 seeded fuzz interleavings of random human edit scripts against a fixed patch: every
  keystroke the human still has survives the agent's write, and both peers converge
- the editor's undo rolls back the human without rolling back the agent

Two findings came straight out of writing it: a line inserted *above* a hunk is not a conflict
at all, since nothing of the human's would be overwritten, and the first version of the fuzz
harness was deleting its own markers and blaming the agent for the loss.

## Prompt caching

The frozen system prompt and the file body sit in front of the cache breakpoint; the
instruction, the only part that changes between runs on one file, comes last. Repeat runs on
the same document should therefore read the body from cache; the agent prints the input,
output and cached token counts on every run, so it is visible rather than assumed.

## Layout

| | |
|---|---|
| `packages/agent/src/patch.ts` | capture, rebase, conflict policy, apply |
| `packages/agent/src/diff.ts` | line diff, for locating concurrent human edits |
| `packages/agent/src/prompt.ts` | the prompt and the hunk schema, shared by every backend |
| `packages/agent/src/claude.ts` | the Claude call, prompt-cached |
| `packages/agent/src/ollama.ts` | the same request against a local model |
| `packages/agent/src/agent.ts` | joining the room, presence, status |
| `packages/client/src/editor.ts` | CodeMirror ↔ Yjs binding and per-actor undo |
| `packages/server/src/index.ts` | the relay |

The relay is written out rather than pulled in: the published y-websocket server package is
built against a Yjs 14 prerelease, and mixing it with the Yjs 13 the editor and agent use
silently corrupted updates on the way in: rooms accepted writes and then served the original
document to the next peer to connect.

## The site

`site/` is a one-page explainer with a live demo. The demo runs the real rebase from
`packages/agent/src/patch.ts` in the browser, with two Yjs peers in the page and a fixed patch
in place of the model.

```bash
cd site && npm install && npm run dev
```

It deploys to Vercel from the repository root: `vercel.json` installs and builds inside
`site/` only, and the build pulls the rebase code in from `packages/agent`.

## Non-goals

No persistence: rooms live in memory. One document, not a repo. No hand-rolled CRDT internals:
`yjs` supplies relative positions, undo scoping and transactions; the novel code here is the
rebase and the tests that hold it to its promise.

## Licence

MIT
