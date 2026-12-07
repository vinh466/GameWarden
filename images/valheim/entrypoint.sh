#!/usr/bin/env bash
# Valheim dedicated server entrypoint: install or update with SteamCMD, render launch arguments from the environment,
# run the server, and stop it gracefully on SIGTERM / SIGINT. See README.md.
set -uo pipefail

APP_ID=896660
STEAMCMD=/opt/steamcmd/steamcmd.sh
SERVER_DIR="${SERVER_DIR:-/opt/valheim}"
SAVE_DIR="${SAVE_DIR:-/data}"
# SteamCMD writes its own logs under $HOME/Steam/logs (checked 2026-12-07), not beside steamcmd.sh.
STEAM_LOGS="${HOME:-/home/steam}/Steam/logs"
MANIFEST="${SERVER_DIR}/steamapps/appmanifest_${APP_ID}.acf"
READY_FILE=/tmp/valheim.ready

SERVER_NAME="${SERVER_NAME:-GameWarden Valheim}"
WORLD_NAME="${WORLD_NAME:-Dedicated}"
SERVER_PASSWORD="${SERVER_PASSWORD:-}"
SERVER_PORT="${SERVER_PORT:-2456}"
SERVER_PUBLIC="${SERVER_PUBLIC:-0}"
SAVE_INTERVAL="${SAVE_INTERVAL:-1800}"
CROSSPLAY="${CROSSPLAY:-0}"
UPDATE_ON_START="${UPDATE_ON_START:-1}"
STOP_SIGNAL="${STOP_SIGNAL:-INT}"
READY_PATTERN="${READY_PATTERN:-Opened Steam server}"
SERVER_ARGS="${SERVER_ARGS:-}"

log() { printf '%s [entrypoint] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*"; exit 1; }

child=""
stopping=0
stop_started=0

on_signal() {
  local sig="$1"
  stopping=1
  stop_started=${SECONDS}
  rm -f "${READY_FILE}"
  if [[ -n "${child}" ]] && kill -0 "${child}" 2>/dev/null; then
    log "Got ${sig}; sending SIG${STOP_SIGNAL} to pid ${child} and waiting for it to save and exit"
    kill -s "${STOP_SIGNAL}" "${child}" 2>/dev/null
  else
    log "Got ${sig}; nothing running"
  fi
}
trap 'on_signal SIGTERM' TERM
trap 'on_signal SIGINT' INT

# Wait for the child; `wait` returns early when a trapped signal arrives, so loop until it is gone.
wait_child() {
  while kill -0 "${child}" 2>/dev/null; do
    wait "${child}"
  done
  # Bash keeps the exit status of a reaped background job; this returns it rather than a signal's 128+n.
  wait "${child}"
}

is_true() { [[ "${1,,}" =~ ^(1|true|yes|on)$ ]]; }

validate_env() {
  [[ "${SERVER_PORT}" =~ ^[0-9]+$ ]] && ((SERVER_PORT >= 1 && SERVER_PORT <= 65533)) \
    || die "SERVER_PORT must be a number from 1 to 65533 (the server also uses SERVER_PORT+1)"
  [[ "${SAVE_INTERVAL}" =~ ^[0-9]+$ ]] && ((SAVE_INTERVAL > 0)) || die "SAVE_INTERVAL must be a positive number of seconds"
  [[ "${STOP_SIGNAL}" =~ ^(INT|TERM)$ ]] || die "STOP_SIGNAL must be INT or TERM"
  [[ -n "${WORLD_NAME}" ]] || die "WORLD_NAME must not be empty"
  [[ -n "${SERVER_NAME}" ]] || die "SERVER_NAME must not be empty"
  ((${#SERVER_PASSWORD} >= 5)) || die "SERVER_PASSWORD must be at least 5 characters"
  [[ "${SERVER_NAME}" != *"${SERVER_PASSWORD}"* ]] || die "SERVER_PASSWORD must not be part of SERVER_NAME"
}

# Print the end of SteamCMD's own logs; its error detail is there, not on stdout (v1 harvest, SteamCMD fact 4).
steamcmd_error_detail() {
  local f
  for f in "${STEAM_LOGS}/stderr.txt" "${STEAM_LOGS}/content_log.txt"; do
    if [[ -s "${f}" ]]; then
      log "--- last lines of ${f} ---"
      { tail -n 20 "${f}"; echo; } | sed -e '/^$/d' -e 's/^/[steamcmd-log] /'
    fi
  done
}

# Run one SteamCMD app_update; extra args (such as `validate`) are appended. Output goes to $1 and to stdout.
# SteamCMD writes the file directly and `tail --pid` streams it, draining the rest once SteamCMD exits, so the file is
# complete before it is grepped (a `tee` in a process substitution could still be writing).
run_steamcmd() {
  local out="$1"
  shift
  : >"${out}"
  "${STEAMCMD}" +force_install_dir "${SERVER_DIR}" +login anonymous +app_update "${APP_ID}" "$@" +quit \
    >"${out}" 2>&1 &
  child=$!
  tail -n +1 -f --pid="${child}" "${out}" &
  local streamer=$!
  wait_child
  local rc=$?
  child=""
  wait "${streamer}" 2>/dev/null
  ((stopping)) && { log "Stopped during install"; exit 143; }
  if ((rc == 0)) && grep -qE "Success! App '${APP_ID}' (fully installed|already up to date)" "${out}"; then
    return 0
  fi
  log "SteamCMD failed (exit ${rc})"
  return 1
}

install_or_update() {
  local out=/tmp/steamcmd-output.txt
  log "Installing or updating app ${APP_ID} into ${SERVER_DIR}"
  rm -f "${STEAM_LOGS}/stderr.txt" "${STEAM_LOGS}/content_log.txt"
  if run_steamcmd "${out}"; then
    return 0
  fi
  steamcmd_error_detail
  # A stale app manifest is not fixed by a plain retry: move it aside and retry once with validate (REQ-IMG-005;
  # v1 harvest, SteamCMD fact 1). v1 saw "state is 0x6 after update job"; a seeded stale manifest gave 0x20006 on
  # 2026-12-07. Both end in 6 (Update Required + Fully Installed); 0x202 (disk or licence) does not match.
  if [[ -f "${MANIFEST}" ]] && grep -qE "state is 0x[0-9a-fA-F]*6 after update job" "${out}"; then
    local aside
    aside="${MANIFEST}.stale-$(date -u +%Y%m%dT%H%M%SZ)"
    log "Stale app manifest suspected; moving ${MANIFEST} to ${aside} and retrying once with validate"
    mv -f "${MANIFEST}" "${aside}"
    rm -f "${STEAM_LOGS}/stderr.txt" "${STEAM_LOGS}/content_log.txt"
    if run_steamcmd "${out}" validate; then
      log "Repair succeeded"
      return 0
    fi
    steamcmd_error_detail
  fi
  return 1
}

build_id() {
  [[ -f "${MANIFEST}" ]] && sed -n 's/^[[:space:]]*"buildid"[[:space:]]*"\([0-9]*\)".*/\1/p' "${MANIFEST}" | head -n 1
}

# Echo the server's output and mark the server ready when the ready line appears.
watch_output() {
  local line
  while IFS= read -r line; do
    printf '%s\n' "${line}"
    if [[ ! -f "${READY_FILE}" ]] && [[ "${line}" =~ ${READY_PATTERN} ]]; then
      touch "${READY_FILE}"
      log "Server is ready (matched: ${line})"
    fi
  done
}

main() {
  rm -f "${READY_FILE}"
  validate_env
  mkdir -p "${SAVE_DIR}" || die "cannot create ${SAVE_DIR}"
  [[ -w "${SAVE_DIR}" ]] || die "${SAVE_DIR} is not writable by uid $(id -u)"
  [[ -w "${SERVER_DIR}" ]] || die "${SERVER_DIR} is not writable by uid $(id -u)"

  if is_true "${UPDATE_ON_START}" || [[ ! -x "${SERVER_DIR}/valheim_server.x86_64" ]]; then
    install_or_update || die "install or update of app ${APP_ID} failed; see the SteamCMD output above"
  else
    log "UPDATE_ON_START is off; skipping SteamCMD"
  fi
  [[ -x "${SERVER_DIR}/valheim_server.x86_64" ]] || die "${SERVER_DIR}/valheim_server.x86_64 not found"
  log "Valheim server build id: $(build_id || echo unknown)"
  ((stopping)) && { log "Stopped before the server started"; exit 0; }

  local args=(
    -nographics -batchmode
    -name "${SERVER_NAME}"
    -port "${SERVER_PORT}"
    -world "${WORLD_NAME}"
    -password "${SERVER_PASSWORD}"
    -savedir "${SAVE_DIR}"
    -saveinterval "${SAVE_INTERVAL}"
    -public "$(is_true "${SERVER_PUBLIC}" && echo 1 || echo 0)"
  )
  is_true "${CROSSPLAY}" && args+=(-crossplay)
  if [[ -n "${SERVER_ARGS}" ]]; then
    local extra
    read -r -a extra <<<"${SERVER_ARGS}"
    args+=("${extra[@]}")
  fi

  log "Starting Valheim: name='${SERVER_NAME}' world='${WORLD_NAME}' port=${SERVER_PORT} public=$(is_true "${SERVER_PUBLIC}" && echo 1 || echo 0) saveinterval=${SAVE_INTERVAL} crossplay=$(is_true "${CROSSPLAY}" && echo 1 || echo 0) savedir=${SAVE_DIR}"
  cd "${SERVER_DIR}" || die "cannot cd to ${SERVER_DIR}"
  export LD_LIBRARY_PATH="${SERVER_DIR}/linux64${LD_LIBRARY_PATH:+:${LD_LIBRARY_PATH}}"
  export SteamAppId=892970
  # `0<&0`: a background job would get /dev/null as stdin; pass the container's stdin through instead.
  ./valheim_server.x86_64 "${args[@]}" 0<&0 > >(watch_output) 2>&1 &
  child=$!
  wait_child
  local rc=$?
  child=""
  rm -f "${READY_FILE}"
  if ((stopping)); then
    log "Valheim exited with code ${rc} $((SECONDS - stop_started)) s after the stop signal"
    # The server's own code: 0 after a clean save; anything else tells the caller the stop did not end cleanly.
    exit "${rc}"
  fi
  log "Valheim exited unexpectedly with code ${rc}"
  exit "${rc}"
}

main "$@"
