#!/usr/bin/env bash
# Remove the user-level fable-bench-lite install (mirror of install.sh).
# Strips only the sentinel blocks from CLAUDE.md; everything else untouched.
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLAUDE="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"

# shellcheck source=scripts/install-lib.sh
. "$SRC/scripts/install-lib.sh"

# Agents before the skills: is_ours reads what the install left.
for a in $(agents); do
  if is_ours "$a"; then rm -f "$CLAUDE/agents/$a.md"; fi
done
PUT_BACK=
if [ -d "$KEPT" ]; then
  for f in "$KEPT"/*.md; do
    mv "$f" "$CLAUDE/agents/"
    PUT_BACK="$PUT_BACK $(basename "$f")"
  done
  rmdir "$KEPT" "$(dirname "$KEPT")"
fi
rm -rf "$CLAUDE/skills/fable" "$CLAUDE/skills/fable-method"
remove_old_oracle
rm -f "$CLAUDE/fable-auto.on"
rm -f "$CLAUDE/scripts/verify-against.ts"
# The ID8 plug-in, and the lead prompt it left for ID8 in this dir.
rm -f "$HOME/.id8/plugins/fable-bench" "$CLAUDE/id8-model-prompts/fable.md"

# Subagent guard: drop its settings.json entry before removing its script.
if command -v bun >/dev/null 2>&1 && [ -f "$CLAUDE/scripts/subagent-guard.ts" ]; then
  bun "$SRC/scripts/install-subagent-guard.ts" "$CLAUDE/settings.json" --uninstall
elif grep -qs 'fable-bench:subagent-guard' "$CLAUDE/settings.json"; then
  echo "bun is missing, so the subagent guard's hook is still in $CLAUDE/settings.json:" >&2
  echo "delete the PreToolUse entry marked fable-bench:subagent-guard by hand." >&2
fi
rm -f "$CLAUDE/scripts/subagent-guard.ts" "$CLAUDE/scripts/install-subagent-guard.ts" "$MANIFEST"
# A Fable auto-compact window one earlier release wrote: removed only while it
# is still the value that release recorded.
if command -v bun >/dev/null 2>&1; then
  bun "$SRC/scripts/remove-compact-window.ts" "$CLAUDE/settings.json" "$CLAUDE/fable-bench-compact" >/dev/null
fi
rm -f "$CLAUDE/scripts/install-compact-window.ts"

for block in fable-bench fable-auto; do
  strip_block "$CLAUDE/CLAUDE.md" "$block" || true # it has said what to take out by hand; the rest is removed
done

echo "Removed fable-bench-lite from $CLAUDE (CLAUDE.md block stripped)"
if [ -n "$PUT_BACK" ]; then echo "Put back your own$PUT_BACK in $CLAUDE/agents"; fi
