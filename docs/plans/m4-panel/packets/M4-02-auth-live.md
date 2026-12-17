# M4-02: First run, sign-in and live data

- **Milestone:** [M4](../plan.md) · **Depends on:** M4-01, M2-10 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-ACC-001, REQ-ACC-002, REQ-VIS-005
- **Branch:** `feat/m4-02-auth-live`

## Goal

The Operator sets up and signs in from the panel; every page gets live data from one event stream; a lost connection
shows a banner and recovers by itself.

## Read first

- [API](../../../architecture/contracts/api.md): the setup and auth rows, Events.
- [Conventions](../../../architecture/conventions.md#panel): Panel.
- REQ-ACC-001, -002 in [access](../../../product/requirements/access.md); REQ-VIS-005 in
  [visibility](../../../product/requirements/visibility.md).

## Paths

`apps/panel/src/routes/{setup.tsx,login.tsx,__root.tsx,_app.tsx}`, `apps/panel/src/api/{events.ts,auth.ts}`,
`apps/panel/src/components/ConnectionBanner.tsx`, `apps/panel/src/i18n/{en.ts,vi.ts}`, tests.

## Spec

- Route guard (`_app.tsx`, the layout of every signed-in page): `GET /setup` → `needed` sends to `/setup`;
  `GET /auth/me` 401 sends to `/login?next=<path>`.
- `/setup`: fields setup token (with the hint "printed in Core's log: `docker logs gamewarden-core`"), username,
  password and repeat (≥ 12 characters); on success go to the dashboard.
- `/login`: username, password; `too-many-attempts` shows the wait in minutes; on success go to `next` or `/`.
- Sign-out in the header: `POST /auth/logout`, then `/login`.
- `useLiveEvents()` (`api/events.ts`), mounted once in `_app.tsx`: one `EventSource('/api/v1/events')`; on `hello`
  invalidate every query; `instance.updated` updates the `['instances']` list and `['instance', id]` caches in place;
  `instance.removed` removes them; `job.updated`/`job.log` invalidate `['jobs']` and `['job', id]`;
  `activity.created` invalidates `['activity']`.
- `ConnectionBanner`: shown when the stream has been in error for more than 2 s ("Lost connection to GameWarden.
  Reconnecting…" / "Mất kết nối tới GameWarden. Đang kết nối lại…"); hidden on the next `hello`.

## Tests

- `api/events.test.ts`: the event → cache action mapping as a pure function (`applyEvent(queryClient, event)`) with a
  real `QueryClient`.
- Manual in the PR: setup, sign out, sign in, a wrong password five times; restart Core (`pnpm dev`) and see the banner
  come and go without a reload.

## Done when

- `pnpm check` passes; the manual steps are described in the PR.

## Preflight additions (2026-12-17)

Decided by the orchestrator after a spec review with the pinned versions; they override the Spec above where they
differ.

- `EventSource` stops for good on any non-200 answer (502 from the Vite proxy while Core is down, 401 after the
  session ends). On `error` with `readyState === EventSource.CLOSED`: call `GET /auth/me`; 401 → `/login`; otherwise
  open a new EventSource after 3 s. Test with a fake EventSource.
- `job.updated` also patches `activeJob` in the `['instances']` and `['instance', id]` caches and clears it when that
  job reaches a final state (Core emits no `instance.updated` for progress).
- `job.log` appends to the `['job', id]` cache by `seq`; it never invalidates a query.
- `instance.updated` inserts unknown ids into the list, merges into the detail and invalidates `['instance', id]`
  (the summary has no crash or `faulted` details).
- Guard: after setup or login reset the `['setup']` and `['me']` queries; on logout `queryClient.clear()`; `next`
  is accepted only when it starts with a single `/`.
- Router redirects use `redirect({ …, throw: true })` (the lint rule `only-throw-error` refuses `throw redirect()`).

## Out of scope

- Data pages (M4-03 onwards).
