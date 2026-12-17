# M3-03: Introspection endpoints

- **Milestone:** [M3](../plan.md) · **Depends on:** M3-01, M3-02 · **Size:** M · **Risk:** low
- **Requirements:** REQ-AG-004
- **Branch:** `feat/m3-03-debug-api`

## Goal

`/api/v1/debug/*` shows Core's inner state, read only and redacted.

## Read first

- [API](../../../architecture/contracts/api.md#debug-apiv1debug): Debug.
- REQ-AG-004 in [agents](../../../product/requirements/agents.md).

## Paths

`packages/contracts/src/api/debug.ts`, `packages/contracts/generated/openapi.json`, `apps/core/src/app/reads.ts`,
`apps/core/src/app/reconciler.ts` (expose `lastPlan`), `apps/core/src/api/routes/debug.ts`, tests.

## Spec

- `GET debug/reconcile`: per instance `{ id, desired, state, flags, container: { status, health, startedAt,
  finishedAt, exitCode } | null, crash, lastPlan: { action, at } | null, nextRestartAt }`.
- `GET debug/queues`: `InstanceQueues.snapshot()`.
- `GET debug/runtime/{id}`: the container `inspect` (from the Docker client, `Config.Env` values replaced by `••••`,
  keys kept); `404` when there is no container.
- `GET debug/config`: Core's parsed config (all values; none are secret) and each adapter's `source`, `valid`, `errors`.
- `GET debug/doctor`: `runDoctor()`.
- `GET debug/logs?instanceId=&jobId=&level=&limit=` (limit ≤ 2000, default 200): the log ring.
- Auth `any` (session or read token). Everything through `redact()`.

## Tests

- `debug.api.test.ts` (fake runtime): each endpoint returns its shape; `runtime/{id}` has no env value; a read token
  gets 200.
- `debug.docker.test.ts` (REQ-AG-004 acceptance, core process helper): stop the instance's container with
  `docker stop` outside Core → `debug/reconcile` shows desired `running`, container `exited`, and `lastPlan.action` of
  `crash` or `wait` with `nextRestartAt` set (the planned start).

## Done when

- `pnpm check` and `pnpm test:docker` pass.

## Out of scope

- MCP (M3-04); write tools (REQ-AG-005, `NEXT`).
