import type { Kysely } from 'kysely';
import { Migrator, type Migration, type MigrationProvider } from 'kysely/migration';

import { migrations as productionMigrations } from './migrations/index.ts';
import type { DB } from './schema.ts';

function migrationProvider(migrations: Record<string, Migration>): MigrationProvider {
  return { getMigrations: () => Promise.resolve(migrations) };
}

function createMigrator(db: Kysely<DB>, migrations: Record<string, Migration> = productionMigrations): Migrator {
  return new Migrator({ db, provider: migrationProvider(migrations) });
}

/** Names of migrations that have not been applied to this database yet. */
export async function pendingMigrations(
  db: Kysely<DB>,
  migrations: Record<string, Migration> = productionMigrations,
): Promise<string[]> {
  const infos = await createMigrator(db, migrations).getMigrations();
  return infos.filter((info) => info.executedAt === undefined).map((info) => info.name);
}

/** Applies all pending migrations and returns the names applied; throws when a migration fails. */
export async function migrateToLatest(
  db: Kysely<DB>,
  migrations: Record<string, Migration> = productionMigrations,
): Promise<string[]> {
  const { error, results } = await createMigrator(db, migrations).migrateToLatest();
  if (error) {
    throw error instanceof Error ? error : new Error('Migration failed', { cause: error });
  }
  return (results ?? [])
    .filter((result) => result.direction === 'Up' && result.status === 'Success')
    .map((result) => result.migrationName);
}
