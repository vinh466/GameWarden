# M5-05: Host runbooks and the MVP walk-through

- **Milestone:** [M5](../plan.md) · **Depends on:** M5-02, M5-03, M5-04, M3-04 · **Size:** M · **Risk:** low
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

## Preflight additions (2026-12-18)

Decided by the orchestrator after a spec review against `deploy/` and the merged code; they override the Spec above
where they differ. **Depends on** M3-04 as well (`docs/ops/agent-access.md` and the MCP watch).

- move-world order (the standalone server holds 8211/udp, so creating first would get `port-conflict` or another port
  and change the friends' address): disable the `gw-palworld-*` timers; `docker compose stop`; check the log for
  `Palworld exited with code 0`; tar the `palworld-data` folder; `docker compose down` (never `-v`); only then create
  the server on 8211 with the old `SERVER_PASSWORD` as `serverPassword` and the old settings.
- Copy: check the labels of `gw-main-<instance>-data` (Core id `main`, the instance id), empty it
  (`find /data -mindepth 1 -delete` in a throwaway container), then `cp -a` and `chown -R 1000:1000`.
- Reboot test: Core starts the container again within seconds of boot, so read the exit codes from `details.exitCode`
  of the `instance.recovered` activity, not from `docker inspect`.
- Going back a Core version: a snapshot exists only if the new version ran migrations (`pre-<new version>-<UTC>.db`,
  newest 5 kept) and the database is in WAL mode: stop Core, copy the snapshot over `core.db`, delete `core.db-wal`
  and `core.db-shm`, keep owner `1000:1000` and mode 600, set the old `GW_IMAGE_VERSION`, then
  `sudo docker compose -f /opt/gamewarden/compose.yaml up -d`.
- `install.md`: the Docker drop-in is not a release asset: write it from inline text (`TimeoutStopSec=180`), run
  `systemctl daemon-reload` first, and restart Docker only if `daemon.json` changed, after warning the friends (a
  restart under the default 90 s stop timeout can kill the standalone server before it saves).
- Daily restart after the move: the disabled `gw-palworld-*` timers did the 05:00 restart. Core creates the
  `restart` schedule disabled while the adapter has no `players`/`announce` commands (Palworld until M5-06, M5-02
  review): the runbook says so, and that enabling it before M5-06 restarts without warning players. After M5-06 it is
  enabled with announcements.
- `update.md` gives the manual backup of the data volume to take before an image update (the automatic backup,
  REQ-BK-002, is `NEXT`).

## Out of scope

- Doing the steps on the host: the owner does, with the agent watching over MCP.
