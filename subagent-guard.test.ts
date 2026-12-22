// subagent-guard.test.ts — the decision rule of the PreToolUse guard on the
// Agent tool, plus the settings.json merge that installs it.
//
// The hazard the owner named (2026-09-20): an Agent call that pins no model
// inherits the PARENT session's model, so a Fable-led session spawning
// `general-purpose` ran the fan-out at Fable rates. The fix applies to
// Fable-led sessions ONLY, so it lives in the hook rather than in a box-wide
// setting: under a Fable parent the guard rewrites the call to `model: opus`;
// a Sonnet- or Opus-led parent passes through untouched.
import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decide, loadRoster, callerModel, parentModel, frontmatterModel, denyPayload, allowPayload,
  MANIFEST, FALLBACK_MODEL, type Roster, type Parent,
} from "./scripts/subagent-guard.ts";
import {
  mergeSettings, guardEntry, MARKER, STALE_ENV_KEY, STALE_ENV_VALUE,
} from "./scripts/install-subagent-guard.ts";

const ROSTER: Roster = new Map([
  ["coder", { model: "claude-sonnet-5", fableBench: true }],
  ["explorer", { model: "claude-sonnet-5", fableBench: true }],
  ["researcher", { model: "claude-sonnet-5", fableBench: true }],
  ["engineer", { model: "claude-opus-5", fableBench: true }],
  ["verifier", { model: "claude-haiku-4-5-20251001", fableBench: true }],
  ["fable-planner", { model: "claude-fable-5", fableBench: true }],
  // Not fable-bench's, but pinned to a non-Fable model, so it cannot inherit.
  ["assistant", { model: "claude-sonnet-5" }],
  ["broker-verifier", { model: "sonnet" }],
  // An agent file with no `model:` — it inherits, exactly like general-purpose.
  ["unpinned", {}],
]);

const PARENTS: Parent[] = ["fable", "safe", "unknown"];
// `fork` is not here: it always runs on the session's own model, so it has
// its own rule (see "the fork" below).
const INHERITING = ["general-purpose", "Explore", "Plan", "claude", "unpinned"];

const call = (tool_input: Record<string, unknown>, parent: Parent, tool_name = "Agent") =>
  decide({ tool_name, tool_input }, ROSTER, parent);

// ---- under a Fable-led parent: rewritten, not blocked ------------------------

test("a Fable parent's inheriting spawn is rewritten to the Opus fallback", () => {
  for (const t of INHERITING) {
    const d = call({ subagent_type: t, prompt: "go" }, "fable");
    expect(d.allow).toBe(true);
    expect(d.allow && d.updatedInput).toEqual({ subagent_type: t, prompt: "go", model: FALLBACK_MODEL });
  }
});

test("the rewrite keeps the rest of the tool input intact", () => {
  const d = call({ subagent_type: "general-purpose", prompt: "go", description: "d", run_in_background: true }, "fable");
  expect(d.allow && d.updatedInput).toEqual({
    subagent_type: "general-purpose", prompt: "go", description: "d", run_in_background: true, model: FALLBACK_MODEL,
  });
});

test("the rewritten call carries a notice naming the defined workers", () => {
  const d = call({ subagent_type: "general-purpose" }, "fable");
  expect(d.allow && d.notice).toContain(`pinned this spawn to ${FALLBACK_MODEL}`);
  expect(d.allow && d.notice).toContain("researcher");
});

test("a Fable parent still may not spawn fable-planner — its frontmatter pin beats any rewrite", () => {
  const d = call({ subagent_type: "fable-planner", prompt: "plan" }, "fable");
  expect(d.allow).toBe(false);
  expect(!d.allow && d.reason).toContain("already the planner");
});

test("a Fable parent's defined workers are passed through untouched", () => {
  for (const t of ["coder", "explorer", "researcher", "engineer", "verifier", "broker-verifier", "assistant"])
    expect(call({ subagent_type: t, prompt: "go" }, "fable")).toEqual({ allow: true });
});

// ---- under a below-Fable parent: nothing happens at all ----------------------

test("a proven non-Fable parent is never rewritten and never nudged", () => {
  for (const t of [...INHERITING, "fork", "coder", "assistant", "fable-planner"])
    expect(call({ subagent_type: t, prompt: "go" }, "safe")).toEqual({ allow: true });
  expect(call({ prompt: "go" }, "safe")).toEqual({ allow: true });
});

test("the bridge's own `assistant` agent is never denied and never rewritten", () => {
  for (const parent of PARENTS) expect(call({ subagent_type: "assistant", prompt: "look" }, parent)).toEqual({ allow: true });
});

// ---- when the parent cannot be read ------------------------------------------

test("an unreadable parent fails closed — rewritten, never left to inherit", () => {
  const d = call({ subagent_type: "general-purpose" }, "unknown");
  expect(d.allow).toBe(true);
  expect(d.allow && d.updatedInput?.model).toBe(FALLBACK_MODEL);
  expect(d.allow && d.notice).toContain("could not be read");
});

test("failing closed does not block fable-planner — only a proven Fable parent does", () => {
  expect(call({ subagent_type: "fable-planner" }, "unknown")).toEqual({ allow: true });
});

// ---- the model parameter ------------------------------------------------------

test("a Fable model is denied under every parent, however it is spelled", () => {
  for (const model of ["fable", "claude-fable-5-1", "Mythos", "claude-fable-5"])
    for (const parent of PARENTS) {
      const d = call({ subagent_type: "explorer", model }, parent);
      expect(d.allow).toBe(false);
      expect(!d.allow && d.reason).toContain(`model: ${FALLBACK_MODEL}`);
    }
});

test("an explicit non-Fable model is always allowed untouched — it pins, so it cannot inherit", () => {
  expect(call({ subagent_type: "general-purpose", model: "sonnet" }, "fable")).toEqual({ allow: true });
  expect(call({ subagent_type: "explorer", model: "opus" }, "fable")).toEqual({ allow: true });
  expect(call({ model: "sonnet", prompt: "go" }, "fable")).toEqual({ allow: true });
});

// ---- the fork -----------------------------------------------------------------
// The Agent tool documents (2.1.325) that a fork always runs on the session's
// own model and ignores a model override, so neither the rewrite nor an
// explicit model can keep it off Fable.

test("a Fable parent may not fork, whatever model the call carries", () => {
  for (const model of [undefined, "opus", "sonnet", "haiku"]) {
    const d = call({ subagent_type: "fork", prompt: "go", ...(model && { model }) }, "fable");
    expect(d.allow).toBe(false);
  }
});

test("a fork asking for a Fable model keeps the Fable-model denial", () => {
  for (const parent of PARENTS) {
    const d = call({ subagent_type: "fork", model: "fable" }, parent);
    expect(d.allow).toBe(false);
    expect(!d.allow && d.reason).toContain(`model: ${FALLBACK_MODEL}`);
  }
});

test("a fork under a below-Fable or unreadable parent is allowed untouched — it cannot be pinned", () => {
  for (const parent of ["safe", "unknown"] as Parent[])
    for (const model of [undefined, "opus"])
      expect(call({ subagent_type: "fork", prompt: "go", ...(model && { model }) }, parent)).toEqual({ allow: true });
});

// ---- plumbing -----------------------------------------------------------------

test("the legacy `Task` tool name is guarded too, and other tools are not", () => {
  expect(call({ subagent_type: "general-purpose" }, "fable", "Task").allow).toBe(true);
  expect(call({ subagent_type: "general-purpose" }, "fable", "Task").allow && call({ subagent_type: "general-purpose" }, "fable", "Task").updatedInput?.model).toBe(FALLBACK_MODEL);
  expect(call({ command: "ls" }, "fable", "Bash")).toEqual({ allow: true });
});

test("the payloads are the documented PreToolUse forms", () => {
  expect(JSON.parse(denyPayload("nope"))).toEqual({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "nope" },
  });
  // No permissionDecision: the call proceeds, with a new input and a line to read.
  expect(JSON.parse(allowPayload({ updatedInput: { model: "opus" }, notice: "fyi" }))).toEqual({
    hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { model: "opus" }, additionalContext: "fyi" },
  });
});

test("frontmatterModel reads only a leading --- block", () => {
  expect(frontmatterModel("---\nname: x\nmodel: claude-sonnet-5\n---\nbody\n")).toBe("claude-sonnet-5");
  expect(frontmatterModel("---\nname: x\n---\nmodel: claude-sonnet-5\n")).toBeUndefined();
  expect(frontmatterModel("no frontmatter\n")).toBeUndefined();
  expect(frontmatterModel('---\nmodel: "haiku"\n---\n')).toBe("haiku");
});

test("loadRoster reads every installed agent file and marks fable-bench's own", () => {
  const dir = mkdtempSync(join(tmpdir(), "subguard-roster-"));
  try {
    mkdirSync(join(dir, "agents"));
    const write = (n: string, model?: string) =>
      writeFileSync(join(dir, "agents", `${n}.md`), `---\nname: ${n}\n${model ? `model: ${model}\n` : ""}---\nbody\n`);
    write("explorer", "claude-sonnet-5");
    write("fable-planner", "claude-fable-5");
    write("assistant", "claude-sonnet-5");
    write("unpinned");
    writeFileSync(join(dir, MANIFEST), "explorer\nfable-planner\n\n# a comment\n");
    const roster = loadRoster(dir);
    expect([...roster.keys()].sort()).toEqual(["assistant", "explorer", "fable-planner", "unpinned"]);
    expect(roster.get("explorer")).toEqual({ model: "claude-sonnet-5", fableBench: true });
    expect(roster.get("assistant")).toEqual({ model: "claude-sonnet-5" });
    expect(roster.get("unpinned")?.model).toBeUndefined();
    expect(decide({ tool_name: "Agent", tool_input: { subagent_type: "assistant" } }, roster, "fable")).toEqual({ allow: true });
    const d = decide({ tool_name: "Agent", tool_input: { subagent_type: "unpinned" } }, roster, "fable");
    expect(d.allow && d.updatedInput?.model).toBe(FALLBACK_MODEL);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadRoster keys an agent by its frontmatter name, falling back to the filename", () => {
  const dir = mkdtempSync(join(tmpdir(), "subguard-names-"));
  try {
    mkdirSync(join(dir, "agents"));
    writeFileSync(join(dir, "agents", "file-name.md"), "---\nname: real-name\nmodel: haiku\n---\nbody\n");
    writeFileSync(join(dir, "agents", "nameless.md"), "---\nmodel: sonnet\n---\nbody\n");
    writeFileSync(join(dir, MANIFEST), "real-name\n");
    const roster = loadRoster(dir);
    expect([...roster.keys()].sort()).toEqual(["nameless", "real-name"]);
    expect(roster.get("real-name")).toEqual({ model: "haiku", fableBench: true });
    expect(roster.get("nameless")).toEqual({ model: "sonnet" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadRoster reads the project's agents, which replace user agents of the same name", () => {
  const home = mkdtempSync(join(tmpdir(), "subguard-project-"));
  const claudeDir = join(home, ".claude");
  const project = join(home, "proj");
  try {
    mkdirSync(join(claudeDir, "agents"), { recursive: true });
    mkdirSync(join(project, ".claude", "agents"), { recursive: true });
    const write = (dir: string, n: string, model?: string) =>
      writeFileSync(join(dir, "agents", `${n}.md`), `---\nname: ${n}\n${model ? `model: ${model}\n` : ""}---\nbody\n`);
    const projDir = join(project, ".claude");
    write(claudeDir, "explorer", "sonnet");
    write(claudeDir, "shadowed");
    write(claudeDir, "unpinned-by-project", "sonnet");
    write(claudeDir, "user-only", "opus");
    write(projDir, "shadowed", "haiku");
    write(projDir, "unpinned-by-project");
    write(projDir, "project-only", "haiku");
    write(projDir, "project-fable", "fable");
    writeFileSync(join(claudeDir, MANIFEST), "explorer\nshadowed\n");

    const roster = loadRoster(claudeDir, project);
    expect([...roster.keys()].sort()).toEqual(
      ["explorer", "project-fable", "project-only", "shadowed", "unpinned-by-project", "user-only"],
    );
    expect(roster.get("shadowed")).toEqual({ model: "haiku", fableBench: true });
    expect(roster.get("unpinned-by-project")?.model).toBeUndefined();
    expect(roster.get("user-only")).toEqual({ model: "opus" });

    // A project agent pinned below Fable is not silently upgraded to the fallback.
    const run = (t: string) => decide({ tool_name: "Agent", tool_input: { subagent_type: t } }, roster, "fable");
    expect(run("project-only")).toEqual({ allow: true });
    expect(run("shadowed")).toEqual({ allow: true });
    const unpinned = run("unpinned-by-project");
    expect(unpinned.allow && unpinned.updatedInput?.model).toBe(FALLBACK_MODEL);
    // A project agent pinned to Fable under a Fable parent is denied like any other.
    const fable = run("project-fable");
    expect(fable.allow).toBe(false);
    expect(!fable.allow && fable.reason).toContain("Fable-tier");

    // No project agents dir, or no cwd at all: the user roster alone.
    expect([...loadRoster(claudeDir, join(home, "nowhere")).keys()].sort()).toEqual(
      ["explorer", "shadowed", "unpinned-by-project", "user-only"],
    );
    expect(loadRoster(claudeDir).get("shadowed")?.model).toBeUndefined();
    // cwd whose .claude IS the config dir: the same dir read twice changes nothing.
    expect(loadRoster(claudeDir, home)).toEqual(loadRoster(claudeDir));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("loadRoster with no agents dir is empty", () => {
  const dir = mkdtempSync(join(tmpdir(), "subguard-empty-"));
  try {
    expect(loadRoster(dir).size).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- a /plugin install --------------------------------------------------------
// A plugin's agents are spawnable only as "<plugin name>:<agent>" (measured
// 2026-11-15 on 2.1.325), and a plugin-only install has neither user-level
// agent copies nor the manifest, so the plugin dir itself is the evidence.

const writeAgent = (dir: string, n: string, model?: string) =>
  writeFileSync(join(dir, "agents", `${n}.md`), `---\nname: ${n}\n${model ? `model: ${model}\n` : ""}---\nbody\n`);

/** A plugin root holding fable-bench's agents, as the repo ships them. */
function pluginFixture(home: string, name: string | null = "fable-bench"): string {
  const root = join(home, "plugin");
  mkdirSync(join(root, "agents"), { recursive: true });
  if (name !== null) {
    mkdirSync(join(root, ".claude-plugin"));
    writeFileSync(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name }));
  }
  writeAgent(root, "explorer", "sonnet");
  writeAgent(root, "coder", "opus");
  writeAgent(root, "verifier", "haiku");
  writeAgent(root, "fable-planner", "fable");
  return root;
}

test("loadRoster reads a plugin's agents under their prefixed names, all fable-bench's", () => {
  const home = mkdtempSync(join(tmpdir(), "subguard-plugin-"));
  const claudeDir = join(home, ".claude");
  try {
    mkdirSync(claudeDir);
    const root = pluginFixture(home);
    const roster = loadRoster(claudeDir, undefined, root);
    expect([...roster.keys()].sort()).toEqual(
      ["fable-bench:coder", "fable-bench:explorer", "fable-bench:fable-planner", "fable-bench:verifier"],
    );
    expect(roster.get("fable-bench:explorer")).toEqual({ model: "sonnet", fableBench: true });
    expect(roster.get("fable-bench:fable-planner")).toEqual({ model: "fable", fableBench: true });

    const run = (t: string, parent: Parent) => decide({ tool_name: "Agent", tool_input: { subagent_type: t } }, roster, parent);
    // Kit workers keep their own pins — Sonnet and Haiku are not forced up to Opus.
    for (const t of ["fable-bench:explorer", "fable-bench:coder", "fable-bench:verifier"])
      expect(run(t, "fable")).toEqual({ allow: true });
    // The planner keeps its /fable exemption: denied only under a Fable parent.
    expect(run("fable-bench:fable-planner", "fable").allow).toBe(false);
    expect(run("fable-bench:fable-planner", "safe")).toEqual({ allow: true });
    expect(run("fable-bench:fable-planner", "unknown")).toEqual({ allow: true });
    // A bare name is not what the plugin answers to, and there is no user-level file.
    const bare = run("explorer", "fable");
    expect(bare.allow && bare.updatedInput?.model).toBe(FALLBACK_MODEL);
    // The notice offers the names that actually spawn.
    const gp = run("general-purpose", "fable");
    expect(gp.allow && gp.notice).toContain("fable-bench:explorer");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("loadRoster skips a plugin whose name cannot be read", () => {
  const home = mkdtempSync(join(tmpdir(), "subguard-plugin-noname-"));
  try {
    mkdirSync(join(home, ".claude"));
    expect(loadRoster(join(home, ".claude"), undefined, pluginFixture(home, null)).size).toBe(0);
    mkdirSync(join(home, "plugin", ".claude-plugin"));
    writeFileSync(join(home, "plugin", ".claude-plugin", "plugin.json"), "{ not json");
    expect(loadRoster(join(home, ".claude"), undefined, join(home, "plugin")).size).toBe(0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("both installs at once keep both names, each fable-bench's", () => {
  const home = mkdtempSync(join(tmpdir(), "subguard-plugin-both-"));
  const claudeDir = join(home, ".claude");
  try {
    mkdirSync(join(claudeDir, "agents"), { recursive: true });
    writeAgent(claudeDir, "coder", "opus");
    writeFileSync(join(claudeDir, MANIFEST), "coder\n");
    const roster = loadRoster(claudeDir, undefined, pluginFixture(home));
    expect(roster.get("coder")).toEqual({ model: "opus", fableBench: true });
    expect(roster.get("fable-bench:coder")).toEqual({ model: "opus", fableBench: true });
    // Without a plugin root the roster is exactly the install.sh one.
    expect([...loadRoster(claudeDir).keys()]).toEqual(["coder"]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---- `model: inherit` -----------------------------------------------------------
// Claude Code reads `model: inherit` as "the parent's model", which under a
// Fable parent is Fable — it is the absence of a pin, not a pin.

test("`model: inherit` is no pin, at user level or project level", () => {
  const home = mkdtempSync(join(tmpdir(), "subguard-inherit-"));
  const claudeDir = join(home, ".claude");
  const project = join(home, "proj");
  try {
    mkdirSync(join(claudeDir, "agents"), { recursive: true });
    mkdirSync(join(project, ".claude", "agents"), { recursive: true });
    writeAgent(claudeDir, "user-inherit", "inherit");
    writeAgent(claudeDir, "shadowed", "sonnet");
    writeAgent(join(project, ".claude"), "project-inherit", "inherit");
    writeAgent(join(project, ".claude"), "shadowed", "inherit");
    const roster = loadRoster(claudeDir, project);
    for (const t of ["user-inherit", "project-inherit", "shadowed"]) {
      expect(roster.get(t)?.model).toBeUndefined();
      const d = decide({ tool_name: "Agent", tool_input: { subagent_type: t } }, roster, "fable");
      expect(d.allow && d.updatedInput?.model).toBe(FALLBACK_MODEL);
      expect(decide({ tool_name: "Agent", tool_input: { subagent_type: t } }, roster, "safe")).toEqual({ allow: true });
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("parentModel reads the driving model off the transcript tail", () => {
  const dir = mkdtempSync(join(tmpdir(), "subguard-transcript-"));
  const write = (n: string, lines: unknown[]) => {
    const p = join(dir, n);
    writeFileSync(p, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    return p;
  };
  try {
    const turn = (model: string) => ({ type: "assistant", message: { model, content: [] } });
    expect(parentModel(write("fable.jsonl", [{ type: "user" }, turn("claude-fable-5-1"), { type: "user" }]))).toBe("fable");
    expect(parentModel(write("sonnet.jsonl", [turn("claude-opus-5"), turn("claude-sonnet-5")]))).toBe("safe");
    // The LAST assistant entry wins: a session switched onto Fable reads fable.
    expect(parentModel(write("switch.jsonl", [turn("claude-sonnet-5"), turn("claude-fable-5-1")]))).toBe("fable");
    expect(parentModel(write("none.jsonl", [{ type: "user" }, { type: "attachment" }]))).toBe("unknown");
    expect(parentModel(write("empty.jsonl", []))).toBe("unknown");
    expect(parentModel(join(dir, "missing.jsonl"))).toBe("unknown");
    expect(parentModel(undefined)).toBe("unknown");
    // Only the tail is read, so a big transcript still finds its last turn.
    const big = [turn("claude-fable-5-1"), ...Array.from({ length: 400 }, () => ({ type: "user", pad: "x".repeat(4096) })), turn("claude-sonnet-5")];
    expect(parentModel(write("big.jsonl", big))).toBe("safe");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an API-error entry does not hide the Fable turn before it", () => {
  const dir = mkdtempSync(join(tmpdir(), "subguard-synthetic-"));
  try {
    const p = join(dir, "t.jsonl");
    // Claude Code writes its own error notices as assistant entries of model "<synthetic>".
    const lines = ["claude-fable-5-2", "<synthetic>", "<synthetic>"].map((model) => ({ type: "assistant", message: { model } }));
    writeFileSync(p, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    expect(parentModel(p)).toBe("fable");
    writeFileSync(p, JSON.stringify(lines[1]) + "\n");
    expect(parentModel(p)).toBe("unknown");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the model Claude Code hands the hook beats the transcript, which only older versions need", () => {
  const dir = mkdtempSync(join(tmpdir(), "subguard-caller-"));
  try {
    const transcript = (model: string) => {
      const p = join(dir, `${model}.jsonl`);
      writeFileSync(p, JSON.stringify({ type: "assistant", message: { model } }) + "\n");
      return p;
    };
    const opus = transcript("claude-opus-5-6");
    const fable = transcript("claude-fable-5-2");
    // Switched onto Fable since the last turn, or a Fable subagent of an Opus session.
    expect(callerModel({ model: "claude-fable-5-2[1m]", transcript_path: opus })).toBe("fable");
    expect(callerModel({ model: "claude-opus-5-6", transcript_path: fable })).toBe("safe");
    // A session's first turn: the transcript holds no assistant entry yet.
    expect(callerModel({ model: "claude-sonnet-5-6", transcript_path: join(dir, "missing.jsonl") })).toBe("safe");
    expect(callerModel({ transcript_path: fable })).toBe("fable");
    expect(callerModel({ model: "", transcript_path: fable })).toBe("fable");
    expect(callerModel({})).toBe("unknown");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the hook binary rewrites under a Fable transcript and says nothing under a Sonnet one", () => {
  const dir = mkdtempSync(join(tmpdir(), "subguard-e2e-"));
  try {
    mkdirSync(join(dir, "agents"));
    writeFileSync(join(dir, MANIFEST), "explorer\ncoder\nfable-planner\n");
    for (const a of ["explorer", "coder"])
      writeFileSync(join(dir, "agents", `${a}.md`), `---\nname: ${a}\nmodel: claude-sonnet-5\n---\nbody\n`);
    writeFileSync(join(dir, "agents", "fable-planner.md"), "---\nname: fable-planner\nmodel: claude-fable-5\n---\nbody\n");
    const transcript = (name: string, model: string) => {
      const p = join(dir, name);
      writeFileSync(p, JSON.stringify({ type: "assistant", message: { model } }) + "\n");
      return p;
    };
    const fable = transcript("fable.jsonl", "claude-fable-5-1");
    const sonnet = transcript("sonnet.jsonl", "claude-sonnet-5");
    const run = (tool_input: Record<string, unknown>, transcript_path: string, cwd?: string) =>
      spawnSync("bun", [join(import.meta.dir, "scripts", "subagent-guard.ts")], {
        input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Agent", tool_input, transcript_path, cwd }),
        env: { ...process.env, CLAUDE_CONFIG_DIR: dir },
        encoding: "utf8",
      });

    const rewritten = run({ subagent_type: "general-purpose", prompt: "go" }, fable);
    expect(rewritten.status).toBe(0);
    const out = JSON.parse(rewritten.stdout).hookSpecificOutput;
    expect(out.updatedInput).toEqual({ subagent_type: "general-purpose", prompt: "go", model: FALLBACK_MODEL });
    expect(out.additionalContext).toContain("explorer");
    expect(out.permissionDecision).toBeUndefined();

    // Claude Code's own agents that run on a small model are left on it, unless an agent file takes the name.
    expect(run({ subagent_type: "web-fetch", prompt: "read" }, fable).stdout.trim()).toBe("");
    expect(run({ subagent_type: "claude-code-guide", prompt: "ask" }, fable).stdout.trim()).toBe("");
    writeFileSync(join(dir, "agents", "statusline-setup.md"), "---\nname: statusline-setup\n---\nbody\n");
    expect(JSON.parse(run({ subagent_type: "statusline-setup", prompt: "go" }, fable).stdout).hookSpecificOutput.updatedInput.model)
      .toBe(FALLBACK_MODEL);

    // The model in the hook's input decides over the transcript's.
    const switched = spawnSync("bun", [join(import.meta.dir, "scripts", "subagent-guard.ts")], {
      input: JSON.stringify({ tool_name: "Agent", tool_input: { subagent_type: "Explore" }, transcript_path: sonnet, model: "claude-fable-5-2" }),
      env: { ...process.env, CLAUDE_CONFIG_DIR: dir },
      encoding: "utf8",
    });
    expect(JSON.parse(switched.stdout).hookSpecificOutput.updatedInput.model).toBe(FALLBACK_MODEL);

    // Same call from a Sonnet-led session: nothing at all.
    expect(run({ subagent_type: "general-purpose", prompt: "go" }, sonnet).stdout.trim()).toBe("");
    expect(run({ subagent_type: "coder", prompt: "fix" }, fable).stdout.trim()).toBe("");

    const denied = run({ subagent_type: "fable-planner", prompt: "plan" }, fable);
    expect(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision).toBe("deny");

    // A fork runs on the session's model whatever it asks for.
    const fork = run({ subagent_type: "fork", model: "opus", prompt: "go" }, fable);
    expect(JSON.parse(fork.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
    expect(run({ subagent_type: "fork", model: "opus", prompt: "go" }, sonnet).stdout.trim()).toBe("");

    // A project agent's pin is read from the session's cwd and left alone.
    const project = join(dir, "proj");
    mkdirSync(join(project, ".claude", "agents"), { recursive: true });
    writeFileSync(join(project, ".claude", "agents", "lint.md"), "---\nname: lint\nmodel: haiku\n---\nbody\n");
    expect(run({ subagent_type: "lint", prompt: "go" }, fable, project).stdout.trim()).toBe("");
    expect(JSON.parse(run({ subagent_type: "lint", prompt: "go" }, fable).stdout).hookSpecificOutput.updatedInput.model)
      .toBe(FALLBACK_MODEL);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the hook binary reads the plugin's agents from CLAUDE_PLUGIN_ROOT", () => {
  const home = mkdtempSync(join(tmpdir(), "subguard-plugin-e2e-"));
  const claudeDir = join(home, ".claude");
  try {
    mkdirSync(claudeDir);
    const root = pluginFixture(home);
    const fable = join(home, "fable.jsonl");
    writeFileSync(fable, JSON.stringify({ type: "assistant", message: { model: "claude-fable-5-1" } }) + "\n");
    const run = (subagent_type: string, pluginRoot?: string) => {
      const env: Record<string, string> = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir } as Record<string, string>;
      delete env.CLAUDE_PLUGIN_ROOT;
      if (pluginRoot) env.CLAUDE_PLUGIN_ROOT = pluginRoot;
      return spawnSync("bun", [join(import.meta.dir, "scripts", "subagent-guard.ts")], {
        input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: { subagent_type }, transcript_path: fable }),
        env,
        encoding: "utf8",
      });
    };
    expect(run("fable-bench:explorer", root).stdout.trim()).toBe("");
    expect(JSON.parse(run("fable-bench:fable-planner", root).stdout).hookSpecificOutput.permissionDecision).toBe("deny");
    // CLAUDE_PLUGIN_ROOT unset — the install.sh path — knows nothing of the plugin's names.
    expect(JSON.parse(run("fable-bench:explorer").stdout).hookSpecificOutput.updatedInput.model).toBe(FALLBACK_MODEL);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---- the settings.json merge --------------------------------------------------

test("mergeSettings adds the guard without disturbing other hooks, and is idempotent", () => {
  const other = { matcher: "Bash", hooks: [{ type: "command", command: "rtk hook claude" }] };
  const before = { model: "haiku", env: { TELEGRAM_PORT: "8795" }, hooks: { PreToolUse: [other], Stop: [{ hooks: [] }] } };
  const once = mergeSettings(before, "/c/scripts/subagent-guard.ts");
  expect(once.hooks.PreToolUse).toEqual([other, guardEntry("/c/scripts/subagent-guard.ts")]);
  expect(once.hooks.Stop).toEqual(before.hooks.Stop);
  expect(once.env).toEqual({ TELEGRAM_PORT: "8795" });
  expect(once.model).toBe("haiku");
  expect(mergeSettings(once, "/c/scripts/subagent-guard.ts")).toEqual(once);
  const moved = mergeSettings(once, "/other/subagent-guard.ts");
  expect(moved.hooks.PreToolUse.filter((e: any) => e.hooks[0].command.includes(MARKER))).toHaveLength(1);
});

test("the guard writes no env at all, and clears the box-wide default it used to write", () => {
  // A settings.json with no env block stays that way.
  expect(mergeSettings({}, "/c/g.ts").env).toBeUndefined();
  // One an earlier install wrote is cleared, on install and on uninstall alike.
  const stale = { env: { TELEGRAM_PORT: "8795", [STALE_ENV_KEY]: STALE_ENV_VALUE } };
  expect(mergeSettings(stale, "/c/g.ts").env).toEqual({ TELEGRAM_PORT: "8795" });
  expect(mergeSettings(stale, "", true).env).toEqual({ TELEGRAM_PORT: "8795" });
  // The whole env block goes if that was all it held.
  expect(mergeSettings({ env: { [STALE_ENV_KEY]: STALE_ENV_VALUE } }, "/c/g.ts").env).toBeUndefined();
  // A default somebody else set by hand is not ours to remove.
  const handSet = { env: { [STALE_ENV_KEY]: "haiku" } };
  expect(mergeSettings(handSet, "/c/g.ts").env).toEqual({ [STALE_ENV_KEY]: "haiku" });
});

test("the sources never write an env default or the forcing variant", () => {
  const sources = ["install.sh", "uninstall.sh", "scripts/subagent-guard.ts"]
    .map((f) => readFileSync(join(import.meta.dir, f), "utf8"))
    .join("\n");
  expect(sources).not.toContain(STALE_ENV_KEY);
  expect(readFileSync(join(import.meta.dir, "scripts", "install-subagent-guard.ts"), "utf8"))
    .not.toContain(`${STALE_ENV_KEY}_FORCE`);
});

test("mergeSettings --uninstall removes only our entry", () => {
  const other = { matcher: "Bash", hooks: [{ type: "command", command: "rtk hook claude" }] };
  const original = { env: { TELEGRAM_PORT: "8795" }, hooks: { PreToolUse: [other] } };
  expect(mergeSettings(mergeSettings(original, "/c/g.ts"), "", true)).toEqual(original);
  expect(mergeSettings(mergeSettings({}, "/c/g.ts"), "", true)).toEqual({});
});

test("the installer CLI installs, re-installs without duplicating, and uninstalls", () => {
  const dir = mkdtempSync(join(tmpdir(), "subguard-cli-"));
  const file = join(dir, "settings.json");
  const script = join(import.meta.dir, "scripts", "install-subagent-guard.ts");
  try {
    const original = {
      model: "haiku",
      env: { TELEGRAM_PORT: "8795" },
      hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "rtk" }] }] },
    };
    writeFileSync(file, JSON.stringify({ ...original, env: { ...original.env, [STALE_ENV_KEY]: STALE_ENV_VALUE } }, null, 2));
    const run = (...args: string[]) => spawnSync("bun", [script, file, ...args], { encoding: "utf8" });
    const read = () => JSON.parse(readFileSync(file, "utf8"));

    expect(run("/c/g.ts").status).toBe(0);
    expect(read().hooks.PreToolUse).toHaveLength(2);
    // The stale box-wide default is gone; the other env key survives.
    expect(read().env).toEqual({ TELEGRAM_PORT: "8795" });
    expect(run("/c/g.ts").status).toBe(0);
    expect(read().hooks.PreToolUse).toHaveLength(2);
    expect(run("--uninstall").status).toBe(0);
    expect(read()).toEqual(original);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
