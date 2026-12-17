#!/usr/bin/env bash
# A fake game server for tests. It behaves like a dedicated server: log lines, a ready line, stdin commands,
# a world file on a save volume, and a graceful stop on SIGTERM / SIGINT. See README.md.
set -uo pipefail

SAVE_DIR="${FAKE_SAVE_DIR:-/data}"
WORLD="${FAKE_WORLD:-world}"
BUILD="${FAKE_BUILD:-1}"
READY_DELAY="${FAKE_READY_DELAY:-2}"
SAVE_DELAY="${FAKE_SAVE_DELAY:-0}"
TICK="${FAKE_TICK:-10}"
SPAM_LINES="${FAKE_SPAM_LINES:-1000}"
READY_FILE=/tmp/fake-game.ready

BUILD_FILE="${SAVE_DIR}/.build"
AVAILABLE_BUILD_FILE="${SAVE_DIR}/.available-build"
WORLD_FILE="${SAVE_DIR}/worlds/${WORLD}.world"
saves=0
hanging=0

log() { printf '%s [fake-game] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

save_world() {
  local reason="$1"
  log "Saving world '${WORLD}' (${reason})"
  if [[ "${SAVE_DELAY}" != "0" ]]; then sleep "${SAVE_DELAY}"; fi
  mkdir -p "${SAVE_DIR}/worlds" || { log "ERROR cannot create ${SAVE_DIR}/worlds"; return 1; }
  saves=$((saves + 1))
  local tmp="${WORLD_FILE}.tmp"
  if ! {
    printf 'world=%s\n' "${WORLD}"
    printf 'saved_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf 'reason=%s\n' "${reason}"
    printf 'saves_this_run=%s\n' "${saves}"
  } >"${tmp}" || ! mv -f "${tmp}" "${WORLD_FILE}"; then
    log "ERROR world save failed"
    return 1
  fi
  log "World saved to ${WORLD_FILE}"
}

stop() {
  local sig="$1"
  if [[ "${hanging}" == "1" ]]; then
    log "Got ${sig} while hanging; ignoring it"
    return
  fi
  log "Got ${sig}; stopping"
  save_world "${sig}"
  log "Server stopped"
  exit 0
}

trap 'stop SIGTERM' TERM
trap 'stop SIGINT' INT

handle() {
  case "$1" in
    save) save_world "command" ;;
    exit) save_world "exit"; log "Server stopped"; exit 0 ;;
    crash) log "FATAL simulated crash"; exit 1 ;;
    hang) log "Hanging: no output, signals ignored"; hanging=1; rm -f "${READY_FILE}" ;;
    spam) for ((i = 1; i <= SPAM_LINES; i++)); do log "spam line ${i}/${SPAM_LINES}"; done ;;
    "") ;;
    *) log "Unknown command: $1 (try save, exit, crash, hang, spam)" ;;
  esac
}

rm -f "${READY_FILE}"
mkdir -p "${SAVE_DIR}" || { log "ERROR cannot create ${SAVE_DIR}"; exit 1; }
# A restart installs an available build; otherwise keep the existing build, or write FAKE_BUILD on first start.
if [[ -f "${AVAILABLE_BUILD_FILE}" ]]; then
  cp -f "${AVAILABLE_BUILD_FILE}" "${BUILD_FILE}" || { log "ERROR cannot install available build"; exit 1; }
elif [[ ! -f "${BUILD_FILE}" ]]; then
  printf '%s\n' "${BUILD}" >"${BUILD_FILE}" || { log "ERROR cannot write ${BUILD_FILE}"; exit 1; }
fi
log "Starting fake game server, world '${WORLD}', save dir ${SAVE_DIR}"
if [[ -f "${WORLD_FILE}" ]]; then
  log "Loading existing world from ${WORLD_FILE}"
else
  log "No world file yet; a new world will be created"
fi
sleep "${READY_DELAY}" &
wait $! 2>/dev/null
log "Game server ready"
touch "${READY_FILE}"

# Read commands while stdin is open; when it closes (no -i), keep running on a tick.
# `read -t` and `wait` return early on a trapped signal, so the traps run promptly.
stdin_open=1
last_tick=${SECONDS}
while true; do
  if [[ "${hanging}" == "1" ]]; then
    sleep 1 &
    wait $! 2>/dev/null
    continue
  fi
  if [[ "${stdin_open}" == "1" ]]; then
    if IFS= read -r -t 1 line; then
      handle "${line//[$'\r']/}"
    else
      rc=$?
      # rc > 128: timeout or signal. Anything else: EOF.
      if ((rc <= 128)); then stdin_open=0; fi
    fi
  else
    sleep 1 &
    wait $! 2>/dev/null
  fi
  if ((SECONDS - last_tick >= TICK)); then
    log "tick: world '${WORLD}' running, ${saves} save(s) this run"
    last_tick=${SECONDS}
  fi
done
