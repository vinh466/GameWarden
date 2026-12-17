---
id: contract-image
title: Image contract
status: draft
date: 2026-12-18
sources:
  - docs/decisions/0005-own-game-images.md
  - docs/decisions/0008-adapter-and-image-contract.md
  - docs/product/requirements/images.md
  - docs/research/2026-12-15-s6-palworld-image.md
  - images/palworld/Dockerfile
---

# Image contract

What every GameWarden game image does, so Core can run any of them the same way
([ADR-0008](../../decisions/0008-adapter-and-image-contract.md)). The requirements are in the
[images area](../../product/requirements/images.md); the Palworld image is the reference
([README](../../../images/palworld/README.md)).

## The image must

| # | Rule | Palworld image |
| --- | --- | --- |
| 1 | Run as a non-root user (uid 1000), with `tini` as PID 1. | `USER steam` |
| 2 | Take all configuration from environment variables; refuse a bad value with an `ERROR:` line and exit 1. | REQ-IMG-002 |
| 3 | Keep game files and saves on separate volumes: server files (for example `/opt/<game>`) and data (`/data`). | `VOLUME ["/opt/palworld", "/data"]` |
| 4 | Install or update the game on start (SteamCMD, anonymous), and start the installed build when Steam is down. | REQ-IMG-005 |
| 5 | Hold no Valve software; download SteamCMD on first start. | Q-010 |
| 6 | On `SIGTERM`, save and exit 0 within the stop timeout the adapter declares. | `STOPSIGNAL SIGTERM`, REST save and shutdown |
| 7 | Report readiness with a Docker `HEALTHCHECK`: healthy means players can join. | `palworld-healthcheck` |
| 8 | Never expose game admin ports (REST, RCON) outside the container's network. | README |
| 9 | Carry the OCI labels and `io.github.vinh466.gamewarden.game.tested-build`. | [versioning](../../guides/versioning-and-release.md#image-metadata) |
| 10 | Carry the contract label `io.github.vinh466.gamewarden.contract=1`. Core refuses an image whose major contract version it does not know; an image without the label counts as version 1 until M5 ships. | `LABEL io.github.vinh466.gamewarden.contract="1"` |
| 11 | Provide `gw-update-check`, `gw-players` and `gw-announce` on `PATH`, run as the image's user, each finishing within 180 s. Core runs them with `exec`, so it never needs the game's admin password. | `images/palworld/gw-*` |

### Commands

Each command finishes within 180 s; the Palworld commands bound themselves with `timeout -s KILL 170`
(`GW_UPDATE_CHECK_TIMEOUT` overrides the limit in `gw-update-check` for tests). Stdout is one line (or nothing for
`gw-announce`); error reasons and SteamCMD output go to stderr.

| Command | Prints (stdout) | Exit codes |
| --- | --- | --- |
| `gw-update-check` | One JSON line `{"installed":"<build id>","available":"<build id>"}` | 0 up to date, 10 update available, 1 error (message on stderr); an image that would not update on restart reports unknown |
| `gw-players` | The number of players online | 0, or 1 when unknown |
| `gw-announce <message>` | nothing | 0 sent, 1 error |

## Core's side

- Checks the contract label after the pull and before creating a container; a contract label whose major version is not
  1 makes the install or image update job fail with code `image-contract` and a message naming the label value.
- Creates the container with the adapter's stop timeout as `StopTimeout`, restart policy `no`, a memory limit when the
  adapter or the Operator sets one, and the labels of the [overview](../overview.md#data-root).
- Stops by `docker stop` only; kills only after the stop timeout.
- Treats `healthy` as `running` and anything before it as `starting`; past the adapter's readiness timeout, the start
  fails.
