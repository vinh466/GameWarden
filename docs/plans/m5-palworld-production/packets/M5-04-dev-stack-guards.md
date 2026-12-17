# M5-04: Dev stack guards

- **Milestone:** [M5](../plan.md) · **Depends on:** M2-11 · **Size:** S · **Risk:** low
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

## Out of scope

- Players-based idle detection `[A]` later.
