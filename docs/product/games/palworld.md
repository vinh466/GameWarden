---
id: GAME-palworld
title: Palworld dedicated server
status: draft
date: 2026-12-15
verified_against: build 25247047 (v1.0.5.102999), Linux, 2026-12-15 (spike S6); facts marked [A] are not checked on Linux
sources:
  - https://github.com/vinh466/GameWarden_V1/tree/f670ec4
  - archive/v1/PRD.md
  - docs/research/2026-12-15-s6-palworld-image.md
  - https://docs.palworldgame.com
---

# Palworld

- **Game id:** `palworld`
- **Steam app id (dedicated server):** 2394010
- **Support level:** L1 in the MVP (REQ-AD-006); L2 next (REQ-AD-007)

## Facts

Harvested from v1 at `vinh466/GameWarden_V1@f670ec4` on 2026-12-07 (v1 ran the **Windows** server; paths are in that
repository), then checked on the **Linux** server in a container by spike S6 on 2026-12-15 against build 25247047
(the server reports `v1.0.5.102999`) in our own image ([S6 note](../../research/2026-12-15-s6-palworld-image.md);
"fact N" below refers to it). A fact or part still marked `[A]` was not checked on Linux.

### GF-PALWORLD-001: Anonymous SteamCMD install

- **Fact:** The dedicated server is app 2394010 and installs with an anonymous SteamCMD login. On Linux, build
  25247047 is 4,932,070,576 bytes (`SizeOnDisk` in the app manifest) and installed in about 2 minutes.
- **Source:** `docs/14-palworld.md:22`; spike S-P1, 2026-10-31, build v1.0.5.102999, Windows (about 5.4 GB). Checked
  on Linux, build 25247047, 2026-12-15 (S6, fact 2).

### GF-PALWORLD-002: Executable and arguments

- **Fact:** On Linux `PalServer.sh` in the install folder copies `linux64/steamclient.so` to `Pal/Binaries/Linux/` and
  runs `Pal/Binaries/Linux/PalServer-Linux-Shipping Pal "$@"` without `exec`, so a signal to the script does not
  reach the server. Running the binary directly with `Pal -port=8211 -players=N -logformat=text` works. On Windows the
  real server is `Pal\Binaries\Win64\PalServer-Win64-Shipping-Cmd.exe` (`PalServer.exe` is only a launcher).
  `-publiclobby`, `-publicip` and `-publicport` are `[A]` on Linux, not tried.
- **Source:** `docs/14-palworld.md:23-27`; `adapters/palworld/adapter.json:9-13`. Linux part checked on build
  25247047, 2026-12-15 (S6, fact 3).

### GF-PALWORLD-003: Ports

- **Fact:** The server binds UDP 8211 (game) and UDP 27015, and the REST API listens on TCP 8212 on **all
  interfaces** (`0.0.0.0`), not loopback; RCON is off by default (`RCONEnabled=False`, port 25575). v1 kept the
  REST API on loopback; how it did that is `[A]`. What UDP 27015 is for (likely Steam queries) is `[A]`.
- **Source:** `adapters/palworld/adapter.json:17-19,40`; `docs/10-build-test-release.md:296`. Checked on Linux, build
  25247047, 2026-12-15, from `/proc/net` in the container (S6, fact 7).

### GF-PALWORLD-004: Settings file

- **Fact:** Settings live in `Pal/Saved/Config/LinuxServer/PalWorldSettings.ini` on Linux (`WindowsServer` on
  Windows), as a `[/Script/Pal.PalGameWorldSettings]` line and one `OptionSettings=(...)` line of 122 fields
  (booleans, six-decimal floats, integers, bare enums, quoted strings, `(A,B)` lists, empty values). The folder is
  created at the first start. The shipped `DefaultPalWorldSettings.ini` has three comment lines and CRLF line ends and
  is not read by the server. The server rewrites `PalWorldSettings.ini` at start in the same two-line form (plus an
  empty line) and keeps the values it read. That a file with comments or extra lines is reset to defaults is `[A]`
  on Linux, not tried.
- **Source:** `docs/14-palworld.md:29-35`; spike S-P2 (`spikes/s-p2-adapter/README.md:19-25`); official docs,
  configuration page (v1.0.4, read 2026-12-15). Checked on Linux, build 25247047, 2026-12-15 (S6, fact 5).

### GF-PALWORLD-005: REST API

- **Fact:** Off by default (`RESTAPIEnabled=False`, `RESTAPIPort=8212`). Basic auth `admin:<AdminPassword>`; no auth
  gets 401. Endpoints under `/v1/api/`: info, players, settings, metrics, announce (up to 512 characters), kick, ban,
  unban, save, shutdown, stop. A `POST` without a body gets 411 (Length Required); `{}` works. `info` returns
  `version`, `servername`, `description`, `worldguid`; `settings` returns the live settings. The server logs every
  call as `[LOG] REST accessed endpoint /v1/api/<name> OK` followed by an empty line. The official docs say it is not
  designed for direct internet exposure. Checked on Linux: info, settings, metrics, save, shutdown; the others are
  `[A]`.
- **Source:** `docs/14-palworld.md:36-41`; `docs/16-game-integrations.md:88-98`. Checked on Linux, build 25247047,
  2026-12-15 (S6, fact 6).

### GF-PALWORLD-006: Readiness

- **Fact:** The server is ready when `GET /v1/api/info` returns 200. The log shows `Game version is v1.0.5.102999`,
  `REST API started on port 8212`, then `Running Palworld dedicated server on :8211`; `info` answered within about
  1 s of that line. Start to ready was 11–12 s with an installed server and an existing world (v1 allowed 600 s).
  On Linux the first console line is plain text, not UTF-16; the output has CRs and two stray NUL bytes after the
  `FUnixPlatformMisc::RequestExit` lines on a signal. The UTF-16 first line is Windows only.
- **Source:** `adapters/palworld/adapter.json:44-51`; spike S-P1 (`spikes/s-p1-palworld/README.md:42-43`). Checked on
  Linux, build 25247047, 2026-12-15 (S6, facts 8 and 9).

### GF-PALWORLD-007: Graceful stop

- **Fact:** `POST /v1/api/save`, then `POST /v1/api/shutdown` with `{"waittime": 1, ...}`: the save call returned in
  about 0.1 s, the shutdown saved again, and the process exited with code 0 about 3 s after the shutdown call (Linux;
  v1 saw 2.5 s on Windows). `SIGINT` does **not** save: the server logs `RequestExit`, exits with code 130 about 2 s
  later, and the world stays at its last save. While the server boots, before the REST API is up, `SIGINT` made it
  exit with code 130 or 139 within 2–3 s; a `SIGINT` in its first fraction of a second was ignored, and a later
  `SIGTERM` made it exit 143. Whether `SIGTERM` saves a running server is `[A]`, not tried.
- **Source:** `adapters/palworld/adapter.json:52-64`; `docs/14-palworld.md:11`; spike S-P1. Checked on Linux, build
  25247047, 2026-12-15 (S6, fact 10).

### GF-PALWORLD-008: Saves

- **Fact:** Worlds are under `Pal/Saved/SaveGames/0/<world id>/` (`Level.sav`, `LevelMeta.sav`; `Players/` once
  players exist `[A]`); no argument moves them, but `Pal/Saved` may be a symbolic link to another folder, and
  SteamCMD's install and update leave the link alone. The world id is the `worldguid` from `/v1/api/info` and
  `DedicatedServerName` in `Config/LinuxServer/GameUserSettings.ini`. With `bIsUseBackupSaveData=True` (the default)
  each save also writes `backup/world/<YYYY.MM.DD-HH.MM.SS>/` in the world folder; the game deletes older
  copies (retention rule `[A]`). No `WorldOption.sav` appeared in the S6 runs; whether one placed there overrides
  `PalWorldSettings.ini` is `[A]`.
- **Source:** `docs/14-palworld.md:44`. Checked on Linux, build 25247047, 2026-12-15 (S6, facts 4 and 11).

### GF-PALWORLD-009: Resources

- **Fact:** v1 asked for at least 2 cores, 8 GB RAM, 15 GB disk; the official guidance is 4 cores and 16 GB, and
  8 GB boots but risks running out of memory `[A]` (not re-read). On Linux, about 850 MiB RAM idle, no players, and
  37–39 % of one core, on a new world (measured locally on the dev machine); with players it is `[A]`.
- **Source:** `adapters/palworld/adapter.json:67-69`; `docs/14-palworld.md:45`. Idle measured on Linux, build
  25247047, 2026-12-15 (S6, fact 15).

### GF-PALWORLD-010: Autosave

- **Fact:** `AutoSaveSpan=30.000000` in the default settings; the unit (seconds) is `[A]`: the official configuration
  page (v1.0.4, read 2026-12-15) does not list the key. The first save of a new world came about 43 s after the
  server was ready.
- **Source:** S6, fact 11; build 25247047, Linux, 2026-12-15.

### GF-PALWORLD-011: SteamCMD on a fresh install

- **Fact:** With a freshly downloaded SteamCMD, the first `app_update 2394010` fails with
  `ERROR! Failed to install app '2394010' (Missing configuration)` and exit code 8 (seen twice in three fresh
  installs, once even after a separate `steamcmd.sh +quit` self-update run); running it again succeeds. A seeded stale
  manifest gives `Error! App '2394010' state is 0x6 after update job.`, repaired by moving the manifest aside and
  running `validate`.
- **Source:** S6, facts 1 and 14; SteamCMD client 1794537082, 2026-12-15.

### GF-PALWORLD-012: Crash reporter

- **Fact:** The server ships Sentry (`Pal/Plugins/Sentry/.../crashpad_handler`, started as a separate process) and
  sends a report to `o1291919.ingest.us.sentry.io` when it exits, also after a clean shutdown, printing the HTTP
  exchange to its log. It keeps state in `Pal/.sentry-native` in the install folder. On build 27199143 it also uploads
  while the server runs: about every 5 s, ~36 KB each, every upload refused with `429`; libcurl's verbose output of
  each exchange (about 27k lines an hour) is most of the server's stdout. Why, and whether it can be turned off: issue
  #91.
- **Source:** S6, fact 16; build 25247047, Linux, 2026-12-15. Uploads while running: the LAN test of `v0.5.0`
  ([M5 log](../../plans/m5-palworld-production/log.md)), image 0.2.0, build 27199143, 2026-12-18.

## What we support

- **Next:** install, start, readiness by REST, graceful stop by REST (REQ-AD-007), a settings form rendered into
  the UE struct INI (REQ-AD-004), players through the REST API (REQ-GI-002).
- **Not planned:** mods (the group plays vanilla; `docs/14-palworld.md:16`).

## Requirements

REQ-AD-004, REQ-AD-007, REQ-GI-002, REQ-LC-002, REQ-LC-004, REQ-LC-005.
