# MVP walk-through

The owner's checklist on the game host for the end of the MVP. Every line of the M5 plan's Done when, and every `MVP`
requirement's acceptance line, has a row with how to check it and blank Result and Date columns. Fill them in, copy the
results into the [M5 log](../plans/m5-palworld-production/log.md), then the roadmap can mark the Build phase's MVP done.
Read [the index](README.md) first.

Where a row runs:

- **Prod**: the real Palworld server on `gamewarden-core` (port 8380), `NAME` as in the index. Nothing here may risk the
  friends' world beyond what the row says.
- **Dev**: the dev stack (`gamewarden-dev-core`, port 8381, `<dev>` below is its panel and `fake1` a fake-game server
  you create there: Create server, the fake game, name `fake1`; its container is `gw-dev-fake1`, port 27900/udp). Risky
  checks run only here. The dev Core stops its servers after 4 hours by itself.
- **CI**: the repository's automated tests prove it; on the host only record that the release's CI run was green (`pnpm
  check`, `pnpm test:docker`) and tick. No row below asks you to break anything on prod.

`T` in a command is a throwaway read token: `T=$(docker exec gamewarden-dev-core gw token create --name walk)`; revoke
it at the end (`docker exec gamewarden-dev-core gw token revoke walk`).

## The milestone's Done when

| # | Line | How to check | Result | Date |
| --- | --- | --- | --- | --- |
| 1 | Prod stack installed from [install.md](install.md); `gw doctor` all `ok` | `docker exec gamewarden-core gw doctor`: eight rows, all `ok`; paste the output in the log | | |
| 2 | The friends' world moved in; a friend joins and sees the world | [move-world.md](move-world.md) step 4: world id equals the old one; a friend joins | | |
| 3 | The real reboot test passed | [reboot-test.md](reboot-test.md): `instance.recovered` with `exitCode` 0, same world id, time to `running` | | |
| 4 | A scheduled restart and an update check ran by themselves | Activity shows a `restart` and an update check (`update-available` or the job) with actor `scheduler`. **Needs M5-06 and the `0.2.0` image** ([update.md](update.md#after-m5-06)); not possible before | | |
| 5 | This page filled in; results in the M5 log; roadmap marks the MVP done | Rows below all ticked; log entry written | | |

## MVP requirements

### Access

| Requirement | Where | How to check on the host | Result | Date |
| --- | --- | --- | --- | --- |
| REQ-ACC-001 First-run Operator: setup with the log token; a second attempt is refused | Prod | Setup worked in install step 4. Then `curl -s http://127.0.0.1:8380/api/v1/setup` prints `{"needed":false}`, and `curl -s -X POST http://127.0.0.1:8380/api/v1/setup -H 'content-type: application/json' -d '{"token":"x","username":"abc","password":"123456789012"}'` answers `setup-done` (409) | | |
| REQ-ACC-002 Login: slowed after a few wrong attempts; cross-site post refused; logout ends the session | Dev | In this order. (a) `read -rsp 'password: ' P; curl -s -c /tmp/gw.jar -X POST <dev>/api/v1/auth/login -H 'content-type: application/json' -d "{\"username\":\"<user>\",\"password\":\"$P\"}"` (the address is `http://127.0.0.1:8381`). (b) Cross-site: `curl -s -o /dev/null -w '%{http_code}\n' -b /tmp/gw.jar -X POST -H 'Origin: http://evil.example' <dev>/api/v1/auth/logout` prints 403. (c) Logout from the right origin: same call with `-H 'Origin: http://127.0.0.1:8381'` succeeds, then `curl -s -o /dev/null -w '%{http_code}\n' -b /tmp/gw.jar <dev>/api/v1/auth/me` prints 401. (d) Six wrong logins in a row from this address: five answer 401, the sixth 429 `too-many-attempts` (5 failures per 15 minutes per address; the counter is in memory, `sudo docker restart gamewarden-dev-core` clears it). `rm /tmp/gw.jar` | | |
| REQ-ACC-003 Default bind unreachable from other machines; outside `GW_ALLOW` gets 403 | Prod, dev | With `GW_BIND=127.0.0.1`: from another machine `curl -m 5 http://<host>:8380/api/v1/health` cannot connect. For the 403: on dev set `GW_ALLOW=127.0.0.0/8` and `GW_BIND=0.0.0.0` in `/opt/gamewarden-dev/.env`, `sudo docker compose -f /opt/gamewarden-dev/compose.yaml up -d`, request `http://<host>:8381/api/v1/health` from another machine: 403 `forbidden-address`. Restore both values and `up -d` again | | |
| REQ-ACC-004 A revoked token gets 401 | Dev | `curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $T" http://127.0.0.1:8381/api/v1/instances` prints 200; `docker exec gamewarden-dev-core gw token revoke walk`; the same call prints 401 | | |

### Adapters

| Requirement | Where | How to check on the host | Result | Date |
| --- | --- | --- | --- | --- |
| REQ-AD-001 An invalid manifest is rejected with the path of the bad field | Dev | `echo '{"id":"bad"}' \| sudo tee /opt/gamewarden-dev/data/adapters/bad.json`, `sudo docker restart gamewarden-dev-core`; `get_config` over MCP (or `curl -H "Authorization: Bearer $T" <dev>/api/v1/debug/config`) lists the adapter as invalid with a field path. `sudo rm /opt/gamewarden-dev/data/adapters/bad.json`, restart again. Also covered in CI | | |
| REQ-AD-002 A local adapter with id `palworld` replaces the built-in one | Dev | `docker exec gamewarden-dev-core cat /app/adapters/palworld/adapter.json`; save it with `"name": "Palworld (local)"` as `/opt/gamewarden-dev/data/adapters/palworld.json`; restart the dev Core; `get_config` shows source `local` for `palworld` and the new name. Remove the file, restart | | |
| REQ-AD-003 Changing the Palworld server name in the form changes the setting on next start | Prod | At a quiet time: Settings tab, change Server name, Save, **Restart**; `docker exec gw-main-$NAME grep -o 'ServerName="[^"]*"' /data/Config/LinuxServer/PalWorldSettings.ini` shows the new name. Change it back and restart again. (Same check closes REQ-IMG-002) | | |
| REQ-AD-006 A Palworld server created from the panel is joinable | Prod | Done-when line 2: a friend joins the server created in move-world step 2 | | |

### Agents

| Requirement | Where | How to check on the host | Result | Date |
| --- | --- | --- | --- | --- |
| REQ-AG-001 A `read` token lists instances and reads a job's log; the call shows in Activity; a revoked token gets 401 | Prod, dev | Prod: the agent calls `list_instances` and `get_job` with the `agent` token ([install.md](install.md#6-a-read-token-for-the-agent)); Activity shows `mcp.call` rows. Dev, revoked token: `curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8381/mcp -H "Authorization: Bearer $T" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'` prints 200 before `gw token revoke walk` and 401 after | | |
| REQ-AG-004 With an instance stopped by hand outside Core, the reconcile view shows desired `running`, actual `exited` and the planned start | Dev | With `fake1` running: `sudo docker stop gw-dev-fake1`, at once `get_reconcile_state` (or `curl -H "Authorization: Bearer $T" <dev>/api/v1/debug/reconcile`): desired `running`, container `exited`, `nextRestartAt` set (the first crash back-off is 10 s). Core then restarts it | | |

### Schedules, images

| Requirement | Where | How to check on the host | Result | Date |
| --- | --- | --- | --- | --- |
| REQ-BK-004 A daily restart at 05:00 Asia/Ho_Chi_Minh announces itself, stops gracefully and the server is back; a new game build is installed within one check interval | Prod, after M5-06 | Schedules tab shows `restart` 05:00 `Asia/Ho_Chi_Minh` enabled and `update-check` every 60 min. Next morning: Activity has `restarted server` by Scheduler at 05:00; the job log has the countdown (when players were online), `exit code 0`, and the server is `Running`; `docker logs` shows the in-game announcement. For the update: an `update-available` row, then a restart, then the Build id changes. **Not checkable before M5-06** (see the index) | | |
| REQ-IMG-001 The Palworld and fake-game images are pulled by tag | CI, dev | `docker manifest inspect ghcr.io/vinh466/gamewarden/palworld:<adapter version>` and the same for `fake-game` succeed; the images workflow is green | | |
| REQ-IMG-002 Changing an environment variable and restarting changes the setting | Prod | Same check as REQ-AD-003 | | |
| REQ-IMG-003 Replacing the image keeps the world | Prod | With REQ-LC-003: the data volume `gw-main-$NAME-data` is the same, the world id (`grep worldguid`) is unchanged after the image update | | |
| REQ-IMG-004 `docker stop` on a running server leaves a saved world | Prod | The panel Stop job log says `exit code 0` and `docker logs gw-main-$NAME 2>&1 \| grep 'Palworld exited with code'` says 0 (move-world step 4); the reboot test repeats it for a host shutdown | | |
| REQ-IMG-005 A seeded stale manifest is repaired and the install succeeds | CI | The image test in the images workflow; no host step | | |
| REQ-IMG-006 Following the README alone gives a joinable server | Prod history | The standalone server the friends joined was made from `images/palworld/README.md`: yes / no `[A]` | | |
| REQ-IMG-008 Every image README has a credits section | CI | In a checkout: `grep -l 'Credits' images/*/README.md` lists `fake-game`, `palworld` and `valheim` | | |

### Lifecycle

| Requirement | Where | How to check on the host | Result | Date |
| --- | --- | --- | --- | --- |
| REQ-LC-001 Two instances asking for the same port: the second fails naming the conflict | Dev | Create `fake1` (port 27900), then Create server `fake2` with game port 27900: the form says "Port 27900/udp is used by fake1" and `409 port-conflict` | | |
| REQ-LC-002 An install shows progress and ends with the build id; a failed download is retried then reported with its log | Prod, CI | Install job (move-world step 2) shows progress and ends `succeeded`. The build id is stored only when the adapter has an update-check command, so Palworld shows it **after M5-06**. The retry and the reported log: CI (`install.test.ts`) | | |
| REQ-LC-003 The instance page shows its image; an image update replaces the container and keeps the volume | Prod, after M5-06 | Overview shows the image reference; after [update.md](update.md#image-updates) the reference is the new one, container id changed, the two `gw-main-$NAME-*` volumes unchanged | | |
| REQ-LC-004 Stopping Palworld saves the world before the container exits | Prod | As REQ-IMG-004 | | |
| REQ-LC-005 A server still loading shows `starting`, not `running` | Prod | On a start (move-world step 4) the panel shows `Starting` until the log says `Server is ready` | | |
| REQ-LC-006 Two quick clicks on start and stop leave the last state asked for | Dev | On `fake1` click Start then Stop at once: it ends `Stopped`, desired stopped; then Stop then Start: it ends `Running` | | |
| REQ-LC-007 Killing the game process restarts it; repeatedly leads to `faulted` | Dev | Console tab of `fake1`: send `crash` (exit 1). Activity shows `crashed`, and it is `Running` again after about 10 s. Repeat after each restart: back-off 10, 30, 60, 120 s; the fifth crash within 30 minutes makes it `Faulted`; Start clears it | | |
| REQ-LC-008 Restarting Core does not stop any game server | Dev, prod | Dev: note `docker inspect -f '{{.State.StartedAt}}' gw-dev-fake1`, `sudo docker restart gamewarden-dev-core`, the value is unchanged. Prod: the Core update in [update.md](update.md) shows the same for `gw-main-$NAME` | | |
| REQ-LC-009 Rebooting the host brings back every `running` instance, saved before shutdown | Prod | [reboot-test.md](reboot-test.md) | | |
| REQ-LC-010 Purge is refused until the typed name matches | Dev | Delete tab of `fake1` (or a spare), tick "Also delete the world and game files", type a wrong name: refused; the right name: accepted, and `docker volume ls --filter label=io.github.vinh466.gamewarden.instance=fake1` lists nothing | | |
| REQ-LC-012 An image update whose health never passes ends with the old image running and a failed job naming the cause | CI | The M5-03 tests, including `pnpm test:docker`. A real failing image cannot be made on purpose here; the first real image update on prod is the host evidence (job `succeeded`, or `rolled-back` with the cause) | | |

### Operations

| Requirement | Where | How to check on the host | Result | Date |
| --- | --- | --- | --- | --- |
| REQ-OPS-001 A clean install brings up the panel | Prod | Done-when line 1: install.md steps 3 and 4, the panel answers and the setup page works | | |
| REQ-OPS-002 An update of Core leaves a running Palworld server up | Prod | [update.md](update.md#update-core) step 4: `gw-main-$NAME` StartedAt identical before and after | | |
| REQ-OPS-003 A release tag pulls a matching image | Prod | `docker exec gamewarden-core gw version` prints the `GW_IMAGE_VERSION` you pulled | | |
| REQ-OPS-006 With `live-restore` on, the doctor reports a failure with the fix | CI | `doctor.test.ts`; the host check is the all-`ok` doctor of Done-when line 1 (do not turn `live-restore` on to see it) | | |
| REQ-OPS-007 Stopping every instance from the dev Core leaves the prod Palworld server running | Dev, prod | Stop every dev server in the dev panel; then `docker inspect -f '{{.State.Status}} {{.State.StartedAt}}' gw-main-$NAME` is `running` with the same start time as before, and `docker ps --filter label=io.github.vinh466.gamewarden.core=main` still lists it | | |

### Quality

| Requirement | Where | How to check on the host | Result | Date |
| --- | --- | --- | --- | --- |
| REQ-QUAL-001 Core idles under 200 MB RAM; the panel loads in under 2 s on the LAN (targets `[A]`); measured and recorded | Prod | Panel closed for a minute, then `docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' gamewarden-core`: record it. Load time: a LAN device's browser dev tools, Network tab, "Load" with cache disabled, three loads; server side: `curl -o /dev/null -s -w '%{time_total}\n' http://<GW_BIND address>:8380/`. Record all numbers | | |
| REQ-QUAL-002 Status, start, stop, restart and the console tail work on a phone | Dev | On a phone: sign in, read the dashboard, Start, Stop and Restart `fake1`, open its Console tab and see lines | | |
| REQ-QUAL-003 A check fails on a string missing in one language | CI, dev | CI i18n test; on the host the language switch (EN / VI) changes every label on the dashboard and a server page | | |
| REQ-QUAL-004 Every destructive button asks for confirmation | Dev | Delete, Cancel job, Revoke token and Update image each open a confirm dialog before acting | | |
| REQ-QUAL-005 No seeded secret in logs or responses | Prod, CI | `read -rs P` (the server password), then `docker logs gamewarden-core 2>&1 \| grep -cF -- "$P"` prints 0; the agent's `get_core_logs` and `get_instance` show no password. CI has the seeded test | | |
| REQ-QUAL-006 CI runs the integration tests with the fake game only | CI | The CI workflow's run on the release commit is green | | |
| REQ-QUAL-007 An automated accessibility check passes on the main pages | CI | The panel's accessibility test in CI; on the host, tab through the dashboard by keyboard | | |

### Visibility

| Requirement | Where | How to check on the host | Result | Date |
| --- | --- | --- | --- | --- |
| REQ-VIS-001 Starting a server elsewhere changes its state on an open dashboard within seconds | Dev | Dashboard open on one device; Start `fake1` from another: the first changes without a reload | | |
| REQ-VIS-002 A command typed into the fake game's console reaches it; for a game without stdin the input box is hidden | Dev, prod | `fake1` Console: type `save`; the command and the game's output appear. Palworld's page (`console.stdin` false): no input box | | |
| REQ-VIS-003 While an update runs, start is disabled and names the job | Prod, dev | During an install job (a new fake server on dev) the Start button is disabled and reads "Busy: install job is running" | | |
| REQ-VIS-004 A restart by the Operator and a crash restart both appear with their time | Dev | Restart `fake1` from the panel, then send `crash` in its console: Activity shows "restarted server" and "crashed", each with a time | | |
| REQ-VIS-005 Restarting Core shows the banner, then live data again without a reload | Dev | Panel open, `sudo docker restart gamewarden-dev-core`: the banner "Lost connection to GameWarden. Reconnecting…" appears, then goes away with live data and no reload | | |

## Measurements (REQ-QUAL-001) and times

| Measure | Value | Date |
| --- | --- | --- |
| Core idle RAM (`docker stats`) | | |
| Panel load, LAN browser, three loads | | |
| Panel `curl` total time | | |
| Reboot: time from boot to `running` | | |
| Install job duration for the Palworld server | | |
| Downtime of the world move (old server stopped to friend joined) | | |
