/**
 * Personas for Claude sessions: a persona's prompt and memories, and its chat in Adjutant.
 *
 * **A session's persona is the persona of its name.** Messages, memories and the chat in Adjutant
 * all go by an agent's name. A persona has one name there, its callsign (`callsign_personas`), and
 * a session that goes by that name is the persona. So messages to the persona reach whichever
 * session has it now, and its chat goes on from one session to the next.
 *
 * - A session that Adjutant starts with a persona is given the persona's name from the start
 *   (`ADJUTANT_AGENT_ID`), and keeps it until it ends.
 * - A session the user started has a name made up from its folder and conversation. Giving it a
 *   persona (`assign`) renames it, and remembers its own name in `persona_holders`, so that it gets
 *   the persona again when the conversation is resumed or cleared, and its own name back when the
 *   persona is taken from it.
 *
 * A persona belongs to one open session at a time, so that it is clear who gets its messages.
 *
 * What the session is told comes from the plugin's SessionStart hook (`hooks/persona.sh`), at start
 * and again after a compaction, which would otherwise drop it.
 */

import type { MemoryStore } from "./adjutant/memory-store.js";
import type { ClaudeSession, ClaudeSessionService } from "./claude-session-service.js";
import { getClaudeSessionService } from "./claude-session-service.js";
import { dmConversationId } from "./conversation-store.js";
import type { MessageStore } from "./message-store.js";
import type { PersonaService } from "./persona-service.js";
import { generatePrompt } from "./prompt-generator.js";
import type { SessionLaunchStore } from "./session-launch-store.js";
import type { Persona } from "../types/personas.js";

/** Claude Code keeps a hook's context up to 10,000 characters; past that it shows only a preview. */
const CONTEXT_MAX = 9_000;
const MEMORIES_MAX = 8;
const CORRECTIONS_MAX = 3;
const CHAT_MAX = 8;
const LINE_MAX = 300;

export interface SessionPersonasDeps {
  store: SessionLaunchStore;
  personas: Pick<PersonaService, "getPersona" | "getPersonaByCallsign" | "getCallsignOfPersona" | "linkCallsignPersona">;
  memoryStore: Pick<MemoryStore, "queryLearnings" | "getUnresolvedCorrections">;
  messageStore: Pick<MessageStore, "getMessages">;
  /** Defaults to the server's. */
  sessions?: (() => ClaudeSessionService | undefined) | undefined;
  now?: (() => number) | undefined;
}

export type AssignResult =
  | { ok: true; session: ClaudeSession }
  | { ok: false; status: 404 | 409; message: string };

export interface SessionPersonas {
  /** The persona that goes by a name. */
  personaOf(agentId: string): Persona | null;
  /** The name a persona goes by in Adjutant. Gives it one, from its name, if it has none yet. */
  agentNameFor(persona: Persona): string;
  /** The name a session goes by: its persona's, if it was given one. */
  nameFor(ownName: string): string;
  /** The open session that has a persona, other than `exceptSessionId`. */
  holderSession(persona: Persona, exceptSessionId?: string): ClaudeSession | undefined;
  /** Who the persona is: its prompt, for the system prompt of a session Adjutant starts. */
  identity(persona: Persona): string;
  /**
   * What a session with this name is told at start and after compaction: who it is, what it
   * remembers and its latest chat. Undefined when the name has no persona.
   */
  context(agentId: string, options?: { withIdentity?: boolean }): string | undefined;
  /** Give a session a persona, or take it away with `null`. */
  assign(sessionId: string, personaId: string | null): AssignResult;
}

function clamp(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line;
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "persona";
}

export function createSessionPersonas(deps: SessionPersonasDeps): SessionPersonas {
  const { store, personas, memoryStore, messageStore } = deps;
  const sessions = deps.sessions ?? getClaudeSessionService;
  const now = deps.now ?? Date.now;

  function agentNameFor(persona: Persona): string {
    const callsign = personas.getCallsignOfPersona(persona.id);
    if (callsign !== null) return callsign;
    // A persona the user made has no callsign yet. It gets one from its name.
    const base = slug(persona.name);
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? base : `${base}-${n}`;
      const owner = personas.getPersonaByCallsign(candidate);
      if (owner?.id === persona.id) return candidate;
      if (owner === null) {
        personas.linkCallsignPersona(candidate, persona.id);
        if (personas.getPersonaByCallsign(candidate)?.id === persona.id) return candidate;
      }
    }
  }

  function identity(persona: Persona): string {
    const name = agentNameFor(persona);
    return [
      `In Adjutant, the user's dashboard for agents, this session is ${persona.name} and goes by "${name}". ` +
        `Messages to ${name} reach it, and its chat with the user there goes on from ${persona.name}'s earlier sessions.`,
      generatePrompt(persona),
    ].join("\n\n");
  }

  function memories(persona: Persona, name: string): string | undefined {
    const own = memoryStore
      .queryLearnings({ limit: 500 })
      .filter((learning) => learning.sourceRef === name)
      .sort((a, b) => b.confidence - a.confidence || b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, MEMORIES_MAX);
    const corrections = memoryStore.getUnresolvedCorrections().slice(0, CORRECTIONS_MAX);
    const lines = [
      `## What ${persona.name} remembers`,
      "From Adjutant's memory. query_memories finds more, and store_memory keeps something for your next session.",
    ];
    if (own.length === 0) lines.push("- Nothing yet.");
    for (const learning of own) lines.push(clamp(`- [${learning.category}/${learning.topic}] ${learning.content}`));
    if (corrections.length > 0) {
      lines.push("", "Corrections the user made before. Don't repeat these mistakes:");
      for (const correction of corrections) lines.push(clamp(`- ${correction.description}`));
    }
    return lines.join("\n");
  }

  function chat(persona: Persona, name: string): string | undefined {
    const recent = messageStore
      .getMessages({ conversationId: dmConversationId("user", name), limit: CHAT_MAX + 10 })
      // Messages still waiting are handed to the session as messages; don't show them twice.
      .filter((message) => message.deliveryStatus !== "pending" || message.agentId !== "user")
      .slice(0, CHAT_MAX)
      .reverse();
    if (recent.length === 0) return undefined;
    return [
      `## ${persona.name}'s latest chat with the user in Adjutant`,
      ...recent.map((message) =>
        clamp(`- ${message.agentId === "user" ? "user" : message.agentId} (${message.createdAt}): ${message.body}`),
      ),
    ].join("\n");
  }

  function holderSession(persona: Persona, exceptSessionId?: string): ClaudeSession | undefined {
    return sessions()
      ?.openSessionsFor(agentNameFor(persona))
      .find((session) => session.id !== exceptSessionId);
  }

  return {
    personaOf: (agentId) => personas.getPersonaByCallsign(agentId),
    agentNameFor,
    nameFor: (ownName) => {
      const holder = store.holderByOwnName(ownName);
      const persona = holder ? personas.getPersona(holder.personaId) : null;
      return persona ? agentNameFor(persona) : ownName;
    },
    holderSession,
    identity,
    context: (agentId, { withIdentity = true } = {}) => {
      return contextOf(agentId, withIdentity);
    },
    assign: (sessionId, personaId) => {
      const service = sessions();
      const session = service?.get(sessionId);
      if (!service || !session) return { ok: false, status: 404, message: `There is no session ${sessionId}.` };
      if (session.status === "ended") return { ok: false, status: 409, message: "This session has ended." };

      const current = personas.getPersonaByCallsign(session.agentId);
      const held = current ? store.holderOfPersona(current.id) : undefined;
      const ownName = held?.ownAgentId ?? session.agentId;
      if (personaId !== null && personaId === current?.id) return { ok: true, session };
      if (current && !held) {
        return {
          ok: false,
          status: 409,
          message: `This session was started as ${current.name}, and stays ${current.name} until it ends.`,
        };
      }

      if (personaId === null) {
        store.removeHolder(ownName);
        const renamed = service.setAgent(sessionId, ownName) ?? session;
        service.notify(ownName, `You are no longer ${current?.name ?? "a persona"} in Adjutant. You go by "${ownName}" there now.`);
        return { ok: true, session: renamed };
      }

      const persona = personas.getPersona(personaId);
      if (!persona) return { ok: false, status: 404, message: `There is no persona ${personaId}.` };
      const other = holderSession(persona, sessionId);
      if (other) {
        return {
          ok: false,
          status: 409,
          message: `${persona.name} is in another session already (${other.title ?? other.projectName ?? other.cwd}). Take it from that one first.`,
        };
      }

      const name = agentNameFor(persona);
      store.setHolder({ ownAgentId: ownName, personaId: persona.id }, new Date(now()).toISOString());
      const renamed = service.setAgent(sessionId, name) ?? session;
      const text = contextOf(name, true);
      if (text !== undefined) service.notify(name, `From now on, you are ${persona.name}.\n\n${text}`);
      return { ok: true, session: renamed };
    },
  };

  function contextOf(name: string, withIdentity: boolean): string | undefined {
    const persona = personas.getPersonaByCallsign(name);
    if (!persona) return undefined;
    const text = [withIdentity ? identity(persona) : undefined, memories(persona, name), chat(persona, name)]
      .filter((part): part is string => part !== undefined)
      .join("\n\n");
    return text.length > CONTEXT_MAX ? `${text.slice(0, CONTEXT_MAX - 1)}…` : text;
  }
}
