# M5-02: Scheduled restarts and update checks

- **Milestone:** [M5](../plan.md) · **Depends on:** M5-01, M4-05 · **Size:** L · **Risk:** medium
- **Requirements:** REQ-BK-004
- **Branch:** `feat/m5-02-scheduler`

## Goal

Each server restarts on its daily schedule and checks for game updates on an interval; a newer build restarts it with
an announcement when players are online; the Operator controls both from the panel.

## Read first

- REQ-BK-004 in [backups](../../../product/requirements/backups.md).
- [Lifecycle](../../../architecture/lifecycle.md): §7 `restart` and `update-check` rows, §10.
- [API](../../../architecture/contracts/api.md): schedules rows.
- `images/palworld/extras/gw-palworld`: `announce_countdown` (the timing to copy).

## Paths

`apps/core/src/app/{scheduler.ts,jobs/update-check.ts,jobs/restart.ts,announce.ts}`,
`apps/core/src/infra/db/repos/schedules.ts`, `apps/core/src/api/routes/schedules.ts`,
`apps/core/src/api/routes/instances.ts` (`update-check` action), `packages/contracts/src/api/schedules.ts`,
`packages/contracts/generated/openapi.json`, `apps/core/package.json` (`croner 11.1.0`),
`apps/panel/src/components/SchedulesPanel.tsx`, the instance page, i18n files, tests.

## Spec

- **Defaults** at install success: a `restart` schedule when the adapter recommends one (enabled, its time,
  `GW_TIME_ZONE`), an `update-check` schedule when the adapter has `commands.updateCheck` (enabled, its interval).
- **Scheduler** (`scheduler.ts`): computes `next_run_at` with croner (`restart`: `<mm> <hh> * * *` in the schedule's
  time zone; `update-check`: every N minutes from the last run); one clock timer for the earliest due schedule; at
  start, a schedule missed by less than 1 h runs now, an older one is skipped to its next time `[A]`. Runs only
  queue work (actor `scheduler`), never block.
- **Announced restart** (`announce.ts`, used by `restart` jobs from the scheduler and from update checks): when the
  adapter has `players` and `announce`: players = `exec players`; if > 0 or unknown, announce
  "Server restarts in 10 min…", then at 5 and 1 min, then "Server restarting now" (English and Vietnamese in one
  message `[A]`), then stop and start. With 0 players, restart at once. A manual restart from the panel does not
  announce.
- **`update-check` job**: `exec updateCheck`; exit 10 → activity `instance.update-available` with both ids and queue an
  announced `restart`; after it is `running`, run the check again and store `build_id` = installed; exit 0 → store
  `build_id`; other → `failed` with stderr. Also callable as `POST …/actions/update-check`.
- **API**: `GET /instances/{id}/schedules` → both kinds with `enabled`, `timeOfDay` or `intervalMinutes`,
  `timeZone`, `nextRunAt`, `lastRunAt`; `PUT /instances/{id}/schedules/{kind}` (session).
- **Panel**: a "Schedules" section on the server page: switches, time picker, time zone select (IANA names), next run.

## Tests

- `scheduler.test.ts` (fake clock): next run of `05:00 Asia/Ho_Chi_Minh` from `2026-12-17T20:00Z` is
  `2026-12-17T22:00Z`; a missed run within 1 h runs at start, beyond 1 h is skipped.
- `announce.test.ts`: players 3 → announcements at T−10, T−5, T−1, T, then stop; players 0 → no announcement;
  `players` failing → announced.
- `update-check.test.ts` (fake runtime `execResult`): exit 10 → restart queued and activity; exit 0 → `build_id`
  stored; exit 1 → job failed, no restart.
- `scheduler.docker.test.ts` (fake game 0.2.0 image built locally): write `/data/.available-build` → `update-check`
  queues a restart; the log shows `announce:` lines when `/data/.players` is `2` (use a 1-minute announce window
  through a test-only option).

## Done when

- `pnpm check` and `pnpm test:docker` pass.

## Preflight additions (2026-12-18)

Decided by the orchestrator after a spec review against the merged code (M5-01 included); they override the Spec
above where they differ.

- No deadlock: the `update-check` job ends once it has queued the restart (the restart sits behind it in the same
  serial queue). A restart queued by an update check ends with install's `build-id` step (reuse
  `UPDATE_CHECK_TIMEOUT_SEC` and `installedBuildId`; a failure only warns).
- No restart loop: store the `available` id that triggered a restart (new migration column). A later exit 10 for the
  same id writes `instance.update-failed` and queues no restart until `available` changes.
- A scheduled run is skipped when the state is not `running` or an exclusive job is queued or running: no job, no
  activity, `next_run_at` moves on.
- Missed runs: the missed-run rule applies only at Core start and skips a `restart` when `lastStartedAt` is after its
  slot (recovery already started the server). A PUT never runs a slot that has already passed.
- Shutdown: `scheduler.stop()` runs before `queues.close()`; `last_run_at` is written only after the command has
  queued its work.
- Time zone: `GW_TIME_ZONE` and the PUT's `timeZone` must pass `new Intl.DateTimeFormat('en', { timeZone })`
  (otherwise a config error at start or `400 invalid`). Store and return the name exactly as given; the panel's select
  always includes the stored value.
- DST: tests pin croner 11.1.0 for 02:30 Europe/Berlin on 2027-03-28 and on 2027-10-31: exactly one run each day.
  The lifecycle page records the times observed.
- Announce window: a failed announce is logged and never fails the job. A `restart` job can be cancelled while it is
  in its `announce` step (nothing stopped yet; update `cancelJob` and lifecycle §7). Waits use `ctx.clock` and the
  job's signal. Each message is at most 200 characters (tested with Vietnamese text).
- A restart queued by an update check waits up to the install timeout (60 min) for health, because Palworld downloads
  the patch at start.
- Default schedule rows are created at Core start for installed instances that have none. Tests run against the fake
  game through a local adapter override with `commands` (the repository's adapters get `commands` in M5-06, after the
  owner tags the images).
- Guard-off checks in the report: with the skip rule removed, the "stopped server" test fails; with the stored
  `available` id ignored, the loop test fails.

## Out of scope

- Scheduled backups (REQ-BK-007, `NEXT`).
