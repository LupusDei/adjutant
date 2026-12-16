# How Adjutant keeps running on the Mac

launchd, the part of macOS that looks after background services, starts Adjutant at login and starts it again after a crash. Four jobs do that:

| Job | What it runs |
|---|---|
| `com.adjutant.backend` | the API on port 4201 |
| `com.adjutant.frontend` | the web app on port 4200 |
| `com.adjutant.ngrok` | the public address of published pages, which has only those (port 4202). It is there if `NGROK_DOMAIN` is set in `backend/.env`. |
| `com.adjutant.server-heal` | a check every two minutes that restarts whichever of the three doesn't answer |

Each writes to `/tmp/<job>.log`.

**Don't start a second copy next to it**, with `npm run dev` or otherwise. Both would work on the same database and want the same ports. To try something out, use `npm run sandbox`.

## Everyday use

```bash
launchctl list | grep com.adjutant                            # is it running?
curl -s http://localhost:4201/health                          # does the API answer?
launchctl kickstart -k gui/$(id -u)/com.adjutant.backend      # restart the API
```

A restart disconnects every agent for a moment. The web app doesn't need one: it picks up changed files in the main checkout by itself.

## Setting it up

```bash
./scripts/install-server-supervisors.sh               # install and start
./scripts/install-server-supervisors.sh --files-only  # write the files, but change nothing that runs
./scripts/install-server-supervisors.sh --uninstall   # stop and remove the jobs
```

The scripts in this folder are copied to `~/.adjutant/`, and the jobs are written to `~/Library/LaunchAgents/`. Change the files here and install again, rather than editing the copies.

## Why it is the way it is

- **The backend doesn't reload when a file changes.** Reloading made it crash, and launchd didn't notice, because the process that watches the files lived on. It was then down for up to two minutes each time. (adj-yi6do)
- **Every job uses the Node version in `.nvmrc`.** Packages with compiled parts only work with the version they were installed with. If they don't fit any more, the backend rebuilds them when it starts. (adj-juy35)
- **The check asks three times before it restarts anything.** It used to ask once, and a Mac that was busy or had just woken up didn't answer in time. That caused hundreds of restarts in a month, each of which disconnected every agent.
- **The check asks `localhost`, and reads the answer.** Another program once held port 4201, but only under the IPv6 address that `localhost` means first. The check asked `127.0.0.1` and saw nothing wrong, while no agent could connect. (adj-z9dqs)
