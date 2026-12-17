# M5-04: Dev stack guards

- **Milestone:** [M5](../plan.md) · **Depends on:** M2-11, M4-05 · **Size:** M · **Risk:** high
- **Requirements:** REQ-OPS-007
- **Branch:** `feat/m5-04-dev-guards`

## Goal

Servers on the dev stack cannot take the friends' server's memory: a default memory limit and an automatic stop.

## Read first

- REQ-OPS-007 in [operations](../../../product/requirements/operations.md).
- [Configuration](../../../architecture/configuration.md): `GW_DEFAULT_MEMORY_LIMIT`, `GW_AUTO_STOP_HOURS`.

## Paths

`apps/core/src/app/{reconciler.ts,spec.ts,reads.ts}`, `packages/contracts/src/api/instances.ts`,
`packages/contracts/generated/openapi.json`, `apps/panel/src/components/InstanceOverview.tsx`, i18n files, tests.

## Spec

- Check that `buildSpec` applies `GW_DEFAULT_MEMORY_LIMIT` (M2-06); add a test if missing.
- Auto-stop: when `GW_AUTO_STOP_HOURS > 0`, the 30 s sweep sets desired `stopped` (actor `system`) for a server
  `running` longer than that since `last_started_at`, queues a converge, and writes activity `instance.auto-stopped`.
- Read model: `autoStopAt` (or `null`); the panel shows "Stops automatically at <time>".

## Tests

- `reconciler.test.ts` (fake clock): with 4 h, a server started at 10:00 is stopped at 14:00, not before; with 0,
  never.

## Done when

- `pnpm check` passes.

## Preflight additions (2026-12-17)

Decided by the orchestrator after a spec review against the merged code; they override the Spec above where they
differ. **Risk raised to high** (rule: data ownership): the dev Core must never touch the friends' server.
**Depends on** M4-05 as well (`InstanceOverview.tsx` comes from it). Size M.

- Fail-open Core id: the dev Core gets `GW_CORE_ID` only from `.env`; with that line missing it runs as `main` and can
  recreate and mount the prod server's container and volumes. `deploy/dev/compose.yaml` sets
  `environment: { GW_CORE_ID: dev, GW_PORT: "8381" }` (overrides `.env`).
- `create` refuses with `409 name-taken` when a container or volume carrying this Core id and that instance id exists
  without a database row; the doctor reports such orphans as `fail` (`orphan-resources`). Paths add
  `deploy/dev/compose.yaml`, `apps/core/src/app/commands.ts`, `apps/core/src/infra/doctor.ts`.
- REQ-OPS-007 acceptance: a Docker test with two Core processes (ids `gw-test-a`, `gw-test-b`) on the same Docker:
  B creates, stops and purges all its instances; A's container keeps running and A's volumes remain. With the label
  checks disabled the test fails (state the mutation check in the PR).
- Memory: when a limit is set, `HostConfig.MemorySwap` equals `Memory` (otherwise swap adds as much again). Paths add
  `apps/core/src/infra/docker/runtime.ts`; Docker test reads both back.
- Auto-stop goes through the `stop` command (actor `system`), skipped while a job is active for that instance. Time
  counts from `lastStartedAt`, which every start resets, including crash restarts and recovery. `autoStopAt` is `null`
  unless desired is `running`. Test: not stopped at 13:59:59, stopped by the first sweep at or after 14:00.

## Out of scope

- Players-based idle detection `[A]` later.
