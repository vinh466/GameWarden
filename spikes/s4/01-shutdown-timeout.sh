#!/usr/bin/env bash
# Check 1: what a stopping dockerd does to running game containers, and which timeout wins.
#
# Each round "boots" a fresh host with the given daemon flags, starts fake games with different save times and stop
# timeouts, "shuts the host down" (SIGTERM to dockerd), boots it again and reports, per container: when it got
# SIGTERM, when it ended, its exit code, and whether the world file was written.
#
# Restart policy is `no` here so the exit state survives the boot; check 2 covers restart policies.
#
#   spikes/s4/01-shutdown-timeout.sh              all rounds
#   spikes/s4/01-shutdown-timeout.sh default      one round: default | shutdown60 | shutdown5 | defaultstop60
source "$(dirname "$0")/lib.sh"

# name save-delay stop-timeout(empty = not set)
CASES=(
  "gw-s4-quick 0 -"
  "gw-s4-save12 12 -"
  "gw-s4-save25 25 -"
  "gw-s4-save25-st60 25 60"
  "gw-s4-save8-st5 8 5"
)

run_round() {
  local round="$1"; shift
  echo
  log "=== round ${round}: dockerd $* ==="
  dind_create "$@"
  log "daemon: $(in_docker info --format 'live-restore={{.LiveRestoreEnabled}}') $(docker exec "${DIND}" cat /etc/gw-s4-dockerd-args | tr '\n' ' ')"
  local c name delay st
  for c in "${CASES[@]}"; do
    read -r name delay st <<<"$c"
    local stop_args=()
    [[ "$st" != "-" ]] && stop_args=(--stop-timeout "$st")
    in_docker run -d --name "$name" --restart no "${stop_args[@]}" \
      -v "${name}-data:/data" -e FAKE_SAVE_DELAY="$delay" -e FAKE_READY_DELAY=1 "${GAME_IMAGE}" >/dev/null
  done
  sleep 4
  in_docker ps --format '{{.Names}} {{.Status}}'

  host_shutdown
  host_boot
  log "init (systemd stand-in) log:"
  init_log_tail 4

  log "dockerd log at shutdown:"
  dockerd_log_tail 30
  for c in "${CASES[@]}"; do
    read -r name delay st <<<"$c"
    echo "--- ${name} (FAKE_SAVE_DELAY=${delay}, --stop-timeout ${st})"
    state_of "$name"
    in_docker inspect "$name" --format 'StopTimeout={{.Config.StopTimeout}}'
    in_docker logs -t "$name" 2>&1 | grep -E 'Got SIG|Saving|saved|stopped' || echo "(no stop lines in the log)"
    echo "world: $(world_of "${name}-data")"
  done
}

round="${1:-all}"
case "$round" in
  default | all) run_round default ;;&
  shutdown60 | all) run_round shutdown60 --shutdown-timeout=60 ;;&
  shutdown5 | all) run_round shutdown5 --shutdown-timeout=5 ;;&
  defaultstop60 | all) run_round defaultstop60 --default-stop-timeout=60 ;;&
  *) ;;
esac
dind_remove
log "done; gw-s4-dind and its volume removed"
