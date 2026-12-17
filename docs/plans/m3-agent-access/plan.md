# M3 — Agent access

## Goal

From here on, every release is watched by the owner and the agent on the host: Core is fully observable (logs,
introspection, doctor) and an agent reads it over MCP ([ADR-0010](../../decisions/0010-agent-access-and-mcp.md)).

## Scope

- In: redaction and logs, host doctor, `/api/v1/debug/*`, MCP read tools, the agent access runbook.
- Out: dev mode and write tools (REQ-AG-005, `NEXT`).

## Requirements

REQ-AG-001, REQ-AG-004, REQ-OPS-006, REQ-QUAL-005.

## Packets

| Packet | Goal | Depends on | Size | State |
| --- | --- | --- | --- | --- |
| [M3-01](packets/M3-01-redaction-logs.md) | Redaction everywhere, structured logs, log ring | M2-11 | M | done (2026-12-18) |
| [M3-02](packets/M3-02-doctor.md) | Host doctor | M2-04 | M | done (2026-12-17) |
| [M3-03](packets/M3-03-debug-api.md) | Introspection endpoints | M3-01, M3-02 | M | done (2026-12-18) |
| [M3-04](packets/M3-04-mcp.md) | MCP server and agent access runbook | M3-03 | M | done (2026-12-18) |

Order: M3-01 and M3-02 in parallel, then M3-03, M3-04.

## Release

`v0.3.0`. Owner: tag; create a read token on the dev stack and connect the agent as `docs/ops/agent-access.md`
(written by M3-04) says.

## Done when

- Every packet is done; CI green.
- The agent, connected over MCP to the dev stack, lists instances, reads a job log and runs the doctor; the result is
  in the [M3 log](log.md).

## Log

See [log.md](log.md).
