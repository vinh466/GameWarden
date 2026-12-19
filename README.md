# GameWarden

A small, self-hosted warden for Steam dedicated game servers. It runs on one Linux host with Docker, runs each game
server in its own container, keeps it in the state you asked for (restarts it after a crash or a reboot), and lets you
run it from a web panel. Palworld is the first supported game.

> [!WARNING]
> **Early and unstable.** GameWarden is in active development and changes often. Releases may break the previous one,
> settings and APIs may change without notice, and there are known bugs
> ([open issues](https://github.com/vinh466/GameWarden/issues)). Back up any world you care about yourself; automatic
> backups do not exist yet. Keep the panel on a LAN or a VPN: it speaks plain HTTP.
>
> Current state: [roadmap](docs/plans/roadmap.md). What each release contains: [releases](https://github.com/vinh466/GameWarden/releases).

## What it does

- Create, install, start, stop, restart and delete game servers from a browser (English and Vietnamese, works on a
  phone).
- Live console, jobs with their logs, an activity history.
- Daily scheduled restart and an hourly game update check.
- Read-only access for AI agents over MCP.

## Quick start (try it on one machine)

You need Linux with Docker Engine and the Compose plugin, and your user in the `docker` group. Pick a release `V` on
the [releases page](https://github.com/vinh466/GameWarden/releases).

```sh
V=0.5.0
sudo install -d -o 1000 -g 1000 -m 700 /opt/gamewarden /opt/gamewarden/data
sudo install -d -m 755 /etc/systemd/system/docker.service.d      # Core reads Docker's stop timeout from here
base=https://github.com/vinh466/GameWarden/releases/download/v$V
sudo curl -fsSL -o /opt/gamewarden/compose.yaml "$base/compose.yaml"
sudo curl -fsSL -o /opt/gamewarden/.env "$base/env.example"
sudo chmod 600 /opt/gamewarden/.env
sudo sed -i -e "s/^GW_IMAGE_VERSION=.*/GW_IMAGE_VERSION=$V/" \
  -e "s/^DOCKER_GID=.*/DOCKER_GID=$(getent group docker | cut -d: -f3)/" /opt/gamewarden/.env
sudoedit /opt/gamewarden/.env    # GW_BIND: the host's LAN address (127.0.0.1 = this machine only); GW_PUBLIC_HOST: the address players use
sudo docker compose -f /opt/gamewarden/compose.yaml up -d
docker logs gamewarden-core 2>&1 | grep 'First-run setup token'
```

Then:

1. Open `http://<GW_BIND address>:8380/`, enter the setup token, and create your account.
2. **New server** → Palworld → create. The first install downloads about 5 GB.
3. Start it and join from the game at `<GW_PUBLIC_HOST>:8211`.

If the panel does not open from another machine and `ufw` is active, allow the port:
`sudo ufw allow from 192.168.0.0/16 to any port 8380 proto tcp`. Something wrong: `docker logs gamewarden-core` and
`docker exec gamewarden-core gw doctor`.

The full install (host settings that protect worlds on shutdown, checksums, the dev stack, agent access) is
[docs/ops/install.md](docs/ops/install.md). To remove everything, see
[Uninstall](docs/ops/install.md#uninstall).

## Documentation

| Topic                                      | Where                                                          |
| ------------------------------------------ | -------------------------------------------------------------- |
| Vision, goals, non-goals                   | [docs/product/vision.md](docs/product/vision.md)               |
| Requirements                               | [docs/product/requirements/](docs/product/requirements/)       |
| Supported games                            | [docs/product/games/](docs/product/games/)                     |
| Architecture                               | [docs/architecture/overview.md](docs/architecture/overview.md) |
| Host runbooks (install, update, uninstall) | [docs/ops/](docs/ops/README.md)                                |
| Decisions                                  | [docs/decisions/](docs/decisions/)                             |
| Contributing (humans and agents)           | [AGENTS.md](AGENTS.md)                                         |
