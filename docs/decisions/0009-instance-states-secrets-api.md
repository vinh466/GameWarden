---
id: ADR-0009
title: Instance states, secrets and the API surface
status: accepted
date: 2026-12-16
deciders: owner
supersedes: none
sources:
  - archive/v1/PRD.md
  - docs/plans/p2-architecture/log.md
  - docs/research/2026-12-07-s3-docker-engine-api.md
---

# ADR-0009: Instance states, secrets and the API surface

## Context

- PRD §6 lists instance states `not-installed → installing → stopped ⇄ starting → running → stopping → stopped`,
  plus `updating` and `faulted`; a busy badge comes from the instance's active job (v1 OQ-15), and `faulted` survives a
  restart of Core or the host (v1 OQ-16).
- Core holds secrets: generated server and admin passwords, API tokens (REQ-QUAL-005).
- Spike S3: console output comes from Docker `logs` with a timestamp cursor; an SSE event id can be Docker's log
  timestamp ([S3 note](../research/2026-12-07-s3-docker-engine-api.md)).
- The owner accepted D4 to D7 on 2026-12-15 ([P2 log](../plans/p2-architecture/log.md)). For D4 the owner added:
  "giả định là (a) đi, khi làm cần tốt uu hiệu quả hơn thì cứ giả định và làm tiếp" ("assume (a); if something better
  turns up while building, assume it and carry on").

## Options

The agent's proposals (a) were accepted for each; the alternatives are kept in the P2 log's list.

## Decision

By the owner on 2026-12-15:

- **D4. States.** The PRD's states above, with `busy` as a badge from the active job, not a state. The desired state
  has two values, `running` and `stopped`. The agent may refine the states while building, recording the change in
  [the architecture](../architecture/overview.md#instance-state).
- **D5. Secrets.** Stored in Core's SQLite file, which has file mode 600; passed to containers as environment
  variables; never written to logs, API responses or MCP results (REQ-QUAL-005). API tokens are stored hashed.
- **D6. API.** REST under `/api/v1`, described by an OpenAPI document generated from zod (ADR-0006). Server-sent
  events at `/api/v1/events` (state, jobs, activity) and `/api/v1/instances/{id}/console` (console lines) `[A]` that
  both sit under `/api/v1`; the log names them `/events` and `/instances/{id}/console`.
- **D7. Docker.** Core needs Docker Engine API 1.47 or later.

## Consequences

- The [data model](../architecture/data-model.md) and the [API contract](../architecture/contracts/api.md) follow these.
- Backups of `core.db` contain secrets in clear; they stay in the data root with the same file mode.
- Moving secrets to an encrypted store later is a new ADR.
