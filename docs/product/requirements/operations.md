---
id: REQ-OPS
title: Install and update of GameWarden
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §7.10
  - docs/plans/p1-product-reframe/plan.md
---

# Install and update of GameWarden

Installing and updating GameWarden itself on the host (vision G8).

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-OPS-001: Install with Compose

- **Tier:** MVP
- **Requirement:** GameWarden installs from one `compose.yaml` and a short README; its data lives in one host folder.
- **Why:** Vision G8.
- **Acceptance:** On a clean Ubuntu host with Docker, `docker compose up -d` brings up the panel.
- **Sources:** PRD §7.10 F-OPS-1; Q-002

### REQ-OPS-002: Update without downtime for games

- **Tier:** MVP
- **Requirement:** Updating GameWarden is `docker compose pull && docker compose up -d`; game servers keep running.
- **Why:** Vision G8; REQ-LC-008.
- **Acceptance:** An update of Core leaves a running Palworld server up.
- **Sources:** PRD §7.10 F-OPS-2

### REQ-OPS-003: Versioned releases

- **Tier:** MVP
- **Requirement:** Releases are versioned images in a container registry.
- **Why:** Updates and rollbacks by tag.
- **Acceptance:** A release tag pulls a matching image.
- **Sources:** PRD §7.10 F-OPS-4

### REQ-OPS-004: Provenance

- **Tier:** NEXT
- **Requirement:** Release images carry provenance attestations.
- **Why:** Supply-chain hygiene for a public project.
- **Acceptance:** The release image has an attestation.
- **Sources:** PRD §7.10 F-OPS-4

### REQ-OPS-005: Update notice

- **Tier:** LATER
- **Requirement:** The panel shows when a newer release exists and updates in one click.
- **Why:** Easier updates.
- **Acceptance:** A newer release shows a notice.
- **Sources:** PRD §7.10 F-OPS-3
