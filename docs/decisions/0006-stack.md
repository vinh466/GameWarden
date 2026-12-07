---
id: ADR-0006
title: Node.js 26 and TypeScript stack for Core, panel and images
status: accepted
date: 2026-12-07
deciders: owner
supersedes: none
sources:
  - archive/v1/PRD.md
  - docs/plans/p2-architecture/plan.md
  - docs/research/2026-12-07-s5-existing-images.md
  - https://github.com/nodejs/Release/blob/main/schedule.json
---

# ADR-0006: Node.js 26 and TypeScript stack for Core, panel and images

## Context

- The rebuild is full-stack Node.js / TypeScript (owner, 2026-12-07; ADR-0001). PRD §9 proposed a stack; the
  [P2 plan](../plans/p2-architecture/plan.md) adjusted it for ADR-0002 (SQLite + Kysely) and ADR-0005 (own images).
- Node.js release schedule (`nodejs/Release` `schedule.json`, read 2026-12-07): Node 26 "Lithium" is LTS since
  2026-10-28, maintenance from 2027-10-20, end of life 2029-04-30; Node 24 ends 2028-04-30. Latest releases on
  nodejs.org on 2026-12-07: v26.14.0 and v24.23.0. The dev machine has Node 24.18.0 and pnpm 11.12.0.
- Seen on npm on 2026-12-07 (`npm view`), for reference, not pins: fastify 5.12.8, zod 4.6.7,
  fastify-type-provider-zod 7.0.0, @fastify/swagger 9.9.5, react 19.3.1, vite 8.4.1, @tanstack/react-router 1.171.0,
  @tanstack/react-query 5.108.6, vitest 5.1.2, typescript 7.0.2 and pnpm 12.26.0 (MIT); @playwright/test 1.65.2 and
  dockerode 5.0.1 (Apache-2.0).
- Image facts: [S5 note](../research/2026-12-07-s5-existing-images.md).

## Options

Per area, the proposal against its alternative, as listed in the P2 plan:

1. **Runtime:** Node 26 LTS (longest support) or Node 24 LTS (already installed, a year less support).
2. **Repo:** pnpm workspaces or npm workspaces.
3. **API:** Fastify 5 + zod + OpenAPI 3.1 (mature, typed schemas to an OpenAPI document) or Hono + `@hono/zod-openapi`.
4. **Realtime:** Server-Sent Events with console input over REST, or WebSocket.
5. **Docker:** the Docker Engine API over the socket, or the Docker CLI.
6. **Panel:** React + Vite + TanStack Router/Query with a client generated from OpenAPI.
7. **Tests:** Vitest; the fake-game image for integration tests; Playwright for the panel.
8. **Images:** our own Debian slim base with SteamCMD, published to GitHub Container Registry, or a community
   SteamCMD base and Docker Hub.

## Decision

The proposals of the P2 plan, all of them, by the owner on 2026-12-07: "ok hết, merge đi, chạy S1 luôn".

- **Runtime:** Node.js 26 LTS, TypeScript strict, ES modules.
- **Repo:** pnpm workspaces: `apps/core`, `apps/panel`, `packages/contracts`, `adapters/`, `images/`.
- **API:** Fastify 5 with zod schemas and an OpenAPI 3.1 document generated from them.
- **Realtime:** Server-Sent Events from Core to the panel; console input and every other command over REST.
- **Database:** SQLite + Kysely (ADR-0002); the driver is chosen by spike S2.
- **Docker:** Core talks to the Docker Engine API over the socket; the client library (`dockerode` or a thin client of
  our own) is chosen by spike S3.
- **Panel:** React + Vite + TanStack Router and TanStack Query, with the API client generated from the OpenAPI
  document. The UI kit is not decided here; it is chosen with the panel scaffold `[A]`.
- **Tests:** Vitest for unit and integration tests, the fake-game image for container tests, Playwright for the panel.
- **Images:** built from `debian:trixie-slim` pinned by digest with SteamCMD installed in our Dockerfile, `tini` as
  PID 1, a non-root user (S5 recommendation); published to GitHub Container Registry; tags `<game>:<image-version>`.

Exact versions are pinned in the lockfile when the code starts, not here.

## Consequences

- P2 spikes S2 and S3 run on Node 26; the dev machine needs Node 26 next to Node 24 (installed by the spike, not
  system-wide) `[A]`.
- The docs CI keeps Node 24 until the code CI exists; both run `scripts/check-docs.ts`.
- An OpenAPI document becomes a contract (T3): its first version is written with the architecture in P2.
- SSE means the panel re-fetches after a reconnect (v1 harvest, rule 8); no WebSocket server is needed.
- GHCR ties image publishing to GitHub; moving registries later means re-tagging, which is cheap `[A]`.
