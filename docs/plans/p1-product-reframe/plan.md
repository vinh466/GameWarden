# P1 — Product reframe

## Goal

Turn the rough PRD into the rebuild's product spec: what GameWarden is, for whom, which requirements come first, and
what we know about each game's server. The owner decides every keep, cut and upgrade; agents prepare options.

## Outputs

- `docs/product/vision.md` (through an ADR, since it is the vision).
- `docs/product/glossary.md`.
- `docs/product/requirements/<area>.md` with `REQ-<AREA>-NNN` IDs and tiers.
- `docs/product/games/valheim.md` and `palworld.md` with `GF-` facts harvested from v1, each marked with its source
  and the date or build it was last checked.
- Every open question resolved or deliberately left open in [questions.md](../../questions.md).

## Triage of the PRD

One row per section of [the PRD](../../../archive/v1/PRD.md). Verdicts: `keep`, `cut`, `upgrade`, `later`,
`undecided`. A verdict needs the owner's word; agents may fill the "Proposal" column. Since 2026-12-07 the agent
may set a verdict itself where a good assumption exists, marked "agent" in Notes; see the delegation in the P1 log.

| PRD § | Section | Proposal | Verdict | Notes |
| --- | --- | --- | --- | --- |
| 1 | Problem | upgrade: keep the pains; drop the VPN framing | upgrade | See proposals below |
| 2 | Vision | upgrade: keep the core sentence; reword for Q-001 | upgrade | Through an ADR; see below |
| 3 | Goals and non-goals | upgrade: keep G1–G8; rewrite two non-goals | upgrade | ADR-0003; see below |
| 4 | Users | keep, with personas renamed | keep | ADR-0003; see below |
| 5 | Constraints and assumptions | upgrade: host and network settled; game facts to game files | upgrade | agent; Q-001, Q-002; [games](../../product/games/valheim.md) |
| 6 | Concepts | upgrade: terms into the glossary; instance states to P2 | upgrade | [glossary](../../product/glossary.md) draft |
| 7.1 | Setup and access | upgrade: Operator only, LAN/VPN, tokens NEXT | upgrade | agent; [access](../../product/requirements/access.md), ADR-0003 |
| 7.2 | Server lifecycle | upgrade: add images | upgrade | agent; [lifecycle](../../product/requirements/lifecycle.md), Q-005 |
| 7.3 | Visibility | keep | keep | agent; [visibility](../../product/requirements/visibility.md) |
| 7.4 | Adapters and settings | keep; Palworld NEXT | keep | agent; [adapters](../../product/requirements/adapters.md) |
| 7.5 | Game integrations | later: NEXT tier | later | agent; [integrations](../../product/requirements/integrations.md) |
| 7.6 | Mods | later: NEXT tier | later | agent; [mods](../../product/requirements/mods.md) |
| 7.7 | Notifications and Discord | later: NEXT tier | later | agent; [notifications](../../product/requirements/notifications.md) |
| 7.8 | Agents and automation | later: LATER and IDEA tiers | later | agent; [agents](../../product/requirements/agents.md) |
| 7.9 | Backups and schedules | later: NEXT tier | later | agent; [backups](../../product/requirements/backups.md), Q-007 |
| 7.10 | Install and update of the product | keep; provenance NEXT | keep | agent; [operations](../../product/requirements/operations.md) |
| 8 | Non-functional requirements | keep | keep | agent; [quality](../../product/requirements/quality.md) |
| 9 | Technical direction | moved to P2 | upgrade | agent; database decided by ADR-0002; the rest are P2 proposals |
| 10 | Lessons from v1 | upgrade: test strategy, versioning, walk-throughs; installer cut | upgrade | guides/ (P2) |
| 11 | Phases | keep: interaction rules, screens, style as reference | keep | [visibility](../../product/requirements/visibility.md), Q-006 |
| 12 | Success metrics | later: help drawer | later | [adapters](../../product/requirements/adapters.md) |
| 13 | Open questions | later: mod sync rules | later | [mods](../../product/requirements/mods.md), [valheim](../../product/games/valheim.md) |

### Proposals for PRD §1–4

Agent proposals (2026-12-07), all accepted by the owner on 2026-12-07 (P1 log). They are written into
`docs/product/` next.

- **§1 Problem: upgrade.** Keep the pains: SteamCMD by hand, per-game config files, a console window left open,
  copying save folders by hand, nothing recorded, a crash at night waits until someone notices. Drop "friends who
  reach them over a VPN": since [Q-001](../../questions.md#q-001-how-do-friends-reach-a-linux-host) the network is
  the operator's job. The v1 line counts and Win32 cost stay in [ADR-0001](../../decisions/0001-knowledge-system.md)
  and the archive; the problem statement does not need them.
- **§2 Vision: upgrade.** Keep the sentence nearly as is: "A small, reliable warden that lives on one Linux host,
  keeps each game server in the state you asked for, and lets you (and later your friends) run them from a browser or
  Discord. Supporting a new game means writing an adapter, not changing the platform." Change "adapter file" to
  "adapter", since the adapter format is a P2 contract. `vision.md` is written through an ADR (ADR-0001).
- **§3 Goals: upgrade.**
  - G1–G5 and G8: keep as written.
  - G6 (roles for friends): keep, as a `LATER` goal.
  - G7 (Core under 200 MB RAM): keep as a target `[A]`, measured in P2, not a fact.
- **§3 Non-goals: upgrade.**
  - Keep: Windows host; v1 data migration; several hosts; multi-tenant hosting; in-browser file manager; Steam
    Guard logins.
  - Replace "public internet exposure of the panel; reachable over the VPN only" with "GameWarden does not manage
    network reachability (VPN, port forwarding, DNS, TLS termination); it binds to the addresses the operator
    configures"; the panel is for a LAN or VPN and a public address is unsupported in the MVP
    ([ADR-0003](../../decisions/0003-mvp-access-model.md)).
- **§4 Users: keep, renamed** per [ADR-0003](../../decisions/0003-mvp-access-model.md): Operator (runs the host,
  MVP), then the friend roles Admin, Moderator (was Friend-Operator) and Player (`LATER`).

## Harvest of v1 docs

v1 docs at `vinh466/GameWarden_V1@f670ec4`. Each row: what is worth carrying, and where it goes. Nothing is copied in
bulk (ADR-0001). The 32 v1 ADRs are read through the docs that cite them; one is cited on its own only when a new
decision supersedes or reuses it.

| v1 doc | Topic | Proposal | Verdict | New home |
| --- | --- | --- | --- | --- |
| 01 | Vision and scope | upgrade | upgrade | [vision](../../product/vision.md) |
| 02 | Architecture | upgrade: desired state and graceful stop; Runner replaced by Docker | upgrade | architecture/ (P2) |
| 03 | Domain model | keep: states, back-off, jobs | keep | [lifecycle](../../product/requirements/lifecycle.md), [harvest](../../research/2026-12-07-v1-harvest.md) |
| 04 | Adapter specification | upgrade: support levels, manifest, settings; Linux paths | upgrade | [adapters](../../product/requirements/adapters.md); contract in P2 |
| 05 | API | upgrade: error codes; SignalR replaced | upgrade | architecture/ (P2) |
| 06 | Security and access | upgrade: roles later; network parts cut | upgrade | [access](../../product/requirements/access.md) |
| 07 | UX and user flows | keep: principles, dashboard, wizard, flows; installer cut | keep | [visibility](../../product/requirements/visibility.md), [harvest](../../research/2026-12-07-v1-harvest.md) |
| 08 | Operations | upgrade: backup and log retention; Windows ops cut | upgrade | [backups](../../product/requirements/backups.md), [operations](../../product/requirements/operations.md) |
| 09 | Open questions | cut: re-raised only where still open | cut | [questions](../../questions.md) |
| 10 | Build, test, release, update | upgrade: test placement, fake game, CI hardening, forward-only versions, signed checksums; Windows installer cut | upgrade | agent; [operations](../../product/requirements/operations.md), [quality](../../product/requirements/quality.md); test and release guides (P2) |
| 11 | Web panel | upgrade: functions, interaction and working rules; SignalR, ASP.NET and Mantine layout cut | upgrade | agent; [visibility](../../product/requirements/visibility.md), [quality](../../product/requirements/quality.md); generated client and bundle budget to P2 |
| 12 | Explanations (help drawers) | later: topic model with dated sources, per-adapter help file | later | agent; [adapters](../../product/requirements/adapters.md) REQ-AD-005 (`NEXT`) |
| 13 | Mods | later: sources, loaders, immutable mod sets, sync job; `winhttp.dll` launch cut, Linux Doorstop launch unchecked `[A]` | later | agent; [mods](../../product/requirements/mods.md), [valheim](../../product/games/valheim.md) GF-VALHEIM-013 |
| 14 | Palworld | keep: Palworld facts | keep | [palworld](../../product/games/palworld.md) |
| 15 | Agents | later: tokens, redaction, audit | later | [agents](../../product/requirements/agents.md) |
| 16 | Game integrations | later: provider contract | later | [integrations](../../product/requirements/integrations.md) |
| 17 | Valheim console integration | later: Valheim console events | later | [valheim](../../product/games/valheim.md) |
| 18 | Notifications and Discord | later: event contract, topics, outbox | later | [notifications](../../product/requirements/notifications.md) |
| 19 | System log | later: system log retention | later | [visibility](../../product/requirements/visibility.md) |
| 20 | Operations agent | later: tool tiers, autonomy | later | [agents](../../product/requirements/agents.md) |

## Order [A]

Proposed: problem, vision and users first (PRD §1–4), because every later verdict depends on them; then the MVP cut
(PRD §7 tiers, §11); then area by area, harvesting the matching v1 docs as each area is written. Q-001 and Q-002 are
asked early because they constrain the host.

## P2 inputs

Set by the agent on 2026-12-07 from PRD §9 and §11; P2 plans them.

- Spike S1: build the first GameWarden images (fake game, Valheim, then Palworld) and run them; check every `GF-` fact, the graceful stop by signal or
  REST, and the Valheim 1.0 save layout (Q-007).
- Spike S2: the SQLite driver under Kysely (ADR-0002).
- Spike S3: attach, console output and stdin with the Docker Engine API.
- Spike S4: host shutdown and boot: containers stopped gracefully and brought back.
- Research note S5: survey of existing Valheim and Palworld images to learn from: licence, SteamCMD handling, graceful
  stop, config, update cadence (ADR-0005).
- Stack ADRs: runtime and Node version, monorepo, API framework, realtime, Docker integration, panel.

