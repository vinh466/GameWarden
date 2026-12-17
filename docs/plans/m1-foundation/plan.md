# M1 — Foundation

## Goal

The code base exists and ships: a pnpm workspace with checks in CI, a Core that starts, keeps a database and answers
`/api/v1/health`, a Core image published by release and `edge` workflows, and the dev stack running on the game host.

## Scope

- In: workspace, CI, Core skeleton, database and migrations, Core image, deploy files, release and `edge` workflows.
- Out: any instance logic (M2), the panel (M4).

## Requirements

REQ-OPS-001, REQ-OPS-002 (database copy), REQ-OPS-003, REQ-OPS-007 (dev stack files), REQ-IMG-001 (fake game
published), REQ-QUAL-006.

## Packets

| Packet | Goal | Depends on | Size | State |
| --- | --- | --- | --- | --- |
| [M1-01](packets/M1-01-workspace.md) | Workspace scaffold, lint with layer rule, tests | — | M | done (2026-12-17) |
| [M1-02](packets/M1-02-ci.md) | CI workflow: `pnpm check`, container tests | M1-01 | S | done (2026-12-17) |
| [M1-03](packets/M1-03-core-server.md) | Config, Fastify, health, errors, OpenAPI, redaction base | M1-01 | M | done (2026-12-17) |
| [M1-04](packets/M1-04-database.md) | SQLite, migrations with every MVP table, snapshot | M1-03 | M | done (2026-12-17) |
| [M1-05](packets/M1-05-image-and-deploy.md) | Core image, `gw`, prod and dev Compose, pull timer | M1-04 | M | done (2026-12-17) |
| [M1-06](packets/M1-06-release-workflows.md) | Core release, `edge`, fake game published | M1-02, M1-05 | M | done (2026-12-17) |

Order: M1-01, then M1-02 and M1-03 in parallel, then M1-04, M1-05, M1-06.

## Release

`v0.1.0`, data contract `Clean start` (first release). The last packet's PR adds `deploy/release-notes/v0.1.0.md`.
Owner: tag `images/fake-game/v0.1.0` and `v0.1.0`; make new GHCR packages public if needed
([guide](../../guides/versioning-and-release.md)); install the dev stack on the game host from `deploy/README.md`.

## Done when

- Every packet is done; CI is green on `main`.
- On the game host: `curl http://127.0.0.1:8381/api/v1/health` answers with an `edge-…` version, and the pull timer is
  active (`systemctl list-timers gamewarden-dev-pull.timer`).

## Log

See [log.md](log.md).
