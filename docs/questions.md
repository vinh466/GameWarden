# Open questions

One entry per question. An agent may add a question and propose options; only the owner resolves one. A resolved
question keeps its entry and links to where the answer now lives (an ADR, a requirement or a plan log).

Format: `### Q-NNN: title`, then **Status** (`open` | `resolved`), **Raised** (date, by whom, source), the question,
options if any, and **Resolution**.

Q-001 to Q-006 come from PRD §13 (OQ-1 to OQ-6) and Q-007 from PRD §10.3 ([archive](../archive/v1/PRD.md)), raised by
the extraction on 2026-12-07. The PRD's proposals are kept as options; none is decided.

### Q-001: How do friends reach a Linux host?

- **Status:** resolved
- **Raised:** 2026-12-07, extraction, PRD §13 OQ-1.
- Friends mostly use Radmin VPN, which may have no Linux client `[A]`; the host runs Tailscale (v1 docs/01).
- Options: move everyone to Tailscale; keep a Windows box as the Radmin gateway.
- **Resolution:** 2026-12-07, owner: out of scope. Core and game servers bind to an IP address the operator configures;
  the operator handles the network to the players. See the [P1 log](plans/p1-product-reframe/log.md).

### Q-002: Which host?

- **Status:** resolved
- **Raised:** 2026-12-07, extraction, PRD §13 OQ-2.
- A new Linux VM, the existing VM rebuilt, or Docker Desktop / WSL2 on Windows? The PRD proposes a Linux VM, since
  WSL2 networking with a VPN is a risk `[A]`. The distribution is not chosen.
- **Resolution:** 2026-12-07, owner: Ubuntu Linux; trials may run on the owner's development machine (Ubuntu 26.04 LTS).
  See the [P1 log](plans/p1-product-reframe/log.md).

### Q-003: Product name and licence

- **Status:** open
- **Raised:** 2026-12-07, extraction, PRD §13 OQ-3.
- Settled: the repository is `vinh466/GameWarden` and public (owner, 2026-12-07; see ADR-0001 and the
  [P0 log](plans/p0-knowledge-base/log.md)). Still open: the product name (the PRD's working name is "Warden") and
  the licence (v1 was public, MIT).
- Licence settled: MIT (owner, 2026-12-07: "xài MIT đi"; P1 log). The product name stays open; "GameWarden" is used
  until then. Not an MVP blocker.

### Q-004: HTTPS inside the VPN?

- **Status:** resolved
- **Raised:** 2026-12-07, extraction, PRD §13 OQ-4.
- v1 served the panel over HTTP inside the VPN (v1-ADR-0005). Use Tailscale certificates for HTTPS? The PRD proposes
  deciding after the MVP.
- **Resolution:** 2026-12-07, agent, under the owner's delegation (P1 log): no TLS of its own in the MVP, since the
  panel is LAN or VPN only (ADR-0003). HTTPS comes with the hardening for a public address, REQ-ACC-006 (`LATER`).

### Q-005: One generic game image or one per game?

- **Status:** resolved
- **Raised:** 2026-12-07, extraction, PRD §13 OQ-5.
- The PRD proposes one shared SteamCMD base image first, with game files on the instance's volume, and lets an
  adapter name its own image.
- Owner input (2026-12-07, P1 log): GameWarden may write its own images or use popular community images and manage
  them. Options now: (a) one shared SteamCMD base image of our own; (b) one image of our own per game; (c) popular
  community images per game, managed by GameWarden; (d) a mix, with the adapter naming its image. Needs a research
  note in P2 (licence, update cadence, graceful stop, config by env or file, for each candidate image).
- **Resolution:** 2026-12-07, owner: one image of our own per game, maintained as a product and usable on its own;
  existing images are studied, not run. See [ADR-0005](decisions/0005-own-game-images.md).

### Q-006: Panel from v1 code or a clean scaffold?

- **Status:** resolved
- **Raised:** 2026-12-07, extraction, PRD §13 OQ-6.
- v1's panel is 34,066 lines of TypeScript (inventory §1). The PRD proposes a clean scaffold that copies components
  that fit.
- **Resolution:** 2026-12-07, owner: a clean scaffold, with v1's panel design as a reference. See the [P1
  log](plans/p1-product-reframe/log.md).

### Q-007: Valheim 1.0 save layout

- **Status:** resolved
- **Raised:** 2026-12-07, extraction, PRD §10.3 (v1 OQ-37, open in v1).
- Valheim 1.0 may save a world as a folder rather than `.db` + `.fwl`. Backups and restore (PRD §7.9) depend on it.
  Settled by a spike on a real server, then recorded as a `GF-VALHEIM-` fact.
- Lead (2026-12-07): a third-party image README describes 1.0 worlds as a folder inside `worlds_local/`
  ([S5 note](research/2026-12-07-s5-existing-images.md), fact 10). Still open until spike S1.
- **Resolution:** 2026-12-07, agent, from spike S1 on build 27032955: a world is a folder,
  `<savedir>/worlds_local/<world>/`, with one numbered save set. See
  [GF-VALHEIM-006](product/games/valheim.md#gf-valheim-006-saves-under--savedir) and the
  [S1 note](research/2026-12-07-s1-game-images.md), fact 11.

### Q-008: Persona names

- **Status:** resolved
- **Raised:** 2026-12-07, agent, P1 triage of PRD §4.
- PRD §4 calls the person who runs the host "Owner" and a friend who may restart servers "Friend-Operator". The owner
  now calls the person who runs the host "người vận hành" (operator) (P1 log, Q-001). One word must not mean both.
- Options: (a) host person = **Operator**, the friend roles become Admin / Moderator / Player; (b) keep **Owner** for
  the host person and Owner / Admin / Operator / Player as roles, as in PRD §7.1 F-ACC-5. The agent proposes (b):
  fewer renames, and "Operator" stays a friend role.
- **Resolution:** 2026-12-07, owner: option (a). The host person is Operator; friend roles are Admin / Moderator /
  Player; the MVP has only Operator. See [ADR-0003](decisions/0003-mvp-access-model.md).

### Q-009: Must the panel be safe on a public address?

- **Status:** resolved
- **Raised:** 2026-12-07, agent, P1 triage of PRD §3 and §7.1.
- Since Q-001, Core binds to an address the operator chooses, which may be public. PRD §3 assumed the panel is
  reachable over the VPN only, and PRD §7.1 F-ACC-3 allows only loopback, the Docker network and VPN ranges. Core also
  holds the Docker socket, which is root-equivalent on the host (PRD §9).
- Options: (a) the panel is LAN/VPN-only by design: bind to loopback by default, keep an allow-list of address ranges,
  and document that a public address is unsupported; (b) the panel is safe on a public address in the MVP: TLS,
  stronger login protection, and the Docker socket behind a proxy, all MVP work. The agent proposes (a) for the MVP,
  with (b) as a `LATER` requirement.
- **Resolution:** 2026-12-07, owner: option (a). LAN or VPN only; a public address is unsupported in the MVP. See
  [ADR-0003](decisions/0003-mvp-access-model.md).

### Q-010: May a published image contain SteamCMD?

- **Status:** resolved
- **Raised:** 2026-12-07, agent, spike S1.
- The S1 Valheim image downloads SteamCMD at build time, so publishing the image (REQ-IMG-001) would redistribute
  Valve's SteamCMD. Whether Valve's terms allow that was not checked. Popular images do it
  (`cm2network/steamcmd`, `steamcmd/steamcmd`; [S5 note](research/2026-12-07-s5-existing-images.md)) `[A]` that
  Valve tolerates it.
- Options: (a) keep SteamCMD in the image, as popular images do; (b) ship only a bootstrap that downloads SteamCMD from
  Valve on first start into the server-files volume, so the published image holds no Valve software; (c) read Valve's
  terms first, then choose.
- **Resolution:** 2026-12-07, agent, under the owner's delegation (P2 log): option (b), done before the first
  publish. It removes the question at the cost of a few seconds on the first start, and the start already needs
  Valve's servers for `app_update`. Reversible: going back to (a) needs a reading of Valve's terms.

### Q-011: Which machine is the game host, and when is a real reboot tested?

- **Status:** resolved
- **Raised:** 2026-12-07, agent, spike S4.
- REQ-LC-009 (MVP) needs games saved at host shutdown and back after boot. S4 proved Docker's part in a simulation;
  systemd's part needs one real reboot of the game host ([S4 note](research/2026-12-07-s4-host-shutdown.md),
  recommendation 6). The game host also needs `live-restore` off, or a host shutdown does not stop games through
  Docker (S4 note, facts 8 to 10). The owner's dev machine has `"live-restore": true` today, and other stacks run on it.
- Options: (a) the MVP's game host is a separate Ubuntu machine or VM, set up from the operator settings in the S4
  note and rebooted on purpose before the MVP release; (b) the dev machine is also the game host, which means turning
  `live-restore` off there (it then stops every stack on a Docker upgrade) and rebooting it once; (c) accept REQ-LC-009
  as checked by the simulation only.
- The agent proposes (a). Not blocking now: it is needed before the MVP release, not for P2 or P3. Needs the owner,
  since it touches the owner's machines.
- **Resolution:** 2026-12-15, owner: option (a), a separate Ubuntu machine ("host là máy riêng ubuntu nhé"). It takes
  the operator settings in the S4 note (`live-restore` off); the real reboot test stays before the MVP release. See
  the [P2 log](plans/p2-architecture/log.md).
