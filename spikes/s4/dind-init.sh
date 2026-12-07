#!/bin/sh
# PID 1 of the gw-s4-dind container: plays the part of systemd for the inner dockerd.
#
# - Starts dockerd with the arguments in /etc/gw-s4-dockerd-args (one per line), so a check can change the daemon's
#   flags between "boots" without recreating the container.
# - On SIGTERM (outer `docker stop`, i.e. "host shutdown") sends SIGTERM to dockerd only, waits for it to exit, then
#   exits. That is what systemd does for docker.service (KillMode=process). When this script exits, the kernel kills
#   every process left in the container with SIGKILL, like the end of a shutdown or a power cut.
# - If dockerd exits while /run/gw-s4-hold exists, the "host" stays up; touching /run/gw-s4-start starts dockerd again
#   (like `systemctl start docker`). Used by the live-restore check.
LOG=/var/log/gw-s4-init.log
now() { date -u +%Y-%m-%dT%H:%M:%S.%N | cut -c1-23; }
say() { echo "$(now) init: $*" >>"$LOG"; }

start_dockerd() {
  set --
  if [ -f /etc/gw-s4-dockerd-args ]; then
    while IFS= read -r a; do [ -n "$a" ] && set -- "$@" "$a"; done </etc/gw-s4-dockerd-args
  fi
  say "starting dockerd $*"
  dockerd-entrypoint.sh dockerd --host=unix:///var/run/docker.sock "$@" >>/var/log/dockerd.log 2>&1 &
  pid=$!
}

stopping=0
term() {
  stopping=1
  say "got SIGTERM; sending SIGTERM to dockerd ($pid)"
  kill -TERM "$pid" 2>/dev/null
}
trap term TERM INT

start_dockerd
while :; do
  wait "$pid"
  if kill -0 "$pid" 2>/dev/null; then continue; fi
  say "dockerd exited"
  if [ "$stopping" = 1 ] || [ ! -e /run/gw-s4-hold ]; then break; fi
  say "hold: host stays up without dockerd"
  while [ "$stopping" = 0 ] && [ ! -e /run/gw-s4-start ]; do sleep 1; done
  if [ "$stopping" = 1 ]; then break; fi
  rm -f /run/gw-s4-start
  start_dockerd
done
say "exiting (host off)"
