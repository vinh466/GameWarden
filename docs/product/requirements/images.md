---
id: REQ-IMG
title: Game server images
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §9
  - docs/plans/p1-product-reframe/plan.md
---

# Game server images

The container images GameWarden builds and maintains, one per supported game. They are products in their own right,
usable without Core ([ADR-0005](../../decisions/0005-own-game-images.md)).

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-IMG-001: One image per game

- **Tier:** MVP
- **Requirement:** GameWarden builds and publishes one image per supported game, plus the fake game for tests, from this
  repository, with versioned tags.
- **Why:** ADR-0005.
- **Acceptance:** The Palworld and fake-game images build in CI and are pulled by tag.
- **Sources:** ADR-0005

### REQ-IMG-002: Configured by environment

- **Tier:** MVP
- **Requirement:** An image is configured by environment variables and mounted volumes only; it renders any config file
  the game needs at start.
- **Why:** One interface for Core and for people using the image alone.
- **Acceptance:** Changing an environment variable and restarting the container changes the server's setting.
- **Sources:** ADR-0005

### REQ-IMG-003: Saves on their own volume

- **Tier:** MVP
- **Requirement:** Game files and save data live on separate volumes, so saves survive an image update and can be backed
  up later.
- **Why:** Leaves room for backups without building them (owner, 2026-12-07, P1 log).
- **Acceptance:** Replacing the image keeps the world.
- **Sources:** ADR-0005; owner, 2026-12-07

### REQ-IMG-004: Graceful stop by signal

- **Tier:** MVP
- **Requirement:** Stopping the container with `SIGTERM` saves the world and exits within the documented time, even for
  games that need another method internally (such as Palworld's REST shutdown).
- **Why:** Docker, Core and the host shutdown all stop containers with a signal (REQ-LC-004, REQ-LC-009).
- **Acceptance:** `docker stop` on a running server leaves a saved world.
- **Sources:** ADR-0005; GF-VALHEIM-004; GF-PALWORLD-007

### REQ-IMG-005: Robust SteamCMD

- **Tier:** MVP
- **Requirement:** Images that install with SteamCMD repair a stale app manifest and retry, and surface SteamCMD's error
  detail in the container log.
- **Why:** SteamCMD error 0x6 and hidden error detail (v1 harvest).
- **Acceptance:** A seeded stale manifest is repaired and the install succeeds.
- **Sources:** v1-ADR-0025 via the v1 harvest

### REQ-IMG-006: Usable on its own

- **Tier:** MVP
- **Requirement:** Each image has a README for standalone use: variables, volumes, ports, stop behaviour, and a Compose
  example.
- **Why:** The community can use the images (ADR-0005). The owner runs the Palworld image on its own before Core
  exists (owner, 2026-12-15; [P2 log](../../plans/p2-architecture/log.md)).
- **Acceptance:** Following the README alone gives a joinable server.
- **Sources:** ADR-0005

### REQ-IMG-007: Kept current

- **Tier:** NEXT
- **Requirement:** Images are rebuilt when their base image changes and checked when the game updates; each release
  names the game build it was tested with.
- **Why:** Images are maintained products (ADR-0005).
- **Acceptance:** A base-image update triggers a rebuild in CI.
- **Sources:** ADR-0005

### REQ-IMG-008: Credit and licences

- **Tier:** MVP
- **Requirement:** Code taken from an existing image is used only under a compatible licence and credited in the image's
  README.
- **Why:** Learn from existing images without licence trouble (ADR-0005).
- **Acceptance:** Every image README has a credits section.
- **Sources:** ADR-0005; Q-003
