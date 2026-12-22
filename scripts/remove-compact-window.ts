#!/usr/bin/env bun
// Takes back the Fable auto-compact window an earlier install.sh wrote to settings.json
// (`modelSettings.fable.autoCompactWindow`), and the record file it kept beside it. The context
// window belongs to the user's harness, not to this kit.
//
// Only the recorded value is removed: a window that differs from the record is the user's own.
//
// Usage: bun remove-compact-window.ts <settings.json> <record-file>
import { readFileSync, existsSync, rmSync } from "node:fs";
import { readSettings, writeSettings } from "./settings-file.ts";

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
  if (ours !== null) {
    try {
      const out = withoutOurWindow(readSettings(file), ours);
      if (out) {
        writeSettings(file, out);
        console.log("removed");
      }
    } catch (e) {
      console.error(e instanceof Error ? e.message : e); // the record stays, for a run that can read the file
      process.exit(1);
    }
  }
  rmSync(record, { force: true });
}
