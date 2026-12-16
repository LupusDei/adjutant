# How Adjutant works

This page has what you can't see from a single file: how the parts fit together, the rules that hold across them, and the reasons for both. If you change one of them, change this page too.

## The parts

```
Claude Code, Codex, …   MCP               ─┐
web app                 REST, WebSocket   ─┼─ backend ─── SQLite, ~/.adjutant/adjutant.db
iOS app                 REST, WebSocket   ─┘     └─────── push notifications
```

The backend is a single Node process and holds everything. The two apps show what it knows.

Tasks and questions each have one service, `task-service.ts` and `question-service.ts`. The REST routes, the MCP tools and the voice assistant all go through it, and it alone writes to the store and tells the apps. That is why it makes no difference whether a task was changed on the phone or by an agent. Build new features the same way. A route or a tool that writes to the store directly saves the change, but nobody sees it.

## Who can reach it

Whoever gets an answer can read everything and have agents run commands on this computer. This computer needs no login; everything else does or can't connect:

| | Port | Who can connect |
|---|---|---|
| the backend | 4201 | programs on this computer |
| the web app, which passes requests on to the backend | 4200 | this computer, over the loopback interface only |
| the gate (`access-gate.ts`), which passes requests on to the web app | 4203 | this computer; `tailscale serve` brings your other devices here |
| published pages (`public-pages.ts`) | 4202 | everybody, through the public address |

- **Only port 4202 may ever have a public address.** It belongs to a server of its own, so that a mistake in a route can't open the rest to everybody.
- **Other devices need an access key.** The gate lets nothing through without a valid one: the iPhone app sends it as a bearer token, a browser enters it once and then sends it in a cookie. While there is no key at all, nothing gets through. Tailscale and the gate mark what they pass on with `X-Forwarded-For`, and the backend checks the key once more for such requests (`services/access.ts`). Requests without that header come from this computer and need no key, so that the first key doesn't lock out the web app here, the agents and the `adjutant` command.
- **Keys are made and revoked only on this computer** (`adjutant keys`, the settings of the web app, `/api/keys`), are stored as hashes, and never appear in a log.
- **Other websites are refused** (`own-pages.ts`). Any page that is open in a browser on this computer can send requests to it. The browser says which page a request comes from and which address it was sent to, and both have to be Adjutant's. The web app passes these two headers on unchanged. If it didn't, every website would look like the web app. A website that sends a valid key may ask too, but never for `/mcp`, `/hooks/`, `/avatar` or `/api/keys`.

## Sessions

A session connects to `/mcp`, which speaks Streamable HTTP. Each connection gets its own server object with all the tools (`mcp-server.ts`).

**Who it is** comes from the headers in `.mcp.json` (`cli/lib/mcp-config.ts` writes them, `mcp-identity.ts` reads them), never from what the model passes to a tool. Otherwise any agent could write as another one.

- A session that brings a name is an agent, and is listed with the agents.
- A session without one was opened by the user. It gets a made-up name, such as `bloomfolio-7f3a`, and isn't listed.

**Which project it works in** follows from its folder: the innermost known project that contains it, where a git worktree counts as its main checkout (`project-folders.ts`). If a client doesn't send the folder, the server asks for it. If no project matches, the session has none, and tools that need one say so. Guessing would put its tasks on somebody else's list.

**What it is told** are the texts in `backend/src/data/instructions/` and the descriptions of the tools in `mcp-tools/`. Every session in every project pays for each word of them.

**How a message reaches it** depends on whether its Claude Code session reports to Adjutant through the plugin's hooks (see [Claude sessions](#claude-sessions)). Such a session is handed its messages. Any other has to call `read_messages`. `agent-roster.ts` is the one place that knows which agents exist and which of them are handed their messages.

## Projects

A project is identified by its `projectId`, in the database, in events and in the API. Its name is only for display, and two projects can share one. Its path is only for finding the project of a session.

## Tasks

A task is `todo`, `in_progress` or `done`. Ids such as `T-12` count across all projects and are never used twice. There is one level of subtasks:

- Completing a task completes its open subtasks. Completing the last subtask doesn't complete the task, because that is for a person or an agent to judge.
- Starting or reopening a subtask does the same to its parent.
- Deleting a task deletes its subtasks.

Assigning a task to an agent sends the agent a message.

## Conversations

Direct messages and channels are the same thing, a conversation with members, and every message carries its `conversationId`. Read, search and filter live updates by that id. Filtering by sender or recipient looks right at first, then mixes up threads.

The id of a direct conversation is calculated from its two members, so it can be used before the first message. The iOS app calculates it too. `contracts/dm-conversation-id.vectors.json` has the examples that the tests on both sides check, so a change has to be made on both.

## Live updates

The apps listen on the WebSocket `/ws/chat`. The web app falls back to server-sent events and then to polling.

- `wsBroadcast` goes to every app: direct messages, tasks, questions. The app picks out what it is showing.
- `wsBroadcastToConversation` is for channels. It reaches the members who are listening to that channel, and the user, who may listen to any of them. Agents open channels without adding the user, whose view would otherwise stand still without any error.

Messages that an app missed while it was offline are sent again when it reconnects, under the same rules.

## Questions

`file_question` puts a question, or something only the user can do, on the user's list. The service also copies it into the direct conversation and, for `blocking` and `high`, sends a push notification. The answer goes back into that conversation, which is how the agent gets it.

## Pages written by agents

Proposals and artifacts can contain HTML that an agent wrote, and published ones can be opened by anyone with the link (`/p/…`, `/a/…`). This is the most exposed part of Adjutant, so read this section before you touch it.

**Why it is dangerous.** You can open such a page at the address of the web app, and its scripts then count as part of the web app. One that could make a request could read every message and write to every agent.

**What protects it:**

- `proposal-sanitize.ts` removes everything that loads from elsewhere. From proposals it removes scripts as well. It parses and writes its own output again until nothing changes, because some harmless-looking markup only turns into a script when a browser reads it a second time.
- Artifacts may run scripts, but their content security policy (`ARTIFACT_DOCUMENT_CSP` in `artifact-html.ts`) blocks every connection: requests, forms, frames and images from elsewhere. `connect-src 'none'` is what keeps the API safe. Don't loosen it.
- The web app shows artifacts in a frame with `sandbox="allow-scripts allow-popups"`. Never add `allow-same-origin`, which would undo the sandbox.
- The iPhone app shows these pages in `AgentPage.swift`. It runs scripts only for artifacts, and it never lets a page navigate away: a tapped link opens in the browser instead.

A script can still send the reader to another address. That is accepted, and one more reason to let nothing from elsewhere through.

A link that is unknown, private or no longer public always answers 404, so it doesn't give away that something exists. Publishing again brings the old link back.

How to write such pages is described in [proposal-page-authoring.md](proposal-page-authoring.md) and [artifact-authoring.md](artifact-authoring.md).

## Claude sessions

The user starts Claude Code, in the desktop app or a terminal, or Adjutant starts it (below), and the plugin's hooks (`hooks/hooks.json`) tell Adjutant about it: when the session starts, at every prompt, when it stops, when it waits for the user and when it ends. `claude-session-service.ts` keeps them, and the web app and the iPhone app list them under Sessions.

**The hooks must never get in the way.** They give up after a second or two and stay silent when Adjutant doesn't answer, so Claude Code works the same with Adjutant switched off. `ADJUTANT_URL` points them, and the MCP connection, at another Adjutant, such as the sandbox.

**A session's hooks and its MCP connection are one agent.** Both send the process id of Claude Code: the hooks as `$PPID`, the connection as `X-Claude-Pid` (its `headersHelper` runs as a child of Claude Code too). The server joins them by that id. The pid comes from the operating system, so a model can't choose it; and only programs on this computer can reach `/hooks/` without a key. A session's name is made up from its folder and the id of its conversation, so it stays the same when the session is resumed or cleared. `ADJUTANT_AGENT_ID` gives it a fixed name instead.

**How a message gets in.** Messages for an agent wait in the database as pending.

- A busy session gets them when it next stops: the Stop hook answers `{"decision":"block","reason":…}`, and Claude carries on with them.
- An idle session is woken by a second Stop hook with `asyncRewake`. It keeps a request open to `/hooks/claude/wait` and exits with code 2 when a message comes, which wakes Claude with the text. It ends with the session, when a newer one takes its place, or when the session gets busy, so there is never more than one per session.

The text always says that it comes from Adjutant and not from the user, so that a message can't pass for the user's permission. Channel posts and the like are handed over the same way but are only kept in memory: they are lost when Adjutant restarts.

**Opening a session in the Claude app.** Claude Code documents no link that opens a session in the desktop app. While Remote Control is on for a session, Adjutant links to it on claude.ai instead.

Schedules (`create_schedule`) send their agent a message when they fire.

### Permission prompts and questions

When a session is about to ask the user for permission to use a tool, Claude Code runs the plugin's `PermissionRequest` hook, `hooks/ask.sh`. Questions with options (the `AskUserQuestion` tool) go through the same step, so they come this way too. The hook hands the prompt to `session-prompt-service.ts`, waits for the answer and prints it as its decision. The apps show what waits, and the phone gets a push.

**Claude Code's own dialog stays.** It is on screen while the hook runs, in the terminal and, with Remote Control, in the Claude app, and whichever answers first decides. This was checked with Claude Code 2.1.329: the hook's answer closes the dialog, and an answer in the dialog lets the session go on while the hook still waits. So the hook may wait as long as it likes (its `timeout` is a day), and nobody at the Mac is kept waiting by it. A `PreToolUse` hook would block the dialog instead, which is why questions don't use one.

**A prompt answered elsewhere has to leave Adjutant.** Claude Code doesn't tell the hook. The session's next reports do: `PostToolUse` or `PostToolUseFailure` of the same call (recognized by a hash of its input) means it was answered elsewhere, and `Stop`, `UserPromptSubmit` or `SessionEnd` mean the session went on without it. When the user says no in the dialog, Claude Code stops the hook, which withdraws the prompt as it goes. A prompt whose hook stopped asking for its answer for three minutes, or whose session ended, is settled by `sweep()`. One case stays: a command allowed at the Mac that runs for a long time is shown until it ends, and an answer given in Adjutant meanwhile has no effect.

**The push** goes at once for a session that Adjutant started (`ADJUTANT_AGENT_ID` is set), where nobody sits at the terminal. For other sessions it waits ten seconds and is dropped if the prompt was answered by then.

**Secrets.** The tool's full input is not kept: a command can hold a password or a token. The prompt keeps a short summary with what looks like a secret blanked out (`session-prompt-text.ts`), a hash to recognize the call, the questions of a question, and Claude Code's "always" suggestions until the prompt is settled.

**"Always allow"** offers the entries of `permission_suggestions` that Claude Code sends with the request, and returns the chosen one as `updatedPermissions`. A mode switch is offered only when Claude Code suggests one. `ExitPlanMode` needs more than an allow, so it is left to Claude Code.

| | |
|---|---|
| `POST /hooks/claude/prompt` | the hook input as it is, with the query parameters of `/hooks/claude`. `{"id"}` when Adjutant takes the prompt, 204 when not |
| `POST /hooks/claude/prompt/:id/wait` | 200 with the JSON for the hook to print, 204 to ask again, 410 when settled elsewhere |
| `POST /hooks/claude/prompt/:id/withdraw` | the hook was stopped before an answer came |
| `GET /api/prompts` | the prompts that wait, oldest first: `SessionPrompt[]` |
| `GET /api/prompts/:id` | one prompt, also once settled |
| `POST /api/prompts/:id/answer` | `{choice:"allow"}`, `{choice:"deny", message?}`, `{choice:"always", index}` or, for a question, `{choice:"answer", answers:{"<question>": "<label>" \| ["<label>", …] \| "<own text>"}}`. 409 when it was settled already, 400 when the answer doesn't fit |
| WebSocket `session_prompt` | `sessionPrompt`: a prompt that came, was answered or was settled. Show it while `status` is `pending` |

A `SessionPrompt` has `id`, `sessionId`, `agentId`, `projectId`, `projectName`, `kind` (`permission` or `question`), `toolName`, `toolLabel`, `summary`, `description`, `questions` (each with `question`, `header`, `options` of `label` and `description`, and `multiSelect`), `always` (each with `index` and `label`), `permissionMode`, `startedByAdjutant`, `status` (`pending`, `answered` or `resolved`), `outcome` (how it was settled, in words), `createdAt` and `resolvedAt`. The push carries `type: "session_prompt"`, `promptId`, `sessionId`, `agentId`, `projectId`, `kind` and `screen: "sessions"`, in category `SESSION_PROMPT` for a permission prompt, where the iPhone app offers Allow (only once the phone is unlocked) and Deny on the notification, and `SESSION_QUESTION` for a question, which opens the app.

### Sessions Adjutant starts, and personas

**Starting.** `session-launcher.ts` runs `claude --remote-control <name> --name <name> --permission-mode <mode>` in the project's folder, in a tmux session on a tmux server of Adjutant's own (`tmux -L adjutant`), so that it never touches the user's tmux sessions. Nothing is typed into the window and nothing is read from it: the session reports through the hooks like any other, gets its messages that way, and opens in the Claude app through Remote Control. The folder comes from the database by `projectId`, every program runs with an array of arguments and no shell, and the persona's prompt goes in a file (`--append-system-prompt-file`, in `~/.adjutant/launches/`). The session is told `ADJUTANT_AGENT_ID` (its name) and `ADJUTANT_LAUNCH_ID`, which its hooks pass on. Of Adjutant's own environment it gets only what a shell has (home, user, language, PATH), so the server's keys stay with the server, and an API key can't make Claude Code leave the user's account, which Remote Control needs. In the tests and the sandbox, stand-ins for `claude` and `tmux` (`backend/tests/fixtures/stub-bin`) run instead. Modes: `ask` is Claude Code's `default`, `auto` is `auto`, `bypass` is `bypassPermissions`. A new conversation gets `--session-id`, "continue" passes `--resume` with the persona's newest conversation in that project (`claude_launch_sessions`, migration 044).

**When it doesn't report.** `claude auth status` is asked first, and a logged-out CLI is refused. After starting, the launcher waits up to 30 seconds for the session's SessionStart. One that doesn't come means Claude Code waits at a question it asks only once (turning on Remote Control, trusting the folder, accepting bypass mode, logging in). Only then is the window read, to tell which, and the session is ended with a message that says what to run once in a terminal.

**Stopping** ends the tmux session, which hangs up on Claude Code, and makes sure the process is gone. Only sessions with a launch can be stopped from Adjutant.

**A session's persona is the persona of its name.** Messages, memories and the chat go by an agent's name, and a persona has one, its callsign (`callsign_personas`; a persona the user made gets one from its name the first time it is used). A session that goes by that name is the persona, so messages to the persona reach whichever session has it now and its chat continues across sessions. A session Adjutant starts with a persona has that name from the start and keeps it. A session the user started is renamed when it is given a persona, and `persona_holders` keeps its own name, so that its resumed or cleared conversation gets the persona again and it gets its name back when the persona is taken away. A persona belongs to one open session at a time.

**What a persona's session is told** comes from the plugin's second SessionStart hook (`hooks/persona.sh`, for startup, resume, clear and compact). It asks `POST /hooks/persona` and prints the persona's prompt, its memories (the learnings it stored, and the user's corrections) and its latest chat as `additionalContext`, kept under Claude Code's 10,000 characters. A session Adjutant started with the persona has the prompt in its system prompt already, which survives compaction, so it gets only the memories and chat. A persona given to a running session is told at its next stop, as a note.

| Endpoint | |
|---|---|
| `GET /api/sessions/start-options` | `{ claude: { ready, problem }, personas: [{ id, name, description, agentId, sessionId, lastConversations: [{ projectId, sessionId, at }] }] }` |
| `POST /api/sessions/start` | `{ projectId, personaId?, permissionMode: "ask" \| "auto" \| "bypass", resume? }`. Answers when the session reported: 201 `{ session, resumed }`. Errors carry a `code` (`logged_out`, `remote_control_prompt`, `folder_trust`, `bypass_prompt`, `exited`, `no_report`, `busy`, `claude_missing`, `tmux_missing`, `not_found`) and a message for the user. |
| `POST /api/sessions/:id/stop` | 200 `{ session }`; 409 `not_started_here` for a session Adjutant didn't start |
| `PUT /api/sessions/:id/persona` | `{ personaId }`, or `null` to take it away. 409 when another open session has the persona, or the session was started as its persona. |

Every session (`GET /api/sessions` and the WebSocket message `claude_session`) also has `persona` (`{ id, name }` or null), `startedByAdjutant` and `permissionMode` (`ask`, `auto`, `bypass`, or null when Adjutant didn't start it). These routes are behind the same checks as the rest of the API: this computer, or another device with a valid access key.

## The database

The server applies the files in `backend/src/services/migrations/` when it starts, in the order of their names and each only once. A file that has been on `main` may already have run, so add a new one instead of changing it.

## The iOS app

- `ios/Adjutant` has the screens. `Package.swift` picks up every file there by itself, so don't add them to the Xcode project. The exceptions are `AdjutantApp.swift` and `AppDelegate.swift`.
- `ios/AdjutantKit` has the models, the API client and what else works without a screen. Its tests run with `swift test`, without a simulator.
- `ios/AdjutantTests` has the tests for the app. These do have to be added to the Xcode project, or they never run.
- iOS only allows unencrypted connections to the same machine. Any other server needs HTTPS.

## The copy that runs on the Mac

launchd keeps the backend (port 4201, with the published pages on 4202 and the gate on 4203), the web app (port 4200) and the public link running, straight from the main checkout. [scripts/supervisor/README.md](../scripts/supervisor/README.md) explains the setup.

Starting a second copy next to it has broken it before: the second web server found its port taken, moved to the backend's port, and every request to `localhost:4201` got a web page instead of an answer. `npm run sandbox` is safe because it has its own ports, its own data and no access to the rest.
