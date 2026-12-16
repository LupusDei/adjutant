# Adjutant

Adjutant is a dashboard for working with coding agents: chat, tasks, questions, proposals and the pages they make, on the web and on the phone. Agents connect over MCP.

This file is for changing Adjutant itself. What an agent has to know to *use* Adjutant comes from the server when it connects. Those texts are in `backend/src/data/instructions/`.

## Where things are

| Folder | What it has |
|---|---|
| `backend/` | API, MCP server, WebSocket and SQLite, on Express |
| `frontend/` | the web app, in React |
| `ios/` | the iPhone app, in SwiftUI |
| `cli/`, `bin/` | the `adjutant` command |
| `skills/`, `.claude-plugin/`, `.mcp.json` | the Claude Code plugin |
| `specs/` | how older features were planned; kept as history, and the acceptance tests read them |

[docs/architecture.md](docs/architecture.md) explains how the parts work together and which rules hold across them. Read it before a change that goes beyond one file, and read "Pages written by agents" before you touch proposals or artifacts.

Ids such as `adj-164` in comments and commits come from an old issue tracker that is gone. `git log --grep=adj-164` finds what was done.

## The real Adjutant runs on this Mac

It serves the user's own agents, straight from the main checkout, with their data in `~/.adjutant/`. So:

- **Never start the backend or the web app by hand.** A backend that you start opens the user's database and changes it. Use the sandbox.
- **Work in a git worktree, not in the main checkout,** where every file you save in `frontend/` is live at once:

  ```bash
  git worktree add worktrees/my-change -b my-change origin/main
  cd worktrees/my-change && scripts/provision-worktree.sh .
  ```

  The script links `node_modules` from the main checkout, so don't run `npm install` there. It would change the packages of the running copy.

## Trying out a change

`npm run sandbox` starts a second Adjutant on http://localhost:4310, with sample data and two pretend agents. It can't reach the real one, picks up your edits by itself, and prints the command that opens the iOS app on it. Delete `.sandbox/` to start over.

If your change can be seen, look at it there, in the browser or the simulator, before you call it done.

## Conventions

- Logic belongs in `backend/src/services/`, where the REST routes and the MCP tools share it. Routes check their input with Zod.
- Identify a project by its `projectId` and an agent by its MCP session, never by a name or by what the model passes to a tool.
- To change the database, add a file to `backend/src/services/migrations/`. Never edit one that is already on `main`.
- For a new live update, extend the `WsServerMessage` type instead of casting.
- Use `any` or `as` only with a comment that says why it is safe.
- The web app looks like an old green terminal. Use the variables in `frontend/src/styles/globals.css` rather than fixed colors.
- Write for someone who doesn't know the history: plain words, and the reason rather than the mechanics.

## Tests

- Start with the test that fails, and for a bug with the one that shows it.
- They are in `backend/tests/unit/`, `backend/tests/integration/` and `frontend/tests/unit/`, named after the module. To run one: `cd backend && npx vitest run tests/unit/task-service.test.ts`
- Use a real in-memory database, and real output of other programs as test data. Made-up data only proves that the code matches your guess.
- For iOS, `cd ios/AdjutantKit && swift test` needs no simulator. A new file in `ios/AdjutantTests` has to be added to the Xcode project, or it never runs.
- What the web app may cost in time and memory is in `frontend/perf-budgets.md`.

## Finishing

1. Run `npm run build` and `npm test`. `./scripts/verify-before-push.sh` is the quicker check, with only the tests that your change affects.
2. Commit and push. What is only on this Mac is easily lost.
3. The running copy doesn't follow GitHub by itself. Once the change is on `main`, it needs `git pull --ff-only` in the main checkout and, if the backend changed, `launchctl kickstart -k gui/$(id -u)/com.adjutant.backend`. That runs new migrations on the user's data and disconnects every agent for a moment, so ask the user first.

For an iOS release, raise `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in the Xcode project, in the last commit you push to `main`. GitHub then builds the app and sends it to TestFlight.
