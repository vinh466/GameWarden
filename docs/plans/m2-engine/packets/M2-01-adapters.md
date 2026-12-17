# M2-01: Adapter schema, loader and built-in adapters

- **Milestone:** [M2](../plan.md) · **Depends on:** M1-03 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-AD-001, REQ-AD-002, REQ-AD-006
- **Branch:** `feat/m2-01-adapters`

## Goal

The adapter manifest is a zod schema with a generated JSON Schema; Core loads built-in and local adapters and reports
invalid ones with the path of the bad field; the fake-game and Palworld adapters exist.

## Read first

- [Adapter manifest contract](../../../architecture/contracts/adapter-manifest.md): all.
- [ADR-0008](../../../decisions/0008-adapter-and-image-contract.md): Decision.
- `images/palworld/README.md`: Environment, Volumes, Ports, Stopping. `images/fake-game/README.md`: Environment.

## Paths

`packages/contracts/src/adapter.ts`, `packages/contracts/src/index.ts`,
`packages/contracts/generated/adapter.schema.json`, `apps/core/src/gen.ts`, `apps/core/src/infra/adapters.ts`,
`adapters/fake-game/adapter.json`, `adapters/palworld/adapter.json`,
`docs/architecture/contracts/adapter-manifest.md`, tests.

## Spec

- **Schema** `AdapterManifest` (zod, `.strict()` objects), fields of the contract page plus:
  - `id`: `^[a-z][a-z0-9-]{1,30}$`; `schemaVersion`: literal `2`; `supportLevel`: `L0`–`L3`.
  - `image`: `{ repository, version }` or `{ repository, digest }` (exactly one of the two).
  - `env`: optional `Record<ENV_NAME, string>` of constant variables; `ENV_NAME` = `^[A-Z][A-Z0-9_]*$`.
  - `ports[]`: `{ name, container (1–65535), protocol: 'tcp'|'udp', default (1024–65535), publish: boolean }`.
  - `volumes[]`: `{ name: ^[a-z][a-z0-9-]*$, mountPath, purpose: 'server'|'data' }`, at least one `data`.
  - `settings[]`: `{ key, type: 'string'|'integer'|'number'|'boolean'|'enum', env, default?, required?, min?, max?,
    maxLength?, options? (enum: [{ value, label: {en, vi} }]), label: {en, vi}, help?: {en, vi} }`.
  - `secrets[]`: `{ key, env, generate?: { length: 8–64 } }`; without `generate` the Operator types it at create.
  - `stop.timeoutSeconds` 1–600; `readiness.timeoutSeconds` 10–3600; `console.stdin` boolean.
  - `resources?`: `{ minMemoryMb?, recommendedMemoryMb?, memoryLimit? (^\d+[mg]$) }`.
  - `backups?`: `{ gameBackupPaths: string[], savePaths: string[] }`; `schedules?`: `{ restart?: { recommendedTime:
    'HH:MM' }, updateCheck?: { intervalMinutes: 15–1440 } }`; `commands?`: `{ updateCheck?, players?, announce? }`
    (argv arrays).
  - Refinements: setting keys, secret keys and all env names unique across `env`, `settings` and `secrets`.
- **Generation**: `gen.ts` also writes `adapter.schema.json` from `z.toJSONSchema(AdapterManifest)`; `--check` covers it.
- **Loader** `loadAdapters({ builtinDir, localDir }): { adapters: Map<string, LoadedAdapter>, errors: AdapterError[] }`.
  `LoadedAdapter = AdapterManifest & { source: 'builtin'|'local', file }`. Built-ins: `<builtinDir>/<id>/adapter.json`.
  Local: `<localDir>/<id>.json` (local dir = `<GW_DATA_DIR>/adapters`, may not exist). The file name must equal the
  `id` inside. A valid local adapter replaces the built-in with the same id; an invalid one is reported and the
  built-in stays. `AdapterError = { file, id?, issues: [{ path: 'ports.0.protocol', message }] }`. A JSON syntax error
  is one issue with path `''`.
- **`adapters/palworld/adapter.json`**: image `ghcr.io/vinh466/gamewarden/palworld` version `0.1.0`; `supportLevel`
  `L2`; `env` `{ "UPDATE_ON_START": "1" }`; port `game` 8211/udp default 8211 publish; volumes `server`
  `/opt/palworld`, `data` `/data`; settings `serverName` (`SERVER_NAME`, default `GameWarden Palworld`, maxLength 64),
  `serverDescription` (`SERVER_DESCRIPTION`, default empty), `maxPlayers` (`MAX_PLAYERS`, integer 1–32, default 8
  `[A]`), `crossplayPlatforms` (`CROSSPLAY_PLATFORMS`, default `(Steam)`), `backupSaveData` (`BACKUP_SAVE_DATA`,
  boolean, default true); secrets `adminPassword` (`ADMIN_PASSWORD`, generate 24), `serverPassword`
  (`SERVER_PASSWORD`, generate 10 `[A]`); stop 150; readiness 900; `console.stdin` false; resources
  `minMemoryMb` 4096 `[A]`, `recommendedMemoryMb` 16384; backups `gameBackupPaths` `["SaveGames/0/*/backup/world"]`,
  `savePaths` `["SaveGames/0"]`; schedules restart `05:00`, updateCheck 60. No `commands` until M5-01. Labels in
  English and Vietnamese.
- **`adapters/fake-game/adapter.json`**: image `ghcr.io/vinh466/gamewarden/fake-game` version `0.1.0`; `L1`; port
  `game` 27900/udp default 27900 publish (unused by the game; lets tests exercise ports `[A]`); volume `data` `/data`;
  settings `world` (`FAKE_WORLD`, default `world`), `readyDelay` (`FAKE_READY_DELAY`, integer 0–600, default 2),
  `saveDelay` (`FAKE_SAVE_DELAY`, integer 0–600, default 0), `tick` (`FAKE_TICK`, integer 1–3600, default 10);
  secret `adminPassword` (`FAKE_ADMIN_PASSWORD`, generate 16; unused by the game, lets tests check redaction);
  stop 10; readiness 60; `console.stdin` true.
- **Contract page**: replace the draft field table with a link to `packages/contracts/generated/adapter.schema.json`
  and keep the prose (ADR-0001, principle 7).

## Tests

- `packages/contracts/src/adapter.test.ts`: both built-in files parse; a port with protocol `sctp` fails at
  `ports.0.protocol`; a duplicate env name fails; `image` with both `version` and `digest` fails.
- `apps/core/src/infra/adapters.test.ts` (temporary folders): local override wins and has `source: 'local'`; an
  invalid local file is in `errors` and the built-in stays; a local file whose name differs from its `id` is an error.

## Done when

- `pnpm check` passes, including `gen:check` with the committed `adapter.schema.json`.

## Out of scope

- Using adapters to build containers (M2-06).
