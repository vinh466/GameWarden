# M1-05: Core image, `gw` command and deploy files

- **Milestone:** [M1](../plan.md) · **Depends on:** M1-04 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-OPS-001, REQ-OPS-007
- **Branch:** `feat/m1-05-image-deploy`

## Goal

A Core image that runs on the host with the prod or dev Compose file, a `gw` command inside it, and the dev stack's
pull timer.

## Read first

- [Configuration](../../../architecture/configuration.md): Container and Host layout.
- [ADR-0012](../../../decisions/0012-mvp-toolchain-and-dependencies.md): the Core image row and the digest.
- `images/palworld/Dockerfile`: style (labels, `tini`, non-root).

## Paths

`apps/core/Dockerfile`, `.dockerignore`, `apps/core/src/cli.ts`, `apps/core/src/healthcheck.ts`, `apps/core/bin/gw`,
`deploy/compose.yaml`, `deploy/.env.example`, `deploy/README.md`, `deploy/dev/compose.yaml`,
`deploy/dev/.env.example`, `deploy/dev/systemd/gamewarden-dev-pull.service`,
`deploy/dev/systemd/gamewarden-dev-pull.timer`, root `package.json` (script `build:core`).

## Spec

- **Dockerfile** (build context: repository root): base
  `node:26-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818`.
  1. Install `tini` (`apt-get install -y --no-install-recommends tini`) and `npm i -g pnpm@12.29.0`.
  2. `WORKDIR /app`; copy `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `apps/core/package.json`,
     `packages/contracts/package.json`; `pnpm install --frozen-lockfile --prod --filter @gamewarden/core...`.
  3. Copy `apps/core/src`, `apps/core/bin`, `packages/contracts/src`, `packages/contracts/generated`, `adapters/`.
  4. `ln -s /app/apps/core/bin/gw /usr/local/bin/gw`; `USER node` (uid 1000); `ENV GW_ADAPTERS_DIR=/app/adapters`.
  5. `ARG GW_VERSION=0.0.0-dev`, `ARG GW_REVISION=unknown` → `ENV`; OCI labels as the images do.
  6. `HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node","/app/apps/core/src/healthcheck.ts"]`;
     `ENTRYPOINT ["tini","--"]`; `CMD ["node","/app/apps/core/src/main.ts"]`; `STOPSIGNAL SIGTERM`.
  - **Do not use `pnpm deploy`**: it puts the contracts package under `node_modules`, where Node does not strip
    types. The workspace symlink keeps it outside (checked in ADR-0012's context).
- **`healthcheck.ts`**: `GET http://<GW_BIND, or 127.0.0.1 when 0.0.0.0>:<GW_PORT>/api/v1/health`, exit 0 on 200,
  1 otherwise, within 4 s.
- **`cli.ts`** and `bin/gw` (`#!/bin/sh` → `exec node /app/apps/core/src/cli.ts "$@"`): a small router over
  `process.argv`; commands `version` (prints `<version> <revision> <coreId>`) and `help`. Unknown command → usage on
  stderr, exit 2. Later packets add `token`, `operator` and `doctor`.
- **`deploy/compose.yaml`** (prod): service `core`, image
  `ghcr.io/vinh466/gamewarden/core:${GW_IMAGE_VERSION:?set GW_IMAGE_VERSION}`, `container_name: gamewarden-core`,
  `network_mode: host`, `restart: unless-stopped`, `stop_grace_period: 30s`, `group_add: ["${DOCKER_GID:?}"]`,
  `env_file: .env`, volumes `/var/run/docker.sock:/var/run/docker.sock`, `./data:/data`,
  `/etc/systemd/system/docker.service.d:/host/docker.service.d:ro`.
- **`deploy/dev/compose.yaml`**: the same with image `...core:edge`, `container_name: gamewarden-dev-core`,
  `pull_policy: always`.
- **`.env.example` files**: every variable of the configuration page, commented, with prod values (`GW_CORE_ID=main`,
  `GW_PORT=8380`, `GW_TIME_ZONE=Asia/Ho_Chi_Minh`) and dev values (`GW_CORE_ID=dev`, `GW_PORT=8381`,
  `GW_DEFAULT_MEMORY_LIMIT=6g`, `GW_AUTO_STOP_HOURS=4`), plus `DOCKER_GID` and `GW_IMAGE_VERSION`.
- **systemd**: `gamewarden-dev-pull.service` (`Type=oneshot`,
  `ExecStart=/usr/bin/docker compose -f /opt/gamewarden-dev/compose.yaml up -d --pull always`);
  `.timer` (`OnBootSec=2min`, `OnUnitActiveSec=15min`, `Persistent=true`).
- **`deploy/README.md`**: install prod in `/opt/gamewarden` and dev in `/opt/gamewarden-dev` in ten steps or fewer
  (create folders owned by `1000:1000` mode 700, copy files, fill `.env`, `DOCKER_GID=$(getent group docker | cut -d: -f3)`,
  `docker compose up -d`, enable the timer). The full runbook comes in M5-05.
- Root script `build:core`: `docker build -f apps/core/Dockerfile -t gamewarden-core:dev .`.

## Tests

- `apps/core/src/cli.test.ts`: `version` prints three fields; an unknown command exits 2.
- Manual, in the PR: `pnpm build:core`; run it with a copy of `deploy/dev/compose.yaml` under project name
  `gw-dev-core-check`, `GW_CORE_ID=gwcheck`, `GW_PORT=18381`, a temporary data folder; `docker ps` shows `healthy`;
  `curl 127.0.0.1:18381/api/v1/health`; `docker exec <container> gw version`. Remove what you started.

## Done when

- `pnpm check` passes; the manual run above works and is described in the PR.

## Out of scope

- Publishing the image (M1-06); the panel build stage (M4-01).
