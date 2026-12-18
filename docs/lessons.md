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

- **2026-12-17. A merge gate must be a script that reads every check, not a shell chain.** The orchestrator merged PR
  #36 with the `docker` check failed: the command was `gh pr checks … | awk … && gh pr merge`, and a pipe's exit code
  is its last command's (awk, 0). Main went red until a fix-forward. `scripts/orchestrator/ship.sh` now waits for the
  checks, reads each one's bucket and merges only when all passed. The same CI run also showed that a test passing on
  Docker 29 (dev machine) can fail on Docker 28 (CI runner): depend on declared configuration, not on fields whose
  shape changes between versions. Evidence: [M2 log](plans/m2-engine/log.md), [orchestrating](guides/orchestrating.md).

- **2026-12-18. Most defects are spec gaps; review the spec against the code before anyone implements it.** In M2,
  11 of 12 work items needed a fix round, and the worst findings (an access guard that failed open, volumes matched by
  name, key-based redaction that would break response schemas) were behaviour the packet never stated. A read-only
  preflight of the next packets against the merged code and the pinned versions then found three more fail-open
  defaults before any code existed (a redaction hook skipped for any `no-store` reply, a dev Core falling back to the
  prod Core id, an MCP route no token could reach). Write "deny by default" and the owner of every resource into the
  spec, and preflight each batch. Evidence: [M2 log](plans/m2-engine/log.md),
  [orchestrating](guides/orchestrating.md#the-loop-per-packet).

- **2026-12-18. A security test counts only if it fails with the guard turned off.** M2-09's redaction test passed
  with redaction removed: it never put a secret where a channel could carry it. Reviewers now turn each guard off for
  a moment (identity redaction, label check removed, re-throw deleted) and expect the test to fail; workers do the
  same and say so in their report. Evidence: [M2 log](plans/m2-engine/log.md).

- **2026-12-18. A value derived from a secret is a secret, and text an outsider writes is an attack channel.** M3's
  security reviews found two leaks that no redaction of secret values could catch: a container label holding an
  unkeyed hash over the spec, secret values included, let a read token guess a short password offline; and an MCP
  tool name chosen by the client was stored as-is in the activity feed, which other agents read back (1 MiB of
  prompt-injection text per call). Mask or allow-list derived values at the edge where they leave the trusted side
  (keep only known labels), and store only validated vocabulary from callers. Evidence:
  [M3 log](plans/m3-agent-access/log.md).

- **2026-12-18. Judge a packet's risk by what it can break on the live host, not by its size.** M5-05 was declared
  risk low because it is documentation; the fact-check review found a restore command that could empty the world's
  volume through an unset variable, and a world-id check that compared against an empty string. M5-02 (medium) would
  have given the friends' server an enabled 05:00 restart without warning, colliding with the host's own timer. Both
  were caught because the orchestrator raised them to a Claude worker or reviewer with the instruction to check every
  fact against the code and to probe. Evidence: [M5 log](plans/m5-palworld-production/log.md).
