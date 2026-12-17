# M1 log

Append-only. Newest last. One entry per packet done or release: date, packet, what was built, deviations and why,
follow-ups.

- **2026-12-17.** M1-01 done: root pnpm workspace, TypeScript, ESLint with the layer rule (a `domain` → `infra` import
  fails lint, shown in the PR), Prettier, Vitest projects `unit` and `docker`, `@gamewarden/contracts`,
  `@gamewarden/core` with `infra/ids.ts` and tests. Deviation: `types: ["node"]` in `tsconfig.base.json`; the
  conventions page now says so. Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, one round, about 6 min; review
  by the orchestrator, no findings.

- **2026-12-17.** M1-02 done: `.github/workflows/ci.yml` with jobs `check` (`pnpm check`) and `docker` (fake-game
  image, `pnpm test:docker`) on pull requests and pushes to `main`, actions pinned as in `docs.yml`. Worker: opencode
  `gw-worker`, `deepseek-v4.1-flash`, one round, about 2 min; review by the orchestrator, no findings; the workflow's
  first run on its own pull request is the real check.

- **2026-12-17.** M1-03 done: config parsing, Fastify with zod and OpenAPI 3.1, `/api/v1/health`, error mapping,
  static panel fallback, pino logger with redaction, `gen`/`gen:check`/`dev`, committed `openapi.json`; 20 tests.
  Deviation: the redaction functions live in `app/errors.ts` (re-exported by `infra/redact.ts`) so `api` can use them
  without importing `infra`. Follow-up for the orchestrator: give redaction a neutral home in the conventions (it is
  used by every layer). Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, one round, about 16 min; verify ✓.

- **2026-12-17.** R-01 (follow-up of M1-03, no packet file): redaction moved to `apps/core/src/shared/redact.ts`, a new
  `shared` layer every layer may import (ESLint rule and conventions updated); `app/errors.ts` keeps only `AppError`.
  No behaviour change. Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, one round, about 2 min; review by the
  orchestrator, no findings.

- **2026-12-17.** M1-04 done: `node:sqlite` under Kysely with the S2 adapter, `core.db` with WAL, busy timeout, foreign
  keys, modes 700/600; migration `0001-initial` with every MVP table; `VACUUM INTO` snapshot before pending migrations,
  newest 5 kept; settings repository; startup wiring in `main.ts`. The Claude review found a gap in the spec, not the
  code: Kysely's SQLite adapter runs migrations without a transaction, so a failed migration left partial changes and a
  restart loop would have pruned the clean snapshot. Fixed: a dialect whose adapter enables transactional DDL, and no
  second snapshot for the same version; regression tests for both. Accepted additions to the packet's table: cascading
  `session.operator_id` and `job_log.job_id` foreign keys, defaults `job.attempt` 1 and `schedule.enabled` 1. Worker:
  opencode `gw-worker`, `deepseek-v4.1-flash`, two rounds (about 12 + 4.5 min); review: Claude reviewer (opus), one
  should-fix and two nits, all addressed.

- **2026-12-17.** M1-05 done: Core image on the pinned `node:26-trixie-slim` digest (tini, user `node`, about 182 MB),
  `healthcheck.ts`, `gw` (`version`, `help`, `runCli` tested in-process, `import.meta.main` entry), prod and dev
  Compose and `.env.example`, the dev pull service and timer, `deploy/README.md` with `sudo` steps. Review (Claude,
  opus) found that the version `ARG`s before every `RUN` would have made each `edge` build re-download about 250 MB on
  the host; moved after the last `RUN`, and the orchestrator confirmed `apt-get` and `pnpm install` stay cached across
  revisions. Also fixed from the review: the dev container name in the README, unit file paths, `DOCKER_GID` written by
  `sed`, the `docker.service.d` note. Rulings: dev time zone `Asia/Ho_Chi_Minh` like prod; `Persistent=true` dropped
  from the timer (only meaningful with `OnCalendar=`; the packet asked for it in error). `adapters/.gitkeep` added so
  the image builds before M2-01. Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, two rounds (about 8 + 3 min).

- **2026-12-17.** M1-06 done: `core-release.yml` (strict tag parse with `-rc.N`, tagged commit on `main`, release notes
  with a data contract, the CI gate, `core:X.Y.Z` and `latest` unless rc, a published GitHub Release with the deploy
  files and `SHA256SUMS`; an rc is a prerelease and never "Latest"), `edge.yml` (`core:edge` and `<game>:edge` for each
  `PUBLISHABLE` image, valheim refused), `PUBLISHABLE` now `palworld fake-game`, release notes format and `v0.1.0.md`,
  the guide and `deploy/README.md` with a release-asset → installed-path table. Review (Claude, opus) caught that
  GitHub renames assets starting with a dot (`.env.example`), which would have broken `SHA256SUMS`; assets are now
  `env.example` and `env.dev.example`. The workflows only run after merge: the first `edge` run and the owner's
  `v0.1.0` tag are their real test. Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, two rounds (about 7 + 3 min).
