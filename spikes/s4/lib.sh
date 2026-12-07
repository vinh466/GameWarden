# Shared helpers for the S4 checks. Source it; do not run it.
# Everything is named gw-s4-*; nothing else on the host is touched.
set -euo pipefail

S4_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${S4_DIR}/../.." && pwd)"
DIND=gw-s4-dind
DIND_VOLUME=gw-s4-dind-data
DIND_IMAGE=docker:dind
GAME_IMAGE=gw-s4/fake-game:dev
# Outer stop timeout: far above anything inside, so the outer daemon never kills the "host" early.
HOST_STOP_TIMEOUT=600

ts() { date -u +%H:%M:%S.%N | cut -c1-12; }
log() { echo "$(ts) [s4] $*"; }
# Run the inner Docker CLI against the inner daemon.
in_docker() { docker exec -i "${DIND}" docker "$@"; }

wait_inner_daemon() {
  local i
  for i in $(seq 1 60); do
    if docker exec "${DIND}" docker info >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  log "inner dockerd did not come up"; docker exec "${DIND}" tail -n 30 /var/log/dockerd.log || true
  return 1
}

# dind_create [dockerd args...]: a fresh "host" with its own /var/lib/docker volume and the fake-game image loaded.
dind_create() {
  dind_remove
  docker volume create "${DIND_VOLUME}" >/dev/null
  docker create --name "${DIND}" --privileged \
    -e DOCKER_TLS_CERTDIR= \
    -v "${DIND_VOLUME}:/var/lib/docker" \
    -v "${S4_DIR}/dind-init.sh:/gw-s4-init.sh:ro" \
    --entrypoint /gw-s4-init.sh \
    "${DIND_IMAGE}" >/dev/null
  dind_set_args "$@"
  docker start "${DIND}" >/dev/null
  wait_inner_daemon
  docker save "${GAME_IMAGE}" | docker exec -i "${DIND}" docker load -q >/dev/null
  log "host up: $(docker exec "${DIND}" docker version --format 'inner dockerd {{.Server.Version}}'), args: ${*:-none}"
}

# dind_set_args [dockerd args...]: daemon flags used from the next start of dockerd.
dind_set_args() {
  local tmp="${S4_DIR}/.tmp-dockerd-args"
  : >"${tmp}"
  local a
  for a in "$@"; do printf '%s\n' "$a" >>"${tmp}"; done
  # docker cp also works while the container is stopped (between "shutdown" and "boot").
  docker cp "${tmp}" "${DIND}:/etc/gw-s4-dockerd-args"
  rm -f "${tmp}"
}

# host_shutdown: SIGTERM to the inner dockerd through PID 1, as systemd stops docker.service. Prints seconds taken.
host_shutdown() {
  local t0 t1
  t0=$(date +%s.%N)
  docker stop -t "${HOST_STOP_TIMEOUT}" "${DIND}" >/dev/null
  t1=$(date +%s.%N)
  log "host shutdown took $(awk -v a="$t0" -v b="$t1" 'BEGIN { printf "%.1f", b - a }') s"
}

host_boot() {
  docker start "${DIND}" >/dev/null
  wait_inner_daemon
  # Give restart policies a moment to act.
  sleep 3
  log "host booted"
}

# Lines of interest from the inner dockerd log of the last run.
dockerd_log_tail() {
  docker exec "${DIND}" sh -c 'grep -E "Stopping|stop|force|Daemon shutdown|shutdown|SIGKILL|signal|restore|Loading containers" /var/log/dockerd.log' \
    | sed -E 's/^time="([^"]+)" /\1 /' | tail -n "${1:-20}" || true
}

init_log_tail() { docker exec "${DIND}" tail -n "${1:-10}" /var/log/gw-s4-init.log || true; }

# world_of <volume>: the world file in an inner volume, or "no world file".
world_of() {
  in_docker run --rm -v "$1:/data" --entrypoint sh "${GAME_IMAGE}" \
    -c 'if [ -f /data/worlds/world.world ]; then tr "\n" " " </data/worlds/world.world; else echo "no world file"; fi'
}

# state_of <container>: status, exit code, restart policy, start/finish times.
state_of() {
  in_docker inspect "$1" --format \
    '{{.Name}} status={{.State.Status}} exit={{.State.ExitCode}} policy={{.HostConfig.RestartPolicy.Name}} restarts={{.RestartCount}} started={{.State.StartedAt}} finished={{.State.FinishedAt}}'
}

dind_remove() {
  docker rm -f "${DIND}" >/dev/null 2>&1 || true
  docker volume rm "${DIND_VOLUME}" >/dev/null 2>&1 || true
}
