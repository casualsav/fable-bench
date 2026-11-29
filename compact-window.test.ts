// compact-window.test.ts — lead mode's Fable auto-compact window in
// settings.json, and the installers that set and remove it.
//
// The rule under test: this kit only ever touches a window it wrote. A window
// the user set by hand (or with /autocompact under the `fable` key) stays.
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeWindow, parseWindow, MODEL_KEY } from "./scripts/install-compact-window.ts";

const SCRIPT = join(import.meta.dir, "scripts", "install-compact-window.ts");

test("mergeWindow sets the Fable window and keeps every other key", () => {
  const before = {
    hooks: { PreToolUse: [] },
    modelSettings: { "claude-opus-5-5": { effortLevel: "high" }, [MODEL_KEY]: { effortLevel: "xhigh" } },
  };
  const { settings, outcome } = mergeWindow(before, 200000, null);
  expect(outcome).toBe("set");
  expect(settings).toEqual({
    hooks: { PreToolUse: [] },
    modelSettings: {
      "claude-opus-5-5": { effortLevel: "high" },
      [MODEL_KEY]: { effortLevel: "xhigh", autoCompactWindow: 200000 },
    },
  });
});

test("mergeWindow leaves a window it did not write", () => {
  const user = { modelSettings: { [MODEL_KEY]: { autoCompactWindow: 400000 } } };
  expect(mergeWindow(user, 200000, null)).toEqual({ settings: user, outcome: "kept-user-value" });
  expect(mergeWindow(user, 200000, 300000)).toEqual({ settings: user, outcome: "kept-user-value" });
  expect(mergeWindow(user, null, 300000)).toEqual({ settings: user, outcome: "kept-user-value" });
});

test("mergeWindow replaces and removes its own window, dropping emptied objects", () => {
  const ours = { modelSettings: { [MODEL_KEY]: { autoCompactWindow: 200000 } } };
  expect(mergeWindow(ours, 300000, 200000).settings).toEqual({
    modelSettings: { [MODEL_KEY]: { autoCompactWindow: 300000 } },
  });
  expect(mergeWindow(ours, 200000, 200000).outcome).toBe("unchanged");
  expect(mergeWindow(ours, null, 200000)).toEqual({ settings: {}, outcome: "removed" });
  expect(mergeWindow({}, null, null)).toEqual({ settings: {}, outcome: "unchanged" });
});

test("parseWindow takes a plain token count at Claude Code's floor or above", () => {
  expect(parseWindow("200000")).toBe(200000);
  expect(parseWindow("100000")).toBe(100000);
  for (const bad of ["99999", "200k", "", "auto", "-1", "2e5"]) expect(() => parseWindow(bad)).toThrow();
});

const run = (...args: string[]) => spawnSync("bun", [SCRIPT, ...args], { encoding: "utf8" });

test("the CLI records what it wrote, re-installs idempotently and uninstalls only its own", () => {
  const dir = mkdtempSync(join(tmpdir(), "fb-compact-"));
  try {
    const file = join(dir, "settings.json");
    const record = join(dir, "fable-bench-compact");
    writeFileSync(file, JSON.stringify({ theme: "dark" }));

    expect(run(file, record, "200000").stdout.trim()).toBe("set");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      theme: "dark",
      modelSettings: { [MODEL_KEY]: { autoCompactWindow: 200000 } },
    });
    expect(readFileSync(record, "utf8").trim()).toBe("200000");
    expect(run(file, record, "200000").stdout.trim()).toBe("unchanged");

    expect(run(file, record, "--uninstall").stdout.trim()).toBe("removed");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ theme: "dark" });
    expect(existsSync(record)).toBe(false);

    // The user's own window survives install and uninstall, and leaves no record.
    writeFileSync(file, JSON.stringify({ modelSettings: { [MODEL_KEY]: { autoCompactWindow: 500000 } } }));
    expect(run(file, record, "200000").stdout.trim()).toBe("kept-user-value");
    expect(run(file, record, "--uninstall").stdout.trim()).toBe("kept-user-value");
    expect(JSON.parse(readFileSync(file, "utf8")).modelSettings[MODEL_KEY].autoCompactWindow).toBe(500000);
    expect(existsSync(record)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI refuses a bad window and an unreadable settings file without writing", () => {
  const dir = mkdtempSync(join(tmpdir(), "fb-compact-"));
  try {
    const file = join(dir, "settings.json");
    const record = join(dir, "fable-bench-compact");
    expect(run(file, record, "200k").status).toBe(2);
    writeFileSync(file, "{ not json");
    expect(run(file, record, "200000").status).toBe(1);
    expect(readFileSync(file, "utf8")).toBe("{ not json");
    expect(existsSync(record)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const sh = (script: string, env: Record<string, string>) =>
  spawnSync("bash", [join(import.meta.dir, script)], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });

test("install.sh sets the window only with lead mode, and uninstall.sh takes it back", () => {
  const home = mkdtempSync(join(tmpdir(), "fb-home-"));
  try {
    const cfg = join(home, "claude");
    mkdirSync(cfg);
    const env = { HOME: home, CLAUDE_CONFIG_DIR: cfg, FABLE_EFFORT: "high", FABLE_REVIEW_EFFORT: "medium" };
    const window = () => JSON.parse(readFileSync(join(cfg, "settings.json"), "utf8")).modelSettings?.[MODEL_KEY];

    expect(sh("install.sh", { ...env, FABLE_LEAD: "no" }).status).toBe(0);
    expect(window()).toBeUndefined();

    const lead = sh("install.sh", { ...env, FABLE_LEAD: "yes", FABLE_LEAD_COMPACT: "300000" });
    expect(lead.status).toBe(0);
    expect(lead.stdout).toContain("auto-compact at 300000 tokens");
    expect(window()).toEqual({ autoCompactWindow: 300000 });

    expect(sh("install.sh", { ...env, FABLE_LEAD: "yes", FABLE_LEAD_COMPACT: "auto" }).status).toBe(0);
    expect(window()).toBeUndefined();

    expect(sh("install.sh", { ...env, FABLE_LEAD: "yes", FABLE_LEAD_COMPACT: "200000" }).status).toBe(0);
    expect(window()).toEqual({ autoCompactWindow: 200000 });
    expect(sh("uninstall.sh", env).status).toBe(0);
    expect(window()).toBeUndefined();
    expect(existsSync(join(cfg, "fable-bench-compact"))).toBe(false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
