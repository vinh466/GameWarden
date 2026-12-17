# M2 log

Append-only. Newest last. One entry per packet done or release: date, packet, what was built, deviations and why,
follow-ups.

- **2026-12-17.** M2-02 done: `domain/` types, `deriveState` (rows 1–9), crash policy (`onCrash`, `onRunning`,
  `resetCrashes`), `planConverge` (P1–P11) and the FNV-1a spec hash; 71 tests named by case id (rows 1–9, C1–C6,
  R1–R8, R4b, P1–P11). The orchestrator reviewed the logic against the lifecycle tables: one fix, `onCrash` no longer
  sets `lastExitAt` (the converge executor stores the container's `finishedAt`, M2-06). Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, two rounds (about 8 + 2 min).

- **2026-12-17.** M2-01 done: `AdapterManifestSchema` (strict, field descriptions, settings cross-checks) with the
  generated `adapter.schema.json`; `loadAdapters` (built-in, local override, file name = id, errors with dotted paths,
  unreadable local dir reported); built-in `fake-game` and `palworld` adapters; the contract page explains field
  groups, Core-only checks and loader rules. Review (Claude, opus): the "version or digest" rule was a `.refine` that
  `z.toJSONSchema` drops, so the published schema was looser than Core; now a union (`anyOf`). Worker: opencode
  `gw-worker`, `deepseek-v4.1-flash`, two rounds (about 8 + 6 min).

- **2026-12-17.** M2-03 done: the thin Docker Engine API client on `node:http` (`client.ts`, `streams.ts`, `types.ts`):
  every call of the packet's table, responses parsed with zod at the boundary, frames to lines with per-stream UTF-8
  decoding, abort signals on streams and unary calls, errors through `redact()`. Tests: unit tests against a fake
  Engine on a temporary unix socket (pull progress and abort, error line, wait abort, schema rejection) and 11 Docker
  tests with the fake game. Review (Claude, opus) found that the last log line without a newline was dropped (a
  crashing server's final words), a racy events test, and type casts instead of zod parsing; all fixed. Worker: Claude
  Code (`sonnet`), two rounds (about 4 + 3 min); the first fix run left ten of its own `gw-test-` volumes, which it
  removed (cleanup now removes containers before volumes).

- **2026-12-17.** M2-04 done: the `NodeRuntime` and `Clock` ports, `DockerRuntime` (Core-id names and labels, Core-scoped
  `list`/`events`, spec-hash recreate keeping volumes, RFC 3339 → Docker `since`), and the `FakeRuntime`/`FakeClock`
  test doubles every later packet uses. Review (Claude, opus) found a blocker: volumes were matched by name alone, so a
  purge could have removed a volume that was not Core's (names are ambiguous, e.g. `gw-main-a-b-data`). Now ownership
  is proven by both labels in `ensure` and `remove`, with Docker tests against unlabelled and foreign-labelled volumes
  and containers; the fake matches Docker on exit fields, 409s, event order and health events. The first fix made
  purge fail on absent volumes; the scoped re-review caught it and round 3 fixed it. Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, three rounds (about 19 + 17 + 4 min). The guide now raises any data-ownership packet to Risk
  high.

- **2026-12-17.** Incident and fix-forward (FIX-1): PR #36 (M2-04) was merged with its CI `docker` check failed, by an
  orchestrator command that piped `gh pr checks` into `awk` before `&& gh pr merge`. The failing test was
  `usedHostPorts`: on the CI runner's Docker 28 the container list's `Ports` did not show the binding that Docker 29
  shows. `usedHostPorts` now reads each container's declared `HostConfig.PortBindings`, which works for running and
  stopped containers on both versions; a test covers a created, never-started container. Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, one round (about 5 min). The orchestrator now merges only through `ship.sh`.

- **2026-12-17.** M2-05 done: event schemas, store ports and SQLite repositories, per-instance queues with converge
  coalescing, the job runner (steps, logs capped at 2000, retries on the clock, cancel, `markInterrupted`), the event
  bus, the activity writer and the download lock. Review (Claude, opus) reproduced three bugs: two items could run at
  once on one instance when an item enqueued before its first `await` (the race class v1 suffered from), any
  `AbortError` ended a job as cancelled, and the last progress value was lost. All fixed; the orchestrator confirmed the
  new concurrency test fails on the old `queue.ts` and passes on the fix. Ties in job and activity lists break by
  `rowid`. Worker: Claude Code (`sonnet`), two rounds (about 7 + 1.5 min).

- **2026-12-17.** M2-06 done: commands (create with port and settings validation, install, start, stop, restart,
  update, delete/purge), `buildSpec`, port conflicts across all Cores and a host probe, secrets (generated with
  `crypto`, registered for redaction), the converge executor (crash recording with the container's `finishedAt`,
  per-instance timers, readiness timeout) and the job kinds of lifecycle §7. Worker decisions accepted by review: a
  runtime "refusing" error faults the instance (reason `refusing`) and is never retried (`isRetryable` in the runner);
  a start that never got a running container counts as a crash; a failed install kills its container; delete aborts
  running jobs. Review fixes: a failed `pull` is retried from `pull` (the install keeps its download slot, after a
  deadlock in the worker's first try), no crash is counted when the Operator stops during a start, a failed restart
  queues a converge, a purge with an unloaded adapter fails without purging, user-supplied secrets are empty or at
  least 8 characters (orchestrator ruling: shorter values would not be redacted), `GW_DEFAULT_MEMORY_LIMIT` is
  validated. Follow-up for M2-09: refuse such a purge up front with an API error code. Worker: Claude Code
  (`sonnet`), two rounds (about 13 + 4 min); review: Claude reviewer (opus), approve after one round.

- **2026-12-17.** Spec preflight: before dispatching M2-07, M2-09, M2-10 and M2-11, a Claude reviewer read the packets
  against the merged code and found the kind of gaps that caused most review findings so far (a shutdown that could
  start games through surviving timers, key-based redaction that would break response schemas, a second event bus,
  console follower triggers that miss restarts, a fail-open stream lifetime, test configs that cannot pass). The
  orchestrator decided each and added a "Preflight additions" section to the four packets; conventions now split
  `redact()` (logs) from `redactSecrets()` (responses, events, MCP), and the testing guide says how test-Core
  containers are identified.

- **2026-12-17.** M2-08 done: the access hook (allow-list with IPv4-mapped addresses, Host check against DNS
  rebinding, CSRF by `Origin`, route guard), scrypt passwords, the first-run setup token, sessions with a sliding
  14-day expiry, the login throttle, read-only API tokens, setup/auth/tokens routes and the `gw token` and
  `gw operator reset-password` commands. Security review (Claude, opus) reproduced a blocker and two should-fix
  problems: the route guard failed open for a route without `config.auth`, three parallel `POST /setup` created three
  operators, and parallel wrong logins bypassed the throttle. Fixed: missing `auth` under `/api` and `/mcp` is denied
  and refused at startup, setup runs under a mutex in one transaction, an attempt counts before the password check
  (IPv6 keyed by /64, map swept and capped); also cookie renewal, 400/413/415 for client errors, and a note that
  cookies are not isolated by port over HTTP. The re-review re-ran every probe and approved. The worker had added a
  `minimumReleaseAgeExclude` for `@fastify/cookie@11.1.6` (published the day before); the orchestrator removed it and
  waited until the package passed pnpm's 24-hour release-age policy. Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, two rounds (about 20 + 30 min).

- **2026-12-17.** M2-07 done: `createCore` (one event bus and activity log), the reconciler (start, filtered Docker
  events with back-off 1–30 s reset after 60 s, 30 s sweep, `lastPlan`), `instance.recovered` once per run after a
  host or Core restart (not after an Operator stop), and a shutdown that never acts on games: the reconciler and queues
  close before HTTP drains, an in-flight converge records but skips its action, running items get 10 s. Review fixes:
  a failed `listen` made Core linger with no API (now exits 1; the orchestrator confirmed with two Cores on one port),
  the in-flight converge and drain order above, tests for the recovered negative case and the back-off sequence.
  Real-Docker smoke by the orchestrator: health, setup token, SIGTERM exit 0 in under a second. Worker: Claude Code
  (`sonnet`), two rounds (about 6 + 2 min).

- **2026-12-17.** M2-09 done: the REST API for instances, jobs, adapters and activity (zod contracts, OpenAPI, read
  models with no Docker call, strict bodies, `adapter-missing` and `not-cancellable`, activity cursor, job timestamps),
  `redactSecrets` on every response and event except reveal and token creation, and the production wiring in
  `main.ts` (the server refuses to start unconfigured). Review (Claude, opus) used mutation testing and found the
  secrets test proved nothing (it passed with redaction turned off); it now seeds secrets into the stores and fails
  without redaction. Also fixed: built-in adapter errors reported as local, unknown body keys dropped silently. The
  orchestrator's real-Docker smoke (create, install, run, `docker kill` → crash restart, stop, purge) found one more
  bug the unit tests missed: an empty JSON body on an action answered 400. Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, four rounds (about 33 + 20 + 3 + 5 min).

- **2026-12-17.** M2-10 done: the SSE helper (keepalive, `preClose`, 1 MiB cap, auth re-checked every 60 s), the events
  stream (`hello` first, redacted bus events), the console service (a follower per container re-opened on start
  events with a cursor, a redacted ring, resume by Docker timestamp with gap reads, `reset` when unknown or too far),
  console input through a shared stdin handle (reopen once, then `409`), and the routes. Review (Claude, opus)
  reproduced two blockers: lines arriving during a gap read were lost, and a failed reconnect while Docker was down
  became an unhandled rejection that would crash Core. Both fixed; the orchestrator confirmed both new tests fail on the
  old `console.ts`. The orchestrator's real-Core test: SIGTERM with an events stream and a console stream open → exit 0
  in 73 ms. Worker: Claude Code (`sonnet`), two rounds (about 12 + 5 min).

- **2026-12-18.** M2-11 done: `apps/core/test/helpers/core-process.ts` starts Core as a child process against real
  Docker (test Core id `test-<8 hex>`, a temporary data folder, every inherited `GW_*` removed, a local `fake-game.json`
  adapter on `gamewarden-fake-game:test`), runs first-run setup and signs in; five Docker e2e files cover lifecycle
  (REQ-LC-004), crash with the 10 s back-off proven (REQ-LC-007), a Core restart observed for 4 s with no start or stop
  (REQ-LC-008), two Cores with the same instance name (REQ-OPS-007) and quick clicks (REQ-LC-006). The lifecycle
  scenario found one fix: a clean stop now logs `exit code 0`. Review (Claude, risk medium) found a blocker in the
  failure path: a failed start left a live Core that recreated the containers cleanup removed; now every failure after
  `spawn` kills the child, cleanup kills every child of that Core id before removing anything and never stops at the
  first error, and the helper refuses a Core id or data folder that is not a test one. Fail-first checked. Worker:
  opencode `gw-worker`, `deepseek-v4.1-flash`, two rounds (about 19 + 20 min). `pnpm test:docker`: 29 tests, ~2m50s.
