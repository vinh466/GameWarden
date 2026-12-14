---
id: GAME-palworld
title: Palworld dedicated server
status: draft
date: 2026-12-07
verified_against: v1.0.5.102999 (v1 spike S-P1, Windows, 2026-10-31); not yet checked on Linux
sources:
  - https://github.com/vinh466/GameWarden_V1/tree/f670ec4
  - archive/v1/PRD.md
---

# Palworld

- **Game id:** `palworld`
- **Steam app id (dedicated server):** 2394010
- **Support level:** L1 in the MVP (REQ-AD-006); L2 next (REQ-AD-007)

## Facts

Harvested from v1 at `vinh466/GameWarden_V1@f670ec4` on 2026-12-07. v1 ran the **Windows** server, so every fact
here is `[A]` for the Linux server until spike S1 checks it in a container. Paths are in that repository.

### GF-PALWORLD-001: Anonymous SteamCMD install

- **Fact:** The dedicated server is app 2394010 and installs anonymously; about 5.4 GB in about 2 minutes.
- **Source:** `docs/14-palworld.md:22`; spike S-P1, 2026-10-31, build v1.0.5.102999, Windows.

### GF-PALWORLD-002: Executable and arguments

- **Fact:** On Windows the real server is `Pal\Binaries\Win64\PalServer-Win64-Shipping-Cmd.exe` (`PalServer.exe` is
  only a launcher). Arguments: `-port=8211 -players=N -logformat=text`; optional `-publiclobby`, `-publicip`,
  `-publicport`. The Linux executable path is not in v1 `[A]`.
- **Source:** `docs/14-palworld.md:23-27`; `adapters/palworld/adapter.json:9-13`.

### GF-PALWORLD-003: Ports

- **Fact:** Game on UDP 8211; REST API on TCP 8212, which v1 bound to loopback only; RCON forced off.
- **Source:** `adapters/palworld/adapter.json:17-19,40`; `docs/10-build-test-release.md:296`.

### GF-PALWORLD-004: Settings file

- **Fact:** Settings live in `PalWorldSettings.ini` (under `Pal/Saved/Config/WindowsServer/` on Windows; the Linux
  folder name is `[A]`): exactly a `[/Script/Pal.PalGameWorldSettings]` line and one `OptionSettings=(...)` line of
  122 fields (booleans, six-decimal floats, integers, bare enums, quoted strings, `(A,B)` lists, empty values). A
  file with comments or extra lines is reset to defaults. The folder exists only after a first start.
- **Source:** `docs/14-palworld.md:29-35`; spike S-P2 (`spikes/s-p2-adapter/README.md:19-25`).

### GF-PALWORLD-005: REST API

- **Fact:** Basic auth `admin:<AdminPassword>`; endpoints under `/v1/api/`: info, players, settings, metrics,
  announce (up to 512 characters), kick, ban, unban, save, shutdown, stop. The official docs say it is not designed
  for direct internet exposure.
- **Source:** `docs/14-palworld.md:36-41`; `docs/16-game-integrations.md:88-98`.

### GF-PALWORLD-006: Readiness

- **Fact:** The server is ready when `GET /v1/api/info` returns 200; v1 allowed 600 s. The log shows `REST API
  started on port 8212`, then `Running Palworld dedicated server on :8211`. The first console line is UTF-16.
- **Source:** `adapters/palworld/adapter.json:44-51`; spike S-P1 (`spikes/s-p1-palworld/README.md:42-43`).

### GF-PALWORLD-007: Graceful stop

- **Fact:** `POST /v1/api/save`, then `POST /v1/api/shutdown` with a short wait time; the process exited with code
  0 about 2.5 s later. Saving on a signal is undocumented.
- **Source:** `adapters/palworld/adapter.json:52-64`; `docs/14-palworld.md:11`; spike S-P1.

### GF-PALWORLD-008: Saves

- **Fact:** Worlds are under `Pal/Saved/SaveGames/0/<world id>/` in the install folder; no argument moves them.
- **Source:** `docs/14-palworld.md:44`.

### GF-PALWORLD-009: Resources

- **Fact:** v1 asked for at least 2 cores, 8 GB RAM, 15 GB disk; the official guidance is 4 cores and 16 GB, and
  8 GB boots but risks running out of memory.
- **Source:** `adapters/palworld/adapter.json:67-69`; `docs/14-palworld.md:45`.

## What we support

- **Next:** install, start, readiness by REST, graceful stop by REST (REQ-AD-007), a settings form rendered into
  the UE struct INI (REQ-AD-004), players through the REST API (REQ-GI-002).
- **Not planned:** mods (the group plays vanilla; `docs/14-palworld.md:16`).

## Requirements

REQ-AD-004, REQ-AD-007, REQ-GI-002, REQ-LC-002, REQ-LC-004, REQ-LC-005.
