---
id: REQ-VIS
title: Visibility
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §7.3
  - docs/plans/p1-product-reframe/plan.md
---

# Visibility

Making the state of every server obvious to the Operator, live (vision G4).

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-VIS-001: Dashboard

- **Tier:** MVP
- **Requirement:** One page lists every instance with its state, ports, connect address and, when the adapter can tell,
  players. It updates live, without a refresh.
- **Why:** Vision G4.
- **Acceptance:** Starting a server elsewhere changes its state on an open dashboard within seconds.
- **Sources:** PRD §7.3 F-VIS-1

### REQ-VIS-002: Live console

- **Tier:** MVP
- **Requirement:** Each instance has a live console with recent history kept by Core, and command input when the adapter
  allows stdin.
- **Why:** Replaces the console window kept open by hand (vision, problem).
- **Acceptance:** A command typed into the fake game's console reaches it and its output appears; for a game whose
  server has no stdin (Valheim, GF-VALHEIM-005), the input box is hidden.
- **Sources:** PRD §7.3 F-VIS-2

### REQ-VIS-003: Jobs

- **Tier:** MVP
- **Requirement:** A jobs view shows the queue, progress, a live log and cancel. Actions that conflict with a running
  job are disabled with the reason.
- **Why:** Long operations must not look stuck.
- **Acceptance:** While an update runs, start is disabled and names the update job.
- **Sources:** PRD §7.3 F-VIS-3

### REQ-VIS-004: Activity feed

- **Tier:** MVP
- **Requirement:** A feed records who did what and when: user actions, crashes, restarts, jobs.
- **Why:** "Nothing is recorded" is part of the problem (vision).
- **Acceptance:** A restart by the Operator and a crash restart both appear with their time.
- **Sources:** PRD §7.3 F-VIS-4

### REQ-VIS-005: Connection lost

- **Tier:** MVP
- **Requirement:** When the panel loses Core, it shows a banner and recovers on its own when Core is back.
- **Why:** Core restarts and updates must not leave a stale panel.
- **Acceptance:** Restarting Core shows the banner, then live data again without a reload.
- **Sources:** PRD §7.3 F-VIS-7

### REQ-VIS-006: System log

- **Tier:** NEXT
- **Requirement:** Core's own logs, searchable in the panel.
- **Why:** Diagnose GameWarden without SSH.
- **Acceptance:** An error in Core appears in the panel with its time and context.
- **Sources:** PRD §7.3 F-VIS-5

### REQ-VIS-007: Metrics

- **Tier:** NEXT
- **Requirement:** CPU and RAM per instance and for the host.
- **Why:** See which server is heavy.
- **Acceptance:** The instance page shows its CPU and RAM over the last hour.
- **Sources:** PRD §7.3 F-VIS-6
