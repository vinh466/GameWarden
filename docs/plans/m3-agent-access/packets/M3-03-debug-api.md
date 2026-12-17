# M3-03: Introspection endpoints

- **Milestone:** [M3](../plan.md) · **Depends on:** M3-01, M3-02 · **Size:** M · **Risk:** medium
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

## Preflight additions (2026-12-17)

Decided by the orchestrator after a spec review against the merged code; they override the Spec above where they
differ. **Risk raised to medium** (secrets in Docker inspect, and a change to the response redaction hook).

- Routes never call `redact()`; responses rely on the `onSend` `redactSecrets()` hook (conventions: `redact` is for
  logs; key masking would turn `secretKeys` into `••••`).
- Fail-open fix in `api/server.ts`: the `onSend` hook today skips redaction for **any** response with
  `cache-control: no-store`. Replace that test with an explicit route flag `config: { revealsSecret: true }`, set only on
  the reveal and token-create routes (they still send `no-store`). Test: a route that sets `no-store` without the flag
  is redacted; mutation check — with the old header test back, that test fails.
- `debug/runtime/{id}`: new port `NodeRuntime.inspect(instanceId)` (the `api` layer may not import `infra`). Look up
  the instance row first (`404 not-found` if none); the container must carry both of this Core's labels, else `404`.
  `Config.Env` is masked as `KEY=••••` inside infra, before the value leaves it. The response schema is
  `z.record(z.string(), z.unknown())` because Docker 28 and 29 return different fields. The id is URL-encoded in the
  Docker path.
- Paths add `apps/core/src/app/ports.ts`, `apps/core/src/infra/docker/{client,runtime}.ts`,
  `apps/core/src/test/fake-runtime.ts`, `apps/core/src/api/server.ts` and `apps/core/src/main.ts` (wire the log ring
  and the doctor; `buildServer` requires both for the debug routes).
- The Docker test asserts that a non-secret env value (the fake game's `FAKE_WORLD`) shows as `••••`; it must fail
  with the Env masking removed (registered secrets are masked by `onSend` anyway, so testing only those proves
  nothing).
- Every Docker call in a debug read has a 5 s timeout. On failure `debug/reconcile` still answers `200` with
  `container: null` and `runtimeError: "<redacted message>"` for that instance; `debug/runtime/{id}` answers `503`
  with code `runtime-unavailable` (add it to the API page's error list; Paths add
  `docs/architecture/contracts/api.md`).
- Tests that wait for a crash restart poll every 250 ms for up to 8 s (the first planned restart comes 10 s after the
  crash; do not wait for it unless the test is about it).

## Out of scope

- MCP (M3-04); write tools (REQ-AG-005, `NEXT`).
