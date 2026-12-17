# M2-02: Domain rules: state, crash policy, converge plan, spec hash

- **Milestone:** [M2](../plan.md) · **Depends on:** M1-01 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-LC-005, REQ-LC-006, REQ-LC-007
- **Branch:** `feat/m2-02-domain`

## Goal

The pure functions every later packet relies on, each table case of the lifecycle page a passing test.

## Read first

- [Lifecycle](../../../architecture/lifecycle.md): sections 1 to 4, every table.
- [Conventions](../../../architecture/conventions.md): Layers (domain imports nothing with I/O), TypeScript.

## Paths

`apps/core/src/domain/{types.ts,state.ts,crash.ts,converge.ts,spec-hash.ts}` and their `*.test.ts`.

## Spec

- `types.ts`: the types of lifecycle §1, plus `ActiveJob = { kind: JobKind; step: string } | null` with
  `JobKind = 'install'|'start'|'stop'|'restart'|'delete'|'update-image'|'update-check'`, and
  `ContainerSpec = { image: string; env: Record<string, string>; ports: Array<{ host: number; container: number;
  protocol: 'tcp'|'udp'; bindAddress: string }>; volumes: Array<{ name: string; mountPath: string }>;
  memoryLimitBytes: number | null; stopTimeoutSec: number; labels: Record<string, string> }`.
- `state.ts`: `deriveState(input: { installed: boolean; faulted: boolean; activeJob: ActiveJob; container: ContainerInfo
  | null }): { state: State; flags: Array<'unhealthy'> }` — lifecycle §2, first matching row wins.
- `crash.ts`: `onCrash(record: CrashRecord, now: Date): { record: CrashRecord; outcome: { kind: 'restart'; at: Date } |
  { kind: 'fault'; reason: 'crash-limit' } }`, `onRunning(record, now): CrashRecord`, `resetCrashes(record):
  CrashRecord` — lifecycle §3. Export the constants (`CRASH_WINDOW_MS`, `CRASH_LIMIT`, `BACKOFF_SEC`).
- `converge.ts`: `planConverge(input): ConvergeAction` with
  `ConvergeAction = { kind: 'none' } | { kind: 'start'; recreate: boolean } | { kind: 'stop' } |
  { kind: 'wait'; until: Date } | { kind: 'crash'; exitCode: number | null; finishedAt: Date } |
  { kind: 'readiness-timeout' } | { kind: 'reset-crashes' }` — lifecycle §4, rows P1–P11. `recreate` is true when the
  container exists and its `specHash` differs from the input's.
- `spec-hash.ts`: `canonicalJson(value): string` (object keys sorted, recursively; arrays keep order) and
  `specHash(spec: ContainerSpec): string`: FNV-1a 64-bit of `canonicalJson(spec)` with `BigInt`, as 16 hex characters.
  Pure TypeScript, no `node:crypto` (domain rule).

## Tests

- `state.test.ts`: one test per row 1–9 (`it('row 4: restart in stop step → stopping')`).
- `crash.test.ts`: C1–C6 exactly as tabled (times as `Date` from a fixed base).
- `converge.test.ts`: R1–R8 and R4b, plus one test per row P1–P11 not already covered.
- `spec-hash.test.ts`: same spec with keys in another order → same hash; one env value changed → different hash; output
  matches `^[0-9a-f]{16}$`.

## Done when

- `pnpm check` passes; every case id above appears in a test name.

## Out of scope

- Anything that runs these plans (M2-06, M2-07).
