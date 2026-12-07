---
id: RES-2026-12-07-s3-docker-engine-api
title: How should Core drive game containers through the Docker Engine API, with which client, and how does the console reach the browser?
status: closed
date: 2026-12-07
sources:
  - spikes/s3/
  - images/fake-game/
  - https://github.com/moby/moby/blob/master/daemon/events/events.go
  - https://github.com/moby/moby/blob/master/daemon/server/router/system/system_routes.go
  - https://www.npmjs.com/package/dockerode
  - https://www.npmjs.com/package/docker-modem
  - https://www.npmjs.com/package/@types/dockerode
  - https://www.npmjs.com/package/ssh2
  - https://www.npmjs.com/package/undici
---

# How should Core drive game containers through the Docker Engine API?

- **Depth:** R3 (time box: 3 hours)
- **Asked for:** [P2 plan](../plans/p2-architecture/plan.md) spike S3; [ADR-0006](../decisions/0006-stack.md) left the
  Docker client (`dockerode` or a thin client of our own) to this spike, and chose SSE with console input over REST.
  Requirements touched: REQ-LC-004 to REQ-LC-008, REQ-VIS-002, REQ-VIS-005, REQ-VIS-007.

## Method and limits

Run on 2026-12-07 by one `builder` worker. Code: [`spikes/s3/`](../../spikes/s3/README.md). Every Node process ran in
`node:26-slim` (digest `sha256:0266f6c9…1389`, Node 26.14.0) as uid 1000 with `/var/run/docker.sock` mounted and the
socket's group (gid 973) added; Node 26 was never installed on the host. Docker Engine 29.6.1, API 1.55 (minimum
1.40), cgroup v2, default log driver `json-file` (`docker version`, `docker info`). All requests pinned API `v1.47`.

The game was the fake-game image built from [images/fake-game/](../../images/fake-game/README.md) as
`gw-s3/fake-game:dev` (`sha256:b1452394…da78`), with `FAKE_READY_DELAY=1`, `FAKE_TICK=1` or `2`. Every container and
volume was named `gw-s3-*` and labelled `io.gamewarden.spike=s3`. "Measured locally" means the owner's dev machine
(Ubuntu, 24 vCPU), shared with other running stacks; times are indicative only. Not done: Valheim (it ignores stdin,
[S1 note](2026-12-07-s1-game-images.md)), a Docker daemon restart, a host reboot, arm64, rootless Docker, `undici` as
a client, a browser `EventSource` (curl was the SSE client).

Each fact below names the script and the output line it comes from. The scripts print one line per observation and
exit 1 on a failed assertion; all exited 0 in the runs quoted.

## Facts

### Container lifecycle (check 1; `src/lifecycle.ts`)

1. **Create with the full spec works with plain JSON.** `POST /containers/create?name=gw-s3-game` with `Labels`,
   `Env`, `OpenStdin: true`, `StdinOnce: false`, `Tty: false`, `StopTimeout: 10`, `ExposedPorts {"2456/udp":{}}` and
   `HostConfig` with `Mounts` (type `volume`, a named volume made with `POST /volumes/create` and our label),
   `RestartPolicy`, `Memory` 256 MiB, `NanoCpus` 0.5e9, `PortBindings` on `127.0.0.1` with an empty `HostPort` and
   `LogConfig` `json-file` with `max-size`/`max-file`. Every field read back from `GET /containers/{id}/json` as set
   (asserted); the port came up as `{"HostIp":"127.0.0.1","HostPort":"32773"}` (ephemeral). `stats` reported the
   memory limit as 268435456.
2. **Stop saves the world.** `POST /stop?t=10` returned after 514 ms; `State.ExitCode` 0, `POST /wait?condition=not-running`
   gave `StatusCode` 0, and the log had `Saving world ... (SIGTERM)` before exit. The next start logged
   `Loading existing world`, so the named volume kept the save.
3. **A hung server is killed at the timeout.** After the `hang` command, `POST /stop?t=3` returned after 3408 ms with
   exit code 137: `t` is the grace period before `SIGKILL`.
4. **Restart and kill.** `POST /restart?t=10` returned after 791 ms and emitted `kill, stop, die, start, restart`.
   `POST /kill?signal=SIGKILL` emitted `kill, die` with exit code 137.
5. **Remove does not remove named volumes.** `DELETE /containers/{id}?v=1&force=1` left the named volume `gw-s3-data`
   in place. Without a named volume, the image's `VOLUME /data` creates an anonymous volume (label
   `com.docker.volume.anonymous`): `DELETE` without `v` left it behind, with `v=1` it was removed. Core must remove a
   named volume itself, with `DELETE /volumes/{name}`, and should always mount a named volume on every image `VOLUME`.
6. **Restart policy.** With `unless-stopped`, a `crash` (exit 1) was followed by Docker starting the container again
   within about one second: events `die(1), start`, **no `restart` event**, `RestartCount` 1. After an API stop it
   stayed `exited`. With `no`, a crash left it `exited`.

### Console output (check 2; `src/core-restart.ts`, `src/follower.ts`)

7. **Both output paths are multiplexed** when `Tty=false`: frames of an 8-byte header (stream type 1 or 2, three
   zero bytes, big-endian uint32 size) then the payload; a frame can span chunks. 13 lines of code demux it
   (`demux` in `src/engine.ts`); `docker-modem`'s `demuxStream` does the same and buffers across chunks (read in
   `docker-modem` 5.0.7 `lib/modem.js`).
8. **`logs` survives a Core restart without gaps or duplicates; `attach` does not.** "Core" (`follower.ts`) followed
   the console, was `SIGKILL`ed while the game printed 300 spam lines and ticks, and started again.
   - With `GET /logs?follow=1&timestamps=1` and a cursor (the last line's timestamp and how many lines had it),
     resumed with `since=<cursor − 1 s>` and filtered: 910 lines written, the same 910 lines in the same order as
     Docker's own log, gaps 0, duplicates 0 (asserted).
   - With `POST /attach?stream=1&stdout=1&stderr=1`: 386 of 905 lines were missing, all printed while Core was down.
     An attach only carries what is printed while it is open and has no timestamps.
9. **`since` on logs is inclusive and exact to the nanosecond.** For a line at `...57.640550120Z`, `since=...57.640550120`
   returned that line first; `since=...57.640550121` and `+1 µs` started at the next line. Docker's timestamps have a
   fixed nine-digit fraction (`...12.233732700Z`, trailing zeros kept), so they also sort as strings.
10. **No two lines shared a timestamp** among 910 lines, including 300-line spam bursts. Core should still not
    assume uniqueness: the cursor counts lines per timestamp and the SSE id gets a `~n` suffix on a repeat.
11. **A follow stream ends when the container stops** (151 ms after the stop call) and must be re-opened after the
    next start. The log survives a container restart (1819 lines before, 1822 after) and is deleted with the container.

### Console input (check 3)

12. **Stdin through a hijacked attach works.** `POST /containers/{id}/attach?stream=1&stdin=1&stdout=0&stderr=0`
    with `Connection: Upgrade`, `Upgrade: tcp` returns `101` and a raw socket; writing `save\n` produced
    `World saved` (`lifecycle.ts`). Both clients did it (`with-dockerode.ts`: `attach({hijack: true, ...})`).
13. **Detaching does not touch the game.** After `socket.end()` and after `socket.destroy()` the container kept running,
    and a new attach could still write (`Unknown command: nonsense` logged), so stdin stays open with
    `StdinOnce=false`. After `SIGKILL` of a Node process holding a stdin+stdout attach, the container kept running
    (`core-restart.ts`, attach phase). The Engine API has no signal forwarding: `--sig-proxy` (S1 fact 3) is a feature
    of the `docker` CLI client `[A]` (not read in its source; consistent with the SIGKILL result).
14. Docker emits `attach` and `detach` events for these connections.

### Events (check 4; `src/lifecycle.ts`)

15. **`GET /events?filters={"label":["io.gamewarden.spike=s3"],"type":["container"]}`** streams newline-delimited
    JSON. Seen: `create`, `start`, `kill`, `stop`, `die` (with `exitCode` in `Actor.Attributes`, along with the
    container's labels and `execDuration`), `restart`, `oom`, `destroy`, `attach`, `detach`,
    `health_status: healthy`, `health_status: unhealthy` (the action string carries the status), and for every health
    probe `exec_create: <cmd>`, `exec_start: <cmd>`, `exec_die`.
16. **OOM.** A container limited to 32 MiB that allocated 200 MB emitted `oom` then `die` with exit code 137, and
    `State.OOMKilled` was true.
17. **The daemon keeps only the last 256 events, for the whole host.** `moby` `daemon/events/events.go` has
    `eventsLimit = 256` (read on 2026-12-07). Measured: an unfiltered replay of the last hour returned exactly 256
    events, the oldest 68 s old, because other stacks' health checks fill the buffer. In the first run, a replay with
    `since` 60 s back had already lost the run's first two events. Replay with `since` is a short-gap convenience,
    not a guarantee.
18. **`timeNano` is not a safe JavaScript integer** (`1796659634198600000` > 2^53): `JSON.parse` rounds it. The spike
    reads the digits from the raw line (`parseEvent`).
19. **`since` on events is not reliable below a millisecond.** In three probes with `curl` (`since` at 1 ns before,
    exactly at and 1 ns after an event's `timeNano`), one probe included the event for all three values (and for up to
    +0.3 µs), two excluded it for all three; in `lifecycle.ts`, `since` exactly at the `die` event's time excluded it.
    Not explained; Core must overlap and de-duplicate.

### Health and stats (checks 5 and 6)

20. **Health.** The image's check (`--interval=10s --start-period=10s --retries=3`) reported `healthy` 5.9 s after
    start, before the first full interval. After `hang`, `unhealthy` came 30.4 s later with `FailingStreak` 3.
    `crash` gave `die` with `exitCode` 1.
21. **Stats.** `GET /stats?stream=false` took 1013, 2007 and 2018 ms (it waits for a second sample to fill
    `precpu_stats`); with `one-shot=1` it took 4 to 12 ms but `precpu_stats` was empty, so CPU % needs two samples kept
    by Core. Memory usage and limit are in both.

### SSE relay (check 7; `src/sse.ts`, `curl -N` on the host)

22. **Live console over SSE, input over REST, resume by `Last-Event-ID` works**, including across a Core restart:
    - `GET /console` with no id sent the last 20 lines, then live lines; each event's `id` is the Docker timestamp.
    - `POST /console/input` with `save` returned 202 and the save appeared in the stream; a body with a newline
      returned 400.
    - Reconnecting with `Last-Event-ID` of the last line seen replayed 10 lines from the ring buffer, starting at the
      next line.
    - After killing the server container (Core restart) and starting it again, the game was still running and the
      server refilled its 200-line ring from `logs?tail=200`. After 300 spam lines, a reconnect with the id from
      before the kill replayed 116 lines from Docker's log and 200 from the ring: 320 ids, equal to Docker's log
      between the old id and the last id sent (`cmp`): no gap, no duplicate. Stdin re-attached on the first POST.

### Clients (check 8)

23. **`dockerode` 5.0.1** (Apache-2.0, released 2026-06-24, 14.1 M downloads in the week to 2026-12-06; npm). Its
    dependencies: `docker-modem` 5.0.7 (Apache-2.0, released 2026-03-20), `ssh2` 1.17.0 (MIT, released 2025-08-20),
    `@grpc/grpc-js`, `@grpc/proto-loader`, `protobufjs` 7 (BSD-3-Clause), `tar-fs` 2, `@balena/dockerignore`,
    `split-ca`. The production tree is 66 packages, about 18 MB on disk (`pnpm list --prod`, `du`).
24. **`ssh2` brings native optional builds.** Its `install` script runs `node-gyp` for an optional crypto binding and
    its optional dependency `cpu-features` 0.0.10 runs `node-gyp rebuild`; `protobufjs` has a `postinstall`. pnpm 11
    stopped with `ERR_PNPM_IGNORED_BUILDS` until the three were denied in `pnpm-workspace.yaml`; with them denied,
    nothing native was built (no `.node` file) and every dockerode call over the socket worked. `ssh2` is only used
    for `ssh://` Docker hosts.
25. **`require('dockerode')` loads 205 modules, `ssh2` and `@grpc/grpc-js` included**, in 263 to 303 ms (three runs):
    `lib/docker.js` requires `lib/session.js`, which requires gRPC, at load.
26. **dockerode types and behaviour.** `@types/dockerode` 4.0.2 (MIT, DefinitelyTyped, released 2026-10-09, 13.4 M
    weekly) is a major behind; `tsc` (7.0.2, strict) passed after narrowing two literals, and its overloads type
    `logs({follow: true})` as a stream and `stats({stream: false, 'one-shot': true})` correctly. `getEvents()` is typed
    as `NodeJS.ReadableStream` without `destroy()`. `logs({follow: false})` returns a `Buffer` that is still
    multiplexed. A 404 is an `Error` with `statusCode`, `reason`, `json` and a message
    `(HTTP code 404) no such container - ...`. Without `version`, `docker-modem` calls the unversioned API (`modem.js`).
    Splitting lines, parsing timestamps, cursors and event `timeNano` are left to the caller.
27. **Thin client.** `src/engine.ts` uses only `node:http` (`socketPath`, the `upgrade` event for attach): about 75
    lines for requests, streams, the attach hijack and errors, 13 for the demux; the line, timestamp and event helpers
    (about 55 more) are needed with either client. Response types are written by hand for the fields used. Found in
    the master's review: decoding each frame or chunk on its own broke a multi-byte UTF-8 character split across two
    frames (`Việt` came out as `Vi���t`); `lines` and `ndjson` now keep one `StringDecoder` per stream, checked by
    `src/utf8-split.ts` (fails on the old code, passes on the new); `lifecycle.ts` and `core-restart.ts` were re-run
    and pass. Core's console code must do the same.
28. `undici` 8.14.1 (MIT, released 2026-12-04, 378 M weekly) was not tried. Node's global `fetch` cannot reach a unix
    socket without the `undici` package's `Agent`, and `fetch` has no connection upgrade for attach `[A]`.

## Options

| Option | Cost | Licence | Risk | Notes |
| --- | --- | --- | --- | --- |
| Thin client on `node:http` (spike `engine.ts`) | ~90 lines to own and test; hand-written types for the fields used | none (Node) | We own protocol details (hijack, demux, errors); low, all proven here | Zero dependencies, no install scripts, pinned API version; Core needs ~10 endpoints |
| `dockerode` 5.0.1 + `@types/dockerode` 4.0.2 | 66 packages, ~18 MB, 3 install scripts to deny, ~0.3 s load | Apache-2.0 (+ MIT, BSD-3-Clause deps) | Types a major behind; gRPC and ssh2 loaded for features Core does not use | Covers the whole API; still leaves lines, timestamps, cursors and `timeNano` to us |
| `undici` `Agent` with `socketPath` | One dependency | MIT | Attach needs `undici`'s own upgrade API `[A]` | Not tried |

## Recommendation

**Use a thin client of our own on `node:http`** (confidence: high for the calls proven here, medium that it stays
small as Core grows). Core needs about ten endpoints, all exercised above; `dockerode` adds 66 packages, three install
scripts, a native optional build and gRPC to save about 90 lines, and still leaves the hard parts (line assembly,
timestamps, resume cursors, 64-bit event times) to us. Put it in one module with an integration test against the
fake-game image (ADR-0006 tests), pin the API version (`v1.47` here; the minimum Core supports is an architecture
choice), and consider generating response types from Docker's OpenAPI document if hand-written ones grow `[A]`.

### Call sequence for Core

| Step | Call | Notes |
| --- | --- | --- |
| Create | `POST /volumes/create` (named, labelled); `POST /containers/create?name=` | Fact 1. `OpenStdin`, `StdinOnce=false`, `Tty=false`, `StopTimeout` from the adapter, `LogConfig` with rotation, ports on the configured address, a named volume for every image `VOLUME` (fact 5). |
| Start | `POST /containers/{id}/start` | Then readiness from the log follow (REQ-LC-005); health from `State.Health` and events. |
| Stop | `POST /containers/{id}/stop?t=<adapter timeout>`, then `POST /wait?condition=not-running` | Fact 2, 3. A console-command stop writes to stdin first, then calls `stop` as the fallback. |
| Restart | stop + start through Core's queue | `POST /restart` works (fact 4) but Core should keep one serialized path (REQ-LC-006). |
| Remove | `DELETE /containers/{id}?v=1`; `DELETE /volumes/{name}` only when deleting the instance's data | Fact 5. |
| Console out | `GET /logs?follow=1&stdout=1&stderr=1&timestamps=1`, `tail=N` on Core start, `since=<cursor − 1 s>` on re-open; filter by cursor | Facts 8 to 11. Re-open on every `start` event. |
| Console in | `POST /attach?stream=1&stdin=1` hijacked, stdin only, kept open per running container, re-opened on demand | Facts 12, 13. Never attach stdout. |
| Events | `GET /events` filtered by Core's label and `type=container`, from the time of the last reconcile minus a margin, de-duplicated by `(id, Action, timeNano digits)` | Facts 15 to 19. Events are triggers only: on (re)connect Core lists its containers by label and inspects them (REQ-LC-006), because the replay holds 256 events. |
| Stats | `GET /stats?stream=false&one-shot=1`, two samples for CPU % | Fact 21 (REQ-VIS-007). |

Restart policy: Docker's `unless-stopped` restarts a crash by itself, without a `restart` event and without
back-off limits Core controls (fact 6), which conflicts with REQ-LC-007; `no` leaves crash handling and starting after
a host reboot to Core's reconcile (REQ-LC-006, REQ-LC-008). Which one is a decision for the P2 architecture, not this
note.

### Console resume over SSE

Core keeps a **per-instance ring buffer** of recent lines (REQ-VIS-002, "recent history kept by Core"), filled from
`logs?tail=N` when Core starts and from the follow stream afterwards. The SSE event **id is Docker's log timestamp**
(`~n` added on a repeat), not a Core counter, so an id stays valid across a Core restart. On reconnect with
`Last-Event-ID`: an id in the ring replays from the ring; an id older than the ring reads the gap from Docker's log
with `since=<id>` and then sends the ring; an unknown or newer id sends a `reset` event and recent history. Docker's
log (rotated by `max-size`/`max-file`) is the durable history; the ring only saves a Docker call for the common
short reconnect. This gave no gap and no duplicate across a Core restart (fact 22). The panel re-fetches state after
a reconnect (ADR-0006 consequence); the console needs no re-fetch.
