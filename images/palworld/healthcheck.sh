#!/usr/bin/env bash
# Healthy when the REST API answers GET /v1/api/info with 200 (GF-PALWORLD-006). Runs with the container's
# environment; the password goes to curl on stdin, so it is not on any command line.
printf 'user = "admin:%s"\n' "${ADMIN_PASSWORD:-}" \
  | curl -fsS -o /dev/null --max-time 4 -K - http://127.0.0.1:8212/v1/api/info
