# M1-04: Database, migrations and snapshot

- **Milestone:** [M1](../plan.md) · **Depends on:** M1-03 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-OPS-002
- **Branch:** `feat/m1-04-database`

## Goal

Core opens `core.db` with `node:sqlite` under Kysely, copies it before pending migrations, and creates every MVP table.

## Read first

- [S2 note](../../../research/2026-12-07-s2-sqlite-driver.md): Recommendation (the adapter and wiring to copy).
- [Data model](../../../architecture/data-model.md); [conventions](../../../architecture/conventions.md#database).
- [Overview](../../../architecture/overview.md#core-start): Core start, steps 1 and 2.

## Paths

`apps/core/src/infra/db/{node-sqlite-dialect.ts,db.ts,schema.ts,migrate.ts,snapshot.ts,migrations/index.ts,migrations/0001-initial.ts,repos/settings.ts}`,
`apps/core/src/main.ts`, `apps/core/package.json`, tests.

## Spec

- Dependency `kysely 0.29.9`.
- `node-sqlite-dialect.ts`: the S2 adapter as given in the note. `db.ts`: `openDb(file): Kysely<DB>` with WAL,
  `busy_timeout` 5000, foreign keys on; creates the data root (mode 700) and the file (mode 600) when missing.
- `migrations/index.ts` exports `Record<string, Migration>` in order (no file provider). `migrate.ts`:
  `migrateToLatest(db)` with Kysely's `Migrator`; returns the names applied; throws on failure.
- `snapshot.ts`: before migrating, if the file existed and migrations are pending, `VACUUM INTO
  '<data>/backups/core/pre-<version>-<UTC yyyymmddThhmmssZ>.db'` (mode 600); keep the newest 5 snapshots `[A]`.
- `0001-initial.ts` (dates `TEXT` ISO-8601 UTC, booleans `INTEGER` 0/1, JSON `TEXT`):

| Table | Columns |
| --- | --- |
| `operator` | `id` PK, `username` unique, `password_hash`, `created_at` |
| `session` | `id` PK (sha256 hex of the cookie), `operator_id` FK, `created_at`, `expires_at`, `last_seen_at` |
| `api_token` | `id` PK, `name` unique, `scope`, `token_hash` unique, `created_at`, `last_used_at`, `revoked_at` |
| `setting` | `key` PK, `value` (JSON) |
| `instance` | `id` PK, `name` unique, `adapter_id`, `image_ref`, `desired`, `state`, `flags` (JSON array), `ports` (JSON), `settings` (JSON), `memory_limit`, `installed_at`, `build_id`, `faulted_reason`, `faulted_at`, `crash_count` (default 0), `crash_window_start`, `next_restart_at`, `last_exit_at`, `last_exit_code`, `running_since`, `last_started_at`, `created_at`, `updated_at` |
| `instance_secret` | `instance_id` FK cascade, `key`, `value`; PK (`instance_id`, `key`) |
| `job` | `id` PK, `instance_id` (nullable, no FK so history survives a delete), `kind`, `state`, `step`, `progress`, `attempt`, `actor`, `error_code`, `error_message`, `created_at`, `started_at`, `finished_at`; index (`instance_id`, `created_at`) |
| `job_log` | `job_id`, `seq`, `at`, `line`; PK (`job_id`, `seq`) |
| `schedule` | `instance_id` FK cascade, `kind`, `enabled`, `time_of_day`, `interval_minutes`, `time_zone`, `next_run_at`, `last_run_at`; PK (`instance_id`, `kind`) |
| `activity` | `id` PK, `at`, `actor`, `action`, `instance_id`, `job_id`, `result`, `details` (JSON); indexes (`at`), (`instance_id`, `at`) |

- `schema.ts`: the Kysely `DB` interface for these tables (hand-written, matching the migration).
- `repos/settings.ts`: `getSetting<T>(db, key)`, `setSetting(db, key, value)` (JSON).
- `main.ts`: open the database, snapshot, migrate, before `listen`; on failure log the error and exit 1. Close the
  database on shutdown.

## Tests

- `infra/db/migrate.db.test.ts`: from an empty file all tables exist (`sqlite_master`); a second run applies nothing;
  file mode 600.
- `infra/db/snapshot.db.test.ts`: no snapshot for a new file; a snapshot when a migration is pending on an existing
  file (use a test-only second migration); only 5 kept.
- `infra/db/repos/settings.db.test.ts`: round trip of an object.

## Done when

- `pnpm check` passes. `pnpm dev` creates `.data/core.db` and starts.

## Out of scope

- Other repositories (later packets add theirs).
