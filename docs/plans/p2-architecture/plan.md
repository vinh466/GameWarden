# P2 — Architecture and stack

## Goal

Know enough, by running things, to write the MVP plan: the first game images work, the risky parts of the stack are
proven by spikes, the stack is decided in ADRs, and the architecture overview and adapter contract v2 are written.

## Scope

- In: research note S5; spikes S1–S4 and S6 written up as R2 notes with `GF-` facts; stack ADRs; `docs/architecture/`
  overview, data model sketch and adapter contract v2; test, versioning and release guides; registry, base image and
  tag scheme for the images (ADR-0005 leaves them to P2).
- Also in: spike S6, the Palworld image on Linux, usable on its own, so the owner can run a server for friends
  before Core exists (owner, 2026-12-15; [log](log.md)). Core later manages the same image and volumes.
- Out: product code beyond what a spike needs; milestones (P3); Valheim beyond the S1 image (moved out of the MVP by
  the owner, 2026-12-15).

## Requirements

Spikes check the riskiest MVP requirements first: REQ-IMG-001 to REQ-IMG-005, REQ-LC-002 to REQ-LC-009,
REQ-VIS-002, REQ-OPS-001; S6 also checks REQ-IMG-006.

## Stack proposals

From PRD §9, adjusted for ADR-0002 and ADR-0005. Accepted by the owner on 2026-12-07 and recorded as
[ADR-0006](../../decisions/0006-stack.md), which is the source from now on; this table is kept as the proposal.

| Area | Proposal | Alternatives | Checked by |
| --- | --- | --- | --- |
| Runtime | Node.js 26 LTS, TypeScript strict `[A]` LTS status | Node 24 LTS (on the dev machine today) | ADR |
| Repo | pnpm workspaces: `apps/core`, `apps/panel`, `packages/contracts`, `adapters/`, `images/` | npm workspaces | ADR |
| API | Fastify 5 + zod + OpenAPI 3.1 | Hono + `@hono/zod-openapi` | ADR |
| Realtime | Server-Sent Events; console input over REST | WebSocket | S3 |
| Database | SQLite + Kysely (ADR-0002); driver `node:sqlite` or `better-sqlite3` | — | S2 |
| Docker | Docker Engine API over the socket (`dockerode` or a thin client) | Docker CLI | S3 |
| Panel | React + Vite + TanStack Router/Query, client generated from OpenAPI; UI kit chosen in the ADR | — | ADR |
| Tests | Vitest; the fake-game image for integration tests; Playwright for the panel | — | ADR |
| Images | Debian slim base with SteamCMD, non-root, `tini` as PID 1; GitHub Container Registry; tags `<game>:<image-version>` | Ubuntu base; Docker Hub | S1, S5 |

## Packets

| Packet | Goal | Paths | Tier | State |
| --- | --- | --- | --- | --- |
| S5 | Survey existing Valheim, Palworld and SteamCMD images (licence, SteamCMD, stop, config, volumes, cadence) | [note](../../research/2026-12-07-s5-existing-images.md) | T1 | done (2026-12-07) |
| S1 | Fake-game and Valheim images; check every `GF-VALHEIM-` fact on Linux, graceful stop, save layout (Q-007) | [note](../../research/2026-12-07-s1-game-images.md), `images/` | T2 | done (2026-12-07) |
| S3 | Attach, console output, stdin and events with the Docker Engine API from Node | [note](../../research/2026-12-07-s3-docker-engine-api.md), `spikes/s3/` | T1 | done (2026-12-07) |
| S2 | SQLite driver under Kysely on the chosen Node | [note](../../research/2026-12-07-s2-sqlite-driver.md), `spikes/s2/` | T1 | done (2026-12-07) |
| S4 | Host shutdown and boot: containers stopped gracefully and brought back | [note](../../research/2026-12-07-s4-host-shutdown.md), `spikes/s4/` | T2 | done (2026-12-07) |
| S6 | Palworld image: check every `GF-PALWORLD-` fact on Linux; REST stop, readiness, saves on their own volume, a README and Compose example for standalone use | [note](../../research/2026-12-15-s6-palworld-image.md), `images/palworld/` | T2 | done (2026-12-15) |
| ADRs | Stack ADR from the table above, after the owner decides | [ADR-0006](../../decisions/0006-stack.md) | T3 | done (2026-12-07) |
| IMG-OPS | Host helpers for the standalone Palworld server: reboot settings, update check, scheduled restart, backup delivery | `images/palworld/extras/`, `images/palworld/README.md` | T1 | done (2026-12-15) |
| IMG-REL | CI build of every image; public GHCR release on `images/<game>/vX.Y.Z` tags | `.github/workflows/`, [versioning and release](../../guides/versioning-and-release.md) | T2 | done (2026-12-15) |
| Arch | Architecture overview, data model sketch, adapter contract v2; Palworld is the reference game; D1–D7 decided by the owner (log, 2026-12-15); single-host Core, agent access over MCP, delivery and lean CI (log, 2026-12-16) | [overview](../../architecture/overview.md), ADR-0007 to ADR-0011 | T3 | done (2026-12-16) |
| Guides | Testing, versioning and release guides from v1 docs/10 | [testing](../../guides/testing.md), [versioning and release](../../guides/versioning-and-release.md) | T1 | done (2026-12-07) |

Spikes run on the development machine with their own containers, volumes, ports and Compose project names; never the
owner's running stacks (P1 log, Q-002).

## Done when

- S1–S6 are closed R2 notes; every `GF-VALHEIM-` and `GF-PALWORLD-` fact is checked on Linux or still marked `[A]`
  with a reason.
- The stack ADRs are accepted.
- `docs/architecture/` holds the overview, the data model sketch and adapter contract v2.
- `node scripts/check-docs.ts` passes.

## Log

See [log.md](log.md).
