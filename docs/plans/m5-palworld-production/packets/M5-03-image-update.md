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

## Out of scope

- A backup before the update (REQ-BK-002, `NEXT`).
