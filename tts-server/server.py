"""Local Apple Silicon TTS server powered by mlx-audio + FastAPI.

Optimized for 16 GB unified memory: loads only ONE model at a time by default
(config.SINGLE_MODEL_MEMORY = True). Switching between Qwen3-TTS, Chatterbox,
and Kokoro unloads the previous model and clears the MLX Metal cache first.

Endpoints:
  GET  /health  -> Active model & engine status
  POST /speak   -> Accepts { text, voice, instruct, speed, mode?, engine?, exaggeration?, cfg_weight? }
                   and returns audio/wav
"""

from __future__ import annotations

import gc
import io
import logging
import struct
import threading
import time
import traceback
import wave
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal, Optional

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

import config

# Workaround: PyTorch 2.16 removed torch.jit.script, which curated_transformers
# still decorates at import time when spaCy discovers entry points for Kokoro/misaki.
try:
    import torch

    if not hasattr(torch.jit, "script"):
        torch.jit.script = lambda obj, *args, **kwargs: obj  # type: ignore[attr-defined]
except Exception:
    pass

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [tts-server] %(levelname)s %(message)s",
)
logger = logging.getLogger("tts-server")

EngineName = Literal["qwen", "chatterbox", "kokoro"]

# Model state held in memory. When SINGLE_MODEL_MEMORY=True, at most 1 entry stays populated.
_models: dict[EngineName, Any] = {}
_load_errors: dict[EngineName, str] = {}
_active_engine: Optional[EngineName] = None
_inference_lock = threading.Lock()


class SpeakRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=config.MAX_TEXT_CHARS)
    voice: Optional[str] = None
    instruct: Optional[str] = None
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    mode: Optional[Literal["expressive", "fast"]] = None
    engine: Optional[EngineName] = None
    exaggeration: Optional[float] = Field(default=None, ge=0.0, le=1.5)
    cfg_weight: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    ref_audio: Optional[str] = None
    ref_text: Optional[str] = None


def _model_id_for_engine(engine: EngineName) -> str:
    if engine == "kokoro":
        return config.KOKORO_MODEL_ID
    if engine == "chatterbox":
        return config.CHATTERBOX_MODEL_ID
    return config.QWEN_MODEL_ID


def _resolve_engine(mode: Optional[str], explicit_engine: Optional[EngineName]) -> EngineName:
    if explicit_engine in ("qwen", "chatterbox", "kokoro"):
        return explicit_engine
    resolved_mode = mode or config.DEFAULT_MODE
    if resolved_mode == "fast":
        return "kokoro"
    if config.EXPRESSIVE_ENGINE == "chatterbox":
        return "chatterbox"
    return "qwen"


def _clear_mlx_cache() -> None:
    gc.collect()
    try:
        import mlx.core as mx

        if hasattr(mx, "clear_cache"):
            mx.clear_cache()
        elif hasattr(mx, "metal") and hasattr(mx.metal, "clear_cache"):
            mx.metal.clear_cache()
    except Exception:
        pass


def _unload_other_models(keep_engine: EngineName) -> None:
    global _active_engine
    to_remove = [name for name in list(_models.keys()) if name != keep_engine]
    if not to_remove:
        return
    for name in to_remove:
        logger.info("Unloading engine '%s' to free unified memory", name)
        _models.pop(name, None)
    _clear_mlx_cache()
    if _active_engine != keep_engine:
        _active_engine = None


# Match ignore_patterns used by setup-tts.sh so skipped demo samples don't trip IncompleteSnapshotError.
CACHE_IGNORE_PATTERNS = [
    "samples/*",
    "DONATE.md",
    "SAMPLES.md",
    "VOICES.md",
    "README.md",
    ".gitattributes",
]


def _resolve_cached_snapshot(model_id: str) -> tuple[bool, Optional[str], Optional[str]]:
    """Checks HF cache (respecting HF_HOME / HF_HUB_CACHE) and returns (found, snapshot_path, error)."""
    local_path = Path(model_id)
    if local_path.exists():
        return True, str(local_path.resolve()), None

    try:
        from huggingface_hub import snapshot_download, try_to_load_from_cache
    except Exception as exc:  # noqa: BLE001
        return False, None, f"{type(exc).__name__}: {exc}"

    try:
        snapshot_path = snapshot_download(
            repo_id=model_id,
            local_files_only=True,
            ignore_patterns=CACHE_IGNORE_PATTERNS,
        )
        if snapshot_path and Path(snapshot_path).is_dir():
            return True, str(snapshot_path), None
    except Exception as exc:  # noqa: BLE001
        # Check if core config/weights exist under the snapshots directory for a clearer error.
        try:
            cfg = try_to_load_from_cache(repo_id=model_id, filename="config.json")
            if isinstance(cfg, str) and Path(cfg).is_file():
                snap_dir = Path(cfg).parent
                has_weights = any(snap_dir.glob("*.safetensors")) or any(
                    snap_dir.glob("*.bin")
                )
                if has_weights:
                    return True, str(snap_dir), None
        except Exception:
            pass
        return False, None, f"{type(exc).__name__}: {exc}"

    return False, None, f"Snapshot folder not found in cache for '{model_id}'."


def _load_engine(engine: EngineName) -> Any:
    global _active_engine
    if engine in _models:
        _active_engine = engine
        return _models[engine]

    model_id = _model_id_for_engine(engine)
    found, snapshot_path, cache_err = _resolve_cached_snapshot(model_id)
    if not found or not snapshot_path:
        hint = (
            "./setup-tts.sh --with-qwen"
            if engine == "qwen"
            else "./setup-tts.sh --with-chatterbox"
            if engine == "chatterbox"
            else "./setup-tts.sh"
        )
        detail = f"Model '{model_id}' not found in local cache ({cache_err}). Run {hint} to finish downloading."
        _load_errors[engine] = detail
        logger.warning(detail)
        return None

    if config.SINGLE_MODEL_MEMORY:
        _unload_other_models(engine)

    started = time.perf_counter()
    logger.info("Loading engine '%s' from cached snapshot: %s", engine, snapshot_path)
    try:
        import os
        from mlx_audio.tts.utils import load_model

        # Try loading by repo ID with HF_HUB_OFFLINE=1 first so mlx_audio detects model_type
        # from repo name when config.json omits it; fall back to snapshot_path if needed.
        prev_offline = os.environ.get("HF_HUB_OFFLINE")
        os.environ["HF_HUB_OFFLINE"] = "1"
        try:
            try:
                model = load_model(model_id)
            except Exception as repo_exc:  # noqa: BLE001
                logger.warning(
                    "load_model(%s) failed (%s); retrying with snapshot path %s",
                    model_id,
                    repo_exc,
                    snapshot_path,
                )
                model = load_model(snapshot_path)
        finally:
            if prev_offline is None:
                os.environ.pop("HF_HUB_OFFLINE", None)
            else:
                os.environ["HF_HUB_OFFLINE"] = prev_offline

        _models[engine] = model
        _active_engine = engine
        _load_errors.pop(engine, None)
        elapsed = (time.perf_counter() - started) * 1000
        logger.info("Loaded engine '%s' (%s) in %.0fms", engine, snapshot_path, elapsed)
        return model
    except Exception as exc:  # noqa: BLE001
        err_msg = f"{type(exc).__name__}: {exc}"
        _load_errors[engine] = err_msg
        logger.error(
            "Failed to load engine '%s' from %s: %s\n%s",
            engine,
            snapshot_path,
            err_msg,
            traceback.format_exc(),
        )
        return None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    config.VOICES_DIR.mkdir(parents=True, exist_ok=True)
    if config.PRELOAD_ON_STARTUP:
        # Load only ONE model at startup (16 GB RAM friendly).
        # If the preferred engine isn't downloaded yet, fall back to Kokoro if cached.
        startup_engine = _resolve_engine(config.DEFAULT_MODE, None)
        if _load_engine(startup_engine) is None and startup_engine != "kokoro":
            logger.info("Preferred engine '%s' not cached yet; falling back to Kokoro.", startup_engine)
            _load_engine("kokoro")
    yield
    _models.clear()
    _clear_mlx_cache()


app = FastAPI(title="Narria Local MLX TTS Server", version="1.1.0", lifespan=lifespan)


def _to_numpy_1d(audio_obj: Any) -> np.ndarray:
    """Converts an MLX array, torch tensor, or list into a 1D float32 numpy array."""
    if audio_obj is None:
        return np.zeros(0, dtype=np.float32)
    try:
        arr = np.asarray(audio_obj, dtype=np.float32)
    except TypeError:
        if hasattr(audio_obj, "tolist"):
            arr = np.asarray(audio_obj.tolist(), dtype=np.float32)
        else:
            arr = np.array(list(audio_obj), dtype=np.float32)
    arr = np.squeeze(arr)
    if arr.ndim == 0:
        return np.zeros(0, dtype=np.float32)
    if arr.ndim > 1:
        arr = arr.reshape(-1)
    return arr


def _encode_wav_bytes(samples: np.ndarray, sample_rate: int) -> bytes:
    """Encodes float32 mono PCM samples in [-1, 1] into a standard 16-bit WAV."""
    clipped = np.clip(samples, -1.0, 1.0)
    try:
        import soundfile as sf

        buf = io.BytesIO()
        sf.write(buf, clipped, sample_rate, format="WAV", subtype="PCM_16")
        return buf.getvalue()
    except Exception:
        pcm16 = (clipped * 32767.0).astype("<i2")
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sample_rate)
            wf.writeframes(pcm16.tobytes() if pcm16.size else struct.pack("<h", 0))
        return buf.getvalue()


def _resolve_reference_clip(
    voice: Optional[str],
    ref_audio: Optional[str],
    ref_text: Optional[str],
) -> tuple[Optional[str], Optional[str]]:
    if ref_audio and Path(ref_audio).is_file():
        return ref_audio, ref_text
    if voice:
        safe_name = voice.strip().lower().replace(" ", "_")
        wav_path = config.VOICES_DIR / f"{safe_name}.wav"
        txt_path = config.VOICES_DIR / f"{safe_name}.txt"
        if wav_path.is_file():
            transcript = (
                txt_path.read_text(encoding="utf-8").strip()
                if txt_path.is_file()
                else ref_text
            )
            return str(wav_path), transcript
    return None, None


def _extract_audio_and_sr(results: list[Any], fallback_sr: int) -> tuple[np.ndarray, int]:
    chunks: list[np.ndarray] = []
    sample_rate = fallback_sr
    for item in results:
        chunk_audio = getattr(item, "audio", None)
        if chunk_audio is None and isinstance(item, (tuple, list)) and len(item) >= 1:
            chunk_audio = item[0]
        if chunk_audio is None:
            chunk_audio = item
        arr = _to_numpy_1d(chunk_audio)
        if arr.size > 0:
            chunks.append(arr)
        item_sr = getattr(item, "sample_rate", None)
        if isinstance(item_sr, int) and item_sr > 0:
            sample_rate = item_sr
    if not chunks:
        return np.zeros(0, dtype=np.float32), sample_rate
    return np.concatenate(chunks, axis=0), sample_rate


def _synthesize_kokoro(model: Any, req: SpeakRequest) -> tuple[np.ndarray, int]:
    voice = (req.voice or config.DEFAULT_KOKORO_VOICE).strip()
    # Match lang_code to voice prefix so British voices (bf_*, bm_*) sound authentic.
    lang_code = "b" if voice.startswith(("bf_", "bm_")) else config.DEFAULT_KOKORO_LANG
    results = list(
        model.generate(
            text=req.text,
            voice=voice,
            speed=req.speed,
            lang_code=lang_code,
        )
    )
    sr = int(
        getattr(model, "sample_rate", config.DEFAULT_SAMPLE_RATE)
        or config.DEFAULT_SAMPLE_RATE
    )
    return _extract_audio_and_sr(results, sr)


def _synthesize_qwen(model: Any, req: SpeakRequest) -> tuple[np.ndarray, int, Optional[str]]:
    voice = (req.voice or config.DEFAULT_QWEN_VOICE).strip()
    instruct = (req.instruct or "").strip()
    sr = int(
        getattr(model, "sample_rate", config.DEFAULT_SAMPLE_RATE)
        or config.DEFAULT_SAMPLE_RATE
    )

    if hasattr(model, "generate_custom_voice"):
        kwargs: dict[str, Any] = {
            "text": req.text,
            "speaker": voice,
            "language": config.DEFAULT_QWEN_LANGUAGE,
        }
        if instruct:
            kwargs["instruct"] = instruct
        results = list(model.generate_custom_voice(**kwargs))
        arr, out_sr = _extract_audio_and_sr(results, sr)
        return arr, out_sr, None

    if hasattr(model, "generate_voice_design") and instruct:
        results = list(
            model.generate_voice_design(
                text=req.text,
                language=config.DEFAULT_QWEN_LANGUAGE,
                instruct=instruct,
            )
        )
        arr, out_sr = _extract_audio_and_sr(results, sr)
        return arr, out_sr, None

    ref_audio, ref_text = _resolve_reference_clip(voice, req.ref_audio, req.ref_text)
    emotion_note: Optional[str] = None
    gen_kwargs: dict[str, Any] = {"text": req.text}
    if ref_audio:
        gen_kwargs["ref_audio"] = ref_audio
        if ref_text:
            gen_kwargs["ref_text"] = ref_text
    if instruct:
        gen_kwargs["instruct"] = instruct

    try:
        results = list(model.generate(**gen_kwargs))
        if ref_audio and instruct:
            emotion_note = (
                "Base Qwen3-TTS cloning may follow emotion subtly; keeping natural cloned delivery with speed adjusted."
            )
    except TypeError:
        gen_kwargs.pop("instruct", None)
        results = list(model.generate(**gen_kwargs))
        if ref_audio and instruct:
            emotion_note = (
                "This Qwen3-TTS Base model does not apply instruct tags during voice cloning; keeping voice natural and using speed/intensity adjustment."
            )

    arr, out_sr = _extract_audio_and_sr(results, sr)
    return arr, out_sr, emotion_note


def _synthesize_chatterbox(model: Any, req: SpeakRequest) -> tuple[np.ndarray, int]:
    exaggeration = (
        float(req.exaggeration)
        if req.exaggeration is not None
        else config.CHATTERBOX_DEFAULT_EXAGGERATION
    )
    # Lower cfg_weight when exaggeration is high to keep speech cadence clear.
    cfg_weight = (
        float(req.cfg_weight)
        if req.cfg_weight is not None
        else (0.3 if exaggeration > 0.7 else config.CHATTERBOX_DEFAULT_CFG_WEIGHT)
    )
    ref_audio, _ = _resolve_reference_clip(req.voice, req.ref_audio, req.ref_text)
    sr = int(
        getattr(model, "sample_rate", config.DEFAULT_SAMPLE_RATE)
        or config.DEFAULT_SAMPLE_RATE
    )

    gen_kwargs: dict[str, Any] = {
        "text": req.text,
        "exaggeration": exaggeration,
        "cfg_weight": cfg_weight,
        "lang_code": config.DEFAULT_CHATTERBOX_LANG,
    }
    if ref_audio:
        gen_kwargs["ref_audio"] = ref_audio

    try:
        results = list(model.generate(**gen_kwargs))
    except TypeError:
        # Fallback for mlx-audio versions that don't accept lang_code or cfg_weight.
        gen_kwargs.pop("lang_code", None)
        try:
            results = list(model.generate(**gen_kwargs))
        except TypeError:
            gen_kwargs.pop("cfg_weight", None)
            results = list(model.generate(**gen_kwargs))

    return _extract_audio_and_sr(results, sr)


@app.get("/health")
def health():
    exp_engine = _resolve_engine("expressive", None)
    qwen_found, qwen_path, qwen_cache_err = _resolve_cached_snapshot(config.QWEN_MODEL_ID)
    cb_found, cb_path, cb_cache_err = _resolve_cached_snapshot(config.CHATTERBOX_MODEL_ID)
    kk_found, kk_path, kk_cache_err = _resolve_cached_snapshot(config.KOKORO_MODEL_ID)

    def _entry(engine_name: EngineName, model_id: str, found: bool, snap_path: Optional[str], cache_err: Optional[str]):
        loaded = engine_name in _models
        err = _load_errors.get(engine_name) or (None if found else cache_err)
        return {
            "id": model_id,
            "foundInCache": "yes" if found else "no",
            "cached": found,
            "path": snap_path,
            "loaded": loaded,
            "loadedStatus": "yes" if loaded else "no",
            "error": err,
        }

    qwen_info = _entry("qwen", config.QWEN_MODEL_ID, qwen_found, qwen_path, qwen_cache_err)
    cb_info = _entry("chatterbox", config.CHATTERBOX_MODEL_ID, cb_found, cb_path, cb_cache_err)
    fast_info = _entry("kokoro", config.KOKORO_MODEL_ID, kk_found, kk_path, kk_cache_err)
    exp_info = {
        **(cb_info if exp_engine == "chatterbox" else qwen_info),
        "engine": exp_engine,
    }

    return {
        "ok": _active_engine is not None or len(_models) > 0,
        "device": "apple-silicon-mlx",
        "singleModelMemory": config.SINGLE_MODEL_MEMORY,
        "expressiveEngine": exp_engine,
        "activeEngine": _active_engine,
        "activeModel": _model_id_for_engine(_active_engine) if _active_engine else None,
        "models": {
            "qwen": qwen_info,
            "chatterbox": cb_info,
            "fast": fast_info,
            "expressive": exp_info,
        },
    }


@app.post("/speak")
def speak(req: SpeakRequest):
    text = req.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text must not be empty.")

    engine = _resolve_engine(req.mode, req.engine)
    model_id = _model_id_for_engine(engine)

    started = time.perf_counter()
    logger.info(
        "Synthesize engine=%s model=%s voice=%s speed=%.2f exag=%s len=%d instruct=%r",
        engine,
        model_id,
        req.voice or "",
        req.speed,
        req.exaggeration,
        len(text),
        (req.instruct or "")[:80],
    )

    try:
        # Serialize model load/unload & MLX Metal execution (safe for 16 GB RAM).
        emotion_note: Optional[str] = None
        with _inference_lock:
            model = _load_engine(engine)
            if model is None:
                detail = _load_errors.get(engine, f"Model '{model_id}' is not loaded.")
                logger.error("Unavailable engine=%s (%s): %s", engine, model_id, detail)
                raise HTTPException(status_code=503, detail=detail)

            if engine == "kokoro":
                audio, sr = _synthesize_kokoro(model, req)
            elif engine == "chatterbox":
                audio, sr = _synthesize_chatterbox(model, req)
            else:
                audio, sr, emotion_note = _synthesize_qwen(model, req)

        if audio.size == 0:
            raise RuntimeError("Model returned empty audio buffer.")

        wav_bytes = _encode_wav_bytes(audio, sr)
        elapsed = (time.perf_counter() - started) * 1000
        logger.info(
            "Done engine=%s voice=%s bytes=%d elapsed=%.0fms",
            engine,
            req.voice or "",
            len(wav_bytes),
            elapsed,
        )
        headers: dict[str, str] = {}
        if emotion_note:
            headers["X-Voice-Clone-Emotion-Note"] = emotion_note
        return Response(content=wav_bytes, media_type="audio/wav", headers=headers)
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        err_msg = f"{type(exc).__name__}: {exc}"
        logger.error("Synthesis failed engine=%s model=%s: %s", engine, model_id, err_msg)
        raise HTTPException(status_code=500, detail=err_msg) from exc
