---
id: REQ-NOT
title: Notifications
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §7.7
  - docs/plans/p1-product-reframe/plan.md
---

# Notifications

Telling people what happened without opening the panel.

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-NOT-001: Outbox

- **Tier:** NEXT
- **Requirement:** Events go through a persisted outbox with retries to their destinations.
- **Why:** v1's in-memory queue dropped events (PRD §10.5).
- **Acceptance:** Events raised while Discord is unreachable are delivered when it is back.
- **Sources:** PRD §7.7 F-NOT-1; PRD §10.5

### REQ-NOT-002: Discord webhook

- **Tier:** NEXT
- **Requirement:** Event messages to a Discord webhook, plus one live status message edited in place.
- **Why:** Friends see status in Discord (vision).
- **Acceptance:** A crash posts a message; the status message changes state.
- **Sources:** PRD §7.7 F-NOT-2

### REQ-NOT-003: Topics

- **Tier:** NEXT
- **Requirement:** Topics: started, stopped, crashed, faulted, update available or done, player joined or left, mod sync
  failed, disk low.
- **Why:** Choose what is worth a ping.
- **Acceptance:** Turning a topic off stops its messages.
- **Sources:** PRD §7.7 F-NOT-3

### REQ-NOT-004: Message language

- **Tier:** NEXT
- **Requirement:** Message language per destination (English or Vietnamese).
- **Why:** Friends read Vietnamese.
- **Acceptance:** A destination set to Vietnamese gets Vietnamese messages.
- **Sources:** PRD §7.7 F-NOT-4

### REQ-NOT-005: Discord bot

- **Tier:** LATER
- **Requirement:** A Discord bot with status and safe commands mapped to roles.
- **Why:** Restart from Discord.
- **Acceptance:** A Moderator restarts a server from Discord.
- **Sources:** PRD §7.7 F-NOT-5
