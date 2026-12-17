#!/bin/sh
# Passes a permission prompt of Claude Code to Adjutant, and Adjutant's answer back to Claude Code.
# Questions with options (AskUserQuestion) come this way too.
#
# Runs as the PermissionRequest hook. Claude Code shows its own dialog at the same time, and
# whichever answers first decides, so waiting here keeps nobody from answering at the terminal or
# in the Claude app. The script prints Adjutant's decision when the user answers there. It prints
# nothing, so that Claude Code asks as usual, when Adjutant isn't running or doesn't answer, when
# the prompt was answered elsewhere, or when Claude Code's process is gone.
#
# Usage, from hooks.json: ask.sh <pid of Claude Code>, with Claude's hook input on stdin.
# ADJUTANT_PROMPT_WAIT sets how many seconds it waits at most (default: almost a day).

pid="${1:-}"
url="${ADJUTANT_URL:-http://127.0.0.1:4201}"
query="pid=$pid&host=${CLAUDE_CODE_HOST_SESSION_ID:-}&remote=${CLAUDE_CODE_BRIDGE_SESSION_ID:-}&agent=${ADJUTANT_AGENT_ID:-}"

opened=
id=
body=
settled=no
request=
prompt_id() {
  printf '%s' "$opened" | sed -n 's/^{"id":"\([A-Za-z0-9-]*\)"}$/\1/p'
}
finish() {
  [ -n "$request" ] && kill "$request" 2>/dev/null
  # Stopped before an answer came: Adjutant stops showing the prompt. The traps are set before the
  # prompt is handed over, so that a stop that comes while Adjutant takes it withdraws it too.
  [ -n "$id" ] || id=$(prompt_id)
  if [ -n "$id" ] && [ "$settled" = no ]; then
    curl -s -m 2 -X POST "$url/hooks/claude/prompt/$id/withdraw" >/dev/null 2>&1
  fi
  if [ -n "$body" ]; then rm -f "$body" "$body.code"; fi
}
trap finish EXIT
trap 'exit 0' HUP INT TERM

opened=$(curl -s -f -m 3 -X POST -H 'Content-Type: application/json' --data-binary @- \
  "$url/hooks/claude/prompt?$query" 2>/dev/null)
id=$(prompt_id)
[ -n "$id" ] || exit 0

body=$(mktemp "${TMPDIR:-/tmp}/adjutant-ask.XXXXXX") || exit 0

deadline=$(( $(date +%s) + ${ADJUTANT_PROMPT_WAIT:-86000} ))
failures=0
while [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && [ "$(date +%s)" -lt "$deadline" ]; do
  # In the background, so that a signal from Claude Code is handled at once.
  curl -s -m 70 -o "$body" -w '%{http_code}' -X POST "$url/hooks/claude/prompt/$id/wait" >"$body.code" 2>/dev/null &
  request=$!
  wait "$request"
  request=
  code=$(cat "$body.code" 2>/dev/null); rm -f "$body.code"
  case "$code" in
    200)
      settled=yes
      # Only a JSON object, so that a wrong ADJUTANT_URL can't put a web page into the session.
      case "$(head -c 1 "$body")" in "{") cat "$body"; printf '\n' ;; esac
      exit 0
      ;;
    204) failures=0 ;;
    410) settled=yes; exit 0 ;;
    *)
      failures=$((failures + 1))
      [ "$failures" -ge 24 ] && exit 0
      sleep 5
      ;;
  esac
done
exit 0
