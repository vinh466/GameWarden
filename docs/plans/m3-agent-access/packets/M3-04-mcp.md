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

## Out of scope

- Dev-mode tools (REQ-AG-005).
