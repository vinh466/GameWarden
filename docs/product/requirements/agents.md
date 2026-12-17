---
id: REQ-AG
title: Agents and automation
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §7.8
  - docs/plans/p1-product-reframe/plan.md
---

# Agents and automation

Letting AI agents and scripts read and, with approval, act.

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-AG-001: MCP server

- **Tier:** MVP
- **Requirement:** Core serves MCP over streamable HTTP behind the API's bind address and allow-list. An API token
  (REQ-ACC-004) with scope `read` gets the read tools of REQ-AG-004; every call is in the activity feed with the
  token's name; every result is redacted. Destructive actions are never MCP tools.
- **Why:** The agent debugs the real host through MCP (owner, 2026-12-16;
  [ADR-0010](../../decisions/0010-agent-access-and-mcp.md)); read tools open, write tools gated (PRD §10.6).
- **Acceptance:** An MCP client with a `read` token lists instances and reads a job's log; the call shows in the
  activity feed; a revoked token gets 401.
- **Sources:** PRD §7.8 F-AG-1; PRD §10.6; ADR-0010

### REQ-AG-002: Operations agent

- **Tier:** IDEA
- **Requirement:** A chat agent with tools in Discord and the panel; write tools need the Operator's approval.
- **Why:** Help diagnosing problems.
- **Acceptance:** To be defined.
- **Sources:** PRD §7.8 F-AG-2

### REQ-AG-003: Diagnostics bundle

- **Tier:** LATER
- **Requirement:** A redacted bundle of logs, config and system info.
- **Why:** Bug reports and agent help.
- **Acceptance:** The bundle contains no secret.
- **Sources:** PRD §7.8 F-AG-3

### REQ-AG-004: Introspection

- **Tier:** MVP
- **Requirement:** Read-only views of Core's inner state, for the Operator and agents: desired against actual state
  per instance, queues, jobs, the reconciler's last plan, `docker inspect` of Core's own containers, redacted config,
  Core's recent logs and the host doctor; as `/api/v1/debug/*` and as MCP tools (REQ-AG-001). Core's logs are JSON
  lines with request, job and instance ids.
- **Why:** Find problems on the real host without a shell or raw Docker access (owner, 2026-12-16; ADR-0010, L0 and
  L1).
- **Acceptance:** With one instance stopped by hand outside Core, the reconcile view shows desired `running`, actual
  `exited` and the planned start.
- **Sources:** ADR-0010

### REQ-AG-005: Dev mode

- **Tier:** NEXT
- **Requirement:** The Operator turns on dev mode for a set time; while it is on, a `dev` token gets more MCP tools:
  reconcile now, restart an instance (real instances too, through the normal restart job), set the log level, run a
  read-only command or read a file in an instance's container, and inject faults where the Core allows it. It ends by
  itself.
- **Why:** Debug live and try fixes with the agent on the real host (owner, 2026-12-16; ADR-0010, L2).
- **Acceptance:** A `dev` token's restart works while dev mode is on and is refused after it ends.
- **Sources:** ADR-0010
