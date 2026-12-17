# M4-07: Panel end-to-end, accessibility and phone checks

- **Milestone:** [M4](../plan.md) · **Depends on:** M4-05, M4-06 · **Size:** M · **Risk:** low
- **Requirements:** REQ-QUAL-002, REQ-QUAL-007
- **Branch:** `feat/m4-07-e2e-quality`

## Goal

One command walks the panel through the main path against Core and the fake game, checks accessibility, and takes the
screenshots a reviewer needs. On demand, not a CI gate ([ADR-0011](../../../decisions/0011-delivery-and-lean-ci.md)).

## Read first

- [Testing](../../../guides/testing.md): Panel e2e tier.
- REQ-QUAL-002 and REQ-QUAL-007 in [quality](../../../product/requirements/quality.md).

## Paths

`apps/panel/e2e/**`, `apps/panel/playwright.config.ts`, `apps/panel/package.json` (`@playwright/test 1.66.0`,
`@axe-core/playwright 4.14.1`, dev), root `package.json` (script `test:e2e`), `.gitignore`
(`apps/panel/e2e/screenshots/`).

## Spec

- `test:e2e`: build the panel, start Core as in M2-11's helper (local fake-game adapter), run Playwright (Chromium),
  stop Core and clean up.
- `main-path.spec.ts`: setup with the token from the log → dashboard empty → create a fake-game server → wait for
  `running` → console shows the ready line → send `save` → stop → sign out.
- `a11y.spec.ts`: axe on setup, login, dashboard, create, server page, jobs, activity, settings: no `serious` or
  `critical` violations.
- `phone.spec.ts`: viewport 390 × 844: dashboard start/stop/restart and the console tail work (REQ-QUAL-002).
- Screenshots of every page at 390 and 1280 px, light and dark, into `apps/panel/e2e/screenshots/`.

## Done when

- `pnpm test:e2e` passes on the dev machine; the PR lists the result and attaches a few screenshots.

## Preflight additions (2026-12-18)

Decided by the orchestrator after a spec review; they override the Spec above where they differ.

- Runner: a root `scripts/e2e.ts` runs `pnpm build`, builds the fake-game test image the way the Docker tier does and
  installs Chromium (`playwright install chromium`; browsers do not come from `pnpm install`), starts Core with the
  M2-11 `startCore()` helper and a new option `skipSetup: true` that returns the setup token instead of using it,
  passes Core's URL and the token to Playwright as environment variables, and stops and cleans Core in `finally`. The
  panel never imports Core code. Docker is required; the suite runs locally (`pnpm test:e2e`), not in CI. Paths add
  `scripts/e2e.ts`, `apps/core/test/helpers/core-process.ts` (the option and its test) and the root `package.json`
  script.
- `apps/panel/e2e/**` and `playwright.config.ts` get `apps/panel/e2e/tsconfig.json`, included in `typecheck`, so
  typed linting does not fail on them.
- One Core for the run: `workers: 1`; a project chain runs the setup spec first and saves `storageState`; later specs
  sign in from it; the phone-size spec reuses the server the main path created.
- axe runs in light and dark, and only after the page's heading and data are visible; zero `serious` or `critical`
  violations.
- Follow-ups from M5 (2026-12-18), small panel fixes in this packet: `lib/jobs.ts` `canCancel()` /
  `cancelNeedsConfirm()` follow Core's cancel rules by step (a running `update-image` only in `pull`,
  `check-contract`, `wait-healthy`; a running `restart` only in `announce`; lifecycle §7), with tests; the job link
  in `InstanceOverview.tsx` becomes a router `Link` to `/jobs?job=<id>` (no full page reload). Paths add those two
  files. The image-update and schedules flows join the screenshot set.

## Out of scope

- Running this in CI.
