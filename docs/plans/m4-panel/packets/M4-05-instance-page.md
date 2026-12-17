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

## Preflight additions (2026-12-18)

Decided by the orchestrator after a spec review against the merged M4-01/M4-02 code and Core; they override the Spec
above where they differ.

- Reveal is never a `useQuery`: every `hello` invalidates all queries, which would send the reveal POST again and
  write another `secret.revealed` activity row. Call the client directly; keep the value only in component state;
  clear it after 30 s and on unmount; the mutation uses `gcTime: 0`.
- `PATCH`, start and stop return the summary only: never write it over the `queryKeys.instance(id)` cache (the detail
  shape is larger); merge the summary fields or invalidate.
- Settings: the detail has no manifest; load `GET /adapters/{adapterId}` (`queryKeys.adapter(id)`). When `manifest` is
  null or the answer is 404, show "adapter not loaded" and disable the form. Save sends only the changed keys and is
  disabled while the form is unchanged or an exclusive job runs (`409 busy` still handled).
- Console stream: clear the ring before each new `EventSource` (a new stream replays the ring with no `reset`
  first); an EventSource closed for good (401, 404, or 502 from the Vite proxy while Core restarts) reopens after 3 s
  as M4-02 does, unless the instance is gone; the console tab uses `keepMounted={false}` and the stream closes on
  unmount. Test that a fresh connection clears the ring.
- Console input: visible only when `console.stdin`; enabled only in `running`/`starting`; `maxLength` 1000, no line
  breaks, Enter on an empty line does nothing; lines render as plain text (never HTML).
- Delete: send the typed value as `confirmName` exactly; the enable rule is a pure, tested `canDelete()`; a purge
  refused with `adapter-missing` says to delete without purging.
- When the instance leaves the list (`instance.removed`) or its detail answers 404, show "Server deleted" with a link
  to the dashboard.
- The active-job link is `/jobs?job=<id>` (M4-06 reads that search parameter); "health" means the `unhealthy` flag;
  `faultedReason` maps to keys `faulted.<reason>`, falling back to the raw text.
- Copy buttons reuse `src/lib/clipboard.ts` from M4-03; the theme and `queryKeys` from M4-04.

## Out of scope

- Schedules and image update UI (M5-02, M5-03).
