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
| 5 | Constraints and assumptions | | undecided | Q-001, Q-002 |
| 6 | Concepts | upgrade: terms into the glossary; instance states to P2 | upgrade | [glossary](../../product/glossary.md) draft |
| 7.1 | Setup and access | | undecided | Q-004, ADR-0003 |
| 7.2 | Server lifecycle | | undecided | |
| 7.3 | Visibility | | undecided | |
| 7.4 | Adapters and settings | | undecided | Q-005 |
| 7.5 | Game integrations | | undecided | |
| 7.6 | Mods | | undecided | |
| 7.7 | Notifications and Discord | | undecided | |
| 7.8 | Agents and automation | | undecided | |
| 7.9 | Backups and schedules | | undecided | Q-007 |
| 7.10 | Install and update of the product | | undecided | |
| 8 | Non-functional requirements | | undecided | |
| 9 | Technical direction | moved to P2 | undecided | Stack ADRs belong to P2 |
| 10 | Lessons from v1 | | undecided | Game facts go to `product/games/` |
| 11 | Phases | | undecided | Becomes the roadmap in P3 |
| 12 | Success metrics | | undecided | |
| 13 | Open questions | moved to `questions.md` | keep | Q-001–Q-006 |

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
| 01 | Vision and scope | | undecided | |
| 02 | Architecture | | undecided | |
| 03 | Domain model | | undecided | |
| 04 | Adapter specification | | undecided | |
| 05 | API | | undecided | |
| 06 | Security and access | | undecided | |
| 07 | UX and user flows | | undecided | |
| 08 | Operations | | undecided | |
| 09 | Open questions | | undecided | |
| 10 | Build, test, release, update | | undecided | |
| 11 | Web panel | | undecided | |
| 12 | Explanations (help drawers) | | undecided | |
| 13 | Mods | | undecided | |
| 14 | Palworld | | undecided | |
| 15 | Agents | | undecided | |
| 16 | Game integrations | | undecided | |
| 17 | Valheim console integration | | undecided | |
| 18 | Notifications and Discord | | undecided | |
| 19 | System log | | undecided | |
| 20 | Operations agent | | undecided | |

## Order [A]

Proposed: problem, vision and users first (PRD §1–4), because every later verdict depends on them; then the MVP cut
(PRD §7 tiers, §11); then area by area, harvesting the matching v1 docs as each area is written. Q-001 and Q-002 are
asked early because they constrain the host.
