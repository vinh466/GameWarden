# M1-03: Core server skeleton

- **Milestone:** [M1](../plan.md) · **Depends on:** M1-01 · **Size:** M · **Risk:** low
- **Requirements:** REQ-OPS-003, REQ-QUAL-005 (redaction base)
- **Branch:** `feat/m1-03-core-server`

## Goal

Core starts, reads its configuration, logs JSON, serves `GET /api/v1/health` and the OpenAPI document, maps errors to
the API's error shape, and `pnpm gen` writes `openapi.json`.

## Read first

- [Configuration](../../../architecture/configuration.md#environment-variables): Environment variables.
- [API](../../../architecture/contracts/api.md): Rules, Errors, the `GET /health` row.
- [Conventions](../../../architecture/conventions.md): Errors, Logs and secrets.

## Paths

`apps/core/package.json`, `apps/core/src/{main.ts,config.ts,gen.ts}`, `apps/core/src/app/errors.ts`,
`apps/core/src/api/{server.ts,errors.ts,static.ts,routes/health.ts}`, `apps/core/src/infra/redact.ts`,
`packages/contracts/src/{index.ts,api/common.ts,api/health.ts}`, `packages/contracts/generated/openapi.json`,
root `package.json` (scripts `gen`, `gen:check`, `dev`), tests next to the files.

## Spec

- Dependencies (exact): `fastify 5.12.10`, `fastify-type-provider-zod 7.0.0`, `@fastify/swagger 9.10.0`,
  `@fastify/static 11.0.0`.
- `config.ts`: `loadConfig(env: NodeJS.ProcessEnv): Config`, a zod schema of every variable in the configuration
  page with its default; on failure throw one error listing each bad variable and why. `GW_VERSION` defaults to
  `0.0.0-dev`, `GW_REVISION` to `unknown`.
- `app/errors.ts`: `class AppError extends Error { code: string; details?: unknown }` (no parameter properties).
- `api/errors.ts`: one map from code to HTTP status (the API page's table); Fastify error handler: `AppError` → its
  status and `{ error: { code, message, details } }`; zod validation errors → `400 invalid` with
  `details.issues: [{ path: 'a.b.0', message }]`; anything else → log with `reqId`, answer `500 internal`. Unknown
  `/api/*` routes → `404 not-found` in the same shape.
- `api/server.ts`: `buildServer(deps: { config: Config; logger?: FastifyBaseLogger })` returns the Fastify instance:
  zod type provider, `@fastify/swagger` (OpenAPI 3.1, title `GameWarden Core`, version from config), routes under
  `/api/v1`, `GET /api/v1/openapi.json`. Logger: pino JSON, level `GW_LOG_LEVEL`, `reqId` on each request,
  serializers that pass objects through `redact()`.
- `routes/health.ts`: `GET /api/v1/health` → `{ status: 'ok', version, revision, coreId }`; schemas in
  `packages/contracts/src/api/health.ts`.
- `api/static.ts`: serve `apps/panel/dist` (resolved from `import.meta.url`) at `/` when it exists, with
  `index.html` for any path not under `/api` or `/mcp`; when it does not exist, `GET /` answers a one-line HTML page
  "GameWarden Core is running; the panel is not built."
- `infra/redact.ts`: `registerSecret(value: string)` (ignores values shorter than 6 characters), `redact<T>(value: T): T`
  that deep-copies strings, arrays and plain objects, replaces every registered secret inside strings with `••••`,
  and replaces the value of any key matching `/password|secret|token/i` with `••••`.
- `main.ts`: `loadConfig(process.env)` → `buildServer` → `listen({ host: GW_BIND, port: GW_PORT })`; log
  `GameWarden Core <version> (<coreId>) listening on http://<bind>:<port>`. On `SIGTERM`/`SIGINT`: `close()` then
  exit 0. On a config error: print it and exit 1.
- `gen.ts`: builds the server without listening, writes `packages/contracts/generated/openapi.json` (sorted keys,
  2-space indent, trailing newline); with `--check` compares instead and exits 1 with the file name when it differs.
  Root scripts: `gen` = `node apps/core/src/gen.ts`, `gen:check` = `node apps/core/src/gen.ts --check`,
  `dev` = `GW_CORE_ID=local GW_DATA_DIR=./.data node --watch apps/core/src/main.ts`.

## Tests

- `config.test.ts`: defaults; `GW_CORE_ID=Bad` fails naming the variable; `GW_PORT=0` fails.
- `api/health.api.test.ts` (`inject`): 200 with version and core id.
- `api/errors.api.test.ts`: a test route throwing `AppError('busy')` → 409 shape; a bad body → 400 with an issue path;
  `GET /api/v1/nope` → 404 `not-found`.
- `infra/redact.test.ts`: registered secret inside a nested string is replaced; key `adminPassword` masked; values
  shorter than 6 are not registered.

## Done when

- `pnpm check` passes; `pnpm gen:check` passes with the committed `openapi.json`.
- `pnpm dev` then `curl http://127.0.0.1:8380/api/v1/health` answers.

## Out of scope

- Database (M1-04), auth and the allow-list (M2-08).
