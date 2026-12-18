---
id: lifecycle
title: Instance lifecycle behaviour
status: draft
date: 2026-12-17
sources:
  - docs/product/requirements/lifecycle.md
  - docs/decisions/0009-instance-states-secrets-api.md
  - docs/research/2026-12-07-s3-docker-engine-api.md
  - docs/research/2026-12-07-s4-host-shutdown.md
  - archive/v1/PRD.md
---

# Instance lifecycle behaviour

The exact behaviour of instances, commands, the per-instance queue, jobs, crash handling and reconcile. Written as
tables so each row becomes a test. The [overview](overview.md) says where the code lives; this page says what it does.
Numbers marked `[A]` are agent proposals (2026-12-17) that code may tune; change them here in the same pull request.

## 1. Inputs

The domain functions take plain values, never Docker or database objects:

```ts
type Desired = 'running' | 'stopped';
type State = 'not-installed' | 'installing' | 'stopped' | 'starting' | 'running' | 'stopping' | 'updating' | 'faulted';
type ContainerStatus = 'created' | 'running' | 'paused' | 'restarting' | 'removing' | 'exited' | 'dead';
type Health = 'none' | 'starting' | 'healthy' | 'unhealthy';

interface ContainerInfo {
  status: ContainerStatus;
  health: Health;
  startedAt: Date | null;   // State.StartedAt
  finishedAt: Date | null;  // State.FinishedAt; null when it never exited
  exitCode: number | null;
  specHash: string;         // label io.github.vinh466.gamewarden.spec-hash
}

interface CrashRecord {
  count: number;                 // crashes in the current window
  windowStart: Date | null;
  nextRestartAt: Date | null;
  lastExitAt: Date | null;       // the newest exit Core has seen (acknowledged or counted)
  runningSince: Date | null;     // when the instance last became `running`
}
```

## 2. State derivation

`deriveState(installed, faulted, activeJob, container)`. The first matching row wins.

| # | Condition | State | Flags |
| --- | --- | --- | --- |
| 1 | `faulted` is set | `faulted` | |
| 2 | active job `install` | `installing` | |
| 3 | active job `update-image` | `updating` | |
| 4 | active job `stop` or `delete`, or `restart` in its `stop` step | `stopping` | |
| 5 | no container | `stopped` if installed, else `not-installed` | |
| 6 | container `running` or `restarting`, health `none` or `healthy` | `running` | |
| 7 | container `running` or `restarting`, health `starting` | `starting` | |
| 8 | container `running` or `restarting`, health `unhealthy` | `running` | `unhealthy` |
| 9 | any other container status | `stopped` if installed, else `not-installed` | |

`busy` is not a state: it is the active job, shown as a badge (ADR-0009). An `unhealthy` running instance is shown with
a warning; restarting it on its own is `NEXT` `[A]`.

## 3. Crash policy

`onCrash(record, now)` and `onRunning(record, now)`. Constants: window 30 min, limit 5, back-off 10, 30, 60, 120,
300 s (REQ-LC-007; v1's defaults).

1. If `windowStart` is null or `now − windowStart > 30 min`: `count = 0`, `windowStart = now`.
2. `count += 1`.
3. If `count >= 5`: the result is **fault**, reason `crash-limit`.
4. Otherwise `nextRestartAt = now + backoff[min(count − 1, 4)]`.

Resets: `count = 0`, `windowStart = null`, `nextRestartAt = null` when the instance has been `running` for 30 min
without a crash (`onRunning`), and on the Operator's start command (which also clears `faulted`).

| Case | Crashes at (min:s from 0:00) | Expected |
| --- | --- | --- |
| C1 | 0:00 | count 1, restart at 0:10 |
| C2 | 0:00, 0:20, 1:00 | count 3, restart at 2:00 |
| C3 | 0:00, 1:00, 2:00, 3:00, 4:00 | 5th crash → fault `crash-limit` |
| C4 | 0:00, then 31:00 | window restarts: count 1, restart at 31:10 |
| C5 | 0:00, running from 0:10 to 40:10 (`onRunning`), crash at 40:20 | count 1 |
| C6 | 0:00, 1:00, 2:00, 3:00, Operator start at 3:30, crash at 4:00 | count 1, not faulted |

## 4. Converge plan

`planConverge({ desired, state, container, crash, now, coreStartedAt, readinessTimeoutSec, specHash })` returns one
action. The first matching row wins.

| # | Desired | State | Condition | Action |
| --- | --- | --- | --- | --- |
| P1 | any | `faulted`, `installing`, `updating`, `stopping` | | `none` (the job or the Operator owns it) |
| P2 | any | `not-installed` | | `none` (install is an explicit command) |
| P3 | `stopped` | `running`, `starting` | | `stop` |
| P4 | `stopped` | `stopped` | | `none` |
| P5 | `running` | `running` | `runningSince` older than 30 min and `count > 0` | `reset-crashes` |
| P6 | `running` | `running` | | `none` |
| P7 | `running` | `starting` | `now − container.startedAt > readinessTimeoutSec` | `readiness-timeout` (stop, then count a crash) |
| P8 | `running` | `starting` | | `none` |
| P9 | `running` | `stopped` | container exited after `coreStartedAt` and `finishedAt > lastExitAt` | `crash` (apply §3, then `wait` or fault) |
| P10 | `running` | `stopped` | `nextRestartAt > now` | `wait` until `nextRestartAt` |
| P11 | `running` | `stopped` | | `start` |

- Only three paths count a crash: P9; P7 (readiness timeout, also when the `start` job's own wait times out); and a `start` job that fails without a container ever running (reason `start-failed`). None counts when desired became `stopped` meanwhile: Core stops, acknowledges and leaves it. An exit that happened while Core was down (host reboot, Core update)
  goes to P11 and is started without counting (REQ-LC-008, REQ-LC-009).
- Every stop Core makes itself **acknowledges** the exit: after the container stops, Core sets `lastExitAt` to its
  `finishedAt`, so P9 never counts it.
- `start` recreates the container first when `container.specHash` differs from the current spec's hash (settings,
  image, ports or limits changed); volumes are kept (REQ-AD-003).

| Case | Inputs | Expected |
| --- | --- | --- |
| R1 | desired `running`, no container, installed | `start` |
| R2 | desired `running`, exited 0 at 08:00, Core started 08:05 | `start`, count unchanged |
| R3 | desired `running`, exited 137 at 08:10, Core started 08:05, `lastExitAt` 08:00 | `crash` |
| R4 | as R3, but `lastExitAt` 08:10 (counted), `nextRestartAt` 08:10:30, now 08:10:20 | `wait` until 08:10:30 |
| R4b | as R4, now 08:10:40 | `start` |
| R5 | desired `stopped`, container running healthy | `stop` |
| R6 | desired `running`, health `starting`, started 20 min ago, readiness 900 s | `readiness-timeout` |
| R7 | desired `running`, `faulted` | `none` |
| R8 | desired `running`, `nextRestartAt` in 20 s | `wait` |

## 5. Commands

Commands are what the REST API, MCP and the scheduler call ([API](contracts/api.md)). **Exclusive jobs** are
`install`, `restart`, `update-image` and `delete`; while one is queued or running, the commands marked "busy" are
refused with `409 busy` and the job's id (REQ-VIS-003).

| Command | Allowed when | Effect | Refused |
| --- | --- | --- | --- |
| `create` | always | Validate (name matches `^[a-z0-9][a-z0-9-]{2,31}$` and is not the reserved `new`, adapter exists, name free (no row, and no container or volume of this Core id with that instance id; a delete without purge keeps the volumes, so the name stays taken until they are removed: `409 name-taken` carries `details.kind` and `details.resource`), ports free, settings valid), generate secrets, insert the instance (desired `stopped`, `not-installed`), queue `install` | `400 invalid`, `409 port-conflict` (names the holder), `409 name-taken` |
| `install` | `not-installed` | Queue `install` | `409 already-installed`; `409 adapter-missing`; busy |
| `start` | installed | Desired `running`; clear `faulted` and crash counters; queue `converge` | `409 not-installed`; busy |
| `stop` | installed | Desired `stopped`; queue `converge` | busy |
| `restart` | `running` or `starting` | Desired `running`; queue `restart` | `409 not-running`; `409 adapter-missing`; busy |
| `update-image` | installed and the adapter pins a newer image than `imageRef` (`imageUpdateAvailable`) | Queue `update-image` (exclusive) | `409 not-installed`; `409 no-image-update`; `409 adapter-missing`; busy |
| `update` (settings, ports) | not busy | Save; applied by recreating the container at the next start | `409 port-conflict`; `409 adapter-missing`; busy |
| `delete` | always | Cancel queued work; queue `delete` (purge only with the instance's name typed, and only when the adapter is loaded) | `400 confirm-name`; `409 adapter-missing` when purging with the adapter not loaded (before anything is queued; the job level stays as a second guard) |

Two quick clicks, start then stop, leave the instance stopped: `converge` reads the desired state when it runs, not
when it was queued (REQ-LC-006).

### Port conflicts (REQ-LC-001)

A port is taken when another instance of **any** Core on the host has it (Docker `list` of all containers' published
ports, plus this Core's instances without a container), or when binding it on the game bind address fails (Core runs
with host networking, [configuration](configuration.md)). The message names the holder: an instance name, a container
name, or "another program on the host". A new instance gets the adapter's default port, or the next free one above
it.

## 6. The per-instance queue

- One queue per instance; one item runs at a time; different instances run in parallel.
- Items are `converge` or a job. A `converge` is not added when one is already waiting (coalescing); jobs are always
  added, in order.
- Before running a `converge`, the queue builds the plan of §4 from fresh state (database row plus `NodeRuntime.list`).
- A `wait` action sets one timer per instance that queues a `converge` at `nextRestartAt`; a newer timer replaces it.
- Installs and image updates also take a host-wide lock with one slot, so only one SteamCMD download runs at a time
  (REQ-LC-002).

## 7. Jobs

A job is a row (`job`) with log lines (`job_log`), created when its work starts or is queued. States: `queued`,
`running`, `succeeded`, `failed`, `cancelled`. Each job has an `AbortSignal`; steps check it between steps and pass it
to Docker calls. Cancel works on `queued` jobs, on `install`, on `update-image` only in its `pull`, `check-contract` and
`wait-healthy` steps (a cancel in `wait-healthy` rolls back, then ends `cancelled`; the rollback itself shows as step `rollback` and cannot be cancelled), and on `restart` only in its `announce` step (nothing has been stopped yet); any other job or step, or a finished
job, answers `409 not-cancellable`.

| Kind | Steps | Failure handling |
| --- | --- | --- |
| `install` | `pull` (progress from the pull stream; skipped when a pinned image is already present; holds the host-wide download lock until the job ends) → `check-contract` (image labels after the pull; a missing label or another major version fails with `image-contract` before anything is created) → `container` (creates the volumes and the container) → `start` → `wait-healthy` (install timeout 60 min `[A]`) → `build-id` (the image's update check, when the adapter has one: exit 0 and 10 accepted, `installed` parsed from its JSON line, timeout 180 s; a failure or timeout logs a warning and keeps the old build id, never failing the install) → `stop` → `mark-installed`; if the create asked for it, desired `running` and queue `converge` | Up to 3 retries after 15, 60, 120 s `[A]`, each from the `container` step (volumes and downloads kept); then `failed` with the last error and the last 50 container log lines. An `image-contract` failure and a runtime "refusing" error (a container or volume that is not this Core's) fail the job at once, never retried. A failed or cancelled install kills its container |
| `start` (made by `converge`) | `container` (create, or recreate if the spec hash differs) → `start` → `wait-healthy` (readiness timeout) | Readiness timeout: stop, count a crash (P7). A start that never got a container running counts as a crash too, so the back-off and the crash limit bound the loop; a refusal faults the instance (reason `refusing`) |
| `stop` (made by `converge`) | `stop` with the adapter's stop timeout → acknowledge the exit | Exit code other than 0 is logged as a warning: the world may not be saved |
| `restart` | `announce` (scheduled and update-check restarts on adapters with `players` and `announce`; manual restarts never announce) → `stop` → acknowledge → `start` → `wait-healthy` → `build-id` (only a restart queued by an update check; its health wait is the install timeout, 60 min, because Palworld downloads the patch at start) | As `start`; an announce failure is logged as a warning and never fails the job; each message is at most 200 characters (English and Vietnamese in one) |
| `delete` | `stop` → `remove-container` → `remove-volumes` (purge only) → delete the row | Stop failure: kill, then continue |
| `update-image` | `pull` (the adapter's pinned image; skipped when present; holds the host-wide download lock until the job ends) → `check-contract` (as install: a missing label or another major fails with `image-contract` before anything stops) → `switch`, one step shown as `stop` → `replace` → `start` → `wait-healthy` (adapter readiness timeout). `stop` and the rest of `switch` run on a signal nobody aborts; only `wait-healthy` honours cancel. The container is stopped only when it ran, every stop is acknowledged, and `start`/`wait-healthy` run only when it ran before. The new image reaches `ensure` as a spec override; `imageRef` is written only after health (for a stopped server, after `replace`), so a Core restart in the middle recreates the container on the old image at the next start | Any failure from `stop` on, or a cancel in `wait-healthy`: **rollback**, on its own AbortController: stop and acknowledge, pull the previous image when it is missing, `ensure` with it, start and wait when it ran before. The job then ends `failed` with `error_code` `rolled-back` and the cause (a cancel ends `cancelled`); activity `job.failed`. A failed rollback faults the instance (reason and `error_code` `rollback-failed`). Failures before `stop` (pull, contract) change nothing. A failed rollback wins over a cancel: the job ends `failed` with `rollback-failed`. Updates only go forward and never change repository: another repository is never an update; in one repository two semver tags decide by order (`0.2.0` equals `v0.2.0`), and when either side is not a semver tag or has a digest, a different reference counts as available `[A]` (the read model's `imageUpdate`: `available`, `older`, `none`). A Core restart while the new image is still unhealthy leaves `imageRef` old: the job becomes `failed` `core-restarted`, the reconciler counts one crash (readiness timeout, P7) and the next start recreates the container on the old ref |
| `update-check` | `check` (exec `updateCheck`, timeout 180 s): exit 0 → store `build_id`; exit 10 → activity `instance.update-available` with both ids, queue an announced `restart` behind it and end (no deadlock; the restart stores the available id when it reaches `stop`, so a cancel or Core restart during `announce` retries; a later exit 10 for the same stored id writes `instance.update-failed` and queues no restart until `available` changes; an existing queued/running `restart` is not duplicated) | failed with stderr for another exit or invalid output |

On Core start, every job still `queued` or `running` becomes `failed` with error `core-restarted`; reconcile then
brings each instance to its desired state.

### Schedules (REQ-BK-004)

- **Defaults.** At install success, and at Core start for installed instances missing a row of that kind: a `restart`
  schedule when the adapter recommends one (its time, `GW_TIME_ZONE`; enabled only when the adapter has both
  `commands.players` and `commands.announce`, otherwise disabled until the Operator enables it and the panel says it
  will not announce), an `update-check` schedule when the adapter has `commands.updateCheck` (enabled, its interval, or
  60 min when it recommends none). Each kind is checked on its own; an existing row of a kind is kept as it is (a
  disabled `restart` row stays disabled until the Operator enables it).
- **Next run.** `restart` is daily at `<mm> <hh> * * *` in the schedule's IANA time zone (croner 11.1.0); `update-check`
  is every N minutes from its last run. One clock timer is armed for the earliest enabled schedule, capped at 1 h; on
  wake the tick re-reads the wall clock and re-arms.
- **Runs and skips.** A scheduled run only queues work (actor `scheduler`) and never blocks. It is skipped with no job
  and no activity when the instance is not `running` or an exclusive job is queued or running; `next_run_at` moves on,
  and `last_run_at` is written only after work was queued. A tick writes only `next_run_at` and `last_run_at`.
- **Missed runs** are handled at Core start and in a tick after a clock jump: a run missed by less than 1 h runs now, an
  older one is skipped to its next time (a tick logs the skip); a startup missed `restart` is skipped when the refreshed
  runtime state is not `running` or `lastStartedAt` is after its slot (recovery already started the server). A PUT never
  runs a slot that has already passed.
- **Announced restart.** When the adapter has `players` and `announce`: players = `exec players`; 0 restarts at once;
  more than 0 or unknown announces "Server restarts in 10 min" at T−10, then at T−5 and T−1, then "Server restarting
  now", then stop and start. Waits use the job's clock and signal.
- **Time zone.** `GW_TIME_ZONE` and a PUT's `timeZone` must pass `new Intl.DateTimeFormat('en', { timeZone })` (a config
  error at start or `400 invalid`); the name is stored and returned exactly as given.
- **DST** (croner 11.1.0, 02:30 Europe/Berlin): on 2027-03-28 it runs once, at 01:00Z (03:00 local); on 2027-10-31 it
  runs once, at 00:30Z (02:30 CEST, the first occurrence).

## 8. Reconcile triggers

- Core start, after migrations: every instance, with `coreStartedAt` set to that moment.
- A Docker event for a container with this Core's id: that instance.
- Every 30 s `[A]`: every instance.
- On a running instance becoming `running`: set `runningSince`.

Each trigger only queues a `converge`; the queue does the work.

- Only container events `create`, `start`, `restart`, `die`, `kill`, `stop`, `oom`, `destroy`, `pause`, `unpause` and
  `health_status*` trigger; `exec_*`, `attach` and `detach` arrive all the time and are ignored.
- A lost or ended event stream reconnects after 1, 2, 5, 10, then 30 s, and queues a full reconcile each time it
  reconnects; the delay resets once a stream stayed open 60 s. Docker being down never fails Core start.
- `instance.recovered` is written once per instance per Core run, after a P11 `start` job succeeded for a container
  that exited before `coreStartedAt` and whose exit Core had not acknowledged or counted.
- Shutdown: stop HTTP, stop the reconciler (timers and stream) and the scheduler (before the queues close), refuse new queue items and drop waiting ones, wait up
  to 10 s for the running ones, close the database. A game is never started or stopped by it.

## 9. Console

- One log follower per instance's container: Docker `logs` with `follow`, `timestamps`, `stdout`, `stderr` (S3).
  Opened on Core start (`tail=1000`, a container that is not running just ends the stream) and again on every runtime
  `start` event, from the newest ring id minus 1 s, dropping lines up to that id (a restarted container keeps its old
  log); `tail` only when the ring is empty. A ring buffer of 1000 lines `[A]` per instance (the size is a `createCore`
  option, so tests can lower it); lines are redacted as they enter it. `instance.removed` drops the follower, the
  ring, the stdin handle and ends the streams.
- Lines go out on `/api/v1/instances/{id}/console` with the Docker timestamp as the event id (`~n` for a repeat), and
  ids compare as (timestamp, n). Resume rules are in the [S3 note](../research/2026-12-07-s3-docker-engine-api.md)
  (Console resume over SSE); a subscriber is attached to the live lines before it is replayed and never sees an id
  twice. A gap over 5000 lines, a malformed or an unknown id sends `reset` and the ring.
- Input: one line written to the container's stdin through a stdin-only attach, only when the adapter says the game
  reads stdin (`console.stdin`). The handle is cached, shared by concurrent writes, dropped on container `start`,
  `die` and `destroy`; a failed write reopens once and retries, a second failure is `409 not-running`.

## 10. Events and activity

Every change of an instance's state, desired state or active job emits `instance.updated`; job changes emit
`job.updated` and `job.log`; every activity row emits `activity.created` ([API](contracts/api.md#events)).

Activity rows (REQ-VIS-004), with the actor `operator`, `token:<name>`, `scheduler` or `system`:

| Action | When |
| --- | --- |
| `instance.created`, `instance.deleted`, `instance.updated` | Commands |
| `instance.start`, `instance.stop`, `instance.restart`, `instance.install`, `instance.update-image` | Commands (who asked; `update-image` with the old and new image) |
| `instance.crashed` | P9, with exit code and the next restart time |
| `instance.faulted` | Crash limit (also reached through readiness timeouts or failed starts), a runtime refusal (reason `refusing`) or a failed image rollback (reason `rollback-failed`), with the reason |
| `instance.recovered` | `system` started it after a host or Core restart (P11 at Core start) |
| `instance.update-available` | An update check found a newer game build (M5-02) |
| `instance.update-failed` | An update check found the same newer game build that already triggered a restart (M5-02) |
| `instance.auto-stopped` | `GW_AUTO_STOP_HOURS` stopped it (M5-04) |
| `job.failed` | Any job that ends `failed` |
| `secret.revealed` | The Operator revealed a secret |
| `instance.console` | A console line sent to an instance, with the line |
| `token.created`, `token.revoked`, `operator.login`, `operator.login-failed` | Access |
| `mcp.call` | Every MCP tool call, with the tool name ([API](contracts/api.md#mcp-mcp)) |
