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

## Out of scope

- The `debug/logs` endpoint itself (M3-03).
