# M4-06: Jobs, activity and settings pages

- **Milestone:** [M4](../plan.md) · **Depends on:** M4-03, M3-03 · **Size:** M · **Risk:** low
- **Requirements:** REQ-VIS-003, REQ-VIS-004, REQ-ACC-004, REQ-OPS-006
- **Branch:** `feat/m4-06-jobs-activity-settings`

## Goal

The Operator sees every job with its live log and can cancel, reads who did what, manages API tokens and sees the
host doctor.

## Read first

- [API](../../../architecture/contracts/api.md): jobs, activity, tokens and `debug/doctor` rows.
- REQ-VIS-003, REQ-VIS-004 in [visibility](../../../product/requirements/visibility.md).

## Paths

`apps/panel/src/routes/_app/{jobs.tsx,activity.tsx,settings.tsx}`, `apps/panel/src/components/{JobDrawer.tsx,ActivityList.tsx,TokensPanel.tsx,DoctorPanel.tsx}`,
`apps/panel/src/lib/activity.ts`, i18n files, tests.

## Spec

- **Jobs**: list (newest first) with instance, kind, state, step, progress, started, duration; filters state and
  instance; a drawer with the live log (refetch on `job.log`), the error, and Cancel when `queued` or cancellable.
- **Activity**: newest first, "Load more" with `before`; filter by instance; each row "who · what · when" in the
  current language (`lib/activity.ts` maps each action of lifecycle §10 to a sentence key with params).
- **Settings**: Core version and id (`/health`); tokens (list, create with name → the token shown once with copy and
  a warning, revoke with confirm); doctor checks with status colour, detail and fix.

## Tests

- `lib/activity.test.ts`: every action of lifecycle §10 has a sentence in `en` and `vi`.

## Done when

- `pnpm check` passes; screenshots of the three pages in the PR.

## Preflight additions (2026-12-17)

- Started and duration come from `createdAt`, `startedAt` and `finishedAt` on `JobSummary` (added in M2-09).

Added 2026-12-18 after a second spec review against the merged M4-01/M4-02 code and Core:

- Contradiction resolved: the job drawer reads `queryKeys.job(id)` in the `{ job, log }` shape and never refetches on
  `job.log` (merged `events.ts` appends lines by `seq`). The drawer opens from `/jobs?job=<id>`.
- Pure, tested `canCancel(job)`: `queued`, or `running` with kind `install` or `update-image`. Cancelling a running
  `install` or `update-image` asks for confirmation (it stops that job's container, REQ-QUAL-004); a queued job cancels
  without asking. `409 not-cancellable` shows as a notification.
- Tokens have no live events: invalidate `queryKeys.tokens` after create and revoke; the new token lives only in
  modal state (mutation `gcTime: 0`, `reset()` on close) and is shown once; revoked tokens have no Revoke button.
- Doctor: regenerate `schema.d.ts` after M3-03 merges (`debug/doctor` is not in it yet). Check titles are i18n keys
  `doctor.<id>`; `detail` and `fix` come from Core in English.
- Activity: map actors (`operator`, `system`, `scheduler`, `token:<name>`); for every action, a test renders a sample
  with Core's real `details` and asserts no `{…}` placeholder is left; an unknown action falls back to the raw text.

## Out of scope

- Dev mode switch (REQ-AG-005, `NEXT`).
