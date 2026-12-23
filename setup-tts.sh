#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_DIR="$ROOT_DIR/.venv-local-tts"
SKIP_DOWNLOAD=0
WITH_QWEN=0
WITH_CHATTERBOX=0

for arg in "$@"; do
  case "$arg" in
    --skip-download)
      SKIP_DOWNLOAD=1
      ;;
    --with-qwen)
      WITH_QWEN=1
      ;;
    --with-chatterbox)
      WITH_CHATTERBOX=1
      ;;
    *)
      echo "Unknown option: $arg"
      echo "Usage: ./setup-tts.sh [--with-qwen] [--with-chatterbox] [--skip-download]"
      exit 1
      ;;
  esac
done

ARCH="$(uname -m)"
if [[ "$ARCH" != "arm64" ]]; then
  echo "Warning: Detected architecture '$ARCH'. mlx-audio requires Apple Silicon (arm64)."
fi

# Ensure virtual environment exists and dependencies are installed.
if [[ ! -x "$VENV_DIR/bin/python" ]]; then
  echo "==> Creating virtual environment at $VENV_DIR"
  if command -v uv >/dev/null 2>&1; then
    if uv venv --python 3.12 "$VENV_DIR"; then
      echo "==> Created Python 3.12 venv with uv"
    else
      uv venv "$VENV_DIR"
    fi
  else
    python3 -m venv "$VENV_DIR"
  fi
else
  echo "==> Reusing existing virtual environment at $VENV_DIR"
fi

echo "==> Checking Python dependencies (mlx-audio, FastAPI, uvicorn)..."
if command -v uv >/dev/null 2>&1; then
  uv pip install --python "$VENV_DIR/bin/python" -r "$ROOT_DIR/tts-server/requirements.txt"
  "$VENV_DIR/bin/python" -c "import en_core_web_sm" >/dev/null 2>&1 || \
    uv pip install --python "$VENV_DIR/bin/python" "https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl"
else
  "$VENV_DIR/bin/pip" install --upgrade pip
  "$VENV_DIR/bin/pip" install -r "$ROOT_DIR/tts-server/requirements.txt"
  "$VENV_DIR/bin/python" -c "import en_core_web_sm" >/dev/null 2>&1 || \
    "$VENV_DIR/bin/python" -m spacy download en_core_web_sm
fi

mkdir -p "$ROOT_DIR/tts-server/voices"

if [[ "$SKIP_DOWNLOAD" -eq 0 ]]; then
  echo "==> Preparing resumable model downloads (progress shown below)..."
  WITH_QWEN="$WITH_QWEN" WITH_CHATTERBOX="$WITH_CHATTERBOX" \
    HF_HUB_DISABLE_PROGRESS_BARS=0 \
    HF_HUB_DOWNLOAD_TIMEOUT=60 \
    HF_HUB_ETAG_TIMEOUT=30 \
    "$VENV_DIR/bin/python" - <<'PY'
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path("tts-server").resolve()))
import config
from huggingface_hub import snapshot_download

targets = [
    ("Fast (Kokoro-82M)", config.KOKORO_MODEL_ID),
]
if os.getenv("WITH_QWEN") == "1":
    targets.append(("Expressive (Qwen3-TTS)", config.QWEN_MODEL_ID))
if os.getenv("WITH_CHATTERBOX") == "1":
    targets.append(("Expressive (Chatterbox)", config.CHATTERBOX_MODEL_ID))

MAX_RETRIES = 6
for idx, (label, repo_id) in enumerate(targets, start=1):
    print(f"\n[{idx}/{len(targets)}] {label}: {repo_id}")
    print("    (Resumable — safe to Ctrl+C and re-run later.)")
    last_err = None
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            # huggingface_hub automatically resumes partial downloads from cache.
            # Skip demo samples & docs so slow networks download only the model files needed.
            snapshot_download(
                repo_id=repo_id,
                max_workers=2,
                ignore_patterns=["samples/*", "DONATE.md", "SAMPLES.md", "VOICES.md", "README.md", ".gitattributes"],
            )
            print(f"[{idx}/{len(targets)}] Ready: {label}")
            last_err = None
            break
        except KeyboardInterrupt:
            print("\nDownload paused. Re-run this script anytime to resume where you left off.")
            sys.exit(130)
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            wait_sec = min(30, attempt * 5)
            print(f"    Attempt {attempt}/{MAX_RETRIES} interrupted: {exc}")
            if attempt < MAX_RETRIES:
                print(f"    Resuming in {wait_sec}s...")
                time.sleep(wait_sec)
    if last_err is not None:
        print(f"\nFailed to finish downloading {repo_id}. Re-run ./setup-tts.sh to resume.")
        sys.exit(1)

print("\nRequested model(s) ready!")
PY
else
  echo "==> Skipping model downloads (--skip-download)"
fi

echo ""
echo "Setup complete!"
echo "Default local engine: Kokoro (fast, lightweight)."
echo "Start the TTS server and Next.js app together with:"
echo "  npm run dev:all"
if [[ "$WITH_QWEN" -eq 0 ]]; then
  echo ""
  echo "Later, when you want expressive Qwen3-TTS / voice cloning, run:"
  echo "  ./setup-tts.sh --with-qwen"
fi
if [[ "$WITH_CHATTERBOX" -eq 0 ]]; then
  echo "Optional Chatterbox engine:"
  echo "  ./setup-tts.sh --with-chatterbox"
fi
