// Adapter: node:sqlite's synchronous Database -> the `SqliteDatabase` interface that Kysely's built-in
// `SqliteDialect` expects (the shape better-sqlite3 has). Kysely's dialect then does everything else.
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { SqliteDatabase, SqliteStatement } from 'kysely';

export interface NodeSqliteAdapterOptions {
  /** Bind integer-valued JS numbers as SQLite INTEGER (node:sqlite binds every number as REAL). */
  integerNumbers?: boolean;
  /** Keep up to this many prepared statements by SQL text (0 = prepare on every query, as Kysely asks). */
  statementCache?: number;
}

export function nodeSqliteDatabase(db: DatabaseSync, options: NodeSqliteAdapterOptions = {}): SqliteDatabase {
  const { integerNumbers = false, statementCache = 0 } = options;
  const cache = new Map<string, SqliteStatement>();
  const bind = (params: ReadonlyArray<unknown>): SQLInputValue[] =>
    (integerNumbers
      ? params.map((p) => (typeof p === 'number' && Number.isSafeInteger(p) ? BigInt(p) : p))
      : params) as SQLInputValue[];

  return {
    close: () => db.close(),
    prepare(sql: string): SqliteStatement {
      const hit = cache.get(sql);
      if (hit) return hit;
      const stmt = db.prepare(sql);
      const wrapped: SqliteStatement = {
        reader: stmt.columns().length > 0,
        all: (params) => stmt.all(...bind(params)),
        run: (params) => stmt.run(...bind(params)),
        iterate: (params) => stmt.iterate(...bind(params)),
      };
      if (statementCache > 0) {
        if (cache.size >= statementCache) cache.delete(cache.keys().next().value!);
        cache.set(sql, wrapped);
      }
      return wrapped;
    },
  };
}
