# M3-04: MCP server

- **Milestone:** [M3](../plan.md) · **Depends on:** M3-03 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-AG-001
- **Branch:** `feat/m3-04-mcp`

## Goal

An agent with a read token connects to `/mcp` and reads everything the debug API and the read endpoints show.

## Read first

- [API](../../../architecture/contracts/api.md#mcp-mcp): MCP, with the tool table.
- [ADR-0010](../../../decisions/0010-agent-access-and-mcp.md): Decision.
- REQ-AG-001 in [agents](../../../product/requirements/agents.md).

## Paths

`apps/core/src/api/mcp.ts`, `apps/core/src/api/server.ts`, `apps/core/package.json`
(`@modelcontextprotocol/sdk 1.32.2`), `docs/ops/agent-access.md`, tests.

## Spec

- Use the SDK's `McpServer` (`@modelcontextprotocol/sdk/server/mcp.js`) and `StreamableHTTPServerTransport`
  (`…/server/streamableHttp.js`) in **stateless** mode (`sessionIdGenerator: undefined`, a new server and transport per
  request). Mount `POST /mcp` in Fastify: hand `request.raw`, `reply.raw` and the parsed body to
  `transport.handleRequest`, and `reply.hijack()` first. `GET` and `DELETE /mcp` → `405`.
- Auth: the allow-list applies; a bearer token is required (a session cookie is not accepted); otherwise `401` before
  the SDK runs.
- Tools: every MVP row of the API page's MCP table, with zod input schemas, calling `app/reads.ts` and the console
  service (`tail_console`: the ring's last `lines`, default 100, at most 500). Each result is one text content with
  `JSON.stringify(redact(result), null, 2)`; an `AppError` becomes `isError: true` with its code and message.
- Every call writes activity `mcp.call` (actor `token:<name>`, `details: { tool }`).
- `docs/ops/agent-access.md`: create a token (`docker exec gamewarden-core gw token create --name agent`), the URL
  (`http://<host>:8380/mcp`, dev `8381`), and how to add it to Claude Code
  (`claude mcp add --transport http gamewarden <url> --header "Authorization: Bearer <token>"`) and to opencode
  (`opencode.json`, an `mcp` entry of type `remote` with `url` and `headers`) `[A]` check both against their current
  docs when writing; what the tools return; that write tools come with dev mode (`NEXT`).

## Tests

- `mcp.api.test.ts`: listen on `127.0.0.1:0`; the SDK `Client` with `StreamableHTTPClientTransport` and a read token
  lists the tools (names equal the table) and calls `list_instances` and `get_reconcile_state`; without a token →
  401; a session cookie alone → 401; an activity row `mcp.call` exists; a seeded secret is not in any result.

## Done when

- `pnpm check` passes. On the dev stack after release, the owner's agent connects and lists instances (recorded in the
  [M3 log](../log.md)).

## Preflight additions (2026-12-17)

Decided by the orchestrator after a spec review against the merged code and SDK 1.32.2; they override the Spec above
where they differ.

- New auth mode `token` in `api/auth.ts`: a bearer token only, any method; a session cookie is ignored even when
  valid. `POST`, `GET` and `DELETE /mcp` all use it, so a request without a token gets `401` before the `405`.
  Mutation check: with mode `any`, the cookie-only test fails. The cookie-only test sends a same-origin `Origin`
  header (the CSRF check runs first and would answer `403 csrf` otherwise) and expects `401`.
- Per `POST /mcp`: `new McpServer(...)`, `new StreamableHTTPServerTransport({ sessionIdGenerator: undefined,
  enableJsonResponse: true })`, `await server.connect(transport)`, `reply.hijack()`,
  `await transport.handleRequest(request.raw, reply.raw, request.body)`. On `reply.raw` `close`, call
  `transport.close()` and `server.close()`. Raw-HTTP tests send `Accept: application/json, text/event-stream` (the SDK
  answers `406` without it).
- `hijack()` skips `onSend` and the error handler, and the SDK puts a raw `error.message` in tool errors. So results
  use `redactSecrets()` (not `redact()`), and every tool handler catches everything: an `AppError` becomes
  `isError: true` with its code and the `redactSecrets`-ed message; anything else becomes code `internal` with no
  message, logged with the `reqId`.
- `tail_console` must not subscribe: add `ConsoleService.tail(instanceId, lines)` returning a copy of the ring's last
  lines (Paths add `apps/core/src/app/console.ts` or wherever the ring lives today).
- `mcp.call` activity is written for every `tools/call`, failures included; not for `initialize` or `tools/list`.
- `/.well-known/*` answers `404` (Claude Code probes `/.well-known/oauth-*` after a 401, and the panel's SPA fallback
  would answer `200` HTML). Paths add `apps/core/src/api/static.ts`.
- Positive control in the secrets test: after sending the secret as a console line, `tail_console` contains
  `Unknown command: ••••`.

## Out of scope

- Dev-mode tools (REQ-AG-005).
