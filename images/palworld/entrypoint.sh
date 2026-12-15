#!/usr/bin/env bash
# Palworld dedicated server entrypoint: download SteamCMD if missing, install or update the server, render
# PalWorldSettings.ini from the environment, run the server, and stop it gracefully on SIGTERM / SIGINT through the
# REST API (save, then shutdown). See README.md.
set -uo pipefail

APP_ID=2394010
SERVER_DIR="${SERVER_DIR:-/opt/palworld}"
DATA_DIR="${DATA_DIR:-/data}"
STEAMCMD_DIR="${SERVER_DIR}/steamcmd"
STEAMCMD="${STEAMCMD_DIR}/steamcmd.sh"
# media.steampowered.com serves the same tarball as steamcdn-a.akamaihd.net, which some ISP resolvers answer with a
# loopback address (v1 harvest, SteamCMD fact 6; S1 note, fact 4).
STEAMCMD_URL="${STEAMCMD_URL:-https://media.steampowered.com/client/installer/steamcmd_linux.tar.gz}"
# SteamCMD writes its own logs under $HOME/Steam/logs (S1 note, fact 6).
STEAM_LOGS="${HOME:-/home/steam}/Steam/logs"
MANIFEST="${SERVER_DIR}/steamapps/appmanifest_${APP_ID}.acf"
SERVER_BIN="${SERVER_DIR}/Pal/Binaries/Linux/PalServer-Linux-Shipping"
DEFAULT_INI="${SERVER_DIR}/DefaultPalWorldSettings.ini"
CONFIG_DIR="${DATA_DIR}/Config/LinuxServer"
SETTINGS_INI="${CONFIG_DIR}/PalWorldSettings.ini"
REST_URL="http://127.0.0.1:8212/v1/api"

SERVER_NAME="${SERVER_NAME:-GameWarden Palworld}"
SERVER_DESCRIPTION="${SERVER_DESCRIPTION:-}"
SERVER_PASSWORD="${SERVER_PASSWORD:-}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-}"
SERVER_PORT="${SERVER_PORT:-8211}"
MAX_PLAYERS="${MAX_PLAYERS:-32}"
CROSSPLAY_PLATFORMS="${CROSSPLAY_PLATFORMS:-}"
BACKUP_SAVE_DATA="${BACKUP_SAVE_DATA:-1}"
UPDATE_ON_START="${UPDATE_ON_START:-1}"
SAVE_TIMEOUT="${SAVE_TIMEOUT:-60}"
SHUTDOWN_TIMEOUT="${SHUTDOWN_TIMEOUT:-30}"
SERVER_ARGS="${SERVER_ARGS:-}"

log() { printf '%s [entrypoint] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*"; exit 1; }

child=""
phase=""
stopping=0
stop_started=0
# Set once a stop has been sent to a running child, so a stop that raced the launch is sent exactly once.
stop_handled=0
ready_watcher=""

is_true() { [[ "${1,,}" =~ ^(1|true|yes|on)$ ]]; }
is_false() { [[ "${1,,}" =~ ^(0|false|no|off)$ ]]; }

# True while the child runs. `kill -0` alone also succeeds for a zombie, which a child is between its exit and the
# next `wait`, so read its state from /proc.
child_alive() {
  [[ -n "${child}" && -r "/proc/${child}/stat" ]] || return 1
  local stat
  stat=$(<"/proc/${child}/stat") || return 1
  stat="${stat##*) }"
  [[ "${stat%% *}" != "Z" ]]
}

# Wait up to $1 seconds for the child to exit.
wait_gone() {
  local deadline=$((SECONDS + $1))
  while child_alive && ((SECONDS < deadline)); do
    sleep 0.5
  done
  ! child_alive
}

# Call the REST API: rest <method> <endpoint> <max seconds> [json body]. Prints the body; fails on a non-2xx answer.
# The password goes to curl on stdin, so it is not on any command line. A POST without a body gets HTTP 411, so a
# POST always sends one (S6 note).
rest() {
  local method="$1" endpoint="$2" max="$3" body="${4:-}"
  local args=(-fsS -K - -X "${method}" --max-time "${max}")
  [[ "${method}" == POST ]] && args+=(-H 'Content-Type: application/json' --data "${body:-{\}}")
  printf 'user = "admin:%s"\n' "${ADMIN_PASSWORD}" | curl "${args[@]}" "${REST_URL}/${endpoint}"
}

# Worst case before the last fallback: SAVE_TIMEOUT + 10 + 5 + SHUTDOWN_TIMEOUT + 15 s (README, Stopping).
stop_server() {
  local sig="$1" saved=0
  stop_handled=1
  log "Got ${sig}; saving the world through the REST API"
  if rest POST save "${SAVE_TIMEOUT}" >/dev/null; then
    saved=1
    log "Save request answered; asking the server to shut down"
  else
    log "Save request failed; asking the server to shut down anyway (the shutdown also saves)"
  fi
  if rest POST shutdown 10 '{"waittime": 1, "message": "Server is shutting down"}' >/dev/null; then
    wait_gone "${SHUTDOWN_TIMEOUT}" && return 0
    log "Server still running ${SHUTDOWN_TIMEOUT} s after the shutdown request"
  else
    log "Shutdown request failed; a signal does not save, the world keeps its last save"
    # Give a save that the server answered a moment to reach the disk before the signal.
    ((saved)) && sleep 5
  fi
  log "Falling back to SIGINT"
  kill -s INT "${child}" 2>/dev/null
  wait_gone 15 && return 0
  log "Falling back to SIGTERM"
  kill -s TERM "${child}" 2>/dev/null
}

# Invoked by the traps below; shellcheck 0.9 cannot see that and reports the body as unreachable.
# shellcheck disable=SC2317
on_signal() {
  local sig="$1"
  ((stopping)) && { log "Got ${sig} again; already stopping"; return; }
  stopping=1
  stop_started=${SECONDS}
  if ! child_alive; then
    log "Got ${sig}; nothing running"
  elif [[ "${phase}" == "steamcmd" ]]; then
    stop_steamcmd "${sig}"
  else
    stop_server "${sig}"
  fi
}
stop_steamcmd() {
  stop_handled=1
  log "Got $1; stopping SteamCMD (pid ${child})"
  kill -s TERM "${child}" 2>/dev/null
}

# Called right after each `child=$!`: a signal that came before `child` was set found nothing to stop.
catch_up_stop() {
  ((stopping && !stop_handled)) || return 0
  if [[ "${phase}" == "steamcmd" ]]; then
    stop_steamcmd "the stop signal during launch"
  else
    stop_server "the stop signal during launch"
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

# A strict list such as (Steam,Xbox): words of letters, digits and _ only, so a value cannot close the list and add
# another key.
is_list() { [[ "$1" =~ ^\(([A-Za-z0-9_]+(,[A-Za-z0-9_]+)*)?\)$ ]]; }

# A value goes inside OptionSettings=(...): quotes, backslashes and line breaks would break the line or the parser.
check_value() {
  local name="$1" value="$2"
  [[ "${value}" != *'"'* ]] || die "${name} must not contain a double quote (\")"
  [[ "${value}" != *\\* ]] || die "${name} must not contain a backslash (\\)"
  [[ "${value}" != *$'\n'* && "${value}" != *$'\r'* ]] || die "${name} must not contain a line break"
}

validate_env() {
  [[ -n "${ADMIN_PASSWORD}" ]] || die "ADMIN_PASSWORD is required: it guards the REST API the image uses to save and stop the server"
  if ! [[ "${SERVER_PORT}" =~ ^[0-9]+$ ]] || ((SERVER_PORT < 1 || SERVER_PORT > 65535)); then
    die "SERVER_PORT must be a number from 1 to 65535"
  fi
  ((SERVER_PORT != 8212)) || die "SERVER_PORT must not be 8212, the REST API port"
  if ! [[ "${MAX_PLAYERS}" =~ ^[0-9]+$ ]] || ((MAX_PLAYERS < 1 || MAX_PLAYERS > 32)); then
    die "MAX_PLAYERS must be a number from 1 to 32"
  fi
  if ! [[ "${SAVE_TIMEOUT}" =~ ^[0-9]+$ ]] || ((SAVE_TIMEOUT == 0)); then
    die "SAVE_TIMEOUT must be a positive number of seconds"
  fi
  if ! [[ "${SHUTDOWN_TIMEOUT}" =~ ^[0-9]+$ ]] || ((SHUTDOWN_TIMEOUT == 0)); then
    die "SHUTDOWN_TIMEOUT must be a positive number of seconds"
  fi
  is_true "${BACKUP_SAVE_DATA}" || is_false "${BACKUP_SAVE_DATA}" || die "BACKUP_SAVE_DATA must be 1 or 0"
  [[ -n "${SERVER_NAME}" ]] || die "SERVER_NAME must not be empty"
  if [[ -n "${CROSSPLAY_PLATFORMS}" ]]; then
    is_list "${CROSSPLAY_PLATFORMS}" \
      || die "CROSSPLAY_PLATFORMS must look like (Steam) or (Steam,Xbox,PS5,Mac)"
  fi
  local name
  for name in SERVER_NAME SERVER_DESCRIPTION SERVER_PASSWORD ADMIN_PASSWORD; do
    check_value "${name}" "${!name}"
  done
  while IFS= read -r name; do
    check_value "${name}" "${!name}"
  done < <(compgen -e | grep '^PAL_' || true)
  [[ -n "${SERVER_PASSWORD}" || -n "${PAL_ServerPassword:-}" ]] \
    || log "WARNING: SERVER_PASSWORD is empty; anyone who can reach the port can join"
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

# Download SteamCMD from Valve into the server-files volume (Q-010 option b: the image holds no Valve software).
bootstrap_steamcmd() {
  [[ -x "${STEAMCMD}" ]] && return 0
  ((stopping)) && { log "Stopped during install"; exit 143; }
  log "SteamCMD not found; downloading it from ${STEAMCMD_URL} into ${STEAMCMD_DIR}"
  # Unpack next to the final place and move it in, so a broken download never leaves a half SteamCMD behind.
  local tmp="${SERVER_DIR:?}/.steamcmd-download"
  rm -rf "${tmp}"
  mkdir -p "${tmp}" || die "cannot create ${tmp}"
  if ! curl -fsSL --retry 3 "${STEAMCMD_URL}" | tar -xz -C "${tmp}" || [[ ! -x "${tmp}/steamcmd.sh" ]]; then
    rm -rf "${tmp}"
    die "SteamCMD download failed"
  fi
  rm -rf "${STEAMCMD_DIR:?}"
  mv "${tmp}" "${STEAMCMD_DIR}" || die "cannot move SteamCMD into ${STEAMCMD_DIR}"
  # A fresh SteamCMD updates itself on its first run; an app_update in that same run failed with
  # "Missing configuration" (S6 note). Let it update alone first.
  log "Updating SteamCMD itself"
  phase=steamcmd
  "${STEAMCMD}" +quit &
  child=$!
  catch_up_stop
  wait_child
  child=""
  phase=""
  ((stopping)) && { log "Stopped during install"; exit 143; }
}

# Run one SteamCMD app_update; extra args (such as `validate`) are appended. Output goes to $1 and to stdout.
# SteamCMD writes the file directly and `tail --pid` streams it, draining the rest once SteamCMD exits, so the file is
# complete before it is grepped (a `tee` in a process substitution could still be writing).
run_steamcmd() {
  local out="$1"
  shift
  ((stopping)) && { log "Stopped during install"; exit 143; }
  : >"${out}"
  phase=steamcmd
  "${STEAMCMD}" +force_install_dir "${SERVER_DIR}" +login anonymous +app_update "${APP_ID}" "$@" +quit \
    >"${out}" 2>&1 &
  child=$!
  catch_up_stop
  tail -n +1 -f --pid="${child}" "${out}" &
  local streamer=$!
  wait_child
  local rc=$?
  child=""
  phase=""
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
  bootstrap_steamcmd
  log "Installing or updating app ${APP_ID} into ${SERVER_DIR}"
  rm -f "${STEAM_LOGS}/stderr.txt" "${STEAM_LOGS}/content_log.txt"
  if run_steamcmd "${out}"; then
    return 0
  fi
  steamcmd_error_detail
  # Seen right after a fresh SteamCMD bootstrap; a second run succeeded (S6 note).
  if grep -q "(Missing configuration)" "${out}"; then
    log "SteamCMD reported Missing configuration; retrying once"
    rm -f "${STEAM_LOGS}/stderr.txt" "${STEAM_LOGS}/content_log.txt"
    if run_steamcmd "${out}"; then
      return 0
    fi
    steamcmd_error_detail
  fi
  # A stale app manifest is not fixed by a plain retry: move it aside and retry once with validate (REQ-IMG-005;
  # v1 harvest, SteamCMD fact 1; S1 note, fact 7: seeds gave both 0x6 and 0x20006, both ending in 6).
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

# Installed and complete: the server binary is there and SteamCMD's manifest says Fully Installed and nothing else
# (`"StateFlags"		"4"`; 6 means an update is pending, as in a stale manifest).
installed_ok() {
  [[ -x "${SERVER_BIN}" && -f "${MANIFEST}" ]] \
    && grep -qE '^[[:space:]]*"StateFlags"[[:space:]]+"4"[[:space:]]*$' "${MANIFEST}"
}

build_id() {
  [[ -f "${MANIFEST}" ]] && sed -n 's/^[[:space:]]*"buildid"[[:space:]]*"\([0-9]*\)".*/\1/p' "${MANIFEST}" | head -n 1
}

# Saves and config live on the data volume: Pal/Saved in the install folder is a link to it. Pal/Saved is not part
# of the depot, so SteamCMD leaves the link alone (S6 note).
link_saved() {
  local saved="${SERVER_DIR}/Pal/Saved"
  mkdir -p "${SERVER_DIR}/Pal" || die "cannot create ${SERVER_DIR}/Pal"
  if [[ -d "${saved}" && ! -L "${saved}" ]]; then
    rmdir "${saved}" 2>/dev/null \
      || die "${saved} is a folder with files in it; move them to ${DATA_DIR} (the data volume) and start again"
  fi
  if [[ "$(readlink "${saved}" 2>/dev/null)" != "${DATA_DIR}" ]]; then
    ln -sfn "${DATA_DIR}" "${saved}" || die "cannot link ${saved} to ${DATA_DIR}"
    log "Linked ${saved} to ${DATA_DIR}"
  fi
}

# --- PalWorldSettings.ini ---------------------------------------------------------------------------------------
# The game reads exactly two lines; anything else resets the file to defaults (GF-PALWORLD-004). The image renders
# it on every start from the game's DefaultPalWorldSettings.ini and the environment.

declare -a opt_keys=()
declare -A opt_vals=()

# Split the inside of OptionSettings=(...) on top-level commas (not inside quotes or parentheses).
parse_defaults() {
  local line inner
  line=$(grep -m 1 '^OptionSettings=(' "${DEFAULT_INI}" | tr -d '\r') || die "no OptionSettings line in ${DEFAULT_INI}"
  inner="${line#OptionSettings=(}"
  inner="${inner%)}"
  local i c item="" depth=0 quoted=0
  for ((i = 0; i < ${#inner}; i++)); do
    c="${inner:i:1}"
    if ((quoted)); then
      [[ "${c}" == '"' ]] && quoted=0
    elif [[ "${c}" == '"' ]]; then
      quoted=1
    elif [[ "${c}" == '(' ]]; then
      ((depth++))
    elif [[ "${c}" == ')' ]]; then
      ((depth--))
    elif [[ "${c}" == ',' ]] && ((depth == 0)); then
      add_default "${item}"
      item=""
      continue
    fi
    item+="${c}"
  done
  [[ -n "${item}" ]] && add_default "${item}"
  ((${#opt_keys[@]} > 0)) || die "could not read any setting from ${DEFAULT_INI}"
}

add_default() {
  local key="${1%%=*}" value="${1#*=}"
  opt_keys+=("${key}")
  opt_vals["${key}"]="${value}"
}

# Set one key, keeping the type of its default: quoted string, True/False, number, (list) or bare word.
set_option() {
  local key="$1" raw="$2" source="$3"
  if [[ ! -v opt_vals["${key}"] ]]; then
    log "WARNING: ${source}: ${key} is not a setting in ${DEFAULT_INI}; ignored"
    return
  fi
  local def="${opt_vals[${key}]}" value
  if [[ "${def}" == '"'* ]]; then
    value="\"${raw}\""
  elif [[ "${def}" =~ ^(True|False)$ ]]; then
    if is_true "${raw}"; then value=True; elif is_false "${raw}"; then value=False; else
      die "${source} must be True or False (or 1/0)"
    fi
  elif [[ "${def}" =~ ^-?[0-9]+$ ]]; then
    [[ "${raw}" =~ ^-?[0-9]+$ ]] || die "${source} must be a whole number like ${def}"
    value="${raw}"
  elif [[ "${def}" =~ ^-?[0-9]*\.[0-9]+$ ]]; then
    [[ "${raw}" =~ ^-?[0-9]+(\.[0-9]+)?$ ]] || die "${source} must be a number like ${def}"
    value="${raw}"
  elif [[ "${def}" == '('* ]]; then
    is_list "${raw}" || die "${source} must be a list in parentheses like ${def}, words separated by commas"
    value="${raw}"
  elif [[ -z "${def}" ]]; then
    # An empty default (such as DenyTechnologyList) does not show the type: a single word or a strict list.
    [[ "${raw}" =~ ^[A-Za-z0-9_.:-]*$ ]] || is_list "${raw}" \
      || die "${source} must be a single word or a list in parentheses like (A,B)"
    value="${raw}"
  else
    [[ "${raw}" =~ ^[A-Za-z0-9_.:-]*$ ]] || die "${source} must be a single word like ${def}"
    value="${raw}"
  fi
  opt_vals["${key}"]="${value}"
}

render_settings() {
  [[ -f "${DEFAULT_INI}" ]] || die "${DEFAULT_INI} not found; is the server installed?"
  parse_defaults

  # Generic passthrough first: PAL_<Key>=<value> sets <Key>.
  local name key k
  while IFS= read -r name; do
    key="${name#PAL_}"
    case "${key}" in
      RESTAPIEnabled | RESTAPIPort | RCONEnabled)
        log "WARNING: ${name} is ignored; the image needs the REST API on 8212 and RCON off"
        continue
        ;;
    esac
    set_option "${key}" "${!name}" "${name}"
  done < <(compgen -e | grep '^PAL_' || true)

  # Named variables win over PAL_ ones; the optional ones only when set.
  set_option ServerName "${SERVER_NAME}" SERVER_NAME
  [[ -n "${SERVER_DESCRIPTION}" ]] && set_option ServerDescription "${SERVER_DESCRIPTION}" SERVER_DESCRIPTION
  [[ -n "${SERVER_PASSWORD}" ]] && set_option ServerPassword "${SERVER_PASSWORD}" SERVER_PASSWORD
  set_option AdminPassword "${ADMIN_PASSWORD}" ADMIN_PASSWORD
  set_option PublicPort "${SERVER_PORT}" SERVER_PORT
  set_option ServerPlayerMaxNum "${MAX_PLAYERS}" MAX_PLAYERS
  [[ -n "${CROSSPLAY_PLATFORMS}" ]] && set_option CrossplayPlatforms "${CROSSPLAY_PLATFORMS}" CROSSPLAY_PLATFORMS
  set_option bIsUseBackupSaveData "${BACKUP_SAVE_DATA}" BACKUP_SAVE_DATA

  # The image stops the server and checks its health through REST; RCON is deprecated. Without these keys the
  # image cannot save on stop, so a game build that drops them must not start silently.
  for k in RESTAPIEnabled RESTAPIPort RCONEnabled; do
    [[ -v opt_vals["${k}"] ]] || die "${k} is not in ${DEFAULT_INI}; the image needs it to save and stop the server"
  done
  set_option RESTAPIEnabled True image
  set_option RESTAPIPort 8212 image
  set_option RCONEnabled False image

  local parts=()
  for k in "${opt_keys[@]}"; do
    parts+=("${k}=${opt_vals[${k}]}")
  done
  local joined
  joined=$(IFS=,; printf '%s' "${parts[*]}")
  mkdir -p "${CONFIG_DIR}" || die "cannot create ${CONFIG_DIR}"
  if ! printf '[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(%s)\n' "${joined}" >"${SETTINGS_INI}.tmp" \
    || ! mv -f "${SETTINGS_INI}.tmp" "${SETTINGS_INI}"; then
    die "cannot write ${SETTINGS_INI}"
  fi
  log "Wrote ${SETTINGS_INI} (${#opt_keys[@]} settings)"
}

warn_world_option() {
  local f
  for f in "${DATA_DIR}"/SaveGames/0/*/WorldOption.sav; do
    [[ -f "${f}" ]] || continue
    log "WARNING: ${f} exists; the game reads world settings from it instead of PalWorldSettings.ini"
  done
}

# --- Run ----------------------------------------------------------------------------------------------------------

# Echo the server's output, without CRs and empty lines. The server logs every REST call followed by an empty line;
# the health check's GET /v1/api/info every 15 s would flood the log, so those lines are dropped too.
watch_output() {
  local line
  while IFS= read -r line; do
    line="${line//$'\r'/}"
    [[ -z "${line}" || "${line}" == *"REST accessed endpoint /v1/api/info OK"* ]] && continue
    printf '%s\n' "${line}"
  done
}

# Log once when GET /v1/api/info first answers (the health check asks the same), and once if it has not after 5 min.
watch_ready() {
  trap - TERM INT
  local info started=${SECONDS} warned=0
  while true; do
    if info=$(rest GET info 4 2>/dev/null); then
      log "Server is ready (REST /v1/api/info: ${info})"
      return 0
    fi
    if ((!warned && SECONDS - started >= 300)); then
      log "ERROR: REST API not reachable after 5 min; docker stop will NOT save the world"
      warned=1
    fi
    sleep 5
  done
}

main() {
  validate_env
  mkdir -p "${DATA_DIR}" || die "cannot create ${DATA_DIR}"
  [[ -w "${DATA_DIR}" ]] || die "${DATA_DIR} is not writable by uid $(id -u)"
  [[ -w "${SERVER_DIR}" ]] || die "${SERVER_DIR} is not writable by uid $(id -u)"
  link_saved

  if is_true "${UPDATE_ON_START}" || ! installed_ok; then
    is_true "${UPDATE_ON_START}" || log "UPDATE_ON_START is off, but the server is not fully installed; running SteamCMD"
    if ! install_or_update; then
      # During a Steam outage friends can still play the build they have.
      installed_ok || die "install or update of app ${APP_ID} failed; see the SteamCMD output above"
      log "WARNING: SteamCMD failed; starting the installed build $(build_id || echo unknown)"
    fi
  else
    log "UPDATE_ON_START is off and the server is installed (StateFlags 4); skipping SteamCMD"
  fi
  [[ -x "${SERVER_BIN}" ]] || die "${SERVER_BIN} not found"
  [[ "$(readlink "${SERVER_DIR}/Pal/Saved")" == "${DATA_DIR}" ]] || die "${SERVER_DIR}/Pal/Saved is no longer a link to ${DATA_DIR}"
  log "Palworld server build id: $(build_id || echo unknown)"
  ((stopping)) && { log "Stopped before the server started"; exit 0; }

  render_settings
  warn_world_option

  local args=(Pal -port="${SERVER_PORT}" -players="${MAX_PLAYERS}" -logformat=text)
  if [[ -n "${SERVER_ARGS}" ]]; then
    local extra
    read -r -a extra <<<"${SERVER_ARGS}"
    args+=("${extra[@]}")
  fi

  log "Starting Palworld: name='${SERVER_NAME}' port=${SERVER_PORT} players=${MAX_PLAYERS} crossplay=${CROSSPLAY_PLATFORMS:-default} backup=$(is_true "${BACKUP_SAVE_DATA}" && echo 1 || echo 0) data=${DATA_DIR}"
  cd "${SERVER_DIR}" || die "cannot cd to ${SERVER_DIR}"
  # PalServer.sh copies the game's own steamclient.so next to the binary before it starts; do the same, on every
  # start so an update's new copy is used.
  cp -f "${SERVER_DIR}/linux64/steamclient.so" "$(dirname "${SERVER_BIN}")/steamclient.so" \
    || die "cannot copy ${SERVER_DIR}/linux64/steamclient.so"
  # Run the server binary as PalServer.sh does, but directly: the script does not `exec` it, so the server would not
  # be our child and would not get our signals.
  # `0<&0`: a background job would get /dev/null as stdin; pass the container's stdin through instead.
  # `env -u` keeps the passwords out of the server's environment (they are in the settings file); env execs the
  # server, so `child` is the server's pid.
  ((stopping)) && { log "Stopped before the server started"; exit 0; }
  phase=server
  env -u ADMIN_PASSWORD -u SERVER_PASSWORD -u PAL_AdminPassword -u PAL_ServerPassword \
    "${SERVER_BIN}" "${args[@]}" 0<&0 > >(watch_output) 2>&1 &
  child=$!
  catch_up_stop
  watch_ready &
  ready_watcher=$!
  wait_child
  local rc=$?
  child=""
  phase=""
  kill "${ready_watcher}" 2>/dev/null
  if ((stopping)); then
    log "Palworld exited with code ${rc} $((SECONDS - stop_started)) s after the stop signal"
    exit "${rc}"
  fi
  log "Palworld exited unexpectedly with code ${rc}"
  exit "${rc}"
}

main "$@"
