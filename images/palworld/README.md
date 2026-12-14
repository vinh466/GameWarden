# Palworld dedicated server image

Runs the Palworld dedicated server (Steam app 2394010) in a container. Built and maintained by GameWarden
([ADR-0005](../../docs/decisions/0005-own-game-images.md)) and usable on its own: configured by environment variables
and volumes, stopped gracefully by `docker stop`.

- Base: `debian:trixie-slim` pinned by digest. `tini` is PID 1. Runs as user `steam` (uid 1000), never root.
- Holds no Valve or Pocketpair software: SteamCMD and the server are downloaded into the `/opt/palworld` volume on
  the first start ([Q-010](../../docs/questions.md#q-010-may-a-published-image-contain-steamcmd)).
- Tested with Palworld build 25247047 (the server reports `v1.0.5.102999`) on Linux x86_64, 2026-12-15
  ([S6 note](../../docs/research/2026-12-15-s6-palworld-image.md)).

## Quick start

For a few friends on one host. Put the passwords in a `.env` file next to `compose.yaml`:

```sh
SERVER_PASSWORD=pick-a-join-password
ADMIN_PASSWORD=pick-a-long-admin-password
```

`compose.yaml` (the same as [compose.example.yaml](compose.example.yaml)):

```yaml
services:
  palworld:
    image: gamewarden-palworld:dev
    ports:
      - "8211:8211/udp" # game only; never publish 8212 (REST API) or 25575 (RCON)
    volumes:
      - palworld-server:/opt/palworld
      - palworld-data:/data
    environment:
      SERVER_NAME: Friends
      SERVER_PASSWORD: ${SERVER_PASSWORD:?set SERVER_PASSWORD in .env}
      ADMIN_PASSWORD: ${ADMIN_PASSWORD:?set ADMIN_PASSWORD in .env}
      MAX_PLAYERS: "5"
      CROSSPLAY_PLATFORMS: "(Steam)"
    stop_grace_period: 150s
    restart: unless-stopped
    # Palworld recommends 16 GB of RAM; a limit stops it from taking the whole host.
    # mem_limit: 12g
# Fixed names, so backup commands find the volumes (Compose would prefix them with the project name).
volumes:
  palworld-server:
    name: palworld-server
  palworld-data:
    name: palworld-data
```

```sh
docker build -t gamewarden-palworld:dev images/palworld
docker compose up -d
docker compose logs -f palworld   # wait for "Server is ready"
```

Players join by IP with the host's address and port 8211 and the server password. No client has joined a server from
this image yet (see Known limits).

## What happens on start

1. Checks the environment; a bad value stops the container with an `ERROR:` line and exit code 1.
2. Makes `/opt/palworld/Pal/Saved` a link to `/data`, so saves and config live on the data volume.
3. If SteamCMD is not in `/opt/palworld/steamcmd`, downloads it from Valve (`media.steampowered.com`) into a temporary
   folder, moves it into place, and lets it update itself.
4. Installs or updates the server with SteamCMD (anonymous login) into `/opt/palworld`. With `UPDATE_ON_START=0` it
   skips this when the server is fully installed: the server binary is there and SteamCMD's app manifest says
   `"StateFlags" "4"`. The first install downloads about 4.9 GB.
5. If SteamCMD fails with `Missing configuration`, retries once. If it fails with a stale app manifest
   (`state is 0x…6 after update job`), moves `steamapps/appmanifest_2394010.acf` aside as `….stale-<time>` and retries
   once with `validate`. On any failure it prints the end of SteamCMD's `stderr.txt` and `content_log.txt` as
   `[steamcmd-log]` lines. If SteamCMD still fails (for example Steam is down) but a complete install is there, it logs
   `WARNING: SteamCMD failed; starting the installed build <id>` and starts that build; otherwise it stops with exit 1.
6. Writes `/data/Config/LinuxServer/PalWorldSettings.ini` from the game's `DefaultPalWorldSettings.ini` and the
   environment. This happens on **every** start, so edits to that file are lost; set values by environment instead.
7. Starts the server, without the passwords in its environment. Its output is the container log.
8. Logs `Server is ready` once `GET /v1/api/info` answers; the health check turns `healthy` at the same point. If the
   REST API has not answered 5 minutes after the server started, it logs
   `ERROR: REST API not reachable after 5 min; docker stop will NOT save the world` once and keeps trying.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `ADMIN_PASSWORD` | none, required | `AdminPassword`; guards the REST API the image uses to save and stop the server |
| `SERVER_PASSWORD` | game default (empty) | `ServerPassword`, needed to join; set only when not empty. With neither this nor `PAL_ServerPassword`, anyone who reaches the port can join (a warning is logged) |
| `SERVER_NAME` | `GameWarden Palworld` | `ServerName` |
| `SERVER_DESCRIPTION` | game default (empty) | `ServerDescription`; set only when not empty |
| `SERVER_PORT` | `8211` | `-port=` and `PublicPort`; game port, UDP |
| `MAX_PLAYERS` | `32` | `-players=` and `ServerPlayerMaxNum`, 1 to 32 |
| `CROSSPLAY_PLATFORMS` | game default `(Steam,Xbox,PS5,Mac)` | `CrossplayPlatforms`, such as `(Steam)` |
| `BACKUP_SAVE_DATA` | `1` | `bIsUseBackupSaveData`, the game's own rolling backup |
| `PAL_<Key>` | none | Sets any `OptionSettings` key, for example `PAL_ExpRate=2.0`, `PAL_Difficulty=Normal` |
| `UPDATE_ON_START` | `1` | Run SteamCMD on every start; `0` skips it while the server is fully installed |
| `SERVER_ARGS` | empty | Extra server arguments, split on spaces, such as `-publiclobby` |
| `SAVE_TIMEOUT` | `60` | Seconds to wait for the answer to the REST save on stop |
| `SHUTDOWN_TIMEOUT` | `30` | Seconds to wait for the server to exit after the REST shutdown |

- Boolean variables accept `1`, `true`, `yes`, `on` and `0`, `false`, `no`, `off`.
- A `PAL_` value keeps the type of the key's default: plain text for a quoted string (the image adds the quotes),
  `True`/`False` (or 1/0), a number, a list such as `(Steam,Xbox)` (words of letters, digits and `_`, separated by
  commas), or a single word. A key whose default is empty, such as `DenyTechnologyList`, takes a single word or such a
  list. A wrong type stops the container with an `ERROR:` line. A key that is not in `DefaultPalWorldSettings.ini` is
  ignored with a warning.
- The named variables win over `PAL_` ones. `RESTAPIEnabled=True`, `RESTAPIPort=8212` and `RCONEnabled=False` are
  always set: the image needs the REST API, and RCON is deprecated by Pocketpair. If a game build drops one of those
  keys, the container stops with an `ERROR:` line rather than run a server it cannot save on stop.
- Values must not contain `"`, `\` or line breaks; they would break the settings line.
- The passwords end up in `/data/Config/LinuxServer/PalWorldSettings.ini` in plain text, as the game requires. They are
  not passed to the server process's environment.
- If a world has a `WorldOption.sav` (made by tools that copy settings from a single-player world), the game is said to
  read world settings from it instead of `PalWorldSettings.ini`; the image logs a warning. Not tested.

## Volumes

| Path | Holds | Notes |
| --- | --- | --- |
| `/opt/palworld` | SteamCMD (`steamcmd/`), server files, SteamCMD's app manifest (`steamapps/`) | About 4.9 GB; re-downloadable, keeping it makes starts fast |
| `/data` | `Pal/Saved`: `SaveGames/0/<world id>/` (the world, `Players/`, `backup/`), `Config/LinuxServer/` | Back this up |

Both must be writable by uid 1000. Named volumes are set up correctly by Docker; a bind mount needs
`chown 1000:1000` first. Replacing the `/opt/palworld` volume (or the image) keeps the world: the same world id is
loaded from `/data`.

The Compose example gives the volumes fixed names (`name: palworld-server`, `name: palworld-data`). Without them
Compose prefixes the project name (such as `myproject_palworld-data`), and a `docker run -v palworld-data:/data`
backup would quietly create and archive a new, empty volume.

## Ports

| Port | Protocol | Use |
| --- | --- | --- |
| `SERVER_PORT` (8211) | UDP | Game. Publish this one |
| 27015 | UDP | Bound by the server; its use (likely the Steam query port) is not checked. Not needed for joining by IP |
| 8212 | TCP | REST API, listening on all interfaces **inside** the container. Do not publish it |

The REST API uses HTTP Basic auth with the admin password over plain HTTP, and Pocketpair says it is not designed to be
exposed to the internet. It can save, shut down, kick and ban. The image uses it from inside the container; anything
else that needs it should run on the same Docker network or use `docker exec`. RCON is off.

## Stopping

`docker stop` sends `SIGTERM` to the entrypoint, which:

1. calls `POST /v1/api/save` and waits for its HTTP answer (up to `SAVE_TIMEOUT`); the answer came in about 0.1 s in
   the test, and whether the save is complete on disk by then is not documented;
2. calls `POST /v1/api/shutdown` with a 1-second wait and a message to players, even if the save call failed (the
   shutdown also saved in the test);
3. waits for the server to exit (up to `SHUTDOWN_TIMEOUT`), then exits with the server's code, 0 on a clean stop.

If the shutdown call fails or the server is still running, it sends `SIGINT` (after 5 s if the save call had
answered), then `SIGTERM` 15 s later. **A signal alone does not save** on this build: the server exits with code 130
and the world keeps its last save. The game's `AutoSaveSpan` default is `30.000000`; that it means seconds is not
documented (the first save of a new world came 43 s after ready). The container then exits non-zero.

Measured on a new, small world with no players: about 4 s. The worst case before the last fallback is
`SAVE_TIMEOUT` + 10 + 5 + `SHUTDOWN_TIMEOUT` + 15 s, about 120 s with the defaults. Docker kills the container when the
grace period ends, so keep `SAVE_TIMEOUT + SHUTDOWN_TIMEOUT + 40` below it: the example uses
`stop_grace_period: 150s` (Compose) or `docker stop -t 150`.

Other cases:

- A stop during the SteamCMD phase ends SteamCMD and exits 143; a stop before the server started exits 0.
- A stop while the server is still booting (before the REST API is up) falls back to signals: the container exited
  130 or 139 within a few seconds, or 143 after about 18 s when the signal came in the server's first fraction of a
  second. Nothing is lost then, because nobody has played since the last stop.

## Readiness and resources

- Start to ready, installed server and existing world: about 12 s with `UPDATE_ON_START=0`, about 26 s with the
  SteamCMD update check. First start, including the SteamCMD download and the 4.9 GB install: about 2 min 50 s on the
  test machine.
- About 850 MiB RAM idle, no players, and about 40 % of one CPU core (measured locally on the dev machine). Pocketpair
  recommends 16 GB of RAM and 4 cores for a real server; memory grows with players and with the world.
- The health check calls `GET /v1/api/info` with the admin password every 15 s, with a 15-minute start period for the
  first download. Its access lines are left out of the log.

## Backups

- With `BACKUP_SAVE_DATA=1` the game keeps copies under `/data/SaveGames/0/<world id>/backup/world/<time>/`, made on
  saves; the game deletes older copies by a rule that is not documented. They live on the same volume, so they do not
  survive losing it.
- A copy off the volume, with the server stopped. Check that the stop logged `Palworld exited with code 0` before you
  copy; any other code means the last minutes may not be saved. The commands use the fixed volume name
  `palworld-data` from the Compose example (`docker volume ls` shows yours):

  ```sh
  docker compose stop palworld
  docker compose logs --tail 5 palworld          # look for "Palworld exited with code 0"
  f=palworld-data-$(date +%Y%m%d-%H%M).tar.gz
  docker run --rm -v palworld-data:/data:ro -v "$PWD":/backup debian:trixie-slim tar -czf "/backup/$f" -C /data .
  tar -tzf "$f" | grep -q 'SaveGames/0/.*/Level.sav' && echo OK   # no OK: the archive holds no world
  docker compose start palworld
  ```

- Restore, checking before anything is deleted:

  ```sh
  f=palworld-data-YYYYMMDD-HHMM.tar.gz                              # the archive to restore
  docker compose stop palworld                                      # 1. stop
  tar -tzf "$f" | grep -q 'SaveGames/0/.*/Level.sav' && echo OK     # 2. no OK: stop here
  docker run --rm -v palworld-data:/data:ro -v "$PWD":/backup debian:trixie-slim \
    tar -czf "/backup/palworld-data-before-restore-$(date +%Y%m%d-%H%M).tar.gz" -C /data .   # 3. safety copy
  docker run --rm -v palworld-data:/data -v "$PWD":/backup debian:trixie-slim \
    sh -c "find /data -mindepth 1 -delete && tar -xzf '/backup/$f' -C /data && chown -R 1000:1000 /data"   # 4.
  docker compose start palworld                                     # 5. start, then check the world:
  docker compose logs palworld | grep worldguid                     #    the world id you expect
  ```

## Updating

- **The game:** restart the container (`docker compose restart palworld`). With `UPDATE_ON_START=1` SteamCMD updates the
  server before it starts. Players need the same game version as the server.
- **The image:** rebuild or pull, then `docker compose up -d`. The world stays on `/data`.

## Known limits

- No player has joined a server from this image yet; the test covered install, settings, REST, stop and world reload.
- No mods, no scheduled updates, restarts or off-volume backups, no Discord; GameWarden Core does those later.
- `WorldOption.sav` handling is untested.
- The server's crash reporter (Sentry, shipped in the game) contacts `sentry.io` when the server exits; the image does
  not change that.
- Built and tested for linux/amd64 only.

## Credits and licences

Written for GameWarden under the repository's MIT licence. Ideas, not code, from
`thijsvanloef/palworld-server-docker` (MIT) and `jammsen/docker-palworld-dedicated-server` (MIT), surveyed in the
[S5 note](../../docs/research/2026-12-07-s5-existing-images.md); the stop sequence and the SteamCMD repair come from
GameWarden's own Valheim image.

- Palworld and its dedicated server are made by Pocketpair, Inc. The server is downloaded from Steam at start under
  Pocketpair's and Valve's terms; it is not stored in this repository or in the image.
- SteamCMD is Valve software, downloaded from Valve at start into the `/opt/palworld` volume; it is not stored in this
  repository or in the image.
