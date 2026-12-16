---
id: REQ-ACC
title: Access
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §7.1
  - docs/plans/p1-product-reframe/plan.md
---

# Access

Who can reach GameWarden and how they sign in. The MVP has one role, the Operator, and the panel is for a LAN or VPN
only ([ADR-0003](../../decisions/0003-mvp-access-model.md)).

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-ACC-001: First-run Operator account

- **Tier:** MVP
- **Requirement:** On first start Core prints a one-time setup token to its log; the panel asks for it and creates the
  Operator account. The token stops working once used.
- **Why:** Nobody else on the network can claim a fresh install.
- **Acceptance:** On a clean install, the panel creates the Operator with the token from the log; a second attempt with
  the same token is refused.
- **Sources:** PRD §7.1 F-ACC-1; ADR-0003

### REQ-ACC-002: Login session

- **Tier:** MVP
- **Requirement:** The Operator signs in with a password and gets a session cookie (HttpOnly, SameSite). State-changing
  requests are protected against CSRF, and failed logins are throttled.
- **Why:** Basic protection for a panel that controls the host through the Docker socket.
- **Acceptance:** Wrong passwords are slowed down after a few attempts; a cross-site form post is refused; logout ends
  the session.
- **Sources:** PRD §7.1 F-ACC-2

### REQ-ACC-003: Bind address and allow-list

- **Tier:** MVP
- **Requirement:** Core listens on loopback unless the operator configures other addresses, and answers only requests
  whose source is in operator-configured address ranges; it checks the `Host` and `Origin` headers.
- **Why:** The panel is LAN or VPN only; the network is the operator's job.
- **Acceptance:** With default settings Core is unreachable from another machine; a request from outside the allowed
  ranges gets 403.
- **Sources:** PRD §7.1 F-ACC-3; ADR-0003; Q-001

### REQ-ACC-004: API tokens

- **Tier:** MVP
- **Requirement:** The Operator can create, list and revoke API tokens for scripts, the CLI and agents, each with a
  scope (`read` or `dev`); tokens are stored hashed.
- **Why:** Automation without sharing the password. Needed in the MVP by the MCP server (REQ-AG-001;
  [ADR-0010](../../decisions/0010-agent-access-and-mcp.md)).
- **Acceptance:** A request with a revoked token gets 401.
- **Sources:** PRD §7.1 F-ACC-4

### REQ-ACC-005: Friend roles

- **Tier:** LATER
- **Requirement:** Roles Admin, Moderator and Player with per-server scope, and invites.
- **Why:** Friends run servers without the Operator (vision G6).
- **Acceptance:** A Moderator can restart a server but cannot change its settings.
- **Sources:** PRD §7.1 F-ACC-5; ADR-0003

### REQ-ACC-006: Panel on a public address

- **Tier:** LATER
- **Requirement:** GameWarden can be run safely on a public address: TLS, stronger login protection, and the Docker
  socket behind a proxy that allows only the calls Core needs.
- **Why:** Unsupported in the MVP ([ADR-0003](../../decisions/0003-mvp-access-model.md)); needs a new ADR. Covers Q-004.
- **Acceptance:** A new ADR supersedes ADR-0003.
- **Sources:** Q-004; Q-009; PRD §9
