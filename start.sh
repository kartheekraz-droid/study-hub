#!/usr/bin/env bash
# Study Hub launcher.
#   ./start.sh        build the app and serve everything on one port (phone + laptop)
#   ./start.sh dev    hot-reload mode: Vite on :5173 + API on :8000
#   ./start.sh test   run all backend and frontend tests
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-8000}"

setup() {
  if [ ! -x "$ROOT/backend/.venv/bin/python" ]; then
    echo "→ Creating Python environment…"
    python3 -m venv "$ROOT/backend/.venv"
  fi
  if ! "$ROOT/backend/.venv/bin/python" -c "import fastapi, pptx, docx, reportlab, anthropic" 2>/dev/null; then
    echo "→ Installing Python packages…"
    "$ROOT/backend/.venv/bin/pip" install -q -r "$ROOT/backend/requirements.txt"
  fi
  if [ ! -d "$ROOT/frontend/node_modules" ]; then
    echo "→ Installing frontend packages…"
    (cd "$ROOT/frontend" && npm install --silent)
  fi
  [ -f "$ROOT/frontend/.env" ] || cp "$ROOT/frontend/.env.example" "$ROOT/frontend/.env"
}

lan_ip() {
  ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true
}

setup
case "${1:-}" in
  test)
    (cd "$ROOT/backend" && .venv/bin/python -m pytest -q)
    (cd "$ROOT/frontend" && npx tsc -b && npx vitest run)
    ;;
  dev)
    IP="$(lan_ip)"
    echo "→ Laptop: http://localhost:5173   Phone (same Wi-Fi): http://${IP:-<your-ip>}:5173"
    (cd "$ROOT/backend" && exec .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload) &
    API_PID=$!
    trap 'kill $API_PID 2>/dev/null' EXIT INT TERM
    cd "$ROOT/frontend" && npx vite
    ;;
  *)
    echo "→ Building the app…"
    (cd "$ROOT/frontend" && npm run build --silent)
    IP="$(lan_ip)"
    echo ""
    echo "  Study Hub is running"
    echo "  Laptop: http://localhost:$PORT"
    echo "  Phone (same Wi-Fi): http://${IP:-<your-ip>}:$PORT"
    echo ""
    cd "$ROOT/backend" && exec .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port "$PORT"
    ;;
esac
