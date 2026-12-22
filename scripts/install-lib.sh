#!/usr/bin/env bash
# Sourced by install.sh, uninstall.sh and id8-sync.sh, with CLAUDE set to the config dir: which
# files there are the kit's, how a shipped file is given that dir's path, and how the kit's block
# leaves a CLAUDE.md. The scripts must agree on these, and none may cost the user a file or a line
# of their own.
set -euo pipefail

MANIFEST="$CLAUDE/fable-bench-agents"
# Where an agent of the user's own waits while the kit's worker of the same name is installed.
# shellcheck disable=SC2034 # read by the scripts that source this
KEPT="$CLAUDE/fable-bench-kept/agents"

agents() { printf '%s\n' explorer researcher fable-planner verifier coder engineer test-writer reviewer smoke-tester; }

# present <path>: a file, or a link even when it names nothing. An agent linked in from a dotfiles
# repo by a relative path names nothing while it is set aside, one folder further down.
present() { [ -e "$1" ] || [ -L "$1" ]; }

# is_ours <agent>: whether agents/<agent>.md is a copy an earlier install put there. The manifest
# lists those; an install from before the manifest existed is known by its skill, under either name.
is_ours() {
  if [ -f "$MANIFEST" ]; then grep -qxF -- "$1" "$MANIFEST"
  else is_our_skill fable || is_our_skill oracle; fi
}

# is_our_skill <skill>: only this kit's skill names its planner.
is_our_skill() { grep -qs 'fable-planner' "$CLAUDE/skills/$1/SKILL.md"; }

# The kit's skill was once called `oracle`, a name other tools use too.
remove_old_oracle() {
  if is_our_skill oracle; then rm -rf "$CLAUDE/skills/oracle"; fi
}

# fill_in <placeholder> <file>: print the file with the config dir in the placeholder's place. By awk
# and not sed: the path goes in as a literal, whatever characters it holds.
fill_in() {
  FROM="$1" TO="$CLAUDE" awk '{ out = ""
    while ((i = index($0, ENVIRON["FROM"]))) { out = out substr($0, 1, i - 1) ENVIRON["TO"]; $0 = substr($0, i + length(ENVIRON["FROM"])) }
    print out $0 }' "$2"
}

# strip_block <file> <name>: drop the <!-- name:begin --> … <!-- name:end --> block, if there is one.
# Fails, changing nothing, when a begin line has no end line: everything below it would go. A copy
# that cannot be written ends the script, spelled out because `set -e` is off in a caller's `||`.
strip_block() {
  local file="$1" begin="<!-- $2:begin -->" end="<!-- $2:end -->" tmp="$1.fable-bench.tmp" status=0
  if [ ! -f "$file" ] || ! grep -qxF -- "$begin" "$file"; then return 0; fi
  awk -v b="$begin" -v e="$end" '$0==b{if(skip)bad=1; skip=1} !skip{print} $0==e{skip=0} END{if(skip||bad) exit 3}' \
    "$file" > "$tmp" || status=$?
  if [ "$status" = 3 ]; then
    rm -f "$tmp"
    echo "$file: a '$begin' line has no '$end' after it. Left as it is: take the block out by hand." >&2
    return 1
  elif [ "$status" != 0 ]; then
    rm -f "$tmp"
    echo "$file: no copy of it could be written, so its $2 block is still there." >&2
    exit 1
  fi
  # Written through the file, not moved over it: it may be a link, and its permissions are the user's.
  if ! cat "$tmp" > "$file"; then
    echo "$file: could not be rewritten. What it should hold is in $tmp." >&2
    exit 1
  fi
  rm -f "$tmp"
}
