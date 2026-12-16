#!/bin/bash
# Start the Adjutant servers, and the public address of published pages if ngrok is installed
#
# Usage:
#   ./scripts/dev.sh
#   npm run dev
#
# Environment:
#   ADJUTANT_NO_WATCH=1  Run the backend in STABLE mode (no `tsx watch` hot-reload).
#                        Use this while agents work in this checkout: with watch mode,
#                        any agent saving a backend source file in this checkout restarts
#                        the server and bounces EVERY MCP session (adj-8mmyd). Stable mode
#                        keeps the backend up across edits. (Durable fix: agents work in
#                        git worktrees so their edits never touch this watched tree.)
#
# Examples:
#   npm run dev                        # Project in CWD (watch / hot-reload)
#   ADJUTANT_NO_WATCH=1 npm run dev    # Stable backend (no reload)

set -e

# Refuse to start a SECOND fleet on top of the launchd-supervised one (adj-z9dqs).
# Runs FIRST, before anything is installed, exported, or spawned — the failure
# mode it prevents (a duplicate Vite falling back onto the backend's port and
# shadowing it over IPv6) took the whole fleet down on 2026-09-02.
# Override with ADJUTANT_ALLOW_DUPLICATE_DEV=1 if you know what you are doing.
"$(dirname "$0")/preflight-fleet.sh"

# Load environment variables from backend/.env if it exists
if [ -f "backend/.env" ]; then
    export $(grep -v '^#' backend/.env | xargs)
fi

# Colors
GREEN='\033[1;32m'
NC='\033[0m'

# Consistent UTC timestamps across frontend + backend logs (adj-084 Bug 5)
export TZ=UTC

# Project root is always CWD
export ADJUTANT_PROJECT_ROOT="$PWD"
echo -e "${GREEN}Project root: $ADJUTANT_PROJECT_ROOT${NC}"

# Auto-install dependencies if missing
if [ ! -d "node_modules" ] || [ ! -d "backend/node_modules" ] || [ ! -d "frontend/node_modules" ]; then
    echo "Installing dependencies..."
    npm install
    (cd backend && npm install)
    (cd frontend && npm install)
    echo ""
fi

echo -e "${GREEN}Starting Adjutant${NC}"
echo ""
# Pages you publish can have a public address, if ngrok is there to provide one.
if command -v ngrok &> /dev/null; then
    npx concurrently -n backend,frontend,ngrok -c blue,green,magenta \
        "./scripts/dev-backend.sh" \
        "cd frontend && npm run dev" \
        "./scripts/tunnel.sh"
else
    npx concurrently -n backend,frontend -c blue,green \
        "./scripts/dev-backend.sh" \
        "cd frontend && npm run dev"
fi
