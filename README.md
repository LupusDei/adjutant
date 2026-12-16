# Adjutant

**`/ˈajət(ə)nt/`** — *noun, Military.* An officer who assists a commanding officer with administrative duties, relays orders to the field, tracks unit readiness, and ensures every element of the force is accounted for and moving in concert.

---

In the 18th century, no army moved without its adjutant. While generals drew battle plans and captains led charges, the **adjutant** was the nerve center — the officer who knew where every regiment was, who was wounded, who was idle, and what orders hadn't reached the front yet. They kept the war diary. They dispatched riders. They turned chaos into coordination.

**Adjutant** does the same thing for your AI agents.

It is a **command post** for the coding agents you run: a dashboard with the look of an old terminal, in your browser and on your iPhone. You see what each agent is doing, talk to it, hand out tasks, answer its questions and read what it proposes. Agents connect over [MCP](https://modelcontextprotocol.io), and the data stays on your own machine, in a SQLite database.

```
┌───────────────────────────────────────────────────────────┐
│  ADJUTANT                    ◉ 4 agents online   13:42:07 │
├──────────┬────────────────────────────────────────────────┤
│ AGENTS   │  kerrigan  ● working   API contract tests      │
│          │  amon      ● working   storyboard for C4       │
│          │  mengsk    ◐ idle      awaiting orders         │
│          │  raynor    ○ offline                           │
├──────────┼────────────────────────────────────────────────┤
│ TASKS    │  T-74   in progress   API contract tests   3/5 │
│          │  T-81   in progress   Storyboard           8/9 │
│          │  T-82   to do         Shorter prompts          │
├──────────┼────────────────────────────────────────────────┤
│ CHAT     │  kerrigan  The first 25 tests pass.            │
│          │  amon      Found 9 bugs, fixing them now.      │
│          │  you       Roger. Start with the urgent ones.  │
└──────────┴────────────────────────────────────────────────┘
```

**Your agents are the army. You are the general. Adjutant keeps the war room running.**

## What you can do with it

- **Chat** with one agent, or with several in a channel. You can search everything that was ever said, and send pictures.
- **Tasks**: a small tracker that you and your agents share. To do, in progress or done, with priorities, subtasks and whoever is on it.
- **Questions**: what your agents need from you, the most urgent first. Urgent ones are sent to your phone.
- **Proposals and artifacts**: pages your agents write. Publish one and anybody with the link can read it.
- **Overview, agents and timeline**: who is working on what, who is stuck, and what happened while you were away.
- **The Bridge**: talk to Adjutant out loud. It has a face, and needs a [Runway](https://dev.runwayml.com) key.

## Start it

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone https://github.com/LupusDei/adjutant.git
cd adjutant
npm run install:all
npm run dev
```

The dashboard is at http://localhost:4200. To have a look around first, run `npm run sandbox` instead: it starts a copy with sample data on http://localhost:4310.

## Connect your agents

Make the `adjutant` command available, once:

```bash
npm run build:cli && npm link
```

Then connect a project while Adjutant is running:

```bash
cd ~/code/my-project
adjutant init
```

Every Claude Code session you start in that folder from now on shows up in Adjutant, whether you start it in a terminal or in the desktop app. Nothing has to be added to the project's own instructions, because Adjutant tells agents how to use it when they connect.

`adjutant init` adds Adjutant to the project's `.mcp.json`, installs the Claude Code plugin, sets up the hook that gives agents their persona, and registers the project. The other commands:

| Command | What it does |
|---|---|
| `adjutant doctor` | checks that everything is in place |
| `adjutant upgrade` | updates a project that was connected with an older version |
| `adjutant unhook` | removes the plugin from Claude Code |
| `adjutant` | starts Adjutant, like `npm run dev`; `--port` and `--api-port` change the ports, `--no-tunnel` opens no public address |

Other programs that speak MCP can connect to `http://localhost:4201/mcp`. They say who they are with the header `X-Agent-Id` and where they work with `X-Project-Root`.

## On your iPhone

The app needs iOS 26, and Xcode 26 to build it. Open `ios/Adjutant.xcodeproj`, choose your development team and run it. On the first start, the app asks for the address of your server.

[ios/README.md](ios/README.md) has more about the app, and [docs/ios-deployment-setup.md](docs/ios-deployment-setup.md) explains TestFlight and push notifications.

## When you are away from your desk

[Tailscale](https://tailscale.com) connects your devices with each other, wherever they are. Install it on this computer and on your phone, then give Adjutant an address. It leads to a gate that wants an access key:

```bash
tailscale serve --bg --https=8443 http://127.0.0.1:4203
adjutant keys create phone
```

The second command shows a key once. The address, such as `https://my-mac.tail1234.ts.net:8443`, then shows in the settings of the web app, with a QR code for your phone. In the iPhone app, enter both under Settings, Adjutant Servers. A browser asks for the key once and keeps it.

This computer needs no key. `adjutant keys list` and `adjutant keys revoke <id>` show and revoke keys, and so do the settings of the web app on this computer. Don't use `tailscale funnel`, which opens an address to the whole internet.

### Pages for other people

You can publish proposals and artifacts, so that anybody who has the link can open them. That takes a public address. If [ngrok](https://ngrok.com) is installed and set up, `npm run dev` opens one, which leads to the published pages and to nothing else.

## Settings

Adjutant works without any. What can be set is described in [backend/.env.example](backend/.env.example) and [frontend/.env.example](frontend/.env.example): the public address, push notifications, the voice. Copy a file to `.env` next to it and change what you need.

## Working on Adjutant

```
Claude Code, Codex, …  ──MCP──▶  backend  ◀──REST, WebSocket──▶  web app, iPhone app
                                    │
                                  SQLite
```

[AGENTS.md](AGENTS.md) has what you need to change it, whether you are a person or an agent: where things are, how to try out a change, and how to test it. [docs/architecture.md](docs/architecture.md) explains how it works inside.

## License

MIT

## Credits

Adjutant was originally inspired by [Gastown Boy](https://github.com/wsaults/gastown-boy) by Will Saults. While the project has since been completely rewritten and bears little resemblance to the original, the retro terminal aesthetic and the idea of a Pip-Boy-style dashboard for monitoring agents trace back to Will's work. Thank you for the spark.
