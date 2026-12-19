# Install GameWarden on the game host

Covers REQ-OPS-001. Host settings first, then the prod stack, first-run setup, a read token for the agent and
`gw doctor`; the dev stack last. The Compose files and their asset names are in
[deploy/README.md](../../deploy/README.md). Read [the index](README.md) first.

The standalone Palworld server may keep running during all of this: nothing here touches port 8211 or its
containers. Do the host settings at a quiet time (step 1 can restart Docker).

## Before you start

```sh
docker version --format '{{.Server.Version}} API {{.Server.APIVersion}}'   # API 1.47 or later (doctor: docker-api)
docker compose version                                                      # the Compose plugin [A: v2]
getent group docker                                                         # the group exists; the third field is its id
docker ps --format '{{.Names}}\t{{.Status}}'                                # note what runs today, to compare after step 1
```

Pick the Core release (`V` below) on the [releases page](https://github.com/vinh466/GameWarden/releases) and read its
notes: the first line is `Update in place`, `Needs a step` or `Clean start`. The plan's MVP release is `0.5.0`; use
whichever release the owner has tagged `[A: not tagged when this was written]`. The Core image is
`ghcr.io/vinh466/gamewarden/core:<version>`; if `docker compose pull` is refused, the image is not public `[A]`: stop.

## 1. Host settings

Both settings protect the world on a host shutdown ([S4 note](../research/2026-12-07-s4-host-shutdown.md),
facts 8 to 11). The doctor checks them (`live-restore`, `docker-stop-timeout`).

**1a. Docker's stop timeout.** The packaged `docker.service` waits 90 s to stop and then kills `dockerd` alone; the
Palworld server needs up to 150 s to save and stop. The drop-in is not a release asset; write it from this text:

```sh
systemctl cat docker.service | grep -n TimeoutStopSec        # any other TimeoutStopSec=? the last file by name wins
sudo install -d -m 755 /etc/systemd/system/docker.service.d
printf '[Service]\nTimeoutStopSec=180\n' | sudo tee /etc/systemd/system/docker.service.d/gw-timeout.conf
sudo systemctl daemon-reload                                  # no Docker restart needed for this one
systemctl show docker.service -p TimeoutStopUSec              # must print TimeoutStopUSec=3min
```

Check: `TimeoutStopUSec=3min`. Way back: `sudo rm /etc/systemd/system/docker.service.d/gw-timeout.conf` and
`sudo systemctl daemon-reload`. Do `daemon-reload` before any Docker restart below, so the restart itself gets 180 s.

**1b. `live-restore` off.**

```sh
docker info --format '{{.LiveRestoreEnabled}}'                # must print false
```

If it prints `false`, go on to 1c. If `true`: `/etc/docker/daemon.json` has `"live-restore": true`
([example](../../images/palworld/extras/systemd/daemon.json.example) of the fixed file).

1. Tell the friends first. Restarting Docker stops or interrupts the containers on the host; what happens to the running
   standalone server depends on the old setting `[A]`. Do it when nobody plays.
2. `sudo cp -a /etc/docker/daemon.json /etc/docker/daemon.json.bak`, then set the key to `false` (keep other keys).
3. `sudo systemctl restart docker`.
4. Check: `docker info --format '{{.LiveRestoreEnabled}}'` prints `false`, and `docker ps` shows the standalone server
   `Up`; look at `docker compose logs --tail 20 palworld` in its folder for a clean start.

Way back: put `daemon.json.bak` back and restart Docker the same way. Restart Docker only when the file changed.

**1c. The `docker` group id.** Core's container needs it as `DOCKER_GID`:

```sh
getent group docker | cut -d: -f3
```

**1d. The folder Core mounts.** It must exist, or Docker creates it empty and root-owned and the doctor reports the
stop timeout as `unknown`:

```sh
ls -ld /etc/systemd/system/docker.service.d                    # exists (step 1a made it)
```

## 2. Download the release assets

Download into a new, empty folder and verify the checksums:

```sh
V=0.5.0                                                        # the release you chose
mkdir -p ~/gw-release-$V && cd ~/gw-release-$V
base=https://github.com/vinh466/GameWarden/releases/download/v$V
for f in compose.yaml env.example compose.dev.yaml env.dev.example \
  gamewarden-dev-pull.service gamewarden-dev-pull.timer SHA256SUMS; do curl -fsSLO "$base/$f"; done
sha256sum -c SHA256SUMS                                        # every line: OK
```

Check: seven files, every line `OK`. If a download fails with 404, that asset is not on the release; stop.

## 3. The prod stack

```sh
sudo install -d -o 1000 -g 1000 -m 700 /opt/gamewarden /opt/gamewarden/data
sudo cp compose.yaml /opt/gamewarden/compose.yaml
sudo cp env.example /opt/gamewarden/.env.example
sudo cp /opt/gamewarden/.env.example /opt/gamewarden/.env
sudo chmod 600 /opt/gamewarden/.env
sudo sed -i "s/^GW_IMAGE_VERSION=.*/GW_IMAGE_VERSION=$V/" /opt/gamewarden/.env
sudo sed -i "s/^DOCKER_GID=.*/DOCKER_GID=$(getent group docker | cut -d: -f3)/" /opt/gamewarden/.env
sudoedit /opt/gamewarden/.env
```

In the editor, check and set:

| Variable | Set to |
| --- | --- |
| `GW_IMAGE_VERSION`, `DOCKER_GID` | Filled by the commands above; no empty value allowed |
| `GW_PUBLIC_HOST` | The name or address the friends use for the game; the panel shows `<host>:<port>` as the connect address. Use the address they use today for the standalone server |
| `GW_BIND` | `127.0.0.1` (default) keeps the panel reachable from the host only. To use it from your computer over the VPN, write the host's VPN address (`ip -br addr`). `0.0.0.0` listens on all addresses and relies on `GW_ALLOW` |
| `GW_TIME_ZONE` | `Asia/Ho_Chi_Minh` in the example; the default for new schedules |
| `GW_DEFAULT_MEMORY_LIMIT` | Empty, unless the standalone `compose.yaml` has `mem_limit`: then the same value (such as `12g`) so the new server is capped the same way. The create form has no memory field |
| `GW_CORE_ID` | Leave `main`: it labels everything this Core creates, and cannot change later (Core refuses another id for a used data folder) |

**Firewall.** Core runs with `network_mode: host`, so a host firewall applies to the panel port; Docker-published game
ports bypass `ufw`. With `ufw` active (`sudo ufw status`), allow the panel from the network you use, for example
`sudo ufw allow from 192.168.20.0/24 to any port 8380 proto tcp comment 'GameWarden panel'` (a VPN range likewise).
Check from another machine: `curl http://<GW_BIND address>:8380/api/v1/health`. Game ports need no rule, and stay
reachable from anywhere that reaches the host whatever `ufw` says (found on the first install, 2026-12-18).

Plain HTTP: the session cookie goes to any HTTP service on the same address
([configuration](../architecture/configuration.md#limits)); keep the panel on a VPN or the LAN.

Start it:

```sh
sudo docker compose -f /opt/gamewarden/compose.yaml up -d
docker ps --filter name=gamewarden-core                         # "healthy" within about a minute
curl http://127.0.0.1:8380/api/v1/health                        # use the GW_BIND address when it is not 127.0.0.1
docker exec gamewarden-core gw version                          # "<version> <revision> main"
```

Check: `healthy`, health answers `{"status":"ok",…,"coreId":"main"}`, `gw version` prints your version and `main`.
If not: `docker logs gamewarden-core` names the bad variable. Way back: `sudo docker compose -f
/opt/gamewarden/compose.yaml down` (no `-v`; Core holds no game yet; `/opt/gamewarden/data` stays).

## 4. First-run setup

Core writes a one-time setup token to its log while no Operator exists:

```sh
docker logs gamewarden-core 2>&1 | grep 'First-run setup token'
```

Open `http://<host>:8380/` in a browser. The setup page asks for the token, a username (3 to 32 characters) and a
password (at least 12). A second attempt is refused. If the token is gone from the log, restarting Core prints a new one
while no Operator exists: `sudo docker compose -f /opt/gamewarden/compose.yaml restart`. Forgot the password later:
`docker exec gamewarden-core gw operator reset-password` prints a new one.

Check: you reach the dashboard ("No servers yet").

## 5. The dev stack

The dev stack runs `core:edge` beside prod with its own Core id `dev`, port 8381, a 6 g memory limit and a 4 h
auto-stop for its servers. It is where risky checks run ([walk-through](mvp-walkthrough.md)).

```sh
sudo install -d -o 1000 -g 1000 -m 700 /opt/gamewarden-dev /opt/gamewarden-dev/data
sudo cp compose.dev.yaml /opt/gamewarden-dev/compose.yaml
sudo cp env.dev.example /opt/gamewarden-dev/.env.example
sudo cp gamewarden-dev-pull.service gamewarden-dev-pull.timer /opt/gamewarden-dev/
sudo cp /opt/gamewarden-dev/.env.example /opt/gamewarden-dev/.env
sudo chmod 600 /opt/gamewarden-dev/.env
sudo sed -i "s/^DOCKER_GID=.*/DOCKER_GID=$(getent group docker | cut -d: -f3)/" /opt/gamewarden-dev/.env
sudo docker compose -f /opt/gamewarden-dev/compose.yaml up -d
sudo install -m 644 /opt/gamewarden-dev/gamewarden-dev-pull.service /opt/gamewarden-dev/gamewarden-dev-pull.timer \
  /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now gamewarden-dev-pull.timer
```

Check:

```sh
curl http://127.0.0.1:8381/api/v1/health                        # "coreId":"dev"
docker exec gamewarden-dev-core gw version                      # ends in "dev"
systemctl list-timers gamewarden-dev-pull.timer                 # a next run
```

The dev Compose file fixes `GW_CORE_ID: dev` and `GW_PORT: 8381`, so `.env` cannot turn it into a second `main`. Open the
dev panel (`http://<host>:8381/`) and do first-run setup there too (step 4, with `docker logs gamewarden-dev-core`).
The timer pulls `core:edge` every 15 minutes and recreates the dev Core only; its servers keep running.
Way back: `sudo systemctl disable --now gamewarden-dev-pull.timer`, `sudo docker compose -f
/opt/gamewarden-dev/compose.yaml down`.

## 6. A read token for the agent

```sh
docker exec gamewarden-core gw token create --name agent
```

The token (`gw_…`) prints once: store it where the agent reads it, not in a repository. Connect the agent with
[agent-access.md](agent-access.md) (URL `http://<host>:8380/mcp`; the `Host` header must be an IP, `localhost` or
`GW_PUBLIC_HOST`; the agent's address must be in `GW_ALLOW`). Check: ask the agent to call `list_instances` and
`run_doctor`; the Activity page shows `mcp.call` rows for it. Revoke later with `gw token revoke agent`.

## 7. `gw doctor`

```sh
docker exec gamewarden-core gw doctor
```

Eight rows; all must be `ok`. The exit code is 1 when any row is `fail`; `warn` does not change it but does not count
as done here.

| ID | `ok` means | If not |
| --- | --- | --- |
| `docker-api` | Docker Engine API 1.47 or later | Upgrade Docker |
| `docker-socket` | The socket answers | Check `DOCKER_GID` in `.env`, then `up -d` again |
| `live-restore` | Off | Step 1b |
| `docker-stop-timeout` | A drop-in sets `TimeoutStopSec` of at least 180 s (longest adapter stop 150 s + 30 s) | Step 1a; `warn unknown` means `/host/docker.service.d` is missing or empty (step 1d) |
| `memory` | 2 GiB or more available | `warn`: free memory; the standalone server may be holding it |
| `disk` | 5 GiB or more free at the data folder | `warn`: free disk; the first Palworld install downloads about 4.9 GB |
| `core-id` | The data folder's stored id equals `GW_CORE_ID`, and no container labelled `main` has another name | Use the id the folder holds, or another data folder |
| `orphan-resources` | Every container and volume labelled `main` has an instance | The row names them and the fix; do not delete before reading it |

The panel shows the same rows on Settings, under Host doctor. Done when every row is `ok`; record the output in the
[walk-through](mvp-walkthrough.md).

## Uninstall

Removes the prod stack, every server it created **and their worlds**. Nothing can be recovered afterwards: copy out any
world you want first ([update.md](update.md) has the manual backup). Run on the host, in this order, so Core does not
recreate what you remove:

```sh
sudo docker compose -f /opt/gamewarden/compose.yaml down              # stop Core first
L=io.github.vinh466.gamewarden.core=main                              # the label on everything Core main created
docker ps -aq --filter label=$L | xargs -r sudo docker stop -t 150    # let the game save and stop
docker ps -aq --filter label=$L | xargs -r sudo docker rm
docker volume ls -q --filter label=$L | xargs -r sudo docker volume rm   # deletes the worlds
sudo rm -rf /opt/gamewarden                                           # Core's database, .env and tokens
docker images --format '{{.Repository}}:{{.Tag}}' | grep '^ghcr.io/vinh466/gamewarden/' | xargs -r sudo docker rmi
```

Check: `docker ps -a --filter label=$L` and `docker volume ls --filter label=$L` list nothing, and port 8380 is free
(`ss -ltn | grep 8380` prints nothing).

The dev stack the same way, with `/opt/gamewarden-dev` and `L=io.github.vinh466.gamewarden.core=dev`, after
`sudo systemctl disable --now gamewarden-dev-pull.timer` and
`sudo rm /etc/systemd/system/gamewarden-dev-pull.{service,timer} && sudo systemctl daemon-reload`.

Host settings stay until you undo them: the way back of step 1a and 1b, and any `ufw` rule for the panel
(`sudo ufw status numbered`, then `sudo ufw delete <number>`).
