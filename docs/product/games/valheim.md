---
id: GAME-valheim
title: Valheim dedicated server
status: draft
date: 2026-12-07
verified_against: 2026-11-02 (v1, Windows server, Valheim 1.0.21); not yet checked on Linux
sources:
  - https://github.com/vinh466/GameWarden_V1/tree/f670ec4
  - archive/v1/PRD.md
---

# Valheim

- **Game id:** `valheim`
- **Steam app id (dedicated server):** 896660
- **Support level:** L1 in the MVP (REQ-AD-006); L3 later (mods, console events)

## Facts

Harvested from v1 at `vinh466/GameWarden_V1@f670ec4` on 2026-12-07. v1 ran the **Windows** server, so every fact
here is `[A]` for the Linux server until spike S1 checks it in a container. Paths are in that repository.

### GF-VALHEIM-001: Anonymous SteamCMD install

- **Fact:** The dedicated server is app 896660 and installs with an anonymous SteamCMD login; v1 set the environment
  variable `SteamAppId=892970` at launch.
- **Source:** `adapters/valheim/adapter.json:7,21`; spike S-M1 (`spikes/s-m1-doorstop/README.md:10`), 2026-10-30,
  Windows.

### GF-VALHEIM-002: Launch arguments

- **Fact:** The server runs with `-nographics -batchmode -name <name> -port <port> -world <world> -password <pw>
  -savedir <dir> -saveinterval <s> -logFile <file>`; optional `-public 0|1` and `-crossplay`. The Linux executable
  is `valheim_server.x86_64` `[A]` (not in v1).
- **Source:** `adapters/valheim/adapter.json:9-22`; `docs/04-adapter-spec.md:266-273` (from Iron Gate's guide, read
  2026-10-29).

### GF-VALHEIM-003: Ports

- **Fact:** Game on UDP `port` (default 2456); Steam query (A2S) on UDP `port + 1`. Whether crossplay needs
  `port + 2` is open in v1 (OQ-36).
- **Source:** `adapters/valheim/adapter.json:23-26,46`; `docs/09-open-questions.md:15`.

### GF-VALHEIM-004: Graceful stop

- **Fact:** On Windows, Ctrl+C makes the server save and exit; v1 waited 60 s before a kill. On Linux the matching
  signal is `SIGINT` `[A]`, written in v1 but never tested.
- **Source:** `adapters/valheim/adapter.json:44`; `docs/02-architecture.md:97,119`; spike S1 (2026-10-27, Windows).

### GF-VALHEIM-005: No console input

- **Fact:** The headless server does not read stdin, and has no REST API or RCON. Commands such as `save` cannot be
  sent to it; the console is output only.
- **Source:** `docs/17-valheim-console-integration.md:7` (written in v1, no spike named).

### GF-VALHEIM-006: Saves under -savedir

- **Fact:** Worlds, admin lists and other state go under the `-savedir` folder; v1 backed up the whole folder.
  Whether Valheim 1.0 stores a world as a folder rather than `.db` + `.fwl` is
  [Q-007](../../questions.md#q-007-valheim-10-save-layout).
- **Source:** `adapters/valheim/adapter.json:45`; `docs/09-open-questions.md:16`.

### GF-VALHEIM-007: Save interval

- **Fact:** The game saves every 1,800 s by default; v1 set `-saveinterval 600` to limit loss on power-off. The value
  was never confirmed (v1 OQ-32).
- **Source:** `docs/09-open-questions.md:48`; `docs/04-adapter-spec.md:267`; PRD §10.3.

### GF-VALHEIM-008: Readiness in the log

- **Fact:** The server is joinable after a stdout line matching `Game server connected|Opened Steam server`; v1
  allowed 300 s.
- **Source:** `adapters/valheim/adapter.json:43` (used on v1's Windows VM).

### GF-VALHEIM-009: Admin lists read at start

- **Fact:** `adminlist.txt`, `bannedlist.txt` and `permittedlist.txt` are plain text in `-savedir`, one id per line
  (SteamID64, or `Steam_`, `Xbox_`, `PS_` prefixes with crossplay); the game reads them only at start.
- **Source:** `decisions/0026-valheim-console-events-and-adminlist.md:10,25`;
  `docs/17-valheim-console-integration.md:60-70`.

### GF-VALHEIM-010: Player join and leave in the log

- **Fact:** Joins show as `Got connection SteamID <id>` and `Got character ZDOID from <name> : <zdo>`; leaves as
  `Closing socket <id>` or `Disconnect: The client (<id>)`.
- **Source:** `adapters/valheim/adapter.json:32-41`; checked only against sample lines in v1 unit tests
  (`docs/17-valheim-console-integration.md:44-55`).

### GF-VALHEIM-011: Public flag for remote friends

- **Fact:** In v1, friends joining over a VPN needed `-public 1` in practice; whether `-public 0` works was never
  settled (v1 OQ-38) `[A]`.
- **Source:** PRD §10.3; `docs/09-open-questions.md:51`.

### GF-VALHEIM-012: Resources

- **Fact:** v1's adapter asked for at least 2 cores, 2 GB RAM, 2 GB disk; 4 cores, 4 GB RAM, 4 GB disk recommended.
  Written, not measured `[A]`.
- **Source:** `adapters/valheim/adapter.json:48-50`.

### GF-VALHEIM-013: BepInEx

- **Fact:** `denikson-BepInExPack_Valheim` 5.4.2360 loaded through Doorstop on Windows; success shows as `Chainloader
  startup complete`. The Linux loader entry was not covered in v1.
- **Source:** `docs/13-mods.md:30-31,76`; spike S-M1 (`spikes/s-m1-doorstop/README.md:16-44`), 2026-10-30, Windows.

## What we support

- **MVP:** install and update (REQ-LC-002, REQ-LC-003), start, stop and restart with a graceful stop (REQ-LC-004),
  readiness from the log (REQ-LC-005), settings as launch arguments (REQ-AD-003), console output without input.
- **Later:** player join and leave and admin lists (REQ-GI-003), mods (REQ-MOD-001), backups (REQ-BK-001).

## Requirements

REQ-AD-006, REQ-LC-002, REQ-LC-003, REQ-LC-004, REQ-LC-005, REQ-VIS-002, REQ-GI-003, REQ-MOD-001, REQ-BK-001.
