# M2-07: Reconciler and Core start

- **Milestone:** [M2](../plan.md) · **Depends on:** M2-06 · **Size:** M · **Risk:** high
- **Requirements:** REQ-LC-005, REQ-LC-006, REQ-LC-007, REQ-LC-008, REQ-LC-009
- **Branch:** `feat/m2-07-reconciler`

## Goal

Instances converge on their own: at Core start, on Docker events and every 30 s; crashes restart with back-off;
games survive a Core restart and come back after a host reboot.

## Read first

- [Lifecycle](../../../architecture/lifecycle.md): §4 notes under the plan table, §7 last paragraph, §8 triggers.
- [Overview](../../../architecture/overview.md): Core start, Host shutdown and boot.
- [S3 note](../../../research/2026-12-07-s3-docker-engine-api.md): events are triggers only.

## Paths

`apps/core/src/app/{reconciler.ts,startup.ts,core.ts}`, `apps/core/src/main.ts`, tests.

## Spec

- `core.ts`: `createCore(deps)` wires stores, runtime, clock, bus, queues, jobs, commands and the reconciler, and
  returns `{ commands, reads?, reconciler, stop() }`. `main.ts` builds it after migrations and before `listen`.
- `reconciler.ts`:
  - `start(coreStartedAt)`: queue a `converge` for every instance; subscribe to `runtime.events()` and queue a
    `converge` for the event's instance; on stream end or error, reconnect after 1, 2, 5, 10, 30 s (then every 30 s)
    and queue a full reconcile after reconnecting; every 30 s queue a `converge` for every instance.
  - Keeps per instance the last plan action and its time (`lastPlan`, read by `debug/reconcile` in M3-03).
  - `stop()`: cancels timers and the event stream. Never stops a game.
- `startup.ts` (`runStartup`): `jobs.markInterrupted()`; register stored secrets; then `reconciler.start(now)`.
  When a P11 `start` happens for an instance whose container exited before `coreStartedAt`, write activity
  `instance.recovered` (actor `system`).
- Shutdown (`SIGTERM`): stop accepting HTTP, `reconciler.stop()`, wait for running queue items up to 10 s, close the
  database. Containers are never stopped by Core shutting down (REQ-LC-008).

## Tests

`reconciler.test.ts` with `FakeRuntime`, the fake clock and a temporary database:

- REQ-LC-007: running instance, `crash(137)` → event → restarted after 10 s; four more crashes, each after its restart →
  `faulted` with `crash-limit`, activity `instance.faulted`.
- `faulted` survives: a new `createCore` on the same database does not start it.
- REQ-LC-008: a new `createCore` while the fake container runs → no `start`/`stop` calls, state `running`.
- REQ-LC-009: container exited with `finishedAt` before `coreStartedAt`, desired `running` → started, crash count 0,
  activity `instance.recovered`.
- Readiness: health stays `starting` past the readiness timeout → stopped and counted (reason `readiness-timeout`).
- Lost event: with the event stream closed, a crash is still found by the 30 s sweep.
- `markInterrupted` runs before the first converge.

## Done when

- `pnpm check` passes.

## Out of scope

- HTTP (M2-09); scheduler (M5-02); auto-stop (M5-04).
