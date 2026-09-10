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
