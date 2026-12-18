#!/usr/bin/env bash
# ship.sh: wait for a pull request's checks and squash-merge it only when every check passed.
# Part of docs/guides/orchestrating.md (step 6). Never merge by hand with a pipe: on 2026-12-17 a merge chained after
# `gh pr checks … | awk` merged PR #36 with a failed check, because the pipe's exit code was awk's.
#
#   scripts/orchestrator/ship.sh <pr-number>
#
# Exit 0: merged. Exit 1: a check failed or was cancelled (nothing merged). Exit 2: usage. Exit 3: no checks reported.
set -euo pipefail

[[ $# -eq 1 && "$1" =~ ^[0-9]+$ ]] || { echo "usage: $0 <pr-number>" >&2; exit 2; }
pr="$1"
root="$(git rev-parse --show-toplevel)"
root="$(git -C "$root" worktree list --porcelain | awk 'NR==1 {print $2}')"
# The trace (docs/guides/orchestrating.md#trace-and-board): never fails this script. The packet id comes from the title.
trace() { [[ -f "$root/scripts/orchestrator/trace/trace.ts" ]] && node "$root/scripts/orchestrator/trace/trace.ts" "$@" || true; }
title="$(gh pr view "$pr" --json title --jq .title 2>/dev/null || true)"
packet="$(grep -oE 'M[0-9]+-[0-9]+' <<<"$title" | head -1 || true)"
[[ -n "$packet" ]] && trace event "$packet" pr --pr "$pr" --title "$title" >/dev/null

# Checks can take a few seconds to appear after a push.
for _ in 1 2 3 4 5 6; do
  if [[ "$(gh pr checks "$pr" --json name --jq 'length' 2>/dev/null || echo 0)" -gt 0 ]]; then break; fi
  sleep 10
done
[[ "$(gh pr checks "$pr" --json name --jq 'length' 2>/dev/null || echo 0)" -gt 0 ]] || { echo "PR #$pr: no checks reported" >&2; exit 3; }

# Wait; the exit code of watch is not trusted alone, the buckets are checked after.
gh pr checks "$pr" --watch --interval 15 --fail-fast >/dev/null 2>&1 || true

summary="$(gh pr checks "$pr" --json name,bucket --jq '.[] | "\(.bucket) \(.name)"')"
echo "$summary"
if grep -qvE '^(pass|skipping) ' <<<"$summary"; then
  echo "PR #$pr: not merged, a check did not pass" >&2
  [[ -n "$packet" ]] && trace event "$packet" check --by CI --result fail --title "CI on #$pr" >/dev/null
  exit 1
fi

gh pr merge "$pr" --squash --delete-branch >/dev/null
echo "PR #$pr: merged"
if [[ -n "$packet" ]]; then trace event "$packet" merge --pr "$pr" >/dev/null
else trace event orchestrator note --title "Merged #$pr: $title" >/dev/null; fi
