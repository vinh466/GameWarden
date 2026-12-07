---
id: REQ-BK
title: Backups and schedules
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md §7.9
  - docs/plans/p1-product-reframe/plan.md
---

# Backups and schedules

Never losing a world (vision G5). Not built in the MVP, but the MVP leaves room for it: save data lives on its own
volume (REQ-IMG-003) and adapters declare their save paths (REQ-AD-001) (owner, 2026-12-07, P1 log). Depends on each
game's save layout ([Q-007](../../questions.md#q-007-valheim-10-save-layout) for Valheim).

Tiers are priorities, not status; status lives in [the roadmap](../../plans/roadmap.md). Tiers set by the
agent on 2026-12-07 under the owner's delegation (P1 log).

### REQ-BK-001: Backup as a job

- **Tier:** NEXT
- **Requirement:** Back up an instance's save paths (declared by the adapter) as a job, with a checksum checked on
  restore.
- **Why:** Vision G5.
- **Acceptance:** A backup lists its size and checksum.
- **Sources:** PRD §7.9 F-BK-1

### REQ-BK-002: Backup before risk

- **Tier:** NEXT
- **Requirement:** Automatic backup before an update, a restore and a delete.
- **Why:** Vision G5; PRD §8 NF-4.
- **Acceptance:** An update job starts with a backup step.
- **Sources:** PRD §7.9 F-BK-2

### REQ-BK-003: Safe restore

- **Tier:** NEXT
- **Requirement:** Restore extracts to a temporary folder, then swaps, leaving a safety backup of what it replaced.
- **Why:** A failed restore must not lose the current world.
- **Acceptance:** Restoring yesterday's backup leaves today's world as a safety backup.
- **Sources:** PRD §7.9 F-BK-3

### REQ-BK-004: Schedules

- **Tier:** NEXT
- **Requirement:** Scheduled backup, restart and update check in a chosen time zone, with retention.
- **Why:** Unattended care.
- **Acceptance:** A nightly backup at 04:00 Asia/Ho_Chi_Minh runs and old ones are pruned.
- **Sources:** PRD §7.9 F-BK-4

### REQ-BK-005: Core database backup

- **Tier:** NEXT
- **Requirement:** Core's own database is backed up nightly.
- **Why:** Losing Core's state loses every instance's configuration.
- **Acceptance:** A nightly copy of the database exists and opens.
- **Sources:** PRD §7.9 F-BK-5; ADR-0002

### REQ-BK-006: Disk guard

- **Tier:** NEXT
- **Requirement:** Below a free-disk threshold, prune scheduled backups, then block backups, installs and updates, and
  alert.
- **Why:** A full disk corrupts saves.
- **Acceptance:** Filling the disk below the threshold blocks an install with the reason.
- **Sources:** PRD §7.9 F-BK-6
