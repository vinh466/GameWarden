# Move the friends' world into GameWarden

Moves the world of the standalone Palworld server ([images/palworld/README.md](../../images/palworld/README.md),
Quick start) into a server that GameWarden Core runs. **`[A]` until it has been done once on the host.** Read
[the index](README.md) first; [install.md](install.md) must be finished and `gw doctor` all `ok`.

Why this order: the standalone server holds 8211/udp. GameWarden's install job starts the container once, so the old
server must be gone before the new one is created; created earlier, it would answer `port-conflict` or pick another
port and change the friends' address. The install job also makes a **new, empty world** in the new data volume; the
copy below replaces it with the old one.

Expect the friends to be locked out from the moment you stop the old server until the new one runs: the game files
download again (about 4.9 GB), then a start. Not measured on the host `[A]`; plan for about half an hour. Pull the
image first to shorten it.

## 0. Before anything changes

All of these only read.

```sh
cd <the standalone's folder, with its compose.yaml>
docker compose ps                                              # container "palworld" is Up [A: Quick start names]
docker volume ls | grep -E 'palworld-(data|server)'            # both volumes exist; the data one is the world
docker inspect palworld --format '{{range .Mounts}}{{.Name}} -> {{.Destination}}{{println}}{{end}}'
                                                               # palworld-data -> /data
sudo gw-palworld players                                       # 0 players online (say so in your group chat first)
docker inspect palworld --format '{{range .Config.Env}}{{println .}}{{end}}' | grep -vi password
```

The last command lists the settings without the passwords. GameWarden's Palworld adapter takes only these: server name,
description, maximum players, crossplay platforms, the game's own backups switch (`BACKUP_SAVE_DATA`), plus the secrets
`serverPassword` and `adminPassword`; the game port is 8211. **Anything else in the list** (`PAL_…` keys such as
`PAL_ExpRate`, `SERVER_ARGS`, `SERVER_PORT` other than 8211, `UPDATE_ON_START=0`, `SAVE_TIMEOUT`) cannot be set in
GameWarden today, and the world would run with other rules. If there is any, stop and decide with the agent first;
do not move.

Write down: `SERVER_NAME`, `SERVER_DESCRIPTION`, `MAX_PLAYERS`, `CROSSPLAY_PLATFORMS`, `BACKUP_SAVE_DATA`, and the old
`SERVER_PASSWORD` (from the standalone's `.env`). A GameWarden secret must be empty or at least 8 characters: a shorter
old password cannot be entered; pick a new one and tell the friends. A `mem_limit` in the old compose goes into
`GW_DEFAULT_MEMORY_LIMIT` ([install.md](install.md#3-the-prod-stack)) before step 2 (the install job creates the container).

Pre-pull the image the adapter pins (`image.version` in `adapters/palworld/adapter.json`; `0.1.0` when written), so the
install job skips the pull:

```sh
sudo docker pull ghcr.io/vinh466/gamewarden/palworld:0.1.0     # use the version the panel's create form names
docker run --rm -v palworld-data:/data:ro debian:trixie-slim du -sh /data     # the size; free disk must be at least 2x
df -h /var/lib/docker .                                        # room for the archive and the copy
```

## 1. Take the old server down

**1.1 Stop the old timers.** They would restart or update the old container behind your back. Disabling a timer does not
stop a service it already started, so check the services too: any that is not `inactive` is still running a helper that
could `docker restart palworld`. Wait for it to finish, or `sudo systemctl stop` that service, and check again before 1.2.

```sh
sudo systemctl disable --now gw-palworld-update.timer gw-palworld-restart.timer gw-palworld-backup.timer
systemctl list-timers 'gw-palworld-*'                          # none listed
systemctl is-active gw-palworld-update.service gw-palworld-restart.service gw-palworld-backup.service
                                                               # three lines "inactive"
```

Way back: `sudo systemctl enable --now` the same three timers.

**1.2 Stop the server and check it saved.**

```sh
docker compose stop palworld                                   # up to the compose file's stop_grace_period (150 s in the Quick start)
docker compose logs --tail 20 palworld | grep 'Palworld exited with code'    # must say code 0
```

Check: `code 0`. Any other code: the last minutes may not be saved. `docker compose start palworld`, re-enable the
timers, and stop here until you know why (a Docker stop timeout under 150 s is the usual cause; see install.md 1a).

**1.3 Archive the data volume.** This archive is your way back for the whole move.

```sh
f=palworld-data-$(date +%Y%m%d-%H%M).tar.gz
sudo docker run --rm -v palworld-data:/data:ro -v "$PWD":/backup debian:trixie-slim tar -czf "/backup/$f" -C /data .
tar -tzf "$f" | grep -q 'SaveGames/0/.*/Level.sav' && echo OK  # must print OK
tar -tzf "$f" | grep -m1 -oE 'SaveGames/0/[^/]+'               # the old world id: write it down
WORLD=$(tar -tzf "$f" | grep -m1 -oE 'SaveGames/0/[^/]+' | cut -d/ -f3); : "${WORLD:?no world id found}"; echo "$WORLD"
sha256sum "$f"; ls -l "$f"
```

Check: `OK`. Copy the archive to another disk or machine too.

**1.4 Remove the old container, keep its volumes.**

```sh
docker compose down                                            # never -v
docker volume ls | grep -E 'palworld-(data|server)'            # both still listed
ss -lun | grep ':8211 ' || echo 8211-free                      # must print 8211-free
```

`docker compose down` is needed rather than `stop`: a stopped container with `restart: unless-stopped` would start
again with Docker and take 8211 back. Way back (only before step 2 created the new server): in the same folder
`docker compose up -d`; the volumes hold the world.

## 2. Create the server in GameWarden

In the panel: **Create server**, pick Palworld, and set:

- Name: `NAME` (for example `palworld-main`).
- Settings: the old name, description, maximum players, crossplay platforms and game backups values.
- Ports: game `8211`. If the form suggests another port or shows a conflict, something still holds 8211: stop.
- Secrets: `serverPassword` = the old one; leave `adminPassword` empty (Core generates 24 characters; the panel's Secrets
  tab reveals it).
- **Start after install:** it is on by default in the form; turn it **off**.

Submit. The install job pulls, creates the container and both volumes, starts the game once, waits for health, stops it
and marks it installed; it makes a new world and takes minutes. Watch it on the Jobs page or with the agent
(`get_job`).

```sh
docker ps -a --filter name=gw-main-$NAME --format '{{.Names}} {{.Status}}'      # Exited (the install stopped it)
docker volume ls --filter label=io.github.vinh466.gamewarden.instance=$NAME     # ...-server and ...-data
```

Check: job `succeeded`, state `Stopped` (if it shows `Running`, **Stop** in the panel and check `exit code 0` before going on), desired stopped, container `Exited`, two volumes. Failed job: the panel shows
the error with the last container log lines; fix and **Install** again, nothing of the old world is at risk.

## 3. Copy the world

Check before emptying anything (all must hold; the new volume holds only the throwaway world):

```sh
: "${NAME:?}"; : "${WORLD:?set WORLD from step 1.3}"
NEW=gw-main-$NAME-data
docker volume inspect -f '{{index .Labels "io.github.vinh466.gamewarden.core"}} {{index .Labels "io.github.vinh466.gamewarden.instance"}}' "$NEW"
                                                               # must print: main <NAME>
docker inspect -f '{{.State.Status}}' gw-main-$NAME            # exited
docker run --rm -v "$NEW":/data:ro debian:trixie-slim ls /data/SaveGames/0    # one new world id, not the old one
```

Then:

```sh
sudo docker run --rm -v "$NEW":/data debian:trixie-slim find /data -mindepth 1 -delete   # empties the NEW volume only
sudo docker run --rm -v palworld-data:/from:ro -v "$NEW":/to debian:trixie-slim \
  sh -euc 'cp -a /from/. /to/ && chown -R 1000:1000 /to && diff -rq /from /to && echo COPY-OK'
docker run --rm -v "$NEW":/data:ro debian:trixie-slim ls /data/SaveGames/0     # must list exactly $WORLD
```

Check: `COPY-OK`, and the id listed equals `$WORLD` from 1.3. The old volume is mounted read-only and is not
touched. Way back if anything fails: the new volume is disposable; repeat the empty and copy steps, or delete the server
in the panel with purge and create it again. The old world remains in `palworld-data` and the archive.

## 4. Start and check

Panel: **Start**. Watch the state go `Starting` then `Running`, and:

```sh
docker logs gw-main-$NAME 2>&1 | grep -E 'Server is ready|worldguid'   # ready; the old world id
```

Check, in this order: the world id equals the old one; the panel's connect address is `<GW_PUBLIC_HOST>:8211`; a friend
joins with the old password and sees the world and their character; you stop and start once from the panel and the
world is still there (the stop job log says `exit code 0`). Record the time in the walk-through (REQ-AD-006).

If the world is wrong or missing: **Stop** in the panel and repeat step 3; if the standalone must come back: delete the
GameWarden server with purge (frees 8211), then `docker compose up -d` in the standalone's folder and re-enable the timers.

## 5. After the move

- **Daily restart.** The old 05:00 timer is disabled. Core's restart schedule is disabled by default for Palworld until
  M5-06, because enabling it restarts without a countdown ([index](README.md#what-the-owner-gets-and-what-changes-after-m5-06)).
  Decide: restart by hand, or enable it in the Schedules tab and accept no warning. After M5-06 it counts down.
- **Remove the old timers** once the world has run in GameWarden and you are sure: delete the update and restart
  `.service` and `.timer` units (`gw-palworld-update|restart`; keep the backup pair if you use the next section) from `/etc/systemd/system/` and run
  `sudo systemctl daemon-reload`. The source of the units stays in `images/palworld/extras/systemd/`, which is the way
  back. Keep `/usr/local/bin/gw-palworld` if you use the next section.
- **The old volumes** `palworld-data` and `palworld-server` and the archive stay until you decide otherwise. Removing them
  is `docker volume rm palworld-data palworld-server`; do it only when the archive is on another disk and the new world
  has been through a restart and a reboot ([reboot-test.md](reboot-test.md)).

### Keep the daily backup delivery (optional)

`gw-palworld backup` reads only the data volume (read-only, from a throwaway container), so it can keep delivering the
game's own newest backup into `BACKUP_DIR` from the new volume `[A: not run against a Core volume]`:

```sh
sudoedit /etc/gw-palworld.env          # DATA_VOLUME=gw-main-<NAME>-data ; BACKUP_DIR as before
sudo gw-palworld backup                # try it once: an archive appears and "verified: has Level.sav"
sudo systemctl enable --now gw-palworld-backup.timer
```

Do not enable the update and restart timers again: they act on the container named in `CONTAINER`, which Core owns.
