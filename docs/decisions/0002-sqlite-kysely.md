---
id: ADR-0002
title: SQLite with Kysely for Core's database
status: accepted
date: 2026-12-07
deciders: owner
supersedes: none
sources:
  - archive/v1/PRD.md
  - archive/v1/v1-codebase-inventory.md
  - https://kysely.dev/docs/dialects
---

# ADR-0002: SQLite with Kysely for Core's database

## Context

- Core is the single backend service and owns all state (PRD §6). It runs on one Linux host (owner, 2026-12-07;
  see [Q-002](../questions.md#q-002-which-host)).
- v1 kept its state in one SQLite database: 22 tables, 12 EF Core migrations (inventory §2). The rebuild starts with a
  fresh install and no data migration (PRD header, owner, 2026-12-07), so v1's schema is a reference only.
- PRD §9 proposed SQLite with Drizzle ORM, and left the driver (`better-sqlite3` or `node:sqlite`) to spike S2.
- Seen on npm on 2026-12-07 (`npm view`): `kysely` 0.29.9 (MIT), `better-sqlite3` 13.2.0 (MIT).
- Kysely is a type-safe SQL query builder, not an ORM. Its built-in `SqliteDialect` runs on a `better-sqlite3`
  database (source: Kysely docs, dialects page) `[A]`, to be confirmed in spike S2.

## Options

1. **SQLite + Kysely.** SQL stays visible and typed; there is no schema DSL or relation magic to learn; migrations are
   plain TypeScript files run by Kysely's `Migrator`. Cost: table types are written by hand or generated from the
   database, and relations are joined by hand.
2. **SQLite + Drizzle** (the PRD's proposal). The schema is declared in TypeScript and migrations are generated from
   it. Cost: a larger API and its own migration tooling.
3. **Postgres.** Not needed for one host and fewer than ten players per server (PRD §5), and it adds a container.

## Decision

Option 1, by the owner on 2026-12-07: "dùng sqlite + kysely nhé" ("use SQLite + Kysely").

- One SQLite file under Core's data root.
- Queries go through Kysely; migrations are Kysely migrations in the repository.
- Still open, for spike S2 in P2: the driver (`better-sqlite3` through the built-in dialect, or `node:sqlite` through
  a community dialect), WAL mode and backup of the live file, and whether table types are generated or hand-written.

## Consequences

- PRD §9's "SQLite with Drizzle ORM" is replaced; P2 no longer chooses an ORM, only the driver and the type source.
- `docs/architecture/data-model.md` (P2) describes entities in Kysely terms; the schema lives in the migrations.
- Spike S2 is narrowed to the driver on the Node version P2 picks, under Kysely.
- Moving to Postgres later stays possible: Kysely has a Postgres dialect, though SQLite-specific SQL would need review.
