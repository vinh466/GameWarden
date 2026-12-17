# M5-03: Image update with rollback

- **Milestone:** [M5](../plan.md) · **Depends on:** M5-01, M4-05 · **Size:** M · **Risk:** high
- **Requirements:** REQ-LC-012, REQ-LC-003
- **Branch:** `feat/m5-03-image-update`

## Goal

When a Core release pins a newer image for an adapter, the Operator updates a server's image in one click, and a new
image that never gets healthy is rolled back by itself.

## Read first

- REQ-LC-012 and REQ-LC-003 in [lifecycle](../../../product/requirements/lifecycle.md).
- [Lifecycle](../../../architecture/lifecycle.md): §7 (`update-image` row), §2 row 3.
- [Image contract](../../../architecture/contracts/image.md): the contract label.

## Paths

`apps/core/src/app/jobs/update-image.ts`, `apps/core/src/app/{commands.ts,reads.ts}`,
`apps/core/src/api/routes/instances.ts`, `packages/contracts/src/api/instances.ts`,
`packages/contracts/generated/openapi.json`, `apps/panel/src/components/InstanceOverview.tsx`, i18n files, tests.

## Spec

- `imageUpdateAvailable` (read model): the adapter's image reference differs from `instance.imageRef`.
- Command `updateImage(id)`: allowed when installed and `imageUpdateAvailable`; exclusive job (`busy` rules).
- Job `update-image` (with `downloadLock`): `pull` new → `check-contract` (labels via `runtime.imageLabels`: missing
  label = 1; major other than 1 → fail before anything stops) → `stop` (acknowledge) → `replace` (`ensure` with the new
  image, volumes kept) → `start` → `wait-healthy` (readiness timeout). On success store `imageRef`. On failure after
  `replace`: stop, `ensure` with the previous image, start, wait; the job ends `failed` with `error_code`
  `rolled-back` and the cause; activity `job.failed`. Desired state is restored to what it was (a stopped server is
  updated without being started: skip `start`/`wait-healthy`).
- `POST /instances/{id}/actions/update-image` → `202 { jobId }`.
- Panel: on the overview, "Image update available: <old> → <new>" with an Update button and a confirm modal.

## Tests

- `update-image.test.ts` (fake runtime): success stores the new ref; the new image never healthy → old image ensured
  and started, job `failed` `rolled-back`; contract label `2` → fails before stop; stopped server → not started.
- `update-image.docker.test.ts`: fake game `:test` to a local tag `gamewarden-fake-game:test-broken` built with
  `FAKE_READY_DELAY=9999` baked in, adapter readiness 20 s → rollback leaves the old image running
  (REQ-LC-012 acceptance).

## Done when

- `pnpm check` and `pnpm test:docker` pass.

## Preflight additions (2026-12-18)

Decided by the orchestrator after a spec review against the merged code (M5-01 included); they override the Spec
above where they differ.

- Cancel and rollback: `replace` through `wait-healthy`, plus the rollback, form one step. The rollback uses its own
  AbortController (never the job's aborted signal). Cancel is accepted only in `pull`, `check-contract` and
  `wait-healthy` (`409 not-cancellable` elsewhere); a cancel in `wait-healthy` rolls back and ends `cancelled`.
  Update `cancelJob` and lifecycle §7 to match.
- The new image reaches `ensure` as a spec override; `imageRef` is written only after health passes (for a stopped
  server, after `replace`). Test: a Core restart in the middle of the job → the next start recreates the container on
  the old ref.
- Rollback pulls the previous image if it is missing (an image prune may have removed it). A failed rollback faults
  the instance with reason and code `rollback-failed`.
- Start the new container only if the container was running before the `stop`; count no crash and acknowledge every
  stop the job makes.
- Docker test: build `gamewarden-fake-game:test-broken` with `HEALTHCHECK CMD false` (the adapter's `readyDelay`
  setting overrides the image's delay, so a slow image would still become healthy). Assert the running container's
  `Config.Image` is `…:test` and healthy (compare refs, never image IDs, which differ between Docker 28 and 29).
  Guard-off checks in the report: the tests fail with the rollback removed, and with the contract check removed.
- Contract label: the new image is checked like install's (M5-01). A missing label still counts as 1 until M5-06
  switches every published image to labelled versions; M5-06 then makes the label required for install and update.
- Updates go only forward: offer and accept an update only when the adapter's image version is newer than the
  instance's by semver; an older or equal pinned version shows "adapter pins an older image" and no update.
- Panel: the confirm modal shows the players online and says no announcement is sent; the overview keeps showing the
  last `update-image` error (`rolled-back` and its cause) until the next successful update.

## Out of scope

- A backup before the update (REQ-BK-002, `NEXT`).
