---
id: REQ-AD
title: Adapters and settings
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §7.4
  - docs/plans/p1-product-reframe/plan.md
---

# Adapters and settings

How a game is described to GameWarden, so a new game is an adapter rather than platform code (vision G3). The adapter
format is a contract, designed in P2 with an ADR.

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-AD-001: Adapters are data

- **Tier:** MVP
- **Requirement:** An adapter is a manifest (image, ports, settings, readiness, stop timeout, resources, save paths, the
  game's own backup paths, a recommended restart schedule) validated by a published JSON Schema generated from code.
  The image installs the game and handles its stop and readiness (owner, 2026-12-15, D2 and D3 in the
  [P2 log](../../plans/p2-architecture/log.md)).
- **Why:** Vision G3; contracts are code (ADR-0001).
- **Acceptance:** An invalid manifest is rejected with the path of the bad field.
- **Sources:** PRD §7.4 F-AD-1

### REQ-AD-002: Built-in and local adapters

- **Tier:** MVP
- **Requirement:** Built-in adapters ship with Core; adapters in the Operator's data folder override built-ins with the
  same id.
- **Why:** Try a fix to an adapter without a release.
- **Acceptance:** A local adapter with the id `palworld` replaces the built-in one.
- **Sources:** PRD §7.4 F-AD-2

### REQ-AD-003: Settings form

- **Tier:** MVP
- **Requirement:** An adapter's settings schema drives a form in the panel; values are written as launch arguments or
  environment variables.
- **Why:** No hand-edited command lines (vision G1).
- **Acceptance:** Changing the Palworld server name in the form changes the server's settings on next start.
- **Sources:** PRD §7.4 F-AD-3

### REQ-AD-004: Settings files

- **Tier:** NEXT
- **Requirement:** Settings can also be rendered into config files: `ini`, `json`, key-value, and Palworld's UE struct
  INI.
- **Why:** Palworld keeps its settings in a UE struct INI (PRD §10.4).
- **Acceptance:** Palworld's settings form writes a valid `PalWorldSettings.ini`.
- **Sources:** PRD §7.4 F-AD-3; PRD §10.4

### REQ-AD-005: Help text

- **Tier:** NEXT
- **Requirement:** Help text per setting and per topic, in English and Vietnamese.
- **Why:** Friends who are not experts can change settings.
- **Acceptance:** Every setting in the form has a help text.
- **Sources:** PRD §7.4 F-AD-4

### REQ-AD-006: Built-in games

- **Tier:** MVP
- **Requirement:** Built-in adapters: a fake game for tests and Palworld in the MVP; Valheim later; others later.
- **Why:** The owner and friends play Palworld now (owner, 2026-12-15; [P2 log](../../plans/p2-architecture/log.md)).
  It replaces Valheim, the PRD's first game (PRD §7.2 acceptance 1).
- **Acceptance:** A Palworld server created from the panel is joinable from a game client.
- **Sources:** PRD §7.4 F-AD-5; owner, 2026-12-15

### REQ-AD-007: Palworld

- **Tier:** NEXT
- **Requirement:** A built-in Palworld adapter with its settings form.
- **Why:** Palworld's full settings form (GF-PALWORLD-004) after the MVP adapter (REQ-AD-006).
- **Acceptance:** A Palworld server created from the panel is joinable.
- **Sources:** PRD §7.4 F-AD-5; PRD §11

### REQ-AD-008: Hooks

- **Tier:** LATER
- **Requirement:** Optional pre-start and post-install scripts, run inside the instance's container, never on the host.
- **Why:** Games with unusual setup.
- **Acceptance:** A post-install hook runs in the container and its output is in the job log.
- **Sources:** PRD §7.4 F-AD-6
