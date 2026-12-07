# PRD — Self-hosted game server manager for friends (working name: "Warden")

| | |
|---|---|
| Status | Draft for the Owner's review |
| Written | 2026-12-07, extracted from the GameWarden repository at commit `f670ec4` |
| Decided by the Owner on 2026-12-07 | New, independent product; Linux host with Docker; full-stack TypeScript on Node.js; fresh install, no data migration; MVP first, then grow |
| Decided by the agent (reversible) | Everything else marked *Proposed* |

Tags used: **[Fact: source]** for things measured or built in GameWarden v1; **[Unverified]** for assumptions not
checked; *Proposed* for a choice the Owner has not confirmed.

---

## 1. Problem

The Owner hosts Steam dedicated servers (Valheim, Palworld, later Terraria and others) for a small group of friends who
reach them over a VPN. By hand this means SteamCMD commands, editing config files per game, keeping a console window
open, and copying save folders. Nothing is recorded, every game is different, and a crash at 1 a.m. waits until
someone notices.

GameWarden v1 solved this on Windows in C#/.NET (about 29,000 hand-written lines, 32 ADRs). About 3,600 of those lines
are Win32 interop (service host, run-as user, job objects, console CTRL+C, DPAPI, firewall, installer)
**[Fact: GameWarden research_notes/codebase-inventory.md]**. That platform cost, not the product, is what this restart
removes.

## 2. Vision

> A small, reliable warden that lives on one Linux host, keeps each game server in the state you asked for, and lets you
> (and later your friends) run them from a browser or Discord. Supporting a new game means writing an adapter file, not
> changing the platform.

## 3. Goals and non-goals

### Goals

| ID | Goal |
|---|---|
| G1 | Install, update, start, stop and restart game servers from a web panel, with no command line. |
| G2 | Keep every server in its **desired state**: back up after a host reboot, restarted after a crash (with limits). |
| G3 | Add a game by writing a declarative **adapter** (data, not platform code), with support levels L0–L3. |
| G4 | Make state obvious: live status, live console, job progress, activity feed, Discord notifications. |
| G5 | Never lose a world: scheduled backups, a backup before risky operations, one-click restore (phase 4). |
| G6 | Friends get roles and per-server scope (phase 5). |
| G7 | Light: Core idles well under 200 MB RAM on a 4 vCPU / 8 GB host **[Unverified target, carried from v1]**. |
| G8 | Easy to install and update: one `docker compose up -d`. |

### Non-goals

| Non-goal | Reason |
|---|---|
| Windows host, Windows service, installer `.exe` | Owner decision 2026-12-07: Linux + Docker. |
| Migrating GameWarden v1 data | Owner decision 2026-12-07: fresh install. |
| Several hosts or clustering | One host is enough for < 10 players per server **[Fact: v1 docs/01]**. |
| Public internet exposure of the panel | Reachable over the VPN only. |
| Multi-tenant hosting, billing, quotas | Friends only. |
| In-browser file manager | Large attack surface; SSH covers rare manual work. Revisit later. |
| Steam accounts with Steam Guard in SteamCMD | Anonymous logins only; an adapter declares when a game needs a login and falls back to a guide. |

## 4. Users

| Persona | Who | Needs | Phase |
|---|---|---|---|
| **Owner** | Runs the host (one person in practice) | Install, manage servers, adapters, system | MVP |
| **Friend-Admin** | Trusted friend | Create servers, change settings, manage mods, restore backups | 5 |
| **Friend-Operator** | Plays often | Restart a stuck server, run `save`, take a backup | 5 |
| **Player** | Any friend | See if the server is up and how to connect | 5 (Discord status earlier) |

## 5. Constraints and assumptions

| Item | Status |
|---|---|
| Host: one Linux machine (VM or bare metal) with Docker Engine and Docker Compose | Owner decision 2026-12-07; distro not chosen |
| VPN: Tailscale on the host; friends mostly use Radmin VPN | **[Fact: v1 docs/01, 2026-10-27]**. Radmin is Windows-only **[Unverified]**, so friends joining a Linux host over Radmin needs a new answer → OQ-1 |
| Valheim (app 896660) and Palworld (app 2394010) ship Linux dedicated servers through anonymous SteamCMD | **[Unverified]**, check in spike S1 |
| Games without a Linux server need Wine/Proton in their image | **[Unverified]** per game; not in the MVP |
| Usually one server runs at a time; several must be possible | **[Fact: v1 docs/01]** |
| < 10 players per server | **[Fact: v1 docs/01]** |
| Panel over HTTP inside the VPN | Carried from v1 (ADR-0005); revisit if Tailscale HTTPS certificates are cheap to add |

## 6. Concepts

| Term | Meaning |
|---|---|
| **Core** | The single backend service (Node.js). Owns all state and decisions; talks to the Docker Engine. |
| **Adapter** | A folder describing how to install, configure, run, stop and observe one game. |
| **Instance** | One server created from an adapter (e.g. `valheim-main`). Runs as one Docker container with its own volume. |
| **Desired state** | `running` or `stopped`, set by a user. Core converges the actual state to it. |
| **Job** | A long operation (install, update, backup, restore, mod sync) with progress, log and cancel. |
| **Support level** | L0 guide only · L1 install/run/stop · L2 + settings form · L3 + mods and game integration. |
| **Provider** | A shared integration: a mod source (Thunderstore), a game API (Palworld REST), a notification channel (Discord). |

### Instance states

`not-installed → installing → stopped ⇄ starting → running → stopping → stopped`, plus `updating` and `faulted`.
A **busy** badge comes from the instance's active job, not from a separate state **[Fact: v1 OQ-15]**. `faulted`
survives a Core or host restart and is never started automatically **[Fact: v1 OQ-16]**.

## 7. Functional requirements

Priority: **P0** = MVP, **P1** = the phase named, **P2** = later.

### 7.1 Setup and access (MVP)

| ID | Requirement | P |
|---|---|---|
| F-ACC-1 | First run: create the Owner account with a one-time setup token printed in Core's log. | P0 |
| F-ACC-2 | Login with a session cookie, CSRF protection and login throttling. | P0 |
| F-ACC-3 | Accept connections only from loopback, the Docker network or configured VPN ranges; check `Host` and `Origin`. | P0 |
| F-ACC-4 | CLI and API tokens for scripts and agents (scoped tokens in phase 3). | P0 |
| F-ACC-5 | Roles Owner / Admin / Operator / Player with per-server scope; invites. | P1 (phase 5) |

**Acceptance:** on a clean host, `docker compose up -d`, open the panel, paste the token from the log, create the Owner,
log in. A request from an address outside the allowed ranges gets 403.

### 7.2 Server lifecycle (MVP)

| ID | Requirement | P |
|---|---|---|
| F-LC-1 | Create an instance from an adapter: name, ports (auto-allocated, conflicts refused), settings, secrets (generated where the adapter says). | P0 |
| F-LC-2 | Install and update game files with SteamCMD as a job: progress parsed, build id checked, retries with back-off (3 tries), one SteamCMD run at a time. | P0 |
| F-LC-3 | Start, stop, restart. Stop methods from the adapter: signal (`SIGINT`/`SIGTERM`), stdin command, HTTP/REST call, then kill after a timeout. | P0 |
| F-LC-4 | Readiness from the adapter: log regex, delay, TCP/UDP port, HTTP check. | P0 |
| F-LC-5 | Desired state + reconciliation: on Core start, on container exit, and every 30 s. One serialized queue per instance; nothing else changes an instance. | P0 |
| F-LC-6 | Crash policy: restart with back-off up to N times in a window, then `faulted` with the reason. | P0 |
| F-LC-7 | Game servers keep running while Core restarts or updates; Core re-attaches. | P0 |
| F-LC-8 | Host shutdown: game servers get a graceful stop (save) before the host powers off. | P0 |
| F-LC-9 | Delete an instance; purge (files too) needs the instance id typed. | P0 |
| F-LC-10 | Resource check: below the adapter's minimum CPU/RAM/disk the start is blocked (the Owner can force); below recommended it warns. | P1 |

**Acceptance (carried from v1 success criteria):**
1. From an empty list to a running Valheim server a friend can join, using only the panel.
2. Rebooting the host brings back every instance whose desired state is `running`, with nobody logging in.
3. Killing the game process leads to an automatic restart (and a Discord message once phase 3 lands).
4. Restarting Core does not stop any game server.

### 7.3 Visibility (MVP)

| ID | Requirement | P |
|---|---|---|
| F-VIS-1 | Dashboard: every instance with state, players (when the adapter can tell), ports, connect info. Live, no refresh. | P0 |
| F-VIS-2 | Live console with history (ring buffer + log files) and command input when the adapter allows stdin. | P0 |
| F-VIS-3 | Jobs page: queue, progress, live log, cancel. Buttons that conflict with a running job are disabled with the reason ("Updating — job #42"). | P0 |
| F-VIS-4 | Activity feed: who did what, when. | P0 |
| F-VIS-5 | System log: Core's own logs, queryable in the panel. | P1 |
| F-VIS-6 | Metrics: CPU and RAM per instance and for the host. | P1 |
| F-VIS-7 | Connection-lost banner; the panel recovers on its own. | P0 |

### 7.4 Adapters and settings

| ID | Requirement | P |
|---|---|---|
| F-AD-1 | Adapters are data: a manifest (source app id, image, launch command, ports, readiness, stop method, resources) validated by a published JSON Schema. | P0 |
| F-AD-2 | Built-in adapters ship with Core; the Owner's adapters in the data folder override by `id`. | P0 |
| F-AD-3 | Settings schema drives a form; renderers write the result as launch arguments, env vars, or config files (`ini`, `ue-struct-ini` for Palworld, `json`, `keyvalue`). | P0 for `arg` + `env`; P1 for files |
| F-AD-4 | Help text per setting and per topic (v1 "help drawers"). | P1 |
| F-AD-5 | Built-in adapters: a fake game for tests, Valheim, Palworld. Terraria later. | P0 (fake, Valheim), P1 (Palworld) |
| F-AD-6 | Optional hooks (pre-start, post-install) as scripts run inside the instance's container, not on the host. | P2 |

### 7.5 Game integrations (phase 2)

| ID | Requirement | P |
|---|---|---|
| F-GI-1 | Provider registry: an adapter names its integration; Core offers what it supports. | P1 |
| F-GI-2 | Palworld REST API: players, announce, save, shutdown. | P1 |
| F-GI-3 | Valheim console events: player join/leave; admin list through `adminlist.txt`. | P1 |
| F-GI-4 | A2S query for player count on any Steam game. | P2 |

### 7.6 Mods (phase 2)

| ID | Requirement | P |
|---|---|---|
| F-MOD-1 | Thunderstore search, install, update check for BepInEx games; mod sets pinned per instance. | P1 |
| F-MOD-2 | r2modman share codes in and out. | P1 |
| F-MOD-3 | Edit mod config files with revisions and rollback. | P1 |
| F-MOD-4 | Steam Workshop provider. | P2 |

### 7.7 Notifications and Discord (phase 3)

| ID | Requirement | P |
|---|---|---|
| F-NOT-1 | Events go through a provider-neutral outbox (persisted, retries with jitter) to destinations. | P1 |
| F-NOT-2 | Discord webhook: event messages plus one live status message edited in place. | P1 |
| F-NOT-3 | Topics: server started/stopped/crashed/faulted, update available/done, player joined/left, mods sync failed, disk low. | P1 |
| F-NOT-4 | Message language per destination (en, vi). | P1 |
| F-NOT-5 | Discord bot: status and safe commands (start, restart) with roles mapped to permissions. | P2 |

### 7.8 Agents and automation (phase 3+)

| ID | Requirement | P |
|---|---|---|
| F-AG-1 | MCP server over HTTP inside Core, with scoped agent tokens, an audit of every call and redaction of secrets. | P1 |
| F-AG-2 | Operations agent: an OpenAI-compatible chat model with tools; read tools free, write tools need the Owner's approval. Lives in Discord and the panel. | P2 |
| F-AG-3 | Diagnostics bundle (logs, config, system info, redacted) for an agent or a bug report. | P2 |

### 7.9 Backups and schedules (phase 4)

| ID | Requirement | P |
|---|---|---|
| F-BK-1 | Backup of an instance's world/save paths (declared by the adapter) as a job; checksum stored and checked on restore. | P1 |
| F-BK-2 | Automatic backup before update, restore and delete. | P1 |
| F-BK-3 | Restore extracts to a temporary folder, then swaps; leaves a safety backup of what it replaced. | P1 |
| F-BK-4 | Schedules: backup, restart, update check, in a chosen time zone; retention and prune. | P1 |
| F-BK-5 | Core's own database backed up nightly. | P1 |
| F-BK-6 | Disk guard: below 5 GB or 10 % free, prune scheduled backups, then block backups/installs/updates and alert. | P1 |

### 7.10 Install and update of the product itself

| ID | Requirement | P |
|---|---|---|
| F-OPS-1 | Install: one `compose.yaml` and a short README; data in one host folder (or named volumes). | P0 |
| F-OPS-2 | Update: `docker compose pull && docker compose up -d`; game servers keep running. | P0 |
| F-OPS-3 | Panel shows when a newer release exists; one-click update. | P2 |
| F-OPS-4 | Releases: versioned images in a container registry, with provenance attestations. | P0 |

## 8. Non-functional requirements

| ID | Requirement |
|---|---|
| NF-1 | Core idles under 200 MB RAM **[Unverified target]**; the panel loads under 2 s on the VPN. |
| NF-2 | Phone-friendly: status, restart, console tail and backup work on a phone screen. |
| NF-3 | Panel in English and Vietnamese; every string translated. |
| NF-4 | Destructive actions have a safety net (backup first, typed confirmation for purge). |
| NF-5 | Secrets never in logs, API responses (except to the Owner on request), or agent output. |
| NF-6 | The whole stack runs on a developer's Linux machine with a fake game, without real game downloads. |
| NF-7 | Accessible panel (keyboard, labels, contrast). |

## 9. Technical direction (*Proposed*, confirm in the new repository's first ADRs)

| Area | Proposal | Why |
|---|---|---|
| Runtime | Node.js 26 + TypeScript (strict) | Owner decision for Node; 26 is the current even release line **[Unverified: LTS status today]**. |
| Repo | pnpm workspaces: `apps/core`, `apps/panel`, `apps/cli`, `packages/contracts`, `adapters/` | One language end to end; shared zod schemas. |
| API | Fastify 5 + zod type provider + `@fastify/swagger` (OpenAPI 3.1) | Mature long-running server; OpenAPI keeps the CLI, MCP and third parties typed. Alternative: Hono + `@hono/zod-openapi`. |
| Realtime | Server-Sent Events; console input over REST | Simpler than WebSockets, reconnects by itself. |
| Database | SQLite with Drizzle ORM | One file, no extra container. Driver (`better-sqlite3` vs `node:sqlite`, which is release-candidate on Node 26) chosen in spike S2. |
| Process isolation | One container per instance, via the Docker Engine API (`dockerode`) | The Docker daemon replaces v1's Runner, job object, run-as user and ACLs: containers outlive Core, have limits and a non-root user. |
| Game image | One shared base image with SteamCMD; game files on the instance's volume | Updating a game does not rebuild an image. |
| Panel | React + Vite + Mantine + TanStack Router/Query, client generated from OpenAPI | Same stack as v1's panel; its UX rules (v1 docs/07, docs/11) and screens are a reference. |
| Discord | discord.js | |
| MCP | `@modelcontextprotocol/sdk` (TypeScript), streamable HTTP in Core | No separate bridge process. |
| Tests | Vitest; a fake-game image for integration tests; Playwright for the panel | |

Package versions seen on npm on 2026-12-07 (for reference, not pins): fastify 5.12.8, @fastify/swagger 9.9.5,
fastify-type-provider-zod 7.0.0, drizzle-orm 0.45.4, better-sqlite3 13.2.0, discord.js 14.28.1,
@modelcontextprotocol/sdk 1.32.2.

**Security trade-off to accept explicitly:** Core mounts the Docker socket, which is root-equivalent on the host. Fine on
a private VPN host; a socket proxy that allows only the needed API calls is the cheaper hardening step.

## 10. Lessons carried from GameWarden v1

Facts learned the hard way, worth keeping (sources are v1 ADRs and docs):

1. **Desired state + one serialized queue per instance** removed a whole class of race bugs between user actions,
   schedules, exit events and jobs (v1 OQ-25, docs/02 §5).
2. **SteamCMD can get stuck on a broken app manifest** (error `0x6`); the fix was to repair the manifest and retry
   (v1 ADR-0025). Build the retry and repair in from day one.
3. **Valheim:** `-public 1` was needed for VPN friends to join in practice (v1 OQ-38); lower `-saveinterval` to limit
   loss on power-off (v1 OQ-32); 1.0 may save a world as a folder rather than `.db` + `.fwl` (v1 OQ-37, open).
4. **Palworld:** settings live in a UE struct INI (`OptionSettings=(...)`), so it needs its own renderer; its REST API
   gives players and a clean shutdown (v1 docs/14).
5. **Notifications** need a persisted outbox: v1's in-memory queue dropped events silently at 2,000 (v1 docs/18).
6. **Agents** worked well with read tools open and write tools behind an approval, all audited (v1 ADR-0030).
7. **Docs that later sessions read as the spec** must say "built" only for built behaviour; keep a "Not built yet" list.
8. **Panel:** follow Mantine and TanStack patterns; generate the API client, never hand-edit it; every string in en + vi.

## 11. Phases

| Phase | Scope | Exit |
|---|---|---|
| **S** — Spikes | S1 Valheim + Palworld Linux servers in a container via SteamCMD, graceful stop by signal; S2 SQLite driver on Node 26; S3 attach/stdin/log streaming with dockerode; S4 host-shutdown behaviour (containers stopped gracefully by Docker on reboot) | Each spike writes its result in an ADR |
| **1 — MVP** | 7.1 (F-ACC-1..4), 7.2, 7.3 (P0), 7.4 (P0), 7.10 (P0) | Acceptance 1–4 in §7.2 pass on the real host |
| **2 — Games** | Settings files, Palworld, help, game integrations, mods, metrics, system log | Palworld with settings form; a modded Valheim |
| **3 — Discord & agents** | 7.7, 7.8 (P1) | Crash → Discord message; an MCP client can read status |
| **4 — Backups** | 7.9 | Restore yesterday's backup end to end with a safety backup |
| **5 — Friends** | F-ACC-5, Discord bot commands, sharing | An Operator can restart but not change settings |

## 12. Success metrics

- Time from a clean host to a joinable Valheim server: under 15 minutes, panel only **[target]**.
- Unattended recovery: 100 % of `running` instances back after a host reboot in the phase 1 walk-through.
- Platform code: no game-specific code in Core; a new L1 game is an adapter only.

## 13. Open questions

| ID | Question | Proposal |
|---|---|---|
| OQ-1 | Friends use Radmin VPN, which has no Linux client **[Unverified]**. How do they reach a Linux host? | Move everyone to Tailscale, or keep a Windows box as the Radmin gateway. Owner to choose. |
| OQ-2 | Host: a new Linux VM, the existing VM rebuilt, or Docker Desktop/WSL2 on Windows? | A Linux VM; WSL2 networking with a VPN is a risk. |
| OQ-3 | Product name and repository (public like v1, MIT?) | Owner to choose. |
| OQ-4 | HTTPS through Tailscale certificates instead of HTTP-only? | Decide after the MVP. |
| OQ-5 | Per-instance container image, or one generic SteamCMD image for every game? | Generic image first; an adapter may name its own image. |
| OQ-6 | Panel: start from v1's panel code or a clean scaffold that reuses its patterns? | Clean scaffold, copy components that fit. |

## Appendix — where to read more in GameWarden v1

`docs/01` vision · `docs/03` domain model and state machine · `docs/04` adapter spec · `docs/07` UX flows ·
`docs/13` mods · `docs/14` Palworld · `docs/17` Valheim console · `docs/18` Discord · `docs/20` operations agent ·
`adapters/valheim`, `adapters/palworld` (settings schemas, 116 Palworld settings) · `decisions/` (32 ADRs).
