#!/usr/bin/env bun
// Refuses a comment that tells the code's history, makes an excuse for it or repeats it, and says what
// to do about the cause. It leans towards letting a comment pass: a refused reason costs
// more than a missed bad one, so only wording that is plain about it is refused.
//
// Usage: bun lint-comments.ts   (every code file git knows of or would add, from the current folder down)
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

type Comment = { line: number; text: string; code: string };
export type Finding = { line: number; found: string; fix: string };

const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
const HASH_FILE = /\.(sh|bash|ya?ml)$/;

// Strings and regex literals are matched first, so that a comment mark inside one is not taken for a comment.
const SCRIPT_TOKEN =
  /(?<comment>\/\/.*|\/\*[\s\S]*?\*\/)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`|(?<=(?:^|[(,=:[!&|?{};]|return)\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\//gm;
const HASH_TOKEN = /(?<comment>(?<=^|\s)#.*)|\\.|"(?:\\[\s\S]|[^"\\])*"|'[^']*'/gm;

const DIRECTIVE = /^(!|shellcheck |biome-ignore|@ts-|\/ *<reference)/;
const LINK = /https?:\/\/\S/;

const HISTORY = [
  /\b20\d\d-\d\d-\d\d\b/,
  /\b(?:PR|pull request|issue|ticket) #?\d+/i,
  /\(#\d+\)/,
  /\bowner(?:'s)? (?:ruling|ruled|asked)\b/i,
  /(?<!\b(?:is|are|be|was|were|been|being|get|gets) )\bused to (?!it\b)/i,
  /\b(?:previously|formerly)\b/i,
  /\bno longer (?:needed|needs|used|uses|necessary|required|requires)\b/i,
  /^(?:added|removed|changed|updated|fixed|renamed|moved|replaced|refactored|rewrote) (?!by\b|when\b|only\b|if\b)/i,
];
const EXCUSE = [
  /\b(?:TODO|FIXME|HACK|XXX)\b/,
  /\bwork-?arounds?\b|\bwork(?:s|ing)? around\b/i,
  /\bfor now\b/i,
  /\b(?:quick|temporary|dirty|stopgap) (?:fix|hack|solution|patch)\b|\bhacky\b/i,
];

const FIX = {
  history: "tells history. Put that in the commit message; if a constraint still binds, state it in the present tense.",
  excuse:
    "excuses a workaround. Fix the real cause instead of explaining around it. If the cause is outside this repo, say what it is and link to where it is tracked.",
  repeats: "repeats the code. Delete it; if the code is unclear without it, give the value or function a name that says it.",
  divider: "is a divider. Delete it; names carry the structure, and a file that needs sections is ready to be split.",
};

const FILLER = new Set(
  "a an the this that these it its of to for in on and or is are be with from by as at into then we our now here each all every".split(" "),
);
const KEYWORDS: [RegExp, string][] = [
  [/\+\+|\+=/, "increment add"],
  [/--(?!\w)|-=/, "decrement subtract"],
  [/\bif\b/, "check whether"],
  [/\b(?:for|while)\b|\.(?:forEach|map)\(/, "loop iterate over through"],
  [/[^=!<>]=[^=>]/, "set assign store"],
  [/\w\(/, "call run"],
  [/\bnew\b/, "create make"],
  [/\.push\(/, "add append"],
  [/\bexit\b/, "stop"],
];

const stem = (word: string) => word.toLowerCase().replace(/(?:es|s|ed|ing|e)$/, "");
const wordsIn = (text: string) => (text.replace(/([a-z\d])([A-Z])/g, "$1 $2").match(/[A-Za-z]+|\d+/g) ?? []).map(stem);

function repeatsCode(text: string, code: string): boolean {
  const said = (text.toLowerCase().match(/[a-z\d]+/g) ?? []).filter((w) => !FILLER.has(w)).map(stem);
  if (said.length === 0) return false;
  const known = new Set(wordsIn(code));
  for (const [syntax, reading] of KEYWORDS) if (syntax.test(code)) for (const w of reading.split(" ")) known.add(stem(w));
  return said.every((w) => known.has(w));
}

/** The comments of a file, a run of full-line ones as a single comment, each with the code it sits beside. */
function commentsOf(source: string, token: RegExp): Comment[] {
  const comments: (Comment & { end: number; ownLine: boolean })[] = [];
  const lines = source.split("\n");
  for (const m of source.matchAll(token)) {
    const raw = m.groups?.comment;
    if (raw === undefined) continue;
    const line = source.slice(0, m.index).split("\n").length;
    const end = line + raw.split("\n").length - 1;
    const before = source.slice(source.lastIndexOf("\n", m.index - 1) + 1, m.index).trim();
    const text = raw
      .replace(/^(?:\/\/|\/\*+|#)|\*+\/$/g, "")
      .replace(/\n\s*\*?\s*/g, " ")
      .trim();
    const last = comments.at(-1);
    if (last?.ownLine && !before && last.end === line - 1 && !DIRECTIVE.test(text) && !DIRECTIVE.test(last.text)) {
      last.text = `${last.text} ${text}`.trim();
      last.end = end;
      last.code = lines[end] ?? "";
    } else comments.push({ line, end, text, ownLine: !before, code: before || (lines[end] ?? "") });
  }
  return comments;
}

export function badComments(path: string, source: string): Finding[] {
  const token = SCRIPT_FILE.test(path) ? SCRIPT_TOKEN : HASH_TOKEN;
  const findings: Finding[] = [];
  for (const { line, text, code } of commentsOf(source, token)) {
    if (DIRECTIVE.test(text)) continue;
    const match = (patterns: RegExp[]) => patterns.map((p) => text.match(p)?.[0]).find((hit) => hit !== undefined);
    const history = match(HISTORY);
    const excuse = LINK.test(text) ? undefined : match(EXCUSE);
    if (history) findings.push({ line, found: history.trim(), fix: FIX.history });
    if (excuse) findings.push({ line, found: excuse, fix: FIX.excuse });
    if (/[-=*#─]{4,}/.test(text)) findings.push({ line, found: text, fix: FIX.divider });
    else if (repeatsCode(text, code)) findings.push({ line, found: text, fix: FIX.repeats });
  }
  return findings;
}

if (import.meta.main) {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" });
  if (listed.status !== 0) {
    console.error(`lint-comments: git could not list the files: ${listed.error?.message ?? listed.stderr.trim()}`);
    process.exit(2);
  }
  // git still lists a file deleted from the tree but not yet from the index.
  const files = listed.stdout.split("\0").filter((f) => (SCRIPT_FILE.test(f) || HASH_FILE.test(f)) && existsSync(f));
  let bad = 0;
  for (const file of files) {
    for (const { line, found, fix } of badComments(file, readFileSync(file, "utf8"))) {
      bad++;
      console.error(`${file}:${line}: the comment with "${found.slice(0, 80)}" ${fix}`);
    }
  }
  if (bad > 0) process.exit(1);
  console.log(`Checked the comments of ${files.length} files.`);
}
