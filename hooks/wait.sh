#!/bin/sh
# Keeps an idle Claude Code session reachable from Adjutant.
#
# Runs in the background after each stop (an `asyncRewake` hook) and asks Adjutant for messages
# for this session. When one comes, it prints it and exits with 2, which wakes Claude with the
# text. It exits quietly when Adjutant says to stop (the user wrote a prompt, a newer waiter took
# over, or the session ended), when Claude Code's process is gone, or when Adjutant has been
# unreachable for ten minutes.
#
# Usage, from hooks.json: wait.sh <pid of Claude Code>, with Claude's hook input on stdin.

pid="${1:-}"
url="${ADJUTANT_URL:-http://127.0.0.1:4201}"
input=$(cat)
since=$(perl -MTime::HiRes=time -e 'printf "%d", time() * 1000' 2>/dev/null) || since="$(date +%s)000"
query="pid=$pid&since=$since&host=${CLAUDE_CODE_HOST_SESSION_ID:-}&remote=${CLAUDE_CODE_BRIDGE_SESSION_ID:-}&agent=${ADJUTANT_AGENT_ID:-}"

body=$(mktemp "${TMPDIR:-/tmp}/adjutant-wait.XXXXXX") || exit 0
trap 'rm -f "$body"' EXIT
trap 'exit 0' HUP INT TERM

failures=0
while [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; do
  code=$(printf '%s' "$input" | curl -s -m 70 -o "$body" -w '%{http_code}' -X POST \
    -H 'Content-Type: application/json' --data-binary @- "$url/hooks/claude/wait?$query" 2>/dev/null)
  case "$code" in
    200) cat "$body" >&2; exit 2 ;;
    204) failures=0 ;;
    410) exit 0 ;;
    *)
      failures=$((failures + 1))
      [ "$failures" -ge 60 ] && exit 0
      sleep 10
      ;;
  esac
done
exit 0
