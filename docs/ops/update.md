# Update GameWarden

Covers REQ-OPS-002 (Core), REQ-LC-003 and REQ-LC-012 (image updates). Read [the index](README.md) first.

## Update Core

Game servers keep running while Core is replaced (REQ-LC-008): game containers are not part of the Compose project.

1. **Read the release notes** on the [releases page](https://github.com/vinh466/GameWarden/releases). First line
   `Update in place`: go on. `Needs a step`: do the step the notes name. `Clean start`: stop and read what is lost;
   worlds live on their own volumes and are never part of Core's database.
2. **Note the state before:**

   ```sh
   grep ^GW_IMAGE_VERSION /opt/gamewarden/.env                       # the version to go back to
   docker exec gamewarden-core gw version
   docker inspect -f '{{.State.StartedAt}}' gw-main-$NAME            # the game's start time; must not change
   sudo ls -l /opt/gamewarden/data/backups/core/                     # existing snapshots
   ```

3. **Update:**

   ```sh
   sudo sed -i 's/^GW_IMAGE_VERSION=.*/GW_IMAGE_VERSION=<new version>/' /opt/gamewarden/.env
   sudo docker compose -f /opt/gamewarden/compose.yaml pull
   sudo docker compose -f /opt/gamewarden/compose.yaml up -d
   ```

4. **Watch** (the agent can do the same over MCP: `get_core_logs`, `run_doctor`, `list_instances`):

   ```sh
   docker ps --filter name=gamewarden-core                           # healthy within about a minute
   docker logs --tail 50 gamewarden-core                             # no error lines
   docker exec gamewarden-core gw version                            # the new version
   docker exec gamewarden-core gw doctor                             # all ok
   docker inspect -f '{{.State.StartedAt}}' gw-main-$NAME            # identical to before: the game was not restarted
   sudo ls -l /opt/gamewarden/data/backups/core/                     # a pre-<new version>-<UTC>.db when migrations ran
   ```

   In the panel the server stays `Running` and the dashboard shows the new version on Settings. Core copies its database
   to `data/backups/core/pre-<new version>-<UTC>.db` before it runs migrations, only when a migration is pending (newest
   5 kept). No new file means the release had no migration.

If a check fails, go back as below.

## Go back a Core version

First find out what the new version did to the database:

```sh
sudo ls -l /opt/gamewarden/data/backups/core/
```

- **No `pre-<new version>-*.db`:** the new version ran no migration. Only the image changes: set the old
  `GW_IMAGE_VERSION` in `.env` and run `sudo docker compose -f /opt/gamewarden/compose.yaml up -d`.
- **There is one:** its name carries the version that migrated, the file holds the database as it was before. The
  database is in WAL mode, so restoring needs more than a copy. Each step has its check:

  ```sh
  S=/opt/gamewarden/data/backups/core/pre-<new version>-<UTC>.db           # the snapshot of the new version
  D=/opt/gamewarden/data
  sudo test -s "$S" && echo snapshot-ok                                    # must print snapshot-ok
  sudo docker compose -f /opt/gamewarden/compose.yaml stop                 # stops Core only; games keep running
  docker ps --filter name=gw-main- --format '{{.Names}} {{.Status}}'       # the game is still Up
  F=$D/backups/failed-$(date -u +%Y%m%dT%H%M%SZ)
  sudo mkdir -m 700 "$F"                                                   # keep the failed state: the way back
  sudo sh -c "cp -p $D/core.db* $F/"                                       # core.db, core.db-wal, core.db-shm
  sudo ls -l "$F"                                                          # core.db is there (-wal and -shm when they existed)
  sudo cp "$S" "$D/core.db"                                                # only after the line above shows them
  sudo rm -f "$D/core.db-wal" "$D/core.db-shm"
  sudo chown 1000:1000 "$D/core.db" && sudo chmod 600 "$D/core.db"
  sudo sed -i 's/^GW_IMAGE_VERSION=.*/GW_IMAGE_VERSION=<old version>/' /opt/gamewarden/.env
  sudo docker compose -f /opt/gamewarden/compose.yaml up -d
  ```

  Check: `docker exec gamewarden-core gw version` prints the old version; `gw doctor` is all `ok`; the panel lists the
  server `Running`. Way back from this: stop Core, copy the files from `$F` over `core.db*`, set the new
  version again.

What going back loses: everything Core recorded after the snapshot (servers created, schedules, tokens, a changed
password). Containers and volumes created since stay in Docker; the doctor lists them as `orphan-resources`, with a fix
line: read it before you remove anything. Setting only the old version without restoring the database after a migrating
release is not safe `[A]`: an older Core does not know the newer migrations and may refuse the file.

## Image updates

The panel offers an image update on a server's Overview ("Image update available: `from` → `to`") when the adapter that
ships in Core pins a newer image of the same repository than the server's. It never changes repository, and it is
never offered for an older tag. The job stops the server (graceful stop, with the save), replaces the container on the
new image, starts it and waits for health (up to the adapter's readiness timeout, 900 s for Palworld). If health never
comes, Core puts the old image back, and the job ends `failed` with `rolled-back` and the cause; if putting it back
fails too, the server is `faulted` (`rollback-failed`). The world volume is never touched. No announcement is sent:
players are disconnected when the server stops.

### Manual backup of the world

Do this before every image update: the automatic backup of the data volume (REQ-BK-002) is `NEXT`. The server is
stopped so the copy is complete.

```sh
VOL=gw-main-$NAME-data                                                 # the data volume (check the labels below)
docker volume inspect -f '{{index .Labels "io.github.vinh466.gamewarden.core"}} {{index .Labels "io.github.vinh466.gamewarden.instance"}}' "$VOL"
                                                                     # must print: main <NAME>
```

1. In the panel, **Stop** the server. Check the stop job's log says `exit code 0` (Jobs page, or `get_job` over MCP) and:

   ```sh
   docker logs --tail 10 gw-main-$NAME 2>&1 | grep 'Palworld exited with code'     # must say code 0
   docker inspect -f '{{.State.Status}}' gw-main-$NAME                              # exited
   ```

   Not code 0: the last minutes may not be saved. Start the server again from the panel and ask the agent to read the
   console; do not update.
2. Copy and verify (the volume is mounted read-only; pick a folder on another disk if you can):

   ```sh
   f=world-$NAME-$(date +%Y%m%d-%H%M).tar.gz
   sudo docker run --rm -v "$VOL":/data:ro -v "$PWD":/backup debian:trixie-slim tar -czf "/backup/$f" -C /data .
   tar -tzf "$f" | grep -q 'SaveGames/0/.*/Level.sav' && echo OK        # no OK: the archive holds no world; stop
   sha256sum "$f"; ls -l "$f"
   ```

3. Then **Update image** in the panel (the stopped server is replaced and stays stopped `[A]`: see the `update-image` row of lifecycle §6; not run on the host), and
   **Start**. Check: state `Running`, Overview shows the new image, `docker logs gw-main-$NAME 2>&1 | grep worldguid`
   shows the same world id as before, a friend joins.

`gw-palworld backup` (the host helper) is the alternative while the server runs: it delivers only the newest finished
game backup, not the whole volume ([move-world.md](move-world.md#keep-the-daily-backup-delivery-optional)).

### Restore the world from an archive

When an update or anything else damaged the world. The checks come before the volume is emptied; the archive is the
way back, so the first step takes a safety copy of what is there now.

1. Panel: **Stop**; check `exit code 0` as above.
2. Name the archive to restore and check it holds a world (no `OK`: stop here):

   ```sh
   ARCHIVE=<file name of the archive, in this folder>
   : "${ARCHIVE:?}"; tar -tzf "$ARCHIVE" | grep -q 'SaveGames/0/.*/Level.sav' && echo OK
   ```

3. Safety copy of the current volume, under another variable, and its check:

   ```sh
   SAFE=world-$NAME-before-restore-$(date +%Y%m%d-%H%M).tar.gz
   sudo docker run --rm -v "$VOL":/data:ro -v "$PWD":/backup debian:trixie-slim tar -czf "/backup/$SAFE" -C /data .
   tar -tzf "$SAFE" | grep -q 'SaveGames/0/.*/Level.sav' && echo OK        # no OK: stop here
   ```

4. Empty and restore. Nothing is deleted unless the archive is readable (all in one command):

   ```sh
   sudo docker run --rm -e ARCHIVE="$ARCHIVE" -v "$VOL":/data -v "$PWD":/backup debian:trixie-slim \
     sh -euc 'test -s "/backup/$ARCHIVE" && gzip -t "/backup/$ARCHIVE" && find /data -mindepth 1 -delete \
       && tar -xzf "/backup/$ARCHIVE" -C /data && chown -R 1000:1000 /data'
   ```

5. Panel: **Start**; check the world id (`grep worldguid`) and that a friend sees the world.

Way back from a bad restore: the safety copy `$SAFE` of step 3, restored the same way.

## After M5-06

M5-06 changes the repository's adapters to the `0.2.0` images and their commands. Planned, not merged when this was
written `[A]`. To get the scheduled restart with a countdown and the automatic update check:

1. Update Core to the release that contains M5-06 (steps above). Core starts; the `update-check` schedule row appears
   (enabled, every 60 minutes). It can only work once the server runs an image that has the command, so do step 2 before relying on it.
2. Manual backup, then **Update image** (the panel offers `0.1.0` → `0.2.0`). Check the world id and a friend joins.
3. Schedules tab: the `restart` row (05:00, `GW_TIME_ZONE`) was created disabled; with the `players` and `announce`
   commands the card no longer warns, so switch it on. Check the next run time shown.
4. Check later, in Activity: a `restart` by `scheduler` at the set time, and `update-available` when Steam has a new
   build. Done-when line 4 of the milestone needs this.
