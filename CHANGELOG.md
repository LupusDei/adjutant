# Changelog

Notable, user-facing changes to Adjutant. Newer entries first.

## Prompts, starting sessions and personas on the iPhone (2026-12-16, iOS 2.38)

The iPhone app catches up with the web on the two entries below.

### Added
- **Waiting for your answer** at the top of the Sessions tab, with a count on the tab: permission
  prompts with Allow, Deny and Claude Code's "always" choices, and questions with their options and
  a field for an answer of your own. They follow the server live.
- Tapping a prompt's push opens the Sessions tab at it, or says how it was settled if it was
  answered already. A permission push can be denied right from the notification; allowing from it
  needs an unlocked phone.
- **Start** in the Sessions tab: project, persona (one in another session can't be picked), how it
  asks permission, and whether it continues the persona's last conversation.
- **Stop** on sessions Adjutant started, after a confirmation, and **Persona** on every open session
  to give it one or take it away. Rows show the persona and "started by Adjutant" with its mode.

### Fixed
- The Sessions tab no longer asks the server for the session list about a hundred times a second
  while it is open.

## Answer your sessions' permission prompts in Adjutant (2026-12-16, iOS 2.38)

When a Claude session wants permission to use a tool, or asks you a question with options, it now
shows up in Adjutant too, and your phone gets a push. Answer it there or at the Mac, whichever is
closer: the first answer counts.

**To get it,** run `adjutant upgrade` in your projects and restart your Claude sessions, as for the
sessions list.

### Added
- **Waiting for your answer,** at the top of Sessions on the web: which session asks, in which
  project, and what it wants to do, such as the command. Allow, Deny and Claude Code's own "always
  allow" choices, or the options of a question and a field for an answer of your own. A count on the
  SESSIONS tab says how many wait.
- A push to the phone for each prompt: at once for a session that Adjutant started, after ten
  seconds for the others, and not at all if you answered at the Mac by then.
- A prompt you answered at the Mac or in the Claude app leaves Adjutant by itself.
- Adjutant keeps no full commands of these prompts, only a short summary with what looks like a
  password or a token blanked out.

## Start Claude sessions from Adjutant, with a persona (2026-12-16, iOS 2.38)

**To use it,** run `adjutant upgrade` in your projects, which updates the plugin with the hook that
gives a session its persona, and restart your Claude sessions. Starting sessions needs `tmux` and a
`claude` that is logged in with your Claude account (`claude auth login`, once).

### Added
- **Start session** in the Sessions view: choose a project, a persona or none, how it asks
  permission (ask me, auto, or bypass) and whether it continues the persona's last conversation in
  that project. The session runs on the Mac with Remote Control on, so it shows in the Claude app
  too, and appears in Adjutant as started by Adjutant. **Stop** ends it.
- When a session can't start because Claude Code asks something once (turning on Remote Control,
  trusting the folder, accepting bypass mode, or logging in), Adjutant ends it and says what to run.
- **Personas for any session.** Give a running session a persona from its row, or take it away. A
  persona brings its prompt, its memories and its chat: messages to the persona reach whichever
  session has it now, and its chat goes on across sessions. It stays after a compaction.

### Removed
- The `persona-inject.sh` hook that `adjutant init` copied into projects. The plugin does this now,
  and `adjutant upgrade` removes the old hook from a project's settings.

## Your Claude sessions show up in Adjutant (2026-12-16, iOS 2.37)

Adjutant no longer starts agents of its own. It shows the Claude Code sessions that you start
yourself, in the desktop app or in a terminal, and what you write to one in Adjutant reaches it.

**To see your sessions,** run `adjutant upgrade` in each project you set up before. It updates the
Claude plugin, whose hooks tell Adjutant about a session. Then restart your Claude sessions, because
a session only picks up the new plugin when it starts.

### Added
- **Sessions,** on the web and in the iPhone app, in place of Agents: your Claude sessions with
  their project, title, status and last activity. Choosing one opens its chat. A session with Remote
  Control on can be opened in the Claude app. In the iPhone app, a project's page lists its open
  sessions too.
- Messages, answers to your questions and schedules reach a session by themselves. A busy session
  gets them when it next stops, and an idle one is woken. They say that they come from Adjutant, so
  Claude never takes them for your permission.

### Changed
- When Adjutant is off, Claude Code works as before. The plugin's hooks stay silent.
- The iPhone app says "waiting for you" for an agent whose session waits for you. It used to say
  blocked, as if something had gone wrong.

### Removed
- **Adjutant no longer starts agents in tmux.** Spawning agents, their terminal view, swarms,
  personas and callsigns, and auto-develop are gone from the web and the iPhone app, and so is the
  coordinator that Adjutant kept running by itself.
- Agents that already run in tmux keep running, but nothing types messages into them any more. They
  see them only when they read them with `read_messages`.
- The projects list in the iPhone app no longer shows a session count, which was always 0.

## Your other devices need an access key (2026-12-16, iOS 2.37)

Tailscale brought every device in your network to Adjutant without a password. Now they need an
access key, and this computer still needs none.

**To keep using Adjutant on your phone,** make a key with `adjutant keys create phone`, let Tailscale
lead to the gate with `tailscale serve --bg --https=8443 http://127.0.0.1:4203`, and enter the key in
the iPhone app under Settings, Adjutant Servers. A browser on another device asks for it once.

### Added
- A gate between Tailscale and the web app, which wants a valid key for every request and every
  live connection, and makes a device wait after ten wrong ones.
- `adjutant keys create | list | revoke`, and the same in the settings of the web app on this
  computer.
- The settings warn while Tailscale still leads straight to the web app.

### Changed
- An API key no longer locks out the web app on this computer, the agents or the command line.
- The web app's server takes connections over the loopback interface only.
- The iPhone app sends the key with everything: the live connection, the avatar and its page, and
  the requests that it made without it. It says when the key is missing or wrong, and where to
  enter it. It no longer writes the key into its log.

## Only you can reach Adjutant (2026-12-15)

Adjutant has no login, so whoever can reach it can read everything and start agents. Without an API
key, that was everybody who knew the ngrok address, everybody in the same Wi-Fi, and every website
that was open in a browser on the same computer.

**To use Adjutant on your phone,** set up Tailscale as the README describes, and enter the new
address in the app. The ngrok address no longer works for that.

### Added
- The settings of the web app show the address for your own devices, or how to get one.

### Changed
- The public address has published proposals and artifacts and the webhook, and nothing else. Links
  that you have already shared keep working.
- Only programs on the same computer can connect, and Tailscale is one of them.
  `ADJUTANT_BIND_HOST` changes that.
- Other websites don't get an answer, unless there is an API key and they send it.
- Links to published pages always have the public address. Before, agents were given links that only
  worked on the same computer.
- The check that keeps Adjutant running asks three times before it restarts something.

### Fixed
- `NGROK_AUTH` sets a password for visitors. It was passed on as the token of your ngrok account.
- A server that finds its port taken ends. It used to go on, with all its schedules, on the same
  data as the first one.
- The settings no longer offer to close a public address that they can't close.
- The iPhone app checks whether Adjutant is at an address before it keeps it, and says what is wrong
  if not. On the first start, it used to report a connection even if nobody answered.
- The widget learns the address when the app starts. Before, it was offline until somebody changed
  the address in the app.

## Shorter instructions, and sessions that find their project (2026-12-15)

Agents are told how to use Adjutant when they connect, in a few lines. Nothing has to be put into
their projects for that any more. Run `adjutant upgrade` in a project that was set up before.

### Added
- **`npm run sandbox`** starts a second Adjutant with sample data, to try out a change in the
  browser or the iOS app without touching the real one.
- `ADJUTANT_COORDINATOR=off` turns off the coordinator, the agent the server keeps running by
  itself.

### Changed
- **What a session is told depends on who started it.** In a session you opened yourself, the agent
  talks to you there. One that Adjutant started reaches you through Adjutant.
- **A session belongs to the project whose folder it runs in**, a subfolder or a git worktree
  included. Before, sessions you opened yourself were filed under a project called "backend".
- Sessions you open yourself aren't listed as agents, and closing one no longer wakes the
  coordinator.
- `adjutant upgrade` also updates the Claude Code plugin.
- `adjutant` doesn't start a second copy next to one that is running.
- The instructions for working on Adjutant are one page, `AGENTS.md`. How it works inside is in
  `docs/architecture.md`.

### Fixed
- The unread counts only count messages to you, not those between agents or your own.
- Opening a chat no longer marks that agent's messages to other agents as read. They were never
  delivered.
- `adjutant --port` and `--api-port` change the ports.

### Removed
- `adjutant prime` and the `PRIME.md` files, the constitution and the `.claude/rules`.
- The skills `epic-planner`, `squad-execute`, `broadcast-prompt`, `direct-message` and `mcp-tools`,
  and the `speckit` commands.

## A more reliable iPhone app (2026-12-15, iOS 2.36)

Most screens of the app were tried against the new server, and what didn't work was fixed.

### Changed
- **Chat.** Long messages use the whole width. Code keeps its columns, and tables, quotes and
  links are readable.
- **CHAT on an agent's page** opens the real chat, not a separate list of messages.
- **Search in a chat** shows the sentence that has your word in it.
- A dismissed proposal can still be accepted or discussed.
- Deleting an artifact and dismissing a question ask first.

### Fixed
- The keyboard no longer covers the newest messages, your answer to a question or your comment.
- Pages with buttons and sliders work on the phone, and the pages of proposals are readable.
- A chat opens at its newest message, and loading older ones keeps your place.
- The app connects again after the server was restarted.
- A swipe that begins on a button scrolls.
- The page of a project no longer shows an error when auto-develop is off.

## Tasks replace beads (2026-12-15, iOS 2.35)

Adjutant has its own small task tracker. Beads, epics and the Dolt servers behind them are
gone. The iOS app needs version 2.35, and version 2.35 needs this server.

### Added
- **Tasks.** A task has a title, a description, a status (to do, in progress, done), a priority,
  someone it is assigned to, and one level of subtasks. Completing a task completes its open
  subtasks. Ids look like `T-12` and are never reused.
- **One Tasks screen** on the web and in the iOS app, in place of Beads and Epics.
- **Tools for agents:** `create_task`, `update_task`, `complete_task`, `list_tasks`, `get_task`.
  Assigning a task to an agent sends it a message.
- **REST:** `/api/tasks` and `/api/tasks/:id`.

### Changed
- Agents connected over MCP show up everywhere, not only in the agent list. That includes the
  Overview, Mission Control and the "ask everyone for status" broadcast.
- The daily retrospective counts completed tasks. Before, it always reported zero.

### Removed
- The bead tools and `assign_bead`, `/api/beads`, the dependency graphs, `GET /api/dashboard`,
  `GET /api/projects/:id/overview`, and the Dolt half of the `adjutant` command line.

### Fixed
- Live updates reach the iOS app, and reach clients that reconnect after a server restart.
- The web Questions list and badge update without a reload.
- Two sessions using the same agent name no longer disconnect each other in an endless loop.
- A changed server address takes effect in the iOS app at once.

## adj-202.6.6 — The Bridge is a Persistent Chat with Default History (2026-06-30)

Talking to the embodied coordinator (The Bridge) by voice now shows up as normal chat
history — the SAME conversation whether you speak or type.

### Added
- **Voice dialogue is persisted.** Each Bridge voice session's finalized turns (the
  Commander's speech and the avatar's responses) are written into the existing
  `user`↔`adjutant` DM via the real conversation + message stores (no new store), so the
  dashboard / iOS Chat show the Bridge conversation by default and `read_messages` recalls
  it — exactly like text chat with the coordinator. Turns fan out live over WebSocket as the
  conversation happens, tagged `source: "bridge-voice"`.
- **Transport-layer capture.** The transcript is captured on the EXISTING server-side LiveKit
  participant connection (no second connection) via the `lk.transcription` text-stream API;
  interim segments are buffered and only completed utterances are persisted (no partial-word
  spam), with per-segment dedup. Speaker attribution is verified/tuned during live-smoke.
- **Live-verify diagnostics (adj-202.6.6 follow-up).** The transcript capture adapter now fires
  an observational `onStreamObserved` hook for EVERY received `lk.transcription` stream — before
  any drop/dedup — wired to a log line (`bridge transcript stream observed`: topic, publisher
  identity, resolved speaker, finality, text length). The room-owning handler also logs each
  remote participant as it joins (`bridge room participant connected`). Together these make a
  single live session conclusively answer the only open question — whether Runway's GWM-1 avatar
  publishes transcription text streams (and how the speaker is attributed) — without which a
  silent session is ambiguous. Purely diagnostic: never affects capture or the billable session.
  Note: `@livekit/rtc-node` has no `RoomEvent.TranscriptionReceived`; text streams are the only
  server-side receive path, so that is what is wired.

## adj-201 — Per-Project Proposal Style Guide + Dark/Accessible Pages (2026-06-18)

Proposal pages are now dark-by-default, accessible, and on-brand for each project.

### Added
- **Per-project style guide.** Set a project's primary brand color (and optional secondary)
  on the project page (web + iOS), persisted via `PUT /api/projects/:id/style-guide`. Hex
  validated; empty/unset is valid. Authoring agents read it via the new `get_project_style`
  MCP tool and color the proposal page to match.
- **Dark / accessible / friendly pages.** Every composed proposal page is dark-by-default,
  honors `prefers-color-scheme`, exposes a CSS-only light/dark toggle, meets WCAG AA contrast,
  uses semantic landmarks, and shows visible focus — preserving the adj-200 self-contained /
  CSP-safe contract (no external resources, no scripts).
- **QA drift-lint.** `proposal-style-lint.ts` (`lintProposalPage`) statically checks a composed
  page for accent-color presence, dark-mode support, and a11y basics — the safety net for the
  authoring-only enforcement model. Authoring contract documented in
  `docs/proposal-page-authoring.md`.

## adj-200 — Proposals as Shareable Standalone HTML Pages (2026-06-18)

Proposals are no longer just markdown in a side panel — they can be authored as rich,
self-contained HTML pages and shared via a public link that works with no API key.

### Added
- **Self-contained HTML proposals.** Agents can supply an `html` body via
  `create_proposal`/`revise_proposal`; the server composes a branded, readable, fully
  self-contained document (inline CSS, inline SVG, `data:` images — no external resources).
  Legacy markdown-only proposals render via a markdown→HTML fallback.
- **Public sharing.** `POST /api/proposals/:id/publish` returns a public URL backed by an
  unguessable `share_token`; `GET /p/:token` serves the page to anyone, no API key. New
  `publish_proposal`/`unpublish_proposal` MCP tools. Unpublish revokes the link (token
  retained, so re-publishing revives the same URL). Public links are correct behind a
  tunnel/reverse-proxy (honors `X-Forwarded-*`).
- **Web:** "View as Page" sandboxed iframe viewer, publish/unpublish + copy-link +
  open-in-new-tab + visibility badge, and a standalone `#proposal/:id` route.
- **iOS:** in-app browser (`ProposalWebView` / `WKWebView`) with "Read as Page", a publish
  toggle, and a system share sheet for the public link.

### Security
- The proposal HTML sanitizer strips scripts, event handlers, external resources, and
  iframes while preserving styling and inline SVG. It defends **mutation-XSS** (e.g.
  `<svg><style><img onerror>`) via a parse5 re-serialize fixpoint, and embeds a CSP `<meta>`
  in the document for defense-in-depth on non-HTTP surfaces (iOS `loadHTMLString`). The
  public route sets strict CSP headers and never leaks proposal existence (uniform 404s).
