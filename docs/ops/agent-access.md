# Agent access over MCP

An agent with a `read` API token connects to Core's `/mcp` endpoint to read instances, jobs, activity, console lines and
the introspection views of `/api/v1/debug/*` ([ADR-0010](../decisions/0010-agent-access-and-mcp.md)). Every tool is
read-only; every result is redacted and every call writes an `mcp.call` activity row with actor `token:<name>`.

## Create a token

On the host, inside the running Core container:

```sh
docker exec gamewarden-core gw token create --name agent
```

The command prints the token once (`gw_…`); store it where the agent can read it and do not commit it. For the dev
stack use `docker exec gamewarden-dev-core gw token create --name agent`. Revoke a token by name with
`docker exec gamewarden-core gw token revoke agent`.

## Endpoint

- Prod: `http://<host>:8380/mcp`
- Dev: `http://<host>:8381/mcp`

The endpoint uses stateless Streamable HTTP and requires `Authorization: Bearer <token>` on every request; a session
cookie is not accepted. `POST` carries the JSON-RPC messages; `GET` and `DELETE` answer `405`. The client address must
be in `GW_ALLOW` and the `Host` header must be an IP literal, `localhost` or `GW_PUBLIC_HOST` (port ignored). The
endpoint does not implement OAuth, so `/.well-known/*` probes answer `404`. Use the bearer header shown below.

## Claude Code

Checked against the Claude Code MCP documentation (`https://code.claude.com/docs/en/mcp.md`) on 2026-12-18:

```sh
claude mcp add --transport http gamewarden http://<host>:8380/mcp \
  --header "Authorization: Bearer <token>"
```

Use the dev URL `http://<host>:8381/mcp` for the dev stack.

## OpenCode

Checked against the OpenCode MCP servers documentation (`https://opencode.ai/docs/mcp-servers.md`, the current V2
config) on 2026-12-18. V2 puts server names under `mcp.servers`, not directly under `mcp`; `oauth: false` keeps a
bearer-header server from attempting OAuth discovery. Put the token in an environment variable (`GW_MCP_TOKEN`) and
reference it with `{env:GW_MCP_TOKEN}`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "gamewarden": {
        "type": "remote",
        "url": "http://<host>:8380/mcp",
        "oauth": false,
        "headers": {
          "Authorization": "Bearer {env:GW_MCP_TOKEN}"
        }
      }
    }
  }
}
```

Use the dev URL `http://<host>:8381/mcp` for the dev stack. To add it with the CLI instead, run
`opencode mcp add gamewarden --url http://<host>:8380/mcp --header 'Authorization=Bearer <token>'` (OpenCode 2.5.1
takes `key=value` for `--header`).

## Tools

Each tool returns one text content containing pretty-printed JSON:

| Tool | Input | Returns |
| --- | --- | --- |
| `list_instances` | none | Instances with state, ports and active job |
| `get_instance` | `{ id }` | Instance detail, including settings, secret keys and crash record |
| `list_jobs` | `{ instanceId?, state?, limit? }` | Jobs, newest first (limit default 50, max 200) |
| `get_job` | `{ id }` | One job with its log |
| `list_activity` | `{ instanceId?, limit? }` | Activity rows, newest first (limit default 50, max 200) |
| `tail_console` | `{ id, lines? }` | The last console lines from the ring (default 100, max 500) |
| `get_reconcile_state` | none | Desired and actual state, last plan and crash record per instance |
| `get_queues` | none | Running and waiting queue items per instance |
| `inspect_runtime` | `{ id }` | Masked Docker inspect record of the instance's container |
| `get_config` | none | Core configuration and loaded adapters |
| `run_doctor` | none | Host doctor checks |
| `get_core_logs` | `{ instanceId?, jobId?, level?, limit? }` | Recent Core log lines from the ring (limit default 200, max 2000) |

A failed tool call returns `isError: true` with `{ "error": { "code", "message" } }`; unexpected failures answer code
`internal` without the error message. Write tools (reconcile now, restart, log level, read-only container commands and
file reads, fault injection) come with dev mode ([REQ-AG-005](../product/requirements/agents.md#req-ag-005-dev-mode)) in
`NEXT`. Destructive actions are never exposed over MCP.
