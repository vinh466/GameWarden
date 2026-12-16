---
id: data-model
title: Data model sketch
status: draft
date: 2026-12-16
sources:
  - docs/decisions/0002-sqlite-kysely.md
  - docs/decisions/0009-instance-states-secrets-api.md
  - docs/research/2026-12-07-s2-sqlite-driver.md
---

# Data model sketch

What Core stores and who owns it. A sketch for the first milestone: tables and their purpose, not columns. The schema
itself lives in the Kysely migrations once the code exists ([ADR-0002](../decisions/0002-sqlite-kysely.md)).

## Where state lives

| State | Home | Truth for |
| --- | --- | --- |
| What the Operator asked for | SQLite `core.db` | Desired state, settings, schedules, secrets |
| What exists | Docker, by label `io.github.vinh466.gamewarden.core` | Containers, their state and health |
| Worlds and game files | Docker volumes of each instance | Saves, server files |
| Console history | Memory, a ring buffer per instance, refilled from Docker `logs` | Recent console lines |
| Adapters | Built into the Core image, or JSON files in the data root | Game descriptions |

Core never stores what Docker already knows (container state, health) except as a cache for the panel.

## Tables

| Table | Holds | Notes |
| --- | --- | --- |
| `operator` | The one Operator: name, password hash | One row in the MVP (ADR-0003). |
| `session` | Login sessions | REQ-ACC-002. |
| `api_token` | Name, scope (`read` or `dev`), hash, created, last used, revoked | REQ-ACC-004; for agents and MCP (ADR-0010). |
| `setting` | Key and value: Core id, bind addresses, allow-list, dev mode end time | |
| `instance` | Id, name, adapter id, image reference, desired state, last known state, `faulted` reason, ports, settings (JSON), crash counter and window | The heart of Core. |
| `instance_secret` | Instance, key, value | In clear, protected by the file mode (D5). |
| `job` | Instance, kind (install, update, restart, update check, image update…), state, steps, progress, attempt, timestamps, error | A Core restart finds unfinished jobs here. |
| `job_log` | Job, sequence, time, line | Capped per job `[A]`. |
| `schedule` | Instance, kind (restart, update check), time, time zone, enabled, next run | REQ-BK-004. |
| `activity` | Time, actor, action, target, result, details (redacted) | Activity feed and audit (REQ-VIS-004, ADR-0010). |
| `outbox` | Event, destination, attempts, next try | REQ-NOT-001, `NEXT`. |

## Rules

From spike S2 ([note](../research/2026-12-07-s2-sqlite-driver.md)) and ADR-0009:

- One connection per process, WAL mode; `core.db` has file mode 600.
- 64-bit ids (such as SteamID64) as `TEXT`; booleans and dates are converted in repository code; large writes as
  multi-row inserts.
- Migrations only go forward. Core copies the database before running them
  ([overview](overview.md#core-start)).
- Ids are short readable slugs for instances (`palworld-main`) and random ids for jobs and tokens `[A]`.
