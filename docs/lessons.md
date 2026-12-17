# Lessons learned

Append-only. Each lesson: date, what happened, the lesson, and a link to its evidence (a plan log, an incident, an
ADR). Do not rewrite an old lesson; add a new one that refers to it.

v1's lessons are in [PRD §10](../archive/v1/PRD.md#10-lessons-carried-from-gamewarden-v1). Read them before
redesigning the same area; they are not copied here.

## Rebuild

- **2026-12-07. Drift is designed out, not audited out.** v1's docs said "built" for designed-only behaviour and
  needed "Not built yet" lists (PRD §10.7); game facts were spread over ADRs and open questions (PRD §10.2–10.4). The
  rebuild keeps status only in `plans/`, gives each game fact one home with the build it was checked against, and
  checks IDs and links in CI. Evidence: ADR-0001.

- **2026-12-17. A cheap implementer plus an independent reviewer beats either alone.** In M1, opencode on
  `deepseek-v4.1-flash` implemented all seven work items (four passed first time). Every defect that mattered was
  found by a separate Claude reviewer on medium-risk packets, none by CI or by the implementer's own checks: a spec
  gap (Kysely runs SQLite migrations without a transaction), a Dockerfile that would re-download ~250 MB on every
  `edge` build, and release asset names GitHub silently renames. Route review effort by risk, and keep the reviewer
  independent of both the spec author and the implementer. Evidence: [M1 log](plans/m1-foundation/log.md),
  [orchestrating](guides/orchestrating.md#evaluating-the-process).
