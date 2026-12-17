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
  Core copies its database before it runs migrations, so a failed update can go back to the previous version.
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

### REQ-OPS-006: Host doctor

- **Tier:** MVP
- **Requirement:** Core checks the host at start and on request: Docker API version, `live-restore` off, the
  `docker.service` stop timeout above the longest stop timeout, free memory and disk; it logs the result, and the
  panel and MCP show it. Also `docker exec <core> gw doctor`.
- **Why:** The host settings that keep worlds safe on a reboot are easy to get wrong
  ([S4 note](../../research/2026-12-07-s4-host-shutdown.md)); the agent reads them through MCP (ADR-0010).
- **Acceptance:** With `live-restore` on, the doctor reports it as a failure with the fix.
- **Sources:** ADR-0010; ADR-0011; S4 note

### REQ-OPS-007: A dev Core beside the prod Core

- **Tier:** MVP
- **Requirement:** Two Cores run on one host, each with its own Core id, data folder and port; each lists and changes
  only the containers and volumes labelled with its id. The dev Core runs `core:edge`, updated by a host timer, and
  its instances have a memory limit (swap included) and stop after an idle time by default. A Core never mounts or
  recreates a container or volume of its id that has no instance row: `create` refuses the name and the doctor reports
  them (`orphan-resources`).
- **Why:** Try a build and debug with the agent on the real host without touching the friends' server (owner,
  2026-12-16; [ADR-0011](../../decisions/0011-delivery-and-lean-ci.md)).
- **Acceptance:** Stopping every instance from the dev Core leaves the prod Core's Palworld server running.
- **Sources:** ADR-0007; ADR-0011
