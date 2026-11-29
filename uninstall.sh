#!/usr/bin/env bash
# Remove the user-level fable-bench-lite install (mirror of install.sh).
# Strips only the sentinel blocks from CLAUDE.md; everything else untouched.
set -euo pipefail

CLAUDE="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"

rm -rf "$CLAUDE/skills/fable" "$CLAUDE/skills/oracle" "$CLAUDE/skills/fable-method"
for a in explorer researcher fable-planner verifier coder engineer test-writer reviewer smoke-tester; do
  rm -f "$CLAUDE/agents/$a.md"
done
rm -f "$CLAUDE/fable-auto.on"
rm -f "$CLAUDE/scripts/verify-against.ts"
# The ID8 plug-in, and the lead prompt it left for ID8 in this dir.
rm -f "$HOME/.id8/plugins/fable-bench" "$CLAUDE/id8-model-prompts/fable.md"

# Subagent guard: drop its settings.json entry before removing its script.
if command -v bun >/dev/null 2>&1 && [ -f "$CLAUDE/scripts/install-subagent-guard.ts" ]; then
  bun "$CLAUDE/scripts/install-subagent-guard.ts" "$CLAUDE/settings.json" --uninstall
fi
rm -f "$CLAUDE/scripts/subagent-guard.ts" "$CLAUDE/scripts/install-subagent-guard.ts" "$CLAUDE/fable-bench-agents"

# Lead mode's Fable auto-compact window: removed only while it is the value we wrote.
if command -v bun >/dev/null 2>&1 && [ -f "$CLAUDE/scripts/install-compact-window.ts" ]; then
  bun "$CLAUDE/scripts/install-compact-window.ts" "$CLAUDE/settings.json" "$CLAUDE/fable-bench-compact" --uninstall >/dev/null
fi
rm -f "$CLAUDE/scripts/install-compact-window.ts" "$CLAUDE/fable-bench-compact"

CMD="$CLAUDE/CLAUDE.md"
if [ -f "$CMD" ]; then
  for pair in fable-bench fable-auto; do
    awk -v b="<!-- ${pair}:begin -->" -v e="<!-- ${pair}:end -->" '$0==b{skip=1} !skip{print} $0==e{skip=0}' "$CMD" > "$CMD.tmp" && mv "$CMD.tmp" "$CMD"
  done
fi

echo "Removed fable-bench-lite from $CLAUDE (CLAUDE.md block stripped)"
echo "Note: explorer.md / verifier.md are generic worker names — if you"
echo "installed other tools that shipped their own, re-add those as needed."
