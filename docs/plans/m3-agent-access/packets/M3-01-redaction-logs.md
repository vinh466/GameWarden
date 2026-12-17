# M3-01: Redaction everywhere, structured logs, Core log ring

- **Milestone:** [M3](../plan.md) · **Depends on:** M2-11 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-QUAL-005, REQ-AG-004 (L0)
- **Branch:** `feat/m3-01-redaction-logs`

## Goal

No secret leaves Core through any channel, proven by one seeded-secret test; every log line carries its ids; recent log
lines are kept for `debug/logs`.

## Read first

- [Conventions](../../../architecture/conventions.md#logs-and-secrets): Logs and secrets.
- [ADR-0010](../../../decisions/0010-agent-access-and-mcp.md): L0, Secrets.
- [API](../../../architecture/contracts/api.md#debug-apiv1debug): the `debug/logs` row.

## Paths

`apps/core/src/infra/{redact.ts,log.ts}`, `apps/core/src/api/server.ts`, `apps/core/src/main.ts`, any
`apps/core/src/**` file that logs without the ids, `apps/core/test/e2e/secrets.docker.test.ts`, tests.

## Spec

- `infra/log.ts`: `createLogger(config)` returns pino writing JSON to stdout **and** to an in-memory ring of the last
  2000 entries; every entry passes `redact()` before both. `logRing.query({ instanceId?, jobId?, level?, limit })`.
- Child loggers: requests carry `reqId`; queue items and jobs carry `instanceId` and `jobId`; commands carry `actor`.
  Fix every log call in `apps/core/src` that lacks the ids it has at hand.
- The first-run setup token stays the one value logged on purpose (M2-08).
- Docker error messages can quote container env: pass them through `redact()` before logging or returning.

## Tests

- `log.test.ts`: ring keeps 2000; filters by `instanceId`, `jobId`, `level`; a registered secret inside a message is
  `••••` in the ring.
- `secrets.docker.test.ts` (core process helper from M2-11): create a fake-game instance with a known
  `adminPassword` typed at create; install, start, console `save`, stop, a failed console POST; then collect the
  child's stdout, every `GET` endpoint's body (instances, detail, jobs with logs, activity, adapters), 5 s of
  `/api/v1/events` and the console stream; the secret appears nowhere (REQ-QUAL-005 acceptance).

## Done when

- `pnpm check` and `pnpm test:docker` pass.

## Preflight additions (2026-12-17)

Decided by the orchestrator after a spec review against the merged code; they override the Spec above where they
differ.

- Redaction stays in `apps/core/src/shared/redact.ts` (not `infra/redact.ts`); `infra/log.ts` is new.
- Do not import `pino` (it is not a direct dependency; ADR-0012). Give Fastify
  `logger: { level, stream, serializers }`, where `stream.write(line)` parses the JSON line, runs `redact()` on the
  parsed object (never on the string: a secret containing `"` or `\` is escaped in JSON and would not match),
  serialises it again, then writes it to stdout and pushes it to the ring. Every Core log goes through `app.log` or a
  child of it, as today.
- The setup-token line goes to stdout only, never into the ring: a read token can read the ring through
  `debug/logs` (M3-03) and must not be able to claim the Operator account.
- `level` in `logRing.query` is a minimum: `warn` returns `warn` and `error`.
- The secrets test proves something: send the secret itself as a console line (the fake game answers
  `Unknown command: <secret>`), then for every channel (stdout, the ring, the console ring, activity, every GET)
  assert `••••` is present and the secret is absent. Mutation check, stated in the PR: with `redact` and
  `redactSecrets` turned into identity functions, the test fails.

## Out of scope

- The `debug/logs` endpoint itself (M3-03).
