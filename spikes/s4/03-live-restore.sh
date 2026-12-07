#!/usr/bin/env bash
# Check 3: what `live-restore` changes.
#
#   a. Stop dockerd alone (the "host" stays up, like `systemctl stop docker` or a Docker upgrade): does the game keep
#      running, and does it get SIGTERM or save? Then start dockerd again: is the container re-attached?
#   b. Host shutdown with live-restore on (SIGTERM to dockerd, then everything left is killed): is the world saved?
#      After boot, does the `unless-stopped` container come back?
#
#   spikes/s4/03-live-restore.sh
source "$(dirname "$0")/lib.sh"

NAME=gw-s4-lr
game_procs() { docker exec "${DIND}" ps -o pid,ppid,args | grep -E 'containerd|dockerd|fake-game' | grep -v -E 'ps -o|grep' || true; }
world_on_disk() {
  local f="/var/lib/docker/volumes/${NAME}-data/_data/worlds/world.world"
  docker exec "${DIND}" sh -c "if [ -f $f ]; then tr '\n' ' ' <$f; else echo 'no world file'; fi"
}

dind_create --live-restore
log "daemon: $(in_docker info --format 'live-restore={{.LiveRestoreEnabled}}')"
in_docker run -d --name "${NAME}" --restart unless-stopped -v "${NAME}-data:/data" -e FAKE_READY_DELAY=1 "${GAME_IMAGE}" >/dev/null
sleep 4
state_of "${NAME}"

echo
log "=== a. stop dockerd only, host stays up ==="
docker exec "${DIND}" touch /run/gw-s4-hold
t0=$(date +%s.%N)
docker exec "${DIND}" sh -c 'kill -TERM "$(pidof dockerd)"'
while docker exec "${DIND}" pidof dockerd >/dev/null 2>&1; do sleep 0.2; done
t1=$(date +%s.%N)
log "dockerd stopped in $(awk -v a="$t0" -v b="$t1" 'BEGIN { printf "%.1f", b - a }') s"
log "dockerd log:"; dockerd_log_tail 6
log "game processes without dockerd:"; game_procs
log "world on disk: $(world_on_disk)"
sleep 5
log "after 5 s, still:"; game_procs

docker exec "${DIND}" touch /run/gw-s4-start
wait_inner_daemon
sleep 2
log "dockerd started again:"; dockerd_log_tail 3
state_of "${NAME}"
in_docker logs -t "${NAME}" 2>&1 | grep -E 'Starting|Got SIG|World saved' || true
docker exec "${DIND}" rm -f /run/gw-s4-hold

echo
log "=== b. host shutdown with live-restore on ==="
host_shutdown
log "init log:"; docker start "${DIND}" >/dev/null; wait_inner_daemon; sleep 3
init_log_tail 6
log "dockerd log around the shutdown:"; dockerd_log_tail 12
state_of "${NAME}"
in_docker logs -t "${NAME}" 2>&1 | grep -E 'Starting|Loading existing|No world file|Got SIG|World saved' || true
echo "world: $(world_of "${NAME}-data")"

dind_remove
log "done; gw-s4-dind and its volume removed"
