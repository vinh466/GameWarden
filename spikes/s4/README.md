# Spike S4: host shutdown and boot

Scripts behind [the S4 research note](../../docs/research/2026-12-07-s4-host-shutdown.md). They simulate a Linux host
with Docker-in-Docker, so the real machine is never rebooted and its Docker daemon is never touched.

## How the simulation works

- The "host" is the container `gw-s4-dind` (`docker:dind`, privileged) with its own `/var/lib/docker` in the volume
  `gw-s4-dind-data`. The fake-game image is built on the real host as `gw-s4/fake-game:dev` and loaded into it.
- [dind-init.sh](dind-init.sh) is the container's PID 1 and plays systemd's part: it starts the inner `dockerd` with
  the flags in `/etc/gw-s4-dockerd-args`, and on `SIGTERM` sends `SIGTERM` to `dockerd` alone (like
  `KillMode=process` in `docker.service`) and waits for it.
- **Host shutdown** = `docker stop -t 600 gw-s4-dind`. When `dockerd` has exited, PID 1 exits and the kernel kills
  whatever is left in the container with `SIGKILL`. A real shutdown first sends `SIGTERM` to leftover processes (see
  the note), so the end of this simulation is the worst case, the same as a power cut for leftovers.
- **Boot** = `docker start gw-s4-dind`.
- Inner `dockerd` 29.10.1 (`docker:dind` image `sha256:788c403e…`, created 2026-11-25); cgroupfs, no systemd
  inside, so systemd scope units are not part of the simulation.

## Run

Needs Docker, Bash, `awk`. Each script creates `gw-s4-dind` and its volume from scratch and removes both at the end.
Run one at a time.

```sh
docker pull docker:dind
docker build -t gw-s4/fake-game:dev images/fake-game
spikes/s4/01-shutdown-timeout.sh            # rounds: default, shutdown60, shutdown5, defaultstop60 (~4 min)
spikes/s4/01-shutdown-timeout.sh default    # one round
spikes/s4/02-restart-policies.sh            # ~1 min
spikes/s4/03-live-restore.sh                # ~1 min
```

| Script | Checks |
| --- | --- |
| [01-shutdown-timeout.sh](01-shutdown-timeout.sh) | Daemon stop: `SIGTERM` to containers, which timeout wins (`StopTimeout`, `shutdown-timeout`, `default-stop-timeout`), save or `SIGKILL`, exit code |
| [02-restart-policies.sh](02-restart-policies.sh) | Which containers come back after boot per restart policy, after a manual stop, after a kill at shutdown |
| [03-live-restore.sh](03-live-restore.sh) | `live-restore`: containers kept on daemon stop and re-attached; what a host shutdown does then |
| [lib.sh](lib.sh) | Shared helpers |

Output goes to the terminal; `out/` is ignored by Git if you tee into it.

## Clean up

The scripts remove `gw-s4-dind` and `gw-s4-dind-data` themselves. If a run is interrupted:

```sh
docker rm -f gw-s4-dind; docker volume rm gw-s4-dind-data
```
