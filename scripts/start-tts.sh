#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV_DIR="$ROOT_DIR/.venv-local-tts"

if [[ ! -x "$VENV_DIR/bin/uvicorn" ]]; then
  echo "Local TTS virtual environment not found at $VENV_DIR"
  echo "Run ./setup-tts.sh first."
  exit 1
fi

cd "$ROOT_DIR/tts-server"
exec "$VENV_DIR/bin/uvicorn" server:app --host "${TTS_SERVER_HOST:-127.0.0.1}" --port "${TTS_SERVER_PORT:-8000}"
