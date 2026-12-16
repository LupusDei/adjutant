#!/bin/bash
# Gives the pages you have published a public address, with ngrok (https://ngrok.com).
#
#   npm run tunnel        `npm run dev` does this by itself
#
# The address leads to the published pages and to nothing else of Adjutant. They have a port of
# their own, and this script makes sure that it is that one. To reach all of Adjutant from your
# phone, use Tailscale: see README.md.
#
# Settings, from the environment or backend/.env:
#   NGROK_DOMAIN   an address that stays the same, like shop.ngrok.app
#   NGROK_AUTH     user:password, if your visitors should need one
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ENV_FILE="${DOTENV_CONFIG_PATH:-backend/.env}"
. scripts/lib/settings.sh

if ! command -v ngrok >/dev/null; then
  echo "ngrok is not installed: brew install ngrok && ngrok config add-authtoken <token>" >&2
  exit 1
fi

API_PORT="$(setting PORT)"
PAGES_PORT="$(setting ADJUTANT_PUBLIC_PORT)"
PAGES_PORT="${PAGES_PORT:-$((${API_PORT:-4201} + 1))}"
# Not "localhost". ngrok would try IPv6 first, where nobody answers, and its attempts pile up until
# the browser can't connect any more either. (adj-9tqx4)
PAGES="127.0.0.1:$PAGES_PORT"
ADDRESS="$(ngrok_address)"
AUTH="$(setting NGROK_AUTH)"

# Another program may have the port, and would then be public.
until curl -fs -m 5 "http://$PAGES/health" | grep -q '"serves":"published pages"'; do
  [ -n "${waiting:-}" ] || echo "Waiting for the published pages on port $PAGES_PORT" >&2
  waiting=1
  sleep 1
done

echo "Opening the public address ${ADDRESS:+$ADDRESS }of the published pages"
exec ngrok http ${ADDRESS:+--url="$ADDRESS"} ${AUTH:+--basic-auth="$AUTH"} "$PAGES"
