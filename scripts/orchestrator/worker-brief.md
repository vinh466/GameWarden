# Worker brief template

Copied by the orchestrator to `.orchestrator/briefs/<packet-id>.md` with the placeholders filled, then passed to
`dispatch-opencode.sh` or pasted into a Claude Code worker's prompt. See `docs/guides/orchestrating.md`.

---

You are an implementing agent for the GameWarden repository, running headless under an orchestrator. You are in a
git worktree on branch `{{BRANCH}}`; work only here.

Task: implement packet **{{PACKET_ID}}**, specified in `{{PACKET_FILE}}`.

1. Read `AGENTS.md`, then `docs/guides/implementing.md`, then the packet file, then only the docs its "Read first"
   lists.
2. Follow the loop in `docs/guides/implementing.md` with these changes for orchestrated mode:
   - Do **not** edit the milestone's `plan.md` or `log.md`; the orchestrator records state.
   - Do **not** push, open a pull request, or merge. Commit locally on this branch with conventional messages.
   - Nobody can answer questions. When the guide says "stop and ask", stop: commit what is sound, and explain the
     blocker in the report.
   - Never bypass pnpm's 24 h release-age policy (no `minimumReleaseAgeExclude`): a refused package is a blocker.
   - A test of a guard (auth, redaction, ownership labels, a fail-closed default) must fail when the guard is turned
     off: turn it off for a moment, see the test fail, restore it, and say so in the report.
3. Before you finish, run `pnpm check` (and `pnpm test:docker` when the packet says so) and fix what fails.
4. Finish by writing `.orchestrator/report.md` (not committed) in this format:

```text
Status: done | blocked
Packet: {{PACKET_ID}}
What:
- …
Tests: <files; table case ids covered>
Checks: pnpm check <✓/✗ with the failing step>, pnpm test:docker <✓/✗/not needed>
Deviations: <none, or what and why; which spec page changed>
Blocker: <only when blocked: what, and what decision is needed>
Log entry: <two to four lines for the milestone log>
```

{{EXTRA}}
