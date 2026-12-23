"""Configuration for the local Apple Silicon MLX-Audio TTS server.

Edit the model IDs and EXPRESSIVE_ENGINE below to swap models without touching server code.
Environment variables override these defaults at launch time.
"""

from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

# Network binding
HOST: str = os.getenv("TTS_SERVER_HOST", "127.0.0.1")
PORT: int = int(os.getenv("TTS_SERVER_PORT", "8000"))

# Which expressive engine to use when mode="expressive":
#   "qwen"       -> Qwen3-TTS (supports instruct directions)
#   "chatterbox" -> Chatterbox (supports emotion intensity via `exaggeration`)
EXPRESSIVE_ENGINE: str = os.getenv("EXPRESSIVE_ENGINE", "qwen").strip().lower()

# Model IDs (Hugging Face / mlx-community repos)
# Note:
# - mlx-community/Qwen3-TTS-12Hz-0.6B-Base-bf16 is the Base variant (supports zero-shot
#   voice cloning when ref_audio + ref_text are provided in the request or in tts-server/voices/).
# - To use built-in preset speakers (Ryan, Vivian, Aiden, etc.) + emotion `instruct`
#   directly without reference audio, swap QWEN_MODEL_ID to a CustomVoice variant such as:
#   "mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-bf16" or
#   "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16".
QWEN_MODEL_ID: str = os.getenv(
    "QWEN_MODEL_ID",
    "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-bf16",
)

# Optional second expressive engine with `exaggeration` control derived from emotion intensity.
CHATTERBOX_MODEL_ID: str = os.getenv(
    "CHATTERBOX_MODEL_ID",
    "mlx-community/chatterbox-fp16",
)

# Fast lightweight model with built-in voice presets (af_heart, am_michael, bm_george, etc.).
KOKORO_MODEL_ID: str = os.getenv(
    "KOKORO_MODEL_ID",
    "mlx-community/Kokoro-82M-bf16",
)

# Default mode when request omits `mode`: "fast" (Kokoro) | "expressive" (Qwen3-TTS / Chatterbox)
# Defaults to "fast" (Kokoro) so the app works immediately on slow networks until Qwen is downloaded.
DEFAULT_MODE: str = os.getenv("TTS_DEFAULT_MODE", "fast")

# 16 GB RAM protection: keep ONLY ONE model loaded in memory at a time.
# When switching between Qwen3-TTS, Chatterbox, and Kokoro, the previous model is unloaded
# and the Metal GPU cache is cleared before loading the next one.
SINGLE_MODEL_MEMORY: bool = os.getenv("SINGLE_MODEL_MEMORY", "1").lower() in ("1", "true", "yes")

# Startup preload: load only the single default engine at startup to keep RAM usage low.
PRELOAD_ON_STARTUP: bool = os.getenv("PRELOAD_ON_STARTUP", "1").lower() in ("1", "true", "yes")

# Audio defaults
DEFAULT_SAMPLE_RATE: int = int(os.getenv("TTS_SAMPLE_RATE", "24000"))
DEFAULT_KOKORO_LANG: str = os.getenv("KOKORO_LANG_CODE", "a")  # 'a' = American English, 'b' = British
DEFAULT_QWEN_LANGUAGE: str = os.getenv("QWEN_LANGUAGE", "English")
DEFAULT_CHATTERBOX_LANG: str = os.getenv("CHATTERBOX_LANG_CODE", "en")
CHATTERBOX_DEFAULT_EXAGGERATION: float = float(os.getenv("CHATTERBOX_DEFAULT_EXAGGERATION", "0.5"))
CHATTERBOX_DEFAULT_CFG_WEIGHT: float = float(os.getenv("CHATTERBOX_DEFAULT_CFG_WEIGHT", "0.5"))

# Default voices if not specified in the request
DEFAULT_KOKORO_VOICE: str = os.getenv("DEFAULT_KOKORO_VOICE", "bm_george")
DEFAULT_QWEN_VOICE: str = os.getenv("DEFAULT_QWEN_VOICE", "Ryan")

# Safety cap for single synthesis call
MAX_TEXT_CHARS: int = 300

# Optional folder for zero-shot reference clips used by Base / Chatterbox models:
#   tts-server/voices/<speaker>.wav
#   tts-server/voices/<speaker>.txt  (transcript matching the wav, used by Qwen Base)
VOICES_DIR: Path = BASE_DIR / "voices"
