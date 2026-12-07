---
id: RES-2026-12-07-s1-game-images
title: Do our own fake-game and Valheim images work on Linux, and what are Valheim's server facts there?
status: closed
date: 2026-12-07
sources:
  - images/fake-game/
  - images/valheim/
  - docs/research/2026-12-07-s5-existing-images.md
  - docs/research/2026-12-07-v1-harvest.md
---

# Do our own fake-game and Valheim images work on Linux?

- **Depth:** R3 (time box: 3 hours)
- **Asked for:** [P2 plan](../plans/p2-architecture/plan.md) spike S1; [ADR-0005](../decisions/0005-own-game-images.md);
  REQ-IMG-002 to REQ-IMG-005; every `GF-VALHEIM-` fact on Linux; [Q-007](../questions.md#q-007-valheim-10-save-layout).

## Method and limits

Built and run on 2026-12-07 by one `builder` worker on the owner's dev machine: Ubuntu (Q-002), Linux 7.0 x86_64,
24 CPUs, 30 GiB RAM, Docker Engine 29.6.1. Every measurement here is **measured locally on the dev machine**; nothing ran
on a server host. All containers and volumes were named `gw-s1-*`; ports were published on `127.0.0.1` only.

- Images: [images/fake-game/](../../images/fake-game/) and [images/valheim/](../../images/valheim/), both from
  `debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0` (digest read
  2026-12-07), `tini` as PID 1, non-root uid 1000. Sizes: `gw-s1/valheim:dev` 529 MB, `gw-s1/fake-game:dev` 119 MB.
- Valheim checked: build id **27032955** (`"buildid"` in `steamapps/appmanifest_896660.acf`), which the server logs as
  `Valheim version: l-1.0.32 (network version 42)`; Unity `6000.0.85f2`; SteamCMD client version 1794537082.
- Not done: no game client joined (no player, A2S or `-public 1` test, since that would list the dev machine on Steam's
  public server list); crossplay, mods and arm64 were out of scope.

## Facts

### Fake game

1. `docker stop -t 10` stopped it in 0.4 s, exit 0, and left `/data/worlds/world.world` (owner `game`, reason
   `SIGTERM`). Checked with `docker logs` and `ls -la` / `cat` in a throwaway container on the same volume.
2. With `docker run -i` and commands piped in: `save` wrote the world, an unknown command was reported, `spam` printed
   its lines, `exit` saved and exited 0, `crash` exited 1. `hang` made the health check fail (`unhealthy`) and ignored
   `SIGTERM`; `docker stop -t 5` killed it after 5 s with exit 137.
3. `docker attach` forwards signals to the container by default: when the attach client got `SIGTERM` from `timeout`,
   the container got it too. Tests must attach with `--sig-proxy=false`; even then a piped `docker attach` did not
   exit by itself here, so tests should prefer `docker run -i` or writing to the process's stdin.

### Valheim image

4. **Build needs a working resolver for Steam's CDN.** On this network `steamcdn-a.akamaihd.net` resolves to `::1`
   (`getent hosts`, on the host and in a container), so `curl` to it fails in 13 ms: the same ISP fault as v1 harvest
   SteamCMD fact 6. The Dockerfile fetches the same SteamCMD tarball from `media.steampowered.com`, which resolved
   and served it (`HTTP 200`, 2,428,561 bytes). SteamCMD's own downloads at run time worked without a DNS change
   (content servers `cache*.steamcontent.com`).
5. **First install:** SteamCMD (anonymous, app 896660) downloaded 2,187,879,577 bytes and printed
   `Success! App '896660' fully installed.` in 68 s (15:26:48 to 15:27:56 UTC). `/opt/valheim` is 2.1 GB. A later
   start with nothing to update printed `Success! App '896660' already up to date.` after about 8 s; the entrypoint
   first treated that as a failure, which was fixed.
6. **SteamCMD logs** are under `$HOME/Steam/logs` (`/home/steam/Steam/logs/stderr.txt`, `content_log.txt`), not beside
   `steamcmd.sh`; checked with `ls` in the running container. On failure the entrypoint prints their last 20 lines as
   `[steamcmd-log]`; `content_log.txt` held the useful detail (`failed to downloading manifest … (File Not Found)`).
   SteamCMD exits with code 8 on `Error! App '896660' state is …`.
7. **Stale manifest repair (REQ-IMG-005).** Seeded by editing `appmanifest_896660.acf`: `StateFlags` 4 → 6,
   `buildid`/`TargetBuildID` → 20000000, both depot `manifest` ids replaced by made-up numbers. First run of the seed
   gave `Error! App '896660' state is 0x20006 after update job.`; a second seed from the same backup gave
   `state is 0x6 after update job.`, the error v1 saw. The entrypoint matches `state is 0x…6 after update job` (both
   end in 6, Update Required + Fully Installed; `0x202` does not match), moved the manifest to
   `appmanifest_896660.acf.stale-20261207T153900Z`, retried with `validate`, and got
   `Success! App '896660' fully installed.` in 28 s; the server then started on build 27032955.
8. **Ready line (GF-VALHEIM-008).** New world: `Game server connected` at 15:29:04, then 34 s of
   `Loading: Generating locations`, then `Opened Steam server` and `Loading: Done` at 15:29:38. Existing world:
   `Opened Steam server` came 0.2 s **before** `Game server connected` (15:33:13 / 15:33:14; 15:45:45 / 15:45:45.9).
   Only `Opened Steam server` comes after the world is loaded in both cases, so the image's ready pattern is
   `Opened Steam server`.
9. **Ports (GF-VALHEIM-003).** Read from `/proc/net/udp`, `udp6`, `tcp`, `tcp6` inside the container. Before
   `Opened Steam server`: UDP 2457 (IPv4) and one random UDP port. After it: also UDP **2456** on `udp6` (dual-stack).
   UDP 2458 was never bound (crossplay off). Also one random TCP listener (36917) and outbound TCP connections. An
   A2S_INFO query (`\xFF\xFF\xFF\xFFTSource Engine Query\0`) to 2456 and 2457, from the host and from inside the
   container, got no reply within 3 s with `-public 0`.
10. **Graceful stop (GF-VALHEIM-004).** `docker stop` → `tini` → entrypoint traps `SIGTERM` → signal to the server.
    With `SIGINT` the server logged `Game - OnApplicationQuit`, `World save (5/5) done`, and exited 0. With
    `STOP_SIGNAL=TERM` (`SIGTERM` straight to the server) it did the same: `OnApplicationQuit`, save, exit 0. Stop
    durations of `docker stop`, small world, no players: 4.9 s, 4.8 s, 5.1 s, 5.4 s (`-t 120` / `-t 60`), 5.0 s
    (`SIGTERM`), and 4.8 s with Docker's default 10 s timeout. The world save itself took 61–124 ms; most of the time is
    Unity shutting down. `docker restart -t 60`: saved (save number 5) and was ready again 81 s later. A stop during the
    SteamCMD phase took 7.3 s (SteamCMD quitting) and exited 143.
11. **Save layout (Q-007).** Under `-savedir /data` after the first stop:

    ```text
    /data/adminlist.txt  /data/bannedlist.txt  /data/permittedlist.txt
    /data/worlds_local/GwS1World/00_00__0_1.chunk   1484 B
    /data/worlds_local/GwS1World/_main.1.chunks       21 B
    /data/worlds_local/GwS1World/_main.1.db2      144356 B
    /data/worlds_local/GwS1World/_main.1.fwl2         54 B
    /data/worlds_local/GwS1World/_main.1.ok            4 B
    ```

    Before the first save the folder held only `_main.0.fwl2`. Each save replaced the files with the next save number
    (`_main.2.*` … `_main.9.*`; the old set was gone each time). After save 8 the chunk file was still
    `00_00__0_7.chunk`. At first start the server logged `missing /data/worlds_local/GwS1World.db` before creating the
    folder, so it still looks for the old `<world>.db` file first. On this build a world is **one folder per world**
    under `worlds_local/`, not `.db` + `.fwl`.
12. **Settings by environment (REQ-IMG-002).** Recreating the container with `SERVER_NAME="GW S1 Renamed"` and
    `SAVE_INTERVAL=60` on the same volumes: the entrypoint rendered `-name 'GW S1 Renamed' … -saveinterval 60`, and
    the server autosaved at 15:33:56, 60 s after `Get create world` at 15:32:56 (default run: 1800). The server name
    itself is not in the log.
13. **World kept on recreate and image change (REQ-IMG-003).** After `docker rm` and a run from a rebuilt image on
    the same volumes, the server logged `ZNet.LoadWorld: GwS1World (GwS1World), save number 1` and the next save was
    number 2. Save numbers then ran on to 9 across the later containers and rebuilds.
14. **Health check.** `healthy` after the ready line; the check needs the ready marker and a live
    `valheim_server.x86_64` process. Start to ready with an installed server and an existing world: 70 and 71 s with
    `UPDATE_ON_START=0`, 74 s in two runs with the 8 s update check. First start: 136 s (68 s download, 34 s world
    generation).
15. **Resources (GF-VALHEIM-012).** `docker stats --no-stream`, sampled every 5–8 s with no players: new world
    (just generated) 1.35 GiB and 43–61 % CPU; existing world 1.29–1.30 GiB and 50–57 % CPU (100 % = one core).
    `ps` in the container: RSS 1,434,280 KiB, 78 threads. Saves: 146 kB. Server files: 2.19 GB.
16. **No stdin (GF-VALHEIM-005).** With the container's stdin passed to the server (`docker run -i`; the entrypoint
    needs `0<&0` because Bash gives background jobs `/dev/null`), writing `save` and `help` to the server's stdin
    pipe (`/proc/<pid>/fd/0`) produced no log line and no save within 30 s.
17. **Iron Gate's own files** in build 27032955: `start_server.sh` says "Minimum password length is 5 characters &
    Password cant be in the server name", "ports 2456-2458", sets `SteamAppId=892970`, prints "PRESS CTRL-C to exit",
    and runs `./valheim_server.x86_64 -name … -port 2456 -world … -password … -crossplay`. A shipped `docker/Dockerfile`
    (Ubuntu 22.04, `libatomic1`, `libpulse0`, `libpulse-dev`, `steamclient.so` copied to `/usr/lib`) mounts saves at
    `/root/.config/unity3d/IronGate/Valheim`, the default save path without `-savedir`. Our image needed only
    `libatomic1` and `libpulse0`; the server loaded `steamclient.so` from the install folder.
18. **Other log lines.** At every start: `DllNotFoundException: libParty.so` from `PlayFab.Party` (crossplay library),
    even without `-crossplay`; `flock /sys/devices/virtual/dmi/id/… failed. errno = 13`; shader warnings. None stopped
    the server. On each save: `Considering autobackup for World. World time: …, short time: 7200, long time: 43200,
    backup count: 4` and `Skipping backup. World session not long enough.`

## Options

| Option | Cost | Licence | Risk | Notes |
| --- | --- | --- | --- | --- |
| Ready on `Opened Steam server` (chosen) | None | n/a | A future build may rename the line | After world load and the game port bind in both runs |
| Ready on `Game server connected` (v1) | None | n/a | Fires 34 s before a new world is loaded | v1's pattern also matched it |
| Ready on UDP `SERVER_PORT` bound | A `/proc/net` check | n/a | Port number logic in the health check | Agrees with `Opened Steam server` here |
| Stop with `SIGINT` (chosen default) | None | n/a | None seen | Matches Iron Gate's "CTRL-C" |
| Stop with `SIGTERM` to the server | None | n/a | None seen on this build | `STOP_SIGNAL=TERM` keeps it available |

## Recommendation

Conclusion (2026-12-07, agent; reversible):

- The two images meet REQ-IMG-002 to REQ-IMG-005 on the dev machine, and Valheim's facts are updated in
  [valheim.md](../product/games/valheim.md) against build 27032955. The adapter contract (P2) can rely on: env config,
  `SIGTERM` stop with about 5 s needed on a small world (allow 60 s), readiness from `Opened Steam server`, saves as a
  folder per world under `/data/worlds_local/`, and SteamCMD error detail in the container log.
- Keep the stale-manifest match broad (`state is 0x…6`): the same seed gave both `0x20006` and `0x6`.
- Build-time downloads go to `media.steampowered.com`; a host whose resolver breaks `steamcdn-a.akamaihd.net` still
  builds. If a future SteamCMD bootstrap needs that host at run time, the fix is the container's DNS, not the image.
- Still open, for later spikes: joining with a client (GF-VALHEIM-010, -011, A2S), crossplay (`libParty.so`), the
  default save interval, where autobackups go, and measured idle on the target host.

Confidence: high for what was run (one machine, one build, small world, no players); low for anything about players,
larger worlds or other hosts.
