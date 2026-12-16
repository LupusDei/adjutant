#!/usr/bin/env bash
# adjutant-server-heal.sh — restarts whichever part of Adjutant doesn't answer.
#
# launchd only notices when a process ends. This also finds the ones that still run but don't
# answer any more. launchd starts it every two minutes.
#
# Run via bash (NOT zsh) to avoid noclobber surprises. macOS has no `timeout`, so
# request deadlines use `curl -m`. Source of truth: repo scripts/supervisor/.
set -uo pipefail

UID_=$(id -u)

heal() { # $1=url  $2=launchd-label  $3=(optional) substring the body MUST contain
  local body problem attempt
  # A busy computer, or one that just woke up, may need a moment. A restart would only make that
  # worse, and it disconnects every agent.
  for attempt in 1 2 3; do
    [ "$attempt" = 1 ] || sleep 5
    if ! body="$(curl -fsS -m 6 "$1" 2>/dev/null)"; then
      problem="unhealthy ($1)"
    elif [ -n "${3:-}" ] && ! printf '%s' "$body" | grep -qF -- "$3"; then
      # Reachable, 200, WRONG SERVICE — the adj-z9dqs shadowing case: a duplicate
      # Vite bound the backend's port and answered /health with index.html.
      problem="SHADOWED ($1 answered, but not by $2)"
    else
      return 0
    fi
  done
  echo "[server-heal] $2 $problem -> kickstart"
  launchctl kickstart -k "gui/$UID_/$2" 2>/dev/null \
    || echo "[server-heal] WARN kickstart failed for $2"
}

# Probe through `localhost`, NOT 127.0.0.1 (adj-z9dqs). Every real client — MCP,
# the dashboard, the CLI — resolves the NAME, and on this box that prefers ::1.
# The 2026-09-02 squatter held only ::1, so a 127.0.0.1 probe was green for the
# entire outage. Probing the name is what makes the watchdog see what agents see;
# the body assertion is what makes a 200 from the WRONG server count as down.
heal "http://localhost:4201/health" "com.adjutant.backend" '"status":"ok"'
heal "http://localhost:4200/"       "com.adjutant.frontend"
if [ -n "${ADJUTANT_NGROK_URL:-}" ]; then
  heal "$ADJUTANT_NGROK_URL/health" "com.adjutant.ngrok" '"status":"ok"'
fi

echo "[server-heal] checked at $(date '+%F %T')"
