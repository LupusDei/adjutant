#!/bin/sh
# Tells Adjutant what this Claude Code session just did, and prints Adjutant's answer for Claude:
# at a stop, the messages that were written to the session in Adjutant.
#
# Usage, from hooks.json: report.sh <pid of Claude Code>, with Claude's hook input on stdin.
#
# It must never get in Claude's way: it gives up after two seconds, prints nothing when Adjutant
# isn't running, and prints only a JSON object, so that a wrong ADJUTANT_URL can't put a web page
# into the conversation.

url="${ADJUTANT_URL:-http://127.0.0.1:4201}"
query="pid=${1:-}&host=${CLAUDE_CODE_HOST_SESSION_ID:-}&remote=${CLAUDE_CODE_BRIDGE_SESSION_ID:-}&agent=${ADJUTANT_AGENT_ID:-}"

answer=$(curl -s -f -m 2 -X POST -H 'Content-Type: application/json' --data-binary @- \
  "$url/hooks/claude?$query" 2>/dev/null)

case "$answer" in
  "{"*) printf '%s\n' "$answer" ;;
esac
exit 0
