---
id: RES-2026-12-07-s4-host-shutdown
title: What happens to game containers when the host shuts down and boots, and what must be set so worlds are saved and servers come back?
status: closed
date: 2026-12-07
sources:
  - spikes/s4/
  - images/fake-game/
  - docs/research/2026-12-07-s1-game-images.md
  - https://github.com/moby/moby/blob/docker-v29.10.1/daemon/daemon.go
  - https://github.com/moby/moby/blob/docker-v29.10.1/daemon/stop.go
  - https://github.com/moby/moby/blob/docker-v29.10.1/daemon/command/daemon.go
  - https://github.com/moby/moby/blob/docker-v29.10.1/daemon/config/config.go
  - https://github.com/docker/docs/blob/main/content/manuals/engine/containers/start-containers-automatically.md
  - https://github.com/docker/docs/blob/main/content/manuals/engine/daemon/live-restore.md
  - https://github.com/docker/docs/blob/main/content/manuals/engine/release-notes/29.md
  - https://github.com/systemd/systemd/blob/v259/man/systemd.scope.xml
  - https://github.com/systemd/systemd/blob/v259/src/shutdown/shutdown.c
  - https://github.com/systemd/systemd/blob/v259/src/core/main.c
---

# What happens to game containers when the host shuts down and boots?

- **Depth:** R3 (time box: 3 hours)
- **Asked for:** [P2 plan](../plans/p2-architecture/plan.md) spike S4; REQ-LC-006, REQ-LC-007, REQ-LC-008, REQ-LC-009,
  REQ-IMG-004.

## Method and limits

Run on 2026-12-07 by one `builder` worker on the owner's dev machine (Ubuntu 26.04 LTS, Docker Engine 29.6.1). The host
was not rebooted and its Docker daemon was not touched: the "host" is a Docker-in-Docker container, `gw-s4-dind`
(`docker:dind`, inner `dockerd` 29.10.1, cgroupfs driver, no systemd inside), with the fake-game image
([images/fake-game/](../../images/fake-game/)) loaded into it. Its PID 1 is a small script that does what systemd does
to `docker.service`: on "host shutdown" it sends `SIGTERM` to `dockerd` only and waits for it to exit; then the
container ends and the kernel kills anything left with `SIGKILL`. "Boot" starts the container again. Scripts and how to
run them: [spikes/s4/](../../spikes/s4/README.md).

Measurements under **Measured** are **measured locally in Docker-in-Docker on the dev machine**, read from
`docker inspect` (`State`, `Config.StopTimeout`), timestamped container logs (`docker logs -t`), the inner `dockerd` log
and the world file on the volume. Not covered by the simulation: systemd's own shutdown steps (scope units, the final
kill of leftover processes), a real reboot, and Valheim itself (its stop was measured in S1).

## Facts

### Measured: daemon stop with running games (check 1, [01-shutdown-timeout.sh](../../spikes/s4/01-shutdown-timeout.sh))

Five fake games, restart policy `no` (so the exit state survives the boot), save times (`FAKE_SAVE_DELAY`) 0, 12, 25,
25 and 8 s; the last two with `--stop-timeout 60` and `--stop-timeout 5`. Four rounds, each on a fresh host.

1. On `SIGTERM`, `dockerd` logged `Processing signal 'terminated'` and sent `SIGTERM` to **all** running containers at
   once: the five `Got SIGTERM` lines fell within 0.1 s (16:03:52.78–.87 UTC). It stops containers in parallel, as
   the source does (`daemon.containers.ApplyAll`, one goroutine per container).
2. **The per-container stop timeout decides, not `shutdown-timeout`.** Same result in the rounds with default flags,
   `--shutdown-timeout=60` and `--shutdown-timeout=5`:

   | Container | Save time | `StopTimeout` | Result | Time from `SIGTERM` | Exit | World |
   | --- | --- | --- | --- | --- | --- | --- |
   | quick | 0 s | not set | saved | 0.1 s | 0 | written |
   | save12 | 12 s | not set | killed, `Container failed to exit within 10s of signal 15 - using the force` | 10.0 s | 137 | none |
   | save25 | 25 s | not set | killed, same log line | 10.0 s | 137 | none |
   | save25-st60 | 25 s | 60 | saved | 25.1 s | 0 | written |
   | save8-st5 | 8 s | 5 | killed, `within 5s` | 5.0 s | 137 | none |

   The host shutdown took 26.3 s (default flags), 27.7 s (`--shutdown-timeout=60`) and 26.5 s
   (`--shutdown-timeout=5`): as long as the slowest container plus about 0.5 s. With `--shutdown-timeout=5` the
   daemon still waited for the 25 s save of the container with `StopTimeout` 60.
3. **`--default-stop-timeout=60`** (daemon flag; `default-stop-timeout` in `daemon.json`): save12 exited 0 after
   12.0 s and save25 after 25.1 s, both with the world written; save8-st5 was still killed at 5 s. The daemon-wide
   default applies to containers without their own `StopTimeout`; a container's own value wins in both directions.
4. The exit is recorded: `State.Status=exited`, `ExitCode` 0 after a save, 137 after the kill, `FinishedAt` the moment
   it ended. The container log keeps the `Got SIGTERM` / `World saved` lines across the boot.

### Measured: what comes back after boot (check 2, [02-restart-policies.sh](../../spikes/s4/02-restart-policies.sh))

Default daemon flags, save time 0 s unless noted, two runs with the same result (shutdown 11.3 s and 10.6 s).

| Container | Before shutdown | After boot | World on the new run |
| --- | --- | --- | --- |
| `no` | running | exited, exit 0 | n/a (saved at shutdown) |
| `on-failure` | running | exited, exit 0 | n/a (saved at shutdown) |
| `always` | running | **running** | `Loading existing world` |
| `unless-stopped` | running | **running** | `Loading existing world` |
| `unless-stopped`, stopped by hand before shutdown | exited 0 | exited | n/a |
| `always`, stopped by hand before shutdown | exited 0 | **running** | `Loading existing world` |
| `on-failure`, save 30 s (killed at 10 s, exit 137) | running | **running** | `No world file yet` (save lost) |
| `unless-stopped`, save 30 s (killed at 10 s, exit 137) | running | **running** | `No world file yet` (save lost) |

5. All restarted containers started within 0.02 s of each other (16:08:43.28–.29, run 1), about 2 s after the
   "boot" began. `RestartCount` stayed 0: a start at boot is not counted as a restart.
6. `always` ignores a manual stop once the daemon restarts, as Docker's docs say ("If it's manually stopped, it's
   restarted only when Docker daemon restarts"). `unless-stopped` remembers the manual stop.
7. **Docs and behaviour differ for `on-failure`:** the docs say it "doesn't restart the container if the daemon
   restarts", but an `on-failure` container that the shutdown killed (exit 137) came back at boot in both runs. One
   that exited 0 did not.

### Measured: `live-restore` (check 3, [03-live-restore.sh](../../spikes/s4/03-live-restore.sh))

One `unless-stopped` fake game, daemon flag `--live-restore`.

8. **`dockerd` stopped alone, host up** (like `systemctl stop docker` or a Docker upgrade): `dockerd` exited in 0.2 s
   without stopping the container. The game got no `SIGTERM` and wrote no world; it and its
   `containerd-shim-runc-v2` (re-parented to PID 1) kept running, also 5 s later. After `dockerd` started again it
   re-attached: same `StartedAt`, no restart, no new log lines.
9. **Host shutdown with `live-restore` on:** the shutdown took 0.5 s; `dockerd` logged `Daemon shutdown complete`
   0.04 s after `Processing signal 'terminated'` without stopping the container.
   The game never logged `Got SIGTERM`; it ended with the host (here: `SIGKILL`) and **no world was written**. At boot
   `dockerd` recorded it as ended (`FinishedAt` at boot time, 16:10:59.78) and, as `unless-stopped`, started it again:
   `No world file yet`.

### Read on the dev machine (read-only, 2026-12-07)

10. `/etc/docker/daemon.json` on the dev machine has `"live-restore": true`; `docker info`: cgroup driver `systemd`,
    cgroup v2, `LiveRestoreEnabled=true`. On this machine as configured today, a host shutdown does not stop game
    containers through Docker (fact 9).
11. `systemctl cat docker.service` (package `docker-ce` 5:29.6.1): `KillMode=process`, `Restart=always`,
    `After=… containerd.service …`, no `TimeoutStopSec`, so the stop timeout is the system default:
    `systemctl show docker.service -p TimeoutStopUSec` = `1min 30s` (`DefaultTimeoutStopUSec=1min 30s`). The unit's
    comment: "kill only the docker process, not all processes in the cgroup". No drop-in under
    `/etc/systemd/system/docker.service.d`. `containerd.service` (`containerd.io` 2.2.6): `KillMode=process`,
    `Before=… docker.service`. systemd 259.
12. A probe container (`gw-s4-probe`, removed after) ran in a transient unit
    `docker-<id>.scope` in `system.slice` with `DefaultDependencies=no`, no `Conflicts=` and no `Before=`/`After=` on
    `docker.service`; `KillSignal=15`, `TimeoutStopUSec=1min 30s` (`systemctl show`, `systemctl cat`).
13. Docker Engine 29.6.1 on the dev machine predates `default-stop-timeout`: the option came in 29.7.0 (Docker release
    notes, "Add the `default-stop-timeout` daemon option", moby/moby#53146). `dockerd --help` in 29.10.1 lists both
    `--default-stop-timeout` and `--shutdown-timeout` ("default 15").

### From sources

14. **moby 29.10.1** (read on GitHub): on shutdown each running container is stopped with `containerStop` and no
    explicit timeout, so its own `StopTimeout`, else the daemon's `DefaultStopTimeout` (10 unless set), is used
    (`daemon.go` `shutdownContainer`, `stop.go`). `ShutdownTimeout()` is only the outer limit on the whole shutdown:
    `max(shutdown-timeout, every container's stop timeout + 5)`, or unlimited if any is negative; when it runs out the
    daemon logs `Force shutdown daemon` (`command/daemon.go` `shutdownDaemon`). With `live-restore` and running
    containers, `Shutdown` returns before stopping any container (`daemon.go` `Shutdown`). The API sockets are closed
    before containers are stopped, so a client such as Core cannot start containers during the daemon's shutdown.
15. **Docker docs** (`start-containers-automatically.md`): restart policies as in facts 6 and 7; a policy "only takes
    effect after a container starts successfully", meaning up for at least 10 s. (In check 2 the containers had run
    5–9 s and still came back; not looked into further.) `live-restore.md`: live restore keeps containers
    running "due to daemon crashes, planned outages, or upgrades".
16. **systemd 259:** `systemd.scope(5)`: unless `DefaultDependencies=no`, scopes get `Conflicts=` and `Before=` on
    `shutdown.target` "to ensure that scope units are removed prior to system shutdown"; Docker's scopes set
    `DefaultDependencies=no` (fact 12), so the shutdown transaction does not stop them by itself. What is left at the
    end is handled by `systemd-shutdown`: `Sending SIGTERM to remaining processes...`, wait, then
    `Sending SIGKILL to remaining processes...` (`src/shutdown/shutdown.c` lines 421–425), with the wait set from
    `DefaultTimeoutStopSec` (`src/core/main.c` passes `--timeout=` from `timeout_stop_usec`).

### Assumptions

- `[A]` On a real Ubuntu host with `live-restore` off, `systemctl` stops `docker.service` before `containerd.service`
  (ordering, fact 11) and dockerd stops the games as in facts 1–4. If dockerd needs longer than `docker.service`'s
  `TimeoutStopSec` (90 s), systemd kills `dockerd` alone (`KillMode=process`) and the games are left to the final
  `SIGTERM`/`SIGKILL` of `systemd-shutdown`.
- `[A]` With `live-restore` on, a real host shutdown does not save worlds through Docker (fact 9), but the leftover
  game processes get `systemd-shutdown`'s broadcast `SIGTERM` and up to `DefaultTimeoutStopSec` (90 s) before
  `SIGKILL` (fact 16). They may still save then, with networking and containerd already gone; every process in the
  container gets the signal at once, not only PID 1. Not tested: it needs a real reboot.
- `[A]` A power cut sends no signal at all: everything since the last save is lost, which for Valheim is up to one
  `-saveinterval` (GF-VALHEIM-007; our image's `SAVE_INTERVAL` default is 1,800 s, v1 used 600). Whether a Valheim save
  cut off half-way leaves a loadable world is not known; S1 saw each save write a new numbered set of files (S1 fact
  11), and the game keeps its own autobackups (GF-VALHEIM-014).

## Options

How servers come back after boot (REQ-LC-009) while Core owns desired state and crash back-off (REQ-LC-006,
REQ-LC-007).

| Option | Cost | Licence | Risk | Notes |
| --- | --- | --- | --- | --- |
| A. Game containers `unless-stopped`; Docker brings them back | None | n/a | Two owners of state: Docker restarts a container Core wants stopped if Core stopped it any way other than `docker stop` (crash, kill); an `unless-stopped` crash is restarted by Docker's own back-off, which bypasses Core's crash count and `faulted` (REQ-LC-007) | Games come back even if Core does not start |
| B. Game containers restart `no`; Core `unless-stopped`; Core reconciles at start (recommended) | Core's start-up reconcile, which REQ-LC-006 asks for anyway | n/a | If Core cannot start, no game comes back until it does | One owner of desired state; `faulted` stays stopped by construction; a container killed at shutdown (exit 137) is still `exited` after boot, so Core sees it |
| C. Game containers `always` | None | n/a | Comes back even after a manual stop (fact 6); restarts crashes itself | Ruled out |
| D. `on-failure` | None | n/a | Comes back after a kill at shutdown (fact 7) but not after a clean one: the result depends on whether the save finished | Ruled out |

How games are saved at host shutdown (REQ-LC-009, REQ-IMG-004):

| Option | Cost | Licence | Risk | Notes |
| --- | --- | --- | --- | --- |
| 1. Core sets `StopTimeout` on each game container from the adapter's stop timeout (recommended) | One field at container create | n/a | Changing it needs a new container (`docker update` has no `--stop-timeout`); Core recreates containers on config change anyway `[A]` | Works on any Docker version; dockerd honours it at shutdown (facts 2, 14) |
| 2. Operator sets `default-stop-timeout` in `daemon.json` | Host config | n/a | Needs Docker ≥ 29.7 (fact 13); one value for every container on the host | A safety net under option 1 |
| 3. Raise `shutdown-timeout` | Host config | n/a | Has no effect on when a container is killed (fact 2) | Not useful on its own |
| 4. A GameWarden systemd unit that stops games before `docker.service` | A unit and an install step | n/a | More host coupling; Core may be down at shutdown | Only needed for an adapter whose stop is not a signal; REQ-IMG-004 makes every image save on `SIGTERM` |

## Recommendation

Conclusion (2026-12-07, agent; reversible, for the P2 architecture and the adapter contract):

1. **Option B.** Game containers get restart policy `no`; Core's own container gets `unless-stopped` (it then comes
   back at boot unless the Operator stopped it, fact 6). On start Core reconciles every instance to its desired state
   (REQ-LC-006): it starts `running` instances that are not running, and leaves `stopped` and `faulted` ones alone.
2. **A shutdown is not a crash.** Core must not count an exit at host or daemon shutdown towards the crash limit
   (REQ-LC-007): exit 137 after a kill at shutdown looks like a crash in `docker inspect` (fact 4). A rule Core can
   check: the container's `FinishedAt` is before Core's own start and before the current boot `[A]`
   (`/proc/sys/kernel/random/boot_id` changes per boot). An exit 137 at shutdown means the stop timeout was too short;
   Core should report it as a lost save, not as a crash.
3. **Option 1 for saves.** Core sets `StopTimeout` on every game container to the adapter's stop timeout (Valheim: S1
   suggests 60 s) and passes the same timeout on its own stops. The operator's settings below are the safety net.
4. **`live-restore` off on a game host.** With it on, a host shutdown does not stop games through Docker (fact 9) and
   saving depends on `systemd-shutdown`'s last broadcast `[A]`. Its benefit, games surviving a Docker upgrade, costs
   one clean stop and start per upgrade without it; with option B Core brings them back when Docker restarts Core.
5. **Core down at boot:** with option B, games wait for Core. That is accepted: Core is one small container with
   `unless-stopped`, and REQ-LC-008 already makes Core restartable without touching games. If this proves too weak, the
   fallback is option A for `running` instances only, which this note advises against.
6. **Before MVP, one real reboot** on the game host with the settings below: a fake game with a 60 s save and Valheim,
   checking the world and the exit code after boot. The simulation cannot show systemd's part (facts 11, 12, 16).

Confidence: high for Docker's behaviour (measured, two runs where repeated, matches the source); medium for the real
host's systemd ordering (read from units and source, not run); low for anything about a power cut.

### Operator host settings

For the ops runbook to adopt; each with the fact behind it.

- `/etc/docker/daemon.json`: `"live-restore": false` (or remove the key) on the game host (facts 8, 9). The dev
  machine has it `true` today (fact 10).
- On Docker ≥ 29.7: `"default-stop-timeout": 120` in `daemon.json`, a net for containers without their own
  `StopTimeout` (fact 3). Leave `shutdown-timeout` at its default; it does not delay any kill (fact 2).
- A drop-in for `docker.service` with `TimeoutStopSec` above the longest game stop timeout plus a margin, for example
  `systemctl edit docker.service` → `[Service]` `TimeoutStopSec=180` (fact 11: the packaged unit uses the 90 s system
  default).
- Valheim: a shorter `SAVE_INTERVAL` (v1 used 600 s) bounds the loss on a power cut (GF-VALHEIM-007); a UPS or VM host
  that shuts down cleanly on power loss avoids it.
- Keep Core's container `unless-stopped` and never use `always` or `on-failure` for game containers (facts 6, 7).
