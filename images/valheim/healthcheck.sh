#!/usr/bin/env bash
# Healthy when the ready line has been seen and the server process is alive.
[[ -f /tmp/valheim.ready ]] && pgrep -f valheim_server.x86_64 >/dev/null
