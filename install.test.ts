// install.test.ts — install.sh and uninstall.sh against a throwaway home: what
// was there before the kit is still there while it is installed, and after it
// is gone. Each test runs the real scripts.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = import.meta.dir;
let home: string;
let cfg: string;

beforeEach(() => {
  // A space in the path, as a home folder may have one.
  home = mkdtempSync(join(tmpdir(), "fb install-"));
  cfg = join(home, ".claude");
  mkdirSync(cfg);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const put = (file: string, text: string) => {
  mkdirSync(dirname(join(cfg, file)), { recursive: true });
  writeFileSync(join(cfg, file), text);
};
const read = (file: string) => readFileSync(join(cfg, file), "utf8");

const attempt = (script: string, env: Record<string, string> = {}) =>
  spawnSync("bash", [join(ROOT, script)], {
    env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: cfg, FABLE_LEAD: "no", ...env },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

function run(script: string, env: Record<string, string> = {}) {
  const r = attempt(script, env);
  expect(`${script} exit ${r.status} ${r.stderr}`).toStartWith(`${script} exit 0`);
  return r;
}

test("an agent of the user's own that shares a worker's name is kept, and put back on uninstall", () => {
  put("agents/reviewer.md", "my own reviewer\n");
  put("agents/unrelated.md", "mine too\n");
  expect(run("install.sh").stdout).toContain("reviewer");
  expect(read("agents/reviewer.md")).toContain("name: reviewer");
  // A second install must not mistake the kit's own copy for the user's.
  run("install.sh");
  run("uninstall.sh");
  expect(read("agents/reviewer.md")).toBe("my own reviewer\n");
  expect(read("agents/unrelated.md")).toBe("mine too\n");
  expect(existsSync(join(cfg, "agents", "coder.md"))).toBe(false);
  expect(existsSync(join(cfg, "fable-bench-kept"))).toBe(false);
});

test("an agent linked in from a dotfiles repo comes back as the same working link", () => {
  mkdirSync(join(home, "dotfiles"));
  writeFileSync(join(home, "dotfiles", "reviewer.md"), "my linked reviewer\n");
  mkdirSync(join(cfg, "agents"));
  symlinkSync("../../dotfiles/reviewer.md", join(cfg, "agents", "reviewer.md"));
  run("install.sh");
  expect(read("agents/reviewer.md")).toContain("name: reviewer");
  expect(run("uninstall.sh").stdout).toContain("reviewer.md");
  expect(lstatSync(join(cfg, "agents", "reviewer.md")).isSymbolicLink()).toBe(true);
  expect(read("agents/reviewer.md")).toBe("my linked reviewer\n");
});

test("an uninstall that stops partway, or runs twice, never costs the user the agent it put back", () => {
  put("agents/reviewer.md", "my own reviewer\n");
  run("install.sh");
  const settings = read("settings.json");
  put("settings.json", "{ not json");
  const stopped = attempt("uninstall.sh");
  expect(stopped.status).toBe(1);
  expect(stopped.stderr).toContain("not valid JSON");
  put("settings.json", settings);
  run("uninstall.sh");
  expect(read("agents/reviewer.md")).toBe("my own reviewer\n");
  run("uninstall.sh");
  expect(read("agents/reviewer.md")).toBe("my own reviewer\n");
});

test("a stray file beside the set-aside agents, or none left there, does not stop an uninstall", () => {
  put("agents/reviewer.md", "my own reviewer\n");
  run("install.sh");
  put("fable-bench-kept/agents/.DS_Store", "");
  run("uninstall.sh");
  expect(read("agents/reviewer.md")).toBe("my own reviewer\n");
  expect(existsSync(join(cfg, "skills", "fable"))).toBe(false);
  expect(existsSync(join(cfg, "fable-bench-kept", "agents", ".DS_Store"))).toBe(true);
  run("uninstall.sh");
});

test("agents of an install from before the agent list existed are the kit's, not the user's", () => {
  for (const skill of ["fable", "oracle"]) {
    put(`skills/${skill}/SKILL.md`, "Spawn `fable-planner`.\n");
    put("agents/coder.md", "an older coder of the kit's\n");
    run("install.sh");
    expect(existsSync(join(cfg, "fable-bench-kept"))).toBe(false);
    run("uninstall.sh");
    expect(existsSync(join(cfg, "agents", "coder.md"))).toBe(false);
  }
});

test("a skill named oracle is removed only when it is the one this kit used to ship", () => {
  put("skills/oracle/SKILL.md", "---\nname: oracle\n---\nsomebody else's oracle\n");
  run("install.sh");
  run("uninstall.sh");
  expect(read("skills/oracle/SKILL.md")).toContain("somebody else's");
  put("skills/oracle/SKILL.md", "---\nname: oracle\n---\nSpawn `fable-planner`.\n");
  run("install.sh");
  expect(existsSync(join(cfg, "skills", "oracle"))).toBe(false);
});

test("linked settings.json and CLAUDE.md stay links, and settings.json keeps its permissions", () => {
  const dot = join(home, "dotfiles");
  mkdirSync(dot);
  writeFileSync(join(dot, "settings.json"), '{"model":"opus"}\n', { mode: 0o600 });
  writeFileSync(join(dot, "CLAUDE.md"), "my rules"); // no newline at its end
  for (const f of ["settings.json", "CLAUDE.md"]) symlinkSync(join(dot, f), join(cfg, f));

  run("install.sh", { FABLE_LEAD: "yes" });
  expect(JSON.parse(readFileSync(join(dot, "settings.json"), "utf8")).hooks.PreToolUse).toHaveLength(1);
  expect(readFileSync(join(dot, "CLAUDE.md"), "utf8")).toContain("fable-bench lead mode");
  run("uninstall.sh");
  expect(JSON.parse(readFileSync(join(dot, "settings.json"), "utf8"))).toEqual({ model: "opus" });
  expect(readFileSync(join(dot, "CLAUDE.md"), "utf8")).toBe("my rules\n");
  for (const f of ["settings.json", "CLAUDE.md"]) expect(`${f} ${lstatSync(join(cfg, f)).isSymbolicLink()}`).toBe(`${f} true`);
  expect(statSync(join(dot, "settings.json")).mode & 0o777).toBe(0o600);
});

test("uninstalling without bun says which hook is left, and a later run with bun removes it", () => {
  run("install.sh");
  // The system's own tools only: no bun on the PATH.
  expect(run("uninstall.sh", { PATH: "/usr/bin:/bin" }).stderr).toContain("fable-bench:subagent-guard");
  run("uninstall.sh");
  expect(JSON.parse(read("settings.json")).hooks).toBeUndefined();
});

test("a second agent of the user's own under one name is refused, not written over the first", () => {
  put("fable-bench-kept/agents/coder.md", "my first coder\n");
  put("agents/coder.md", "my second coder\n");
  put("agents/explorer.md", "my explorer\n");
  const r = attempt("install.sh");
  expect(r.status).toBe(1);
  expect(r.stderr).toContain("both yours");
  expect(read("fable-bench-kept/agents/coder.md")).toBe("my first coder\n");
  expect(read("agents/coder.md")).toBe("my second coder\n");
  expect(read("agents/explorer.md")).toBe("my explorer\n");
});

test("without lead mode no CLAUDE.md appears", () => {
  run("install.sh");
  expect(existsSync(join(cfg, "CLAUDE.md"))).toBe(false);
});

test("a lead-mode block that lost its end marker costs the user none of their own text", () => {
  put("CLAUDE.md", "before\n<!-- fable-bench:begin -->\nhalf a block\nmy rules after it\n");
  expect(run("install.sh").stderr).toContain("<!-- fable-bench:end -->");
  run("uninstall.sh");
  expect(read("CLAUDE.md")).toContain("my rules after it");
});

test("the verifier is told where its delta runner is installed", () => {
  run("install.sh");
  const path = read("agents/verifier.md").match(/bun "([^"]+)" --against/)?.[1];
  expect(path).toBe(join(cfg, "scripts", "verify-against.ts"));
  expect(existsSync(path as string)).toBe(true);
});

test("the installed hook command runs from a path with a space in it", () => {
  run("install.sh");
  const command = JSON.parse(read("settings.json")).hooks.PreToolUse[0].hooks[0].command;
  const r = spawnSync("sh", ["-c", command], {
    input: JSON.stringify({ tool_name: "Agent", tool_input: { subagent_type: "Explore" }, model: "claude-fable-5-2" }),
    env: { ...process.env, CLAUDE_CONFIG_DIR: cfg },
    encoding: "utf8",
  });
  expect(r.stderr).toBe("");
  expect(JSON.parse(r.stdout).hookSpecificOutput.updatedInput.model).toBe("opus");
});
