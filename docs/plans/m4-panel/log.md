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
