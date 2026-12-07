#!/bin/sh
# Runs a shell command inside node:26-slim with this folder mounted at /work, as the calling user, with the Docker
# socket mounted and its group added (the socket is never chmod-ed). Mounting the socket is root-equivalent access to
# the host's Docker: the scripts only touch resources named gw-s3-* and labelled io.gamewarden.spike=s3.
#   ./docker-run.sh <suffix> '<command>'                 container name: gw-s3-<suffix>
#   S3_PUBLISH=18431:8080 ./docker-run.sh sse '...'      also publish 127.0.0.1:18431 -> 8080
set -eu
here=$(cd "$(dirname "$0")" && pwd)
name=$1
shift
sock=/var/run/docker.sock
gid=$(stat -c %g "$sock")
publish=""
if [ -n "${S3_PUBLISH:-}" ]; then publish="-p 127.0.0.1:${S3_PUBLISH}"; fi
# shellcheck disable=SC2086
exec docker run --rm --init --name "gw-s3-$name" --label io.gamewarden.spike=s3 \
  -u "$(id -u):$(id -g)" --group-add "$gid" \
  -e HOME=/tmp -e npm_config_cache=/tmp/.npm \
  -v "$sock:/var/run/docker.sock" $publish \
  -v "$here:/work" -w /work \
  node:26-slim sh -c "$*"
