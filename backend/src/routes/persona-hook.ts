/**
 * Where the plugin's SessionStart hook (`hooks/persona.sh`) asks what to tell a session: its
 * persona's prompt, memories and latest chat, as context for Claude. It asks at start, at resume,
 * after a clear and after a compaction, which would otherwise drop the persona.
 *
 *   POST /hooks/persona?pid=&host=&remote=&agent=&launch=   body: Claude Code's hook input
 *
 * The answer is the hook's JSON output: `hookSpecificOutput.additionalContext`, or `{}` when the
 * session has no persona. `launch` is set in sessions Adjutant started (`ADJUTANT_LAUNCH_ID`), which
 * is how a launch learns its Claude session id. Like the other hooks, this needs no key and only
 * programs on this computer reach it.
 */

import { Router } from "express";
import { z } from "zod";

import { getClaudeSessionService } from "../services/claude-session-service.js";
import type { SessionLauncher } from "../services/session-launcher.js";
import type { SessionPersonas } from "../services/session-personas.js";
import { logWarn } from "../utils/index.js";

const InputSchema = z.looseObject({
  session_id: z.string().min(1),
  hook_event_name: z.string().min(1),
  cwd: z.string().optional(),
  source: z.string().optional(),
});

const QuerySchema = z.object({
  pid: z.coerce.number().int().positive().optional().catch(undefined),
  host: z.string().optional().catch(undefined),
  remote: z.string().optional().catch(undefined),
  agent: z.string().optional().catch(undefined),
  launch: z.string().optional().catch(undefined),
});

/** An empty value, or one the shell didn't fill in, counts as missing. */
function filled(value: string | undefined): string | undefined {
  return value !== undefined && value !== "" && !value.includes("$") ? value : undefined;
}

export function createPersonaHookRouter(deps: { launcher: SessionLauncher; personas: SessionPersonas }): Router {
  const router = Router();

  router.post("/", (req, res) => {
    const input = InputSchema.safeParse(req.body);
    const service = getClaudeSessionService();
    // Never make a hook fail: Claude would show the user an error they can't do anything about.
    if (!input.success || !service) {
      if (!input.success) logWarn("persona hook input not understood", { error: input.error.message });
      res.json({});
      return;
    }
    const query = QuerySchema.parse(req.query);
    const sessionId = input.data.session_id;

    // The session's other SessionStart hook reports it too, but may come later.
    if (service.get(sessionId)?.status !== "finished") {
      service.handleHook(
        { ...input.data, hook_event_name: "SessionStart" },
        {
          pid: query.pid,
          hostSessionId: filled(query.host),
          remoteSessionId: filled(query.remote),
          agentName: filled(query.agent),
        },
      );
    }
    const launchId = filled(query.launch);
    const launch = launchId !== undefined ? deps.launcher.reported(launchId, sessionId) : undefined;
    const current = service.get(sessionId);
    // Tell the apps that Adjutant started it.
    const session = current && launch ? service.setAgent(sessionId, current.agentId) : current;
    if (!session) {
      res.json({});
      return;
    }

    // A session Adjutant started with this persona has its prompt in the system prompt already,
    // which a compaction keeps.
    const inSystemPrompt = launch !== undefined && launch.personaId !== null && deps.personas.personaOf(session.agentId)?.id === launch.personaId;
    const text = deps.personas.context(session.agentId, { withIdentity: !inSystemPrompt });
    res.json(text !== undefined ? { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } } : {});
  });

  return router;
}
