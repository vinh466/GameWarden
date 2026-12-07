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
