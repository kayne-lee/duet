# duet — plan

An LLM patch is computed against a version of the file that no longer exists by the time it
lands. In a multiplayer editor the human kept typing while the model was thinking. Most agents
clobber those keystrokes.

`duet` makes the agent a first-class CRDT peer that **rebases** its patch onto the live document
before applying it. The invariant, enforced by tests: *no human keystroke is ever lost to an
agent write.*

## Milestones

- **M1 — Scaffold + multiplayer editor.** y-websocket relay, CodeMirror 6 client with Yjs
  binding and remote cursors. Done when two browser tabs co-edit and see each other.
- **M2 — Agent as a CRDT peer (no LLM).** Node process joins the room, publishes awareness
  (name, colour, status), applies a hardcoded patch via `doc.transact(..., 'agent')`. Per-origin
  `Y.UndoManager`. Done when agent edits are attributed and human undo leaves them alone.
- **M3 — Claude generates the patch.** Structured search/replace hunks from `claude-opus-5`,
  prompt-cached. Done when a real instruction produces hunks that apply to a quiet document.
- **M4 — Rebase + conflict policy.** Relative-position capture before the model call, anchor
  remapping after, and human-wins conflict rejection. Done when typing continuously through a
  patch loses nothing.
- **M5 — Conflict-replay tests.** Scripted interleavings plus seeded fuzz over two in-memory
  docs. Done when the invariant is machine-checked.
- **M6 — README + demo.** The problem, the mechanism, the evidence.

## Non-goals

- Persistence. The relay holds documents in memory; this is a mechanism demo, not a product.
- Multi-file editing or a repo-wide agent. One document, one hard problem, done properly.
- Hand-rolled CRDT internals. `yjs` supplies the primitives; the novel code is the rebase.
