# M4 log

Append-only. Newest last. One entry per packet done or release: date, packet, what was built, deviations and why,
follow-ups.

- **2026-12-17.** Spec preflight for M4-01 to M4-03 (with notes for M4-04 and M4-06): a Claude reviewer built a
  throwaway panel with the pinned versions and found, among others, that `moduleResolution: nodenext` silently turns
  router types into `any`, that Vite's string proxy breaks Core's CSRF check, and that `EventSource` stops for good on
  a 502. The orchestrator decided each ("Preflight additions" in the packets); no new dependency (a small toaster on
  Mantine core instead of `@mantine/notifications`).

- **2026-12-17.** M4-01 done: `apps/panel` (React 19, Vite 8, TanStack Router file routes under a pathless `_app`
  layout with placeholders for every later page, TanStack Query, Mantine 9 `AppShell` with a burger under 768 px),
  the `openapi-fetch` client on `/api/v1` with `ApiError` parsed from the error body and a 401 redirect to
  `/login?next=…` (not from `/login` or `/setup`), typed i18n (`vi` must have every `en` key or typecheck fails),
  `gen`/`gen:check` covering the generated `schema.d.ts`, and Core serving `apps/panel/dist` with an SPA fallback
  only for non-`/api`, non-`/mcp` paths (hashed `/assets/*` immutable, HTML revalidated). The Dockerfile builds the
  panel in its own stage; apt and the prod install stay cached. Review (Claude, risk medium) found patterns later
  packets would copy wrongly: an inline `type` import pulled zod into the bundle (+100 kB; lint now forbids it), the
  query client retried 401/404 three times and was not in router context, no shared `errorText`, `lang` never
  updated. Fixed in round 2, which also added `queryKeys.ts` and accessibility labels. Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, two rounds (about 22 + 10 min).

- **2026-12-18.** M4-02 done: `/setup` and `/login` with Core's rules checked per field (errors on the input, focus on
  the first invalid one), the `_app` guard as a tested `requireSignedIn()` (setup needed → `/setup`; 401 →
  `/login?next=…`; any other error re-thrown, never a redirect loop), `next` accepted only as a same-origin path,
  sign-out clears the cache, and one `EventSource` whose events update the query caches through a pure, tested
  `applyEvent()`; a closed stream checks `/auth/me` and reopens after 3 s; the banner shows after 2 s in error.
  Review (Claude, risk medium): a wrong password showed "Please sign in." (Core answers `unauthenticated`), the guard
  had no test, and a job Core queues without `instance.updated` was lost from `activeJob`; fixed in round 2. The
  orchestrator ran the manual steps in headless Chrome against a real Core (17 checks: setup, wrong token, sign out
  and in with `next`, open redirect refused, throttling after five wrong passwords, banner on Core restart, `lang`)
  and added `aria-invalid` to password inputs, which Mantine 9.9 `PasswordInput` does not set. Worker: opencode
  `gw-worker`, `deepseek-v4.1-flash`, two rounds (about 11 + 6 min).

- **2026-12-18.** Second spec preflight, for M4-04 to M4-07, against the merged M4-01/M4-02 code and Core. Main
  finds: Mantine 9.9's default colours fail AA contrast on every page (a theme fix lands in M4-04), pre-filled port
  defaults would make a second create fail with `port-conflict` (inputs now start empty, Core proposes), a reveal
  done as a query would re-send on every `hello` and log a reveal each time, a new console stream replays the ring
  without a reset, and the e2e runner needs the setup token without Core's helper using it. The orchestrator decided
  each ("Preflight additions" in the packets), including a confirmation before cancelling a running install.

- **2026-12-18.** M4-03 done: the dashboard lists instances from `queryKeys.instances`, kept live by the event stream
  (no polling): name, game, `StateBadge` (text plus a light colour; a named loader while working), the active job with
  its percent, the `unhealthy` warning, ports, and the connect address with a copy button that falls back to
  `execCommand('copy')` over plain HTTP. `availableActions()` follows lifecycle §5 and the preflight (only exclusive
  jobs disable actions; Install when not installed; Stop also for a crash back-off), tested over every state, desired
  state and job kind. A small toaster on Mantine core and `lib/clipboard.ts` are shared for later pages. Review by the
  orchestrator (risk low) plus a headless-Chrome run against a real Core and the fake game (18 checks: empty state, a
  card appearing live, install → running → stop → start, restart disabling actions, copy, a refused action's
  notification, 390 px without overflow, Vietnamese); no finding. Worker: opencode `gw-worker`, `deepseek-v4.1-flash`,
  one round (about 18 min).

- **2026-12-18.** M4-04 done: `/instances/new` lists valid adapters as cards (each button named after its game,
  the support level as text), then a form built from the manifest by `lib/settings-form.ts` (`formModel`,
  `toRequestValues` turning number inputs into numbers, `validateSettingValues`, `issuesToFieldErrors` returning field
  errors plus form-level messages so no issue is lost). Ports start empty with "auto (default N)" and only typed ports
  are sent; `port-conflict` lands under the matching port with its holder; secrets without `generate` are empty or at
  least 8 characters; `name-taken` and the reserved name `new` (now also refused by Core and documented) land on the
  name field. The theme fixes Mantine's default contrast (dimmed text 8.2:1). Review (Claude, risk medium): number
  strings reached Core, unknown issue paths were lost, card buttons had identical names; fixed in round 2. Browser run
  against a real Core with the fake game: 19 checks (Core proposing a free port, a typed taken port, `"08"` sent as 8,
  focus and `aria-invalid`, 390 px, Vietnamese). Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, two rounds
  (about 11 + 7 min).

- **2026-12-18.** M4-05 done: the server page with tabs. Overview (game, image, build id, installed at, address with
  copy, ports, memory limit, health, crashes and next restart, a `faulted` alert, the active job with a link). Console:
  one `EventSource` per open tab, the ring (2000 lines, pure `lib/console.ts`) cleared before each new stream, a closed
  stream probes `/auth/me` and the detail before reopening after 3 s, plain text with stderr tinted, "Jump to latest",
  stdin only when the game has it and it runs, focus kept after a send. Settings: the adapter's manifest through
  `GET /adapters/{id}`, only changed keys in the `PATCH` (clearing a text setting counts), "Applied at the next start"
  with Restart. Secrets: reveal as a mutation without cache, shown in component state and cleared after 30 s, on tab
  switch and unmount. Delete: purge only with the exact typed name. A deleted instance (event or 404) shows "Server
  deleted"; a failed background refetch shows an alert above the content instead of replacing the page. Review
  (Claude, size L): focus lost after a console send, the page replaced on a refetch error; fixed in round 2. Browser
  run against a real Core with the fake game: 28 checks. Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, two
  rounds (about 14 + 3 min).

- **2026-12-18.** M4-06 done: Jobs (newest first, state and server filters as `[...queryKeys.jobs, filters]`, a drawer
  opened from `/jobs?job=<id>` with the live log, cancel per the pure `canCancel()` and a confirmation before
  cancelling a running install or image update), Activity ("who · what · when" from `lib/activity.ts`, every action
  of lifecycle §10 in both languages tested with Core's real `details`, unknown actions fall back to the raw text,
  "Load more" with `before`), Settings (Core version, the host doctor, API tokens shown once in a modal with
  `gcTime: 0`, revoke). Review by the orchestrator (risk low): no finding; follow-up for M4-07: `canCancel()` should
  also respect the image update's cancellable steps once M5-03 merges (Core answers `409 not-cancellable` meanwhile).
  Browser run against a real Core with the fake game: 21 checks (drawer from the URL and after reload, token works
  then is refused after revoke, no unfilled placeholders in en or vi, 390 px). Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, one round (about 22 min).

- **2026-12-18.** M4-07 done: `pnpm test:e2e` (root `scripts/e2e.ts`) builds the panel and the fake-game test image,
  installs Chromium, starts one real Core through `startCore({ skipSetup: true })` and runs Playwright with one worker:
  setup with the token from the log, the main path (create, running, console ready line, `save`, stop, sign out), axe
  on every page in light and dark after the data is visible (zero serious or critical; the light theme's tinted text
  colours were darkened to pass AA), the phone size, screenshots at 390 and 1280 px including Schedules, and an image
  update against a newer local tag. Panel follow-ups from M5: `canCancel()` follows Core's per-step rules, and the
  overview's job link is a router link. Review by the orchestrator (risk low): `pnpm test:e2e` re-run (21 + 1
  passed, nothing left behind); guard-off: a changed activity sentence fails the suite. Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, one round (about 44 min).
