---
id: contract-api
title: API, events and MCP
status: draft
date: 2026-12-16
sources:
  - docs/decisions/0006-stack.md
  - docs/decisions/0009-instance-states-secrets-api.md
  - docs/decisions/0010-agent-access-and-mcp.md
  - docs/research/2026-12-07-s3-docker-engine-api.md
---

# API, events and MCP

The surfaces Core serves. The OpenAPI document generated from zod is the source for REST once the code exists
([ADR-0006](../../decisions/0006-stack.md)); this page gives the shape and the rules, not the field lists.

## REST: `/api/v1`

- Resources: `instances`, `instances/{id}/actions/{start|stop|restart|update}`, `jobs`, `adapters`, `activity`,
  `tokens`, `settings`, `debug/*`.
- A command answers `202` with the job id, or the current state when there is nothing to do; its progress comes over
  SSE.
- Errors: one JSON shape with a stable `code`, a message and, for validation, the path of the bad field.
- Auth: the Operator's session cookie, or `Authorization: Bearer <token>` (REQ-ACC-004).

## Events: server-sent events

- `/api/v1/events`: instance state, job progress, activity. After a reconnect the panel fetches again (ADR-0006).
- `/api/v1/instances/{id}/console`: console lines; the event id is Docker's log timestamp, so `Last-Event-ID` resumes
  without gaps or repeats (S3).
- Console input is REST: `POST /api/v1/instances/{id}/console` with one line.

## Debug: `/api/v1/debug/*`

Read only (L1 of [ADR-0010](../../decisions/0010-agent-access-and-mcp.md)), REQ-AG-004:

| Path | Returns |
| --- | --- |
| `debug/reconcile` | Per instance: desired, actual, health, the last plan and when it ran |
| `debug/queues` | Queued and running work per instance |
| `debug/runtime/{id}` | `docker inspect` of the instance's container, redacted |
| `debug/config` | Core settings and adapter in use, redacted |
| `debug/doctor` | The host doctor's checks (REQ-OPS-006) |
| `debug/logs` | Core's recent log lines, filterable by instance and job |

## MCP: `/mcp`

Streamable HTTP, same bind and allow-list as the API, a token with scope `read` or `dev`. Tools call the same `app`
commands and reads as REST.

| Tools | Scope | Tier |
| --- | --- | --- |
| List and get instances, jobs, job logs, activity, console tail; every `debug/*` read | `read` | MVP (REQ-AG-001) |
| Reconcile now, restart an instance, set the log level, `exec` a read-only command, read a file in an instance's volume, inject a fault (dev Core only) | `dev`, while dev mode is on | NEXT (REQ-AG-005) |
| Purge, restore, delete volumes, change secrets | none: panel only | — |

Every call is in the activity feed with the token's name; every result passes the redaction step.
