# Spike S2: SQLite driver under Kysely on Node.js 26

Throwaway code for [the S2 research note](../../docs/research/2026-12-07-s2-sqlite-driver.md). It runs the same Kysely
checks and benchmark against `node:sqlite` (through the adapter in `src/node-sqlite-dialect.ts`) and `better-sqlite3`
(directly), both through Kysely's built-in `SqliteDialect`.

| File | What |
| --- | --- |
| `src/node-sqlite-dialect.ts` | Adapter: `node:sqlite` database to Kysely's `SqliteDatabase` interface |
| `src/drivers.ts` | Opens either driver, sets the pragmas, builds the `Kysely` instance |
| `src/migrations/` | Two migrations, loaded by Kysely's `FileMigrationProvider` straight from `.ts` |
| `src/run.ts` | Functional checks; prints one line per check, exits 1 on a failure |
| `src/bench.ts` | 10k inserts in one transaction, 10k point selects, event-loop blocking |

## Run

Node 26 is not installed on the host; everything runs in `node:26-slim` with this folder mounted (`docker-run.sh`,
container name `gw-s2-<suffix>`, `--rm`, runs as your user). The source runs through Node's type stripping, so no
build step.

```sh
cd spikes/s2
./docker-run.sh install 'npx -y pnpm@11.13.1 install --frozen-lockfile'
./docker-run.sh run 'node src/run.ts node-sqlite && node src/run.ts better-sqlite3'
./docker-run.sh run 'S2_STATEMENT_CACHE=100 node src/run.ts node-sqlite'   # adapter statement cache on
./docker-run.sh bench 'node src/bench.ts node-sqlite 7 && node src/bench.ts better-sqlite3 7'
./docker-run.sh tsc 'node_modules/.bin/tsc --noEmit -p .'
```

Databases are created under the container's `/tmp` and removed after each run.

`pnpm-workspace.yaml` sets `allowBuilds: better-sqlite3: false`: version 13 ships prebuilt N-API binaries inside the
package, so nothing needs to be built, and without the entry pnpm 11 exits 1 with `ERR_PNPM_IGNORED_BUILDS`.
