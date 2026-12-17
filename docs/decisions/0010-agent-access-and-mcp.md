---
id: ADR-0010
title: Agents debug through introspection and MCP, with a time-boxed dev mode
status: accepted
date: 2026-12-16
deciders: owner
supersedes: none
sources:
  - archive/v1/PRD.md
  - docs/decisions/0003-mvp-access-model.md
  - docs/product/requirements/agents.md
  - docs/product/requirements/access.md
---

# ADR-0010: Agents debug through introspection and MCP, with a time-boxed dev mode

## Context

- The owner wants an agent to read and act on everything it needs to find and fix problems on the real host: "1 thứ
  cần quan tâm là khả năng cho Agent debug sâu , Developer mode cho phép bạn (Agent) có thể tương tác mọi thứ đọc mọi
  thứ để có thể phát hiện vấn đề , debug sống luôn giup bạn fix hay phát triển cùng host thật luôn" ("one thing to care
  about is letting the agent debug deeply: a developer mode lets you, the agent, interact with and read everything to
  find problems, debug live, and help fix or develop together on the real host") (owner, 2026-12-16).
- Core holds the Docker socket, which is root on the host, and the host runs the friends' world
  ([ADR-0003](0003-mvp-access-model.md)).
- v1: agents worked well with read tools open and write tools behind an approval, all audited (PRD §10.6).
- Before this ADR, REQ-AG-001 (MCP) was `LATER`, REQ-AG-003 (diagnostics bundle) `LATER` and REQ-ACC-004 (API tokens)
  `NEXT`.

## Options

1. **SSH and the Docker CLI only.** Nothing to build; the agent works around the product, with raw root and no audit.
2. **Introspection API and a CLI in the MVP, MCP later.** Good data; the agent needs a shell on the host.
3. **Introspection in the MVP, served to agents over MCP, with access levels.** One audited path; MCP moves into the
   MVP.

## Decision

By the owner on 2026-12-16, on the agent's proposals: levels and tiers "1. ổn nha" ("fine"); the agent may restart
real instances in dev mode "2. được luôn" ("yes, allowed"); "3. Agent vào bằng đường mcp nhé" ("the agent comes in
through MCP"); and so MCP moves to the MVP: "1. chuyển đi" ("move it").

Option 3:

| Level | When | What |
| --- | --- | --- |
| **L0 observability** | Always | Structured JSON logs with request, job and instance ids; every action in the activity feed with its actor; a timeline per instance. |
| **L1 introspection, read only** | Always, with a token | Desired against actual state, queues, jobs and their logs, reconciler state, `docker inspect` of Core's own containers, redacted config, recent console lines, the host doctor. `MVP` |
| **L2 dev mode** | Turned on by the Operator, ends by itself after a set time | Higher log levels, reconcile now, restart an instance (real ones too, through the normal restart job with its announcement and save), read-only commands and file reads inside an instance's container, fault injection where the Core allows it. `NEXT` |
| **L3 destructive** | Never through MCP | Purge, restore, deleting volumes, changing secrets: only the Operator, in the panel. |

- **MCP is served by Core** over streamable HTTP, behind the same bind address and allow-list as the API (REQ-ACC-003).
  Its tools call the same `app` commands as the REST API; there is no second path to Docker.
- **Tokens.** An agent authenticates with an API token (REQ-ACC-004, now `MVP`) whose scope is `read` or `dev`. A `dev`
  token gets L2 tools only while dev mode is on.
- **Audit.** Every MCP call is in the activity feed with the token's name as the actor.
- **Secrets.** Every API response, log line and MCP result goes through one redaction step; an agent never sees a
  password or a token (REQ-QUAL-005).
- **Fault injection** is off by default and on for a dev Core ([ADR-0011](0011-delivery-and-lean-ci.md)).

## Consequences

- REQ-AG-001 `LATER` → `MVP`, rewritten for L1 tools; REQ-ACC-004 `NEXT` → `MVP`; new REQ-AG-004 (introspection,
  `MVP`) and REQ-AG-005 (dev mode, `NEXT`) ([roadmap](../plans/roadmap.md#plan-changes)).
- In the MVP the agent reads everything and changes nothing through MCP; fixes reach the host as releases
  ([ADR-0011](0011-delivery-and-lean-ci.md)). L2 comes with REQ-AG-005.
- A small `gw` command inside the Core container covers what needs the host: the doctor, a first token, a password
  reset (`docker exec <core> gw …`).
- An MCP approval flow for L3 is not built; L3 stays in the panel. Adding one needs a new ADR.
