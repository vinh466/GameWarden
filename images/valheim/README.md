# Valheim dedicated server image

Runs the Valheim dedicated server (Steam app 896660) in a container. Built and maintained by GameWarden
([ADR-0005](../../docs/decisions/0005-own-game-images.md)) and usable on its own: configured by environment variables
and volumes, stopped gracefully by `docker stop`.

- Base: `debian:trixie-slim` pinned by digest. SteamCMD from Valve, installed in the image. `tini` is PID 1.
- Runs as user `steam` (uid 1000), never root.
- Tested with Valheim build 27032955 (`l-1.0.32`) on Linux x86_64, 2026-12-07
  ([S1 note](../../docs/research/2026-12-07-s1-game-images.md)).

## What happens on start

1. Checks the environment; a bad value stops the container with an `ERROR:` line and exit code 1.
2. Installs or updates the server with SteamCMD (anonymous login) into `/opt/valheim`, unless `UPDATE_ON_START=0`
   and the server is already installed. The first install downloads about 2.2 GB.
3. If SteamCMD fails with a stale app manifest (`state is 0x…6 after update job`), moves
   `steamapps/appmanifest_896660.acf` aside as `….stale-<time>` and retries once with `validate`. On any failure it
   prints the end of SteamCMD's `stderr.txt` and `content_log.txt` as `[steamcmd-log]` lines.
4. Starts `valheim_server.x86_64` with arguments rendered from the environment. The server's output is the container
   log.
5. Marks the server ready when the log shows `Opened Steam server`; the health check turns `healthy` after that.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `SERVER_PASSWORD` | none, required | At least 5 characters and not part of `SERVER_NAME` (Valheim's rule) |
| `SERVER_NAME` | `GameWarden Valheim` | `-name` |
| `WORLD_NAME` | `Dedicated` | `-world`; the world folder under `/data/worlds_local/` |
| `SERVER_PORT` | `2456` | `-port`; the server also uses `SERVER_PORT + 1` |
| `SERVER_PUBLIC` | `0` | `-public 1` lists the server in Steam's public server browser |
| `SAVE_INTERVAL` | `1800` | `-saveinterval`, seconds between autosaves |
| `CROSSPLAY` | `0` | Adds `-crossplay`; not tested, see below |
| `UPDATE_ON_START` | `1` | Run SteamCMD on every start; `0` skips it once the server is installed |
| `STOP_SIGNAL` | `INT` | Signal sent to the server on stop: `INT` or `TERM` (both save on build 27032955) |
| `READY_PATTERN` | `Opened Steam server` | Regular expression for the ready line |
| `SERVER_ARGS` | empty | Extra arguments, split on spaces |

Boolean variables accept `1`, `true`, `yes`, `on`. The password is passed on the command line, so it is visible to
anyone who can list processes in the container.

## Volumes

| Path | Holds | Notes |
| --- | --- | --- |
| `/opt/valheim` | Server files and SteamCMD's app manifest and depot state (`steamapps/`) | About 2.2 GB; re-downloadable, but keeping it makes starts fast |
| `/data` | Saves (`-savedir`): `worlds_local/<world>/`, `adminlist.txt`, `bannedlist.txt`, `permittedlist.txt` | Back this up |

Both must be writable by uid 1000. Named volumes are set up correctly by Docker; a bind mount needs
`chown 1000:1000` first.

## Ports

| Port | Protocol | Use |
| --- | --- | --- |
| `SERVER_PORT` (2456) | UDP | Game; bound once the world is loaded |
| `SERVER_PORT + 1` (2457) | UDP | Bound at start; Steam query port according to v1, not verified here |
| `SERVER_PORT + 2` (2458) | UDP | Not bound without crossplay; published here for crossplay later |

Publish the same port numbers on the host (`-p 2456-2458:2456-2458/udp`); other host ports were not tested.

## Stopping

`docker stop` sends `SIGTERM` to the entrypoint, which sends `STOP_SIGNAL` to the server. The server saves the world
and exits 0; the container exits 0. Measured on a new, small world: about 5 s. Larger worlds take longer, so give it
room: `docker stop -t 60` or `stop_grace_period: 60s` in Compose. A stop during the SteamCMD phase ends SteamCMD and
exits with code 143.

The server reads no commands from stdin; there is no console, RCON or REST API.

## Readiness and resources

- Start to ready: about 70 s with an installed server and an existing world, plus about 8 s for the SteamCMD update
  check, plus world generation for a new world (about 35 s) and the first download (about 70 s on the test machine).
- Idle with no players: about 1.3 GiB RAM and half of one CPU core (measured locally on the dev machine).
- The health check has a 10-minute start period to cover the first download.

## Usage

```sh
docker build -t valheim:dev images/valheim
docker run -d --name valheim \
  -p 2456-2458:2456-2458/udp \
  -v valheim-server:/opt/valheim -v valheim-data:/data \
  -e SERVER_NAME="Friends" -e WORLD_NAME=Midgard -e SERVER_PASSWORD=change-me \
  --stop-timeout 60 \
  valheim:dev
docker logs -f valheim     # wait for "Server is ready"
docker stop valheim        # saves the world
```

Compose:

```yaml
services:
  valheim:
    image: valheim:dev
    ports: ["2456-2458:2456-2458/udp"]
    volumes: ["valheim-server:/opt/valheim", "valheim-data:/data"]
    environment:
      SERVER_NAME: Friends
      WORLD_NAME: Midgard
      SERVER_PASSWORD: change-me
    stop_grace_period: 60s
    restart: unless-stopped
volumes:
  valheim-server:
  valheim-data:
```

## Known limits

- Crossplay is untested: the server logs `DllNotFoundException: libParty.so` at start even without `-crossplay`.
- No mods (BepInEx), no scheduled updates and no backups in the image; GameWarden Core does those.
- Built and tested for linux/amd64 only.
- SteamCMD is downloaded at build time; before the image is published it moves to the first start, so the published
  image holds no Valve software ([Q-010](../../docs/questions.md#q-010-may-a-published-image-contain-steamcmd)).

## Credits

Written for GameWarden. Ideas, not code, from `community-valheim-tools/valheim-server-docker` (Apache-2.0) and
`mbround18/valheim-docker` (BSD-3-Clause), surveyed in the
[S5 note](../../docs/research/2026-12-07-s5-existing-images.md). SteamCMD (Valve) is downloaded into the image at build
time; the Valheim server (Iron Gate) is downloaded into the `/opt/valheim` volume at start. Neither is stored in this
repository.
