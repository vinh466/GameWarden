---
id: REQ-GI
title: Game integrations
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §7.5
  - docs/plans/p1-product-reframe/plan.md
---

# Game integrations

Reading and acting on a game beyond start and stop: players, saves, announcements.

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-GI-001: Provider registry

- **Tier:** NEXT
- **Requirement:** An adapter names its integrations; Core offers the ones it supports.
- **Why:** Integrations stay out of game-specific code in Core.
- **Acceptance:** An adapter naming an unknown integration is rejected.
- **Sources:** PRD §7.5 F-GI-1

### REQ-GI-002: Palworld REST API

- **Tier:** NEXT
- **Requirement:** Players, announce, save and shutdown through Palworld's REST API.
- **Why:** A clean Palworld shutdown and player list (PRD §10.4).
- **Acceptance:** The dashboard shows Palworld players.
- **Sources:** PRD §7.5 F-GI-2

### REQ-GI-003: Valheim console events

- **Tier:** LATER
- **Requirement:** Player join and leave from Valheim's log; the admin list through `adminlist.txt`.
- **Why:** Players on the dashboard for Valheim.
- **Acceptance:** A player joining appears in the activity feed.
- **Sources:** PRD §7.5 F-GI-3

### REQ-GI-004: A2S query

- **Tier:** LATER
- **Requirement:** Player count for any Steam game through A2S.
- **Why:** Players for games without an API.
- **Acceptance:** A2S player count shown for a game with no other integration.
- **Sources:** PRD §7.5 F-GI-4
