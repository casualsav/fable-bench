// Reading and writing a Claude Code settings.json, for the scripts that change
// one key in it. The file is live config holding other tools' settings, often
// secrets, and may be a link into a dotfiles repo: a write goes to the file the
// link names, keeps its permissions, and lands whole or not at all.
import { chmodSync, existsSync, readFileSync, readlinkSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** The parsed settings; empty for a missing or empty file. Throws, naming the file, when it is not JSON. */
export function readSettings(file: string): Record<string, unknown> {
  const text = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${file} is not valid JSON; refusing to touch it: ${e}`);
  }
}

/** Where a write goes: the file a link names, one that does not exist yet included. */
function targetOf(file: string): string {
  if (existsSync(file)) return realpathSync(file);
  let next: string;
  try {
    next = readlinkSync(file);
  } catch {
    return file; // not a link: a new file
  }
  return targetOf(resolve(realpathSync(dirname(file)), next));
}

export function writeSettings(file: string, settings: Record<string, unknown>): void {
  const target = targetOf(file);
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : undefined;
  const tmp = `${target}.fable-bench.tmp`;
  writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, { mode });
  if (mode !== undefined) chmodSync(tmp, mode); // the umask may have narrowed it
  renameSync(tmp, target);
}
