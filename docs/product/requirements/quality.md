---
id: REQ-QUAL
title: Quality
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §8
  - docs/plans/p1-product-reframe/plan.md
---

# Quality

Qualities that apply across every area. Each is checked in the MVP walk-through.

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-QUAL-001: Light

- **Tier:** MVP
- **Requirement:** Core idles under 200 MB RAM; the panel loads in under 2 s on the LAN. Targets `[A]`, measured in P2.
- **Why:** Vision G7.
- **Acceptance:** Measured on the development host and recorded.
- **Sources:** PRD §8 NF-1

### REQ-QUAL-002: Phone-friendly

- **Tier:** MVP
- **Requirement:** Status, start, stop, restart and the console tail work on a phone screen.
- **Why:** The Operator often checks from a phone.
- **Acceptance:** The MVP walk-through on a phone completes these actions.
- **Sources:** PRD §8 NF-2

### REQ-QUAL-003: English and Vietnamese

- **Tier:** MVP
- **Requirement:** Every panel string exists in English and Vietnamese.
- **Why:** Friends read Vietnamese (AGENTS.md).
- **Acceptance:** A check fails on a string missing in one language.
- **Sources:** PRD §8 NF-3; PRD §10.8

### REQ-QUAL-004: Safety nets

- **Tier:** MVP
- **Requirement:** Destructive actions need a confirmation; purge needs the name typed.
- **Why:** No lost worlds by misclick.
- **Acceptance:** Every destructive button asks for confirmation.
- **Sources:** PRD §8 NF-4

### REQ-QUAL-005: Secrets

- **Tier:** MVP
- **Requirement:** Secrets never appear in logs or API responses, except to the Operator on explicit request.
- **Why:** Generated passwords and tokens stay private.
- **Acceptance:** A test greps logs and responses for a seeded secret and finds none.
- **Sources:** PRD §8 NF-5

### REQ-QUAL-006: Runs on a developer machine

- **Tier:** MVP
- **Requirement:** The whole stack runs on a Linux developer machine with the fake game, without real game downloads.
- **Why:** Fast, safe development and tests.
- **Acceptance:** CI runs the integration tests with the fake game only.
- **Sources:** PRD §8 NF-6

### REQ-QUAL-007: Accessible

- **Tier:** MVP
- **Requirement:** The panel works by keyboard, has labels and enough contrast.
- **Why:** Basic accessibility.
- **Acceptance:** An automated accessibility check passes on the main pages.
- **Sources:** PRD §8 NF-7
