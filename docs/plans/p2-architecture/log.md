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
- **2026-12-07.** Agent: Guides packet done, [testing](../../guides/testing.md) and
  [versioning and release](../../guides/versioning-and-release.md), by one `builder` at effort `medium`, one round.
  Agent proposals in them, reversible: tier time budgets; resource prefixes `gw-test-`, `gw-<spike>-`, `gw-dev-` and
  the label `io.github.vinh466.gamewarden.owner`; ephemeral host ports; panel screenshots at 1280 and 390 px, light and
  dark; git tags `vX.Y.Z` and `images/<game>/vX.Y.Z`; GHCR names `ghcr.io/vinh466/gamewarden/{core,<game>}` with
  immutable `X.Y.Z` plus `latest`; pre-1.0 starts at `0.1.0`, a release that is not "update in place" bumps the minor;
  a game update alone does not change an image version; label `io.github.vinh466.gamewarden.game.tested-build`; release
  notes in the GitHub Release body. The docs workflow now follows the hardening rules: runner `ubuntu-24.04`, actions
  pinned by SHA (`checkout` v7.0.1, `setup-node` v7.2.0, latest releases on 2026-12-07), no persisted credentials.
- **2026-12-07.** Agent: S4 closed ([note](../../research/2026-12-07-s4-host-shutdown.md)), simulated with
  Docker-in-Docker so the owner's Docker daemon was never restarted. One `builder` at effort `medium`, one round; the
  master re-ran check 1 (default round) with the same result: a container's own `StopTimeout` decides when it is
  killed at shutdown, 10 s by default. Recommendation taken into the architecture: game containers use restart policy
  `no`, Core's container `unless-stopped`, Core reconciles desired state at start and sets `StopTimeout` from the
  adapter. Q-011 raised: a real reboot test and `live-restore` on the game host.
- **2026-12-07.** Agent: S3 closed ([note](../../research/2026-12-07-s3-docker-engine-api.md)). One `builder` at effort
  `medium`, one round; the master fixed UTF-8 decoding split across frames, added a check that fails on the old code,
  and re-ran the lifecycle and console suites. Decided by the agent under the delegation, as ADR-0006 left the client
  to S3: Core talks to Docker through a thin client of its own on `node:http`, no `dockerode`. Taken into the
  architecture: console output from `logs` (follow, timestamps) with a cursor, never from an attach; console input
  through a stdin-only attach; SSE event id = Docker's log timestamp, with a per-instance ring buffer; events are
  triggers only (the daemon keeps 256 for the whole host), so Core reconciles by listing and inspecting its labelled
  containers.
- **2026-12-15.** Owner, on the status report: "giờ tập trung vào MVP cho Palworld game để tuần tới tôi với bạn bè
  có server để chơi" ("now focus the MVP on Palworld so that next week my friends and I have a server to play"). On
  the agent's plan (the image first, run on its own; Core manages the same image and volumes later): "kế hoạch tốt,
  với image ổn tôi có thẻ bắt đầu chơi r" ("good plan; with a working image I can start playing") and "host là máy
  riêng ubuntu nhé, world là mới, chỉ khoảng 3-5 người chơi th, ko có crossplay, đừng lo về vpn hay ip public, tôi có
  kỹ năng setup nó , Valheim dời ra xa đi" ("the host is a separate Ubuntu machine, a new world, only about 3–5
  players, no crossplay, don't worry about VPN or a public IP, I can set that up; push Valheim far out"). Recorded:
  Palworld replaces Valheim as the MVP game and Valheim-only requirements move to `LATER`
  ([roadmap](../roadmap.md#plan-changes)); Q-011 resolved; the network stays the operator's (Q-001). Spike S6 added:
  the Palworld image, which the owner runs on the game host before Core exists. S6 started with one `builder` at
  effort `medium` in its own worktree, on the dev machine with `gw-s6-` names and a 12 GB memory limit. For the
  architecture: the dev machine runs Docker Engine 29.6.1, API 1.55 (`docker version`, 2026-12-15).
- **2026-12-15.** Agent: S6 closed ([note](../../research/2026-12-15-s6-palworld-image.md)); `images/palworld/` is
  ready for the owner to build and run on the game host. One `builder` at effort `medium`, two rounds; one `reviewer`
  at effort `high`, one round (no critical findings; the backup and restore steps, a stop racing the launch, list
  values that could inject settings and eight smaller items were fixed in round 2). The master re-ran the build, a
  start to healthy (12 s with `UPDATE_ON_START=0`), a stop (4 s, exit 0, save then shutdown), a stop 1 s after start
  (3 s, exit 139, nothing to lose) and a seeded-secret grep of the log (0 hits), measured locally on the dev machine.
  Facts checked on build 25247047 (server v1.0.5.102999). Found: a signal alone does not save, so the image always
  saves and shuts down through the REST API; idle is about 850 MiB with no players. Not checked: a real player join
  and RAM with players, which the owner sees on the game host. Left on the dev machine: volumes `gw-s6-server`,
  `gw-s6-data` and images `gw-s6/palworld:dev`, `gw-s6/palworld:review`.
- **2026-12-15.** Owner, on the agent's list of twelve open choices (numbers as in that list): "1. chúng ta ko thể
  giao tiêp gửi tín hiệu dduocj hả, còn case host reboot hay shutdown nuawxa á chúng ra sao" ("can't we communicate by
  sending a signal; and what happens on a host reboot or shutdown"); "2. dùng backup có sẳn của game đi, đa số các
  đeicated tôi nghĩ đều có hỗ trợ r, ta chỉ cần tùy game mà delivery ra ngoài cũng đc" ("use the game's own backup;
  most dedicated servers support it; we only need to deliver it out per game"); "3. có thể thể tự động check version
  nếu có thì hẳn update k, tôi sợ việc update mất thời gian" ("can it check the version automatically and update if
  there is one; I worry updates take time"); "4. việc đặt lịch cho container restart là cần quan tâm nha, nhìu game cần
  thì set" ("scheduled container restarts matter; many games need them, so set them"); "5. public image luôn (tôi muốn
  free)" ("publish the image publicly; I want it free"); "6. (a)", "7. (a)", "8. (a)", "9. giả định là (a) đi, khi làm
  cần tốt uu hiệu quả hơn thì cứ giả định và làm tiếp" ("assume (a); if something better turns up while building,
  assume it and carry on"), "10. (a)", "11. (a)", "12. chưa quan tâm" ("not a concern yet"). Recorded: (1) a signal
  works: the entrypoint turns `docker stop` into a REST save and shutdown; a host reboot saves only with the S4 host
  settings (`live-restore` off, `docker.service` stop timeout above the 150 s grace), which go into the image README
  (IMG-OPS). (2) Backups rely on the game's own and GameWarden delivers them off the host (backups requirements). (3)
  and (4) REQ-BK-004 (scheduled restart, automatic update check) moves to `MVP`; until Core exists, host helpers do it
  (IMG-OPS). (5) Images are published publicly on GHCR (IMG-REL). (6) The versioning guide's proposals are accepted.
  (7)–(11) The architecture choices D1–D7 as proposed: an adapter is a JSON file validated by a JSON Schema generated
  from zod (D1); the image installs the game (D2) and handles stop and readiness, so the contract keeps a stop timeout
  and image-healthcheck readiness (D3); the PRD's instance states with `busy` as a job badge and a two-value desired
  state (D4, an assumption the agent may improve); secrets in SQLite with file mode 600, passed by environment, never
  in logs or API responses (D5); REST under `/api/v1` with SSE `/events` and `/instances/{id}/console`, Docker API
  1.47 or later (D6, D7). They are written as ADRs in the Arch packet. (12) Core adopting the running server is set
  aside. IMG-OPS and IMG-REL started, each with one `builder` at effort `medium` in its own worktree.
- **2026-12-15.** Agent: IMG-REL merged (PR #16): `images.yml` lints and builds every image on PRs (valheim skipped
  while `LATER`); `images-release.yml` publishes opted-in images (`palworld`) to GHCR from `images/<game>/vX.Y.Z` tags.
  One `builder` at effort `medium`, one round; the master skipped valheim and fixed the shellcheck findings CI raised
  on its first run. IMG-OPS done: `images/palworld/extras/` (update check, scheduled restart, backup delivery,
  systemd timers, reboot settings), `container_name: palworld` and the GHCR image in the Quick start. One `builder`
  at effort `medium`, one round. Palworld moved to build 27199143 (`v1.1.0.106683`) during the run; the image updated
  itself with the same world. The master walked the image and the helpers through on that build: healthy in 28 s
  with an update check, `update-check` up to date, a delivered backup with `Level.sav`, stop in 4 s with exit 0, 0
  secret hits in the log (measured locally on the dev machine). Not run: the `rm` line of the README's game-backup
  restore (blocked by the agent's safety check; the steps around it were run) and the announcement countdown with
  players online.
- **2026-12-15.** Agent: first image release, `images/palworld/v0.1.0`
  ([release](https://github.com/vinh466/GameWarden/releases/tag/images/palworld/v0.1.0)) from 7887c4d by
  `images-release.yml`. `ghcr.io/vinh466/gamewarden/palworld:0.1.0` and `latest` pull without signing in (checked with
  an empty Docker config), so the package is public with no manual step; labels show version 0.1.0, revision 7887c4d,
  tested build 27199143.
- **2026-12-16.** Owner, opening the Arch packet: "giờ là về định hướng sản phẩm, tôi đang muốn thiết kế lại kiến trúc
  để có thể setup dễ chạy ổn định, mở rộng hay slace tốt" ("now about product direction: I want to redesign the
  architecture so it is easy to set up, runs stably, and extends or scales well"). The agent compared Pterodactyl and
  Pelican (panel plus a daemon per node), PufferPanel (one binary, roles by setting) and Agones (Kubernetes) and
  proposed one modular Core with an internal runtime port. Owner: "1. (a), 2. ko cần" (scale means more instances on
  one host; Core does not adopt the standalone Palworld server). Recorded as
  [ADR-0007](../../decisions/0007-single-host-modular-core.md); the vision is unchanged.
- **2026-12-16.** Owner, on agent debugging: "1 thứ cần quan tâm là khả năng cho Agent debug sâu , Developer mode cho
  phép bạn (Agent) có thể tương tác mọi thứ đọc mọi thứ để có thể phát hiện vấn đề , debug sống luôn giup bạn fix hay
  phát triển cùng host thật luôn". On the agent's levels L0–L3 and tiers: "1. ổn nha"; on restarting real instances in
  dev mode: "2. được luôn"; "3. Agent vào bằng đường mcp nhé"; then, on moving MCP to the MVP: "1. chuyển đi".
  Recorded as [ADR-0010](../../decisions/0010-agent-access-and-mcp.md); tier moves in the
  [roadmap](../roadmap.md#plan-changes).
- **2026-12-16.** Owner, on deploy and delivery: a dev stack on the game host "2. đong ý"; Core serves the panel from
  one image "3. đòng ý"; "đây là sản phẩm cho nội bộ của tôi và là giai đoạn develop nên có thể breaking change nhé nên
  đặt tâm lý là vậy" and "việc CI check có thể bỏ qua các thứ kho bắt hay check thực tế hiệu quả hơn thì đừng đê CI,
  chúng ta sẽ có flow release -> tôi delivery -> chạy luôn -> tôi và bạn quan sát debug thẳng trên host luôn, ưu tiện
  nhanh hiệu quả luôn". Recorded as [ADR-0011](../../decisions/0011-delivery-and-lean-ci.md); the testing and
  versioning guides follow it.
- **2026-12-16.** Agent: Arch packet done. D1–D3 written as [ADR-0008](../../decisions/0008-adapter-and-image-contract.md),
  D4–D7 as [ADR-0009](../../decisions/0009-instance-states-secrets-api.md); `docs/architecture/` holds the
  [overview](../../architecture/overview.md), the [data model sketch](../../architecture/data-model.md) and the
  contracts (adapter manifest v2, image, API/SSE/MCP). Written by the master, no worker. Agent proposals marked `[A]`
  in them, reversible: reconcile every 30 s, Docker names `gw-<core-id>-<instance>`, the image contract label and the
  `gw-update-check` and `gw-announce` commands. P2's done-when is met; P2 closes and P3 is next. Follow-up packet for
  the build: `edge` pushes for Core and images, Core's release workflow, and the dev stack's Compose file and timer.
