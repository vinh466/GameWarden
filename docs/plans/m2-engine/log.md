# M2 log

Append-only. Newest last. One entry per packet done or release: date, packet, what was built, deviations and why,
follow-ups.

- **2026-12-17.** M2-02 done: `domain/` types, `deriveState` (rows 1–9), crash policy (`onCrash`, `onRunning`,
  `resetCrashes`), `planConverge` (P1–P11) and the FNV-1a spec hash; 71 tests named by case id (rows 1–9, C1–C6,
  R1–R8, R4b, P1–P11). The orchestrator reviewed the logic against the lifecycle tables: one fix, `onCrash` no longer
  sets `lastExitAt` (the converge executor stores the container's `finishedAt`, M2-06). Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, two rounds (about 8 + 2 min).

- **2026-12-17.** M2-01 done: `AdapterManifestSchema` (strict, field descriptions, settings cross-checks) with the
  generated `adapter.schema.json`; `loadAdapters` (built-in, local override, file name = id, errors with dotted paths,
  unreadable local dir reported); built-in `fake-game` and `palworld` adapters; the contract page explains field
  groups, Core-only checks and loader rules. Review (Claude, opus): the "version or digest" rule was a `.refine` that
  `z.toJSONSchema` drops, so the published schema was looser than Core; now a union (`anyOf`). Worker: opencode
  `gw-worker`, `deepseek-v4.1-flash`, two rounds (about 8 + 6 min).
