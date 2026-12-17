# M2 log

Append-only. Newest last. One entry per packet done or release: date, packet, what was built, deviations and why,
follow-ups.

- **2026-12-17.** M2-02 done: `domain/` types, `deriveState` (rows 1–9), crash policy (`onCrash`, `onRunning`,
  `resetCrashes`), `planConverge` (P1–P11) and the FNV-1a spec hash; 71 tests named by case id (rows 1–9, C1–C6,
  R1–R8, R4b, P1–P11). The orchestrator reviewed the logic against the lifecycle tables: one fix, `onCrash` no longer
  sets `lastExitAt` (the converge executor stores the container's `finishedAt`, M2-06). Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, two rounds (about 8 + 2 min).
