#!/usr/bin/env bash
# Development checks used by Kiro hooks. Usage: scripts/hooks/check.sh [backend|evaluator|frontend|manifests|all]
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PY="$ROOT/backend/.venv/bin/python"
mode="${1:-all}"
status=0

run() { echo "== $1"; shift; ( "$@" ) 2>&1 | tail -n 15; local rc=${PIPESTATUS[0]}; [ "$rc" -eq 0 ] || status=$rc; }

case "$mode" in
  backend|all)
    run "backend tests" bash -c "cd '$ROOT/backend' && '$PY' -m pytest -q -p no:cacheprovider" ;;&
  evaluator)
    run "evaluator, detection, graph and improvement tests" bash -c "cd '$ROOT/backend' && '$PY' -m pytest -q -p no:cacheprovider tests/test_evaluator.py tests/test_detection_engine.py tests/test_graph.py tests/test_improvement.py tests/test_boundaries.py" ;;&
  manifests|all)
    run "benchmark manifests" "$PY" "$ROOT/scripts/hooks/validate_manifests.py" ;;&
  frontend|all)
    run "frontend typecheck and unit tests" bash -c "cd '$ROOT/frontend' && npx tsc --noEmit && npm test --silent" ;;&
  backend|evaluator|manifests|frontend|all) ;;
  *) echo "unknown mode: $mode"; exit 64 ;;
esac
echo "== result: $([ $status -eq 0 ] && echo PASS || echo FAIL)"
exit $status
