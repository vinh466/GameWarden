# M4-03: Dashboard

- **Milestone:** [M4](../plan.md) · **Depends on:** M4-02 · **Size:** M · **Risk:** low
- **Requirements:** REQ-VIS-001, REQ-VIS-003 (disabled reasons), REQ-LC-004, REQ-QUAL-002
- **Branch:** `feat/m4-03-dashboard`

## Goal

One page lists every server with its live state and the actions that make sense now.

## Read first

- REQ-VIS-001 and REQ-VIS-003 in [visibility](../../../product/requirements/visibility.md).
- [Lifecycle](../../../architecture/lifecycle.md): §2 states, §5 commands (when each is allowed).
- [API](../../../architecture/contracts/api.md): `GET /instances`, the actions row.

## Paths

`apps/panel/src/routes/_app/index.tsx`, `apps/panel/src/components/{InstanceCard.tsx,StateBadge.tsx,InstanceActions.tsx}`,
`apps/panel/src/lib/actions.ts`, i18n files, tests.

## Spec

- Query `['instances']` → `GET /instances`. One card per instance (a table at ≥ 1024 px is optional): name (links to
  the instance page), game name, `StateBadge`, busy badge (`activeJob.kind` and `progress`%), `unhealthy` warning,
  connect address with a copy button, ports (`8211/udp`).
- `StateBadge` colours: `running` green, `starting`/`stopping`/`installing`/`updating` blue with a loader, `stopped`
  gray, `not-installed` gray outline, `faulted` red.
- `lib/actions.ts`: `availableActions(summary)` → for start, stop, restart: `{ enabled, reasonKey? }` following §5
  (busy → `action.busy` naming the job kind; not installed → `action.notInstalled`; restart only when running or
  starting). Buttons call the action endpoints; errors show a Mantine notification with `error.<code>`.
- Empty state: "No servers yet" and a button to the create page.

## Tests

- `lib/actions.test.ts`: a table over every state × an exclusive job or none, checked against §5.

## Done when

- `pnpm check` passes; a screenshot at 390 px and at 1280 px in the PR.

## Preflight additions (2026-12-17)

Decided by the orchestrator after a spec review with the pinned versions; they override the Spec above where they
differ.

- Busy means an exclusive job only: `install`, `restart`, `update-image`, `delete`. `start`, `stop` and `update-check`
  jobs show a badge but do not disable actions. Test every job kind.
- Actions: Install when `not-installed` (a failed install would otherwise be a dead end); Start when `stopped` or
  `faulted`; Stop when `running`, `starting`, or `stopped` with desired `running` (crash back-off); Restart when
  `running` or `starting`.
- Notifications: a small toaster built on Mantine core's `Notification` component (no new dependency).
- Copy buttons: `navigator.clipboard` needs a secure context and is missing over plain HTTP on a VPN address; fall
  back to a hidden textarea with `document.execCommand('copy')`. Put it in `src/lib/clipboard.ts` (M4-05 reuses it).

## Out of scope

- Create flow (M4-04), instance page (M4-05).
