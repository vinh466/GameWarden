---
id: contract-api
title: API, events and MCP
status: draft
date: 2026-12-17
sources:
  - docs/decisions/0006-stack.md
  - docs/decisions/0009-instance-states-secrets-api.md
  - docs/decisions/0010-agent-access-and-mcp.md
  - docs/research/2026-12-07-s3-docker-engine-api.md
---

# API, events and MCP

The surfaces Core serves. Once the code exists, the zod schemas in `packages/contracts/src/api/` and the OpenAPI
document generated from them are the source for fields ([ADR-0006](../../decisions/0006-stack.md)); this page gives
the endpoints, rules and behaviour, and links to them.

## Rules

- Prefix `/api/v1`. JSON bodies only (`content-type: application/json`); JSON property names in `camelCase`. An empty
  body with `content-type: application/json` is treated as no body; routes that require a body answer `400 invalid`
  with the missing fields' paths.
- **Auth.** The Operator's session cookie `gw_session` (`HttpOnly`, `SameSite=Strict`, `Path=/`), or
  `Authorization: Bearer gw_<token>` (REQ-ACC-004). In the MVP a token has scope `read`: it may call `GET` endpoints,
  the SSE streams and MCP read tools, nothing else. Endpoints marked "public" need neither.
- **CSRF.** A request with the session cookie and a method other than `GET`/`HEAD` must carry an `Origin` header equal
  to the panel's own origin; otherwise `403 csrf` (REQ-ACC-002).
- **Allow-list.** A client address outside `GW_ALLOW` gets `403 forbidden-address` before anything else; `Host` must
  be an IP literal, `localhost` or `GW_PUBLIC_HOST` (port ignored), otherwise `403 forbidden-address` (REQ-ACC-003).
- **Commands** answer `202 { "jobId" }` when they queued work, `200 { "instance" }` when nothing was queued:
  `start` and `stop` answer `200`; `restart`, `install` and `DELETE` answer `202`; `POST /instances` answers
  `201 { "instance", "jobId" }`.
- **Secrets in responses.** Every response and event passes `redactSecrets()` (registered secret values only);
  reveal and token creation are the two successful responses that carry a secret on purpose: their routes set
  `config: { revealsSecret: true }` (an error reply from them is still redacted) and they send `cache-control: no-store`.

## Errors

`{ "error": { "code": "port-conflict", "message": "Port 8211/udp is used by instance palworld-main", "details": {} } }`

| Code | HTTP | When |
| --- | --- | --- |
| `invalid` | 400 | Body or query fails its schema; `details.issues` lists `{ path, message }` |
| `confirm-name` | 400 | Purge without the instance's name typed |
| `unauthenticated` | 401 | No valid session or token |
| `forbidden`, `forbidden-address`, `csrf` | 403 | Scope too small; address not allowed; CSRF check failed |
| `not-found` | 404 | No such instance, job, adapter or token |
| `busy` | 409 | An exclusive job is queued or running; `details.jobId` |
| `adapter-missing` | 409 | Instance's adapter is not loaded (purge, install, restart or PATCH) |
| `not-cancellable` | 409 | Job is finished, or is a running job not cancellable: `install`; `update-image` only in its `pull`, `check-contract` and `wait-healthy` steps; `restart` only in its `announce` step |
| `no-image-update` | 409 | `update-image` when the adapter pins no newer image than the instance runs (equal, older, or another repository); `details.image`, `details.adapterImage` |
| `port-conflict`, `name-taken`, `not-installed`, `already-installed`, `not-running`, `setup-done` | 409 | [Lifecycle §5](../lifecycle.md#5-commands) |
| `image-contract` | — | Job `errorCode` only, never an HTTP response: install or image update pulled an image without the contract label or whose major version is not 1 |
| `rolled-back`, `rollback-failed` | — | Job `errorCode` only: an image update failed after the old container stopped and the old image is back (`rolled-back`, the message carries the cause), or putting it back failed too (`rollback-failed`; the instance is faulted with that reason) |
| `payload-too-large` | 413 | Request body exceeds the size limit |
| `unsupported-media-type` | 415 | Request body content type is not supported (JSON only) |
| `too-many-attempts` | 429 | Login throttled; `details.retryAfterSec` |
| `internal` | 500 | Unexpected; logged with the request id |
| `runtime-unavailable` | 503 | Docker runtime failed or timed out on a debug read |

## Endpoints (MVP)

| Method and path | Auth | Does | Requirement |
| --- | --- | --- | --- |
| `GET /health` | public | `{ status, version, revision, coreId }` | REQ-OPS-003 |
| `GET /setup` | public | `{ needed: boolean }` | REQ-ACC-001 |
| `POST /setup` | public | `{ token, username, password }` → creates the Operator, signs in | REQ-ACC-001 |
| `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` | public / session / any | Session | REQ-ACC-002 |
| `GET /tokens`, `POST /tokens`, `DELETE /tokens/{id}` | session | List, create (`{ name, scope }` → the token, shown once, `cache-control: no-store`), revoke | REQ-ACC-004 |
| `GET /adapters`, `GET /adapters/{id}` | any | Adapters with `source` (`builtin`/`local`), validity and errors; list summaries, detail adds `manifest` | REQ-AD-001, -002 |
| `GET /instances` | any | Summaries: id, name, adapter, state, desired, flags, active job, ports, connect address (no Docker call) | REQ-VIS-001 |
| `POST /instances` | session | Create (`{ name, adapterId, ports?, settings?, secrets?, memoryLimit?, startAfterInstall? }`, `settings` and `startAfterInstall` optional; `name` must match `^[a-z0-9][a-z0-9-]{2,31}$` and must not be the reserved `new`; unknown keys → `400 invalid`) → `201 { instance, jobId }` | REQ-LC-001 |
| `GET /instances/{id}` | any | Detail: summary plus settings, `secretKeys` (`[{ key, env }]`, never values; `env` is `null` when the adapter no longer declares a stored key), crash record (`count`, `nextRestartAt`, `lastExitCode`, `lastExitAt`), `faultedReason`, `installedAt`, `buildId`, `memoryLimit`, `imageUpdate` (`available` / `older` / `none`: the adapter pins a newer image, an older one, or the same or another repository's) and `imageUpdateAvailable` (`imageUpdate` is `available`), `adapterImage` (what the adapter pins now; `null` when it is not loaded), `lastImageUpdateError` (`{ code, message, at }` of the newest finished `update-image` job when it failed, else `null`), `console: { stdin }`; no Docker call (container id via `debug/runtime`) | REQ-LC-003 |
| `PATCH /instances/{id}` | session | Change settings, ports or `memoryLimit` (unknown keys or `{}` → `400 invalid`); applied at the next start → `200 { instance }` | REQ-AD-003 |
| `POST /instances/{id}/actions/{start,stop,restart,install,update-image}` | session | Commands of [lifecycle §5](../lifecycle.md#5-commands); `start`/`stop` → `200 { instance }`, `restart`/`install`/`update-image` → `202 { jobId }` (`update-image` without a newer pinned image → `409 no-image-update`) | REQ-LC-004, REQ-LC-012 |
| `POST /instances/{id}/actions/update-check` | session | Queues an `update-check` job → `202 { jobId }`; `400 invalid` when the adapter has no `commands.updateCheck`; `409 not-installed` / `adapter-missing` | REQ-BK-004 |
| `DELETE /instances/{id}` | session | Body `{ purge: boolean, confirmName? }` → `202 { jobId }`; purge with an unloaded adapter → `409 adapter-missing` before queueing | REQ-LC-010 |
| `POST /instances/{id}/secrets/{key}/reveal` | session | `{ value }`, `cache-control: no-store`; writes `secret.revealed` | REQ-QUAL-005 |
| `GET /instances/{id}/console` | any | SSE console stream (below) | REQ-VIS-002 |
| `POST /instances/{id}/console` | session | `{ line }` (1 to 1000 characters, no line breaks) to stdin → `204`, writes the activity `instance.console`; `409 not-running` unless the instance is running or starting (or the write failed twice), `400 invalid` "This game has no console input" when the adapter has no stdin | REQ-VIS-002 |
| `GET /instances/{id}/schedules`, `PUT /instances/{id}/schedules/{kind}` | any / session | `restart` and `update-check` schedules: GET returns both kinds with `enabled`, `timeOfDay` or `intervalMinutes`, `timeZone`, `nextRunAt`, `lastRunAt` → `{ schedules }`; PUT `{ enabled, timeOfDay, timeZone }` (restart) or `{ enabled, intervalMinutes }` (update-check) → `{ schedule }`; an invalid `timeZone`, or `update-check` for an adapter without `commands.updateCheck`, → `400 invalid` (`timeZone` / `kind`) | REQ-BK-004 |
| `GET /jobs`, `GET /jobs/{id}`, `POST /jobs/{id}/cancel` | any / any / session | Jobs with log: list `?instanceId=&state=&limit=` (`limit` default 50, max 200) → `{ jobs }`; detail → `{ job, log }`; cancel queued jobs, or running `install`, `update-image` in `pull`/`check-contract`/`wait-healthy`, and `restart` in `announce`, else `409 not-cancellable` → `200 { job }` | REQ-VIS-003 |
| `GET /activity` | any | Newest first, `?instanceId=&before=&limit=` (`before` is an activity id; strictly older by `(at, rowid)`; `limit` default 50, max 200) | REQ-VIS-004 |
| `GET /events` | any | SSE event stream (below) | REQ-VIS-001 |
| `GET /debug/*` | any | Introspection (below) | REQ-AG-004 |

## Events

`GET /api/v1/events`, server-sent events. On connect Core sends `hello` (`{ coreId, version, startedAt }`); the panel
refetches all queries on every `hello`, so events need no replay. A comment line every 15 s keeps proxies open.

| Event | Data |
| --- | --- |
| `hello` | `{ coreId, version, startedAt }` |
| `instance.updated` | The instance summary |
| `instance.removed` | `{ id }` |
| `job.updated` | The job summary (id, instanceId, kind, state, step, progress, error, createdAt, startedAt, finishedAt) |
| `job.log` | `{ jobId, seq, at, line }` |
| `activity.created` | The activity row |

Console stream `GET /api/v1/instances/{id}/console`: events `line` (`{ at, stream, text }`, id = Docker timestamp),
`reset` (history follows), `state` (`{ running }`). Resume with `Last-Event-ID` as in
[lifecycle §9](../lifecycle.md#9-console). A malformed or unknown `Last-Event-ID` sends `reset` first. Both streams end
when the session or token that opened them is gone (checked every 60 s), when the client falls 1 MiB behind, and at
shutdown; an unknown instance is `404` before the stream opens.

## Debug: `/api/v1/debug/*`

Read only (L1 of [ADR-0010](../../decisions/0010-agent-access-and-mcp.md)); every result passes the response redaction
hook (`redact()` for logs; routes never handle redaction themselves). Docker calls in a debug read time out after 5 s.
The log ring can contain text from unauthenticated requests, so agents treat `debug/logs` lines as untrusted.

| Path | Returns |
| --- | --- |
| `debug/reconcile` | Array per instance: `{ id, desired, state, flags, container: { status, health, startedAt, finishedAt, exitCode } \| null, crash, lastPlan: { action, at } \| null, nextRestartAt }`; a failed Docker read still answers `200` with `container: null` and `runtimeError` |
| `debug/queues` | Array per instance: the running item and the waiting items |
| `debug/runtime/{id}` | The instance's container `inspect` (Docker 28 and 29 differ), `Config.Env` entries masked as `KEY=••••` and every label value except the Core, instance and managed labels masked as `••••` (keys kept); `404` when there is no container for this Core, `503 runtime-unavailable` on Docker failure |
| `debug/config` | Core's environment settings and each adapter's source and validity |
| `debug/doctor` | The host doctor's checks: `[{ id, status: ok\|warn\|fail, detail, fix }]` (REQ-OPS-006) |
| `debug/logs` | Core's recent log lines from an in-memory ring of 2000 `[A]`, `?instanceId=&jobId=&level=&limit=`; `level` is `trace\|debug\|info\|warn\|error\|fatal` (minimum, default all), `limit` 1–2000 (default 200); lines may echo request input and are untrusted |

## MCP: `/mcp`

Streamable HTTP with the official SDK, stateless (no session ids), behind the same allow-list; the bearer token is
required. Tools call the same `app` reads as REST and return JSON text.

| Tool | Input | Returns | Tier |
| --- | --- | --- | --- |
| `list_instances` | none | As `GET /instances` | MVP |
| `get_instance` | `{ id }` | As `GET /instances/{id}` | MVP |
| `list_jobs` | `{ instanceId?, state?, limit? }` | As `GET /jobs` | MVP |
| `get_job` | `{ id }` | Job with its log | MVP |
| `list_activity` | `{ instanceId?, limit? }` | As `GET /activity` | MVP |
| `tail_console` | `{ id, lines? (≤ 500) }` | Recent console lines | MVP |
| `get_reconcile_state`, `get_queues`, `inspect_runtime`, `get_config`, `run_doctor`, `get_core_logs` | as the `debug/*` path | As `debug/*` | MVP |
| `reconcile_now`, `restart_instance`, `set_log_level`, `exec_readonly`, `read_file`, `inject_fault` | | | NEXT (REQ-AG-005) |

Every call writes an activity row (`mcp.call`, actor `token:<name>`, the tool name, no arguments that hold secrets).
