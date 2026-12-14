---
id: GAME-valheim
title: Valheim dedicated server
status: draft
date: 2026-12-07
verified_against: build 27032955 (l-1.0.32), Linux, 2026-12-07 (spike S1); facts marked [A] are not checked on Linux
sources:
  - https://github.com/vinh466/GameWarden_V1/tree/f670ec4
  - archive/v1/PRD.md
  - docs/research/2026-12-07-s1-game-images.md
---

# Valheim

- **Game id:** `valheim`
- **Steam app id (dedicated server):** 896660
- **Support level:** later (REQ-AD-006; moved out of the MVP by the owner on 2026-12-15); L3 later (mods, console events)

## Facts

Harvested from v1 at `vinh466/GameWarden_V1@f670ec4` on 2026-12-07 (v1 ran the **Windows** server; paths are in that
repository), then checked on the **Linux** server in a container by spike S1 on 2026-12-07 against build 27032955
(`l-1.0.32`) in our own image ([S1 note](../../research/2026-12-07-s1-game-images.md); "fact N" below refers to it).
A fact or part still marked `[A]` was not checked on Linux.

### GF-VALHEIM-001: Anonymous SteamCMD install

- **Fact:** The dedicated server is app 896660 and installs with an anonymous SteamCMD login; the server is launched
  with the environment variable `SteamAppId=892970`. The install is 2,187,879,577 bytes.
- **Source:** `adapters/valheim/adapter.json:7,21`; spike S-M1 (`spikes/s-m1-doorstop/README.md:10`), 2026-10-30,
  Windows. Confirmed on Linux, build 27032955, 2026-12-07: installed anonymously by the S1 image, and Iron Gate's
  `start_server.sh` sets `SteamAppId=892970` (S1 note, facts 5 and 17).

### GF-VALHEIM-002: Launch arguments

- **Fact:** The server runs with `-nographics -batchmode -name <name> -port <port> -world <world> -password <pw>
  -savedir <dir> -saveinterval <s>`; optional `-public 0|1`, `-crossplay` and `-logFile <file>`. Without `-logFile`
  the Linux server writes its log to stdout. The Linux executable is `valheim_server.x86_64`, run from the install
  folder with `./linux64` on `LD_LIBRARY_PATH`. The password must be at least 5 characters and not part of the name.
  At start the server logs `DllNotFoundException: libParty.so` (PlayFab Party, used by crossplay) even without
  `-crossplay`; whether crossplay works on Linux is `[A]`.
- **Source:** `adapters/valheim/adapter.json:9-22`; `docs/04-adapter-spec.md:266-273` (from Iron Gate's guide, read
  2026-10-29). Confirmed on Linux, build 27032955, 2026-12-07: every S1 run used these arguments without `-logFile`
  and `-crossplay`; password rule and library path from Iron Gate's `start_server.sh` (S1 note, facts 17 and 18).

### GF-VALHEIM-003: Ports

- **Fact:** The server binds UDP `port + 1` (default 2457) at start, and UDP `port` (default 2456, dual-stack) only
  once the world is loaded. Without `-crossplay` it does not bind `port + 2`. It also binds one random UDP port and
  one random TCP port. Which port carries game traffic and which answers Steam queries (A2S) is `[A]`: no client
  joined, and an A2S query got no reply on either port with `-public 0`. Whether crossplay needs `port + 2` is `[A]`
  (v1 OQ-36). Iron Gate's script says to forward 2456-2458.
- **Source:** `adapters/valheim/adapter.json:23-26,46`; `docs/09-open-questions.md:15`. Corrected on Linux, build
  27032955, 2026-12-07, from `/proc/net/{udp,udp6,tcp,tcp6}` in the container and an A2S_INFO probe (S1 note, facts 9
  and 17).

### GF-VALHEIM-004: Graceful stop

- **Fact:** On Windows, Ctrl+C makes the server save and exit; v1 waited 60 s before a kill. On Linux both `SIGINT`
  and `SIGTERM` make the server log `Game - OnApplicationQuit`, save the world and exit 0. On a small new world with
  no players the whole stop took 4.8 to 5.4 s, of which the save took 61 to 124 ms. Stop time for large worlds is
  `[A]`.
- **Source:** `adapters/valheim/adapter.json:44`; `docs/02-architecture.md:97,119`; v1 spike S1 (2026-10-27,
  Windows). Corrected on Linux, build 27032955, 2026-12-07: timed `docker stop` runs of the S1 image, measured
  locally on the dev machine (S1 note, fact 10).

### GF-VALHEIM-005: No console input

- **Fact:** The headless server does not read stdin, and has no REST API or RCON. Commands such as `save` cannot be
  sent to it; the console is output only.
- **Source:** `docs/17-valheim-console-integration.md:7` (written in v1, no spike named). Stdin confirmed on Linux,
  build 27032955, 2026-12-07: `save` and `help` written to the server's stdin had no effect within 30 s (S1 note,
  fact 16). No REST API or RCON is `[A]`, not checked.

### GF-VALHEIM-006: Saves under -savedir

- **Fact:** Worlds, admin lists and other state go under the `-savedir` folder; v1 backed up the whole folder. On
  Linux build 27032955 a world is a folder, `<savedir>/worlds_local/<world>/`, holding one save set named by save
  number: `_main.<n>.db2`, `_main.<n>.fwl2`, `_main.<n>.chunks`, `_main.<n>.ok`, and `<x>_<y>__0_<m>.chunk` files. A
  save replaces the previous set. A new world's folder holds only `_main.0.fwl2` until the first save. The server
  first checks for an old-style `<savedir>/worlds_local/<world>.db`. Raised as
  [Q-007](../../questions.md#q-007-valheim-10-save-layout).
- **Source:** `adapters/valheim/adapter.json:45`; `docs/09-open-questions.md:16`. Layout checked on Linux, build
  27032955, 2026-12-07, with `ls -lR` of the save volume across nine saves of one small world (S1 note, fact 11).

### GF-VALHEIM-007: Save interval

- **Fact:** `-saveinterval <s>` sets the autosave period: with 60 the server saved 60 s after loading the world. The
  default of 1,800 s without the argument is `[A]` (v1 OQ-32). v1 set `-saveinterval 600` to limit loss on power-off.
- **Source:** `docs/09-open-questions.md:48`; `docs/04-adapter-spec.md:267`; PRD §10.3. Argument confirmed on Linux,
  build 27032955, 2026-12-07 (S1 note, fact 12).

### GF-VALHEIM-008: Readiness in the log

- **Fact:** The server is ready after the stdout line `Opened Steam server`, which comes after the world is loaded
  and the game port is bound. `Game server connected` is not a safe ready line: on a new world it came 34 s before
  world generation ended. Start to ready with an installed server and an existing small world: 70 to 74 s; a new
  world adds world generation (34 s here). v1 used `Game server connected|Opened Steam server` and allowed 300 s.
  Whether a client can join at that moment is `[A]`.
- **Source:** `adapters/valheim/adapter.json:43` (used on v1's Windows VM). Corrected on Linux, build 27032955,
  2026-12-07, from the timestamps of both lines in several starts, measured locally on the dev machine (S1 note,
  facts 8 and 14).

### GF-VALHEIM-009: Admin lists read at start

- **Fact:** `adminlist.txt`, `bannedlist.txt` and `permittedlist.txt` are plain text in `-savedir`, one id per line
  (SteamID64, or `Steam_`, `Xbox_`, `PS_` prefixes with crossplay); the game reads them only at start `[A]`. The
  server creates them at first start, each with a comment line such as `// List admin players ID  ONE per line`.
- **Source:** `decisions/0026-valheim-console-events-and-adminlist.md:10,25`;
  `docs/17-valheim-console-integration.md:60-70`. Files and location confirmed on Linux, build 27032955, 2026-12-07
  (S1 note, fact 11); id format and read-at-start not checked.

### GF-VALHEIM-010: Player join and leave in the log

- **Fact:** Joins show as `Got connection SteamID <id>` and `Got character ZDOID from <name> : <zdo>`; leaves as
  `Closing socket <id>` or `Disconnect: The client (<id>)` `[A]`.
- **Source:** `adapters/valheim/adapter.json:32-41`; checked only against sample lines in v1 unit tests
  (`docs/17-valheim-console-integration.md:44-55`). Not checked on Linux: no client joined in spike S1.

### GF-VALHEIM-011: Public flag for remote friends

- **Fact:** In v1, friends joining over a VPN needed `-public 1` in practice; whether `-public 0` works was never
  settled (v1 OQ-38) `[A]`.
- **Source:** PRD §10.3; `docs/09-open-questions.md:51`. Not checked in spike S1: `-public 1` would list the test
  machine on Steam's public server list, and no client joined.

### GF-VALHEIM-012: Resources

- **Fact:** Idle with no players, a small world used about 1.3 GiB RAM (1.29 to 1.35 GiB) and about half of one CPU
  core (43 to 61 %), measured locally on the dev machine. Server files take 2.19 GB on disk; the world's saves 146 kB.
  Use with players and on the target host is `[A]`. v1's adapter asked for at least 2 cores, 2 GB RAM, 2 GB disk;
  4 cores, 4 GB RAM, 4 GB disk recommended (written, not measured).
- **Source:** `adapters/valheim/adapter.json:48-50`. Measured on Linux, build 27032955, 2026-12-07, with
  `docker stats` and `ps` (S1 note, fact 15).

### GF-VALHEIM-013: BepInEx

- **Fact:** `denikson-BepInExPack_Valheim` 5.4.2360 loaded through Doorstop on Windows; success shows as `Chainloader
  startup complete`. The Linux loader entry was not covered in v1 `[A]`.
- **Source:** `docs/13-mods.md:30-31,76`; spike S-M1 (`spikes/s-m1-doorstop/README.md:16-44`), 2026-10-30, Windows.
  Not checked on Linux: mods were out of scope for spike S1.

### GF-VALHEIM-014: Built-in world autobackup

- **Fact:** On each world save the server logs `Considering autobackup for World. World time: <t>, short time: 7200,
  long time: 43200, backup count: 4`; in every S1 run it then logged `Skipping backup. World session not long
  enough.` Where autobackups are written and when they are taken is `[A]`.
- **Source:** server log on Linux, build 27032955, 2026-12-07 (S1 note, fact 18).

## What we support

- **MVP:** install and update (REQ-LC-002, REQ-LC-003), start, stop and restart with a graceful stop (REQ-LC-004),
  readiness from the log (REQ-LC-005), settings as launch arguments (REQ-AD-003), console output without input.
- **Later:** player join and leave and admin lists (REQ-GI-003), mods (REQ-MOD-001), backups (REQ-BK-001).

## Requirements

REQ-AD-006, REQ-LC-002, REQ-LC-003, REQ-LC-004, REQ-LC-005, REQ-VIS-002, REQ-GI-003, REQ-MOD-001, REQ-BK-001.
