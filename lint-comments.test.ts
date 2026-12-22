import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { badComments } from "./scripts/lint-comments.ts";

const refused = (source: string, path = "a.ts") => badComments(path, source).map((f) => f.fix.split(".")[0]);

test("history is refused, also where the words wrap over two lines", () => {
  for (const c of ["Pinned since 2026-01-02.", "The owner's ruling.", "Fixed the crash on empty input", "See PR #12.", "The cache is no longer needed."])
    expect(refused(`// ${c}\nstart();`)).toEqual(["tells history"]);
  expect(refused("// The parser used\n// to choke here.\nstart();")).toEqual(["tells history"]);
  for (const c of ["The path is used to find the root.", "Switched onto Fable since the last turn."])
    expect(refused(`// ${c}\nstart();`)).toEqual([]);
});

test("an excuse is refused and sent to the cause, unless it links to where that is tracked", () => {
  const [found] = badComments("a.sh", "# Workaround: the tool hangs.\nsleep 1\n");
  expect(found.fix).toContain("Fix the real cause");
  expect(refused("/* good enough for now */\nstart();")).toEqual(["excuses a workaround"]);
  expect(refused("start(); // TODO: handle errors")).toEqual(["excuses a workaround"]);
  expect(refused("// Workaround for https://example.com/issues/1\nstart();")).toEqual([]);
});

test("a comment that repeats the code beside it is refused; one that adds a reason is not", () => {
  expect(refused("// Increment the retry count\nretryCount++;")).toEqual(["repeats the code"]);
  expect(refused("const users = loadUsers(); // load the users")).toEqual(["repeats the code"]);
  expect(refused("# remove the temp dir\nremove_temp_dir\n", "a.sh")).toEqual(["repeats the code"]);
  expect(refused("// Load the users before the cache is warm\nconst users = loadUsers();")).toEqual([]);
  expect(refused("// ---- helpers ----\nstart();")).toEqual(["is a divider"]);
});

test("only comments are read: not strings, templates, regexes, or comments a tool reads", () => {
  const code = [
    'const a = "// TODO"; const b = `# /* FIXME */`;',
    "const c = /[/]\\/\\/ TODO/; const d = '/* HACK */';",
    "// biome-ignore lint/style/useConst: TODO",
  ];
  expect(refused(code.join("\n"))).toEqual([]);
  expect(refused("#!/bin/sh\necho \"# TODO\" '# TODO' $#TODO\n# shellcheck disable=SC2016\n", "a.sh")).toEqual([]);
});

test("the command fails on a new file with a bad comment, names the place, and passes once it is gone", () => {
  const dir = mkdtempSync(join(tmpdir(), "lint-comments-"));
  const run = () => spawnSync("bun", [join(import.meta.dir, "scripts", "lint-comments.ts")], { cwd: dir, encoding: "utf8" });
  try {
    expect(run().status).toBe(2);
    spawnSync("git", ["init", "-q"], { cwd: dir });
    writeFileSync(join(dir, "a.ts"), "start();\n// HACK\nstop();\n");
    const failed = run();
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("a.ts:2:");
    writeFileSync(join(dir, "a.ts"), "start();\nstop();\n");
    expect(run().status).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
