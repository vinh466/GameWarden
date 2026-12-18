# Palworld dedicated server image

Runs the Palworld dedicated server (Steam app 2394010) in a container. Built and maintained by GameWarden
([ADR-0005](../../docs/decisions/0005-own-game-images.md)) and usable on its own: configured by environment variables
and volumes, stopped gracefully by `docker stop`.

- Base: `debian:trixie-slim` pinned by digest. `tini` is PID 1. Runs as user `steam` (uid 1000), never root.
- Holds no Valve or Pocketpair software: SteamCMD and the server are downloaded into the `/opt/palworld` volume on
  the first start ([Q-010](../../docs/questions.md#q-010-may-a-published-image-contain-steamcmd)).
- Tested with Palworld build 27199143 (the server reports `v1.1.0.106683`) on Linux x86_64, 2026-12-15; first
  checked on build 25247047 (`v1.0.5.102999`, S6 note)
  ([S6 note](../../docs/research/2026-12-15-s6-palworld-image.md)).

## Quick start

The image is public on GHCR as `ghcr.io/vinh466/gamewarden/palworld:<version>` (releases:
[GitHub Releases](https://github.com/vinh466/GameWarden/releases)). To build it yourself instead:
`docker build -t gamewarden-palworld:dev images/palworld` and use that name as the image.

For a few friends on one host. Put the passwords in a `.env` file next to `compose.yaml`:

```sh
SERVER_PASSWORD=pick-a-join-password
ADMIN_PASSWORD=pick-a-long-admin-password
```

`compose.yaml` (the same as [compose.example.yaml](compose.example.yaml)):

```yaml
services:
  palworld:
    image: ghcr.io/vinh466/gamewarden/palworld:0.1.0 # pin the version; `latest` moves with every release
    container_name: palworld # the maintenance helpers (extras/) look for this name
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
docker compose pull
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

## Commands

The image puts three commands on `PATH` for `docker exec` (GameWarden Core uses them) and for maintenance. They run as
`steam`, read the container's environment, and finish within 180 s (`timeout -s KILL 170` inside; for tests,
`GW_UPDATE_CHECK_TIMEOUT` overrides `gw-update-check`'s limit). Error messages go to stderr and stdout is one line, or
nothing for `gw-announce`.

| Command | Does | Exit codes |
| --- | --- | --- |
| `gw-update-check` | Prints `{"installed":"<build id>","available":"<build id>"}`: the installed build from SteamCMD's app manifest and the latest public build from SteamCMD `app_info_print` (after removing SteamCMD's app-info cache) | 0 up to date, 10 update available, 1 error or unknown |
| `gw-players` | Prints the number of players online from `GET /v1/api/players` | 0, or 1 when the REST API does not answer |
| `gw-announce MESSAGE` | Broadcasts `MESSAGE` through `POST /v1/api/announce`; at most 200 characters, JSON-escaped | 0 sent, 1 error |

- The admin password is read from `ADMIN_PASSWORD` in the container's environment and given to `curl` on stdin
  (`curl -K -`), so it never appears on a command line or in the log.
- `gw-update-check` exits 1 (unknown) when `UPDATE_ON_START` is off (`0`, `false`, `no`, `off`): a restart would not
  update the server, so an update job would loop.
- The image carries the contract label `io.github.vinh466.gamewarden.contract=1`, which Core checks before it creates a
  container.

```sh
docker exec palworld gw-update-check
docker exec palworld gw-players
docker exec palworld gw-announce "Server restarts in 10 min"
```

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

- **The game's own backups.** With `BACKUP_SAVE_DATA=1` the game copies the world into
  `/data/SaveGames/0/<world id>/backup/world/<YYYY.MM.DD-HH.MM.SS>/` (`Level.sav`, `LevelMeta.sav`, `Players/`; the time
  is the container's clock, UTC) at saves, and deletes older copies by a rule that is not documented. In the IMG-OPS
  test (2026-12-15, no players) it made one at every autosave, about every 30 s, and thinned them out within minutes.
  They live on the same volume, so they do not survive losing it.
- **Delivering them off the volume** (owner, 2026-12-15: GameWarden relies on the game's backups and only delivers
  them outside). `gw-palworld backup` ([Maintenance helpers](#maintenance-helpers)) copies the newest finished copy into
  `BACKUP_DIR` as `palworld-<YYYYMMDD-HHMMSS>-<world id>.tar.gz`, checks that the archive opens and holds `Level.sav`,
  and keeps the newest `BACKUP_KEEP`. It runs while the server runs: it reads the data volume read-only from a
  throwaway `debian:trixie-slim` container, never touches the live `Level.sav`, and takes only a copy whose files
  have all been untouched for `BACKUP_SETTLE` seconds (60), so never one the game is still writing. If the game
  deletes the copy while it is read, the run fails and leaves nothing behind; the next run takes a newer one.
- **Fallback: the whole data volume, with the server stopped.** Check that the stop logged
  `Palworld exited with code 0` before you copy; any other code means the last minutes may not be saved. The commands
  use the fixed volume name `palworld-data` from the Compose example (`docker volume ls` shows yours):

  ```sh
  docker compose stop palworld
  docker compose logs --tail 5 palworld          # look for "Palworld exited with code 0"
  f=palworld-data-$(date +%Y%m%d-%H%M).tar.gz
  docker run --rm -v palworld-data:/data:ro -v "$PWD":/backup debian:trixie-slim tar -czf "/backup/$f" -C /data .
  tar -tzf "$f" | grep -q 'SaveGames/0/.*/Level.sav' && echo OK   # no OK: the archive holds no world
  docker compose start palworld
  ```

- Restore a delivered game backup. It replaces the world's `Level.sav`, `LevelMeta.sav` and `Players/`; the world's
  `backup/` folder and the config stay. Players who first joined after that backup start again as new characters.

  ```sh
  f=/var/backups/palworld/palworld-YYYYMMDD-HHMMSS-WORLDID.tar.gz      # the archive to restore
  w=WORLDID                                                          # the world id from its name
  docker compose stop palworld                                       # 1. stop; check the exit code as above
  tar -tzf "$f" | grep -q '/Level.sav$' && echo OK                   # 2. no OK: stop here
  docker run --rm -v palworld-data:/data:ro -v "$PWD":/backup debian:trixie-slim \
    tar -czf "/backup/palworld-data-before-restore-$(date +%Y%m%d-%H%M).tar.gz" -C /data .   # 3. safety copy
  docker run --rm -v palworld-data:/data -v "$(dirname "$f")":/in:ro debian:trixie-slim sh -euc "
    d=/data/SaveGames/0/$w; test -d \$d
    rm -rf \$d/Level.sav \$d/LevelMeta.sav \$d/Players
    tar -xzf '/in/$(basename "$f")' -C \$d --strip-components=1 && chown -R 1000:1000 \$d"   # 4.
  docker compose start palworld                                      # 5. start, then check the world:
  docker compose logs palworld | grep worldguid                      #    the world id you expect
  ```

- Restore a whole-volume archive, checking before anything is deleted:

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
  server before it starts. Players need the same game version as the server. `gw-palworld update` does this
  only when Steam has a newer build, with a countdown for players online ([Maintenance helpers](#maintenance-helpers)).
- **The image:** rebuild or pull, then `docker compose up -d`. The world stays on `/data`.

## Host settings (reboot safety)

A stop needs up to 150 s (see [Stopping](#stopping)), and a signal alone does not save. When the host shuts down,
`dockerd` stops each running container with that container's own stop timeout, which Compose sets from
`stop_grace_period` (`docker inspect -f '{{.Config.StopTimeout}}' <container>` shows 150). Two host settings can cut
that short ([S4 note](../../docs/research/2026-12-07-s4-host-shutdown.md), facts 8–11):

- **`live-restore` must be off.** With it on, `dockerd` exits at shutdown without stopping containers, and the game is
  killed with the host without saving. Docker's default is off, but a host may have turned it on; check, and if
  `/etc/docker/daemon.json` has `"live-restore": true`, set it to `false` (see
  [daemon.json.example](extras/systemd/daemon.json.example)) or remove the key, then `sudo systemctl restart docker`
  (this stops the server gracefully and, with `restart: unless-stopped`, starts it again).
- **`docker.service` needs more than 90 s to stop.** The packaged unit uses systemd's default stop timeout (90 s) with
  `KillMode=process`: when it runs out, systemd kills `dockerd` alone and the game is killed later without saving.
  The drop-in [docker-timeout.conf](extras/systemd/docker-timeout.conf) raises it to 180 s.

```sh
docker info --format '{{.LiveRestoreEnabled}}'                     # must print false
sudo install -D -m 644 images/palworld/extras/systemd/docker-timeout.conf \
  /etc/systemd/system/docker.service.d/gw-timeout.conf
sudo systemctl daemon-reload                                       # no Docker restart needed
systemctl show docker.service -p TimeoutStopUSec                   # TimeoutStopUSec=3min
```

Then prove it once with a real reboot while the server runs (`sudo reboot`). After the boot, the container log from
before the reboot shows the save and a clean exit, and the server loads the same world:

```sh
docker compose logs palworld | grep -E 'Got SIGTERM|Save request answered|Palworld exited with code'
#   ... Palworld exited with code 0 ... s after the stop signal   (any other code: the save was cut short)
docker compose logs palworld | grep worldguid                      # the same world id after the boot
```

Not yet done on the target host. A power cut is not covered: the world keeps its last autosave.

## Maintenance helpers

Until GameWarden Core runs, [extras/gw-palworld](extras/gw-palworld) (one bash script) and the systemd timers in
[extras/systemd/](extras/systemd/) do the routine jobs on the host. They run outside the image on purpose: the image
holds no schedulers or backups ([S5 note](../../docs/research/2026-12-07-s5-existing-images.md)). They talk to the
server through the REST API with `docker exec`; the admin password is read inside the container and never appears on
the host command line or in the log.

| Command | What it does |
| --- | --- |
| `gw-palworld players` | Prints the number of players online |
| `gw-palworld announce MESSAGE` | Broadcasts a message in game |
| `gw-palworld update-check` | Prints the installed build (from SteamCMD's app manifest) and the latest public build (SteamCMD `app_info_print` in the container, after removing SteamCMD's app-info cache, which can show an old build). Exit 0: up to date; 10: update available; other: error |
| `gw-palworld update` | If an update is available: restart, which updates (needs `UPDATE_ON_START=1`); checks that the new build is installed |
| `gw-palworld restart [REASON]` | Restarts gracefully and waits for `healthy` |
| `gw-palworld backup` | Delivers the newest game backup off the volume ([Backups](#backups)) |

- Before `update` and `restart`, if players are online, it announces `Server restarts in N min …` at
  `ANNOUNCE_MINUTES` (10), 5 and 1 minutes, and restarts early once everybody has left. A restart is
  `docker restart -t RESTART_GRACE` (150): the stop goes through the entrypoint's save and shutdown, the start runs
  SteamCMD. It logs whether the stop ended with `Palworld exited with code 0`, waits for `healthy` (up to 15 min, for
  a download) and logs the downtime.
- `update` and `restart` take a lock, so they never run at once; a timer's `update` skips while a restart runs.
- Measured locally on the dev machine (IMG-OPS, 2026-12-15, build 27199143, which the server reports as
  `v1.1.0.106683`; idle new world): `update-check` 12 s; a restart 27–36 s from the command to `healthy`; a simulated
  update (SteamCMD downloaded nothing) 28 s.

Install, as root (the helpers need Docker; a user in the `docker` group also works, and is as powerful as root):

```sh
sudo install -m 755 images/palworld/extras/gw-palworld /usr/local/bin/gw-palworld
sudo install -m 644 images/palworld/extras/systemd/gw-palworld.env.example /etc/gw-palworld.env
sudoedit /etc/gw-palworld.env          # CONTAINER (palworld with the Quick start compose), BACKUP_DIR
sudo gw-palworld players && sudo gw-palworld update-check && sudo gw-palworld backup   # try it once
sudo install -m 644 images/palworld/extras/systemd/gw-palworld-*.service \
  images/palworld/extras/systemd/gw-palworld-*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now gw-palworld-update.timer gw-palworld-restart.timer gw-palworld-backup.timer
systemctl list-timers 'gw-palworld-*'  # the next run of each
journalctl -u gw-palworld-update.service -u gw-palworld-restart.service -u gw-palworld-backup.service
```

| Timer | When | Runs |
| --- | --- | --- |
| `gw-palworld-update.timer` | Every 30 min, at :15 and :45 | `gw-palworld update` |
| `gw-palworld-restart.timer` | Daily 05:00 `Asia/Ho_Chi_Minh` | `gw-palworld restart` (also updates) |
| `gw-palworld-backup.timer` | Daily 05:30 `Asia/Ho_Chi_Minh`, caught up after boot | `gw-palworld backup` |

- **Change a time or the time zone:** `sudo systemctl edit gw-palworld-restart.timer`, then add an empty line to
  clear the old time and the new one (`timedatectl list-timezones` lists zones):

  ```ini
  [Timer]
  OnCalendar=
  OnCalendar=*-*-* 04:00:00 Europe/Berlin
  ```

- **Turn one off:** `sudo systemctl disable --now gw-palworld-restart.timer` (the others keep running).
- **Run as a user in the `docker` group:** `sudo systemctl edit gw-palworld-backup.service` with `[Service]`
  `User=<name>`; that user must be able to write `BACKUP_DIR`. Do the same for the other two services.
- **Remove:** disable the three timers, then delete the units from `/etc/systemd/system/`,
  `/usr/local/bin/gw-palworld` and `/etc/gw-palworld.env`.

## Version notes

- **0.2.0** — data contract: `Update in place`. Adds `gw-update-check`, `gw-players` and `gw-announce` and the contract
  label `io.github.vinh466.gamewarden.contract=1`. Volumes and environment variables are unchanged.
- **0.1.0** — first release.

## Known limits

- One player has joined a server from this image (0.2.0, on a LAN, 2026-12-18); the S6 test covered install,
  settings, REST, stop and world reload.
- No mods, no Discord. Scheduled updates, restarts and backup delivery are host-side helpers
  ([Maintenance helpers](#maintenance-helpers)) until GameWarden Core does them.
- The countdown has been tested only with nobody online (forced with `ANNOUNCE_ALWAYS=1`).
- `WorldOption.sav` handling is untested.
- The server's crash reporter (Sentry, shipped in the game) contacts `sentry.io` when the server exits and, on recent
  builds, every few seconds while it runs, which fills the console (GF-PALWORLD-012, issue #91); the image does not
  change that yet.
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
