#!/usr/bin/env bun
// Merge (or remove) lead mode's auto-compact window for Fable in a Claude Code
// settings.json: `modelSettings.fable.autoCompactWindow`.
//
// Why: Fable 5.1 and later run with a native 1M context window, and Claude
// Code only auto-compacts a 1M session at about 967K tokens. A Fable lead
// therefore carries every diff, report and file it has read for hundreds of
// thousands of tokens, re-reading all of it at Fable rates on every turn. A
// per-model window compacts Fable sessions sooner and leaves every other
// model's sessions alone (measured on Claude Code 2.1.332 with `/context`: a
// `fable` key moved claude-fable-5-2 from 1m to the set window and left
// claude-opus-5-5 at 1m). The `fable` key follows the alias, so it covers the
// newest Fable without a re-install when one ships.
//
// The window is the user's to change, so this only ever touches a value it
// wrote: install.sh keeps that value in a record file beside settings.json,
// and a window that differs from the record is somebody else's and is left in
// place. settings.json is live config, so the file is never rewritten
// wholesale.
//
// Usage: bun install-compact-window.ts <settings.json> <record-file> <tokens>
//        bun install-compact-window.ts <settings.json> <record-file> --uninstall
import { readFileSync, writeFileSync, renameSync, existsSync, rmSync } from "node:fs";

/** The modelSettings key: the alias, so the newest Fable is covered. */
export const MODEL_KEY = "fable";

/** Claude Code's floor for an auto-compact window. */
export const MIN_WINDOW = 100_000;

type Settings = Record<string, unknown>;
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** What happened to the window, for install.sh to report. */
export type Outcome = "set" | "kept-user-value" | "removed" | "unchanged";

/**
 * Set the Fable window to `window`, or remove ours when `window` is null.
 * `ours` is the value a previous run wrote (from the record file), or null.
 * A window present and not equal to `ours` belongs to the user: it is kept.
 */
export function mergeWindow(
  settings: Settings,
  window: number | null,
  ours: number | null,
): { settings: Settings; outcome: Outcome } {
  const models = isObj(settings.modelSettings) ? { ...settings.modelSettings } : {};
  const entry = isObj(models[MODEL_KEY]) ? { ...(models[MODEL_KEY] as Obj) } : {};
  const current = entry.autoCompactWindow;

  if (current !== undefined && current !== ours) return { settings, outcome: "kept-user-value" };

  if (window === null) {
    if (current === undefined) return { settings, outcome: "unchanged" };
    delete entry.autoCompactWindow;
  } else {
    if (current === window) return { settings, outcome: "unchanged" };
    entry.autoCompactWindow = window;
  }

  if (Object.keys(entry).length > 0) models[MODEL_KEY] = entry;
  else delete models[MODEL_KEY];
  const out = { ...settings };
  if (Object.keys(models).length > 0) out.modelSettings = models;
  else delete out.modelSettings;
  return { settings: out, outcome: window === null ? "removed" : "set" };
}

/** Parse a window argument: a plain token count of at least MIN_WINDOW. */
export function parseWindow(arg: string): number {
  if (!/^\d+$/.test(arg)) throw new Error(`window must be a plain token count such as 200000, got "${arg}"`);
  const n = Number(arg);
  if (n < MIN_WINDOW) throw new Error(`window must be at least ${MIN_WINDOW}, got ${n}`);
  return n;
}

function readRecord(file: string): number | null {
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, "utf8").trim();
  // A record we cannot read names no value of ours, so nothing is treated as ours.
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const uninstall = argv.includes("--uninstall");
  const [file, record, arg] = argv.filter((a) => !a.startsWith("--"));
  if (!file || !record || (!arg && !uninstall)) {
    console.error("usage: install-compact-window.ts <settings.json> <record-file> <tokens>|--uninstall");
    process.exit(2);
  }
  let window: number | null = null;
  if (!uninstall) {
    try {
      window = parseWindow(arg ?? "");
    } catch (e) {
      console.error(`${e instanceof Error ? e.message : e}`);
      process.exit(2);
    }
  }
  let settings: Settings = {};
  if (existsSync(file)) {
    const raw = readFileSync(file, "utf8").trim();
    if (raw) {
      try {
        settings = JSON.parse(raw);
      } catch (e) {
        console.error(`${file} is not valid JSON; refusing to touch it: ${e}`);
        process.exit(1);
      }
    }
  }
  const { settings: merged, outcome } = mergeWindow(settings, window, readRecord(record));
  if (outcome === "set" || outcome === "removed") {
    const tmp = `${file}.fable-bench.tmp`;
    writeFileSync(tmp, `${JSON.stringify(merged, null, 2)}\n`);
    JSON.parse(readFileSync(tmp, "utf8")); // never rename a file we cannot read back
    renameSync(tmp, file);
  }
  if (outcome === "set" || (outcome === "unchanged" && window !== null)) writeFileSync(record, `${window}\n`);
  if (outcome === "removed" || (outcome === "unchanged" && window === null)) rmSync(record, { force: true });
  // A user's own window is reported, not overwritten; the record is dropped so
  // a later run cannot mistake the user's value for ours.
  if (outcome === "kept-user-value") rmSync(record, { force: true });
  console.log(outcome);
}
