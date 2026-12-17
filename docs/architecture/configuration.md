---
id: configuration
title: Core configuration and deployment layout
status: draft
date: 2026-12-17
sources:
  - docs/decisions/0003-mvp-access-model.md
  - docs/decisions/0007-single-host-modular-core.md
  - docs/decisions/0011-delivery-and-lean-ci.md
  - docs/decisions/0012-mvp-toolchain-and-dependencies.md
---

# Core configuration and deployment layout

How Core is configured and how it sits on the host. Values marked `[A]` are agent proposals (2026-12-17).

## Environment variables

Core reads only these, once at start, validated with zod; a bad value stops Core with a message naming the variable.

| Variable | Default | Meaning |
| --- | --- | --- |
| `GW_CORE_ID` | `main` | Core id, `^[a-z][a-z0-9-]{0,19}$`; the label value on everything this Core creates (ADR-0007) |
| `GW_DATA_DIR` | `/data` | Data root inside the container |
| `GW_BIND` | `127.0.0.1` | The one address the panel, API and MCP listen on; `0.0.0.0` for all, guarded by `GW_ALLOW` (REQ-ACC-003) |
| `GW_PORT` | `8380` `[A]` | Port for the panel, API and MCP |
| `GW_ALLOW` | `127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,fc00::/7` | Client address ranges that get an answer; others get `403` (REQ-ACC-003). Loopback and the host's own address are always allowed |
| `GW_PUBLIC_HOST` | empty | Host name or address players use; the panel shows `<host>:<port>` as the connect address (REQ-VIS-001) |
| `GW_GAME_BIND` | `0.0.0.0` | Address game ports are published on |
| `GW_TIME_ZONE` | `UTC` | Default time zone for new schedules (REQ-BK-004); must pass `Intl.DateTimeFormat` time zone validation |
| `GW_TEST_ANNOUNCE_WINDOW_MS` | unset | Tests only (`startCore`): a positive integer shortening the restart announcement window; do not set in production |
| `GW_DEFAULT_MEMORY_LIMIT` | empty | Memory limit for new instances when the adapter sets none, such as `6g`; the dev stack sets it (REQ-OPS-007) |
| `GW_AUTO_STOP_HOURS` | `0` (off) | Stop an instance this many hours after its last start (the 30 s sweep runs the `stop` command as `system` on a `running` instance, skipped while a job is active for it; the `start` command resets the start time); the detail shows `autoStopAt`. The dev stack sets it (REQ-OPS-007) |
| `GW_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `GW_DOCKER_SOCKET` | `/var/run/docker.sock` | Docker socket path |
| `GW_ADAPTERS_DIR` | `/app/adapters` | Built-in adapters inside the image |

`GW_VERSION` and `GW_REVISION` are baked into the image at build time and shown by `/api/v1/health`.

## Limits

Over plain HTTP the `gw_session` cookie is sent to any other HTTP service on the same host address: cookies are not
isolated by port. A `__Host-` cookie prefix needs HTTPS and is part of REQ-ACC-006 (`LATER`).

## Container

- Image `ghcr.io/vinh466/gamewarden/core:<version>`: Node 26, `tini` as PID 1, user `1000:1000`
  ([ADR-0012](../decisions/0012-mvp-toolchain-and-dependencies.md)).
- **Host networking** (`network_mode: host`) `[A]`: Core binds the real host addresses (so `127.0.0.1` means the host's
  loopback), sees real client addresses for the allow-list, and can test whether a game port is free on the host.
- Mounts: the Docker socket; the data root at `/data`; optionally `/etc/systemd/system/docker.service.d` read-only at
  `/host/docker.service.d` so the doctor can read Docker's stop timeout (REQ-OPS-006).
- `group_add: ["${DOCKER_GID}"]`, the host's `docker` group id (`getent group docker | cut -d: -f3`), so user 1000 can
  use the socket.
- `restart: unless-stopped`; `stop_grace_period: 30s`.
- The data folder remembers its Core id (setting `core.id`, stored on the first start). Core refuses to start with a
  different `GW_CORE_ID`, naming both ids and the folder, and `gw doctor` reports the mismatch (`core-id`), so a folder
  can never act on another Core's containers (REQ-OPS-007).
- The dev stack's compose file sets `GW_CORE_ID: dev` and `GW_PORT` in `environment`, which overrides `.env` (and `${VAR:-default}` defaults for `GW_AUTO_STOP_HOURS` 4 and `GW_DEFAULT_MEMORY_LIMIT` 6g): a missing
  `.env` line must never make the dev Core run as `main` (REQ-OPS-007).
- Command line inside the container: `gw <command>` (`doctor`, `token create --name <n> --scope read`,
  `token revoke <name>`, `operator reset-password`, `version`), run with `docker exec <core container> gw …`.

## Host layout

| Path | Stack | Holds |
| --- | --- | --- |
| `/opt/gamewarden/compose.yaml`, `.env`, `data/` | prod, project `gamewarden`, Core id `main`, port 8380 | The friends' servers |
| `/opt/gamewarden-dev/compose.yaml`, `.env`, `data/` | dev, project `gamewarden-dev`, Core id `dev`, port 8381 | Trying `edge` builds |
| `/etc/systemd/system/gamewarden-dev-pull.{service,timer}` | dev | `docker compose pull && docker compose up -d` every 15 min `[A]` |

Both data folders are owned by `1000:1000` and have mode 700. The compose files and the timer live in this repository
under `deploy/` and are attached to each Core release.
