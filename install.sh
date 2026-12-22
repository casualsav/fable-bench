#!/usr/bin/env bash
# Installs the /fable skill (Fable plans, you execute) and the worker agents into the user's
# config dir. CLAUDE.md gains nothing unless lead mode is chosen. An agent file of your own that
# shares a worker's name is set aside, for uninstall.sh to put back.
#
# Lead mode, for sessions Fable itself drives, puts a short block in CLAUDE.md that points at the
# installed skills/fable/LEAD.md by its full path. A below-Fable session ignores it.
#
# On a terminal it asks for the three choices; to answer them up front:
#   FABLE_EFFORT=high FABLE_REVIEW_EFFORT=medium FABLE_LEAD=no ./install.sh
set -euo pipefail

EFFORTS="low medium high xhigh max"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLAUDE="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"

ask() { # ask <prompt> <default> <valid...>
  local prompt="$1" def="$2"; shift 2
  local ans
  if [ ! -t 0 ]; then printf '%s' "$def"; return; fi
  while :; do
    printf '%s ' "$prompt" >&2
    read -r ans || { ans="$def"; break; }
    ans="${ans:-$def}"
    case " $* " in *" $ans "*) break ;; *) printf 'Invalid: %s\n' "$ans" >&2 ;; esac
  done
  printf '%s' "$ans"
}

PLAN_EFFORT="${FABLE_EFFORT:-$(ask 'Fable PLAN effort? [low/medium/high/xhigh/max] (recommended: high)' high $EFFORTS)}"
REVIEW_EFFORT="${FABLE_REVIEW_EFFORT:-$(ask 'Fable REVIEW effort? [low/medium/high/xhigh/max] (recommended: medium)' medium $EFFORTS)}"
LEAD="${FABLE_LEAD:-$(ask 'Install lead mode (~6-line CLAUDE.md block, Fable-driven sessions only)? [yes/no] (default: no)' no yes no)}"
case " $EFFORTS " in *" $PLAN_EFFORT "*) ;; *) echo "FABLE_EFFORT must be one of: $EFFORTS" >&2; exit 1 ;; esac
case " $EFFORTS " in *" $REVIEW_EFFORT "*) ;; *) echo "FABLE_REVIEW_EFFORT must be one of: $EFFORTS" >&2; exit 1 ;; esac
case " yes no " in *" $LEAD "*) ;; *) echo "FABLE_LEAD must be yes or no" >&2; exit 1 ;; esac

# shellcheck source=scripts/install-lib.sh
. "$SRC/scripts/install-lib.sh"

mkdir -p "$CLAUDE/skills" "$CLAUDE/agents" "$CLAUDE/scripts"

# An agent of the user's own under a worker's name is set aside, not overwritten. Before anything
# else is written: is_ours reads what the last install left. Every name is looked at before any file
# moves, so a refusal leaves all of them where they were.
SET_ASIDE=
for a in $(agents); do
  if present "$CLAUDE/agents/$a.md" && ! is_ours "$a"; then
    if present "$KEPT/$a.md"; then
      echo "$CLAUDE/agents/$a.md and $KEPT/$a.md are both yours: move one of them elsewhere, then run this again." >&2
      exit 1
    fi
    SET_ASIDE="$SET_ASIDE $a.md"
  fi
done
for f in $SET_ASIDE; do
  mkdir -p "$KEPT"
  mv "$CLAUDE/agents/$f" "$KEPT/$f"
done

rm -rf "$CLAUDE/skills/fable" "$CLAUDE/skills/fable-method"
remove_old_oracle
cp -a "$SRC/skills/fable" "$CLAUDE/skills/fable"
cp -a "$SRC/skills/fable-method" "$CLAUDE/skills/fable-method"
for a in $(agents); do
  cp -a "$SRC/agents/$a.md" "$CLAUDE/agents/$a.md"
done

# The verifier's delta runner. verifier.md finds it by the variable Claude Code fills in for a
# plugin's agents; a user-level agent gets no such help, so its path is written in here.
cp -a "$SRC/scripts/verify-against.ts" "$CLAUDE/scripts/verify-against.ts"
# shellcheck disable=SC2016 # the variable's name is what is being replaced
fill_in '${CLAUDE_PLUGIN_ROOT}' "$SRC/agents/verifier.md" > "$CLAUDE/agents/verifier.md"

# The subagent guard keeps a Fable-led session's subagents off Fable. It is a hook and not a
# box-wide setting because sessions led by any other model are to be left alone. The manifest tells
# it which agents are the kit's, so its notice can name them and fable-planner keeps its exemption.
cp -a "$SRC/scripts/subagent-guard.ts" "$CLAUDE/scripts/subagent-guard.ts"
# Helpers earlier releases installed; they run from the checkout.
rm -f "$CLAUDE/scripts/install-subagent-guard.ts" "$CLAUDE/scripts/install-compact-window.ts"
agents > "$MANIFEST"
GUARD=skipped
if command -v bun >/dev/null 2>&1; then
  bun "$SRC/scripts/install-subagent-guard.ts" "$CLAUDE/settings.json" "$CLAUDE/scripts/subagent-guard.ts"
  GUARD=installed
  # An earlier release set a Fable auto-compact window there. The window belongs to the user's
  # harness, so a value the kit wrote is taken back.
  bun "$SRC/scripts/remove-compact-window.ts" "$CLAUDE/settings.json" "$CLAUDE/fable-bench-compact" >/dev/null
fi

# `-i.bak` and not a bare `-i`: BSD sed takes the next argument for the suffix.
sed -i.bak -E "s|^effort:.*|effort: ${PLAN_EFFORT}|" "$CLAUDE/agents/fable-planner.md"
sed -i.bak -E "s|effort down to \`[a-z]+\`|effort down to \`${REVIEW_EFFORT}\`|g; s|the same \`[a-z]+\` override|the same \`${REVIEW_EFFORT}\` override|g; s|Effort override \`[a-z]+\`|Effort override \`${REVIEW_EFFORT}\`|g" "$CLAUDE/skills/fable/SKILL.md"
rm -f "$CLAUDE/agents/fable-planner.md.bak" "$CLAUDE/skills/fable/SKILL.md.bak"

# ID8's sync (id8-sync.sh, FABLE_ID8_SYNC=1) stops here: ID8 never loads a
# worker's CLAUDE.md, and the dir may be the user's own, whose lead-mode
# choice this run must not undo.
if [ -n "${FABLE_ID8_SYNC:-}" ]; then exit 0; fi

# A block an earlier fable-bench or fable-auto install left goes whether or not lead mode is
# chosen. A CLAUDE.md with neither is not touched, nor created.
CMD="$CLAUDE/CLAUDE.md"
for block in fable-auto fable-bench; do
  # A block that cannot be taken out must not gain a second one below it.
  strip_block "$CMD" "$block" || [ "$LEAD" = no ] || exit 1
done
if [ "$LEAD" = yes ]; then
  # The begin marker must stand on a line of its own to be found again.
  if [ -s "$CMD" ] && [ -n "$(tail -c1 "$CMD")" ]; then echo >> "$CMD"; fi
  { echo '<!-- fable-bench:begin -->'
    fill_in @CONFIG_DIR@ "$SRC/CLAUDE-fable-bench.md"
    echo '<!-- fable-bench:end -->'; } >> "$CMD"
fi

# The marker of an auto mode an earlier release had.
rm -f "$CLAUDE/fable-auto.on"

# Beside ID8, register as its plug-in: at every boot ID8 runs it once per config
# dir it launches workers from (a worker account included), and appends the
# lead prompt it leaves there to every worker launched on Fable.
ID8_ROOT="$HOME/.id8"
ID8_PLUGIN=skipped
if [ -d "$ID8_ROOT" ]; then
  mkdir -p "$ID8_ROOT/plugins"
  printf '#!/usr/bin/env bash\n# Written by fable-bench install.sh; ID8 runs it per worker config dir.\nexec env FABLE_EFFORT=%s FABLE_REVIEW_EFFORT=%s %q\n' \
    "$PLAN_EFFORT" "$REVIEW_EFFORT" "$SRC/id8-sync.sh" > "$ID8_ROOT/plugins/fable-bench"
  chmod +x "$ID8_ROOT/plugins/fable-bench"
  ID8_PLUGIN=registered
fi

echo "Installed fable-bench-lite into $CLAUDE"
echo "  plan effort  : $PLAN_EFFORT    review effort: $REVIEW_EFFORT"
if [ "$LEAD" = yes ]; then
  echo "  lead mode    : installed (6-line CLAUDE.md block; Fable-driven sessions only)"
else
  echo "  lead mode    : not installed (CLAUDE.md untouched; FABLE_LEAD=yes to add)"
fi
echo "  /fable       : Fable plans, you execute (on demand)"
echo "  agents       : fable-planner + explorer, researcher, verifier, coder,"
echo "                 engineer, test-writer, reviewer, smoke-tester"
if [ -n "$SET_ASIDE" ]; then
  echo "  set aside    : your own$SET_ASIDE, now in $KEPT;"
  echo "                 uninstall.sh puts them back"
fi
if [ "$GUARD" = installed ]; then
  echo "  subagent guard: PreToolUse hook on Agent in settings.json — in a"
  echo "                 Fable-led session a subagent naming no model is pinned"
  echo "                 to Opus instead of inheriting Fable; below-Fable"
  echo "                 sessions are untouched"
else
  echo "  subagent guard: NOT INSTALLED — bun is missing. Unnamed subagents will"
  echo "                 keep inheriting the session model, Fable included."
fi
if [ "$ID8_PLUGIN" = registered ]; then
  echo "  ID8 plug-in  : registered in $ID8_ROOT/plugins — from ID8's next boot"
  echo "                 (a restart or /update), every ID8 account gets this kit"
  echo "                 and a worker launched on Fable leads per LEAD.md"
fi
echo
echo "Restart / reload your session."
