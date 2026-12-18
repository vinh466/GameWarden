# M5 — Palworld in production

## Goal

The friends play Palworld on a server GameWarden runs: the world moved in from the standalone server, daily restarts
and update checks on schedule, image updates that roll back on failure, the dev stack fenced off, and the MVP
walk-through recorded. This milestone ends the MVP.

## Scope

- In: the packets below, then the owner's cutover on the host.
- Out: everything `NEXT` (backups as jobs, dev mode, notifications).

## Requirements

REQ-BK-004, REQ-LC-012, REQ-LC-009 (real reboot), REQ-OPS-001, REQ-OPS-002, REQ-OPS-007, REQ-AD-006 (joinable),
REQ-IMG-002, REQ-IMG-006, REQ-QUAL-001.

## Packets

| Packet | Goal | Depends on | Size | State |
| --- | --- | --- | --- | --- |
| [M5-01](packets/M5-01-image-commands.md) | Image commands and contract label | M2-11 | M | done (2026-12-18) |
| [M5-02](packets/M5-02-scheduler.md) | Scheduled restarts and update checks | M5-01, M4-05 | L | done (2026-12-18) |
| [M5-03](packets/M5-03-image-update.md) | Image update with rollback | M5-01, M4-05 | M | done (2026-12-18) |
| [M5-04](packets/M5-04-dev-stack-guards.md) | Dev stack guards: Core id, orphans, memory limit, auto-stop | M2-11, M4-05 | M | done (2026-12-18) |
| [M5-05](packets/M5-05-runbooks.md) | Host runbooks and the MVP walk-through | M5-02, M5-03, M5-04, M3-04 | M | done (2026-12-18) |
| [M5-06](packets/M5-06-adapters-0-2-0.md) | Adapters on the labelled images; label required | M5-01, M5-03, owner's image tags | S | done (2026-12-18) |

M5-01 can start right after M2; M5-04 after M4-05. M5-02 and M5-03 in parallel after M5-01 and M4-05. M5-06 waits for
the owner to tag the `0.2.0` images.

## Release

`v0.5.0`, the MVP. Owner: tag images first (`images/palworld/v0.2.0`, `images/fake-game/v0.2.0`), then `v0.5.0`.

## Done when (owner, on the game host, with the agent watching over MCP)

1. Prod stack installed from `docs/ops/install.md`; `gw doctor` all `ok`.
2. The friends' world moved in (`docs/ops/move-world.md`); a friend joins and sees the world.
3. The real reboot test passed (`docs/ops/reboot-test.md`; closes the last part of Q-011's plan).
4. A scheduled restart and an update check ran by themselves (activity shows them).
5. `docs/ops/mvp-walkthrough.md` filled in; results in the [M5 log](log.md); the roadmap marks the Build phase's MVP
   done.

## Log

See [log.md](log.md).
