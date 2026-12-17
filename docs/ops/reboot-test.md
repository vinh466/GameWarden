# Reboot test

Proves REQ-LC-009 on the real host: a reboot while the Palworld server runs saves the world, and Core brings the server
back. It closes the last part of the plan behind [Q-011](../questions.md#q-011-which-machine-is-the-game-host-and-when-is-a-real-reboot-tested)
(S4 note, recommendation 6). Players are optional. Read [the index](README.md) first; the world is already in
GameWarden ([move-world.md](move-world.md)).

What should happen: `systemd` stops `docker.service`; Docker stops each game container with its own stop timeout (150 s
for Palworld, set by Core from the adapter), so the entrypoint saves and exits 0. After boot Docker starts Core
(`restart: unless-stopped`), and Core starts every server whose desired state is `running` (game containers have restart
policy `no`). An exit that happened while Core was down is not counted as a crash.

## Before

```sh
docker exec gamewarden-core gw doctor                                       # all ok (live-restore, docker-stop-timeout)
docker info --format '{{.LiveRestoreEnabled}}'                              # false
systemctl show docker.service -p TimeoutStopUSec                            # 3min
docker inspect -f '{{.Config.StopTimeout}}' gw-main-$NAME                   # 150
docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' gamewarden-core      # unless-stopped
docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' gw-main-$NAME        # no
journalctl --list-boots | tail -3                                           # old boots are kept, or the journal is not persistent
```

Check: every value as written. A different value: fix it first (install.md step 1) and do not reboot yet.
The journal is optional evidence; without old boots, rely on the activity row and the container log.

Then: the server is `Running` in the panel (desired `running`), the agent is connected, and you have noted:

```sh
date -u +%FT%TZ                          # the time you start
docker logs gw-main-$NAME 2>&1 | grep worldguid                    # the world id; the same one after the boot
docker inspect -f '{{.State.StartedAt}}' gw-main-$NAME
```

Players: optional. If a friend is on, ask them to place something recognisable a few seconds before you reboot
(the game's autosave interval is not documented in seconds `[A]`, so a very recent change proves the save at shutdown).

## Reboot

```sh
sudo reboot
```

## After the boot

Wait until you can log in again, then record the time. Everything below can also be asked of the agent over MCP
(`list_instances`, `list_activity`, `get_instance`, `tail_console`).

1. **Core and the server are back.**

   ```sh
   uptime -s                                                         # boot time; compare in UTC: date -u -d "$(uptime -s)" +%FT%TZ
   docker ps --format '{{.Names}}\t{{.Status}}'                      # gamewarden-core and gw-main-<NAME> are Up
   docker exec gamewarden-core gw doctor                             # all ok
   ```

2. **Exit codes come from the activity row, not from `docker inspect`.** Core starts the container again within seconds
   of boot, so Docker's `State.ExitCode` already shows the new run. In the panel's Activity page the sentence reads
   "recovered server `<NAME>` after a restart (previous exit code `0`)"; over MCP use `list_activity` with
   `instanceId` and read the `instance.recovered` row's `details`: `{ "exitCode": 0, "finishedAt": "…" }`.

   Check: `exitCode` is `0` (the server saved and stopped). `137` means Docker's kill came before the save finished
   (the stop timeout was too short); `130`, `139` or `143` means a signal alone ended it: the world has its last
   autosave only. `null` means Docker kept no exit code. Any value but 0: the test failed.
3. **The save, in the game's own log.** The container is reused when its spec is unchanged, so its log still holds the
   run before the reboot `[A: not run on the host]`:

   ```sh
   docker logs gw-main-$NAME 2>&1 | grep -E 'Got SIGTERM|Save request answered|Palworld exited with code|worldguid'
   ```

   Check: `Palworld exited with code 0 … after the stop signal`, and the world id is the one you noted. If the log is
   gone, step 2 is the evidence.
4. **No crash was counted.** `get_instance` (or the panel's Overview) shows `crashCount` 0 and the state `Running`.
5. **Time to `running`.** Boot time from `uptime -s`; the `instance.recovered` row's time is written after the start
   job succeeded, so it is the moment the server was `running` (the job's log, `get_job`, has the steps with times).
   Record both and the difference.
6. **The world.** A friend (or you) joins: the same world, and what was placed just before the reboot is there.

Record the results in [mvp-walkthrough.md](mvp-walkthrough.md) (REQ-LC-009 and Done-when line 3): date, exit code,
time to `running`, world id before and after, who joined.

## If it failed

Exit code not 0, or the world is missing or older than the change you made:

1. Do not reboot again. Panel: **Stop**; check the stop job says `exit code 0`.
2. Re-run the checks under **Before**; the usual causes are `live-restore` on, `TimeoutStopSec` under 180 s, or another
   drop-in sorted after `gw-timeout.conf` that sets a lower one (`systemctl cat docker.service`).
3. If the world is damaged, restore the last archive ([update.md](update.md#restore-the-world-from-an-archive)).
4. A power cut is not covered: the world keeps its last autosave.
