#!/usr/bin/env bun
// PreToolUse hook on the Agent tool; `Task` is that tool's legacy name, and both match.
//
// An Agent call whose `subagent_type` pins no model inherits the parent session's model, so a
// Fable-led session that spawns `general-purpose` would run the whole fan-out at Fable rates. Under
// a Fable parent the hook pins such a call to Opus through PreToolUse `updatedInput` and adds a
// one-line notice. Under any other parent it passes the call through untouched, which is why it is a
// hook and not a settings.json env default: that would be box-wide.
//
// The rewrite cannot reach `subagent_type: "fork"`: the Agent tool documents that a fork "always
// runs on your model — a model override is ignored". Under a Fable parent a fork is denied.
//
// The decision reads the hook's input, the agent files and, on a Claude Code too old to name the
// calling model in that input, the session transcript. No model call, no network.
//
// install.sh copies this file to ~/.claude/scripts/, so it may import nothing from the repo. A
// /plugin install runs it from the plugin root via hooks/hooks.json, with CLAUDE_PLUGIN_ROOT set.
import { readFileSync, openSync, readSync, fstatSync, closeSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Every agent type the session can spawn, by name. Without a `model`, the type inherits the parent's. */
export type Roster = Map<string, { model?: string; fableBench?: boolean }>;

/** Whether the conversation doing the spawning is itself running on Fable. */
export type Parent = "fable" | "safe" | "unknown";

export type HookInput = { tool_name?: string; tool_input?: unknown; transcript_path?: string; cwd?: string; model?: unknown };

/** `updatedInput` replaces the whole tool input; `notice` is advice the session reads without being blocked. */
export type Decision =
  | { allow: true; updatedInput?: Record<string, unknown>; notice?: string }
  | { allow: false; reason: string };

/** What a Fable-led session's unnamed subagents are pinned to instead of Fable. */
export const FALLBACK_MODEL = "opus";

/** Name of the fable-bench roster manifest install.sh writes beside the agent files. */
export const MANIFEST = "fable-bench-agents";

/**
 * Claude Code's own agents that run on a small model rather than the parent's
 * (its sub-agents docs: Haiku, Haiku and Sonnet). They have no agent file to
 * read a pin from, and the fallback would raise them to Opus.
 */
const SMALL_MODEL_BUILT_INS = new Set(["claude-code-guide", "web-fetch", "statusline-setup"]);

/** A transcript can be huge, and only its last assistant turn is wanted. */
const TAIL_BYTES = 1 << 20;

const isFableModel = (m: string) => /fable|mythos/i.test(m);

/**
 * Allow, rewrite or deny one Agent call. An unreadable parent counts as Fable for a call that pins
 * no model, but not for a fork, which cannot be pinned and would have to be denied.
 */
export function decide(input: HookInput, roster: Roster, parent: Parent): Decision {
  if (input.tool_name !== "Agent" && input.tool_name !== "Task") return { allow: true };

  const ti = (typeof input.tool_input === "object" && input.tool_input !== null
    ? input.tool_input
    : {}) as Record<string, unknown>;
  const model = typeof ti.model === "string" ? ti.model.trim() : "";
  const type = typeof ti.subagent_type === "string" ? ti.subagent_type.trim() : "";
  const workers = [...roster].filter(([, e]) => e.fableBench && e.model && !isFableModel(e.model)).map(([n]) => n).sort();
  const use = workers.length
    ? ` A Fable-led session prefers the defined workers — ${workers.join(", ")}.`
    : "";

  // The tool's `model` is an enum whose only Fable-tier value is "fable"; the pattern also covers
  // full ids and Mythos in case the enum widens.
  if (model && isFableModel(model))
    return {
      allow: false,
      reason: `fable-bench: subagent model "${model}" is Fable-tier — no subagent runs on Fable. Pass \`model: ${FALLBACK_MODEL}\` instead.`,
    };

  // A fork ignores an explicit model, so it must be settled before the explicit-model allow below.
  if (type === "fork") {
    if (parent !== "fable") return { allow: true };
    return {
      allow: false,
      reason: `fable-bench: a fork always runs on this session's own model and ignores a model override, and this session is Fable-led — the fork would run on Fable.${use}`,
    };
  }

  if (model) return { allow: true };

  const entry = type ? roster.get(type) : undefined;
  if (entry?.model) {
    if (!isFableModel(entry.model)) return { allow: true };
    // fable-planner is the /fable plan: a below-Fable driver may spawn it, a Fable lead is its own
    // planner. Denied rather than rewritten, because a `model` in the tool input beats the
    // frontmatter pin and would silently turn the planner into a worker.
    if (entry.fableBench && parent !== "fable") return { allow: true };
    return {
      allow: false,
      reason: `fable-bench: \`${type}\` is pinned to "${entry.model}", which is Fable-tier, and this session is Fable-led — you are already the planner.${use}`,
    };
  }

  // An agent file that takes a built-in's name is in the roster, and replaces it.
  if (!entry && SMALL_MODEL_BUILT_INS.has(type)) return { allow: true };

  if (parent === "safe") return { allow: true };

  const what = type ? `\`${type}\` pins no model` : "this Agent call names no `subagent_type`";
  const why =
    parent === "fable"
      ? "this session is Fable-led"
      : "this session's model could not be read, so the guard assumes Fable";
  return {
    allow: true,
    updatedInput: { ...ti, model: FALLBACK_MODEL },
    notice: `fable-bench: ${what} and ${why} — the guard pinned this spawn to ${FALLBACK_MODEL} rather than let it inherit Fable.${use}`,
  };
}

/** `<key>:` from a `---`-fenced markdown frontmatter block, if it has one. */
export function frontmatterField(text: string, key: string): string | undefined {
  if (!text.startsWith("---")) return undefined;
  const end = text.indexOf("\n---", 3);
  if (end === -1) return undefined;
  const m = text.slice(0, end).match(new RegExp(`^${key}:[ \\t]*(.+?)[ \\t]*$`, "m"));
  return m ? m[1]!.replace(/^(["'])(.*)\1$/, "$2") : undefined;
}

export const frontmatterModel = (text: string) => frontmatterField(text, "model");

/**
 * Agent files in <dir>/agents into the roster, keyed by the frontmatter `name:` Claude Code spawns
 * by. An entry replaces an earlier one of the same name outright, pin included. Claude Code reads
 * `model: inherit` as the parent's model, so it is recorded as no pin at all.
 */
function readAgents(roster: Roster, dir: string, prefix = "", fableBench = false): void {
  let files: string[] = [];
  try {
    files = readdirSync(join(dir, "agents")).filter((f) => f.endsWith(".md"));
  } catch {
    /* no agents dir: every type inherits, and the parent check decides */
  }
  const mark = fableBench ? { fableBench: true } : {};
  for (const f of files) {
    let text: string;
    try {
      text = readFileSync(join(dir, "agents", f), "utf8");
    } catch {
      roster.set(prefix + f.slice(0, -3), { ...mark });
      continue;
    }
    const model = frontmatterModel(text);
    roster.set(prefix + (frontmatterField(text, "name") ?? f.slice(0, -3)), {
      model: model?.toLowerCase() === "inherit" ? undefined : model,
      ...mark,
    });
  }
}

/** The `name` in <pluginRoot>/.claude-plugin/plugin.json — a plugin's spawn prefix — if readable. */
function pluginName(pluginRoot: string): string | undefined {
  try {
    const name = JSON.parse(readFileSync(join(pluginRoot, ".claude-plugin", "plugin.json"), "utf8"))?.name;
    return typeof name === "string" && name ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The agent types this session can spawn. A project agent is read after the user's because it beats
 * a user agent of the same name in Claude Code, a file with no `model:` un-pinning that name. A
 * /plugin install has no manifest: its agents are read from <pluginRoot>/agents, all fable-bench's,
 * under "<plugin name>:<agent>", the only name Claude Code spawns a plugin agent by.
 */
export function loadRoster(claudeDir: string, cwd?: string, pluginRoot?: string): Roster {
  const roster: Roster = new Map();
  readAgents(roster, claudeDir);
  if (cwd) readAgents(roster, join(cwd, ".claude"));
  const prefix = pluginRoot ? pluginName(pluginRoot) : undefined;
  if (pluginRoot && prefix) readAgents(roster, pluginRoot, `${prefix}:`, true);
  try {
    for (const line of readFileSync(join(claudeDir, MANIFEST), "utf8").split("\n")) {
      const name = line.trim();
      if (!name || name.startsWith("#")) continue;
      roster.set(name, { ...(roster.get(name) ?? {}), fableBench: true });
    }
  } catch {
    /* fable-bench not installed here: the guard still denies inheriting spawns */
  }
  return roster;
}

/**
 * The model of the conversation making the call. Claude Code 2.1.345 and later
 * name it in the hook's input — a subagent's own model when a subagent is the
 * one spawning — and that is what an unpinned spawn inherits. Older versions
 * leave the field out, and the transcript is the only evidence.
 */
export function callerModel(input: HookInput): Parent {
  if (typeof input.model === "string" && input.model) return isFableModel(input.model) ? "fable" : "safe";
  return parentModel(input.transcript_path);
}

/**
 * The driving model as the session transcript shows it. Three limits: the
 * assistant message carrying THIS tool call has not been flushed yet, so the
 * reading is the previous turn's; on a session's very first tool call there is
 * no assistant entry at all, which reads "unknown" and fails closed; and a
 * subagent's call is given the main session's transcript, not its own.
 */
export function parentModel(transcriptPath?: string): Parent {
  if (!transcriptPath) return "unknown";
  let tail: string;
  try {
    const fd = openSync(transcriptPath, "r");
    try {
      const size = fstatSync(fd).size;
      const start = Math.max(0, size - TAIL_BYTES);
      const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
      readSync(fd, buf, 0, buf.length, start);
      tail = buf.toString("utf8");
      if (start > 0) tail = tail.slice(tail.indexOf("\n") + 1); // drop the partial first line
    } finally {
      closeSync(fd);
    }
  } catch {
    return "unknown";
  }
  const lines = tail.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes('"assistant"')) continue;
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const m = o?.type === "assistant" ? o?.message?.model : undefined;
    // "<synthetic>" marks a notice Claude Code wrote itself, such as an API error: no model's turn.
    if (typeof m === "string" && m && m !== "<synthetic>") return isFableModel(m) ? "fable" : "safe";
  }
  return "unknown";
}

/** `additionalContext` reaches the model as a system-reminder, without blocking the call. */
export function allowPayload(d: { updatedInput?: Record<string, unknown>; notice?: string }): string {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      ...(d.updatedInput !== undefined && { updatedInput: d.updatedInput }),
      ...(d.notice !== undefined && { additionalContext: d.notice }),
    },
  });
}

export function denyPayload(reason: string): string {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  });
}

if (import.meta.main) {
  const raw = await Bun.stdin.text();
  let input: HookInput;
  try {
    input = JSON.parse(raw);
  } catch {
    process.exit(0); // Not a payload we understand — never block on our own bug.
  }
  const claudeDir = process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME ?? "", ".claude");
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : undefined;
  const pluginRoot = process.env.CLAUDE_PLUGIN_ROOT || undefined;
  const d = decide(input, loadRoster(claudeDir, cwd, pluginRoot), callerModel(input));
  if (!d.allow) console.log(denyPayload(d.reason));
  else if (d.updatedInput || d.notice) console.log(allowPayload(d));
  process.exit(0);
}
