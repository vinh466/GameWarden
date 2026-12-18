# Deploying GameWarden Core

Two Compose stacks run on the game host: prod in `/opt/gamewarden` (project `gamewarden`, Core id `main`, port 8380)
and dev in `/opt/gamewarden-dev` (project `gamewarden-dev`, Core id `dev`, port 8381, image `core:edge`). The full
host runbook is [docs/ops/install.md](../docs/ops/install.md).

The Compose files mount `/etc/systemd/system/docker.service.d` at `/host/docker.service.d` so the doctor can read
Docker's stop timeout. That folder must exist on the host: if it is missing, Docker creates it empty (root-owned) and
the doctor reports the stop timeout as `unknown`. The runbook writes the drop-in (`TimeoutStopSec=180`) there.

Release assets are flat and cannot start with a dot, so their names match the installed files; from a repository
checkout use the `deploy/...` path instead:

| Release asset | Installed path |
| --- | --- |
| `compose.yaml` | `/opt/gamewarden/compose.yaml` |
| `env.example` | `/opt/gamewarden/.env.example` |
| `compose.dev.yaml` | `/opt/gamewarden-dev/compose.yaml` |
| `env.dev.example` | `/opt/gamewarden-dev/.env.example` |
| `gamewarden-dev-pull.service`, `gamewarden-dev-pull.timer` | `/opt/gamewarden-dev/`, then `/etc/systemd/system/` |

## Prod stack

Follow [docs/ops/install.md](../docs/ops/install.md), steps 1 to 4 (host settings, release assets, the prod stack,
first-run setup).

## Dev stack

Follow [docs/ops/install.md](../docs/ops/install.md#5-the-dev-stack): folders, the dev Compose file, the pull timer
(`core:edge` every 15 minutes) and the checks.

Note: containers created before the memory-swap guard keep Docker's default swap until they are recreated (the spec
hash does not include `MemorySwap`, so an upgrade never restarts a server).
