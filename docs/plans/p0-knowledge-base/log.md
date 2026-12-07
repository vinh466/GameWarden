# P0 log

Append-only. Newest last.

- **2026-12-07.** Owner: develop GameWarden for the long term from the idea in a rough PRD; re-analyse, cut or
  upgrade it; the stack moves to full-stack Node.js / TypeScript; plan from scratch in this repository; design the
  knowledge base first. ADR-0001 drafted as proposed.
- **2026-12-07.** Owner: the repository is `vinh466/GameWarden`, from scratch (v1 renamed to `vinh466/GameWarden_V1`).
  Hold the knowledge base until toheplay settles its style, then follow it.
- **2026-12-07.** Owner: toheplay's knowledge base is done; scaffold this one after it. ADR-0001 rewritten on
  toheplay's accepted ADR-0001 with GameWarden additions (game facts with `verified_against`, contracts as code, host
  runbooks), and accepted. PRD and v1 inventory copied to `archive/v1/` (sha256 `9d00959a…e493` and
  `e4af1645…5256`, same as the source files). Skeleton, templates, `questions.md` (Q-001–Q-007), `check-docs.ts`
  (toheplay's, plus `GF-` IDs and `verified_against`) and CI added.
- **2026-12-07.** Owner: create the repository as public, open the P0 PR and merge it ("bạn tạo repo public, PR và
  merge giup tôi đi"). Public repository `vinh466/GameWarden` created after a scan of the whole history found no
  emails, tokens or keys. The name was a GitHub redirect to `vinh466/GameWarden_V1`; the new repository takes it over.
