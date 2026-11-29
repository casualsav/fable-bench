// compact-window.test.ts — install.sh and uninstall.sh take back the Fable
// auto-compact window one earlier release wrote to settings.json, and leave a
// window the user set themselves (or any other setting) alone.
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutOurWindow } from "./scripts/remove-compact-window.ts";

const ROOT = import.meta.dir;
const SCRIPT = join(ROOT, "scripts", "remove-compact-window.ts");

test("removes only the window we recorded, keeping other model settings", () => {
  const s = { model: "opus", modelSettings: { fable: { autoCompactWindow: 200000, effort: "high" }, opus: { x: 1 } } };
  expect(withoutOurWindow(s, 200000)).toEqual({ model: "opus", modelSettings: { fable: { effort: "high" }, opus: { x: 1 } } });
  expect(withoutOurWindow({ modelSettings: { fable: { autoCompactWindow: 200000 } } }, 200000)).toEqual({});
  expect(withoutOurWindow(s, 300000)).toBeNull();
  expect(withoutOurWindow({ model: "opus" }, 200000)).toBeNull();
});

test("CLI: no record file means settings.json is not touched", () => {
  const dir = mkdtempSync(join(tmpdir(), "fb-compact-"));
  try {
    const file = join(dir, "settings.json");
    const before = '{"modelSettings":{"fable":{"autoCompactWindow":200000}}}';
    writeFileSync(file, before);
    const r = Bun.spawnSync(["bun", SCRIPT, file, join(dir, "fable-bench-compact")]);
    expect(r.exitCode).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: a user's own window stays and the record is dropped; invalid JSON is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "fb-compact-"));
  try {
    const file = join(dir, "settings.json");
    const record = join(dir, "fable-bench-compact");
    writeFileSync(file, '{"modelSettings":{"fable":{"autoCompactWindow":400000}}}');
    writeFileSync(record, "200000\n");
    expect(Bun.spawnSync(["bun", SCRIPT, file, record]).exitCode).toBe(0);
    expect(JSON.parse(readFileSync(file, "utf8")).modelSettings.fable.autoCompactWindow).toBe(400000);
    expect(existsSync(record)).toBe(false);

    writeFileSync(file, "{ not json");
    writeFileSync(record, "200000\n");
    expect(Bun.spawnSync(["bun", SCRIPT, file, record]).exitCode).toBe(1);
    expect(existsSync(record)).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install.sh removes the earlier window, asks nothing about it, and uninstall.sh is clean", () => {
  const home = mkdtempSync(join(tmpdir(), "fb-home-"));
  const cfg = join(home, ".claude");
  try {
    Bun.spawnSync(["mkdir", "-p", cfg]);
    writeFileSync(join(cfg, "settings.json"), '{"theme":"dark","modelSettings":{"fable":{"autoCompactWindow":200000}}}');
    writeFileSync(join(cfg, "fable-bench-compact"), "200000\n");
    const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: cfg, FABLE_EFFORT: "high", FABLE_REVIEW_EFFORT: "medium", FABLE_LEAD: "yes" };
    const inst = Bun.spawnSync(["bash", join(ROOT, "install.sh")], { env, stdin: "ignore" });
    expect(inst.exitCode).toBe(0);
    expect(inst.stdout.toString()).not.toContain("compact");
    const after = JSON.parse(readFileSync(join(cfg, "settings.json"), "utf8"));
    expect(after.theme).toBe("dark");
    expect(after.modelSettings).toBeUndefined();
    expect(existsSync(join(cfg, "fable-bench-compact"))).toBe(false);

    writeFileSync(join(cfg, "scripts", "install-compact-window.ts"), "// stale");
    const un = Bun.spawnSync(["bash", join(ROOT, "uninstall.sh")], { env, stdin: "ignore" });
    expect(un.exitCode).toBe(0);
    expect(existsSync(join(cfg, "scripts", "install-compact-window.ts"))).toBe(false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("nothing the kit ships sets or advises a context window or compaction", () => {
  // The window and compaction belong to the user's harness.
  const files = ["install.sh", "skills/fable/LEAD.md", "CLAUDE-fable-bench.md", "id8-fable-lead.md", "README.md"];
  for (const f of files) {
    const text = readFileSync(join(ROOT, f), "utf8");
    for (const banned of ["FABLE_LEAD_COMPACT", "/autocompact", "/clear"]) expect(`${f}: ${text.includes(banned)}`).toBe(`${f}: false`);
  }
  expect(readFileSync(join(ROOT, "install.sh"), "utf8")).not.toContain("install-compact-window.ts\" \"$CLAUDE/settings.json");
});
