# M2 — Engine

## Goal

Core manages game servers without a panel: adapters, the lifecycle rules, Docker, queues and jobs, commands,
reconcile, access control, REST, live events and console, proven end to end with the fake game.

## Scope

- In: everything in the packets below.
- Out: MCP and introspection (M3), the panel (M4), schedules, image updates and Palworld image changes (M5).

## Requirements

REQ-AD-001, REQ-AD-002, REQ-AD-003, REQ-AD-006, REQ-LC-001 to REQ-LC-010, REQ-ACC-001 to REQ-ACC-004, REQ-VIS-001
to REQ-VIS-004 (server side), REQ-OPS-007 (Core-id scoping), REQ-QUAL-005, REQ-QUAL-006.

## Packets

| Packet | Goal | Depends on | Size | State |
| --- | --- | --- | --- | --- |
| [M2-01](packets/M2-01-adapters.md) | Adapter schema, loader, fake-game and Palworld adapters | M1-03 | M | done (2026-12-17) |
| [M2-02](packets/M2-02-domain.md) | State, crash policy, converge plan, spec hash | M1-01 | M | done (2026-12-17) |
| [M2-03](packets/M2-03-docker-client.md) | Docker Engine API client | M1-01 | L | done (2026-12-17) |
| [M2-04](packets/M2-04-runtime.md) | NodeRuntime, DockerRuntime, FakeRuntime | M2-02, M2-03 | M | done (2026-12-17) |
| [M2-05](packets/M2-05-queue-jobs-events.md) | Queues, job runner, events, activity | M1-04, M2-04 | L | done (2026-12-17) |
| [M2-06](packets/M2-06-commands.md) | Commands, job kinds, converge execution | M2-01, M2-05 | L | done (2026-12-17) |
| [M2-07](packets/M2-07-reconciler.md) | Reconciler, Core start and shutdown | M2-06 | M | done (2026-12-17) |
| [M2-08](packets/M2-08-access.md) | Allow-list, first run, sessions, tokens | M2-05 | L | done (2026-12-17) |
| [M2-09](packets/M2-09-rest-api.md) | REST API | M2-07, M2-08 | L | done (2026-12-17) |
| [M2-10](packets/M2-10-sse-console.md) | Live events and console | M2-09 | L | done (2026-12-17) |
| [M2-11](packets/M2-11-e2e.md) | End-to-end suite with real Docker | M2-10 | M | done (2026-12-18) |

Order: M2-01, M2-02 and M2-03 can run in parallel; then M2-04, M2-05; then M2-06 and M2-08 in parallel; then M2-07,
M2-09, M2-10, M2-11.
High-risk packets (M2-03, M2-05, M2-06, M2-07, M2-10) get a review before merge.

## Release

`v0.2.0`, `Clean start` allowed (pre-1.0, ADR-0011). Owner: tag; the dev stack picks up `edge` by itself.

## Done when

- Every packet is done; CI green on `main` including the container tier.
- On the dev stack: the first-run token from `docker logs gamewarden-dev-core`, `/setup` with curl, then a fake-game
  instance created and started through the API reaches `running` (the [M2 log](log.md) records the commands used).

## Log

See [log.md](log.md).
