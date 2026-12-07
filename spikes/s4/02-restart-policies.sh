#!/usr/bin/env bash
# Check 2: which containers come back after a host shutdown and boot, per restart policy.
#
# Default daemon flags. Containers: one per restart policy; an `unless-stopped` and an `always` container stopped by
# hand before the shutdown; an `on-failure` and an `unless-stopped` container whose save is slower than the stop
# timeout, so the shutdown kills them (exit 137). After boot: state, restart count, and whether the new run loaded the
# world written at shutdown.
#
#   spikes/s4/02-restart-policies.sh
source "$(dirname "$0")/lib.sh"

# name policy save-delay stop-by-hand-before-shutdown
CASES=(
  "gw-s4-rp-no no 0 n"
  "gw-s4-rp-on-failure on-failure 0 n"
  "gw-s4-rp-always always 0 n"
  "gw-s4-rp-unless-stopped unless-stopped 0 n"
  "gw-s4-rp-unless-stopped-manual unless-stopped 0 y"
  "gw-s4-rp-always-manual always 0 y"
  "gw-s4-rp-on-failure-killed on-failure 30 n"
  "gw-s4-rp-unless-stopped-killed unless-stopped 30 n"
)

dind_create
for c in "${CASES[@]}"; do
  read -r name policy delay manual <<<"$c"
  in_docker run -d --name "$name" --restart "$policy" \
    -v "${name}-data:/data" -e FAKE_SAVE_DELAY="$delay" -e FAKE_READY_DELAY=1 "${GAME_IMAGE}" >/dev/null
done
sleep 4
for c in "${CASES[@]}"; do
  read -r name policy delay manual <<<"$c"
  if [[ "$manual" == y ]]; then in_docker stop "$name" >/dev/null; log "stopped ${name} by hand"; fi
done
log "before shutdown:"
in_docker ps -a --format '{{.Names}} {{.Status}}' | sort

host_shutdown
host_boot
sleep 5

log "after boot:"
for c in "${CASES[@]}"; do
  read -r name policy delay manual <<<"$c"
  echo "--- ${name} (policy ${policy}, FAKE_SAVE_DELAY=${delay}, stopped by hand: ${manual})"
  state_of "$name"
  in_docker logs -t "$name" 2>&1 | grep -E 'Starting|Loading existing|No world file|Got SIG|World saved' || true
  echo "world: $(world_of "${name}-data")"
done

dind_remove
log "done; gw-s4-dind and its volume removed"
