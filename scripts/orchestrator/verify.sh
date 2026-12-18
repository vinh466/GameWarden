#!/usr/bin/env bash
# verify.sh: the orchestrator's verify step for one packet worktree, as one command that fails loudly.
# Part of the orchestration flow in docs/guides/orchestrating.md (loop step 4). Run from anywhere in the repository.
#
#   scripts/orchestrator/verify.sh <packet-id> [--docker]
#
# Checks, in order, and stops at the first failure (exit 1):
#   1. the worker's report says "Status: done";
#   2. the branch is not behind origin/main (else: merge or rebase first, then run `pnpm gen` and verify again);
#   3. pnpm install --frozen-lockfile, pnpm check, and with --docker pnpm test:docker;
#   4. nothing left by the tests: no container or volume with a "test-" Core id and no /tmp/gw-test-* folder that
#      appeared during this run (other worktrees may test at the same time; their live Cores are ignored, and cleanup
#      gets 60 s);
#   5. the worktree is clean afterwards (generated files unchanged).
# Prints the diff stat and any package.json / lockfile change for the Paths and dependency review, which stay manual.
set -euo pipefail
# sort and comm must agree on order (en_US collation treats "-" differently from comm's check).
export LC_COLLATE=C

[[ $# -ge 1 ]] || { echo "usage: $0 <packet-id> [--docker]" >&2; exit 2; }
id="$1"; docker_tier="${2:-}"
root="$(git rev-parse --show-toplevel)"
root="$(git -C "$root" worktree list --porcelain | awk 'NR==1 {print $2}')"
wt="$root/.worktrees/$id"
[[ -d "$wt" ]] || { echo "no worktree: $wt" >&2; exit 2; }
cd "$wt"

node26="$(ls -d "$HOME"/.nvm/versions/node/v26.* 2>/dev/null | sort -V | tail -1 || true)"
[[ -n "$node26" ]] && export PATH="$node26/bin:$PATH"
logs="$root/.orchestrator/runs"; mkdir -p "$logs"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"

# The trace (docs/guides/orchestrating.md#trace-and-board): never fails this script.
trace() { [[ -f "$root/scripts/orchestrator/trace/trace.ts" ]] && node "$root/scripts/orchestrator/trace/trace.ts" "$@" || true; }
fail() { echo "✗ $*" >&2; trace event "$id" verify --result fail --title "$*" >/dev/null; exit 1; }
step() { echo "→ $*"; }

step "report"
grep -q '^Status: done' .orchestrator/report.md 2>/dev/null || fail "report missing or not 'Status: done'"

step "behind origin/main?"
git fetch -q origin main
behind="$(git rev-list --count HEAD..origin/main)"
[[ "$behind" == 0 ]] || fail "branch is $behind commit(s) behind origin/main: merge or rebase, run pnpm gen, verify again"

step "install"
pnpm install --frozen-lockfile >"$logs/$id-$stamp-install.log" 2>&1 || fail "frozen install (log: $logs/$id-$stamp-install.log)"

tmp_before="$(ls -d /tmp/gw-test-* 2>/dev/null | sort || true)"
step "pnpm check"
pnpm check >"$logs/$id-$stamp-check.log" 2>&1 || { tail -30 "$logs/$id-$stamp-check.log" >&2; fail "pnpm check"; }
grep -E '^\s+Tests ' "$logs/$id-$stamp-check.log" | tail -1
unit="$(grep -E '^\s+Tests ' "$logs/$id-$stamp-check.log" | tail -1 | grep -oE '[0-9]+ passed' | grep -oE '[0-9]+' || true)"
dock=""

# Test resources by Core id ("test-…"), one per line.
test_ids() {
  local label=io.github.vinh466.gamewarden.core
  { docker ps -a --filter "label=$label" --format "{{.Label \"$label\"}}"
    docker volume ls --filter "label=$label" --format "{{.Label \"$label\"}}"; } | awk '/^test-/' | sort -u
}
# Core ids of Core processes running from another worktree (their resources are not ours).
foreign_ids() {
  local pid cwd id
  for pid in $(pgrep -f 'apps/core/src/main.ts' || true); do
    cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
    [[ -n "$cwd" && "$cwd" != "$wt" && "$cwd" != "$wt/"* ]] || continue
    id="$(tr '\0' '\n' <"/proc/$pid/environ" 2>/dev/null | sed -n 's/^GW_CORE_ID=//p')"
    [[ -n "$id" ]] && echo "$id"
  done | sort -u
}

if [[ "$docker_tier" == "--docker" ]]; then
  before="$(test_ids)"
  step "pnpm test:docker"
  pnpm test:docker >"$logs/$id-$stamp-docker.log" 2>&1 || { tail -30 "$logs/$id-$stamp-docker.log" >&2; fail "pnpm test:docker"; }
  grep -E '^\s+Tests ' "$logs/$id-$stamp-docker.log" | tail -1
  dock="$(grep -E '^\s+Tests ' "$logs/$id-$stamp-docker.log" | tail -1 | grep -oE '[0-9]+ passed' | grep -oE '[0-9]+' || true)"
  step "leftovers"
  # Only ids that appeared during this run count; other worktrees may be testing at the same time. Give their
  # cleanup up to 60 s, and ignore ids that belong to a Core still running from another worktree.
  left=""
  for _ in $(seq 1 12); do
    left="$(comm -13 <(echo "$before") <(test_ids) | comm -23 - <(foreign_ids))"
    [[ -z "$left" ]] && break
    sleep 5
  done
  [[ -z "$left" ]] || { echo "$left" >&2; fail "test resources left behind (Core ids above)"; }
fi

# Temp folders of test harnesses and e2e Cores created during this run (unit tests leak too; another worktree's
# live Core may still own one of its own).
step "temp folders"
stray="$(comm -13 <(echo "$tmp_before") <(ls -d /tmp/gw-test-* 2>/dev/null | sort || true))"
for d in $stray; do pgrep -f -- "$d" >/dev/null && stray="${stray//$d/}"; done
[[ -z "${stray//[[:space:]]/}" ]] || { echo "$stray" >&2; fail "test temp folders left behind (above)"; }

step "clean worktree"
[[ -z "$(git status --porcelain -- . ':!.orchestrator')" ]] || { git status --short >&2; fail "worktree changed by the checks (stale generated file?)"; }

echo; git diff --stat origin/main...HEAD | tail -25
deps="$(git diff origin/main...HEAD -- '**/package.json' package.json pnpm-lock.yaml | grep -E '^[+-]\s+"[@a-z]' || true)"
[[ -z "$deps" ]] || { echo; echo "package.json changes (check against ADR-0012):"; echo "$deps"; }
echo; echo "✓ verify $id passed"
trace event "$id" verify --result pass --tests "unit=${unit:-0}${dock:+,docker=$dock}" \
  --title "${unit:-?} unit${dock:+ · $dock Docker}${docker_tier:+ · no leftovers}" >/dev/null
