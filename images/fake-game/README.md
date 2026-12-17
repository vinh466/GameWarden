# Fake game server image

A tiny image that behaves like a dedicated game server, for GameWarden's tests. It needs no download, starts in
seconds and lets a test trigger saves, crashes, hangs and log floods on purpose
([ADR-0005](../../docs/decisions/0005-own-game-images.md)).

- Base: `debian:trixie-slim` pinned by digest, plus `tini` as PID 1. Runs as user `game` (uid 1000).
- The server is one Bash script, [fake-game.sh](fake-game.sh).

## Behaviour

1. Prints `Starting fake game server ...`, then `Loading existing world ...` or `No world file yet ...`.
2. After `FAKE_READY_DELAY` seconds prints the ready line `Game server ready` and marks itself healthy.
3. Reads one command per line on stdin while stdin is open; prints a `tick:` line every `FAKE_TICK` seconds.
4. On `SIGTERM` or `SIGINT` (`docker stop`), saves the world and exits 0.

| stdin command | Effect | Exit code |
| --- | --- | --- |
| `save` | Writes the world file | keeps running |
| `exit` | Writes the world file, then exits | 0 |
| `crash` | Exits without saving | 1 |
| `hang` | Stops reading stdin, ignores `SIGTERM`/`SIGINT`, turns unhealthy; only `SIGKILL` ends it | 137 after `docker stop` |
| `spam` | Prints `FAKE_SPAM_LINES` log lines at once | keeps running |

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `FAKE_WORLD` | `world` | World name; the file is `<save dir>/worlds/<name>.world` |
| `FAKE_SAVE_DIR` | `/data` | Save directory |
| `FAKE_BUILD` | `1` | Build id written to `<save dir>/.build` when that file is missing |
| `FAKE_READY_DELAY` | `2` | Seconds before the ready line |
| `FAKE_SAVE_DELAY` | `0` | Seconds a save takes (to test stop timeouts) |
| `FAKE_TICK` | `10` | Seconds between `tick:` lines |
| `FAKE_SPAM_LINES` | `1000` | Lines printed by `spam` |

## Commands

The image puts three commands on `PATH` for `docker exec` (GameWarden Core uses them). They run as `game`, read
`FAKE_SAVE_DIR` (default `/data`), and finish within 180 s.

| Command | Does | Exit codes |
| --- | --- | --- |
| `gw-update-check` | Prints `{"installed":"<build id>","available":"<build id>"}`: installed is `.build`; available is `.available-build` when present, else installed | 0 up to date, 10 update available, 1 error |
| `gw-players` | Prints the content of `.players`, or `0` when the file is missing | 0, or 1 when the file is not a number |
| `gw-announce MESSAGE` | Writes `announce: MESSAGE` to the container's main log (`/proc/1/fd/1`) and prints nothing | 0, or 1 when no message is given |

- At start the image writes `FAKE_BUILD` (default `1`) to `.build` only when `.build` is missing. If
  `.available-build` exists at start, it is copied to `.build` instead, so a restart installs the available build.
- The image carries the contract label `io.github.vinh466.gamewarden.contract=1`, which Core checks before it creates a
  container.

## Volumes

- `/data`: saves and the `.build`, `.available-build` and `.players` files. Owned by uid 1000; a bind mount must be
  writable by that uid.

## Ports

None.

## Health

`HEALTHCHECK` passes once the ready line is printed and fails after `hang`.

## Usage

Published image: `ghcr.io/vinh466/gamewarden/fake-game` (tags `X.Y.Z`, `latest` and `edge`; see
[versioning and release](../../docs/guides/versioning-and-release.md)).

```sh
docker pull ghcr.io/vinh466/gamewarden/fake-game:latest
docker run -d --name fake -i -v fake-data:/data ghcr.io/vinh466/gamewarden/fake-game:latest
docker attach --sig-proxy=false fake    # type: save, spam, exit ...
docker stop fake                        # saves, exits 0 in well under a second
```

Or build it locally:

```sh
docker build -t fake-game:dev images/fake-game
docker run -d --name fake -i -v fake-data:/data fake-game:dev
```

Use `--sig-proxy=false` with `docker attach`: otherwise a signal to the attach client (Ctrl-C, `timeout`) is passed
on to the server and stops it.

## Version notes

- **0.2.0** — data contract: `Update in place`. Adds `gw-update-check`, `gw-players`, `gw-announce`, the `FAKE_BUILD`
  variable, the `/data/.build`, `/data/.available-build` and `/data/.players` files, and the contract label
  `io.github.vinh466.gamewarden.contract=1`.
- **0.1.0** — first release.

## Credits

Written for GameWarden; no third-party code.
