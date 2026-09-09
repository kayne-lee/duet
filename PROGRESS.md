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
