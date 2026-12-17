---
id: contract-image
title: Image contract
status: draft
date: 2026-12-16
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

## Proposed additions

Agent proposals, 2026-12-16 `[A]`; added to the Palworld image with the first Core milestone.

- **Contract version label** `io.github.vinh466.gamewarden.contract=1`. Core refuses an image whose major contract
  version it does not know.
- **Update check command** `gw-update-check` in the image, printing one JSON line
  `{"installed":"<build id>","available":"<build id>"}`. Core runs it with `exec` for REQ-BK-004. Today the host helper
  `gw-palworld update-check` does this from outside; the logic moves into the image.
- **Announce command** `gw-announce <message>`, optional, for in-game messages before a restart (REQ-BK-004).

## Core's side

- Creates the container with the adapter's stop timeout as `StopTimeout`, restart policy `no`, a memory limit when the
  adapter or the Operator sets one, and the labels of the [overview](../overview.md#data-root).
- Stops by `docker stop` only; kills only after the stop timeout.
- Treats `healthy` as `running` and anything before it as `starting`; past the adapter's readiness timeout, the start
  fails.
