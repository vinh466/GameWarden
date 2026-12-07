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

- **Tier:** LATER
- **Requirement:** An MCP server in Core with scoped tokens, an audit of every call and redaction of secrets.
- **Why:** Agents read status; read tools open, write tools approved (PRD §10.6).
- **Acceptance:** An MCP client lists instances; a write tool waits for approval.
- **Sources:** PRD §7.8 F-AG-1; PRD §10.6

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
