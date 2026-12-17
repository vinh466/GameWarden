# M2-09: REST API for instances, jobs, adapters and activity

- **Milestone:** [M2](../plan.md) · **Depends on:** M2-07, M2-08 · **Size:** L · **Risk:** medium
- **Requirements:** REQ-VIS-001, REQ-VIS-003, REQ-VIS-004, REQ-LC-001, REQ-LC-003, REQ-LC-004, REQ-LC-010, REQ-QUAL-005
- **Branch:** `feat/m2-09-rest-api`

## Goal

Everything the panel and scripts need over REST, typed by zod schemas and the generated OpenAPI document.

## Read first

- [API](../../../architecture/contracts/api.md): Rules, Errors, Endpoints (every row marked M2 below).
- [Lifecycle](../../../architecture/lifecycle.md): §5 (status codes for refusals).

## Paths

`packages/contracts/src/api/{instances.ts,jobs.ts,adapters.ts,activity.ts}`, `packages/contracts/generated/openapi.json`,
`apps/core/src/app/reads.ts`, `apps/core/src/api/routes/{instances.ts,jobs.ts,adapters.ts,activity.ts}`, tests.

## Spec

- Endpoints of the API page: `GET /adapters`, `GET /adapters/{id}`, `GET /instances`, `POST /instances`,
  `GET /instances/{id}`, `PATCH /instances/{id}`, `POST /instances/{id}/actions/{start|stop|restart|install}`,
  `DELETE /instances/{id}`, `POST /instances/{id}/secrets/{key}/reveal`, `GET /jobs`, `GET /jobs/{id}`,
  `POST /jobs/{id}/cancel`, `GET /activity`. Auth per the table.
- `reads.ts` builds read models (no Docker call on `GET /instances`; the stored state is enough):
  - **Summary**: `id, name, adapterId, adapterName, state, desired, flags, activeJob ({ id, kind, step, progress } or
    null), ports ([{ name, host, container, protocol }]), connectAddress, image, updatedAt`. `connectAddress` =
    `<GW_PUBLIC_HOST>:<first published port>` or `null` when `GW_PUBLIC_HOST` is empty.
  - **Detail**: summary plus `settings`, `secrets` (`[{ key, env }]`, never values), `crash` (`count, nextRestartAt,
    lastExitCode, lastExitAt`), `faultedReason`, `installedAt`, `buildId`, `memoryLimit`, `imageUpdateAvailable`
    (false until M5-03), `console: { stdin }`.
  - **Adapter list**: `id, name, supportLevel, source, valid, errors` (invalid local files included with their issues).
- Every response passes `redact()`. Reveal answers `{ value }` and writes `secret.revealed`.
- Commands answer `202 { jobId }` or `200 { instance }` (lifecycle §5); `POST /instances` answers
  `201 { instance, jobId }`.
- `pnpm gen` updates `openapi.json`.

## Tests

`*.api.test.ts` with `inject`, `FakeRuntime`, a temporary database and a session cookie from a test helper:

- create → 201; the list shows `installing` with the active job; after the fake install, `stopped`.
- start → 202; stop during an install → `409 busy` with `details.jobId`.
- `DELETE` with `purge: true` and a wrong `confirmName` → `400 confirm-name`.
- reveal with a session → the value and an activity row; with a read token → 403.
- Seeded secrets: after create, install, start and a job list, no secret value appears in any `GET` response body.
- `GET /jobs/{id}` returns the log; `POST /jobs/{id}/cancel` on a queued job → `cancelled`.
- `GET /activity?instanceId=` is newest first and paginates with `before`.

## Done when

- `pnpm check` passes, including `gen:check`.

## Preflight additions (2026-12-17)

Decided by the orchestrator after a spec review before dispatch; they override the Spec above where they differ.

- `start` and `stop` answer `200 { instance }` (converge is not a job); `restart`, `install` and `DELETE` answer
  `202 { jobId }`; `POST /instances` answers `201 { instance, jobId }`.
- Redaction: responses and events pass `redactSecrets()` (registered secret values only, added to
  `shared/redact.ts`); key-based masking (`/password|secret|token/i`) applies to logs only, because it would mask
  fields such as `token` and `secretKeys`. The Detail field is `secretKeys: [{ key, env }]` (never values). Reveal and
  token creation are the two responses that carry a secret on purpose: they skip redaction and send
  `cache-control: no-store`.
- Detail has no Docker call: `health` comes from the stored state and flags; no `containerId` (use `debug/runtime`).
- `DELETE` with `purge: true` when the instance's adapter is not loaded → `409 adapter-missing` before anything is
  queued (follow-up of M2-06); the job-level failure stays as a second guard.
- `POST /jobs/{id}/cancel` works on queued jobs and on `install` and `update-image` while running; any other job, or a
  finished one → `409 not-cancellable`.
- `GET /activity`: `before` is an activity id; the next page is strictly older by (`at`, `rowid`); `limit` defaults to
  50, maximum 200. Paths add `apps/core/src/infra/db/repos/activity.ts`.
- Reuse `InstanceSummarySchema`, `JobSummarySchema`, `ActivityRowSchema` from `contracts/src/events.ts` and the
  existing `toSummary`. `POST /instances` accepts optional `secrets` (user-supplied values, M2-06 rules) and
  `memoryLimit` (`^\d+[mg]$`).
- Update `docs/architecture/contracts/api.md` to match: start/stop status, the Detail fields, the error codes
  `adapter-missing` and `not-cancellable`, `before`/`limit`.

## Out of scope

- SSE and console (M2-10); schedules and image update endpoints (M5).
