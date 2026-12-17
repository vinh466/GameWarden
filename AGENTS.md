# AGENTS.md

Entry point for every contributor, human or agent. Tool folders (`.claude/`, `.opencode/`) only point here.

## What this is

GameWarden runs Steam dedicated game servers (Valheim, Palworld, later others) on one Linux host with Docker, for a
small group of friends on a VPN. This repository is its rebuild on full-stack Node.js / TypeScript (owner,
2026-12-07). The idea is described, roughly, in [archive/v1/PRD.md](archive/v1/PRD.md); it is an input, not the spec.
v1 (C# / .NET on Windows) lives at `vinh466/GameWarden_V1`.

**Current phase:** see [docs/plans/roadmap.md](docs/plans/roadmap.md). Do not infer status from anywhere else.

## Read order

1. This file.
2. [ADR-0001](docs/decisions/0001-knowledge-system.md): how knowledge is organised. Its rules bind every change.
3. [docs/plans/roadmap.md](docs/plans/roadmap.md), then the plan of the active phase.
4. [docs/questions.md](docs/questions.md): what is still open. Never resolve an open question silently.
5. [docs/guides/working-with-agents.md](docs/guides/working-with-agents.md): how work is done.
6. Implementing a build packet? [docs/guides/implementing.md](docs/guides/implementing.md), then the packet file; it
   lists what else to read. Orchestrating workers? [docs/guides/orchestrating.md](docs/guides/orchestrating.md).
7. Only then the product, games, architecture and decision docs your task touches.

## Where knowledge goes

| Kind | Home | Changes |
| --- | --- | --- |
| Vision, goals, non-goals, personas | `docs/product/vision.md` | Only through an ADR |
| Vocabulary | `docs/product/glossary.md` | Living |
| Requirements (`REQ-<AREA>-NNN`, tier) | `docs/product/requirements/<area>.md` | Living, target state |
| Game server facts (`GF-<GAME>-NNN`) and support | `docs/product/games/<game-id>.md` | Living, re-verified when the game updates |
| System design, contracts, data model | `docs/architecture/` | Living, mirrors the code |
| Decisions (`ADR-NNNN`) | `docs/decisions/` | Immutable once accepted; superseded, never edited |
| Research notes and spikes | `docs/research/` | Closed with a conclusion, then frozen |
| Status, order, milestones, logs | `docs/plans/` | The only place for status |
| Open questions (`Q-NNN`) | `docs/questions.md` | Resolved by a link to where the answer lives |
| Lessons learned | `docs/lessons.md` | Append-only |
| How to work | `docs/guides/` | Living |
| Host runbooks, incidents | `docs/ops/` | Once something runs |
| Templates | `docs/templates/` | Copy, do not link |
| Raw ideas, owner notes | `inbox/` | Triaged and emptied each planning session |
| v1 material | `archive/v1/` | Read-only; cite as `PRD §N`, `v1-ADR-NNNN` or `v1 docs/NN` |

## Rules

- One fact, one home: link, never copy.
- Specs carry no status. Tiers (`MVP`, `NEXT`, `LATER`, `IDEA`) are priorities, not progress.
- Mark facts (with a source), assumptions (`[A]`) and decisions (who, when). Owner quotes stay in Vietnamese,
  word for word.
- An owner decision made in chat is written down in the same change that acts on it.
- An ADR is needed for anything expensive to reverse; see ADR-0001 for the threshold.
- A game fact names the build or date it was checked against; an unchecked one is `[A]`.
- English for docs, code and commits; English and Vietnamese for user-facing copy.
- Every PR has a `Docs:` line.
- Run `node scripts/check-docs.ts` before every commit (Node ≥ 23.6). `--fix` regenerates the ADR index. Never edit
  generated files by hand; never weaken a check to make it pass.
