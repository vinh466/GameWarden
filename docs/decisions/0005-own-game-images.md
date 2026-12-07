---
id: ADR-0005
title: GameWarden builds and maintains its own game server images
status: accepted
date: 2026-12-07
deciders: owner
supersedes: none
sources:
  - docs/questions.md
  - docs/plans/p1-product-reframe/log.md
  - docs/research/2026-12-07-v1-harvest.md
---

# ADR-0005: GameWarden builds and maintains its own game server images

## Context

- Every game server runs in its own container ([ADR-0004](0004-vision.md)). Which image each game runs was
  [Q-005](../questions.md#q-005-one-generic-game-image-or-one-per-game): one shared SteamCMD image, one image of our
  own per game, popular community images, or a mix.
- Popular community images for Valheim and Palworld exist; one of them shipped the same SteamCMD manifest fix v1
  needed (`community-valheim-tools/valheim-server-docker` PR #812; v1-ADR-0025, see the
  [v1 harvest](../research/2026-12-07-v1-harvest.md)). Their licences, update cadence and stop behaviour are not yet
  surveyed `[A]`.
- The image decides how GameWarden installs, configures, stops and backs up a game, so it shapes the adapter contract
  (P2).

## Options

1. **One shared SteamCMD image of our own**, game files on the volume. Small, but every game-specific step (stop,
   config rendering, mod loader) moves into Core or hooks.
2. **One image of our own per game**, maintained in this project. Full control; more to maintain.
3. **Popular community images**, managed by GameWarden. Little to build, but their config, stop and update behaviour
   differ per image and change outside our control.
4. **A mix**, the adapter naming any image.

## Decision

Option 2, by the owner on 2026-12-07: "có thể theo hướng các image docker sẽ là các sản phẩm có thể ta đầu tư nghiên
cứu lẫn học hỏi từ các image có sẳn, ở đây ta tự duy trì nó phù hợp cho platform của ta lẫn cho cộng đồng muốn dùng
image cũng đc" ("the Docker images can be products we invest in, researching and learning from existing images; we
maintain them ourselves, fitting our platform, and usable by the community too").

- GameWarden builds and maintains **one image per supported game**, plus the fake game for tests. They are products
  in their own right.
- Each image is **usable on its own**, without Core: configured by environment variables and mounted volumes,
  graceful stop on a signal, documented for anyone who wants just the image.
- Existing community images are **studied, not run**. Ideas are learned freely; code is copied only when its licence
  allows it, with credit.
- Agent decisions, reversible (2026-12-07): the images live in this repository under `images/<game-id>/` and are
  published to a public registry with versioned tags; the registry, base image and tag scheme are chosen in P2.

## Consequences

- Q-005 is resolved; REQ-LC-002 and REQ-LC-003 are no longer blocked. A new requirements area, images, holds what
  each image must do.
- The adapter contract (P2) can rely on a known image interface: env-based config, a signal for graceful stop, and
  save data on its own volume, which leaves room for backups later (REQ-BK-001).
- P2 replaces research S5 with a survey of existing images to learn from (licence, SteamCMD handling, stop, config,
  update cadence), and spike S1 builds the first Valheim image.
- Maintaining images is ongoing work: each game update or base-image update can need a rebuild; the images need CI.
- `vision.md` changes to say that GameWarden builds and maintains its images (ADR-0001: a vision change needs an
  ADR; this is that ADR).
