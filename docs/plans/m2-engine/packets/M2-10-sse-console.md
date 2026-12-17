# M2-10: Live events and console

- **Milestone:** [M2](../plan.md) · **Depends on:** M2-09 · **Size:** L · **Risk:** high
- **Requirements:** REQ-VIS-001 (live), REQ-VIS-002
- **Branch:** `feat/m2-10-sse-console`

## Goal

The panel gets live changes over `/api/v1/events`, and each instance has a live console with history, resume without
gaps, and input when the game reads stdin.

## Read first

- [API](../../../architecture/contracts/api.md#events): Events.
- [Lifecycle](../../../architecture/lifecycle.md#9-console): §9.
- [S3 note](../../../research/2026-12-07-s3-docker-engine-api.md): "Console resume over SSE" and facts 8 to 13, 22.
- `spikes/s3/src/sse.ts`, `follower.ts`: working code to adapt.

## Paths

`apps/core/src/api/sse.ts`, `apps/core/src/api/routes/{events.ts,console.ts}`, `apps/core/src/app/console.ts`,
`apps/core/src/app/core.ts` (wire the console service), tests.

## Spec

- **SSE helper** `sse.ts`: `openSse(request, reply)` hijacks the reply, writes headers (`content-type:
  text/event-stream`, `cache-control: no-store`, `x-accel-buffering: no`), returns `send({ event, id?, data })`
  (data as one JSON line) and `onClose(fn)`; a `: keepalive` comment every 15 s; cleans up on client close.
- **`GET /api/v1/events`**: send `hello` (`coreId`, `version`, `startedAt`), then every bus event, redacted.
- **Console service** `app/console.ts`:
  - Per running instance one follower (`runtime.logs` with `follow`), started at Core start with `tail: 1000` and
    restarted after each container start (listen to `instance.updated` becoming `starting`).
  - Ring buffer of 1000 lines per instance; each line `{ id, at, stream, text }`, `id` = Docker timestamp text, with
    `~n` appended when the same timestamp repeats.
  - `subscribe(instanceId, lastEventId, send)`: lastEventId in the ring → replay the lines after it; older than the
    ring's first line → read the gap from `runtime.logs({ since: <lastEventId − 1 s>, follow: false })`, keep lines
    newer than it, then the ring; unknown or newer → `reset` then the ring. Then live lines.
- **`GET /api/v1/instances/{id}/console`**: SSE with `line`, `reset` and `state` events (API page).
- **`POST /api/v1/instances/{id}/console { line }`**: 1 to 1000 characters, no line breaks; `400 invalid` with message
  "This game has no console input" when the adapter's `console.stdin` is false; `409 not-running` unless running or
  starting; writes through a cached `runtime.stdin` handle (reopened on error). Activity `instance.console`
  (actor, the line).

## Tests

- `console.test.ts` (fake runtime): ring keeps the last 1000; resume cases: in ring, older than ring (gap read),
  unknown id → `reset`; repeated timestamps get `~1`, `~2`.
- `events.api.test.ts`: listen on `127.0.0.1:0`, read the stream with `fetch`; `hello` first; a command produces
  `instance.updated`.
- `console.docker.test.ts` (fake-game, real Docker through `DockerRuntime`): the stream shows `Game server ready`;
  `POST … { line: 'save' }` shows the save line; disconnect, push lines, reconnect with `Last-Event-ID` → no gap and
  no duplicate.

## Done when

- `pnpm check` and `pnpm test:docker` pass.

## Out of scope

- The panel's console view (M4-05).
