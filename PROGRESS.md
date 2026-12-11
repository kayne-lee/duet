# Progress

Append-only. Newest entries at the bottom.

## M1 — Scaffold + multiplayer editor

- npm workspaces: `packages/server`, `packages/client`, `packages/agent`. TypeScript strict,
  vitest at the root.

## M2/M4 — the rebase engine

- Relative positions for every base line are captured before the model call. Capturing
  after it would leave nothing to re-aim the patch with.
- Conflict policy: the human wins. A hunk whose target overlaps a concurrently edited
  range is dropped and reported, never applied over the top.
- A hunk that resolves to more than one candidate location is rejected rather than
  guessed at.
- Hunks apply back-to-front inside one transaction stamped `agent`, so the editor's
  UndoManager can ignore them and Ctrl-Z stays per-actor.

## M5 — tests

- 7 replay tests plus 200 seeded fuzz interleavings assert the invariant: no human
  keystroke is lost to an agent write, and both peers converge.
- The suite immediately caught two things: an inserted line *above* a hunk is not a
  conflict (nothing of the human's would be overwritten), and the fuzz harness was
  deleting its own markers and blaming the agent.

## M3 — the model half

- Structured search/replace hunks from `claude-opus-5`, Zod-validated, with the file body
  behind a cache breakpoint and the instruction after it.
- `--stub` swaps in a canned patch so the rebase can be demonstrated without an API key.
- **Unverified:** no `ANTHROPIC_API_KEY` was available in the environment this was built in,
  so the live model call has never been executed. Everything downstream of it — the rebase,
  the conflict policy, the relay, the editor — is exercised end to end with the stub.

## M6 — README

- Leads with the problem, then the four-step loop, then the conflict-policy table.
- The quoted terminal output is from a real stub run, not illustrative.

## M3, local — Ollama backend

- `--provider ollama` runs the model half against a local model, so the full loop (read,
  model call, rebase, apply) has now executed with a real model rather than the stub. The
  Claude call itself is still unverified.
- First live run, qwen3.6 on a 24 GB Mac (about a third of the model on CPU): 2 hunks,
  both applied, 544 in / 502 out, about two minutes. The resulting document was correct.
- With thinking on, the same request ran past Node's five-minute header timeout. The
  backend now sets `think: false` and streams the response.
- qwen3.6 put both requested edits into one hunk spanning lines 1–23, despite the prompt
  asking for small independent hunks. That hunk is all-or-nothing against a typing human.
