// Opens the same SQLite file through either candidate driver and wires it into Kysely's built-in SqliteDialect.
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import BetterSqlite3 from 'better-sqlite3';
import { Kysely, SqliteDialect, type SqliteDatabase } from 'kysely';
import { nodeSqliteDatabase, type NodeSqliteAdapterOptions } from './node-sqlite-dialect.ts';
import type { DB } from './schema.ts';

export type DriverName = 'node-sqlite' | 'better-sqlite3';
export const DRIVERS: DriverName[] = ['node-sqlite', 'better-sqlite3'];

export interface OpenOptions extends NodeSqliteAdapterOptions {
  /** Read every INTEGER as bigint (node:sqlite `readBigInts`, better-sqlite3 `defaultSafeIntegers`). */
  bigints?: boolean;
  busyTimeoutMs?: number;
}

/** A raw handle with the few calls the spike needs outside Kysely. */
export interface Raw {
  exec(sql: string): void;
  get(sql: string, ...params: unknown[]): unknown;
  all(sql: string, ...params: unknown[]): unknown[];
  run(sql: string, ...params: unknown[]): void;
  /** A prepared statement reused across calls (for the driver-only baseline). */
  prepare(sql: string): { run(...p: unknown[]): unknown; get(...p: unknown[]): unknown };
  close(): void;
  kyselyDatabase(): SqliteDatabase;
}

export function driverVersion(name: DriverName): string {
  if (name === 'node-sqlite') return `node:sqlite (Node ${process.versions.node})`;
  const req = createRequire(import.meta.url);
  return `better-sqlite3 ${(req('better-sqlite3/package.json') as { version: string }).version}`;
}

export function openRaw(name: DriverName, file: string, o: OpenOptions = {}): Raw {
  const timeout = o.busyTimeoutMs ?? 5000;
  if (name === 'node-sqlite') {
    const db = new DatabaseSync(file, { timeout, readBigInts: o.bigints ?? false });
    return {
      exec: (sql) => db.exec(sql),
      get: (sql, ...p) => db.prepare(sql).get(...(p as never[])),
      all: (sql, ...p) => db.prepare(sql).all(...(p as never[])),
      run: (sql, ...p) => void db.prepare(sql).run(...(p as never[])),
      prepare: (sql) => {
        const s = db.prepare(sql);
        return { run: (...p) => s.run(...(p as never[])), get: (...p) => s.get(...(p as never[])) };
      },
      close: () => db.close(),
      kyselyDatabase: () => nodeSqliteDatabase(db, o),
    };
  }
  const db = new BetterSqlite3(file, { timeout });
  if (o.bigints) db.defaultSafeIntegers(true);
  return {
    exec: (sql) => void db.exec(sql),
    get: (sql, ...p) => db.prepare(sql).get(...p),
    all: (sql, ...p) => db.prepare(sql).all(...p),
    run: (sql, ...p) => void db.prepare(sql).run(...p),
    prepare: (sql) => {
      const s = db.prepare(sql);
      return { run: (...p) => s.run(...p), get: (...p) => s.get(...p) };
    },
    close: () => db.close(),
    kyselyDatabase: () => db,
  };
}

/** The pragmas Core would set once per connection. */
export const PRAGMAS = [
  'PRAGMA journal_mode = WAL',
  'PRAGMA synchronous = NORMAL',
  'PRAGMA foreign_keys = ON',
] as const;

export function openKysely(name: DriverName, file: string, o: OpenOptions = {}): { db: Kysely<DB>; raw: Raw } {
  const raw = openRaw(name, file, o);
  for (const p of PRAGMAS) raw.exec(p);
  const db = new Kysely<DB>({ dialect: new SqliteDialect({ database: raw.kyselyDatabase() }) });
  return { db, raw };
}
