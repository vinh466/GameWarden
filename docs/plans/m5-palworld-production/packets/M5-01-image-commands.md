# M5-01: Image commands and contract label

- **Milestone:** [M5](../plan.md) · **Depends on:** M2-11 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-BK-004 (prerequisite), REQ-IMG-002, REQ-IMG-006
- **Branch:** `feat/m5-01-image-commands`

## Goal

The Palworld and fake-game images carry `gw-update-check`, `gw-players` and `gw-announce` and the contract label, so
Core can check for updates, count players and announce restarts with `exec`.

## Read first

- [Image contract](../../../architecture/contracts/image.md#proposed-additions): Proposed additions (commands, exit
  codes, label).
- `images/palworld/extras/gw-palworld`: `count_players`, `announce`, `cmd_update_check` and their helpers (the logic
  to move; the REST calls already run inside the container there).
- `images/palworld/README.md`, `images/fake-game/README.md`, `images/fake-game/fake-game.sh`.

## Paths

`images/palworld/{Dockerfile,README.md,gw-update-check,gw-players,gw-announce}`,
`images/palworld/extras/gw-palworld` (may call the new commands), `images/fake-game/{Dockerfile,README.md,fake-game.sh,gw-update-check,gw-players,gw-announce}`,
`adapters/palworld/adapter.json`, `adapters/fake-game/adapter.json`, `docs/architecture/contracts/image.md`.

## Spec

- **Palworld** (Bash, `set -euo pipefail`, `shellcheck` clean):
  - `gw-update-check`: installed build id from the app manifest; public build id with SteamCMD `app_info_print`
    (cache removed first, as the helper does); prints `{"installed":"…","available":"…"}`; exit 0 equal, 10 different,
    1 on error with the reason on stderr. Timeout 180 s.
  - `gw-players`: count players through REST `/v1/api/players` with the admin password from the container env; prints
    the number; exit 1 when the API does not answer.
  - `gw-announce <message>`: REST `/v1/api/announce`; exit 0 or 1. Message ≤ 200 characters, JSON-escaped.
  - Dockerfile: copy the three into `/usr/local/bin`, `LABEL io.github.vinh466.gamewarden.contract="1"`.
  - README: a "Commands" section; version notes for `0.2.0` (data contract `Update in place`).
- **Fake game**:
  - At start write `FAKE_BUILD` (default `1`) to `/data/.build`.
  - `gw-update-check`: installed = `/data/.build`; available = `/data/.available-build` if present, else installed;
    same output and exit codes.
  - `gw-players`: `/data/.players` content, else `0`. `gw-announce <message>`: prints `announce: <message>` to the
    container's main log (write to `/proc/1/fd/1`) and exits 0.
  - Label `contract=1`; README section; version `0.2.0`.
- **Adapters** after the image releases: Palworld `version` `0.2.0` and `commands` `{ updateCheck: ["gw-update-check"],
  players: ["gw-players"], announce: ["gw-announce"] }`; fake game the same at `0.2.0`.
- The image contract page: move the three commands and the label from "Proposed additions" into "The image must".

## Tests

- `images.yml` builds both and runs `shellcheck`.
- Manual, in the PR, on the dev machine with `gw-dev-` names: Palworld `gw-update-check` prints both ids and exits 0;
  `gw-players` prints `0`; `gw-announce test` exits 0. Fake game: writing `/data/.available-build` = `2` makes
  `gw-update-check` exit 10.

## Done when

- CI green. Owner: tag `images/palworld/v0.2.0` and `images/fake-game/v0.2.0`, then the adapters' versions are bumped in
  this PR or a follow-up.

## Preflight additions (2026-12-17)

Decided by the orchestrator after a spec review against the merged code; they override the Spec above where they
differ.

- Contradiction with merged code: the install job's `build-id` step (`apps/core/src/app/jobs/install.ts`) execs
  `updateCheck` with a 60 s timeout, accepts only exit 0 and stores the first stdout line. This PR changes it: parse
  `installed` from the command's JSON line, accept exit 0 and 10, timeout 180 s, and a failed or timed-out check never
  fails the install (log at warn, keep the old build id). Paths add that file and its test. The adapters get
  `commands` only in a follow-up, after the image tags exist.
- Docker cannot kill an exec, so Core's timeout only drops the stream. Each command bounds itself with
  `timeout -k 10 170`. Stdout is exactly one line; SteamCMD output goes to stderr. Keep `curl -K -` so a password is
  never on a command line.
- Fake game: at start, if `/data/.available-build` exists, copy it to `/data/.build`; otherwise write `FAKE_BUILD`
  only when `.build` is missing (today it rewrites `.build` on every start, so an update would stay "available" forever).
- Palworld: `gw-update-check` exits 1 (unknown) when `UPDATE_ON_START` is off, because a restart would not update and
  the update job would loop.
- Contract label: Core refuses an image whose `io.github.vinh466.gamewarden.contract` label has a major version other
  than 1 (no label counts as 1 until M5 ships). Install and image update check it after the pull and before creating a
  container; the job fails with code `image-contract` and a message naming the label value. Add the code to the API
  page's error list. Paths add `apps/core/src/app/jobs/install.ts` (already above) and `docs/architecture/contracts/api.md`.
- Docker test through `DockerRuntime.exec` on the fake game: `gw-update-check` exits 0, then 10 after writing
  `.available-build`; `gw-players` prints `0`; `gw-announce x` shows up in `logs()`.

## Out of scope

- Core using the commands (M5-02, M5-03).
