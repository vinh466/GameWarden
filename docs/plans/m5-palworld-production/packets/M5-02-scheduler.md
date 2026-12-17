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

## Out of scope

- Scheduled backups (REQ-BK-007, `NEXT`).
