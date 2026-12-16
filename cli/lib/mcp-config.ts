/** How a project's `.mcp.json` connects Claude Code to Adjutant. */

/**
 * The entry `init` and `upgrade` write. Claude Code fills in the variables when it connects:
 *
 * - `ADJUTANT_AGENT_ID` is the agent's name, and only set when Adjutant started the session.
 * - `PWD` is the folder the session runs in, which tells the server the project. It is the one
 *   folder variable that is filled in here as well as in the plugin, which shares this file:
 *   `CLAUDE_PROJECT_DIR` only works in plugins.
 * - `CLAUDE_CODE_HOST_SESSION_ID` identifies a session of the Claude desktop app, also after
 *   it reconnects.
 */
export const MCP_SERVER_ENTRY = {
  type: "http",
  url: "http://localhost:4201/mcp",
  headers: {
    "X-Agent-Id": "${ADJUTANT_AGENT_ID:-unknown}",
    "X-Project-Root": "${PWD:-}",
    "X-Claude-Session": "${CLAUDE_CODE_HOST_SESSION_ID:-}",
  },
};

/** What older versions wrote: empty in every session that Adjutant didn't start. */
export const OLD_PROJECT_ROOT = "${ADJUTANT_PROJECT_ROOT:-}";
