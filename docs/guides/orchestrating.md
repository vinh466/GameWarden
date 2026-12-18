# Orchestrating the build

How the master session (Claude Code, the orchestrator) builds the plan's packets with workers: opencode workers on a
cheap fast model for well-specified work, Claude Code workers for risky work, and reviews before anything merges.
Asked for by the owner on 2026-12-17 ([P3 log](../plans/p3-mvp-plan/log.md)). It extends
[working with agents](working-with-agents.md); workers follow [implementing](implementing.md). The pattern follows
superpowers' `subagent-driven-development` skill (MIT, read 2026-12-17): a fresh worker per task, a review after each,
progress kept in a ledger rather than in memory.

## Pieces

| Piece | Where | What |
| --- | --- | --- |
| Orchestrator | the main Claude Code session, skill `.claude/skills/orchestrate` | Picks packets, writes briefs, dispatches, verifies, reviews, opens and merges PRs, records state |
| opencode worker | `opencode run --agent gw-worker` via [dispatch-opencode.sh](../../scripts/orchestrator/dispatch-opencode.sh) | Implements a packet in `.worktrees/<id>`; restricted by [opencode.json](../../opencode.json) |
| Claude Code worker | the Agent tool, model `sonnet`, working in `.worktrees/<id>` | Implements risky packets and rescues stuck ones |
| Claude reviewer | the Agent tool, read only, the orchestrator's own model | Reviews large or risky diffs |
| Brief | `.orchestrator/briefs/<id>.md` from [worker-brief.md](../../scripts/orchestrator/worker-brief.md) | The worker's whole prompt |
| Trace | `.orchestrator/trace/events.jsonl` (git-ignored) and GitHub issues, by [trace.ts](../../scripts/orchestrator/trace/trace.ts) | Every step of every packet; mirrored to one issue per packet and a pinned board ([below](#trace-and-board)) |
| Ledger | `.orchestrator/ledger.md` (git-ignored) | Free-text notes the trace has no field for; being replaced by the trace |
| Durable record | the milestone's `plan.md` and `log.md` | Written by the orchestrator only, after each merge |

The `gw-worker` agent may not push, run `gh`, merge, rebase, touch other worktrees, run `sudo` or `systemctl`, prune
Docker, use `--remove-orphans`, read `.env` files, browse the web or ask questions (checked on opencode 2.5.1,
2026-12-17: the shell action is named `shell`; a denied command fails with `Permission denied: shell`).

## Routing

| Situation | Worker | Model |
| --- | --- | --- |
| Packet with **Risk: low or medium** | opencode `gw-worker` | `opencode-go/deepseek-v4.1-flash` |
| Packet with **Risk: high** (M2-03, M2-05, M2-06, M2-07, M2-10, M5-03) | Claude Code worker | `sonnet` |
| Fix rounds 1 and 2 (review findings, failing checks) | the same worker and session | same |
| Fix round 3 for an opencode packet | Claude Code worker in the same worktree | `sonnet` |
| Still not passing after round 3 | stop; ask the owner | — |
| Review of a packet with Size S or M and Risk low | the orchestrator reads the diff itself | — |
| Review of a pure, table-driven packet whose tables the orchestrator wrote | the orchestrator, against the tables | — |
| Review of Size L, Risk medium or high, or anything touching access or secrets | Claude reviewer | orchestrator's model |

A packet's **Risk** is raised to high, whatever its header says, when it decides which resources belong to whom or can
delete, overwrite or mount user data (volumes, saves, the database): M2-04 was planned as medium, and its review found
that volumes were matched by name alone, so a purge could have deleted a volume that was not Core's (2026-12-17).

At most three workers at once, never two whose packets' **Paths** overlap, and only packets whose **Depends on** are
merged. Before a parallel dispatch, compare the two **Paths** lists file by file; a shared file such as `main.ts`
counts (it was missed once, 2026-12-17). Some files are hot (`app/reads.ts`, `app/commands.ts`, the e2e helper
`core-process.ts`, `openapi.json`, the panel dictionaries, and the composition root: `main.ts`, `app/core.ts`,
`app/context.ts`, `app/ports.ts`, `test/core-harness.ts`, which almost every Core packet touches): when two parallel packets need one, name its owner in
both rulings, allow the other at most an append at a stated place, regenerate generated files after merging, and
treat the dictionaries as shared append-only files. After merging main into a branch, run `pnpm typecheck` even when
git reports no conflict: on 2026-12-18 two packets each declared `commands` in `app/core.ts` and the clean merge did
not compile. A fix round counts as a worker: on 2026-12-18 a fix round still
editing `reads.ts` nearly overlapped a new dispatch.

## The loop, per packet

0. **Preflight**, once per batch of packets about to start: a Claude reviewer (read-only) reads those packets against
   the merged code, the architecture pages and the pinned versions, and lists gaps an implementer would fill wrongly
   (fail-open defaults, auth per endpoint, secrets per channel, Docker 28 vs 29, leaks, contradictions with merged
   code, tests that pass without proving anything). The orchestrator decides each item, writes a "Preflight
   additions" section into the packets (raising Risk where the rule above says so) and merges it as a docs PR before
   dispatch. In M2 most blockers were spec gaps, and the preflights of 2026-12-17 found three fail-open defaults
   before any code was written.
1. **Pick**: the next packets whose dependencies are merged (milestone `plan.md` order). Add a ledger line.
2. **Brief**: `node scripts/orchestrator/make-brief.ts <id> [--claude] [--rulings <file>]` fills
   `worker-brief.md` from the packet header into `.orchestrator/briefs/<id>.md`; `--claude` adds the worktree path,
   Node 26 and the hard rules a Claude worker is not sandboxed for; the rulings file holds anything learned so far.
3. **Dispatch**:
   - opencode: `scripts/orchestrator/dispatch-opencode.sh <id> <branch> .orchestrator/briefs/<id>.md`, run in the
     background; the orchestrator is notified when it exits.
   - Claude Code: the Agent tool with the brief as prompt plus "Work only in `<repo>/.worktrees/<id>`" (create the
     worktree first with `git worktree add -b <branch> .worktrees/<id> origin/main`), model `sonnet`, in the
     background.
4. **Verify** in the worktree, never trusting the report alone: `scripts/orchestrator/verify.sh <id> [--docker]`
   checks the report says `done`, the branch is not behind `origin/main`, the frozen install, `pnpm check` (and
   `pnpm test:docker` with no test resources left), and a clean worktree afterwards; it stops at the first failure.
   Then read its diff stat and package changes: the diff stays inside the packet's **Paths**; no new dependency
   outside ADR-0012. Never hand-chain checks with `;`: on 2026-12-18 a PR was opened after a red check that way.
5. **Fail first**: for a fix round of a bug, put the old file back for a moment and see the new test fail, then
   restore it (the M2-05 queue race test was checked this way). A mutated run of code that spawns processes can
   leave one behind (it did on 2026-12-18): afterwards check `pgrep -af apps/core/src/main.ts` and Docker by the test
   Core id.
6. **Review** per Routing, against the packet's Spec and Tests and the [reviewing](implementing.md#reviewing-a-packet)
   checklist. A test of a guard (auth, redaction, ownership, fail-closed defaults) counts only if it fails with the
   guard turned off; the reviewer checks this (the M2-09 redaction test passed with redaction removed). For anything a
   token or another agent can reach, the reviewer probes like an attacker (oversized or hostile input, values derived
   from secrets, text that flows to other agents) instead of reading only; every M3 finding came from such a probe.
   Set the review depth by consequence, not by the packet's size or declared risk: a runbook the owner follows on the
   production world (M5-05, declared low) or a scheduler that restarts the friends' server (M5-02, medium) gets a
   Claude worker or a Claude reviewer who checks every fact against the code; both found data-loss or outage paths. For packets
   that wire a runtime path end to end (API, reconciler, streams), the orchestrator also runs Core against real
   Docker; since M2-11 the e2e suite in `pnpm test:docker` does this. For panel packets the orchestrator runs the
   packet's manual steps in headless Chrome against a real Core (test Core id, temporary data folder), with
   `playwright-core` installed outside the repository, until M4-07 brings Playwright into it; on M4-02 this checked
   the flow but missed the wording of an error, so assert visible text too. Findings go into a fix brief (`.orchestrator/briefs/<id>-fix<n>.md`: only the findings, each with file,
   problem and expected behaviour) and back to step 3.
7. **Ship**: merge `origin/main` into the branch, run `pnpm gen` and `verify.sh` again (a rebase over a contract
   change left the panel's generated types stale on 2026-12-18); add one commit that sets the packet's state to `done (date)` in the
   milestone `plan.md` and appends the report's log entry (with worker, model and rounds) to `log.md`; push; open
   the PR with the report as body (PR template fields); then `scripts/orchestrator/ship.sh <pr>`, which waits for
   the checks and squash-merges only when every check passed (it also removes the local branch and its worktree).
   Never chain a merge after a pipe: on 2026-12-17 `gh pr checks … | awk … && gh pr merge` merged PR #36 with a
   failed check, because the pipe's exit code was awk's. Update the ledger. Ship one packet at a time, so the plan and log never
   conflict.
8. **Blocked** report: read the blocker. If the spec answers it, write the ruling into `{{EXTRA}}` and re-dispatch; if
   it needs the owner (a contract, a dependency, a requirement), stop that packet and ask; others continue.

## Merging

The orchestrator merges a packet's PR itself when all hold (owner's delegation of 2026-12-07, P2 log): CI green; the
review done per Routing with no open finding; no decision the owner has not made (a new dependency, a contract change
beyond the packet, a requirement); nothing written to the game host. Releases (tags) and anything on the host stay
with the owner (ADR-0011).

## Stop and ask the owner

A blocker that needs a decision; a packet failing after round 3; a check that would have to be weakened; any action
outside the repository's worktrees (the host, GHCR, tags, the owner's global configuration). Everything else the
orchestrator decides, records as a ruling in the ledger and the log, and continues.

## Trace and board

Every step of the loop is an event in `.orchestrator/trace/events.jsonl`, mirrored to GitHub so the owner can follow
the work without asking (owner, 2026-12-18):

- **One issue per packet** (label `packet`), titled `<id> · <packet title>`: a header table (state, size and risk,
  branch, worker, rounds, worker time, findings, pull request) and one comment per step, newest last. A `state: …`
  label follows the packet; the issue closes when the packet merges.
- **The board**, one pinned issue (label `board`): what is in flight and what each opencode worker is doing now (its
  last tool call, from `opencode session export`), what waits on the owner, recent merges, the numbers per milestone,
  an audit of the loop, and the process issues.
- **Owner actions** are issues labelled `owner-action` and assigned to the owner; **process changes** are issues
  labelled `process`, closed by the pull request that makes them.

Recorded automatically: `dispatch` and `done` (with minutes and the worker's report) by `dispatch-opencode.sh`, which
also refreshes the board every 5 min while the worker runs; `verify` (pass with test counts, or the failing step) by
`verify.sh`; `pr` and `merge` by `ship.sh` (the packet id is read from the pull request's title). Recorded by the
orchestrator with `node scripts/orchestrator/trace/trace.ts event <packet> <kind> …`: Claude worker rounds
(`dispatch --worker claude`, `done`), every `review` (`--by`, `--verdict`, `--counts blocker,should,nit`, the findings
as the body), other checks (`check`: browser walks, smoke runs, guard-off checks), the orchestrator's own changes to a
branch (`fix`), `blocked`, defects found after a merge (`escape`), and its own mistakes (`slip`, packet
`orchestrator`). Recording never fails a script; when GitHub is unreachable the event stays local and `trace.ts sync`
posts it later. Text is scrubbed of local paths and secret-looking values before it leaves the machine (the
repository is public).

The board's **audit** checks two invariants on every merged packet: a passing `verify` after the last change, and at
least one `review`. A finding means a step was skipped or not recorded; fix the process, not the board.

The trace is part of the process it measures: at every milestone retro, check that every packet's trace is complete
(no merged packet without `done`, `verify` and `review`), that recording cost little, and that the owner found what
they needed on the board; change `trace.ts` or this section where not. Tests: `node --test scripts/orchestrator/trace/`.

## Recovery

The trace, the ledger and `git log` are the truth after a context reset: read the board (or `trace.ts status`),
`.orchestrator/ledger.md`, `git worktree list` and open PRs (`gh pr list`) before dispatching anything again.

## Evaluating the process

The orchestrator owns this process and improves it (owner, 2026-12-17). After every packet it records in the
ledger: worker and model, rounds, wall time, what verification or review caught, and what the worker got wrong. After
every milestone it adds one row below, changes this guide, the brief template or the routing where the numbers say
so, and writes a lesson in [lessons](../lessons.md) when one generalises to other projects.

| Milestone | Packets (opencode / Claude) | First-pass rate | Avg rounds | Caught by review | Changes made |
| --- | --- | --- | --- | --- | --- |
| M1 (2026-12-17) | 7 (6 packets + R-01) / 0 | 4 of 7 | 1.4 | 3 should-fix bugs, all by the Claude reviewer on medium-risk packets (non-transactional SQLite migrations, a Docker `ARG` cache bust worth ~250 MB per `edge` build, release asset names GitHub renames); CI never failed | `check-docs` skips worktrees; the dispatch script prints durations; Paths compared file by file before parallel dispatch; a `shared` layer for redaction; worker time ~63 min total |
| M2 (2026-12-18) | 12 (11 packets + FIX-1): 7 / 5 | 1 of 12 | 2.2 | 5 blockers, all by Claude reviewers: volumes matched by name (could purge a foreign volume), an access guard failing open, console lines lost on resume, an unhandled rejection crashing Core, an e2e helper leaking a live Core on failure; plus a redaction test that passed with redaction removed. The orchestrator's real-Docker smoke found an empty-body 400. CI caught Docker 28 vs 29 once, after a bad merge | `ship.sh` (merge gate as a script), spec preflight before each batch, the guard-off rule for security tests, `verify.sh`, Claude workers briefed by file; Claude workers took 4–13 min a round, opencode 8–33, and both needed a fix round about as often, so routing by risk buys speed and depth of reasoning, not a first pass |
| M3 (2026-12-18) | 4: 4 / 0 | 0 of 4 | 2.0 | No blocker; 4 security should-fix, each proved by a reviewer's probe: mutable log-ring entries, a spec-hash label (an unkeyed hash over secret values) that let a read token guess a password offline, a client-chosen MCP tool name written into activity (1 MiB of prompt-injection text for other agents), no audit row when a client disconnects. The orchestrator caught a startup hang (M3-02). The preflight caught four fail-open defaults before any code (a redaction hook skipped on `no-store`, the setup token reachable through the log ring, no MCP auth mode for tokens, hijacked replies skipping redaction) | Reviewers asked to probe, not only read; real-Core smoke for MCP; `verify.sh` leftovers scoped to its own run; owners of hot shared files named in both rulings when packets run in parallel |
| M4 (2026-12-18) | 7: 7 / 0 | 3 of 7 | 1.6 | No blocker. Reviews and the orchestrator's browser runs against a real Core found what unit tests missed: zod shipped in the bundle, a wrong-credential message, numbers sent as strings, lost issue paths, console focus lost on refetch, a refetch error replacing the page, Mantine's `PasswordInput` without `aria-invalid`. A cross-packet test (every lifecycle action has a sentence) caught M5-03's new action at merge time. The e2e suite's guard-off check (a changed sentence fails it) passed | Browser walks with visible-text assertions for every panel packet; `pnpm test:e2e` as the panel's regression net; risk raised by consequence, not size (see M5 notes) |
