#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

TTS_PID=""
cleanup() {
  if [[ -n "$TTS_PID" ]] && kill -0 "$TTS_PID" >/dev/null 2>&1; then
    echo ""
    echo "==> Stopping local TTS server (PID $TTS_PID)..."
    kill "$TTS_PID" >/dev/null 2>&1 || true
    wait "$TTS_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

if [[ -x "$ROOT_DIR/.venv-local-tts/bin/uvicorn" ]]; then
  echo "==> Starting local TTS server on http://localhost:8000 ..."
  bash "$ROOT_DIR/scripts/start-tts.sh" &
  TTS_PID=$!
else
  echo "Warning: .venv-local-tts not found. Run ./setup-tts.sh first to enable local voice generation."
fi

echo "==> Starting Next.js dev server ..."
npm run dev
