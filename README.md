# Narria — Story to Directed Narration

A Next.js App Router application that turns pasted stories, documents (`.txt`, `.pdf`, `.epub`, `.docx`), and photos into multi-voice narrated audio with synced read-along highlighting.

## Local Apple Silicon Voice Server (Free, Unlimited)

Narria supports a local MLX-Audio TTS server running directly on Apple Silicon (no API limits or network dependency):

- **Expressive mode**: `mlx-community/Qwen3-TTS-12Hz-0.6B-Base-bf16` (or optional `mlx-community/chatterbox-fp16`)
- **Fast mode**: `mlx-community/Kokoro-82M-bf16`
- **16 GB RAM mode**: Only **one model is kept loaded in memory at a time** (`SINGLE_MODEL_MEMORY=True`). Switching between Qwen3-TTS, Chatterbox, and Kokoro unloads the previous model and clears the Metal cache first.

### 1. One-time setup

Make sure you have `ffmpeg` installed (`brew install ffmpeg`), then run:

```bash
chmod +x setup-tts.sh
./setup-tts.sh
```

This creates `.venv-local-tts`, installs `mlx-audio`, FastAPI, and uvicorn, and downloads **only Kokoro** first (fast, lightweight, resumable with progress bars). Kokoro is the default local engine until Qwen3-TTS is installed.

To download **Qwen3-TTS** (for expressive narration and **Your voice** cloning) later:

```bash
./setup-tts.sh --with-qwen
```

To also download **Chatterbox** (`mlx-community/chatterbox-fp16`) when you want it:

```bash
./setup-tts.sh --with-chatterbox
```

If a slow connection drops mid-download, just re-run the same command and it resumes where it left off.

### 2. Run the app and TTS server together (one command)

```bash
npm run dev:all
```

This starts:
- Local voice server at `http://localhost:8000`
- Next.js app at `http://localhost:3000`

Press `Ctrl+C` to stop both cleanly.

To run them separately instead:

```bash
npm run tts:server
npm run dev
```

### 3. Check voice server health

Open `http://localhost:3000/?dev=1` and click **Test voice**, or visit:

```
http://localhost:3000/api/tts-health
```

### 4. Changing models or switching providers

- **Switch expressive engine to Chatterbox**: set `EXPRESSIVE_ENGINE = "chatterbox"` in `tts-server/config.py` and `expressiveEngine: "chatterbox"` in `src/lib/tts-config.ts` (or launch with `EXPRESSIVE_ENGINE=chatterbox LOCAL_EXPRESSIVE_ENGINE=chatterbox npm run dev:all`). Each line's emotion intensity automatically sets Chatterbox's `exaggeration` (with lower `cfg_weight` above `0.7` to keep pacing natural).
- **Swap local models**: edit `QWEN_MODEL_ID`, `CHATTERBOX_MODEL_ID`, or `KOKORO_MODEL_ID` in `tts-server/config.py` (for preset speakers + emotion `instruct` out of the box, use a `CustomVoice` Qwen3-TTS repo such as `mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-bf16`).
- **Switch TTS provider**: edit `TTS_PROVIDER` in `src/lib/tts-config.ts` (`"local"`, `"groq-orpheus"`, or `"edge"`).
- **Optional Groq fallback when local server is offline**: set `LOCAL_TTS_FALLBACK_GROQ=true` in `.env.local` (requires `GROQ_API_KEY`).
- **Custom voice/speaker maps & emotion directions**: edit `src/lib/tts-config.ts`.
