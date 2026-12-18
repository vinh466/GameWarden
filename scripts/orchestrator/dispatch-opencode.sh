#!/usr/bin/env bash
# dispatch-opencode.sh: run one opencode worker on one packet, in its own git worktree.
# Part of the orchestration flow in docs/guides/orchestrating.md. Run from anywhere inside the repository.
#
#   scripts/orchestrator/dispatch-opencode.sh <packet-id> <branch> <brief-file> [model]
#
# - First run: creates .worktrees/<packet-id> on a new branch from origin/main and starts opencode session
#   "ses_gw_<packet id, lowercase, - as _>" (opencode session ids must start with "ses"). A later run with the same
#   packet id continues that session in the same worktree (fix rounds).
# - The worker uses the restricted agent "gw-worker" (opencode.json): no push, no gh, no prune, no questions.
# - Output goes to .orchestrator/runs/<packet-id>-<time>.log; the worker writes its report to
#   .worktrees/<packet-id>/.orchestrator/report.md.
# - Exit code: opencode's (124 on timeout). Prints the duration, the worktree's new commits and status at the end.
set -euo pipefail

usage() { echo "usage: $0 <packet-id> <branch> <brief-file> [model]" >&2; exit 2; }
[[ $# -ge 3 ]] || usage
id="$1"; branch="$2"; brief="$3"; model="${4:-opencode-go/deepseek-v4.1-flash}"
[[ "$id" =~ ^[A-Za-z0-9-]+$ ]] || { echo "bad packet id: $id" >&2; exit 2; }
[[ -f "$brief" ]] || { echo "brief not found: $brief" >&2; exit 2; }
brief="$(cd "$(dirname "$brief")" && pwd)/$(basename "$brief")"

root="$(git rev-parse --show-toplevel)"
# A worktree's toplevel is the worktree; always use the main checkout as the root.
root="$(git -C "$root" worktree list --porcelain | awk 'NR==1 {print $2}')"
wt="$root/.worktrees/$id"
runs="$root/.orchestrator/runs"
mkdir -p "$runs"
log="$runs/$id-$(date -u +%Y%m%dT%H%M%SZ).log"
session="ses_gw_$(echo "$id" | tr '[:upper:]-' '[:lower:]_')"

if [[ ! -d "$wt" ]]; then
  git -C "$root" fetch -q origin main
  if git -C "$root" show-ref -q --verify "refs/heads/$branch"; then
    git -C "$root" worktree add -q "$wt" "$branch"
  else
    git -C "$root" worktree add -q -b "$branch" "$wt" origin/main
  fi
fi
mkdir -p "$wt/.orchestrator"

# Node 26 first on PATH (the worker's shell may default to another version).
node26="$(ls -d "$HOME"/.nvm/versions/node/v26.* 2>/dev/null | sort -V | tail -1 || true)"
[[ -n "$node26" ]] && export PATH="$node26/bin:$PATH"

# The trace (docs/guides/orchestrating.md#trace-and-board): never fails this script.
trace() { [[ -f "$root/scripts/orchestrator/trace/trace.ts" ]] && node "$root/scripts/orchestrator/trace/trace.ts" "$@" || true; }
details() { printf '<details><summary>%s</summary>\n\n````text\n%s\n````\n</details>\n' "$1" "$(head -c 50000 "$2")"; }

echo "dispatch $id → $wt (branch $branch, model $model, session $session), log $log"
details "Brief: $(basename "$brief")" "$brief" | trace event "$id" dispatch --worker opencode --model "${model#*/}" \
  --title "$(basename "$brief" .md)" --body-file -
started=$(date +%s)
set +e
(
  cd "$wt"
  timeout "${GW_WORKER_TIMEOUT:-3600}" opencode run \
    --agent gw-worker --model "$model" --session "$session" --title "gw $id" --archived \
    "$(cat "$brief")"
) >"$log" 2>&1 &
worker=$!
# Refresh the board every 5 min while the worker runs, so its live activity is visible.
( while kill -0 "$worker" 2>/dev/null; do sleep 300; kill -0 "$worker" 2>/dev/null && trace board >/dev/null 2>&1; done ) &
heartbeat=$!
wait "$worker"
code=$?
kill "$heartbeat" 2>/dev/null || true
set -e
elapsed=$(( $(date +%s) - started ))

report="$wt/.orchestrator/report.md"
result=fail
[[ "$code" == 0 ]] && grep -q '^Status: done' "$report" 2>/dev/null && result=pass
status_line="$(grep -m1 '^Status:' "$report" 2>/dev/null || echo 'no report')"
{ [[ "$code" == 0 ]] || echo "opencode exit $code"; [[ -f "$report" ]] && details "Worker report" "$report"; } \
  | trace event "$id" done --minutes $(( (elapsed + 30) / 60 )) --result "$result" --title "$status_line" --body-file -

echo "exit $code, duration $((elapsed / 60)) min $((elapsed % 60)) s"
echo "--- commits on $branch not on origin/main"
git -C "$wt" log --oneline origin/main..HEAD || true
echo "--- uncommitted"
git -C "$wt" status --short || true
echo "--- report: $wt/.orchestrator/report.md $( [[ -f "$wt/.orchestrator/report.md" ]] && echo present || echo MISSING )"
echo "--- log tail"
tail -n 15 "$log"
exit "$code"
