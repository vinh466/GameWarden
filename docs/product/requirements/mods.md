---
id: REQ-MOD
title: Mods
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §7.6
  - docs/plans/p1-product-reframe/plan.md
---

# Mods

Installing and keeping mods for games that support them.

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-MOD-001: Thunderstore mods

- **Tier:** LATER
- **Requirement:** Search, install and check for updates of Thunderstore mods for BepInEx games; mod sets pinned per
  instance.
- **Why:** A modded Valheim (PRD §11 phase 2).
- **Acceptance:** A pinned mod set survives a game update.
- **Sources:** PRD §7.6 F-MOD-1

### REQ-MOD-002: Share codes

- **Tier:** LATER
- **Requirement:** Import and export r2modman share codes.
- **Why:** Friends use r2modman on their clients.
- **Acceptance:** An exported code imports into r2modman with the same mods.
- **Sources:** PRD §7.6 F-MOD-2

### REQ-MOD-003: Mod config

- **Tier:** NEXT
- **Requirement:** Edit mod config files with revisions and rollback.
- **Why:** Mod settings without SSH.
- **Acceptance:** Rolling back restores the previous file.
- **Sources:** PRD §7.6 F-MOD-3

### REQ-MOD-004: Steam Workshop

- **Tier:** LATER
- **Requirement:** Steam Workshop as a mod source.
- **Why:** Games that use the Workshop.
- **Acceptance:** A Workshop item installs into an instance.
- **Sources:** PRD §7.6 F-MOD-4
