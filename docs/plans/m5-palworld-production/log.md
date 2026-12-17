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
