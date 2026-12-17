---
id: ADR-0008
title: Adapters are JSON data; images install, stop and report readiness
status: accepted
date: 2026-12-16
deciders: owner
supersedes: none
sources:
  - docs/plans/p2-architecture/log.md
  - docs/product/requirements/adapters.md
  - docs/research/2026-12-07-s1-game-images.md
  - docs/research/2026-12-15-s6-palworld-image.md
---

# ADR-0008: Adapters are JSON data; images install, stop and report readiness

## Context

- Vision G3: a new game is an adapter, not platform code. REQ-AD-001 asks for a manifest validated by a published
  JSON Schema generated from code.
- GameWarden builds one image per game, usable on its own ([ADR-0005](0005-own-game-images.md)). Spikes S1 and S6
  showed what such an image can own: it downloads SteamCMD and the game into a volume on start, turns `docker stop`
  into a clean save (for Palworld through its REST API, since a signal alone does not save), and reports readiness
  with a Docker health check ([S1](../research/2026-12-07-s1-game-images.md),
  [S6](../research/2026-12-15-s6-palworld-image.md)).
- On 2026-12-15 the owner accepted the agent's architecture choices D1 to D7 ([P2 log](../plans/p2-architecture/log.md),
  items (7) to (11) of that list). This ADR records D1 to D3; [ADR-0009](0009-instance-states-secrets-api.md) records
  D4 to D7.

## Options

1. **Adapter as data, image does the game-specific work** (D1 to D3 as proposed).
2. **Adapter as data, Core does stop and readiness** with methods per game (signal, console command, HTTP call, log
   pattern, open port), as the PRD planned. Core grows game-specific paths.
3. **Adapter as code** (a TypeScript module per game). Flexible, but a new game is platform code.

## Decision

Option 1, by the owner on 2026-12-15 (P2 log):

- **D1.** An adapter is one JSON file, validated by a JSON Schema generated from zod schemas in
  `packages/contracts`. Built-in adapters ship with Core; a file with the same id in the data root overrides one
  (REQ-AD-002).
- **D2.** The image installs and updates the game on start. Core's install is "pull the image, start the instance,
  wait until it is healthy".
- **D3.** The image handles a graceful stop on `SIGTERM` and reports readiness through its Docker health check. The
  adapter keeps only a stop timeout and a readiness timeout.

The image's side of this is the [image contract](../architecture/contracts/image.md); the adapter's fields are in the
[adapter manifest contract](../architecture/contracts/adapter-manifest.md).

## Consequences

- Core has no per-game stop or readiness code. REQ-LC-004 and REQ-LC-005 now say "signal" and "health check"
  instead of listing methods.
- A game GameWarden supports needs an image that follows the contract; that is every image we build (ADR-0005).
- An adapter names its image by version (REQ-LC-003), so a Core release fixes which image versions it was tested with;
  a local adapter can pin another version without a release.
- Changing the manifest or the image contract is a contract change: a new ADR, or, while below 1.0, a breaking
  release note ([ADR-0011](0011-delivery-and-lean-ci.md)).
