# Host runbooks

How the owner installs, updates and operates GameWarden on the game host, moves the friends' Palworld world into it,
proves the reboot behaviour and records the MVP walk-through. Written in M5-05 against the repository as merged on
2026-12-18; no step here has been run on the host yet, so each runbook says what to check before and after it.

| Runbook | Use it to |
| --- | --- |
| [install.md](install.md) | Set the host up, install the prod and dev stacks, first-run setup, a read token for the agent, `gw doctor`, uninstall |
| [update.md](update.md) | Update Core, take a manual backup before an image update, go back a Core version, restore a world archive |
| [move-world.md](move-world.md) | Move the standalone Palworld server's world into a GameWarden server |
| [reboot-test.md](reboot-test.md) | Prove REQ-LC-009 with one real reboot |
| [mvp-walkthrough.md](mvp-walkthrough.md) | Tick every MVP requirement and record the measurements |
| [agent-access.md](agent-access.md) | Connect an agent over MCP so it can watch each step |

Order for the cutover (the milestone's [Done when](../plans/m5-palworld-production/plan.md)): install, move the world,
reboot test, then the walk-through. Update and the restore steps are used whenever they are needed.

## How to read the runbooks

- **Check** blocks say what must be true before the next step. Do not go on when a check does not pass: the block
  names the way back.
- `[A]` marks an assumption that nobody has checked on this host. A step that depends on one starts with the command
  that shows whether it holds. When it does not hold, stop and tell the agent; do not improvise.
- Commands that change something use `sudo docker`; commands that only read use `docker`. If your user is not in the
  `docker` group, add `sudo` to those too.
- `NAME` is the server name you give in the panel (3 to 32 lowercase letters, digits and hyphens), for example
  `palworld-main`. Set it once per shell: `NAME=palworld-main`. It is the instance id.
- Passwords and tokens never go into a chat, a ticket or the agent's session. The agent only reads over MCP, and Core
  redacts what it returns.

## Rules for every runbook

- Stop and start game servers from the panel, never with `docker stop` or `docker rm` on a `gw-main-*` container. Core
  holds a desired state for each server; a container stopped behind its back counts as a crash and is started again.
- Never `docker compose down -v`, `docker volume prune`, `docker system prune` or `--remove-orphans`. A destructive
  step in these runbooks has a check before it and a way back after it; none of them needs these commands.
- The Docker group is as powerful as root. Core's container mounts the Docker socket by design.

## Where things are

| What | Name or path |
| --- | --- |
| Prod stack | `/opt/gamewarden/compose.yaml`, `.env`, `data/`; project `gamewarden`; container `gamewarden-core`; Core id `main`; panel, API and MCP on port 8380 |
| Dev stack | `/opt/gamewarden-dev/…`; project `gamewarden-dev`; container `gamewarden-dev-core`; Core id `dev`; port 8381; image `core:edge` |
| A game server's container | `gw-<core id>-<NAME>`, for example `gw-main-palworld-main` |
| A game server's volumes | `gw-<core id>-<NAME>-server` (game files) and `gw-<core id>-<NAME>-data` (saves and config) |
| Labels on everything Core makes | `io.github.vinh466.gamewarden.core=<core id>` and `io.github.vinh466.gamewarden.instance=<NAME>` |
| Palworld game port | 8211/udp on the host. 8212 (REST) and 25575 (RCON) are never published |
| Core's database and its snapshots | `/opt/gamewarden/data/core.db`, `/opt/gamewarden/data/backups/core/pre-<version>-<UTC>.db` (owner `1000:1000`, mode 700: use `sudo`) |
| Docker stop-timeout drop-in | `/etc/systemd/system/docker.service.d/gw-timeout.conf` |
| Standalone Palworld helpers (until the move) | `/usr/local/bin/gw-palworld`, `/etc/gw-palworld.env`, `/etc/systemd/system/gw-palworld-{update,restart,backup}.{service,timer}` |

Sources: [configuration](../architecture/configuration.md#host-layout), `deploy/README.md`,
`apps/core/src/infra/docker/runtime.ts` (names and labels), `images/palworld/README.md`.

## What the owner gets, and what changes after M5-06

Core's adapter for Palworld has no `commands` until M5-06 (it needs the `0.2.0` image, which carries `gw-update-check`,
`gw-players` and `gw-announce`). Until then:

- **Daily restart.** Core creates the `restart` schedule for the server **disabled**, 05:00 in `GW_TIME_ZONE`
  (`Asia/Ho_Chi_Minh` in the example `.env`). Switching it on in the Schedules tab restarts the server **without a
  countdown**: players are cut off when it stops. The standalone host's 05:00 restart timer, which announced a
  countdown, is gone after the move. Until M5-06 the owner either restarts by hand at a quiet time or enables the
  schedule knowing that.
- **Update check.** Core creates no `update-check` schedule, because the adapter has no `updateCheck` command. The game
  still updates on every start (`UPDATE_ON_START=1`), so any restart picks up a new build. Nothing detects a new build
  by itself, and the Done-when line "an update check ran by itself" cannot pass before M5-06.
- **After M5-06**, once Core runs that adapter and the server runs the `0.2.0` image ([update.md](update.md#after-m5-06)):
  the `update-check` schedule appears at the next Core start, enabled, every 60 minutes; a new build makes Core queue one
  announced restart. The `restart` row already exists, so it stays disabled until the owner switches it on; enabled, it
  counts down 10, 5 and 1 minute in game when players are online.
- **Backups.** The automatic backup of the data volume (REQ-BK-002) is `NEXT`. Take the manual backups in
  [update.md](update.md#manual-backup-of-the-world) and, optionally, keep the host's daily backup delivery
  ([move-world.md](move-world.md#keep-the-daily-backup-delivery-optional)).

Sources: `apps/core/src/app/scheduler.ts` (`ensureDefaultSchedules`), `adapters/palworld/adapter.json`,
[M5-06](../plans/m5-palworld-production/packets/M5-06-adapters-0-2-0.md), [lifecycle §7](../architecture/lifecycle.md).

## Watching with the agent

Create the read token in [install.md](install.md#6-a-read-token-for-the-agent) and connect the agent as
[agent-access.md](agent-access.md) says. While you work, the agent can read instances, jobs (`get_job` has the log),
activity, console lines, the reconcile state and the doctor. It cannot start, stop or change anything. Every call it
makes shows in the Activity feed as `mcp.call`.
