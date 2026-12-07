---
id: REQ-LC
title: Server lifecycle
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §7.2
  - docs/plans/p1-product-reframe/plan.md
---

# Server lifecycle

Creating game servers and keeping them in the state the Operator asked for. Every instance runs as its own container
(vision; [ADR-0004](../../decisions/0004-vision.md)).

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-LC-001: Create an instance

- **Tier:** MVP
- **Requirement:** The Operator creates an instance from an adapter: a name, ports (proposed automatically; a port
  already used by another instance or the host is refused), settings, and secrets generated where the adapter says.
- **Why:** Vision G1.
- **Acceptance:** Creating two instances that ask for the same port fails with a message naming the conflict.
- **Sources:** PRD §7.2 F-LC-1

### REQ-LC-002: Install and update as a job

- **Tier:** MVP
- **Requirement:** Installing or updating an instance's game server (pulling its image and, where the adapter uses
  SteamCMD, downloading the game files) runs as a job with progress, a log, and up to three retries with back-off. Only
  one SteamCMD download runs at a time. A broken SteamCMD app manifest is repaired and retried.
- **Why:** Vision G1; SteamCMD can stall on a broken manifest (PRD §10.2, v1-ADR-0025).
- **Acceptance:** An install shows progress and ends with the installed build id; a failed download is retried and then
  reported with its log.
- **Sources:** PRD §7.2 F-LC-2; PRD §10.2; Q-005

### REQ-LC-003: Images

- **Tier:** MVP
- **Requirement:** Each adapter names the container image its instances run, pinned by tag or digest. The panel shows
  which image and version each instance runs, and updating an image is an update job like any other.
- **Why:** The new direction: GameWarden builds images or manages popular ones (P1 log, 2026-12-07). Which kind per game
  is Q-005.
- **Acceptance:** The instance page shows its image reference; an image update replaces the container and keeps the
  instance's volume.
- **Sources:** Owner, 2026-12-07 (P1 log); Q-005

### REQ-LC-004: Start, stop, restart

- **Tier:** MVP
- **Requirement:** The Operator starts, stops and restarts an instance. Stop uses the adapter's method (a signal, a
  console command, or an HTTP call) and kills the container only after the adapter's timeout.
- **Why:** A clean stop saves the world.
- **Acceptance:** Stopping Valheim saves the world before the container exits.
- **Sources:** PRD §7.2 F-LC-3

### REQ-LC-005: Readiness

- **Tier:** MVP
- **Requirement:** An instance is `running` only when the adapter's readiness check passes: a log pattern, a delay, an
  open port, or an HTTP check.
- **Why:** Vision G4: "running" must mean joinable.
- **Acceptance:** A server still loading its world shows `starting`, not `running`.
- **Sources:** PRD §7.2 F-LC-4

### REQ-LC-006: Desired state and reconciliation

- **Tier:** MVP
- **Requirement:** Each instance has a desired state (`running` or `stopped`). Core converges the actual state to it on
  Core start, on container exit, and periodically. All changes to one instance go through one serialized queue.
- **Why:** Vision G2; this removed a class of race bugs in v1 (PRD §10.1).
- **Acceptance:** Two clicks on start and stop in quick succession leave the instance in the last state asked for.
- **Sources:** PRD §7.2 F-LC-5; PRD §10.1

### REQ-LC-007: Crash policy

- **Tier:** MVP
- **Requirement:** A crashed instance is restarted with back-off, up to a limit within a window; past the limit it
  becomes `faulted` with the reason, and a `faulted` instance is never started automatically, even after a restart of
  Core or the host.
- **Why:** Vision G2, without restart loops. v1's defaults, a starting point: back-off 10, 30, 60, 120, 300 s; five
  crashes in 30 min lead to `faulted`; the count resets after 30 min running or on a manual start (v1 docs/03:76-79).
- **Acceptance:** Killing the game process leads to an automatic restart; killing it repeatedly leads to `faulted`.
- **Sources:** PRD §7.2 F-LC-6, acceptance 3; PRD §6

### REQ-LC-008: Servers outlive Core

- **Tier:** MVP
- **Requirement:** Game servers keep running while Core restarts or is updated; Core re-attaches to them when it comes
  back.
- **Why:** Updating GameWarden must not kick players.
- **Acceptance:** Restarting Core does not stop any game server.
- **Sources:** PRD §7.2 F-LC-7, acceptance 4

### REQ-LC-009: Host reboot

- **Tier:** MVP
- **Requirement:** On host shutdown, game servers get a graceful stop; after boot, every instance whose desired state is
  `running` comes back with nobody logging in.
- **Why:** Vision G2.
- **Acceptance:** Rebooting the host brings back every `running` instance, saved before shutdown.
- **Sources:** PRD §7.2 F-LC-8, acceptance 2

### REQ-LC-010: Delete and purge

- **Tier:** MVP
- **Requirement:** The Operator deletes an instance. Purging its files too needs the instance's name typed.
- **Why:** A safety net against losing a world by a misclick.
- **Acceptance:** Purge is refused until the typed name matches.
- **Sources:** PRD §7.2 F-LC-9; PRD §8 NF-4

### REQ-LC-011: Resource check

- **Tier:** NEXT
- **Requirement:** Below an adapter's minimum CPU, RAM or free disk, start is blocked (the Operator can force it); below
  its recommended values, the panel warns.
- **Why:** A server that cannot run should say why.
- **Acceptance:** Starting with less free RAM than the minimum shows the shortfall.
- **Sources:** PRD §7.2 F-LC-10
