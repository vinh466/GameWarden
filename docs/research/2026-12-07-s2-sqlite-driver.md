---
id: RES-2026-12-07-s2-sqlite-driver
title: Which SQLite driver should Core use under Kysely on Node.js 26?
status: closed
date: 2026-12-07
sources:
  - https://nodejs.org/docs/latest-v26.x/api/sqlite.html
  - https://nodejs.org/docs/latest-v26.x/api/deprecations.html
  - https://github.com/nodejs/node/blob/main/doc/api/sqlite.md
  - https://github.com/nodejs/node/issues/57445
  - https://github.com/nodejs/node/issues/67352
  - https://github.com/nodejs/node/issues/67353
  - https://github.com/kysely-org/kysely/issues/1292
  - https://github.com/kysely-org/kysely/pull/1625
  - https://github.com/WiseLibs/better-sqlite3
  - https://www.npmjs.com/package/kysely
  - https://www.npmjs.com/package/better-sqlite3
---

# Which SQLite driver should Core use under Kysely on Node.js 26?

- **Depth:** R3 (time box: 4 hours)
- **Asked for:** [P2 plan](../plans/p2-architecture/plan.md) spike S2; [ADR-0002](../decisions/0002-sqlite-kysely.md)
  left the driver open.

## Method and limits

Run on 2026-12-07 by one `builder` worker. Code: [`spikes/s2/`](../../spikes/s2/README.md). Every run used the
`node:26-slim` image (digest `sha256:0266f6c9…1389`): Node 26.14.0, ABI 147, Debian 13.8, glibc 2.41, amd64. Node 26 was
never installed on the host. Both drivers went through Kysely 0.29.9's built-in `SqliteDialect`; `node:sqlite` through
a 40-line adapter of our own (`spikes/s2/src/node-sqlite-dialect.ts`). Each run set `journal_mode=WAL`,
`synchronous=NORMAL`, `foreign_keys=ON` and a 5000 ms busy timeout.

Timings were measured locally on the dev machine: Intel Xeon E5-2696 v3 @ 2.30 GHz, 24 vCPU, a KVM guest (`lscpu`),
inside Docker, database file on the container's `/tmp` (overlayfs). The machine was shared with other stacks, so runs
vary by up to about 2x; read the numbers as ratios, not as what the host will do. arm64 and musl were not run.

## Facts

### Both candidates

1. **Versions.** Both bundle SQLite 3.54.1 (`select sqlite_version()` in `src/run.ts`). npm on 2026-12-07
   (`npm view`): `kysely` 0.29.9 MIT, `better-sqlite3` 13.2.0 MIT (released 2026-11-14), `node-addon-api` 8.9.2 MIT (its
   only dependency), `@types/better-sqlite3` 9.6.0 MIT.
2. **Kysely checks pass on both** (`src/run.ts`, all lines `ok`, exit 0, on both drivers): typed insert with
   `returning`, update, delete with `numUpdatedRows`/`numDeletedRows`; `Migrator` with `FileMigrationProvider` loading
   `.ts` migrations through Node's type stripping, up, down, down, up; transaction commit, rollback on throw, and a
   savepoint rolled back inside `startTransaction()`; pragmas read back as `wal`, `1` (NORMAL), `1`, `5000`; foreign key
   violation rejected; JSON text round trip and `json_extract`; ISO-8601 text dates round trip exactly; `limit` and
   `offset` with JS numbers. The `node:sqlite` checks also pass with the adapter's statement cache on
   (`S2_STATEMENT_CACHE=100`), migrations down and up included. `tsc --noEmit` (TypeScript 7.0.2, strict) passes.
3. **JS numbers bind as REAL in both.** `select typeof(?)` with `3` gives `real` and with `3n` gives `integer` on both;
   the number `3` written to a `TEXT` column is stored as `'3.0'` on both. Columns declared `INTEGER` convert it back by
   affinity, so this bites only on `TEXT`, untyped columns and expressions.
4. **A `Date` cannot be bound** by either (TypeError); Core writes ISO strings.
5. **Second connection in the same process.** While Kysely holds an open write transaction on connection A, a read on
   connection B returns the pre-transaction snapshot in under 0.5 ms (WAL). A write on B waits out B's whole busy
   timeout (set to 250 ms: failed after 252 ms on both) and then fails with "database is locked". The wait is
   synchronous, so the event loop is blocked and A can never commit during it. Both drivers are synchronous, so this
   holds for both: **Core must use one connection per process**; Kysely's `SqliteDialect` already does this and queues
   callers behind a mutex (`RuntimeDriver`, `supportsMultipleConnections === false`, read in
   `node_modules/kysely/dist/driver/runtime-driver.js`).
6. **Event loop.** A Kysely transaction of 10k awaited single-row inserts never yields to the event loop: a
   `setTimeout(0)` queued just before it fires only when it ends (lag equal to the transaction time below). Kysely's
   awaits on a synchronous driver only run microtasks. Multi-row inserts cut this to about 30 ms for 10k rows.
7. **Benchmark**, measured locally on the dev machine (see Method), median of 7 rounds after one warm-up
   (`src/bench.ts`, second run; the first run of 5 rounds gave the same order):

   | Operation (10k rows) | `node:sqlite` | `node:sqlite` + adapter statement cache | `better-sqlite3` |
   | --- | --- | --- | --- |
   | Raw driver, reused statement, inserts in 1 tx | 16 ms | 14 ms | 29 ms |
   | Raw driver, point selects | 60 ms | 57 ms | 54 ms |
   | Kysely, one insert per row, 1 tx (= event loop blocked) | 381 ms | 178 ms | 747 ms (timer lag 798 ms) |
   | Kysely, point selects | 714 ms | 329 ms | 1072 ms |
   | Kysely, 20 inserts of 500 rows, 1 tx | 32 ms | 25 ms | 33 ms |

   Kysely calls `prepare()` for every query (read in `dialect/sqlite/sqlite-driver.js`); most of its overhead over the
   raw driver is there. Why `better-sqlite3` is slower under Kysely was not investigated `[A]`.
8. **Warnings.** No process warning was printed or emitted for either driver on Node 26.14.0 (`process.on('warning')`
   in `src/run.ts` caught none; stderr was empty), and none for type stripping.

### `node:sqlite`

9. **Stability 1.2, release candidate, in Node 26** (Node 26 docs, `sqlite.md` line 18; became RC in v25.7.0 and
   v24.15.0). It is **Stable (2) from v27.0.0-alpha** (Node `main` docs, PR nodejs/node#67654; issue nodejs/node#57445
   closed 2026-11-22). Whether that is backported to 26.x was not found `[A]`.
10. **API rename inside Node 26.** `DatabaseSync` and `StatementSync` were renamed `Database` and `Statement` in
    v26.11.0; the old names are documentation-only deprecations DEP0210 and DEP0211 (Node 26 deprecations doc). At
    runtime `DatabaseSync === Database` (checked in `src/run.ts`). `@types/node` 26.6.11 declares only `DatabaseSync`
    (`node_modules/@types/node/sqlite.d.ts`), so typed code uses the old name for now.
11. **Defaults.** Foreign keys are on by default, `defensive` is on by default, the busy timeout is the `timeout`
    option (default 0), double-quoted string literals are off (Node 26 docs, `new Database()`).
12. **Integers above 2^53** throw `RangeError ERR_OUT_OF_RANGE` unless `readBigInts` is set, which then returns every
    integer, ids included, as `bigint` (`src/run.ts`). Booleans bind as 1/0. Errors are `Error` with
    `code: 'ERR_SQLITE_ERROR'` and the extended SQLite result code in `errcode` (787 foreign key, 2067 unique, 5 busy).
13. **No Kysely dialect in Kysely itself.** Kysely 0.29.9 has no `node:sqlite` code (grep of `dist/`). A Kysely maintainer
    (igalklebanov) tested the built-in `SqliteDialect` on a `node:sqlite` database with two gaps shimmed — no `reader` property and
    no array binding — and filed nodejs/node#67352 (done: `statement.columnCount`, added in v27.0.0-alpha, absent in
    26.14.0, checked) and nodejs/node#67353 (open) (kysely-org/kysely#1292, comments of 2026-11-08). Our adapter
    shims the same two gaps: `reader` from `columns().length`, and spreading the parameter array.
14. **Community dialects are small** (npm weekly downloads 2026-11-30 to 12-06, `api.npmjs.org`):
    `kysely-generic-sqlite` 17,792 (GitHub 108 stars, last push 2026-07-21), `kysely-sqlite` 203 (2 stars, last
    push 2026-12-02), `kysely-node-sqlite` 99 (depends on `kysely ^0.28.3`, last release 2025-07-20),
    `@takinprofit/kysely-node-sqlite` 11. All MIT. None was installed.
15. **Install and image.** Nothing to install; 0 bytes in `node_modules`; no native code of our own.

### `better-sqlite3`

16. **Prebuilt N-API binaries ship inside the package** for linux x64/arm64 (glibc and musl), darwin and win32
    (`prebuilds/`, 17 MB; `linux-x64.node` 2.2 MB). There is no install script and `gypfile` is false. It loaded on
    Node 26 ABI 147 with no compiler; `node:26-slim` has no `python3`, `make`, `g++` or `gcc` (`command -v`).
17. **pnpm 11 still flags it**: without an `allowBuilds` entry, `pnpm install` prints `ERR_PNPM_IGNORED_BUILDS` and
    **exits 1** although the package works. `allowBuilds: { better-sqlite3: false }` in `pnpm-workspace.yaml` makes it
    exit 0 (checked with pnpm 11.13.1 in a clean `node:26-slim`).
18. **Size.** `node_modules` for the production install is 31 MB: `better-sqlite3` 27 MB (17 MB prebuilds for all
    platforms, 9.9 MB SQLite source in `deps/`), `node-addon-api` 0.5 MB, `kysely` 3.6 MB (`du -sh`).
19. **Compiling, if ever needed**: `apt-get install python3 make g++` grew the `node:26-slim` root filesystem by
    308 MB (21 MB of it apt lists), and a forced `node-gyp rebuild --release --force_build=1` took 172 s; the built
    addon passed the same checks. Without `--force_build=1`, `node-gyp rebuild` skips the addon when a prebuild exists.
20. **Integers above 2^53 are silently rounded** without `defaultSafeIntegers(true)`: 1152921504606846977 came back as
    1152921504606847000, no error (`src/run.ts`). With it, every integer comes back as `bigint`. Booleans are rejected
    (TypeError). Errors are `SqliteError` with a string `code` (`SQLITE_CONSTRAINT_FOREIGNKEY`,
    `SQLITE_CONSTRAINT_UNIQUE`, `SQLITE_BUSY`).
21. **Maintenance**: 18,576,114 npm downloads in the week to 2026-12-06 (`api.npmjs.org`); GitHub 7,562 stars, 77 open
    issues, last push 2026-11-14, not archived (`gh api`); majors 13.0.0 on 2026-07-21, 13.2.0 on 2026-11-14 (`npm view
    time`). `@types/better-sqlite3` is at 9.6.0 while the package is at 13; it typechecked for our use.
22. **Kysely default.** Kysely's built-in `SqliteDialect` is shaped on `better-sqlite3`; the adapter is not needed.

## Options

| Option | Cost | Licence | Risk | Notes |
| --- | --- | --- | --- | --- |
| `node:sqlite` + our 40-line adapter | One small file of ours; one pin of typings name | MIT (Node.js), SQLite public domain | RC in Node 26, API renamed in 26.11 (doc-only); typings lag | No native addon, no install scripts, 0 MB; throws on unsafe integers; fastest under Kysely here; SQLite version moves with Node |
| `better-sqlite3` + Kysely's built-in dialect | 27 MB in the image (prunable to about 2.3 MB `[A]`); `allowBuilds` entry | MIT (+ node-addon-api MIT) | Third-party native binary; silent integer rounding unless `defaultSafeIntegers`; `@types` four majors behind | The path Kysely documents; most used; no code of ours |
| A community `node:sqlite` dialect | One dependency | MIT | 11 to 17,792 weekly downloads, one pinned to Kysely 0.28 | No reason to prefer over 40 lines of our own |

## Recommendation

Conclusion (2026-12-07, agent; reversible, the master or owner decides): **`node:sqlite` through our own adapter**,
confidence **medium**.

- It passed every check `better-sqlite3` passed, with no install step, no native binary from a third party, nothing in
  the image, and safer integer handling (an error, not silent rounding). Under Kysely it was faster on this machine.
- The cost is a release-candidate module on Node 26 and our own adapter. The adapter is the same shim a Kysely
  maintainer tested, it is the only file that touches the driver, and swapping to `better-sqlite3` means replacing it
  with `new BetterSqlite3(file)` (Kysely code and migrations do not change). Both drivers bundle the same SQLite.
- `better-sqlite3` is the fallback if Node changes the `node:sqlite` API in a 26.x minor in a way that breaks the
  adapter, or if the owner prefers the documented Kysely path over an RC module.

Whichever driver: one connection per process (fact 5); SteamID64 and other 64-bit ids as `TEXT`, so `readBigInts`
stays off (facts 12, 20); booleans and dates converted in Core's repository code (facts 4, 12, 20); large writes as
multi-row inserts so the event loop is not held for hundreds of ms (fact 6). Not checked: backup of the live file
(`sqlite.backup()` exists in Node 26 docs), arm64, and a real volume on the host.

Wiring for the recommended driver (adapter as in `spikes/s2/src/node-sqlite-dialect.ts`, minus the spike-only
`integerNumbers` option; the statement cache halved Kysely's overhead in fact 7):

```ts
// db/node-sqlite-dialect.ts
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
        if (cache.size >= statementCache) cache.delete(cache.keys().next().value!);
        cache.set(sql, wrapped);
      }
      return wrapped;
    },
  };
}

// db/index.ts
import { DatabaseSync } from 'node:sqlite'; // `Database` in Node >= 26.11; @types/node 26.6 only knows DatabaseSync
import { Kysely, SqliteDialect } from 'kysely';
import { nodeSqliteDatabase } from './node-sqlite-dialect.ts';
import type { DB } from './schema.ts';

export function openDb(file: string): Kysely<DB> {
  const sqlite = new DatabaseSync(file, { timeout: 5000 }); // busy_timeout; foreign keys are on by default
  sqlite.exec('PRAGMA journal_mode = WAL');
  sqlite.exec('PRAGMA synchronous = NORMAL');
  sqlite.exec('PRAGMA foreign_keys = ON');
  return new Kysely<DB>({ dialect: new SqliteDialect({ database: nodeSqliteDatabase(sqlite) }) });
}
```
