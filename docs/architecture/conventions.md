---
id: conventions
title: Code conventions
status: draft
date: 2026-12-17
sources:
  - docs/decisions/0007-single-host-modular-core.md
  - docs/decisions/0012-mvp-toolchain-and-dependencies.md
  - docs/guides/testing.md
---

# Code conventions

How the code is laid out and written. Every packet follows this page; a packet that needs to break a rule says so and
changes this page in the same pull request.

## Repository layout

```text
package.json                 root scripts only; "private": true; packageManager pnpm@12.29.0
pnpm-workspace.yaml          apps/*, packages/*
tsconfig.base.json           shared compiler options
eslint.config.js             flat config, includes the layer rule
.prettierrc.json
vitest.config.ts             projects: unit, docker
packages/contracts/          @gamewarden/contracts
  src/index.ts               re-exports
  src/adapter.ts             adapter manifest zod schema
  src/api/*.ts               request and response schemas per resource
  src/events.ts              SSE event schemas
  generated/                 adapter.schema.json, openapi.json (written by `pnpm gen`, committed)
apps/core/                   @gamewarden/core
  src/main.ts                process entry: config → db → app → api → listen
  src/cli.ts                 the `gw` command
  src/config.ts              environment parsing (configuration.md)
  src/shared/                pure helpers every layer may use (redact.ts)
  src/domain/                pure logic: state.ts, crash.ts, converge.ts, spec-hash.ts
  src/app/                   ports.ts, commands.ts, queue.ts, jobs/*.ts, reconciler.ts, scheduler.ts, events.ts, reads.ts
  src/infra/docker/          client.ts (thin Engine API client), runtime.ts (DockerRuntime), streams.ts
  src/infra/db/              node-sqlite-dialect.ts, db.ts, schema.ts, migrations/NNNN-name.ts, repos/*.ts
  src/infra/                 adapters.ts, doctor.ts, ids.ts, clock.ts, secrets.ts
  src/api/                   server.ts, auth.ts, routes/*.ts, sse.ts, mcp.ts, static.ts
  test/                      fakes (FakeRuntime, fake clock) and helpers
apps/panel/                  @gamewarden/panel (Vite)
  src/routes/                TanStack file routes
  src/api/                   schema.d.ts (generated), client.ts, events.ts
  src/i18n/                  en.ts, vi.ts, index.ts
  src/components/
adapters/<game-id>/adapter.json
deploy/                      compose.yaml, .env.example, dev/compose.yaml, dev/.env.example, dev/systemd/*
images/                      game images (existing)
```

## Layers

| Folder | May import | Must not import |
| --- | --- | --- |
| `packages/contracts` | `zod` | anything in `apps/` |
| `apps/core/src/shared` | `@gamewarden/contracts`, other `shared` files | every other layer, `node:*` |
| `apps/core/src/domain` | `@gamewarden/contracts`, other `domain` files | `app`, `infra`, `api`, `node:*`, any package with I/O |
| `apps/core/src/app` | other `app` files, `domain`, `contracts` | `infra`, `api`, `node:*` (reach the outside through `app/ports.ts`) |
| `apps/core/src/infra` | `app/ports.ts` (types), `domain`, `contracts`, `node:*`, ADR-0012 packages | `api` |
| `apps/core/src/api` | `app`, `contracts`, `fastify` and plugins, the MCP SDK | `infra` (except in `main.ts` wiring) |
| `apps/core/src/main.ts`, `cli.ts`, `gen.ts`, `healthcheck.ts` | everything | |
| `apps/core/test/` | everything (fakes and helpers) | |
| `apps/panel` | `contracts` (types only), its generated client | `apps/core` |

Every layer may import `shared`. ESLint enforces the table with `no-restricted-imports` per folder; `pnpm lint`
fails on a breach.

## TypeScript

- `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `erasableSyntaxOnly`,
  `allowImportingTsExtensions`, `noEmit`, `module` and `moduleResolution` `nodenext`, `target` `es2024`,
  `types: ["node"]` (TypeScript 6 does not resolve `node:*` modules without it; M1-01).
- Relative imports end in `.ts`. Named exports only; no default exports except where a tool requires one (Vite config,
  route files).
- No `enum`, `namespace` or constructor parameter properties (Core runs with type stripping). Use string unions.
- No `any`; `unknown` and a zod parse at every boundary (HTTP bodies, Docker responses that matter, adapter files,
  environment).
- Time comes from the `Clock` port (`now()`, `setTimer()`), never `Date.now()` or `setTimeout` in `domain` or `app`.
- Ids from `infra/ids.ts`: instance ids are slugs of the name (`palworld-main`); job, token and activity ids are 16
  random base32 characters.

## Errors

- `app` throws `AppError(code, message, details?)`; `code` is kebab-case (`port-conflict`, `busy`, `not-installed`).
- `api` maps codes to HTTP status in one table (`api/errors.ts`) and answers
  `{ "error": { "code", "message", "details"? } }` ([API](contracts/api.md#errors)).
- Unexpected errors are logged with the request id and answered as `500 internal` without the stack.

## Logs and secrets

- Use the injected logger (Fastify's pino child), never `console.log` in Core (the CLI prints to stdout).
- Log fields: `instanceId`, `jobId`, `reqId`, `actor` where they apply.
- Every log line passes `redact()` from `shared/redact.ts` (registered secret values, and keys matching
  `/password|secret|token/i`); every API response, SSE event and MCP result passes `redactSecrets()` (registered values
  only), except the two successful responses that carry a secret on purpose (reveal, token creation), marked by the
  route flag `config: { revealsSecret: true }`; they still send `cache-control: no-store`, and an error reply from them
  is still redacted (REQ-QUAL-005). Container environments are never logged. The one exception is the first-run setup
  token (REQ-ACC-001), logged on purpose.

## Database

- Kysely only, through repository functions in `infra/db/repos/`; no SQL in `app`.
- Columns `snake_case`; TypeScript and JSON `camelCase`; dates stored as ISO-8601 `TEXT` in UTC; booleans as `0`/`1`
  (S2 rules, [data model](data-model.md)).
- A schema change is a new migration file; a merged migration is never edited.

## Tests

| Kind | File | Runs in |
| --- | --- | --- |
| Unit (domain, app with fakes, panel helpers) | `*.test.ts` next to the code | `pnpm test` (CI) |
| Database | `*.db.test.ts`, a temporary file per test file | `pnpm test` (CI) |
| API | `*.api.test.ts`, Fastify `inject()` | `pnpm test` (CI) |
| Container | `*.docker.test.ts`, real Docker with the fake-game image | `pnpm test:docker` (CI job `docker`) |
| Panel end to end | `apps/panel/e2e/*.spec.ts`, Playwright | `pnpm test:e2e`, on demand |

Container tests name everything `gw-test-<random>` and label it `io.github.vinh466.gamewarden.owner=test`, and remove
only what they created ([testing](../guides/testing.md#docker-on-a-shared-machine)). Table cases in
[lifecycle](lifecycle.md) are tests with the case id in the test name (`it('R3: …')`).

## Scripts

| Script | Does |
| --- | --- |
| `pnpm typecheck` | `tsc --noEmit` in every package |
| `pnpm lint` / `pnpm format:check` | ESLint / Prettier check |
| `pnpm test` | Unit, database and API tests |
| `pnpm test:docker` | Container tests (needs Docker and `gamewarden-fake-game:test`, built by `pnpm build:fake-game`) |
| `pnpm gen` / `pnpm gen:check` | Write / verify `packages/contracts/generated/*` and the panel's `schema.d.ts` |
| `pnpm check` | `typecheck`, `lint`, `format:check`, `test`, `gen:check`, `node scripts/check-docs.ts`: the CI gate |
| `pnpm dev` | Core on the dev machine with `GW_CORE_ID=local`, data in `./.data/`, panel through Vite |
| `pnpm build` | Build the panel into `apps/panel/dist` |

## Panel

- Mantine components, TanStack Router file routes, TanStack Query for every server read; no global store.
- Every string comes from `t('key')`; `vi.ts` is typed `Dictionary = Record<keyof typeof en, string>`, so a missing
  Vietnamese string fails `typecheck` (REQ-QUAL-003).
- `@gamewarden/contracts` is imported for types only; the panel trusts Core's responses and events (same release, already
  validated by Core with the same schemas).
- Live data: one `EventSource` on `/api/v1/events`; on each event, update or invalidate the matching query; on
  reconnect, invalidate everything (ADR-0006).
- Works at 390 px wide (REQ-QUAL-002); light and dark follow the system.
