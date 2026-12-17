# M2-03: Docker Engine API client

- **Milestone:** [M2](../plan.md) · **Depends on:** M1-01 · **Size:** L · **Risk:** high
- **Requirements:** REQ-LC-002, REQ-LC-004, REQ-VIS-002 (infrastructure for them)
- **Branch:** `feat/m2-03-docker-client`

## Goal

A thin, typed client for the Docker Engine API over the socket, proven against the fake-game image.

## Read first

- [S3 note](../../../research/2026-12-07-s3-docker-engine-api.md): facts and the "Call sequence for Core" table.
- `spikes/s3/src/engine.ts`, `common.ts`, `follower.ts`, `utf8-split.ts`, `lifecycle.ts`: working code to adapt (do
  not import from `spikes/`; copy and clean up).
- `images/fake-game/README.md`.

## Paths

`apps/core/src/infra/docker/{client.ts,streams.ts,types.ts}`, tests next to them.

## Spec

`createDockerClient({ socketPath, apiVersion = '1.47' })` on `node:http` with `socketPath`, every path prefixed
`/v1.47`. A non-2xx answer throws `DockerError { status, message }` (message from the JSON body); `isNotFound(e)`;
`304` on start, stop and kill counts as success.

| Function | Engine call | Returns |
| --- | --- | --- |
| `ping()`, `version()`, `info()` | `GET /_ping`, `/version`, `/info` | `info` keeps `ServerVersion`, `ApiVersion` (from `version`), `LiveRestoreEnabled`, `DockerRootDir`, `MemTotal` |
| `listContainers({ all, labels })` | `GET /containers/json?all&filters` | `Id, Names, Image, State, Labels, Ports[]` |
| `inspectContainer(id)` | `GET /containers/{id}/json` | `Id, Name, Created, State{Status, Running, ExitCode, StartedAt, FinishedAt, Health?{Status}}, Config{Image, Labels}, HostConfig{Memory}` (never return `Config.Env`) |
| `createContainer(name, body)` | `POST /containers/create?name=` | `{ id }` |
| `startContainer`, `stopContainer(id, timeoutSec)`, `killContainer`, `removeContainer(id, { force })` | as named; `stop` uses `?t=` | — |
| `waitContainer(id)` | `POST /containers/{id}/wait?condition=not-running` | `{ exitCode }` |
| `createVolume(name, labels)`, `listVolumes(labels)`, `removeVolume(name)` | `/volumes/*` | — |
| `pullImage(ref, onProgress, signal)` | `POST /images/create?fromImage=&tag=` | resolves when done; `onProgress(0–100)` from layer bytes; an `error` line throws |
| `inspectImage(ref)` | `GET /images/{ref}/json` | `{ id, labels }` or `null` when missing |
| `logs(id, { since?, tail?, follow, signal })` | `GET /containers/{id}/logs?stdout&stderr&timestamps` | `AsyncIterable<{ at: string; stream: 'stdout'|'stderr'; text: string }>`; `at` is Docker's RFC 3339 nano timestamp text |
| `attachStdin(id)` | `POST /containers/{id}/attach?stream=1&stdin=1` with `Upgrade: tcp` | `{ write(line): Promise<void>; close(): void }`; never attach stdout |
| `exec(id, argv, { timeoutSec, signal })` | `POST /containers/{id}/exec`, `/exec/{id}/start`, `GET /exec/{id}/json` | `{ exitCode, stdout, stderr }` (demultiplexed, each capped at 64 KiB) |
| `events({ since?, labels, signal })` | `GET /events?filters={"type":["container"],"label":[…]}` | `AsyncIterable<{ id, action, timeNano: string, labels }>` |

`streams.ts`: the multiplexed frame parser (8-byte header, stream type, length) across chunk boundaries; a UTF-8
decoder that holds a split multi-byte character until the next frame (S3); line assembly; per line: split the
timestamp, drop trailing `\r`, remove NUL bytes (Palworld's first line has two, GF-PALWORLD-006 note).

## Tests

- `streams.test.ts`: a frame split across three chunks; a 3-byte UTF-8 character split between frames; two lines in one
  frame; CR and NUL removed; timestamp parsed.
- `client.docker.test.ts` (fake-game image `gamewarden-fake-game:test`, names `gw-test-<random>`, label
  `io.github.vinh466.gamewarden.owner=test`; remove everything in `afterAll`):
  create with a labelled volume, start, health becomes `healthy`; `logs` with `follow` yields `Game server ready`;
  `attachStdin` → `save` shows the save line in the logs; `exec(['sh','-c','exit 3'])` → exit 3; `events` yields
  `start` and `die`; `stopContainer(id, 10)` → exit 0; after `hang`, `stopContainer(id, 2)` → exit 137;
  `inspectContainer` of a missing id → `isNotFound`.
- Pull progress aggregation as a unit test with recorded JSON lines.

## Done when

- `pnpm check` and `pnpm test:docker` pass; nothing named `gw-test-*` is left after the run.

## Out of scope

- Names, labels and specs of instances (M2-04).
