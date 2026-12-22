# fable-bench

Claude Fable for judgment, cheaper models for the rest. The kit has two modes,
by which model drives your Claude Code session:

- **Lead mode, when Fable drives.** Fable plans, reviews and ships; a bench of
  worker agents on Opus, Sonnet and Haiku reads, writes the code and runs the
  checks.
- **`/fable`, when Sonnet or Opus drives.** Fable writes the plan and reviews
  the result; your session does the work.

Both share the same workers and a guard that keeps a Fable-led session's
subagents from quietly running on Fable too.

## Lead mode

The Fable session keeps the judgment and hands the rest to cheaper workers:

1. **Map** — `explorer` and `researcher` workers read the code and the docs,
   write what they find to a notes file and reply with the conclusion.
2. **Spec** — Fable decides the approach and writes each worker a spec: the
   facts, the files it owns, the decisions already made, how to verify.
3. **Build** — `coder` and `engineer` write the code, in parallel where the
   files don't overlap, with `test-writer` first on code no test covers.
4. **Review** — Fable reads the hunks that carry new logic and rules on every
   concern a worker raised; `reviewer` covers the mechanical rest of a large
   diff.
5. **Check and ship** — `verifier` runs the tests, `smoke-tester` drives the
   running app, and Fable commits.

Turn it on when you install:

```
FABLE_LEAD=yes ./fable-bench/install.sh
```

That adds a ~6-line block to your `CLAUDE.md` pointing Fable-led sessions at the
playbook, `skills/fable/LEAD.md`; any other session ignores it. The script
leaves it out unless you ask. The plugin install below carries it already.

### Keeping the lead lean

A Fable lead stays cheap only while its context stays small: everything in it
is re-read at Fable rates on every turn. The context window and when it
compacts are your harness's to manage, and the kit leaves them alone; what it
controls is what the lead lets into its context in the first place. `LEAD.md`
(about 6.8 KB, read at session start and after a compaction) has the lead:

- **Price each step by what it leaves behind.** A spawn leaves its spec and
  report, about 40–60 lines. The lead does a lookup itself only when the
  output is known to be small (`grep -l`/`-c`, `git diff --stat`, the line
  range it is about to judge); anything unbounded goes to `explorer` or
  `researcher`, and every check goes to `verifier`. Code still always goes
  to a worker.
- **Pass facts on disk, not through itself.** `explorer` and `researcher`
  write their full findings to a per-task notes file outside the repo and
  reply in about 10 lines with the conclusion, the headings and the path. An
  answer past ~30 lines goes to such a file even when the spec names none.
  A coder's spec cites that file instead of the lead pasting the facts in a
  second time.
- **Spawn fewer, fuller workers.** One `explorer` per area with every
  question about it, parallel only across areas that don't overlap, and
  follow-ups to the same worker with `SendMessage`, so the lead writes only
  the question.
- **Read diffs for judgment.** `git diff --stat`, then the hunks with new
  logic, user-facing behavior and the worker's Concerns. The mechanical rest
  is read only when it is under ~100 lines; past that one `reviewer` pass
  covers it.
- **Recover from compaction cheaply.** A ledger of 20 lines or fewer in the
  notes dir (goal, decisions, each worker's state, open Concerns, next step)
  is what the lead re-reads after your harness compacts, instead of old
  reports and diffs.

The kit's standing footprint is small (`/context` under Fable on Claude Code
2.1.332: agents ~0.9K tokens, CLAUDE.md block ~0.1K). `/fable` is a typed-only
command (`disable-model-invocation`), `fable-method` tells a Fable session not
to load it, and `verifier` and `researcher` start without your CLAUDE.md files
(`omitClaudeMd`), since they take everything from their prompt.

## /fable

`/fable` on any nontrivial task: you (a below-Fable driver — Sonnet or Opus)
gather the evidence, Claude Fable writes the plan — unanchored by any draft of
yours — you execute it, and the *same* Fable agent is resumed at the end for a
warm diff-review. Nothing fires unless you type it (this is the LITE variant —
no auto layer).

The philosophy: **the driver holds full session context and does the work;
Fable holds the judgment.** Fable has stronger judgment but zero session
context, so the driver's job is to compress that context into a terse
evidence brief — constraints, acceptance criteria, file map, load-bearing
code — and Fable's job is the plan. Two touches per `/fable` — the plan
engagement before you build, the warm review of the diff after — plus at most
one exception-triggered mid-consult if a checkpoint or assumption Fable
flagged fails mid-task.

Run `/fable` on a nontrivial task and it drives this flow:

1. **Ground** — map the relevant code with `explorer` workers (scaled to the task), capture the test command and baseline.
2. **Preflight** — confirm your harness can resume a subagent (the hard dependency below).
3. **Brief** — compress the evidence into a terse plan brief (≤3.5k tokens): intent, task verbatim, constraints, `DONE-MEANS`, file map, pasted load-bearing code. Zero approach content — no draft, no leading questions.
4. **Plan** — Fable returns the numbered plan (terse, coded) with risks, checkpoints, assumptions.
5. **Execute** — you build it, logging deviations; if a Fable checkpoint or assumption fails, one warm mid-consult is allowed.
6. **Warm review** — the *same* Fable agent is resumed to review the diff (`SHIP / FIX-THEN-SHIP / RECONSULT`).
7. **Apply MUST-FIX, self-verify, ship** — no third engagement.

(An opt-in **critique mode** — you draft, Fable attacks it with
`ENDORSE / AMEND / REPLACE` — survives for when the user explicitly asks for a
critique of the driver's own plan.)

Three additions from the execution-layer marriage:

- **Orchestrated parallel execution (S5-alt):** for a batch of independent items, the driver
  fans out to `coder` / `engineer` / `test-writer` workers in parallel,
  gates every result through `reviewer`, and sends the merged diff to the one warm
  review. Speed comes from parallelism; quality holds because of the gates. Dependent chains
  stay inline.
- **Batch mode:** ≤3 small, vetted, non-interacting items share one plan engagement and one
  warm review — thinking overhead bills per engagement, so batching amortizes it.
- **Review-only mode:** pre-approved mechanical items skip the plan engagement; a cold
  `REVIEW-ONLY` Fable engagement (or, for trivial diffs, the Sonnet `reviewer` at zero
  Fable) judges the result. Tiered so no diff is double-reviewed by default.

## Install

```
git clone https://github.com/casualsav/fable-bench
./fable-bench/install.sh
```

This copies the skills and agents into your Claude config dir
(`~/.claude`, or `$CLAUDE_CONFIG_DIR`). Your `CLAUDE.md` is untouched by
default (stale blocks from earlier installs are stripped). If you already have
an agent of your own under a worker's name (`reviewer.md`, say), it is set aside
in `fable-bench-kept/agents` and `uninstall.sh` puts it back. A `settings.json`
or `CLAUDE.md` that is a link into a dotfiles repo stays one. The installer asks
three questions (env vars skip them for non-interactive installs):

1. **Fable plan effort** (`FABLE_EFFORT`, recommended **high**).
2. **Fable review effort** (`FABLE_REVIEW_EFFORT`, recommended **medium**) —
   applied as the per-invocation override on the warm review, mid-consults, and
   cold REVIEW-ONLY engagements.
3. **Lead mode** (`FABLE_LEAD`, default **no**) — say `yes` if you run
   sessions with Fable as the driving model; it merges the lead-mode block into
   `CLAUDE.md` behind sentinels.

Worker efforts are pinned in frontmatter (they cost speed, not Fable):
verification + explore `low` · coder + smoke-tester `medium` · test-writer `high` ·
engineer + reviewer `high`. Worker models are tier aliases (`sonnet`, `opus`,
`haiku`, `fable`), so each worker runs the newest model of its tier that your
Claude Code resolves — nothing to re-pin when a model ships.

User skills aren't namespaced, so the command is exactly `/fable`. Restart / reload your session after
installing.

**Or as a Claude Code plugin** — managed by `/plugin`, no script to run:

```
/plugin marketplace add casualsav/fable-bench
/plugin install fable-bench@fable-bench
```

(From a shell: `claude plugin install fable-bench --marketplace casualsav/fable-bench`.)

What differs from the script install:

- Claude Code namespaces everything a plugin ships: the command is
  `/fable-bench:fable` and the workers are `fable-bench:coder`,
  `fable-bench:explorer` and so on. A session-start hook tells every session
  so, since the kit's own files use the bare names.
- Lead mode needs no `CLAUDE.md` block and is not a question: the same hook
  carries the lead-mode block, which only a Fable-led session acts on.
- The subagent guard arrives as a plugin hook (it still needs `bun`), and
  knows the plugin's workers by their prefixed names.
- The Fable efforts are the shipped ones (plan `high`, review `medium`).

Use one of the two installs, not both.

## Uninstall

```
./fable-bench/uninstall.sh
```

Or, for the plugin install:

```
/plugin uninstall fable-bench@fable-bench
/plugin marketplace remove fable-bench
```

`uninstall.sh` also removes the subagent guard's entry from
`~/.claude/settings.json`, leaving every other hook and setting in place.
The kit never sets your context window or compaction: those are your
harness's. (One earlier release set a Fable auto-compact window; `install.sh`
and `uninstall.sh` now take that value back out, and leave a window you set
yourself alone.)

`/fable` writes nothing persistent beyond those files — its only
runtime state is an in-session task checkpoint that lives and dies with the
session — so nothing is left behind.

## Subagent guard

An `Agent` call whose `subagent_type` pins no model inherits the **parent
session's** model. That is how one Fable-led session turned five unnamed
subagents into ~1,000 web fetches at Fable rates on 2026-09-20. `install.sh`
registers a `PreToolUse` hook on the `Agent` tool in `~/.claude/settings.json`
to close it — a hook rather than a setting, because the rule is for Fable-led
sessions only and a settings default would be box-wide.

The hook decides from its own input and the installed agent files — no model
call, no network:

- **Under a Fable-led parent**, a spawn that would inherit — `general-purpose`,
  `Explore`, `Plan`, an agent file with no `model:`, a call with no
  `subagent_type` — is **rewritten** to `model: opus` (one step down from Fable
  rather than two) via `hookSpecificOutput.updatedInput`, and carries a
  one-line notice that a defined worker is preferred. The call is not blocked.
- **Under a Sonnet- or Opus-led parent**, nothing happens at all: no rewrite,
  no notice. Their subagents inherit exactly as they did before.
- **`fork` is denied under a Fable-led parent**, whatever `model` it carries:
  a fork always runs on the session's own model and ignores a model override,
  so it cannot be pinned.
- **Always allowed untouched:** a `subagent_type` whose agent file — user-level
  or the project's own `.claude/agents` — pins a non-Fable `model:`, since it
  cannot inherit; any other call passing an explicit non-Fable `model`; and
  Claude Code's own `web-fetch`, `claude-code-guide` and `statusline-setup`,
  which run on Haiku or Sonnet and would only be raised to Opus.
- **Always denied:** a spawn whose `model` names Fable or Mythos. No subagent
  runs on Fable.
- **`fable-planner` is denied under a Fable-led parent**: its frontmatter pins
  Fable, and a Fable lead is already the planner. Below-Fable parents spawn it as usual — that is what `/fable` is.

Claude Code 2.1.345 and later tell the hook which model is making the call, a
subagent's own model when a subagent is the one spawning, so the guard is right
from a session's first action, straight after a `/model` switch, and for nested
spawns. On an older version it reads the last assistant entry in the session
transcript instead. That entry is a turn behind, and inside the **first** turn
there is none: the guard then **fails closed**, pinning the spawn to Opus rather
than leaving it to inherit, except for `fable-planner`, which only a *proven*
Fable parent blocks, so `/fable` typed as a session's first action still works.

Proved live: on 2.1.278, a hook's `updatedInput` really does change the model
the subagent runs on, and `additionalContext` reaches the model without blocking
the call; on 2.1.325 under a Fable 5.2 lead, an unnamed `general-purpose` spawn
came back on Opus with the notice attached and a `fork` was refused; on 2.1.354,
the hook's input named the calling model on a session's first call and the
subagent's model on a nested one.

## Requirements

- **Claude Fable** access (the planner agent runs on the `fable` alias, always the newest Fable; `install.sh` prompts
  for effort, recommended `high` — see below).
- **`bun`** — for the subagent guard and the `verifier`'s delta runner. Without it `install.sh`
  installs everything else and says plainly that the guard is not active.
- **For `/fable`, a harness that supports warm subagent-resume** (`SendMessage` to a spawned
  agent); lead mode works without it. The warm review resumes the plan agent; there is **no cold fallback**. If resume isn't available,
  `/fable` detects it at preflight and stops rather than half-running.

## Tuning Fable's effort

Fable's reasoning depth is set by the `effort:` frontmatter in the installed
`fable-planner` agent. `install.sh` **prompts** for it and writes your choice in —
**recommended: high** — Anthropic's own default for nontrivial work, and `/fable` only fires
on nontrivial work; Fable at medium buys little margin over the Opus driver (Fable-low is
comparable to Opus-xhigh). Raise to `xhigh` for a rare, capability-critical plan. One honest caveat: thinking
tokens bill at Fable's output rate, so effort — not the visible reply caps — is
the biggest cost dial in the system; `medium` is the legitimate lever if usage limits bite:

```
./fable-bench/install.sh                      # prompts: low | medium | high | xhigh | max
FABLE_EFFORT=high ./fable-bench/install.sh     # or set it to skip the prompt / for CI
```

Re-run with a new value to change it. (**Two efforts now govern the two engagements** —
verified: changing effort mid-conversation does NOT invalidate the message cache. The
frontmatter effort applies to the plan engagement; the warm review and any exception mid-consult
are resumed with a per-invocation override to `medium`, since they're bounded judgment
against an already-vetted plan. This makes `xhigh` plans affordable: the deep
thinking is spent once, not twice.)

## What's inside

| File | Role |
|---|---|
| `skills/fable/SKILL.md` | The `/fable` flow + all the engagement discipline (brief format, coded-output decoding, bindingness). |
| `skills/fable/LEAD.md` | The whole Fable-lead playbook, loaded by the lead-mode CLAUDE.md block (Fable-driven sessions only), context rules included. |
| `skills/fable-method/SKILL.md` | Fable’s working method distilled for the below-Fable driver — decomposition, self-verification, next-action selection. Load at the start of any nontrivial task. |
| `agents/fable-planner.md` | The Fable planner — writes the plan from the evidence brief; warm diff-review when resumed; opt-in critique mode. |
| `agents/explorer.md` | Sonnet discovery worker (grounds the brief; also spawned by the planner for its own search); a long answer goes to a notes file, and the reply is its conclusion and path. |
| `agents/researcher.md` | Sonnet web/docs research worker: searches and fetches, returns a sourced, dated summary; never writes to the repo. |
| `agents/verifier.md` | Haiku test/lint/build runner (returns distilled pass/fail for self-verify). |
| `agents/coder.md` | Opus worker (the `opus` alias): small, precisely-specced fixes. Gated by `reviewer`. |
| `agents/engineer.md` | Opus worker (the `opus` alias, always the newest Opus): behavior-preserving structural refactors, tests-first on uncovered code. |
| `agents/test-writer.md` | Sonnet worker: characterization/regression tests; orchestrator escalates gnarly cases with a spawn-time model/effort override. |
| `agents/reviewer.md` | Sonnet read-only gate: reviews worker diffs under a below-Fable driver; under a Fable lead, the breadth pass over the mechanical part of a large diff; also the zero-Fable review tier and the degraded fallback when a warm-review handle is lost. |
| `agents/smoke-tester.md` | Sonnet live prober: drives the real running app end-to-end post-deploy — green unit tests are not the finish line. |
| `scripts/subagent-guard.ts` | The `PreToolUse` hook on the `Agent` tool: under a Fable-led session it pins a spawn that would inherit to Opus, and denies `fork` and any Fable-tier spawn. |
| `scripts/install-subagent-guard.ts` | Merges (and removes) that hook in `~/.claude/settings.json`, touching no other key. |
| `subagent-guard.test.ts` | `bun test` over the guard's decision rule and the settings merge. |
| `scripts/remove-compact-window.ts` | Takes back the Fable auto-compact window one earlier release wrote to `~/.claude/settings.json`, and nothing else. |
| `compact-window.test.ts` | `bun test` over that removal and the installers that run it. |
| `install.sh` / `uninstall.sh` | User-level install of the skill + agents into `~/.claude` (`$CLAUDE_CONFIG_DIR`), giving bare `/fable`. |
| `scripts/install-lib.sh` | What both installers must agree on: the agent list, which files are the kit's, and how its block leaves a `CLAUDE.md`. |
| `scripts/settings-file.ts` | Reads and writes `settings.json` for the two scripts that change it, keeping a link a link and its permissions as they were. |
| `install.test.ts` | `bun test` over both installers in a throwaway home: what was yours before is yours after. |
| `scripts/lint-comments.ts` | Part of `bun run lint`: refuses a comment that tells history, excuses a workaround or repeats the code, and says what to do instead. |
| `lint-comments.test.ts` | `bun test` over that check. |
| `.claude-plugin/` + `hooks/hooks.json` | The plugin install: manifests, and the hooks that run the guard and the session-start context. |
| `scripts/plugin-context.ts` | Session-start hook of the plugin install: tells the session the `fable-bench:` prefix and carries the lead-mode block. |

## License

MIT
