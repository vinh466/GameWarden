---
id: ADR-0001
title: Knowledge system for the GameWarden rebuild
status: accepted
date: 2026-12-07
deciders: owner
supersedes: none
sources:
  - archive/v1/PRD.md
  - archive/v1/v1-codebase-inventory.md
  - https://github.com/vinh466/toheplay/blob/main/docs/decisions/0001-knowledge-system.md
---

# ADR-0001: Knowledge system for the GameWarden rebuild

## Context

- GameWarden is re-planned from scratch in this repository (`vinh466/GameWarden`) on full-stack Node.js / TypeScript,
  for a Linux host with Docker (owner, 2026-12-07; the stack and host are also in the PRD header).
- The input is a rough PRD (`archive/v1/PRD.md`, extracted 2026-12-07 from v1 at `vinh466/GameWarden_V1@f670ec4`) and
  a v1 codebase inventory (`archive/v1/v1-codebase-inventory.md`, same commit). The PRD is an idea, not a final spec:
  "chỉ là 1 ý tưởng thô chưa phải là cuối" ("only a rough idea, not the final one") (owner, 2026-12-07).
- Planning will be long, and the knowledge base is a core design of the product's life cycle (owner, 2026-12-07).
  The product is personal and long-lived, built mainly by AI agents with the owner deciding.
- The sister product Tò He settled its knowledge system first (toheplay ADR-0001, accepted 2026-12-07). The owner asked
  to follow it: "đợi repo toheplay quyết được phong cách knowledge base r ta học theo" ("wait until the toheplay repo
  settles its knowledge-base style, then we follow it") (owner, 2026-12-07).
- v1 is large: 20 spec docs, 32 ADRs, 4 spikes, 11 Excalidraw diagrams, 3 adapters (source: `ls` of a
  local v1 checkout at `f670ec4`, 2026-12-07).
- Failures and lessons from v1 (source: PRD §10, v1 `CLAUDE.md` at `f670ec4`):
  1. **Status in specs.** Docs that later sessions read as the spec said "built" for designed-only behaviour; v1 added
     "Not built yet" lists at the top of docs to compensate (PRD §10.7).
  2. **Who decided.** v1 had to add "the Owner asked for it on YYYY-MM-DD" vs. "decided by the agent" to ADRs.
  3. **ADR number clashes** between parallel sessions; v1 added a CI check.
  4. **Game facts scattered and ageing.** SteamCMD error `0x6`, Valheim `-public 1`, the Palworld UE struct INI and the
     Valheim 1.0 save layout lived across ADRs, open questions and specs (PRD §10.2–10.4), and go stale when a game
     updates.
  5. **Generated contracts worked.** The panel's API client was generated from OpenAPI and CI failed on a stale copy
     (inventory §2).

## Decision

Follow toheplay ADR-0001: same principles, layout, document rules, knowledge flow, phases and checks. Additions for
GameWarden are marked **(GW)**; they were proposed by the agent on 2026-12-07 and can be reversed by the owner.

### Principles

1. **One fact, one home.** Every kind of knowledge has exactly one canonical place. Other places link to it and never
   copy it.
2. **Split by rate of change.** *Why* (decisions) is immutable. *What* (product) and *How* (architecture) are living
   and describe the target. *Now* (status, plans) is volatile. *Learned* (research, lessons) is append-only.
   **(GW)** *External* (facts about a game's dedicated server) changes when the game updates, so it carries a
   watermark.
3. **Status lives only in plans.** Specs never carry status. A spec says what is true of the product; the roadmap says
   how far along it is. This replaces v1's "Not built yet" lists.
4. **Facts, assumptions, decisions are marked.** A fact names its source. An assumption is tagged `[A]`. A decision
   names who made it (owner or agent) and when. An owner quote is kept word for word (Vietnamese) with an English
   gloss.
5. **Traceable IDs.** Requirements, decisions, questions and game facts have stable IDs, so a requirement can be
   followed to its ADR, its plan and its tests.
6. **The repo is the source of truth; tools are adapters.** Rules live in `docs/` and `AGENTS.md`; gates live in CI.
   `CLAUDE.md`, `.claude/` and similar only point at them.
7. **(GW) Contracts are code.** Once the stack exists (P2), the adapter manifest schema, the REST API (OpenAPI) and
   event types are generated from one source in code. `docs/architecture/contracts/` explains them and links to the
   generated files; it never restates fields. Generated files are never edited by hand, and CI fails when they are
   stale.
8. **Checked, not trusted.** CI checks front-matter, links, IDs and indexes, so drift fails a build instead of
   waiting for an audit.
9. **English** for docs, code and commits; English and Vietnamese for user-facing copy (panel, Discord); owner quotes
   in Vietnamese.

### Layout

```text
AGENTS.md                    Entry point: the map below, the working rules, the read order
docs/
  product/                   WHAT and WHY, for the owner and friends. Living, target state, no status.
    vision.md                Vision, goals, non-goals, personas. A change needs an ADR.
    glossary.md              One vocabulary. Code and docs use these terms.
    requirements/<area>.md   One file per area. Each requirement has an ID (REQ-<AREA>-NNN) and a tier.
    games/<game-id>.md       (GW) One file per game: what is true of its dedicated server (GF-<GAME>-NNN facts,
                             each with a source and the build it was verified against) and what we support.
  architecture/              HOW. Living, target state, mirrors the code.
    overview.md              System context, Core modules, trust boundaries (Docker socket), data root.
    contracts/               Adapter manifest, API, events: prose plus links to generated schemas.
    data-model.md            Entities and ownership.
  decisions/                 ADRs. Immutable once accepted; changed only by a superseding ADR.
    README.md                Generated index: id, title, status, supersedes.
  research/                  Notes (R2) and spikes (R3). Dated, sourced, closed with a conclusion.
  plans/                     NOW. The only place for status and order.
    roadmap.md               Phases, their state, and links to requirement IDs.
    <phase>/                 plan.md (scope, packets) + log.md (dated, append-only).
  questions.md               Open questions register: Q-NNN, status, resolution link.
  guides/                    How to work: setup, agent workflow, review, release.
  templates/                 Templates for ADRs, requirements, games, research notes, plans.
  ops/                       (GW) Runbooks for the host once something runs: install, update, VPN, reboot test,
                             restore. Incidents and postmortems.
  lessons.md                 Lessons learned, append-only, each linked to its evidence.
adapters/<game-id>/          (GW, from P2) Adapter data. Implements docs/product/games/<game-id>.md.
archive/v1/                  The PRD and the v1 inventory. Read-only; cited, never edited.
inbox/                       Raw ideas and owner notes, untriaged. Emptied at each planning session.
```

### Document rules

- **Front-matter** on every doc in `product/`, `architecture/`, `decisions/`, `research/`: `id`, `title`, `status`
  (`draft` | `proposed` | `accepted` | `superseded` | `closed`), `date`, `sources`. **(GW)** Docs in
  `product/games/` also carry `verified_against` (game build id or date of the last check).
- **Requirement tiers** replace the PRD's P0/P1/P2: `MVP`, `NEXT`, `LATER`, `IDEA`. A tier is a priority, not a
  status. Moving a requirement between tiers is a plan change and is logged in the roadmap.
- **ADR threshold:** anything expensive to reverse — stack, contract (adapter manifest, API, events), identity,
  security (auth, Docker socket, secrets), data schema, a new service or dependency, a change to `vision.md`, or a
  change to this ADR.
- **Owner decisions** made in chat are written down in the same change that acts on them: an ADR if it passes the
  threshold, otherwise a dated line in the relevant plan log or `questions.md`.
- **v1 references.** v1 ADRs are cited as `v1-ADR-NNNN`, v1 docs as `v1 docs/NN` (both at
  `vinh466/GameWarden_V1@f670ec4`), the PRD as `PRD §N`. v1 text is never copied in bulk; a fact taken from v1 is
  rewritten in its new home with the citation.
- **(GW) Game facts** are `### GF-<GAME>-NNN` headings in `product/games/<game-id>.md`, each with its source and how it
  was checked (a spike, a server log, patch notes). A fact not re-checked after a game update is treated as `[A]`.
- **Every PR** has a `Docs:` line naming the docs it changed, or `Docs: none` with a reason.

### Knowledge flow

```text
inbox / question ──► research or spike ──► ADR (if over threshold) ──► product / games / architecture spec
                                                                           │
lessons.md ◄── plan log ◄── code + tests ◄── packet ◄── plans/<phase> ◄────┘
```

### Planning phases for the rebuild

1. **P0 — Knowledge base.** This ADR, `AGENTS.md`, the skeleton, templates, the v1 archive, doc checks.
2. **P1 — Product reframe.** Triage every PRD section and every v1 spec doc (keep / cut / upgrade / later) in
   `plans/p1-product-reframe/`; PRD §13 open questions into `questions.md`; write `vision.md`, `glossary.md`,
   requirements with tiers, and `games/valheim.md`, `games/palworld.md` from v1 facts.
3. **P2 — Architecture and stack.** Spikes S1–S4 (PRD §11); ADRs for the stack (monorepo, API framework, database,
   realtime, Docker integration, panel); `architecture/overview.md`; the adapter contract v2.
4. **P3 — MVP plan.** Milestones in `roadmap.md`, each with its requirement IDs and packets.
5. **Build** follows `guides/working-with-agents.md`.

### Checks (added in P0, extended in P2)

- Link check; front-matter schema check (P0).
- ID check: every `ADR-`, `Q-`, `REQ-`, `GF-` reference resolves; no ID is defined twice (P0).
- `verified_against` on every game doc (P0).
- ADR index regenerated and compared in CI (P0).
- Markdown lint; generated contracts are fresh (P2).

## Consequences

- Positive: status cannot drift into specs; game facts have one home and show their age; contracts cannot drift from
  code; GameWarden and Tò He share habits, templates and the check script.
- Negative: more ceremony per change (IDs, front-matter, `Docs:` line, watermarks). Mitigated by templates and
  generated indexes.
- The check script is a copy of toheplay's with GameWarden additions. Merge them into a shared package only if both
  stay close after P2 `[A]`.
- Not decided here: the stack (P2), the product name (Q-003).

## Owner decisions (2026-12-07)

1. **Repository.** This repository is `vinh466/GameWarden`, started from scratch; the v1 repository was renamed by the
   owner (now `vinh466/GameWarden_V1`, checked with `gh repo list` on 2026-12-07).
2. **Follow toheplay.** Its accepted decisions apply here too `[A]`: product knowledge lives only in this repo, not in
   the personal Outline wiki; `docs/plans/` is the only source of status until the build starts, then GitHub Issues
   hold bugs only; ADR numbering restarts at 0001; `REQ-` IDs apply from P1.
