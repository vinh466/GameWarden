# Roadmap

The only source of status (ADR-0001). Updated in the same change that moves a phase or milestone.

## Phases

| Phase | Goal | State | Plan |
| --- | --- | --- | --- |
| P0 | Knowledge base: ADR-0001, `AGENTS.md`, skeleton, v1 archive, doc checks | done (2026-12-07) | [p0-knowledge-base](p0-knowledge-base/plan.md) |
| P1 | Product reframe: triage the PRD and v1 docs, resolve open questions, vision, glossary, requirements, game files | done (2026-12-07) | [p1-product-reframe](p1-product-reframe/plan.md) |
| P2 | Architecture and stack: research S5, spikes S1–S4 and S6 (Palworld image), Node/TS stack ADRs, architecture overview, adapter contract v2 | done (2026-12-16) | [p2-architecture](p2-architecture/plan.md) |
| P3 | MVP plan: milestones with requirement IDs and packets | done (2026-12-17) | [p3-mvp-plan](p3-mvp-plan/plan.md) |
| Build | Milestones from P3, built by the orchestrator ([orchestrating](../guides/orchestrating.md)) | active | below |

## Build milestones

| Milestone | Goal | State | Plan |
| --- | --- | --- | --- |
| M1 | Foundation: workspace, CI, Core skeleton, image, release and `edge`, dev stack | packets done; the dev-stack check on the host waits for the owner | [m1-foundation](m1-foundation/plan.md) |
| M2 | Engine: lifecycle, Docker, jobs, reconcile, access, REST, live console | packets done; the dev-stack check waits for the owner | [m2-engine](m2-engine/plan.md) |
| M3 | Agent access: redaction, doctor, introspection, MCP | packets done; the MCP check against the dev stack waits for the owner | [m3-agent-access](m3-agent-access/plan.md) |
| M4 | Panel | packets done; using the dev stack's panel on a phone and a desktop waits for the owner | [m4-panel](m4-panel/plan.md) |
| M5 | Palworld in production: schedules, image update, runbooks, cutover (MVP) | active: packets done, `v0.5.0` (MVP) released 2026-12-18 and tested on a LAN host; the cutover on the game host (Done when 1–5) waits for the owner | [m5-palworld-production](m5-palworld-production/plan.md) |

Packet states live in each milestone's plan.

States: `not started`, `next`, `active`, `blocked (reason)`, `done (date)`.

## Plan changes

Tier moves and scope changes, newest last. A tier move is a plan change and is logged here (ADR-0001).

- **2026-12-15.** Owner: Palworld replaces Valheim as the MVP game; Valheim moves out to later
  ([P2 log](p2-architecture/log.md)). REQ-AD-006 now names Palworld. REQ-IMG-006 `NEXT` → `MVP`: the owner runs the
  Palworld image on its own before Core exists. REQ-GI-003, REQ-MOD-001 and REQ-MOD-002 `NEXT` → `LATER`: they serve
  Valheim only. The acceptance lines of REQ-AD-002, REQ-AD-003, REQ-IMG-001, REQ-LC-004 and REQ-OPS-002 now name
  Palworld.
- **2026-12-15.** Owner ([P2 log](p2-architecture/log.md)): REQ-BK-004 is now scheduled restart and automatic update
  check, `NEXT` → `MVP`; scheduled backups split out as REQ-BK-007 (`NEXT`). REQ-BK-001 now delivers the game's own
  backups off the host. REQ-AD-001's manifest list follows D2 and D3 (the image installs, stops and reports readiness).
- **2026-12-16.** Owner ([P2 log](p2-architecture/log.md); ADR-0010, ADR-0011): REQ-AG-001 (MCP) `LATER` → `MVP`,
  rewritten for read tools; REQ-ACC-004 (API tokens) `NEXT` → `MVP`, since MCP needs them. New: REQ-AG-004
  (introspection, `MVP`), REQ-AG-005 (dev mode, `NEXT`), REQ-OPS-006 (host doctor, `MVP`), REQ-OPS-007 (dev Core beside
  prod, `MVP`), REQ-LC-012 (image update rolls back, `MVP`). REQ-LC-004 and REQ-LC-005 now say signal and health check
  (ADR-0008); REQ-OPS-002 adds the database copy before migrations.
