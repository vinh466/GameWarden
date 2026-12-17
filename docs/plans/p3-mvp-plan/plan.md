# P3 — MVP plan

## Goal

A build plan that an implementing agent in another session can follow packet by packet without design decisions of
its own: milestones with requirement IDs, one file per packet, the behaviour and contracts specified, the toolchain
pinned (owner, 2026-12-17; [log](log.md)).

## Scope

- In: [ADR-0012](../../decisions/0012-mvp-toolchain-and-dependencies.md) (toolchain); specs
  [lifecycle](../../architecture/lifecycle.md), [configuration](../../architecture/configuration.md),
  [conventions](../../architecture/conventions.md) and the [API contract](../../architecture/contracts/api.md)
  completed; the [implementing guide](../../guides/implementing.md) and packet template; milestones M1–M5 with
  packets.
- Out: code.

## Milestones

| Milestone | Delivers | Release | Plan |
| --- | --- | --- | --- |
| M1 Foundation | Workspace, CI, Core skeleton, database, image, release and `edge`, dev stack on the host | `v0.1.0` | [m1-foundation](../m1-foundation/plan.md) |
| M2 Engine | Adapters, lifecycle, Docker, jobs, reconcile, access, REST, live events and console | `v0.2.0` | [m2-engine](../m2-engine/plan.md) |
| M3 Agent access | Redaction, doctor, introspection, MCP: the agent watches every release from here | `v0.3.0` | [m3-agent-access](../m3-agent-access/plan.md) |
| M4 Panel | The web panel, phone-friendly, English and Vietnamese | `v0.4.0` | [m4-panel](../m4-panel/plan.md) |
| M5 Palworld in production | Image commands, schedules, image update with rollback, dev guards, runbooks, cutover | `v0.5.0` (MVP) | [m5-palworld-production](../m5-palworld-production/plan.md) |

```text
M1 ──► M2 ──┬──► M3 ──┐
            ├──► M4 ──┼──► M5 (M5-02, M5-03, M5-05)
            └──► M5-01, M5-04
```

33 packets. Each fits one pull request; the high-risk ones (marked in each milestone) get a review before merge.

## MVP requirements

Every `MVP` requirement and where it is built. The acceptance lines are checked on the host in
`docs/ops/mvp-walkthrough.md` (M5-05).

| Requirement | Packets |
| --- | --- |
| REQ-ACC-001, REQ-ACC-002 | M2-08, M4-02 |
| REQ-ACC-003 | M1-03, M2-08 |
| REQ-ACC-004 | M2-08, M4-06 |
| REQ-AD-001, REQ-AD-002 | M2-01 |
| REQ-AD-003 | M2-06, M4-04, M4-05 |
| REQ-AD-006 | M2-01, M5-05 (joinable) |
| REQ-AG-001 | M3-04 |
| REQ-AG-004 | M3-01, M3-03 |
| REQ-BK-004 | M5-01, M5-02 |
| REQ-IMG-001 | P2 (Palworld), M1-06 (fake game published) |
| REQ-IMG-002 to REQ-IMG-006, REQ-IMG-008 | P2 (`images/palworld` 0.1.0); M5-01 keeps them |
| REQ-LC-001 | M2-06, M4-04 |
| REQ-LC-002 | M2-06 |
| REQ-LC-003 | M2-06, M4-05, M5-03 |
| REQ-LC-004 | M2-06, M2-11, M4-03 |
| REQ-LC-005 | M2-02, M2-07 |
| REQ-LC-006 | M2-05, M2-07, M2-11 |
| REQ-LC-007 | M2-02, M2-07 |
| REQ-LC-008 | M2-07, M2-11 |
| REQ-LC-009 | M2-07, M5-05 (real reboot) |
| REQ-LC-010 | M2-06, M4-05 |
| REQ-LC-012 | M5-03 |
| REQ-OPS-001 | M1-05, M5-05 |
| REQ-OPS-002 | M1-04, M5-05 |
| REQ-OPS-003 | M1-06 |
| REQ-OPS-006 | M3-02, M4-06 |
| REQ-OPS-007 | M1-05, M2-04, M2-11, M5-04 |
| REQ-QUAL-001 | M5-05 (measured) |
| REQ-QUAL-002 | M4-01 to M4-07 |
| REQ-QUAL-003 | M4-01 |
| REQ-QUAL-004 | M4-05 |
| REQ-QUAL-005 | M1-03, M2-06, M2-09, M3-01 |
| REQ-QUAL-006 | M1-01, M1-02, M2-11 |
| REQ-QUAL-007 | M4-07 |
| REQ-VIS-001 | M2-09, M2-10, M4-03 |
| REQ-VIS-002 | M2-10, M4-05 |
| REQ-VIS-003 | M2-05, M2-09, M4-03, M4-06 |
| REQ-VIS-004 | M2-05, M4-06 |
| REQ-VIS-005 | M4-02 |

## Packets

| Packet | Goal | Paths | Tier | State |
| --- | --- | --- | --- | --- |
| Specs | Lifecycle, configuration, conventions, API contract, image and adapter contract updates | `docs/architecture/` | T3 | done (2026-12-17) |
| Toolchain | ADR-0012, versions checked on npm | `docs/decisions/` | T3 | done (2026-12-17), awaiting the owner's acceptance |
| Guide | Implementing guide, packet template, PR template | `docs/guides/`, `docs/templates/`, `.github/` | T1 | done (2026-12-17) |
| Milestones | M1–M5 plans, logs and 33 packets | `docs/plans/m*/` | T2 | done (2026-12-17) |

## Done when

- ADR-0012 is accepted by the owner.
- Every `MVP` requirement is in the table above; every packet has Goal, Read first, Paths, Spec, Tests, Done when.
- `node scripts/check-docs.ts` passes.

## Log

See [log.md](log.md).
