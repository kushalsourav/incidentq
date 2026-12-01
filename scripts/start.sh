#!/usr/bin/env bash
# Start IncidentIQ locally: FastAPI on :8000 and Next.js on :3000.
# Usage: scripts/start.sh [--build]   (--build runs a production build and `next start` instead of `next dev`)
# Ctrl+C stops both. Model settings are read from backend/.env (optional; the app browses without a model).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_PORT="${API_PORT:-8000}"
WEB_PORT="${WEB_PORT:-3000}"
MODE="dev"
[[ "${1:-}" == "--build" ]] && MODE="build"

port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
for p in "$API_PORT" "$WEB_PORT"; do
  if port_busy "$p"; then
    echo "Port $p is already in use. Stop that process first (or set API_PORT / WEB_PORT)." >&2
    exit 1
  fi
done

# Backend: create the virtualenv and install requirements on first run.
cd "$ROOT/backend"
if [[ ! -x .venv/bin/python ]]; then
  echo "Creating backend virtualenv..."
  python3 -m venv .venv
  .venv/bin/python -m pip install -q -r requirements.txt
fi

# Frontend: install packages on first run.
cd "$ROOT/frontend"
if [[ ! -d node_modules ]]; then
  echo "Installing frontend packages..."
  npm install
fi
if [[ "$MODE" == "build" ]]; then
  npm run build
fi

PIDS=()
cleanup() {
  trap - INT TERM EXIT
  echo; echo "Stopping..."
  for pid in "${PIDS[@]:-}"; do
    [[ -n "$pid" ]] && kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

cd "$ROOT/backend"
.venv/bin/python -m uvicorn app.main:app --reload --port "$API_PORT" &
PIDS+=($!)

cd "$ROOT/frontend"
export INCIDENTIQ_API_URL="${INCIDENTIQ_API_URL:-http://127.0.0.1:$API_PORT}"
if [[ "$MODE" == "build" ]]; then
  npx next start --port "$WEB_PORT" &
else
  npx next dev --port "$WEB_PORT" &
fi
PIDS+=($!)

echo
echo "IncidentIQ: http://localhost:$WEB_PORT   (API docs: http://localhost:$API_PORT/docs)"
echo "Press Ctrl+C to stop."
wait -n "${PIDS[@]}" || true
