# Spike S3: Docker Engine API from Node.js 26

Throwaway code for [the S3 research note](../../docs/research/2026-12-07-s3-docker-engine-api.md). It drives the
fake-game image ([images/fake-game/](../../images/fake-game/README.md)) through the Docker Engine API over the unix
socket, with a thin client of our own (`node:http`, no dependencies) and with `dockerode` 5.0.1 for comparison.

| File | What |
| --- | --- |
| `src/engine.ts` | Thin client: `call` (JSON), `stream` (logs, events), `attach` (hijacked connection), `demux` of the multiplexed stream, line splitting, event parsing, timestamp helpers |
| `src/common.ts` | Names, labels, the container spec used by every script, guards that refuse names not starting `gw-s3-` |
| `src/lifecycle.ts` | Create with the full spec, start, readiness, stdin through attach, stats, stop/restart/kill/remove, crash, hang, OOM, restart policies, events and their replay |
| `src/follower.ts` | Plays "Core": follows a console (`logs` with a cursor, or `attach`) into a file |
| `src/core-restart.ts` | SIGKILLs the follower while the game prints, restarts it, compares with Docker's log; probes `since` on logs |
| `src/sse.ts` | `node:http` SSE relay of a console with `Last-Event-ID` resume, and `POST /console/input` to stdin |
| `src/with-dockerode.ts` | The main calls through `dockerode`: errors, demux, attach, logs, stats, events |

## Run

Node 26 is not installed on the host; everything runs in `node:26-slim` with this folder mounted and the Docker socket
mounted (`docker-run.sh`, container name `gw-s3-<suffix>`, `--rm`, runs as your user with the socket's group added).
The source runs through Node's type stripping, so no build step.

Mounting the socket is root-equivalent access to the host's Docker. The scripts only create, change and delete
containers and volumes named `gw-s3-*` and labelled `io.gamewarden.spike=s3`, and filter every list and event call by
that label. Do not pick a `docker-run.sh` suffix that equals a name the script creates (`game`, `auto`, `anon`, `oom`,
`console`, `dockerode`, `sse-game`): the script would remove its own runner.

```sh
cd spikes/s3
docker build -t gw-s3/fake-game:dev ../../images/fake-game
./docker-run.sh install 'npx -y pnpm@11.13.1 install --frozen-lockfile'
./docker-run.sh run-lifecycle 'node src/lifecycle.ts'          # about 75 s
./docker-run.sh run-console 'node src/core-restart.ts'         # about 25 s
./docker-run.sh run-dockerode 'node src/with-dockerode.ts'
./docker-run.sh run-utf8 'node src/utf8-split.ts'               # no Docker calls; UTF-8 split across frames
./docker-run.sh tsc 'node_modules/.bin/tsc --noEmit -p .'
```

SSE, with `curl` on the host as the client:

```sh
S3_PUBLISH=18431:8080 ./docker-run.sh sse 'node src/sse.ts' &      # creates and starts gw-s3-sse-game if needed
curl -N http://127.0.0.1:18431/console                             # history, then live lines; note the last id
curl --data-binary save http://127.0.0.1:18431/console/input       # 202; the save shows up in the stream
curl -N -H 'Last-Event-ID: <id>' http://127.0.0.1:18431/console    # resumes after <id>
docker kill gw-s3-sse                                              # "Core restart"; start it again as above
curl --data-binary spam http://127.0.0.1:18431/console/input       # 300 lines, more than the 200-line ring
curl -N -H 'Last-Event-ID: <id from before the kill>' http://127.0.0.1:18431/console   # gap read from docker logs
docker kill gw-s3-sse && docker rm -f -v gw-s3-sse-game            # clean up
```

`pnpm-workspace.yaml` denies the install scripts of `ssh2`, `cpu-features` and `protobufjs` (pulled in by
`dockerode`); without the entries pnpm 11 exits 1 with `ERR_PNPM_IGNORED_BUILDS`. Output files go to `out/`
(ignored).
