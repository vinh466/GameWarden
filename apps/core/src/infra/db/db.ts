import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Kysely, SqliteAdapter, SqliteDialect } from 'kysely';

import { nodeSqliteDatabase } from './node-sqlite-dialect.ts';
import type { DB } from './schema.ts';

// SQLite rolls back DDL, but Kysely's SqliteAdapter reports false; enable transactions so migrations are atomic.
class TransactionalSqliteAdapter extends SqliteAdapter {
  override get supportsTransactionalDdl(): boolean {
    return true;
  }
}

class TransactionalSqliteDialect extends SqliteDialect {
  override createAdapter(): SqliteAdapter {
    return new TransactionalSqliteAdapter();
  }
}

/** Opens Core's SQLite database with the S2 pragmas, creating the data root (700) and file (600) when missing. */
export function openDb(file: string): Kysely<DB> {
  const dataDir = path.dirname(file);
  if (!existsSync(dataDir)) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    chmodSync(dataDir, 0o700);
  }
  if (!existsSync(file)) {
    closeSync(openSync(file, 'a', 0o600));
    chmodSync(file, 0o600);
  }

  const sqlite = new DatabaseSync(file, { timeout: 5000 });
  sqlite.exec('PRAGMA journal_mode = WAL');
  sqlite.exec('PRAGMA synchronous = NORMAL');
  sqlite.exec('PRAGMA foreign_keys = ON');
  return new Kysely<DB>({ dialect: new TransactionalSqliteDialect({ database: nodeSqliteDatabase(sqlite) }) });
}
