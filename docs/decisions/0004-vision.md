---
id: ADR-0004
title: Product vision for the rebuild
status: accepted
date: 2026-12-07
deciders: owner
supersedes: none
sources:
  - archive/v1/PRD.md
  - docs/plans/p1-product-reframe/plan.md
  - docs/plans/p1-product-reframe/log.md
---

# ADR-0004: Product vision for the rebuild

## Context

- ADR-0001 requires an ADR for any change to `docs/product/vision.md`. This is its first version.
- The owner accepted the agent's proposals for PRD §1–4 on 2026-12-07: "ok hết §1–4" (P1 plan, P1 log).
- The owner named the new direction on 2026-12-07: a Linux host, with dedicated game servers running as containers,
  from images GameWarden writes or popular images it manages (P1 log). Which kind, per game, is
  [Q-005](../questions.md#q-005-one-generic-game-image-or-one-per-game).
- Decisions it builds on: [ADR-0003](0003-mvp-access-model.md) (Operator, LAN or VPN only),
  [Q-001](../questions.md#q-001-how-do-friends-reach-a-linux-host) (network is the operator's job),
  [Q-002](../questions.md#q-002-which-host) (Ubuntu host).

## Options

1. **Adopt PRD §1–4 as accepted, plus the container direction**, as written in `docs/product/vision.md`.
2. **Keep the PRD as the vision.** Rejected: it still assumes a VPN-only panel and the old persona names.

## Decision

Option 1. `docs/product/vision.md` holds the problem, the vision statement, goals G1–G8, non-goals and personas.
Proposed by the agent and accepted by the owner on 2026-12-07: "ok hết" ("all ok").

## Consequences

- Requirements (P1) trace to goals G1–G8; a requirement that serves no goal needs a new goal through a new ADR.
- Images are part of the product: requirements cover choosing, pulling or building, and updating a game's image.
- PRD §1–4 are no longer read as the spec; `vision.md` is.
