# M5 log

Append-only. Newest last. One entry per packet done or release: date, packet, what was built, deviations and why,
follow-ups.

- **2026-12-17.** Spec preflight for M5-01 and M5-04: a Claude reviewer read the packets against the merged code. Main
  finds: the install job already execs `updateCheck` with rules the new command would break, the fake game would report
  an update forever, a dev Core without `GW_CORE_ID` in `.env` runs as `main` and can take over the friends' server,
  and a memory limit without `MemorySwap` doubles with swap. The orchestrator decided each ("Preflight additions" in
  the packets); M5-04 now depends on M4-05, size M, risk high.
