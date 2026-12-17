# M5-05: Host runbooks and the MVP walk-through

- **Milestone:** [M5](../plan.md) · **Depends on:** M5-02, M5-03, M5-04 · **Size:** M · **Risk:** low
- **Requirements:** REQ-OPS-001, REQ-OPS-002, REQ-LC-009, REQ-AD-006, REQ-QUAL-001
- **Branch:** `docs/m5-05-runbooks`

## Goal

The owner can install, update and operate GameWarden on the game host from `docs/ops/` alone, move the friends'
world into it, prove the reboot behaviour, and record the MVP walk-through.

## Read first

- [Configuration](../../../architecture/configuration.md): Container, Host layout.
- `deploy/README.md` (M1-05), `docs/ops/agent-access.md` (M3-04).
- [S4 note](../../../research/2026-12-07-s4-host-shutdown.md): Recommendation; `images/palworld/README.md`: Backups,
  Volumes.
- Acceptance lines of every `MVP` requirement (the [P3 plan](../../p3-mvp-plan/plan.md#mvp-requirements) lists them).

## Paths

`docs/ops/{README.md,install.md,update.md,move-world.md,reboot-test.md,mvp-walkthrough.md}`, `deploy/README.md` (point
to `docs/ops/install.md`).

## Spec

- `install.md`: host settings first (Docker `live-restore` off, the `docker.service` stop-timeout drop-in, the
  `docker` group id), then prod and dev stacks from a release's assets, first-run setup, a read token for the agent,
  `gw doctor` all `ok`.
- `update.md`: Core (`GW_IMAGE_VERSION` in `.env`, `docker compose pull && docker compose up -d`, what to watch, how to
  go back: previous version plus the database snapshot in `data/backups/core/`); image updates from the panel.
- `move-world.md` (from the standalone Palworld server of `images/palworld/README.md`): take a game backup with
  `gw-palworld backup`; create the Palworld server in GameWarden with the same settings and **without** "start after
  install"; stop the standalone server (`docker compose down` in its folder, keeping its volumes); copy the old data
  volume's contents into the new server's data volume with a throwaway container (the owner runs the copy; it
  overwrites the new, empty world); start from the panel; join and check the world; remove the standalone systemd
  timers. Mark it `[A]` until it has been done once.
- `reboot-test.md`: REQ-LC-009 on the real host: players optional; note the time; `sudo reboot`; after boot, record
  container exit codes (0 means saved), Core's `instance.recovered` activity, and the time to `running`.
- `mvp-walkthrough.md`: one checklist row per MVP requirement acceptance line, with "how to check on the host" and
  blank result/date columns, plus REQ-QUAL-001 measurements (Core idle RAM with `docker stats`, panel load time).

## Tests

- `node scripts/check-docs.ts` passes (links).

## Done when

- The runbooks are merged; the owner follows them in the milestone's Done when.

## Out of scope

- Doing the steps on the host: the owner does, with the agent watching over MCP.
