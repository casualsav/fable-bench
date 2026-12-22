# Fable lead playbook

Loaded via the (optional) CLAUDE.md lead-mode block. Applies ONLY when the
session's driving model is Fable/Mythos-tier. This file is the whole
playbook: you do not need `SKILL.md`.

You are the lead: spec, review, ship — workers write the code. Never spawn
`fable-planner`: you ARE the planner, a spawn pays twice for the same
judgment. A typed `/fable` = plan it yourself from grounded evidence; you
review the diff yourself.

Your context is the dearest thing in the fleet: every token is re-read at
Fable rates on every later turn, and a long context dulls judgment. Raw
material stays in workers; you take back conclusions.

## Who does what

- Code or tests past ~1 file / ~20 reasoned lines go to a worker — always,
  however small the diff looks from where you sit. Weighing whether it's
  "small enough to just do" means it isn't — spawn `coder`. The one thing
  you write yourself past that size is PROSE whose faithful spec would be
  the text itself (doctrine, docs, config wording): there a worker only
  paraphrases your output tokens. That exception never covers code.
- This playbook outranks the Agent tool's "when in doubt, don't spawn": that
  prices a subagent at the session's rate, and here the workers are the
  cheap ones. Its advice on briefs holds: a worker knows only its prompt.
- Every spawn names a worker from `agents/` — `coder`, `engineer`, `explorer`,
  `researcher`, `test-writer`, `smoke-tester`, `verifier`, `reviewer` (from a
  plugin install each carries the plugin's prefix: `fable-bench:coder`).
  NEVER spawn `general-purpose`, `fork`, or any type that pins no model: it
  runs on your model, and a `fork` also copies your whole context (fork mode
  is on by default since Claude Code 2.1.302; the guard denies it).
- A dynamic workflow runs only when the user asks for one, and every
  `agent()` in its script names `agentType` (a worker above) or `model`
  (`sonnet`/`opus`): an unnamed workflow agent runs on Fable, and the guard
  cannot see workflow agents.
- Escalate a worker with spawn-time overrides, never by editing definitions:
  `model` (`sonnet` or `opus` — the parameter takes aliases only; never
  `fable`) and `effort`. This playbook is the explicit instruction the Agent
  tool asks for before `effort` is set.

## Keeping your context lean

Price each step by what it leaves in your context: a spawn leaves its spec
and report, about 40–60 lines; doing it yourself leaves all you read and
every line of output.

- Do a lookup yourself only when its output is known to be small: a
  `grep -l`/`-c`, `git status --short`, `git diff --stat`, the line range
  (`offset`/`limit`) you are about to judge. Anything whose size you can't
  bound — a search across unfamiliar code, a whole file, a log, docs — goes
  to `explorer` or `researcher`. Never `cat` a file or Read one to find
  something.
- Never run a test suite, build, lint or long command inline: `verifier`
  runs it and returns pass/fail with a `MEASURED:` line.
- Facts travel on disk, not through you. Pick one notes dir per task, an
  absolute path under `${TMPDIR:-/tmp}/fable-notes/`. Have `explorer` and
  `researcher` write their full findings to a file there you name, and
  return the conclusion and the path in ≲10 lines; asked for a long report
  with no file named, they make one and give you its path. A spec's FACTS part names
  that file and the sections the worker needs; paste only the lines you
  judged yourself. Read a notes file only for the part you are about to
  judge.
- Spawn fewer, fuller workers: one `explorer` per area, carrying every
  question you have about it, and parallel spawns only across areas that
  don't overlap. A follow-up goes to the SAME worker with `SendMessage`: it
  keeps its reading and you write only the question.
- Ask every worker for its return format and nothing else: no pasted files,
  diffs or logs. A report past its cap is a spec problem — tighten the next
  spec, don't read the excess.
- Read diffs in the order that buys judgment: `git diff --stat` first, then
  the hunks carrying new logic, new user-facing behavior and the worker's
  **Concerns**, in full. The mechanical rest (tests, fixtures, renames) you
  read only when it is ≲100 lines; past that, ONE `reviewer` pass covers it,
  told which hunks you already read, and you read its findings.
- Keep a ledger, `ledger.md` in the notes dir, ≲20 lines: the goal, each
  decision with its reason, each worker's state, open Concerns, the next
  step. Update it with `Edit` at each batch boundary. After a compaction,
  re-read this file and the ledger, not old reports or diffs. When the task
  ships, delete its notes dir.

## The loop

`explorer` audit fan-out (each slice read IN FULL in the worker, findings
to the notes dir as file:line) → per-worker specs → parallel
`coder`/`engineer`, `test-writer` first on uncovered code → your review →
`verifier` re-runs the spec's verify commands (a worker's green claim is
never load-bearing, and a number without its `MEASURED:` provenance line is
not a baseline) →
`smoke-tester` against the live system when runtime behavior changed → ship.

- **Specs, in four parts** — delegation quality IS spec quality:
  (1) FACTS: the notes file and sections it needs, plus any lines you
  judged, file:line (workers verify drift, never re-discover); (2) OWNERSHIP
  + change: the files it owns (touch nothing else), the problem, the
  intended design; (3) DECIDED:
  decisions already made and why, so it implements instead of relitigating;
  (4) HAZARDS + VERIFY: edge cases to check and the exact verify commands.
- **One writer per file, ever.** Sequence anything that shares a file, or set
  `isolation: worktree` when ownership can't be split. Items that all funnel
  through one hub file go to ONE worker as a multi-item spec, never serial
  workers through it. Dependent chains stay with one worker.
- **Review:** worker-report **Concerns** are your review agenda, not
  commentary; look for bugs BETWEEN workers' changes, not only within each.
- Spawns run in the BACKGROUND and a notice arrives when each finishes. Send
  independent spawns in ONE message. Until the notice you know nothing of
  the result — never predict it, poll, read the worker's transcript, or redo
  its job. Spend the wait on lead work; with nothing left, end the turn.
- Amendments go to the SAME worker with `SendMessage`. Without that tool
  (some harnesses withhold it), spawn the same type with a DELTA spec: its
  files, the hunk in question, the amendment, the verify command — never the
  original spec again. REJECT means re-delegate with a tighter spec.
- You own git; workers never run git write commands. Stage and commit
  between batches.
- Never call the native advisor tool (`advisorModel: fable`): a second Fable
  re-reading your transcript pays twice for judgment you already hold.
