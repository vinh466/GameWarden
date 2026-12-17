import { chmodSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

import { pendingMigrations } from './migrate.ts';
import type { DB } from './schema.ts';

export interface SnapshotOptions {
  dataDir: string;
  version: string;
  fileExisted: boolean;
  migrations?: Record<string, Migration>;
  now?: Date;
  keep?: number;
  log?: { info(message: string): void };
}

/** Copies an existing database before pending migrations run; keeps the newest snapshots. Returns the copy path. */
export async function snapshotBeforeMigrate(db: Kysely<DB>, options: SnapshotOptions): Promise<string | null> {
  if (!options.fileExisted) return null;
  if ((await pendingMigrations(db, options.migrations)).length === 0) return null;

  const backupDir = path.join(options.dataDir, 'backups', 'core');
  mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const existing = findExistingSnapshot(backupDir, options.version);
  if (existing !== null) {
    options.log?.info(`Snapshot for version ${options.version} already exists: ${existing}; skipping`);
    return null;
  }
  const target = path.join(backupDir, `pre-${options.version}-${utcStamp(options.now ?? new Date())}.db`);
  const escaped = path.resolve(target).replaceAll("'", "''");
  await sql.raw(`VACUUM INTO '${escaped}'`).execute(db);
  chmodSync(target, 0o600);
  pruneSnapshots(backupDir, options.keep ?? 5);
  return target;
}

function utcStamp(now: Date): string {
  return now
    .toISOString()
    .replaceAll('-', '')
    .replaceAll(':', '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function findExistingSnapshot(backupDir: string, version: string): string | null {
  const prefix = `pre-${version}-`;
  const existing = readdirSync(backupDir).find((name) => {
    if (!name.startsWith(prefix) || !name.endsWith('.db')) return false;
    return /^\d{8}T\d{6}Z$/.test(name.slice(prefix.length, -'.db'.length));
  });
  return existing ?? null;
}

function pruneSnapshots(backupDir: string, keep: number): void {
  const snapshots = readdirSync(backupDir)
    .filter((name) => /^pre-.*\.db$/.test(name))
    .sort((a, b) => stampOf(b).localeCompare(stampOf(a)));
  for (const old of snapshots.slice(keep)) {
    rmSync(path.join(backupDir, old), { force: true });
  }
}

function stampOf(name: string): string {
  const base = name.slice(0, -'.db'.length);
  return base.slice(base.lastIndexOf('-') + 1);
}
