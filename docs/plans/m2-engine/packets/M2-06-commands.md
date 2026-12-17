# M2-06: Commands, job kinds and converge execution

- **Milestone:** [M2](../plan.md) · **Depends on:** M2-01, M2-05 · **Size:** L · **Risk:** high
- **Requirements:** REQ-LC-001, REQ-LC-002, REQ-LC-003, REQ-LC-004, REQ-LC-010, REQ-AD-003, REQ-QUAL-005
- **Branch:** `feat/m2-06-commands`

## Goal

Create, install, start, stop, restart, change and delete instances, end to end against `FakeRuntime`.

## Read first

- [Lifecycle](../../../architecture/lifecycle.md): §5 commands (with Port conflicts), §7 jobs (each kind), §4 (the
  actions this packet executes).
- [Configuration](../../../architecture/configuration.md): `GW_GAME_BIND`, `GW_DEFAULT_MEMORY_LIMIT`.
- [ADR-0009](../../../decisions/0009-instance-states-secrets-api.md): D5 secrets.

## Paths

`apps/core/src/app/{commands.ts,spec.ts,ports-check.ts,converge.ts,settings.ts,jobs/install.ts,jobs/start.ts,jobs/stop.ts,jobs/restart.ts,jobs/delete.ts,wait-healthy.ts}`,
`apps/core/src/app/ports.ts` (add `SecretStore`, `HostPortProbe`), `apps/core/src/infra/{secrets.ts,host-ports.ts}`,
`apps/core/src/infra/db/repos/secrets.ts`, tests.

## Spec

- **Settings** `settings.ts`: build a zod schema from an adapter's `settings[]` (types, min/max, maxLength, options,
  required) and `validateSettings(adapter, input)` → values with defaults filled, or `AppError('invalid')` with
  `details.issues` paths `settings.<key>`.
- **Secrets**: `infra/secrets.ts` `generateSecret(length)` (base62 from `crypto.randomBytes`); `SecretStore` (`get`,
  `set`, `list(instanceId)`); every stored or generated value goes through `registerSecret()`; on Core start all
  stored secrets are registered.
- **Spec** `spec.ts`: `buildSpec(instance, adapter, secrets, config): ContainerSpec`. Env = `adapter.env`, then each
  setting's `env` (booleans `1`/`0`, numbers as text), then each secret's `env`. Ports: published ones on
  `GW_GAME_BIND`. Volumes: names from the runtime's rule. Memory: `instance.memoryLimit ?? adapter.resources.memoryLimit
  ?? GW_DEFAULT_MEMORY_LIMIT ?? none`. `stopTimeoutSec` from the adapter. Image: `instance.imageRef`.
- **Ports** `ports-check.ts`: lifecycle §5 Port conflicts. `HostPortProbe` (`infra/host-ports.ts`) tries to bind the
  port (`dgram` for UDP, `net` for TCP) on `GW_GAME_BIND` and closes it. `suggestPorts(adapter)`: each port's default,
  or the next free one up to +100.
- **Commands** `commands.ts` (each takes an `actor`; each writes its activity row of lifecycle §10):
  - `create({ name, adapterId, ports?, settings, secrets?, startAfterInstall })`: name `^[a-z0-9][a-z0-9-]{2,31}$`,
    id = name; `imageRef` = the adapter's `repository:version` (or `@digest`); generate missing secrets; insert;
    queue `install`. Returns `{ instance, jobId }`.
  - `install`, `start`, `stop`, `restart`, `update`, `delete({ purge, confirmName })` exactly as the §5 table,
    including `409 busy` with `details.jobId` while an exclusive job is queued or running.
- **Converge execution** `converge.ts`: the handler given to the queue: load the instance, its active job and
  `runtime.list()`; `deriveState`; `planConverge`; then: `start` → run a `start` job; `stop` → run a `stop` job;
  `wait` → set the per-instance timer; `crash` → `onCrash`, store the record and `last_exit_*`, activity
  `instance.crashed` or `instance.faulted`, then timer; `readiness-timeout` → stop, then as a crash with reason
  `readiness-timeout`; `reset-crashes` → store. Always finish by storing the new `state`/`flags` and emitting
  `instance.updated` when they changed; set `running_since` when the state becomes `running`.
- **Jobs** (lifecycle §7): `install` (with `downloadLock`, retries 3 after 15/60/120 s from the `container` step, install
  timeout 60 min, the error includes the last 50 container log lines; the `pull` step is skipped when the image is
  already present and its reference is pinned, meaning a digest or a version other than `latest` and `edge`, so
  local test images such as `gamewarden-fake-game:test` work), `start` (ensure with `recreate`, start,
  `wait-healthy` with the readiness timeout; sets `last_started_at`), `stop` (stop with the adapter's timeout, then
  acknowledge: `last_exit_at` = `finishedAt`, `last_exit_code`; a non-zero code logs
  `exit code N: the world may not be saved`), `restart` (stop, acknowledge, start, wait), `delete` (stop or kill,
  remove the container, remove volumes when purging, delete the row, emit `instance.removed`).
- `wait-healthy.ts`: poll `runtime.list()` every 2 s (fake clock in tests) until running and healthy (or `none`);
  fails early when the container exits, with its exit code.

## Tests

With `FakeRuntime`, the fake clock and a temporary database:

- `commands.test.ts`: create with an invalid setting → `invalid` at `settings.maxPlayers`; with a taken port →
  `port-conflict` naming the holder; same name twice → `name-taken`; start before install → `not-installed`;
  stop while installing → `busy` with the job id; purge with a wrong name → `confirm-name`.
- `jobs.test.ts`: create → install → `stopped`, installed; with `startAfterInstall` → `running`; failed start twice then
  success → install succeeds on attempt 3; start then stop queued back to back → ends `stopped` (REQ-LC-006);
  restart; a settings change → next start recreates (`ensure` called with a new hash), volumes not removed; delete
  keeps volumes, purge removes them.
- `secrets.test.ts`: generated secrets have the adapter's length; none of the secret values appear in any job log line or
  activity row after create, install, start and stop (REQ-QUAL-005).
- `spec.test.ts`: env order and values for the Palworld adapter; memory limit precedence.

## Done when

- `pnpm check` passes.

## Out of scope

- Triggers (events, timer, Core start: M2-07); HTTP (M2-09).
