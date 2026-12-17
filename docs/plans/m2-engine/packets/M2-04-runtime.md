# M2-04: NodeRuntime port, DockerRuntime and FakeRuntime

- **Milestone:** [M2](../plan.md) · **Depends on:** M2-02, M2-03 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-OPS-007, REQ-LC-008
- **Branch:** `feat/m2-04-runtime`

## Goal

`app` talks to containers only through `NodeRuntime`; `DockerRuntime` implements it with Core-id labels so two Cores
never touch each other; `FakeRuntime` implements it in memory for fast tests.

## Read first

- [Overview](../../../architecture/overview.md): NodeRuntime, Data root (names and labels).
- [Lifecycle](../../../architecture/lifecycle.md): §1 (`ContainerInfo`).
- [S3 note](../../../research/2026-12-07-s3-docker-engine-api.md): Call sequence (create body fields).

## Paths

`apps/core/src/app/ports.ts`, `apps/core/src/infra/docker/runtime.ts`, `apps/core/src/infra/clock.ts`,
`apps/core/test/fake-runtime.ts`, `apps/core/test/fake-clock.ts`, tests.

## Spec

- `ports.ts` defines `Clock` (`now(): Date`, `setTimer(at: Date, fn): () => void`) and `NodeRuntime`:

```ts
interface RuntimeInstance { instanceId: string; containerId: string; image: string; info: ContainerInfo }
interface NodeRuntime {
  list(): Promise<RuntimeInstance[]>;
  ensure(instanceId: string, spec: ContainerSpec): Promise<{ recreated: boolean }>;
  start(instanceId: string): Promise<void>;
  stop(instanceId: string, timeoutSec: number): Promise<{ exitCode: number | null; finishedAt: Date | null }>;
  kill(instanceId: string): Promise<void>;
  remove(instanceId: string, opts: { volumes: boolean; volumeNames: string[] }): Promise<void>;
  pull(image: string, onProgress: (pct: number) => void, signal: AbortSignal): Promise<void>;
  imageLabels(image: string): Promise<Record<string, string> | null>;
  logs(instanceId: string, opts: { since?: string; tail?: number; follow: boolean; signal: AbortSignal }): AsyncIterable<LogLine>;
  stdin(instanceId: string): Promise<{ write(line: string): Promise<void>; close(): void }>;
  exec(instanceId: string, argv: string[], opts: { timeoutSec: number; signal?: AbortSignal }): Promise<ExecResult>;
  events(signal: AbortSignal): AsyncIterable<{ instanceId: string; action: string }>;
  usedHostPorts(): Promise<Array<{ port: number; protocol: 'tcp' | 'udp'; holder: string }>>;
}
```

- `DockerRuntime(client, { coreId })`:
  - Container name `gw-<coreId>-<instanceId>`; volume names `gw-<coreId>-<instanceId>-<volume>`.
  - Labels on containers and volumes: `io.github.vinh466.gamewarden.core=<coreId>`,
    `io.github.vinh466.gamewarden.instance=<instanceId>`, `io.github.vinh466.gamewarden.managed=true`; on containers
    also `io.github.vinh466.gamewarden.spec-hash=<specHash(spec)>`.
  - `list` and `events` filter by this Core's label; every other method looks the container up by name and refuses
    (throws) when its core label differs.
  - `ensure`: create missing volumes; if the container exists with the same spec hash, keep it; otherwise remove it
    (never its volumes) and create it. Create body: `Image`, `Env` (`KEY=value`), `Labels`, `OpenStdin: true`,
    `StdinOnce: false`, `Tty: false`, `StopTimeout`, `HostConfig: { PortBindings` on `bindAddress`, `Mounts` (type
    `volume`), `Memory`, `RestartPolicy: { Name: 'no' }`, `LogConfig: { Type: 'json-file', Config: { 'max-size':
    '10m', 'max-file': '3' } } }`.
  - `ContainerInfo` from `inspect` (dates parsed; Docker's `0001-01-01…` means `null`).
  - `usedHostPorts`: published ports of **all** containers on the host (any Core, any project); `holder` is the
    container name, or the instance id for this Core's containers.
- `infra/clock.ts`: `systemClock`. `test/fake-clock.ts`: `advance(ms)` runs due timers in time order.
- `test/fake-runtime.ts`: `FakeRuntime implements NodeRuntime` keeping containers in a map; controls for tests:
  `crash(id, exitCode)`, `setHealth(id, health)`, `failNextStart(id)`, `setStartDelay(ms)` (health `starting` →
  `healthy` after the delay on the fake clock), `pushLog(id, text)`, `execResult(id, argv, result)`; it records every
  call (`calls`) and emits events.

## Tests

- `runtime.docker.test.ts` with core ids `test-<random>a` and `test-<random>b` (names start `gw-test-`):
  `ensure` + `start` → `list` shows it running; runtime B's `list` does not show A's container and B's `stop(A's id)`
  throws; a file written with `exec` survives `ensure` with a changed spec (`recreated: true`); `usedHostPorts` from B
  includes A's port with A's container name as holder.
- `fake-runtime.test.ts`: start then `advance` → healthy; `crash` → `exited` with the exit code and an event.

## Done when

- `pnpm check` and `pnpm test:docker` pass.

## Out of scope

- Deciding when to call the runtime (M2-06, M2-07).
