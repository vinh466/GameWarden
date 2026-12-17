# M4-05: Server page: overview, console, settings, secrets, delete

- **Milestone:** [M4](../plan.md) · **Depends on:** M4-04 · **Size:** L · **Risk:** medium
- **Requirements:** REQ-VIS-002, REQ-LC-003, REQ-LC-010, REQ-AD-003, REQ-QUAL-004, REQ-QUAL-005
- **Branch:** `feat/m4-05-instance-page`

## Goal

Everything about one server on one page: what it runs and how it is doing, its live console, its settings, its
passwords on request, and a safe delete.

## Read first

- [API](../../../architecture/contracts/api.md): `GET/PATCH/DELETE /instances/{id}`, console rows, reveal row, Events
  (console stream).
- REQ-VIS-002 in [visibility](../../../product/requirements/visibility.md); REQ-LC-010 in
  [lifecycle](../../../product/requirements/lifecycle.md); REQ-QUAL-004 in [quality](../../../product/requirements/quality.md).

## Paths

`apps/panel/src/routes/_app/instances/$id.tsx` (and child routes if used),
`apps/panel/src/components/{Console.tsx,SecretsPanel.tsx,DeleteInstance.tsx,InstanceOverview.tsx}`,
`apps/panel/src/lib/console.ts`, i18n files, tests.

## Spec

- Header: name, `StateBadge`, actions (M4-03's `InstanceActions`).
- **Overview**: game, image reference, build id, installed at, connect address (copy), ports, memory limit, health;
  crash info (count, next restart time); a `faulted` alert with the reason and "Start clears it"; the active job with
  progress and a link to it.
- **Console**: `EventSource` on `/api/v1/instances/{id}/console` (reconnects with `Last-Event-ID` by itself); keep at
  most 2000 lines (`lib/console.ts`, a pure ring with `reset` handling); monospace, stderr lines tinted; auto-scroll
  unless the user scrolled up ("Jump to latest" button). Input box only when `console.stdin`; Enter sends; errors as
  notifications.
- **Settings**: `SettingsForm` with current values; save → `PATCH`; a note "Applied at the next start" with a Restart
  button when running.
- **Secrets**: keys and env names; "Reveal" → `POST …/reveal` → value with copy button, hidden again after 30 s.
- **Delete** (danger zone): a modal; "Also delete the world and game files" checkbox; when checked, the Delete button
  stays disabled until the typed name matches (REQ-LC-010, REQ-QUAL-004). On success go to the dashboard.

## Tests

- `lib/console.test.ts`: cap at 2000; `reset` clears then refills; duplicate ids ignored.

## Done when

- `pnpm check` passes; in the PR, a fake-game run: console shows the ready line, `save` typed and echoed, settings
  changed and applied after restart, a delete with purge.

## Out of scope

- Schedules and image update UI (M5-02, M5-03).
