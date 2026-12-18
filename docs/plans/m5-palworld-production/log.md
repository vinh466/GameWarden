# M5 log

Append-only. Newest last. One entry per packet done or release: date, packet, what was built, deviations and why,
follow-ups.

- **2026-12-17.** Spec preflight for M5-01 and M5-04: a Claude reviewer read the packets against the merged code. Main
  finds: the install job already execs `updateCheck` with rules the new command would break, the fake game would report
  an update forever, a dev Core without `GW_CORE_ID` in `.env` runs as `main` and can take over the friends' server,
  and a memory limit without `MemorySwap` doubles with swap. The orchestrator decided each ("Preflight additions" in
  the packets); M5-04 now depends on M4-05, size M, risk high.

- **2026-12-18.** M5-01 done: the Palworld and fake-game images ship `gw-update-check` (one JSON line, exit 0 equal,
  10 different, 1 unknown), `gw-players` and `gw-announce` (`curl -K -`, so the admin password is never on a command
  line), bounded by `timeout -s KILL` (a plain `timeout` let SteamCMD's child hang the pipe), in a UTF-8 locale so the
  200-character announce limit counts characters, and the label `io.github.vinh466.gamewarden.contract=1`. The fake game
  keeps `.build` across starts and promotes `.available-build`. Core's install job checks the contract label after the
  pull (`image-contract`, never retried) and now reads the build id from `updateCheck`'s JSON (exit 0 or 10, 180 s; a
  failure keeps the old id and never fails the install). The Palworld Dockerfile declares its label ARGs after the
  build layers. Adapters keep `0.1.0` without `commands` until the images are tagged (follow-up). Not verified here:
  the Palworld happy path needs the game; the owner's host checklist is in the PR. Review (Claude, risk medium):
  the hang, byte-counted length and a stale lifecycle §7; fixed in round 2. Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, two rounds (about 22 + 12 min).

- **2026-12-18.** Spec preflight for M5-02, M5-03 and M5-05 against the merged code. Main finds: an update check
  waiting for a restart queued behind it in the same serial queue (deadlock), a restart loop when the build stays old,
  a cancel that skipped the image rollback, a test image that would turn healthy anyway, and a move-world order that
  would have changed the friends' port. The orchestrator decided each ("Preflight additions" in the packets). New
  packet M5-06 moves the adapters to the labelled `0.2.0` images and makes the label required; it waits for the
  owner's image tags. M5-05 now also depends on M3-04.

- **2026-12-18.** M5-03 done: the `update-image` job pulls the adapter's image (download lock), checks the contract
  label, then stops (acknowledged), replaces the container with the new image as a spec override (volumes kept),
  starts and waits for health only if it ran before; `imageRef` is written only after health. Any failure from the
  stop on, or a cancel while waiting for health, rolls back on its own AbortController in a non-cancellable
  `rollback` step (pulling the old image again if it was pruned); the job ends `failed` `rolled-back`, and a failed
  rollback faults the instance with `rollback-failed`. Updates only go forward and never change repository; Core
  exposes `imageUpdate` (`available`, `older`, `none`). The panel offers the update on the overview with a confirm
  modal and keeps the last error. Players online in the modal are deferred until a players read exists (M5-06 gives the
  adapters `commands.players`). Review (Claude, risk high): volumes safe and every rollback path restores the old
  image; a cancel during the rollback hid its failure, and another repository's image counted as an update (a local
  adapter override could have offered a third-party image); fixed in round 2. After merging main, M4-06's activity test
  caught the new action `instance.update-image` without a panel sentence; fixed. Worker: Claude Code `sonnet`, three
  rounds (about 19 + 8 + 2 min).

- **2026-12-18.** M5-04 done: the dev compose file pins `GW_CORE_ID: dev` and `GW_PORT` in `environment` (checked:
  `.env` cannot override them) and the dev defaults for the memory limit (6g) and auto-stop (4 h). A data folder
  remembers its Core id (`core.id` setting): starting it with another id refuses to start, and the doctor reports it.
  `create` refuses a name whose container or volume of this Core exists without an instance (a delete without purge
  keeps the volume: the form, the delete dialog and the doctor's `orphan-resources` fix text say so and give the
  command). A memory limit also caps swap (`MemorySwap` = `Memory`; existing containers keep theirs until
  recreated). Auto-stop runs the `stop` command as `system` for a running server past its hours since the last start
  (the `start` command now stamps it), skipped while a job is active; the panel shows when. The two-Core Docker test
  covers the same name in both Cores, a purge, and a lost database. Review (Claude, risk high): isolation and compose
  precedence verified on real Docker; a probe showed a data folder restarted with another Core's id stopping that
  Core's container, a fresh start after a long stop being auto-stopped at once, and an unexplained reserved name;
  fixed in round 2 with guard-off checks. Worker: Claude Code `sonnet`, two rounds (about 18 + 19 min).

- **2026-12-18.** M5-02 done: per-instance schedules (`GET/PUT /instances/{id}/schedules`, a Schedules tab) for a
  daily `restart` in an IANA time zone (croner, DST-tested) and an interval `update-check`. Defaults are created per
  kind at install and at Core start; the restart is enabled by default only when the adapter can count players and
  announce (Palworld has no `commands` until M5-06, so its restart row starts disabled and the card warns that it
  would restart without a countdown). One timer, capped at 1 h and re-checked against the wall clock; a run missed by
  less than 1 h runs at start only if the server is really running (runtime state, not the stored row) and was not
  started after the slot; Docker down at start skips it instead of failing Core start. Announced restarts count down
  at 10/5/1 min (cancellable only then); an update check with exit 10 queues one announced restart and stores the
  available build only when that restart stops the server, so a cancelled restart retries and a build that does not
  install is not restarted in a loop. Review (Claude): one blocker (Palworld would have got an enabled, unannounced
  05:00 restart, colliding with the host's own timer) and six should-fix found with probes (stale state after a
  power cut, loop guard stored too early, clock jumps and `setTimeout` overflow, double restart, all-or-nothing
  defaults, PUT for a missing command), fixed in round 2; the re-review found Docker-down-at-start failing Core start,
  fixed by the orchestrator with a guard-off check. Browser run of the Schedules tab against a real Core: 16 checks.
  Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, two rounds (about 40 + 26 min).

- **2026-12-18.** M5-05 done: host runbooks in `docs/ops/` (install, update with a manual backup and a guarded
  restore, move-world, reboot test, MVP walk-through with the five Done-when rows and the MVP requirements marked
  prod, dev or CI), `deploy/README.md` points to them. Every fact was checked against the merged code; what the
  repository cannot confirm (release asset URL, the standalone server's exact settings, host details) is written as
  a check the owner runs. Palworld's restart schedule stays disabled until M5-06 gives the adapter `players` and
  `announce`; Done-when line 4 and REQ-BK-004 need M5-06 and the 0.2.0 image. Review (Claude fact-check, packet risk
  low raised to a Claude worker because the owner runs these on the production world): the move order is safe and
  every name matched; five should-fix (an empty world id from the grep, oneshot units never shown as `running`,
  backup units deleted then enabled, a restore that could empty the volume with an unset variable, the missing
  pointer in `deploy/README.md`), fixed in round 2; the orchestrator tested the world-id command on sample archives.
  Worker: Claude Code `sonnet`, two rounds (about 11 + 4 min; round 2 resumed after an authentication error).

- **2026-12-18.** Images released by the orchestrator on the owner's request: `images/palworld/v0.2.0` and
  `images/fake-game/v0.2.0` from `main` at `4007b91`. Both release workflows passed; the published images read
  anonymously and carry `io.github.vinh466.gamewarden.contract=1` and version `0.2.0`; the GitHub Releases state
  "Update in place" and that Palworld 0.2.0 was not walked through with a real server (owner checklist: issue #76).
- **2026-12-18.** M5-06 done: both adapters pin the `0.2.0` images and declare `commands` (`gw-update-check`,
  `gw-players`, `gw-announce`); Core refuses an image without the contract label, at install and in the image update's
  `check-contract`, before anything stops. With the commands, Core start adds an enabled `update-check` row to an
  existing Palworld server; its existing restart row stays disabled until the owner enables it; new installs get it
  enabled with announcements. A Docker test installs the published fake-game `0.2.0` image through the built-in
  adapter. Review by the orchestrator (risk medium, small): no finding; guard-off: the missing-label refusal turned
  off fails three tests. Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, one round (19 min). Trace: issue #74.

- **2026-12-18.** `v0.5.0` released by the orchestrator on the owner's request ("tag v0.5.0 luôn đi"): tag on `main`
  at `412c444`, `core-release.yml` passed, image `ghcr.io/vinh466/gamewarden/core:0.5.0` and the release with its
  seven deploy files (checksums verified on download). Data contract: Clean start. Installed the same day as a prod
  stack on the owner's LAN host 192.168.20.3 (not the Palworld host) without sudo: `~/gamewarden`, an override that
  mounts an empty folder instead of `/etc/systemd/system/docker.service.d`, panel on the LAN address only, a 12g
  default memory limit to protect the host's other projects. Healthy; a fake-game smoke test over the API and MCP
  passed (running in 16 s, clean delete); the doctor's `live-restore` and `docker-stop-timeout` fail until someone with
  sudo applies install.md §1a–1b. Owner testing: issue #86.

- **2026-12-18.** LAN test of `v0.5.0` (issue #86). The owner created the Palworld server `test-123` from the panel
  (install 3 min 15 s, healthy 19 s after start) and joined it from another machine on the LAN: the first player on
  the `0.2.0` image and the first through GameWarden. The hourly update check ran by itself (08:14 and 09:14 UTC, build
  `27199143`, no update); `gw-players` and `gw-update-check` passed against the running server, run read-only by the
  orchestrator (issue #76; `gw-announce` still to run). Found: the game's Sentry reporter uploads about every 5 s while
  the server runs and fills the console (GF-PALWORLD-012 updated; issue #91). Doctor unchanged: the two items that need
  sudo. Next on this host: the first scheduled restart (05:00 Asia/Ho_Chi_Minh). The production cutover stays issue #78.
