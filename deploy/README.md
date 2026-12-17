# Deploying GameWarden Core

Two Compose stacks run on the game host: prod in `/opt/gamewarden` (project `gamewarden`, Core id `main`, port 8380)
and dev in `/opt/gamewarden-dev` (project `gamewarden-dev`, Core id `dev`, port 8381, image `core:edge`). The full
host runbook comes in M5-05.

The Compose files mount `/etc/systemd/system/docker.service.d` at `/host/docker.service.d` so the doctor can read
Docker's stop timeout. That folder must exist on the host: if it is missing, Docker creates it empty (root-owned) and
the doctor reports the stop timeout as `unknown`. The drop-in from
`images/palworld/extras/systemd/docker-timeout.conf` goes there.

The commands below copy from a repository checkout under `deploy/`; with the GitHub Release assets, use the downloaded
files instead.

## Prod stack

1. Create the folders owned by `1000:1000`, mode 700:

   ```sh
   sudo install -d -o 1000 -g 1000 -m 700 /opt/gamewarden /opt/gamewarden/data
   ```

2. Copy `deploy/compose.yaml` and `deploy/.env.example` into `/opt/gamewarden/`, then copy `.env.example` to `.env`:

   ```sh
   sudo cp deploy/compose.yaml deploy/.env.example /opt/gamewarden/
   sudo cp /opt/gamewarden/.env.example /opt/gamewarden/.env
   sudo chmod 600 /opt/gamewarden/.env
   ```

3. Fill `/opt/gamewarden/.env`: set `GW_IMAGE_VERSION` to the release version (such as `0.1.0`), write the host's
   Docker group id into `DOCKER_GID`, and adjust `GW_BIND` if the panel must listen on a VPN address:

   ```sh
   sudo sed -i 's/^GW_IMAGE_VERSION=.*/GW_IMAGE_VERSION=0.1.0/' /opt/gamewarden/.env
   sudo sed -i "s/^DOCKER_GID=.*/DOCKER_GID=$(getent group docker | cut -d: -f3)/" /opt/gamewarden/.env
   ```

4. Start the stack and check it:

   ```sh
   sudo docker compose -f /opt/gamewarden/compose.yaml up -d
   docker ps --filter name=gamewarden-core   # look for "healthy" (up to ~1 min)
   curl http://127.0.0.1:8380/api/v1/health
   ```

## Dev stack

5. Create the folders owned by `1000:1000`, mode 700:

   ```sh
   sudo install -d -o 1000 -g 1000 -m 700 /opt/gamewarden-dev /opt/gamewarden-dev/data
   ```

6. Copy `deploy/dev/compose.yaml`, `deploy/dev/.env.example`,
   `deploy/dev/systemd/gamewarden-dev-pull.service` and `deploy/dev/systemd/gamewarden-dev-pull.timer` from the release
   assets or a repository checkout (the commands below use a repository checkout) into `/opt/gamewarden-dev/`, then
   copy `.env.example` to `.env`:

   ```sh
   sudo cp deploy/dev/compose.yaml deploy/dev/.env.example \
     deploy/dev/systemd/gamewarden-dev-pull.service deploy/dev/systemd/gamewarden-dev-pull.timer /opt/gamewarden-dev/
   sudo cp /opt/gamewarden-dev/.env.example /opt/gamewarden-dev/.env
   sudo chmod 600 /opt/gamewarden-dev/.env
   ```

7. Fill `/opt/gamewarden-dev/.env`: write the host's Docker group id into `DOCKER_GID`:

   ```sh
   sudo sed -i "s/^DOCKER_GID=.*/DOCKER_GID=$(getent group docker | cut -d: -f3)/" /opt/gamewarden-dev/.env
   ```

8. Start the dev stack:

   ```sh
   sudo docker compose -f /opt/gamewarden-dev/compose.yaml up -d
   ```

9. Install and enable the pull timer (pulls `core:edge` every 15 minutes):

   ```sh
   sudo install -m 644 /opt/gamewarden-dev/gamewarden-dev-pull.service \
     /opt/gamewarden-dev/gamewarden-dev-pull.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now gamewarden-dev-pull.timer
   ```

10. Check the dev stack and the timer:

    ```sh
    curl http://127.0.0.1:8381/api/v1/health
    systemctl list-timers gamewarden-dev-pull.timer
    docker exec gamewarden-dev-core gw version
    ```
