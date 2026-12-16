#!/bin/sh
# Gives a Claude Code session the persona it has in Adjutant: prints the persona's prompt, its
# memories and its latest chat as context for Claude. Runs at SessionStart: at start, at resume,
# after a clear and after a compaction, which would otherwise drop the persona.
#
# Usage, from hooks.json: persona.sh <pid of Claude Code>, with Claude's hook input on stdin.
#
# Like report.sh it never gets in Claude's way: it gives up after three seconds, prints nothing
# when Adjutant isn't running or the session has no persona, and prints only a JSON object.

url="${ADJUTANT_URL:-http://127.0.0.1:4201}"
query="pid=${1:-}&host=${CLAUDE_CODE_HOST_SESSION_ID:-}&remote=${CLAUDE_CODE_BRIDGE_SESSION_ID:-}&agent=${ADJUTANT_AGENT_ID:-}&launch=${ADJUTANT_LAUNCH_ID:-}"

answer=$(curl -s -f -m 3 -X POST -H 'Content-Type: application/json' --data-binary @- \
  "$url/hooks/persona?$query" 2>/dev/null)

case "$answer" in
  "{"*) printf '%s\n' "$answer" ;;
esac
exit 0
