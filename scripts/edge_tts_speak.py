#!/usr/bin/env python3
"""Generate a single MP3 line using edge-tts.

Reads a JSON payload from stdin:
{
  "text": "...",
  "voice": "en-US-GuyNeural",
  "rate": "+0%",
  "pitch": "+0Hz",
  "volume": "+0%",
  "output": "/abs/path/to/line.mp3"
}
"""

import asyncio
import json
import sys
import edge_tts


async def main() -> None:
    raw = sys.stdin.read()
    payload = json.loads(raw)

    text = str(payload["text"]).strip()
    voice = str(payload["voice"]).strip()
    rate = str(payload.get("rate", "+0%"))
    pitch = str(payload.get("pitch", "+0Hz"))
    volume = str(payload.get("volume", "+0%"))
    output = str(payload["output"])

    if not text:
        raise ValueError("Empty text for edge-tts synthesis.")

    communicate = edge_tts.Communicate(
        text=text,
        voice=voice,
        rate=rate,
        pitch=pitch,
        volume=volume,
    )
    await communicate.save(output)


if __name__ == "__main__":
    asyncio.run(main())
