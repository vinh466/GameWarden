import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { SqliteDatabase, SqliteStatement } from 'kysely';

/** Adapts node:sqlite to the interface Kysely's built-in SqliteDialect expects (the better-sqlite3 shape). */
export function nodeSqliteDatabase(db: DatabaseSync, { statementCache = 100 } = {}): SqliteDatabase {
  const cache = new Map<string, SqliteStatement>();
  return {
    close: () => db.close(),
    prepare(sql: string): SqliteStatement {
      const hit = cache.get(sql);
      if (hit) return hit;
      const stmt = db.prepare(sql);
      const params = (p: ReadonlyArray<unknown>) => p as SQLInputValue[];
      const wrapped: SqliteStatement = {
        reader: stmt.columns().length > 0, // `statement.columnCount` once on Node 27
        all: (p) => stmt.all(...params(p)),
        run: (p) => stmt.run(...params(p)),
        iterate: (p) => stmt.iterate(...params(p)),
      };
      if (statementCache > 0) {
        if (cache.size >= statementCache) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
        cache.set(sql, wrapped);
      }
      return wrapped;
    },
  };
}
