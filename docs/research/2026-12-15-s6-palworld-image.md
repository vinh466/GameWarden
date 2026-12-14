---
id: RES-2026-12-15-s6-palworld-image
title: Does our own Palworld image work on Linux, and what are Palworld's server facts there?
status: closed
date: 2026-12-15
sources:
  - images/palworld/
  - images/valheim/
  - docs/research/2026-12-07-s1-game-images.md
  - docs/research/2026-12-07-s5-existing-images.md
  - https://docs.palworldgame.com/settings-and-operation/configuration
---

# Does our own Palworld image work on Linux?

- **Depth:** R3 (time box: 4 hours)
- **Asked for:** the master's packet S6 (2026-12-15): build `images/palworld/` so the owner can run a server for 3–5
  friends on a separate Ubuntu host this week and Core can manage the same image later; check every `GF-PALWORLD-`
  fact on Linux. Context given in the packet as owner decisions of 2026-12-15 (they are written down by the master in
  its own change): Palworld replaces Valheim as the MVP game, on a separate Ubuntu host, a new world, 3–5 players, no
  crossplay. Requirements touched: REQ-IMG-002 to REQ-IMG-006, REQ-IMG-008; decisions
  [ADR-0005](../decisions/0005-own-game-images.md), [ADR-0006](../decisions/0006-stack.md),
  [Q-010](../questions.md#q-010-may-a-published-image-contain-steamcmd) option (b).

## Method and limits

Built and run on 2026-12-15 (2026-12-14 UTC in the logs) by one `builder` worker on the owner's dev machine: Ubuntu
26.04 LTS, Linux 7.0 x86_64, 24 CPUs (Intel Xeon E5-2696 v3 @ 2.30 GHz), 30 GiB RAM (swap full), Docker Engine 29.6.1.
Every number here is **measured locally on the dev machine**; nothing ran on the target host. Containers and volumes
were named `gw-s6-*` with the label `io.github.vinh466.gamewarden.owner=spike`, ran with `--memory 12g`, one Palworld
container at a time, ports published on `127.0.0.1` only.

- Image: [images/palworld/](../../images/palworld/), from
  `debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0` (as Valheim), `tini` as
  PID 1, non-root uid 1000, no SteamCMD inside. Size of `gw-s6/palworld:dev`: 200 MB.
- Palworld checked: build id **25247047** (`"buildid"` in `steamapps/appmanifest_2394010.acf`), which the server
  reports as `v1.0.5.102999` (log line `Game version is …` and REST `info`), the same version string v1 tested on
  Windows on 2026-10-31. Engine line `5.1.1-0+++UE5+Release-5.1`. SteamCMD client version 1794537082.
- Not done: no game client joined (no player, no `Players/` folder, no query of UDP 27015); `-publiclobby`,
  `WorldOption.sav`, the REST endpoints players, announce, kick, ban, unban and stop, and arm64 were out of scope or
  out of time. `shellcheck` is not installed on the machine, so only `bash -n` ran.

## Facts

### SteamCMD and install

1. **SteamCMD bootstrap at start (Q-010 b).** The entrypoint downloads
   `https://media.steampowered.com/client/installer/steamcmd_linux.tar.gz` into `/opt/palworld/steamcmd` (about 5 s).
   `steamcdn-a.akamaihd.net` still resolves to `::1` on this network (`getent hosts`), as in the S1 note, fact 4.
   With a fresh SteamCMD, the first `app_update 2394010` failed with
   `ERROR! Failed to install app '2394010' (Missing configuration)`, exit code 8, `content_log.txt`:
   `Failed installing AppID 2394010 (Missing configuration)`. In three fresh installs: run 1 (bootstrap and
   `app_update` in one SteamCMD run) failed; runs 2 and 3 first ran `steamcmd.sh +quit` alone; run 2 then succeeded,
   run 3 failed the same way and succeeded on a plain retry. The image does both: `+quit` after the download, and one
   retry on `Missing configuration`.
2. **First install.** `Success! App '2394010' fully installed.` 120 s after the `app_update` started (17:16:54 to
   17:18:54 UTC); `SizeOnDisk` 4,932,070,576 bytes; `du` of `/opt/palworld` with SteamCMD 4.9 GB. Container start to
   `healthy`: 167 s (bootstrap 31 s, install 120 s, server start 15 s). The second fresh install (check 6) took 170 s
   to ready, including the failed first try. A later start with nothing to update printed
   `Success! App '2394010' already up to date.` about 12 s after the start.
3. **Launcher.** `PalServer.sh` (815 bytes) copies `linux64/steamclient.so` to `Pal/Binaries/Linux/steamclient.so`,
   then runs `"$UE_PROJECT_ROOT/Pal/Binaries/Linux/PalServer-Linux-Shipping" Pal "$@"` without `exec`, so the server
   would be a grandchild of the entrypoint. The image does the copy itself on every start and runs the binary
   directly; the server then logs `SteamAPI_Init(): Loaded local 'steamclient.so' OK.` Without the copy it loaded
   `~/.steam/sdk64/steamclient.so` after `dlopen failed trying to load: steamclient.so`. Without the `xdg-user-dirs`
   package the server logs `sh: 1: xdg-user-dir: not found`; the image installs it.
4. **Saves on the data volume.** `Pal/Saved` does not exist in the depot. The entrypoint created the link
   `/opt/palworld/Pal/Saved -> /data` before the first install; after the full install, `already up to date` runs and
   a `validate` run the link was still there (the entrypoint checks it before every start), and all saves and config
   went to `/data`.

### Settings, REST and ports

5. **Settings file.** `DefaultPalWorldSettings.ini` has three `;` comment lines, the section line and one
   `OptionSettings=(...)` line, with CRLF line ends; the line has 122 keys. Defaults read from it include
   `ServerName="Default Palworld Server"`, `ServerPlayerMaxNum=32`, `CrossplayPlatforms=(Steam,Xbox,PS5,Mac)`,
   `bIsUseBackupSaveData=True`, `RESTAPIEnabled=False`, `RESTAPIPort=8212`, `RCONEnabled=False`, `RCONPort=25575`,
   `AutoSaveSpan=30.000000`, `LogFormatType=Text`, `DenyTechnologyList=` (empty). The server created
   `Pal/Saved/Config/LinuxServer/` with 40 `.ini` files (counting `PalWorldSettings.ini`) at first start. The
   entrypoint wrote the two-line
   `PalWorldSettings.ini` at 17:18:55; the server rewrote it at 17:19:02 with the same values plus an empty third
   line. `GameUserSettings.ini` holds `DedicatedServerName=<world id>`. The official configuration page (v1.0.4, read
   2026-12-15) names the `LinuxServer` path, says the folders exist only after a first start and that editing the
   default file has no effect; it says nothing about `WorldOption.sav` or about comments in the file.
6. **REST API.** With the rendered settings (`RESTAPIEnabled=True`), `GET /v1/api/info` with Basic auth returned
   `{"version": "v1.0.5.102999", "servername": "GW S6 Test", "description": "", "worldguid":
   "5A2E5EC1BAA94BFDA864157E0351FC26"}`; without auth: HTTP 401. `metrics` returned `currentplayernum`, `serverfps`
   (59), `serverfpsaverage`, `serverframetime` (16.8 ms), `days`, `maxplayernum`, `basecampnum`, `uptime`. A
   `POST /v1/api/save` with no body got **HTTP 411**; with the body `{}` it worked. Each call is logged as
   `[2026-12-14 17:22:16] [LOG] REST accessed endpoint /v1/api/save OK` plus an empty line, so a 15 s health check adds
   about 8 lines a minute; the image drops the `info` lines and empty lines from the container log.
7. **Ports** (read from `/proc/net/{tcp,tcp6,udp,udp6}` in the container): TCP **8212** listening on `0.0.0.0` (all
   interfaces, not loopback), UDP **8211** and UDP **27015** on `0.0.0.0`, one TCP listener on 127.0.0.1 with a
   random port, and outbound connections. Nothing on 25575.

### Start, log and stop

8. **Readiness.** Log order: `Game version is v1.0.5.102999`, `REST API started on port 8212` (3–4 s later),
   `Running Palworld dedicated server on :8211` (1.3 s later); `GET /v1/api/info` answered 200 within about 1 s of
   that. Server start to ready: 15 s on the first start, then 12, 12, 11 s. With `UPDATE_ON_START=0`: container start to
   ready 12 s; with the update check: 26 s.
9. **Log encoding.** On Linux the server's first lines are plain ASCII (`flock /sys/devices/virtual/dmi/id/... failed.
   errno = 13`, `Shutdown handler: initialize.`); a 15 s raw run (3,432 bytes, no filter) had 21 CRs and 2 NUL bytes,
   both right after the `FUnixPlatformMisc::RequestExitWithStatus` and `RequestExit` lines on `SIGINT`. No UTF-16 line.
   Harmless lines at every start: `[S_API FAIL] Tried to access Steam interface … before SteamAPI_Init succeeded.`
   (four), the `flock` lines, `IPC function call IClientUtils::GetSteamRealm took too long`.
10. **Graceful stop (REQ-IMG-004).** `docker stop -t 60` → `tini` → entrypoint traps `SIGTERM` → `POST /v1/api/save`
    (returned in about 0.1 s) → `POST /v1/api/shutdown` with `{"waittime": 1, "message": "Server is shutting down"}`
    → `REST API stopped` → `Shutdown handler: cleanup.` → server exit code 0, container exit code 0. `docker stop`
    took 3.6 s, then 4.2 s (`-t 120`) on a later run; the entrypoint logged the server's exit 3–4 s after the signal.
    `Level.sav` was rewritten at 17:22:17, a second after the save call, and backups were written at both the save
    and the shutdown. **`SIGINT` alone does not save:** in the first run the save call failed (HTTP 411, fact 6), the
    entrypoint fell back to `SIGINT`, the server logged `RequestExit` and `Exiting abnormally (error code: 130)` 2 s
    later, and `Level.sav` kept its 17:19:53 autosave time. A stop during the SteamCMD phase took 1.0 s and exited
    143.

### Saves, worlds and updates

11. **Save layout** under `/data` (`Pal/Saved`) after the first stops:

    ```text
    /data/SaveGames/0/5A2E5EC1BAA94BFDA864157E0351FC26/Level.sav       15163 B
    /data/SaveGames/0/5A2E5EC1BAA94BFDA864157E0351FC26/LevelMeta.sav    1899 B
    /data/SaveGames/0/5A2E5EC1BAA94BFDA864157E0351FC26/backup/world/2026.12.14-17.19.53/{Level.sav,LevelMeta.sav,Players/}
    /data/Config/LinuxServer/*.ini   /data/ImGui/Game.ini
    ```

    The first save of the new world came at 17:19:53, 43 s after ready (`AutoSaveSpan=30.000000`; its unit,
    seconds, is `[A]`: the official configuration page does not list the key). With
    `bIsUseBackupSaveData=True` every save added a `backup/world/<YYYY.MM.DD-HH.MM.SS>/` folder (three after the
    second stop), and the game prunes them: at the end the folder held six copies (17:19:53, 17:28:19, 17:32:19,
    17:32:20, 17:33:43, 17:33:44) and the 17:22:16 and 17:22:17 copies were gone. The retention rule is not known.
    No `Players/` folder in the world itself (no player joined) and no `WorldOption.sav`.
12. **Same world after recreate (REQ-IMG-003).** Recreating the container on the same volumes, from rebuilt images,
    loaded `worldguid` `5A2E5EC1BAA94BFDA864157E0351FC26` each time. A container with a **new, empty server-files
    volume** (`gw-s6-server2`) and the same data volume downloaded SteamCMD and the server again and loaded the same
    `worldguid`.
13. **Settings by environment (REQ-IMG-002).** Recreated with `SERVER_NAME="GW S6 Renamed"`, `MAX_PLAYERS=5`,
    `PAL_ExpRate=2.5`: `/v1/api/settings` showed `"ServerName": "GW S6 Renamed"`, `"ServerPlayerMaxNum": 5`,
    `"ExpRate": 2.5`, `"CrossplayPlatforms": ["Steam"]` (from `CROSSPLAY_PLATFORMS=(Steam)`), `"RESTAPIEnabled": true`,
    `"RCONEnabled": false`; `metrics` showed `maxplayernum` 5. `PAL_ServerDescription="from PAL"` showed in `info`.
    `PAL_NotAKey=1` logged `WARNING: PAL_NotAKey: NotAKey is not a setting …; ignored`. `UPDATE_ON_START=0` logged
    `UPDATE_ON_START is off; skipping SteamCMD`. Missing `ADMIN_PASSWORD` and a value with `"` (`SERVER_NAME`,
    `PAL_ExpRate`) each stopped the container with exit 1 and one `ERROR:` line.
14. **Stale manifest repair (REQ-IMG-005).** Seeded in the second server volume: `StateFlags` 4 → 6,
    `buildid`/`TargetBuildID` → 20000000, both depot `manifest` ids → 1234567890123456789. SteamCMD logged
    `Failed downloading 2 manifests (Manifest unavailable)` and `Error! App '2394010' state is 0x6 after update job.`;
    the entrypoint moved the manifest to `appmanifest_2394010.acf.stale-20261214T173242Z`, retried with `validate`,
    and got `Success! App '2394010' fully installed.` 34 s later; the server was ready 11 s after that, same world.

### Resources and other behaviour

15. **Resources (GF-PALWORLD-009).** `docker stats --no-stream` every 30 s for 5 minutes, idle, new world, no
    players: about 850 MiB RAM (822–853 MiB) and 37–39 % CPU (100 % = one core). `ps` in the container: RSS 1,020,796 KiB, 70 threads.
    Saves: about 17 kB per copy. Image 200 MB; server files with SteamCMD 4.9 GB.
16. **Crash reporter.** The game starts `Pal/Plugins/Sentry/Binaries/Linux/crashpad_handler` (reparented to `tini`),
    keeps state in `Pal/.sentry-native`, and at every exit, clean or not, posts an envelope to
    `o1291919.ingest.us.sentry.io` and prints the whole HTTP exchange (with its public `sentry_key`) to its output. UE
    writes `~/.config/Epic/NotAllowedUnattendedBugReports` in the container layer.

### Round 2 (after review)

17. **Stop races.** The entrypoint now re-checks a pending stop right before the launch and right after each
    `child=$!`, and at the start of each SteamCMD run. With `UPDATE_ON_START=0`, `docker stop -t 150` this many seconds
    after `docker run -d`: 0 s (twice): `Stopped before the server started`, exit 0, 0.6 s; 0.2 s (twice): the server
    was launched, REST calls failed, `SIGINT` was **ignored** by the just-started server, the server came up (`Server
    is ready` 12 s later), `SIGTERM` 15 s after `SIGINT` gave `Exiting abnormally (error code: 143)`, exit 143 after
    17–18 s; 0.5 s, 0.7 s and 1 s: `SIGINT`, exit **139** after 2–3 s; 8 s (REST not up yet): `SIGINT`,
    `Exiting abnormally (error code: 130)`, exit 130 after 7.5 s. No run hung or was killed by Docker (no 137), and
    the next start loaded the same `worldguid`. The window between the pre-launch check and `child=$!` is too short to
    hit by timing; that path is checked by reading the code only.
18. **Clean stop after round 2.** Save answered, shutdown answered, server exit 0 three seconds after the signal;
    `docker stop -t 150` took 4.2 s and 5 s; `Level.sav` rewritten at 17:48:39, a second after the signal.
19. **Passwords out of the server's environment.** The server is started through `env -u ADMIN_PASSWORD -u
    SERVER_PASSWORD -u PAL_AdminPassword -u PAL_ServerPassword`; `env` execs the server, which ran as pid 36 with the
    entrypoint (pid 7) as parent, and `/proc/36/environ` had 0 `PASSWORD` variables; the health check stayed
    `healthy`. A grep of the container logs for the seeded passwords found 0 hits (the master's run and this one).
20. **Steam outage.** With `--network none` and `UPDATE_ON_START=1`, SteamCMD failed after 113 s (exit 5); the
    manifest still said Fully Installed (`StateFlags` 4), so the entrypoint logged
    `WARNING: SteamCMD failed; starting the installed build 25247047`, the server was ready 11 s later and stopped
    with exit 0. `UPDATE_ON_START=0` now skips SteamCMD only when the binary is there and the manifest line is
    `	"StateFlags"		"4"` (log: `UPDATE_ON_START is off and the server is installed (StateFlags 4); skipping SteamCMD`).
21. **Strict lists.** `PAL_CrossplayPlatforms='(Steam),RESTAPIEnabled=False,(Steam)'` and `'(Steam))'` each stopped
    the container with exit 1 and `ERROR: PAL_CrossplayPlatforms must be a list in parentheses like
    (Steam,Xbox,PS5,Mac), words separated by commas`. `PAL_DenyTechnologyList='(Foo,Bar)'` (empty default) rendered
    `DenyTechnologyList=(Foo,Bar)`, and `/v1/api/settings` showed `"DenyTechnologyList":["Foo","Bar"]`.

## Options

| Option | Cost | Licence | Risk | Notes |
| --- | --- | --- | --- | --- |
| Stop by REST save + shutdown, signal fallback (chosen) | Needs `ADMIN_PASSWORD` and REST on | n/a | REST down means only the last autosave is kept | 3–4 s, exit 0 |
| Stop by `SIGINT` to the server | None | n/a | **Loses everything since the last save** (autosave interval `[A]`) | Exit 130 |
| Run `PalServer.sh` | None | n/a | Signals do not reach the server | The script does not `exec` |
| Run the binary directly (chosen) | Copy `steamclient.so` ourselves | n/a | A future `PalServer.sh` may do more | Two steps in the script today |
| Ready on REST `info` 200 (chosen) | curl with the admin password | n/a | Every check is a server log line (filtered) | Same moment as the `Running …` line |
| Saves via `Pal/Saved` link to `/data` (chosen) | One link per start | n/a | A game update that ships `Pal/Saved` | Kept through install, update and `validate` |

## Review

Reviewed by a `reviewer` worker at effort high; the master chose which findings to fix, and round 2 fixed H1, M1,
M2, M3, M4, L1, L2, L3, L5, L6, L7, L8, L9, L10, L12 and the nits (facts 17 to 21; README backup, restore and stop
text).

## Recommendation

Conclusion (2026-12-15, agent; reversible):

- The image meets REQ-IMG-002 to REQ-IMG-005 on the dev machine against build 25247047, and the Palworld facts are
  updated in [palworld.md](../product/games/palworld.md). The owner can run it with the README's Compose example on
  the Ubuntu host now. Allow `stop_grace_period: 150s`: a clean stop takes about 4 s, but after round 2 the
  entrypoint's own timeouts add up to `SAVE_TIMEOUT` + 10 + 5 + `SHUTDOWN_TIMEOUT` + 15 s (about 120 s) before its
  last fallback; `SAVE_TIMEOUT + SHUTDOWN_TIMEOUT + 40` must stay below the grace period.
- `ADMIN_PASSWORD` is required by the image, not just by the game: without REST a stop cannot save (fact 10).
  Never publish 8212: it listens on all interfaces inside the container (fact 7).
- Keep both SteamCMD measures (fact 1); the retry is the one that mattered.
- For Core (P2): readiness by REST `info`, stop by `docker stop` (the image does the REST calls), the world id from
  `info.worldguid`, saves under `/data/SaveGames/0/<world id>/`. Core's backup job should copy `/data` after a stop that
  exited 0; copying right after `POST /v1/api/save` needs proof that the save is on disk when the call answers `[A]`.
- Still open, for later: a real player join and memory with players on the target host, `-publiclobby`,
  `WorldOption.sav`, whether to silence the Sentry upload, and the built-in backup's retention.

Confidence: high for what was run (one machine, one build, new world, no players); low for anything about players,
larger worlds, memory on the target host, or game updates.
