# P2 log

Append-only. Newest last.

- **2026-12-07.** Agent: P2 opened after P1 closed. Owner: "ok merge đi, làm tiếp đi, khi nào cần quyết định bị chặn
  thì báo tôi" ("ok, merge it, keep going; tell me when a decision is blocked"). Research S5 started with one `scout`
  worker at effort `low`. The stack proposals wait for the owner (T3).
- **2026-12-07.** Agent: S5 closed ([note](../../research/2026-12-07-s5-existing-images.md)). Image base, user,
  volumes and stop handling recommended for S1; reversible, decided by the agent under the P1 delegation.
- **2026-12-07.** Owner, on merging PR #6, the stack proposals and spike S1: "ok hết, merge đi, chạy S1 luôn" ("all ok,
  merge it, run S1 now"). Stack recorded as [ADR-0006](../../decisions/0006-stack.md); Node 26 LTS status checked
  against `nodejs/Release` `schedule.json`. S1 started with one `builder` worker at effort `medium` in its own
  worktree, on the dev machine with `gw-s1-` names only.
- **2026-12-07.** Owner, delegation: "bạn cứ tự quyết các giả định tốt và hiệu quả và làm đi, tự merge khi an toàn luôn,
  khi có gì cần tôi quyết định khó thì hú tôi" ("decide the good, efficient assumptions yourself and get on with it;
  merge by yourself when it is safe; call me when there is a hard decision for me"). The agent merges its own PRs when
  safe: CI green, the diff reviewed by the master, no T3 decision the owner has not made, and nothing written to
  anything live. T3 items (contracts, identity, security, data schema, new services, the vision) still go to the owner.
- **2026-12-07.** Agent: S1 closed ([note](../../research/2026-12-07-s1-game-images.md)). One `builder` at effort
  `medium`, one round; the master fixed a race in the SteamCMD output check and the exit code after a stop, then
  re-ran the image once (update check, ready, `docker stop` in 4.6 s, exit 0). Valheim facts checked on build
  27032955; Q-007 resolved (a world is a folder); Q-010 raised and resolved by the agent (no SteamCMD in a published
  image). Left on the dev machine for later spikes: volumes `gw-s1-valheim-server`, `gw-s1-valheim-data`,
  `gw-s1-fake-data` and images `gw-s1/valheim:dev`, `gw-s1/fake-game:dev`.
- **2026-12-07.** Agent: S2 closed ([note](../../research/2026-12-07-s2-sqlite-driver.md)). One `builder` at effort
  `medium`, one round; the master re-ran install, both drivers' checks and `tsc` in `node:26-slim`. Decided by the
  agent under the delegation, as ADR-0002 left the driver to S2 and no dependency is added: Core uses `node:sqlite`
  through our own adapter to Kysely's `SqliteDialect`; `better-sqlite3` is the fallback, a swap of that one file.
  Rules for Core from S2: one connection per process; 64-bit ids such as SteamID64 as `TEXT`; booleans and dates
  converted in repository code; large writes as multi-row inserts. When the code starts, pin pnpm to 11.13.1 or later
  in `packageManager`: npm marks 11.12.0, the dev machine's version, "This release is broken. Please upgrade to
  v11.13.1 or newer." (`npm view pnpm@11.12.0 deprecated`, 2026-12-07).
