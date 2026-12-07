---
id: RES-2026-12-07-s5-existing-images
title: What can GameWarden's own images learn from existing Valheim, Palworld and SteamCMD images?
status: closed
date: 2026-12-07
sources:
  - https://github.com/community-valheim-tools/valheim-server-docker
  - https://github.com/mbround18/valheim-docker
  - https://github.com/thijsvanloef/palworld-server-docker
  - https://github.com/jammsen/docker-palworld-dedicated-server
  - https://github.com/CM2Walki/steamcmd
  - https://github.com/steamcmd/docker
---

# What can GameWarden's own images learn from existing images?

- **Depth:** R2
- **Asked for:** [P2 plan](../plans/p2-architecture/plan.md) packet S5; [ADR-0005](../decisions/0005-own-game-images.md)
  (study, do not run).

## Method and limits

Read on 2026-12-07 by one `scout` worker at effort `low`, from each repository's default branch (commit SHAs not
recorded) and the GitHub API (stars, open issues, last push). Paths and line numbers below are in those repositories.
Mostly READMEs, Dockerfiles and entrypoints were read; gaps are listed at the end. Nothing was run.

## Facts

| Image | Licence | Base, user | Install and update | Stop on `SIGTERM` | Stars / issues / last push |
| --- | --- | --- | --- | --- | --- |
| community-valheim-tools/valheim-server-docker | Apache-2.0 | `debian:trixie-slim`, tini, supervisord; `PUID` default 0 (root) | SteamCMD at start and on `UPDATE_CRON` (`*/15 * * * *`); `STEAMCMD_ARGS=validate` | supervisord (not read) | 2410 / 46 / 2026-10-20 |
| mbround18/valheim-docker | BSD-3-Clause | `steamcmd/steamcmd:ubuntu-*`, `USER steam` | Rust manager "odin" (not read) | `trap clean_up INT TERM` | 859 / 9 / 2026-12-07 |
| thijsvanloef/palworld-server-docker | MIT | `cm2network/steamcmd:root-trixie` (amd64), an arm64 SteamCMD base; runs as `PUID` | update on boot (env names not checked) | REST save, then REST shutdown; forced shutdown on failure | 3218 / 33 / 2026-12-07 |
| jammsen/docker-palworld-dedicated-server | MIT | `cm2network/steamcmd:root` pinned by digest; `PUID`/`PGID` 0 refused | `ALWAYS_UPDATE_ON_START`, `STEAMCMD_VALIDATE_FILES=true`, crons by supercronic | `trap … term_handler` (body not read) | 1010 / 2 / 2026-08-01 |
| CM2Walki/steamcmd (`cm2network/steamcmd`) | MIT | `debian:bookworm-slim`; `bookworm` (`USER steam`) and `-root` targets | SteamCMD downloaded at build | n/a | 286 / 4 / 2026-01-25 |
| steamcmd/docker (`steamcmd/steamcmd`) | MIT | Ubuntu variants | n/a | n/a | 209 / 3 / 2026-09-09 |

Details worth keeping:

1. **Volumes.** The lloesche Valheim image keeps worlds, backups and mod config under `/config` (`/config/worlds_local`)
   and server files under `/opt/valheim`, whose mount is optional and only saves a re-download (README:79-93). Both
   Palworld images use one `/palworld` volume (thijsvanloef README:119; jammsen Dockerfile:251, README:156).
2. **SteamCMD manifests.** lloesche keeps `/opt/valheim/dl/depotcache` beside the install so updates work after a
   Valheim release (README:82). No explicit handling of "state is 0x6" was found by grep. jammsen validates on every
   start (Dockerfile:45), which v1 rejected as slow and not a fix for 0x6 (v1 harvest, SteamCMD fact 2).
3. **Palworld stop.** thijsvanloef traps `SIGTERM` (scripts/init.sh:118-133); `shutdown_server` saves through REST and,
   only if that worked, shuts down through REST, else forces it (scripts/helper_functions.sh:461-475). Its Compose
   example sets `stop_grace_period: 30s` (README:97). REST is on port 8212 (README:103-109).
4. **Non-root.** mbround18 and `cm2network/steamcmd:bookworm` run as user `steam`; jammsen refuses UID 0
   (README:116-117); thijsvanloef starts as root and drops to `PUID`.
5. **Health checks.** mbround18 `pidof valheim_server.x86_64` (Dockerfile:174); thijsvanloef checks the server PID
   with `--start-period=5m` (Dockerfile:302-303); jammsen `pgrep PalServer-Linux` (Dockerfile:253-254); lloesche has
   none in the Dockerfile and serves a `status.json` over busybox httpd (README:170-171).
6. **Config by environment.** lloesche renders env into config files with `env2cfg` (for example `BEPINEXCFG_*`,
   README:339-361) and exposes hooks such as `PRE_BEPINEX_CONFIG_HOOK` (README:263-264). Key names: `SERVER_NAME`,
   `WORLD_NAME`, `UPDATE_CRON`, `BACKUPS_CRON`, `PUID`.
7. **Mods.** lloesche: `BEPINEX=true`, plugins in `/config/bepinex/plugins` (README:162); ValheimPlus is an
   alternative that cannot be combined with it (README:159).
8. **Extras GameWarden does not want in an image** `[A]`: built-in cron updates and backups (lloesche, jammsen) and
   Discord hooks; in GameWarden, Core schedules jobs (REQ-LC-002).
9. **arm64.** thijsvanloef builds arm64 through an arm64 SteamCMD base; no box64 seen.
10. **Valheim 1.0 save layout (Q-007).** Only a third-party source: the lloesche README (:104, :132) says that for 1.0
    worlds `WORLD_NAME` is "the directory inside `worlds_local/`", while older saves are `<name>.db` + `<name>.fwl`.
    That points to one folder per world `[A]`; S1 checks it on a real server.

## Options

| Option | Cost | Licence | Risk | Notes |
| --- | --- | --- | --- | --- |
| Base on `debian:trixie-slim`, install SteamCMD ourselves | A few Dockerfile lines | Debian, Valve SteamCMD terms | We own SteamCMD updates | Same distro as lloesche and current cm2network |
| Base on `cm2network/steamcmd` (pinned by digest) | Least work | MIT | An outside image in our supply chain | jammsen and thijsvanloef do this |
| Base on `steamcmd/steamcmd` (Ubuntu) | Little | MIT | Ubuntu base is larger `[A]` | mbround18 does this |

## Recommendation

Conclusion (2026-12-07, agent; reversible, recorded for S1):

- Build from `debian:trixie-slim` with SteamCMD installed in our Dockerfile, `tini` as PID 1, user `steam` non-root,
  base pinned by digest. It keeps the supply chain to Debian and Valve, as the images are products (ADR-0005).
- Two volumes per instance: server files and saves (REQ-IMG-003). Do not validate on every start; repair a stale
  manifest instead (REQ-IMG-005) and keep the depot cache with the install.
- `SIGTERM` handler in a small entrypoint; for Palworld, REST save then REST shutdown with a forced fallback, as
  thijsvanloef does (REQ-IMG-004). A `HEALTHCHECK` with a start period.
- No cron updates, backups or Discord inside the images; Core does that.
- Apache-2.0 and MIT code may be reused with credit and licence notice; check each file copied.

Confidence: medium. Gaps: mbround18's odin, thijsvanloef's update variables and mods, jammsen's `term_handler` body,
and SteamCMD 0x6 handling beyond a grep were not read.
