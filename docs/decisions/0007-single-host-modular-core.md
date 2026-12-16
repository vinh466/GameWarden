---
id: ADR-0007
title: Core is one modular service on one host
status: accepted
date: 2026-12-16
deciders: owner
supersedes: none
sources:
  - docs/product/vision.md
  - docs/plans/p2-architecture/log.md
  - docs/research/2026-12-07-s3-docker-engine-api.md
  - docs/research/2026-12-07-s4-host-shutdown.md
  - https://deepwiki.com/pelican-dev/panel
  - https://docs.pufferpanel.com/en/2.x/release-notes/2.1.0.html
  - https://docs.pufferpanel.com/en/3.x/guides/create-node.html
  - https://github.com/agones-dev/agones
---

# ADR-0007: Core is one modular service on one host

## Context

- The owner asked for an architecture that is easy to set up, stable, extensible and scales: "tôi đang muốn thiết kế
  lại kiến trúc để có thể setup dễ chạy ổn định, mở rộng hay slace tốt" ("I want to redesign the architecture so it is
  easy to set up, runs stably, and extends or scales well") (owner, 2026-12-16).
- The vision rules out several hosts or clustering and asks for one `docker compose up -d` (G8) and a light Core (G7)
  ([vision](../product/vision.md)). No product code exists yet; `docs/architecture/` was empty.
- How other game panels are built (read 2026-12-16):
  - Pterodactyl and its fork Pelican: a panel owns the database, users and configuration; a daemon (Wings) on each
    node runs the containers and takes lifecycle calls from the panel over HTTP with a per-node token
    ([DeepWiki: pelican/panel](https://deepwiki.com/pelican-dev/panel)).
  - PufferPanel: since 2.1.0 one download is both panel and node, and settings decide which roles run
    ([2.1.0 notes](https://docs.pufferpanel.com/en/2.x/release-notes/2.1.0.html)); a further node runs only servers
    ([creating a node](https://docs.pufferpanel.com/en/3.x/guides/create-node.html)).
  - Agones: Kubernetes custom resources (GameServer, Fleet, allocation, autoscaler) driven by reconcile loops, built
    for many short matchmade sessions ([agones-dev/agones](https://github.com/agones-dev/agones)).
- Spikes S3 and S4: Core talks to Docker through a thin client of its own; Docker events are triggers only, so Core
  reconciles by listing its labelled containers; game containers use restart policy `no` and Core
  `unless-stopped`, and Core brings instances back at start ([S3](../research/2026-12-07-s3-docker-engine-api.md),
  [S4](../research/2026-12-07-s4-host-shutdown.md)).

## Options

1. **Controller plus a node agent** (Pelican). Scales to many hosts; two services to install even on one host.
2. **One service, split into modules, with an internal runtime port** (PufferPanel's single binary). Easy to install;
   a later split costs a network contract, not a rewrite.
3. **One service with no internal boundary.** Fastest to start; host-bound code leaks into logic and tests need Docker.
4. **Kubernetes and Agones.** Autoscaling for matchmaking; far too heavy for a few long-lived worlds.

## Decision

By the owner on 2026-12-16. To the question whether "scale" means (a) more instances on one host, (b) several hosts
or (c) other groups of users: "1. (a)". To whether Core must adopt the Palworld server that already runs on its own:
"2. ko cần" ("not needed"). To Core serving the panel from one image: "3. đòng ý" ("agreed").

Option 2, without the network split:

- **One Core process in one container**, image `ghcr.io/vinh466/gamewarden/core`, serving the REST API, SSE, the
  MCP endpoint ([ADR-0010](0010-agent-access-and-mcp.md)) and the built panel as static files.
- **Layers**, imported in one direction only and checked by a lint rule in CI: `packages/contracts` (zod schemas,
  types) ← `domain` (state machine, crash policy, reconcile decisions; no I/O) ← `app` (commands, per-instance queues,
  jobs, scheduler; reaches the outside only through ports) ← `infra` (Docker client, SQLite, HTTP clients, which
  implement the ports) and `api` (Fastify routes, SSE, MCP, which call `app`).
- **`NodeRuntime` port.** `app` reaches Docker only through it. An in-memory fake implements it for tests. It is an
  in-process interface, not a network contract; there is no remote agent.
- **Core id.** Every container and volume a Core creates carries the label `io.github.vinh466.gamewarden.core` with
  that Core's id, and a Core lists, inspects and changes only resources with its own id. Two Cores can share one
  host (the dev stack of [ADR-0011](0011-delivery-and-lean-ci.md)).
- **No adoption.** Core does not take over containers it did not create, including the standalone Palworld server;
  moving a world into Core goes through the game's backups.

## Consequences

- Scaling stays vertical, on one host: resource limits per instance and one SteamCMD download at a time
  (REQ-LC-002). Several hosts need a new ADR that supersedes this one and changes the vision (ADR-0004). The port
  makes that cheaper, not free.
- When Core is down, the panel, MCP and schedules pause; game servers keep running (REQ-LC-008) and Core
  reconciles when it is back.
- Game-specific behaviour lives in images and adapters, never in Core branches on a game id
  ([ADR-0008](0008-adapter-and-image-contract.md)).
- [Architecture overview](../architecture/overview.md) describes the modules, ports and flows.
