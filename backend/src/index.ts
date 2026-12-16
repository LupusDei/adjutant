import "dotenv/config";
import express from "express";
import { agentsRouter, costsRouter, createArtifactsRouter, createAvatarRouter, createCallsignsRouter, createEventsRouter, createMessagesRouter, createOverviewRouter, createPersonasRouter, createProjectsRouter, createProposalsRouter, createPublicArtifactsRouter, createPublicProposalsRouter, createQuestionsRouter, createSchedulesRouter, createTasksRouter, createWebhooksRouter, devicesRouter, keysRouter, mcpRouter, sessionsRouter, statusRouter, tunnelRouter, voiceRouter } from "./routes/index.js";
import { createPublicPagesApp } from "./routes/public-pages.js";
import { claudeHooksRouter } from "./routes/claude-hooks.js";
import { createPersonaHookRouter } from "./routes/persona-hook.js";
import { createSessionLaunchRouter } from "./routes/session-launches.js";
import { createSessionLaunchStore } from "./services/session-launch-store.js";
import { createSessionLauncher } from "./services/session-launcher.js";
import { createSessionPersonas } from "./services/session-personas.js";
import { createClaudeSessionStore } from "./services/claude-session-store.js";
import { createClaudeSessionService, setClaudeSessionService } from "./services/claude-session-service.js";
import { createSessionPromptStore } from "./services/session-prompt-store.js";
import { createSessionPromptService, setSessionPromptService } from "./services/session-prompt-service.js";
import { promptHooksRouter, promptsRouter } from "./routes/session-prompts.js";
import { isAPNsConfigured, sendNotificationToAll } from "./services/apns-service.js";
import { projectContextAt } from "./services/mcp-identity.js";
import { apiKeyAuth, judge, ownPagesOnly } from "./middleware/index.js";
import { logInfo, logWarn } from "./utils/index.js";
import { startCacheCleanupScheduler } from "./services/audio-cache.js";
import { createCoordinationOverviewService } from "./services/coordination-overview-service.js";
import { startUploadRetentionScheduler } from "./services/upload-retention.js";
import { initWebSocketServer, setConversationStore, wsBroadcast } from "./services/ws-server.js";
import { publicPagesPort } from "./services/tunnel-service.js";
import { createAccessGate, gatePort, webAppPort } from "./services/access-gate.js";
import { initMcpServer, setToolRegistrar, getAgentBySession, setSessionLinker, startMcpSessionReaper } from "./services/mcp-server.js";
import { initDatabase } from "./services/database.js";
import { createMessageStore } from "./services/message-store.js";
import { createAttachmentStore } from "./services/attachment-store.js";
import { createUploadStorage } from "./services/upload-storage.js";
import { createUploadService } from "./services/upload-service.js";
import { createUploadsRouter } from "./routes/uploads.js";
import { registerMessagingTools } from "./services/mcp-tools/messaging.js";
import { registerChannelTools } from "./services/mcp-tools/channels.js";
import { registerStatusTools, setAgentStatusStore, hydrateStatusesFromStore } from "./services/mcp-tools/status.js";
import { createAgentStatusStore } from "./services/agent-status-store.js";
import { registerTaskTools } from "./services/mcp-tools/tasks.js";
import { registerQueryTools } from "./services/mcp-tools/queries.js";
import { registerProposalTools } from "./services/mcp-tools/proposals.js";
import { registerArtifactTools } from "./services/mcp-tools/artifacts.js";
import { registerQuestionTools } from "./services/mcp-tools/questions.js";
import { createProposalStore, migrateProposalProjectNames } from "./services/proposal-store.js";
import { createArtifactStore } from "./services/artifact-store.js";
import { backfillConversations } from "./services/conversation-backfill.js";
import { createConversationStore } from "./services/conversation-store.js";
import { createConversationsRouter } from "./routes/conversations.js";
import { createChannelsRouter } from "./routes/channels.js";
import { createBridgeRouter } from "./routes/bridge.js";
import { BridgeSessionBroker } from "./services/bridge-session-broker.js";
import { createBridgeToolBridge } from "./services/bridge-tool-bridge.js";
import { createBridgeRpcManager } from "./services/bridge-rpc-handler.js";
import { createBridgeSessionCollector } from "./services/bridge-session-collector.js";
import { createBridgeTranscriptPersister } from "./services/bridge-transcript-persister.js";
import { createBridgeTranscriptFetch } from "./services/bridge-transcript-fetch.js";
import { buildBridgePersonaEvolution } from "./services/bridge-operating-lessons.js";
import { deliverDirectMessage } from "./services/direct-message-delivery.js";
import { answerQuestionViaBridge, createTaskViaBridge, storeMemoryViaBridge, reinforceMemoryViaBridge, recordCorrectionViaBridge } from "./services/bridge-commands.js";
import { getFleetRoster } from "./services/agent-roster.js";
import { resolveAgentRecipient, resolveAgentRecipientOrThrow } from "./services/agent-recipient-resolver.js";
import { createEventStore } from "./services/event-store.js";
import { createTaskStore } from "./services/task-store.js";
import { createTaskService } from "./services/task-service.js";
import { createQuestionStore } from "./services/question-store.js";
import { createQuestionService } from "./services/question-service.js";
import { createPersonaService, initPersonaService } from "./services/persona-service.js";
import { createCallsignToggleService } from "./services/callsign-toggle-service.js";
import { initTaskAssignNotification } from "./services/task-assign-notification.js";
import { discoverLocalProjects, getProject, listProjects } from "./services/projects-service.js";
import { initCostTracker } from "./services/cost-tracker.js";
import { initAdjutantCore } from "./services/adjutant/adjutant-core.js";
import { BehaviorRegistry } from "./services/adjutant/behavior-registry.js";
import { createAdjutantState } from "./services/adjutant/state-store.js";
import { createCommunicationManager } from "./services/adjutant/communication.js";
import { agentLifecycleBehavior } from "./services/adjutant/behaviors/agent-lifecycle.js";
import { createSessionRetrospective } from "./services/adjutant/behaviors/session-retrospective.js";
import { createMemoryReviewer } from "./services/adjutant/behaviors/memory-reviewer.js";
import { createSelfImprover } from "./services/adjutant/behaviors/self-improver.js";
import { createMemoryStore } from "./services/adjutant/memory-store.js";
import { StimulusEngine } from "./services/adjutant/stimulus-engine.js";
import { deliverScheduledWake } from "./services/adjutant/wake-routing.js";
import { registerScheduleTools } from "./services/mcp-tools/schedules.js";
import { getEventBus } from "./services/event-bus.js";
import { registerMemoryTools } from "./services/mcp-tools/memory.js";
import { registerPersonaTools } from "./services/mcp-tools/personas.js";
import { createMemoryRouter } from "./routes/memory.js";
import { CronScheduleStore } from "./services/adjutant/cron-schedule-store.js";

const app = express();
const PORT = process.env["PORT"] ?? 4201;

// Tailscale passes requests on from this computer. Its X-Forwarded-* headers say which address
// the user has really opened.
app.set("trust proxy", "loopback");

// Stores must be initialized BEFORE the webhook router below — webhook routes
// are mounted ahead of the global JSON body parser so HMAC verification can
// read raw bytes, and they need eventStore for persisting deploy events.
const messageDb = initDatabase();
// adj-203: attachment store shares the message DB; injected into the message store so
// message reads hydrate `attachments` and sends link uploaded images to the message.
const attachmentStore = createAttachmentStore(messageDb);
const messageStore = createMessageStore(messageDb, { attachmentStore });
// adj-203: image upload pipeline — storage primitive (ADJUTANT_UPLOAD_DIR) + service.
const uploadStorage = createUploadStorage();
uploadStorage.ensureDir();
const uploadService = createUploadService({ storage: uploadStorage, attachmentStore });
const proposalStore = createProposalStore(messageDb);
// adj-j7az6 — global/personal Artifacts store (no project scoping). Shares the message DB.
const artifactStore = createArtifactStore(messageDb);
const conversationStore = createConversationStore(messageDb, messageStore);
migrateProposalProjectNames(messageDb);
// adj-164.1.4 — backfill legacy messages into DM conversations. Idempotent:
// messages already carrying a conversation_id are skipped, so this is a no-op
// on every startup after the first.
backfillConversations(messageDb);
const eventStore = createEventStore(messageDb);
const taskService = createTaskService({
  taskStore: createTaskStore(messageDb),
  wsBroadcast,
  eventStore,
  // getProject also matches by name; tasks are only ever filed under the id.
  projectExists: (projectId) => getProject(projectId).data?.id === projectId,
});

// adj-pyhm4: persist last-known agent status across backend restarts. Wire the
// write-through store into the status tool, then hydrate the in-memory registry
// from the snapshot so the roster shows real last-known status immediately
// (instead of a false all-idle state) on every restart/redeploy.
const agentStatusStore = createAgentStatusStore(messageDb);
setAgentStatusStore(agentStatusStore);
const hydratedCount = hydrateStatusesFromStore();
logInfo(`Hydrated ${hydratedCount} agent status snapshot(s) from persistence`);

// Sessions Adjutant starts, and the personas sessions take on. The service below asks them for
// a session's name and details, so they come first.
const sessionLaunchStore = createSessionLaunchStore(messageDb);
const sessionPersonas = createSessionPersonas({
  store: sessionLaunchStore,
  personas: createPersonaService(messageDb),
  memoryStore: createMemoryStore(messageDb),
  messageStore,
});
const claudeSessionRecords = createClaudeSessionStore(messageDb);
const sessionLauncher = createSessionLauncher({
  store: sessionLaunchStore,
  personas: sessionPersonas,
  personaService: createPersonaService(messageDb),
  project: (projectId) => {
    const project = getProject(projectId).data;
    return project?.id === projectId ? project : undefined;
  },
  adjutantUrl: `http://127.0.0.1:${PORT}`,
  pidOf: (sessionId) => claudeSessionRecords.get(sessionId)?.pid ?? undefined,
});

// The Claude Code sessions on this computer, as the plugin's hooks report them, and the messages
// that Adjutant passes to them.
const claudeSessions = createClaudeSessionService({
  store: createClaudeSessionStore(messageDb),
  messageStore,
  projectAt: projectContextAt,
  projectName: (projectId) => getProject(projectId).data?.name,
  broadcast: (session) => {
    wsBroadcast({ type: "claude_session", claudeSession: session });
  },
  nameFor: (ownName) => sessionPersonas.nameFor(ownName),
  describe: (record) => {
    const persona = sessionPersonas.personaOf(record.agentId);
    return { persona: persona ? { id: persona.id, name: persona.name } : null, ...sessionLauncher.describe(record.id) };
  },
});
setClaudeSessionService(claudeSessions);
// A session's MCP connection goes by the name of the session its hooks reported.
setSessionLinker((pid) => claudeSessions.agentForPid(pid));
// Sessions whose Claude Code process is gone without saying so.
claudeSessions.sweep();
setInterval(() => claudeSessions.sweep(), 60_000).unref();

// What the sessions ask the user: permission for a tool, or a question. Answered in the apps, with
// a push to the phone.
const sessionPrompts = createSessionPromptService({
  store: createSessionPromptStore(messageDb),
  sessions: claudeSessions,
  projectName: (projectId) => getProject(projectId).data?.name,
  broadcast: (prompt) => {
    wsBroadcast({ type: "session_prompt", sessionPrompt: prompt });
  },
  push: (prompt, { title, body }) => {
    if (!isAPNsConfigured()) return;
    sendNotificationToAll({
      title,
      body,
      sound: "default",
      // The phone offers Allow and Deny on a permission prompt's push; a question needs the app.
      category: prompt.kind === "question" ? "SESSION_QUESTION" : "SESSION_PROMPT",
      threadId: `session-${prompt.sessionId}`,
      data: { type: "session_prompt", promptId: prompt.id, sessionId: prompt.sessionId, agentId: prompt.agentId, projectId: prompt.projectId, kind: prompt.kind, screen: "sessions" },
    }).catch((err: unknown) => {
      logWarn("push for a session prompt failed", { promptId: prompt.id, error: String(err) });
    });
  },
});
setSessionPromptService(sessionPrompts);
sessionPrompts.sweep();
setInterval(() => sessionPrompts.sweep(), 30_000).unref();

const memoryStore = createMemoryStore(messageDb);
const cronScheduleStore = new CronScheduleStore(messageDb);

app.use(ownPagesOnly);

// External webhook receivers authenticate via cryptographic signature over
// the raw body, NOT the dashboard API key. They MUST be mounted before
// express.json() so signature verification sees the exact bytes Vercel signed.
app.use("/api/webhooks", createWebhooksRouter(eventStore));

// adj-ovbhc: raise the JSON body limit well above the largest legitimate MCP
// payload. Express's 100 KB default would 413-reject (or stall) a revise_proposal
// carrying a near-max html body — the tool advertises up to 256 KiB of html, plus
// title/description/changelog and JSON-escaping overhead. 1 MB covers that with
// headroom so large-but-valid authoring payloads round-trip intact.
app.use(express.json({ limit: "1mb" }));
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    const durationMs = Date.now() - start;
    logInfo("request completed", {
      method: req.method,
      path: req.originalUrl ?? req.url,
      status: res.statusCode,
      durationMs,
    });
  });
  next();
});

// Public, unauthenticated proposal pages (adj-200). MUST be mounted BEFORE apiKeyAuth
// so a shareable /p/:token link works in any browser with no API key.
app.use("/p", createPublicProposalsRouter(proposalStore));
// adj-j7az6 — Public, unauthenticated Artifact pages. Same fail-closed no-existence-leak
// contract as /p; mounted BEFORE apiKeyAuth so a shareable /a/:token link works with no key.
app.use("/a", createPublicArtifactsRouter(artifactStore));

// adj-181.3 / adj-181.2 — question triage service. Constructed here (BEFORE the /avatar
// mount) because the read-only Bridge tool bridge depends on it, and the iOS/default
// /avatar route now shares that broker + tool loop (adj-202.7.1). Still top-level so the
// MCP setToolRegistrar callback can reach it. Its REST route is mounted below, after auth.
const questionStore = createQuestionStore(messageDb);
const questionService = createQuestionService({
  questionStore,
  conversationStore,
  messageStore,
  wsBroadcast,
  // The answer goes to the asking agent as a DM, which its Claude sessions get through their hooks.
});

// Mission Control portfolio rollup (GET /api/overview/projects).
// adj-209.1.2 — recent `report_progress` cadence window feeding the composite
// activity signal. One indexed event-store lookup per rollup.
const PROGRESS_CADENCE_WINDOW_MS = 15 * 60_000; // 15 min
const coordinationOverviewService = createCoordinationOverviewService({
  listProjects: () => listProjects(),
  tasks: taskService,
  getAgents: () => getFleetRoster(),
  listOpenQuestions: (projectId) =>
    questionStore.listQuestions({ projectId, status: "open" }),
  getRecentProgressCounts: () => {
    const after = new Date(Date.now() - PROGRESS_CADENCE_WINDOW_MS).toISOString();
    const events = eventStore.getEvents({
      eventType: "progress_report",
      after,
      limit: 500,
    });
    const counts = new Map<string, number>();
    for (const e of events) {
      counts.set(e.agentId, (counts.get(e.agentId) ?? 0) + 1);
    }
    return counts;
  },
});

// adj-202.3.5 / adj-202.7 — The Bridge: cost-guarded avatar session broker + read-only
// fleet tool surface + the server-side tool loop. Constructed BEFORE /avatar so the
// iOS/default route can share the SAME broker + tool loop (adj-202.7.1). startSession()
// spends real Runway credits, so the /api/bridge REST surface stays behind apiKeyAuth.
const bridgeBroker = new BridgeSessionBroker();
const bridgeToolBridge = createBridgeToolBridge({
  messageStore,
  proposalStore,
  questionService,
  tasks: taskService,
  // adj-202.6.1 — the avatar RECALLS prior learnings/preferences/corrections via the
  // SAME memory store the MCP query_memories tool and the rest of the system read.
  memoryStore,
  // adj-ni4dh — recent fleet activity: the avatar reads the SAME timeline the Timeline
  // tab renders so it can summarize what's been happening across the fleet.
  eventStore,
  // adj-6fg1g — the avatar DISCOVERS and READS multi-agent channels (list_channels +
  // read_messages({ channel })) through the SAME conversation store the REST/MCP channel
  // surfaces use. Read-only: no channel is created, joined, or posted to from here.
  conversationStore,
});
// Dispatches the avatar's `backend_rpc` calls to the SAME read-only tool bridge, so a
// spoken status question resolves to real fleet data instead of stalling on "querying…".
// adj-202.4.1: the avatar can also DIRECT agents — send_message is a deliberate write
// path (the read-only bridge stays fail-closed) that reuses deliverDirectMessage, the
// same persist+broadcast+inject path the user→agent route uses. Sent as the "adjutant"
// coordinator and prefixed so the agent knows it's a command directive via The Bridge.
// adj-202.4.6: resolve a spoken agent NAME to a registered agent's canonical messaging
// name before any command tool delivers (the avatar said "Phoenix" for "fenix" and the
// message vanished to a phantom recipient). No confident match throws — the dispatch
// surfaces the message so the avatar asks the Commander instead of sending into the void.
// syl-j8fa.7: the body of this moved to services/agent-recipient-resolver.ts so the
// direct_message MCP tool resolves names through the SAME rule instead of a second one
// that can drift from it. Behaviour here, including the thrown message, is unchanged.
const resolveBridgeAgent = resolveAgentRecipientOrThrow;

// adj-202.6.2 — the per-session activity collector that turns Bridge conversations into
// implicit learnings in the adjutant MemoryStore (the same store query_memories/store_memory use).
const bridgeSessionCollector = createBridgeSessionCollector({ memoryStore });

// adj-202.6.6 — make the Bridge a PERSISTENT CHAT with default history: on session end the
// session's transcript is fetched from Runway's conversations REST API and each turn (the
// Commander's speech + the avatar's responses) is persisted into the SAME user↔adjutant DM the
// Commander already has, via the REAL conversation + message stores (no new store).
// wsBroadcast fans each turn out live so the dashboard/iOS Chat update once the transcript lands.
// (Runway GWM-1 publishes no lk.transcription streams — verified live — so the REST fetch is the
// proven path; the transport-layer listener has been retired.)
// The Bridge avatar IS the adjutant coordinator (Phase 4 — one identity): turns persist AS
// "adjutant-coordinator" (the avatar) and "user" (the Commander) into the Commander's existing
// coordinator chat — never a separate, invisible "adjutant" thread.
const BRIDGE_COORDINATOR_ID = "adjutant-coordinator";

const bridgeTranscriptPersister = createBridgeTranscriptPersister({
  conversationStore,
  messageStore,
  coordinatorId: BRIDGE_COORDINATOR_ID,
  broadcast: ({ message, from, to }) => {
    wsBroadcast({
      type: "chat_message",
      id: message.id,
      from,
      to,
      body: message.body,
      timestamp: message.createdAt,
      conversationId: message.conversationId ?? undefined,
      metadata: message.metadata ?? undefined,
    });
  },
});
// The fetch service reuses the broker's Runway creds (RUNWAYML_API_SECRET + RUNWAY_AVATAR_ID)
// and the persister above; fired once per session end (idempotent, best-effort).
const bridgeTranscriptFetch = createBridgeTranscriptFetch({ persister: bridgeTranscriptPersister });

const bridgeRpcManager = createBridgeRpcManager({
  executeTool: (req) => bridgeToolBridge.executeTool(req),
  sendMessage: async ({ to, body }) => {
    const canonical = await resolveBridgeAgent(to);
    const result = deliverDirectMessage(
      { store: messageStore, eventStore },
      {
        from: BRIDGE_COORDINATOR_ID,
        to: canonical,
        body,
        role: "agent",
        emitEvent: true,
      },
    );
    return {
      messageId: result.messageId,
      conversationId: result.conversationId,
      deliveredToSessions: result.deliveredToSessions,
    };
  },
  // adj-202.4.3/.4 — more safe-write command tools, each reusing the REAL service:
  // answer_question → question-service, create_task → task-service. Reversible → no
  // confirm gate; attributed to the coordinator; logged.
  answerQuestion: (input) => answerQuestionViaBridge(questionService, input),
  createTask: async (input) => createTaskViaBridge(taskService, input),
  // adj-202.6.1 — the avatar LEARNS from the Commander: persist stated preferences/decisions,
  // reinforce reaffirmed memories, and capture corrections — all through the SAME adjutant
  // MemoryStore the MCP tools use. Reversible → no confirm gate; logged.
  storeMemory: async (input) => storeMemoryViaBridge(memoryStore, input),
  reinforceMemory: async (input) => reinforceMemoryViaBridge(memoryStore, input),
  recordCorrection: async (input) => recordCorrectionViaBridge(memoryStore, input),
  // adj-202.6.2 — AUTO-LEARN: observe every tool call per session and, on session end, distill
  // the session's dominant usage pattern into the SAME memory store the self-improvement loop
  // reads. So the coordinator improves from Bridge conversations even when the avatar was never
  // told to store_memory. Best-effort; finalize never throws (must not break session teardown).
  recordActivity: (sessionId, tool, ok) => { bridgeSessionCollector.record(sessionId, { tool, ok }); },
  finalizeSession: (sessionId) => { bridgeSessionCollector.finalize(sessionId); },
  // adj-202.6.6 — on session end, fetch the transcript from Runway + persist it into the
  // coordinator conversation (default history). Best-effort + idempotent; never throws.
  onSessionEnd: (sessionId) => { void bridgeTranscriptFetch.fetchAndPersist(sessionId); },
});

// The Bridge — avatar (adj-202.2 / adj-202.7.1). Public (no API key) so the iOS WKWebView
// overlay can load /avatar and call /avatar/connect same-origin. Mounted BEFORE apiKeyAuth.
// It shares the broker + tool loop so the phone avatar is cost-guarded AND can query the fleet.
app.use(
  "/avatar",
  createAvatarRouter({
    broker: bridgeBroker,
    rpcManager: bridgeRpcManager,
    // adj-202.10.1: re-validate a cached warm session is still READY before handing it out,
    // so a session Runway has since FAILED never reaches the client (no manual second tap).
    getSessionStatus: (sessionId) => bridgeBroker.getSessionStatus(sessionId),
    // adj-207.4.5: vend a room-scoped LiveKit token so the native iOS LiveKit client (Phase B)
    // subscribes to the SAME avatar room for system PiP — no second Runway session, no double burn.
    getNativeConsumerCreds: (sessionId) => bridgeBroker.getNativeConsumerCreds(sessionId),
    // adj-207.5.6: mint FRONTEND (video-receiving) LiveKit creds via /consume for the native PiP
    // client's FRESH session — a backend handler gets no video (the adj-207.5.4 device failure).
    getFrontendViewerCreds: (sessionId, sessionKey) => bridgeBroker.getFrontendViewerCreds(sessionId, sessionKey),
    // adj-202: the iOS/default avatar selects no project, so default its project-scoped tools
    // (get_project_state, list_tasks) to "adjutant" — otherwise they
    // error PROJECT_REQUIRED. getProject resolves the name; the dashboard still passes its own.
    defaultProjectId: "adjutant",
    // adj-202.6.4 — open each iOS/default session already knowing the Commander (memory seed).
    // adj-202.6.3 — and carrying the EVOLVED operating lessons distilled from recent retros, so
    // the avatar's guidance grows over time (recall seed + lessons, both bounded).
    buildMemorySeed: () => buildBridgePersonaEvolution({ memoryStore }),
  }),
);

app.use(apiKeyAuth);

// Routes
app.use("/api/tasks", createTasksRouter(taskService));
app.use("/api/agents", agentsRouter);
app.use("/api/devices", devicesRouter);
// Events router mounted after eventStore creation below
app.use("/api/status", statusRouter);
app.use("/api/tunnel", tunnelRouter);
app.use("/api/keys", keysRouter);
app.use("/api/voice", voiceRouter);
app.use("/api/sessions", createSessionLaunchRouter({ launcher: sessionLauncher, personas: sessionPersonas }));
app.use("/api/sessions", sessionsRouter);
app.use("/api/prompts", promptsRouter);
app.use("/api/costs", costsRouter);

// Stores were initialized above (before the webhook router); mount their routes here.
app.use("/api/events", createEventsRouter(eventStore));
app.use("/api/memory", createMemoryRouter(memoryStore));
app.use("/api/messages", createMessagesRouter(messageStore));
// adj-203: image upload + serve API. Behind apiKeyAuth (mounted above) — GET /:id
// streams stored screenshots to the authenticated operator; POST accepts multipart.
app.use("/api/uploads", createUploadsRouter(uploadService));
app.use("/api/conversations", createConversationsRouter(conversationStore, messageStore));
app.use("/api/channels", createChannelsRouter(conversationStore));
app.use("/api/projects", createProjectsRouter({ taskService }));
app.use("/api/overview", createOverviewRouter(messageStore, coordinationOverviewService));
app.use("/api/proposals", createProposalsRouter(proposalStore));
// adj-j7az6 — Artifacts REST API (authed owner surface). Public /a/:token is mounted
// BEFORE apiKeyAuth (beside /p).
app.use("/api/artifacts", createArtifactsRouter(artifactStore));

// adj-181.3 — agent question triage REST API (service constructed above the /avatar mount).
app.use("/api/questions", createQuestionsRouter(questionService));

// adj-202.3.5 / adj-202.7 — The Bridge REST surface (broker + tool bridge + tool loop all
// constructed above). Behind apiKeyAuth (the dashboard calls it with the key): startSession()
// spends real Runway credits, so it must not be public.
app.use(
  "/api/bridge",
  createBridgeRouter({
    broker: bridgeBroker,
    toolBridge: bridgeToolBridge,
    rpcManager: bridgeRpcManager,
    // adj-202.6.4 — seed the dashboard avatar's persona with recalled memory too.
    // adj-202.6.3 — plus the evolved operating lessons from recent retros (bounded).
    buildMemorySeed: () => buildBridgePersonaEvolution({ memoryStore }),
  }),
);

// Initialize persona and callsign toggle services and mount routes
const personaService = createPersonaService(messageDb);
initPersonaService(personaService);
const callsignToggleService = createCallsignToggleService(messageDb);
app.use("/api/personas", createPersonasRouter(personaService));
app.use("/api/callsigns", createCallsignsRouter(callsignToggleService));

// Initialize cost tracker with SQLite database
initCostTracker(messageDb);

// Put proposal and persona events on the timeline
{
  const bus = getEventBus();
  bus.on("proposal:completed", (data) => {
    eventStore.insertEvent({
      eventType: "proposal_completed",
      agentId: "system",
      action: "Proposal completed",
      detail: { proposalId: data.proposalId, projectId: data.projectId },
    });
  });
  bus.on("persona:created", (data) => {
    eventStore.insertEvent({
      eventType: "persona_created",
      agentId: data.callsign,
      action: `Persona "${data.personaName}" created via ${data.source}`,
      detail: { personaId: data.personaId, personaName: data.personaName, callsign: data.callsign, source: data.source },
    });
  });
}

// Prune events older than 7 days on startup, then every 6 hours
const PRUNE_DAYS = 7;
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;

const startupPruned = eventStore.pruneOldEvents(PRUNE_DAYS);
if (startupPruned > 0) {
  logInfo("Pruned old timeline events", { deletedCount: startupPruned, olderThanDays: PRUNE_DAYS });
}

setInterval(() => {
  const deletedCount = eventStore.pruneOldEvents(PRUNE_DAYS);
  if (deletedCount > 0) {
    logInfo("Pruned old timeline events", { deletedCount, olderThanDays: PRUNE_DAYS });
  }
}, PRUNE_INTERVAL_MS);

app.use("/mcp", mcpRouter);
// The hooks of Claude Code sessions on this computer. Like /mcp, they need no API key.
app.use("/hooks/claude/prompt", promptHooksRouter);
app.use("/hooks/claude", claudeHooksRouter);
app.use("/hooks/persona", createPersonaHookRouter({ launcher: sessionLauncher, personas: sessionPersonas }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

// Register the workspace as a project, also when the projects table already has
// entries from a previous start in a different folder.
discoverLocalProjects();

// Only this computer can connect: there is no login, so anybody who can connect can read
// everything and have agents run commands. Your other devices come in through Tailscale, which
// runs here as well.
//
// And only over IPv4 (adj-plck0). Connections to ::1 stalled ~30% of the time (interleaved
// same-instant probes: 14/14 fast on 127.0.0.1, 4/14 hung on [::1]; a bare node server is clean
// on both). Without a listener there, clients get an instant ECONNREFUSED and retry on IPv4.
const BIND_HOST = process.env["ADJUTANT_BIND_HOST"] ?? "127.0.0.1";
// listen(port, host, cb) requires a numeric port (the port-only overload
// accepted the raw string), so normalize what PORT may hold from the env.
const PORT_NUMBER = typeof PORT === "number" ? PORT : Number.parseInt(PORT, 10);

const server = app.listen(PORT_NUMBER, BIND_HOST, (error) => {
  // Express also calls this when the port is taken, usually by another Adjutant. Going on would
  // have two of them work on the same data.
  if (error) throw error;
  logInfo("backend server listening", { port: PORT_NUMBER, host: BIND_HOST });

  // The public address leads to these pages, and not to the server above.
  const pagesPort = publicPagesPort();
  createPublicPagesApp({ proposalStore, artifactStore, eventStore }).listen(pagesPort, "127.0.0.1", (pagesError) => {
    if (pagesError) logWarn("published pages are not available", { port: pagesPort, error: pagesError.message });
    else logInfo("published pages listening", { port: pagesPort });
  });

  // Your other devices come in here, through Tailscale, with an access key.
  const gate = createAccessGate({ webPort: webAppPort() });
  gate.on("error", (gateError) => {
    logWarn("the gate for your other devices is not available", { port: gatePort(), error: gateError.message });
  });
  gate.listen(gatePort(), "127.0.0.1", () => {
    logInfo("gate for your other devices listening", { port: gatePort(), webPort: webAppPort() });
  });

  // Start audio cache cleanup scheduler (T056)
  startCacheCleanupScheduler();

  // adj-203.6.1 — periodic upload retention sweep: prune stored screenshots + their
  // attachment rows older than ADJUTANT_UPLOAD_TTL_DAYS (default 7). Logs the count.
  startUploadRetentionScheduler({ attachmentStore, storage: uploadStorage });

  // Initialize WebSocket servers (all use noServer: true)
  const chatWss = initWebSocketServer(server, messageStore);
  // Wire the conversation store so room-scoped channel fan-out can resolve
  // membership (adj-164.4.3).
  setConversationStore(conversationStore);

  // Centralized WebSocket upgrade routing — prevents multi-WSS conflicts
  // where competing WSS instances call abortHandshake() on each other's sockets
  server.on("upgrade", (req, socket, head) => {
    const path = req.url?.split("?")[0] ?? "";
    const wss = path === "/ws/chat" ? chatWss : undefined;
    const verdict = judge(path, req.headers);
    if (wss && verdict === "yes") {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
    } else if (wss && verdict === "needs-key") {
      // So that the iPhone app can say that the key is missing or wrong.
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    } else {
      socket.destroy();
    }
  });

  // Initialize Adjutant Core — event-driven behavior dispatch. It is created before the tool
  // registrar so that the tools are ready when agents connect (adj-083).
  const adjutantState = createAdjutantState(messageDb);

  // On server restart, no agents are connected — mark all as disconnected.
  const staleMarked = adjutantState.markAllDisconnected();
  if (staleMarked > 0) {
    logInfo("Marked stale agent profiles as disconnected on startup", { count: staleMarked });
  }

  const adjutantComm = createCommunicationManager(messageStore);
  const behaviorRegistry = new BehaviorRegistry();

  behaviorRegistry.register(agentLifecycleBehavior);
  behaviorRegistry.register(createSessionRetrospective(memoryStore, taskService));
  behaviorRegistry.register(createMemoryReviewer(memoryStore));
  behaviorRegistry.register(createSelfImprover(memoryStore, proposalStore));

  initAdjutantCore({ registry: behaviorRegistry, state: adjutantState, comm: adjutantComm });
  logInfo("Adjutant Core initialized with event-driven behaviors");

  // The stimulus engine runs the schedules that sessions set for themselves.
  const stimulusEngine = new StimulusEngine();

  // Mount schedules route (needs both cronScheduleStore and stimulusEngine)
  app.use("/api/schedules", createSchedulesRouter(cronScheduleStore, stimulusEngine));

  // Load recurring schedules from DB so they survive restarts
  stimulusEngine.loadRecurringSchedules(cronScheduleStore);
  logInfo("Recurring schedules loaded from DB");

  // Set tool registrar BEFORE MCP init so that any connecting agent gets a
  // fully-tooled MCP server.
  // (adj-083 Bug 1: fixes race where agent gets zero tools)
  setToolRegistrar((server) => {
    // syl-j8fa.7: direct_message validates its recipient against the live roster using
    // the same resolver the Bridge path uses, so an unknown name fails as itself
    // instead of persisting a message to a phantom recipient.
    registerMessagingTools(server, messageStore, eventStore, conversationStore, {
      resolveRecipient: resolveAgentRecipient,
    });
    registerChannelTools(server, conversationStore);
    registerStatusTools(server, messageStore, eventStore);
    registerTaskTools(server, taskService);
    registerQueryTools(server, messageStore, taskService);
    registerProposalTools(server, proposalStore);
    registerArtifactTools(server, artifactStore);
    registerMemoryTools(server, memoryStore, { getAgentBySession });
    registerScheduleTools(server, cronScheduleStore, stimulusEngine);
    registerPersonaTools(server, personaService);
    registerQuestionTools(server, questionService);
  });

  // Initialize MCP server subsystem with tool registrar.
  // Each Streamable HTTP session gets its own McpServer; the registrar
  // is called on each new instance to wire up tools.
  initMcpServer();

  // adj-6iwin: reap idle/vanished MCP sessions so leaked per-connection McpServers
  // (anonymous ones + agents that drop without a clean DELETE)
  // can't accumulate in the connections Map.
  startMcpSessionReaper();

  // adj-6iwin / MCP TS-SDK #1852: Node's default keepAliveTimeout (5s) can make
  // StreamableHTTPServerTransport tear down an MCP session when an idle TCP
  // connection closes — forcing the client to reconnect and mint a fresh
  // per-connection McpServer (reconnect churn + the leak we just fixed). MCP
  // sessions are meant to persist independently of TCP (via Mcp-Session-Id), so
  // we widen the socket keep-alive well past typical inter-request gaps; true
  // idle sessions are still reclaimed at the app layer by the reaper above.
  // headersTimeout MUST exceed keepAliveTimeout (Node constraint).
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  // Message agents when someone assigns them a task
  initTaskAssignNotification(messageStore);

  // A schedule that fires sends its session a message with the reason.
  stimulusEngine.onWake((reason) => {
    deliverScheduledWake(reason, {
      send: (to, body) => {
        deliverDirectMessage({ store: messageStore }, { from: "adjutant", to, body, role: "agent" });
      },
    });
  });

  // Prune old decisions on startup, then every 6 hours (reuse PRUNE_INTERVAL_MS)
  const DECISION_PRUNE_DAYS = 30;
  const decisionsPruned = adjutantState.pruneOldDecisions(DECISION_PRUNE_DAYS);
  logInfo("Decision pruning", { deletedCount: decisionsPruned });

  setInterval(() => {
    const deletedCount = adjutantState.pruneOldDecisions(DECISION_PRUNE_DAYS);
    if (deletedCount > 0) {
      logInfo("Decision pruning", { deletedCount });
    }
  }, PRUNE_INTERVAL_MS);

});
