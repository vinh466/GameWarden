# Roadmap

The only source of status (ADR-0001). Updated in the same change that moves a phase or milestone.

## Phases

| Phase | Goal | State | Plan |
| --- | --- | --- | --- |
| P0 | Knowledge base: ADR-0001, `AGENTS.md`, skeleton, v1 archive, doc checks | done (2026-12-07) | [p0-knowledge-base](p0-knowledge-base/plan.md) |
| P1 | Product reframe: triage the PRD and v1 docs, resolve open questions, vision, glossary, requirements, game files | done (2026-12-07) | [p1-product-reframe](p1-product-reframe/plan.md) |
| P2 | Architecture and stack: research S5, spikes S1–S4 and S6 (Palworld image), Node/TS stack ADRs, architecture overview, adapter contract v2 | active | [p2-architecture](p2-architecture/plan.md) |
| P3 | MVP plan: milestones with requirement IDs and packets | not started | — |
| Build | Milestones from P3 | not started | — |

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
