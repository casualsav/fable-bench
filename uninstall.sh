#!/usr/bin/env bash
# Remove the user-level fable-bench-lite install (mirror of install.sh).
# Strips only the sentinel blocks from CLAUDE.md; everything else untouched.
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLAUDE="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"

# shellcheck source=scripts/install-lib.sh
. "$SRC/scripts/install-lib.sh"

# The settings first: this is the step that can refuse (a settings.json that is not valid JSON), and
# refusing before anything is removed leaves a whole install to run this on again.
hooked() { grep -qs 'fable-bench:subagent-guard' "$CLAUDE/settings.json"; }
if command -v bun >/dev/null 2>&1; then
  # Either sign will do: a run without bun removes the script and has to leave the hook.
  if [ -f "$CLAUDE/scripts/subagent-guard.ts" ] || hooked; then
    bun "$SRC/scripts/install-subagent-guard.ts" "$CLAUDE/settings.json" --uninstall
  fi
  # A Fable auto-compact window one earlier release wrote: removed only while it
  # is still the value that release recorded.
  bun "$SRC/scripts/remove-compact-window.ts" "$CLAUDE/settings.json" "$CLAUDE/fable-bench-compact" >/dev/null
elif hooked; then
  echo "bun is missing, so the subagent guard's hook is still in $CLAUDE/settings.json:" >&2
  echo "run this again with bun, or delete the PreToolUse entry marked fable-bench:subagent-guard." >&2
fi
rm -f "$CLAUDE/scripts/subagent-guard.ts" "$CLAUDE/scripts/install-subagent-guard.ts" "$CLAUDE/scripts/install-compact-window.ts"

# Everything is_ours goes by leaves with the kit's agents and before the user's own come back, so
# that no later run can take one of those for the kit's.
for a in $(agents); do
  if is_ours "$a"; then rm -f "$CLAUDE/agents/$a.md"; fi
done
rm -rf "$CLAUDE/skills/fable" "$CLAUDE/skills/fable-method"
remove_old_oracle
rm -f "$MANIFEST"
PUT_BACK=
for f in "$KEPT"/*.md; do
  if ! present "$f"; then continue; fi # the pattern itself, when nothing is set aside
  name="$(basename "$f")"
  # A file the user has put there since stays, and the one set aside stays where it is.
  if present "$CLAUDE/agents/$name"; then continue; fi
  mv "$f" "$CLAUDE/agents/$name"
  PUT_BACK="$PUT_BACK $name"
done
if [ -d "$KEPT" ]; then
  # Anything else in there was put there by someone else, and stays.
  rmdir "$KEPT" "$(dirname "$KEPT")" 2>/dev/null || echo "Left in place, as it is not empty: $KEPT" >&2
fi
rm -f "$CLAUDE/fable-auto.on"
rm -f "$CLAUDE/scripts/verify-against.ts"
# The ID8 plug-in, and the lead prompt it left for ID8 in this dir.
rm -f "$HOME/.id8/plugins/fable-bench" "$CLAUDE/id8-model-prompts/fable.md"

for block in fable-bench fable-auto; do
  strip_block "$CLAUDE/CLAUDE.md" "$block" || true # it has said what to take out by hand; the rest is removed
done

echo "Removed fable-bench-lite from $CLAUDE (CLAUDE.md block stripped)"
if [ -n "$PUT_BACK" ]; then echo "Put back your own$PUT_BACK in $CLAUDE/agents"; fi
