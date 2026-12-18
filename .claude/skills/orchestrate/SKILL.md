---
name: orchestrate
description: Use when the owner asks to build GameWarden plan packets or milestones (M1–M5) with workers, to continue an orchestrated build, or to decide whether a packet goes to an opencode worker or a Claude Code worker.
---

# Orchestrate the GameWarden build

Adapter only: the rules are in `docs/guides/orchestrating.md`. Read it fully before dispatching anything, then follow
its loop. Workers follow `docs/guides/implementing.md`.

Quick reference:

1. Recover first: `node scripts/orchestrator/trace/trace.ts status`, `.orchestrator/ledger.md`, `git worktree list`,
   `gh pr list`.
2. Pick packets from the milestone `docs/plans/<milestone>/plan.md` whose dependencies are merged; preflight a new
   batch with a read-only Claude reviewer before dispatch (guide step 0).
3. Route by the packet header's **Risk**: high → Claude Code worker (Agent tool, model `sonnet`); otherwise →
   `scripts/orchestrator/dispatch-opencode.sh <id> <branch> .orchestrator/briefs/<id>.md` (Bash, in the background).
4. Brief with `scripts/orchestrator/make-brief.ts`; verify with `scripts/orchestrator/verify.sh <id> [--docker]`; review per
   the guide's Routing; fix rounds with the same worker (two), then escalate (one), then ask the owner.
5. Push, open the PR, merge only through `scripts/orchestrator/ship.sh <pr>` when the guide's Merging conditions
   hold; record state in the milestone `plan.md` and `log.md`.

6. Trace every step the scripts do not record themselves (guide: Trace and board): Claude worker rounds, each
   review with its findings, checks, your own branch changes, blockers, escapes and your slips:
   `node scripts/orchestrator/trace/trace.ts event <packet> <kind> …`. Owner actions and process changes are issues
   (`trace.ts owner|process "<title>"`).

Never tag a release, touch the game host, or change the owner's global opencode or Claude configuration.
