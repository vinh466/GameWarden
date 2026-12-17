# Deploying GameWarden Core

Two Compose stacks run on the game host: prod in `/opt/gamewarden` (project `gamewarden`, Core id `main`, port 8380)
and dev in `/opt/gamewarden-dev` (project `gamewarden-dev`, Core id `dev`, port 8381, image `core:edge`). The full
host runbook comes in M5-05.

## Prod stack

1. Create the folders owned by `1000:1000`, mode 700:

   ```sh
   sudo install -d -o 1000 -g 1000 -m 700 /opt/gamewarden /opt/gamewarden/data
   ```

2. Copy `deploy/compose.yaml` and `deploy/.env.example` from the latest release (or this repository) into
   `/opt/gamewarden/`, then copy `.env.example` to `.env`.
3. Fill `/opt/gamewarden/.env`: set `GW_IMAGE_VERSION` to the release version (such as `0.1.0`) and
   `DOCKER_GID=$(getent group docker | cut -d: -f3)`; adjust `GW_BIND` if the panel must listen on a VPN address.
4. Start the stack and check it:

   ```sh
   cd /opt/gamewarden && sudo docker compose up -d
   docker ps --filter name=gamewarden-core   # look for "healthy" (up to ~1 min)
   curl http://127.0.0.1:8380/api/v1/health
   ```

## Dev stack

5. Create the folders owned by `1000:1000`, mode 700:

   ```sh
   sudo install -d -o 1000 -g 1000 -m 700 /opt/gamewarden-dev /opt/gamewarden-dev/data
   ```

6. Copy `deploy/dev/compose.yaml` and `deploy/dev/.env.example` into `/opt/gamewarden-dev/`, then copy
   `.env.example` to `.env`.
7. Fill `/opt/gamewarden-dev/.env`: set `DOCKER_GID=$(getent group docker | cut -d: -f3)`.
8. Start the dev stack:

   ```sh
   cd /opt/gamewarden-dev && sudo docker compose up -d
   ```

9. Install and enable the pull timer (pulls `core:edge` every 15 minutes):

   ```sh
   sudo install -m 644 deploy/dev/systemd/gamewarden-dev-pull.service \
     deploy/dev/systemd/gamewarden-dev-pull.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now gamewarden-dev-pull.timer
   ```

10. Check the dev stack and the timer:

    ```sh
    curl http://127.0.0.1:8381/api/v1/health
    systemctl list-timers gamewarden-dev-pull.timer
    docker exec gamewarden-core gw version
    ```
