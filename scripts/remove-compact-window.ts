#!/usr/bin/env bun
// Remove the Fable auto-compact window an earlier fable-bench install wrote to
// settings.json (`modelSettings.fable.autoCompactWindow`), and its record file.
//
// Why it exists: one release of install.sh set that window for lead mode. The
// context window and compaction belong to the user's harness, not to this kit,
// so install.sh and uninstall.sh now take it back out. Only the value that
// release wrote is removed: it kept that value in the record file, and a window
// that differs from the record is the user's own and stays. Without a record
// file there is nothing of ours to remove and the script does nothing.
//
// Usage: bun remove-compact-window.ts <settings.json> <record-file>
import { readFileSync, writeFileSync, renameSync, existsSync, rmSync } from "node:fs";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Settings without the Fable window, when that window is `ours`; null when nothing changes. */
export function withoutOurWindow(settings: Obj, ours: number): Obj | null {
  if (!isObj(settings.modelSettings)) return null;
  const models = { ...settings.modelSettings };
  if (!isObj(models.fable) || models.fable.autoCompactWindow !== ours) return null;
  const entry = { ...models.fable };
  delete entry.autoCompactWindow;
  if (Object.keys(entry).length > 0) models.fable = entry;
  else delete models.fable;
  const out = { ...settings };
  if (Object.keys(models).length > 0) out.modelSettings = models;
  else delete out.modelSettings;
  return out;
}

if (import.meta.main) {
  const [file, record] = process.argv.slice(2);
  if (!file || !record) {
    console.error("usage: remove-compact-window.ts <settings.json> <record-file>");
    process.exit(2);
  }
  if (!existsSync(record)) process.exit(0);
  const raw = readFileSync(record, "utf8").trim();
  // A record we cannot read names no value of ours, so settings.json is left alone.
  const ours = /^\d+$/.test(raw) ? Number(raw) : null;
  if (ours !== null && existsSync(file)) {
    const text = readFileSync(file, "utf8").trim();
    let settings: Obj = {};
    try {
      settings = text ? JSON.parse(text) : {};
    } catch (e) {
      console.error(`${file} is not valid JSON; leaving it and the record in place: ${e}`);
      process.exit(1);
    }
    const out = withoutOurWindow(settings, ours);
    if (out) {
      const tmp = `${file}.fable-bench.tmp`;
      writeFileSync(tmp, `${JSON.stringify(out, null, 2)}\n`);
      JSON.parse(readFileSync(tmp, "utf8")); // never rename a file we cannot read back
      renameSync(tmp, file);
      console.log("removed");
    }
  }
  rmSync(record, { force: true });
}
