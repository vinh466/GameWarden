# M3-02: Host doctor

- **Milestone:** [M3](../plan.md) · **Depends on:** M2-04 · **Size:** M · **Risk:** low
- **Requirements:** REQ-OPS-006
- **Branch:** `feat/m3-02-doctor`

## Goal

Core checks the host settings that keep worlds safe and reports them at start, in `gw doctor` and through the API.

## Read first

- REQ-OPS-006 in [operations](../../../product/requirements/operations.md).
- [S4 note](../../../research/2026-12-07-s4-host-shutdown.md): Recommendation (operator settings).
- [Configuration](../../../architecture/configuration.md#container): the read-only `docker.service.d` mount.

## Paths

`apps/core/src/infra/doctor.ts`, `apps/core/src/app/ports.ts` (add `Doctor`), `apps/core/src/cli.ts`,
`apps/core/src/main.ts`, tests.

## Spec

`runDoctor(deps): Promise<Check[]>` with `Check = { id, status: 'ok'|'warn'|'fail', detail, fix? }`:

| id | ok when | otherwise |
| --- | --- | --- |
| `docker-api` | API version ≥ 1.47 | `fail`: "Docker Engine too old: <v>" |
| `docker-socket` | `ping` works | `fail` with the error and fix "add the docker group id as DOCKER_GID" |
| `live-restore` | `info.LiveRestoreEnabled` is false | `fail`, fix: set `"live-restore": false` in `/etc/docker/daemon.json`, restart Docker |
| `docker-stop-timeout` | `TimeoutStopSec` in `/host/docker.service.d/*.conf` > the largest adapter stop timeout in use + 30 s | `warn` when the folder is missing ("unknown"); `fail` when lower, fix: the drop-in from `images/palworld/extras/systemd/docker-timeout.conf` |
| `memory` | `MemAvailable` (`/proc/meminfo`) ≥ 2 GiB `[A]` | `warn` with the amount |
| `disk` | free space of `GW_DATA_DIR` (`fs.statfs`) ≥ 5 GiB `[A]` | `warn` with the amount |
| `core-id` | no container with this Core id label that this Core did not name `gw-<coreId>-…` | `warn`: two Cores may share an id |

- At start: log one line per non-`ok` check at `warn` (`fail` checks too, Core keeps running).
- `gw doctor`: a table on stdout; exit 1 when any check fails.
- `Doctor` port so `debug/doctor` (M3-03) and MCP (M3-04) call the same function.

## Tests

- `doctor.test.ts` with fake inputs: one case per row, both outcomes; `TimeoutStopSec=180` with stop timeout 150 → ok;
  `TimeoutStopSec=90s` → fail; `TimeoutStopSec=3min` parsed as 180.
- `doctor.docker.test.ts`: on the dev machine returns `docker-api` ok and a `live-restore` result (whatever its value).

## Done when

- `pnpm check` and `pnpm test:docker` pass; `gw doctor` output shown in the PR from a local run.

## Out of scope

- Fixing the host (the runbook in M5-05 does).
