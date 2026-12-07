#!/bin/sh
# Runs a shell command inside node:26-slim with this folder mounted at /work, as the calling user.
#   ./docker-run.sh <suffix> '<command>'      container name: gw-s2-<suffix>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
name=$1
shift
exec docker run --rm --name "gw-s2-$name" -u "$(id -u):$(id -g)" \
  -e HOME=/tmp -e npm_config_cache=/tmp/.npm \
  -v "$here:/work" -w /work \
  node:26-slim sh -c "$*"
