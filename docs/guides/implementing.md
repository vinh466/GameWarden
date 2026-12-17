# Implementing a packet

For the agent that writes the code: one packet, one branch, one pull request. The build plan is split into milestones
and packets in [docs/plans/](../plans/roadmap.md); each packet is one file under
`docs/plans/<milestone>/packets/` and says everything it needs. This guide is how to work through one. It applies to
any implementing agent (an opencode session, a Claude worker) and to people.

When an orchestrator runs you (your brief says so), its brief overrides three things here: you do not edit the
milestone's `plan.md` or `log.md`, you do not push or open the pull request, and you write `.orchestrator/report.md`
instead ([orchestrating](orchestrating.md)).

## Before you start

1. Read [AGENTS.md](../../AGENTS.md), this guide, then the packet file. Then only the docs the packet's
   **Read first** lists, and only the sections it names.
2. Check **Depends on**: every listed packet is `done` in its milestone's `plan.md`. If not, stop and say so.
3. Set up once on the machine:
   - Node.js 26.13 or later (`nvm install 26 && nvm use 26`), then `npm i -g pnpm@12.29.0` (Node 26 has no corepack).
   - Docker Engine with API 1.47 or later, for `pnpm test:docker`.
   - `pnpm install` at the repository root.
4. `git switch main && git pull --ff-only && git switch -c <branch from the packet>`.

## The loop

1. **Plan** in five lines or fewer: files to add or change, in order. Stay inside the packet's **Paths**.
2. **Tests first** for every table case the packet names (case ids in the test names, such as `it('R3: …')`).
3. **Implement** until the tests pass. Small files (under about 300 lines), small functions, names from the
   [glossary](../product/glossary.md).
4. **Check**: `pnpm check`; also `pnpm test:docker` when the packet touches Docker or says so. All green, nothing
   skipped.
5. **Record**: in the milestone's `plan.md`, set the packet's state to `done (YYYY-MM-DD)`; append one entry to the
   milestone's `log.md`: date, packet, what was built, any deviation and why, follow-ups.
6. **Commit** with a conventional message (`feat(core): …`, `test(core): …`, `docs(m2): …`), push, open the pull
   request with the template. Do not merge it: the owner, or a reviewing agent the owner names, merges.

## Rules

- The packet's **Spec** and the pages it links are the truth. If the code must differ, change that page in the same
  pull request and say why in the log. Never leave code and spec disagreeing.
- Follow [code conventions](../architecture/conventions.md): layers, TypeScript rules, errors, logs, tests.
- No new dependency and no version change: the list is [ADR-0012](../decisions/0012-mvp-toolchain-and-dependencies.md).
- Generated files (`packages/contracts/generated/*`, `apps/panel/src/api/schema.d.ts`) only change through
  `pnpm gen`.
- Docker: only names starting `gw-test-` (tests) or `gw-dev-` (manual runs) with the owner label; never `prune`, never
  `--remove-orphans`, never touch a container you did not create ([testing](testing.md#docker-on-a-shared-machine)).
- Never: edit an accepted ADR or anything in `archive/`; push to `main`; commit secrets or `.env` files; weaken a lint
  rule, a test or `check-docs`; use `it.skip` or `@ts-ignore` (use `@ts-expect-error` with a reason only where a type
  library is wrong).

## Stop and ask

Stop, write what you found in the pull request (or the session, if there is no pull request yet), and wait for the
owner when:

- the packet is unclear, contradicts a linked page, or needs a file outside its **Paths**;
- you would need a dependency, a change to a contract (adapter manifest, API shape, events, database schema) beyond
  what the packet says, or a change to a requirement or an ADR;
- the same check fails twice after two different fixes, or a failure has no explanation;
- anything would touch the game host, a running game server or its saves.

## Pull request

Use [the template](../../.github/pull_request_template.md):

```text
Packet: M2-03 Docker Engine API client
What: <three to six bullets>
Tests: <new test files; table case ids covered>
Checks: pnpm check ✓, pnpm test:docker ✓ (or "not needed")
Deviations: <none, or what and why; the spec page changed>
Follow-ups: <none, or what>
Docs: <paths changed, or "none" with a reason>
```

## Reviewing a packet

For the reviewer (owner or agent): CI green; the diff stays inside **Paths**; each table case has a test; no new
dependency; layers respected; no secret in logs or responses; the plan state and log updated; spec pages updated when
behaviour changed.
