import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextResponse, connection } from "next/server";
import { getEnv } from "@/lib/env";
import {
  GROQ_ORPHEUS_CONFIG,
  LOCAL_TTS_CONFIG,
  TTS_PROVIDER,
} from "@/lib/tts-config";

const TEST_SENTENCE = "Hello, this is a test.";
const TEST_VOICE_GROQ = "troy";
const TEST_VOICE_EDGE = "en-US-GuyNeural";

export async function GET() {
  await connection();
  const startedAt = Date.now();
  const provider = TTS_PROVIDER;

  if (provider === "local") {
    console.log(
      `[tts-health] provider=local endpoint=${LOCAL_TTS_CONFIG.healthEndpoint}`,
    );
    try {
      const response = await fetch(LOCAL_TTS_CONFIG.healthEndpoint, {
        method: "GET",
        signal: AbortSignal.timeout(4000),
      });

      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        device?: string;
        singleModelMemory?: boolean;
        expressiveEngine?: string;
        activeEngine?: string | null;
        activeModel?: string | null;
        models?: {
          qwen?: { id?: string; loaded?: boolean; error?: string | null };
          chatterbox?: { id?: string; loaded?: boolean; error?: string | null };
          expressive?: { id?: string; engine?: string; loaded?: boolean; error?: string | null };
          fast?: { id?: string; loaded?: boolean; error?: string | null };
        };
      } | null;

      if (!response.ok || !body) {
        const debugError = `HTTP ${response.status} from ${LOCAL_TTS_CONFIG.healthEndpoint}`;
        console.error(`[tts-health] FAILED provider=local ${debugError}`);
        return NextResponse.json({
          ok: false,
          provider,
          model: LOCAL_TTS_CONFIG.expressiveModel,
          voice: "local",
          status: response.status,
          error:
            "The local voice server returned an error. Check the terminal logs.",
          debugError,
          elapsedMs: Date.now() - startedAt,
        });
      }

      const expLoaded = Boolean(body.models?.expressive?.loaded);
      const fastLoaded = Boolean(body.models?.fast?.loaded);
      const errors: string[] = [];
      if (body.models?.expressive?.error) {
        errors.push(`expressive: ${body.models.expressive.error}`);
      }
      if (body.models?.chatterbox?.error) {
        errors.push(`chatterbox: ${body.models.chatterbox.error}`);
      }
      if (body.models?.fast?.error) {
        errors.push(`fast: ${body.models.fast.error}`);
      }

      const ok = Boolean(body.ok && (expLoaded || fastLoaded || body.activeEngine));
      return NextResponse.json({
        ok,
        provider,
        model:
          body.activeModel ??
          body.models?.expressive?.id ??
          LOCAL_TTS_CONFIG.expressiveModel,
        voice: `active=${body.activeEngine ?? "none"}, expressive=${body.expressiveEngine ?? "qwen"}, singleModel=${body.singleModelMemory ? "on" : "off"}`,
        status: response.status,
        models: body.models,
        singleModelMemory: body.singleModelMemory,
        expressiveEngine: body.expressiveEngine,
        activeEngine: body.activeEngine,
        elapsedMs: Date.now() - startedAt,
        ...(ok
          ? {}
          : {
              error:
                "The local voice server is running, but no voice model is loaded yet. Run ./setup-tts.sh to download them.",
              debugError: errors.join(" | ") || "No models loaded.",
            }),
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? `${err.message}${err.cause ? ` (${String(err.cause)})` : ""}`
          : String(err);
      console.error(
        `[tts-health] UNREACHABLE provider=local url=${LOCAL_TTS_CONFIG.healthEndpoint} error=${msg}`,
      );
      return NextResponse.json({
        ok: false,
        provider,
        model: LOCAL_TTS_CONFIG.expressiveModel,
        voice: "local",
        status: 0,
        error:
          "Local voice server is not running. Start it with: npm run dev:all",
        debugError: `Could not reach ${LOCAL_TTS_CONFIG.healthEndpoint}: ${msg}`,
        elapsedMs: Date.now() - startedAt,
      });
    }
  }

  if (provider === "groq-orpheus") {
    const { groqApiKey } = getEnv();
    const keyInfo = {
      present: groqApiKey.length > 0,
      length: groqApiKey.length,
      startsWithGsk: groqApiKey.startsWith("gsk_"),
      hasWhitespace: /\s/.test(groqApiKey),
      hasQuotes: /^["']|["']$/.test(groqApiKey),
    };

    console.log(
      `[tts-health] provider=${provider} model=${GROQ_ORPHEUS_CONFIG.model} voice=${TEST_VOICE_GROQ} textLength=${TEST_SENTENCE.length}`,
    );

    if (!groqApiKey) {
      return NextResponse.json({
        ok: false,
        provider,
        model: GROQ_ORPHEUS_CONFIG.model,
        voice: TEST_VOICE_GROQ,
        status: 0,
        error: "Missing GROQ_API_KEY in .env.local.",
        debugError: "GROQ_API_KEY is empty or missing from environment.",
        elapsedMs: Date.now() - startedAt,
        keyInfo,
      });
    }

    try {
      const response = await fetch(GROQ_ORPHEUS_CONFIG.endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${groqApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: GROQ_ORPHEUS_CONFIG.model,
          voice: TEST_VOICE_GROQ,
          input: TEST_SENTENCE,
          response_format: GROQ_ORPHEUS_CONFIG.responseFormat,
        }),
        signal: AbortSignal.timeout(20_000),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        const debugError = `HTTP ${response.status}: ${errBody || response.statusText}`;
        console.error(
          `[tts-health] FAILED provider=${provider} model=${GROQ_ORPHEUS_CONFIG.model} voice=${TEST_VOICE_GROQ} textLength=${TEST_SENTENCE.length} ${debugError}`,
        );
        return NextResponse.json({
          ok: false,
          provider,
          model: GROQ_ORPHEUS_CONFIG.model,
          voice: TEST_VOICE_GROQ,
          status: response.status,
          error:
            response.status === 429
              ? "Voice service rate limit reached."
              : "Voice service test failed.",
          debugError,
          elapsedMs: Date.now() - startedAt,
          keyInfo,
        });
      }

      const buf = Buffer.from(await response.arrayBuffer());
      const contentType = response.headers.get("content-type") ?? "";
      const isRealAudio = buf.length > 10_240;

      if (!isRealAudio) {
        const debugError = `HTTP 200 but audio too small (${buf.length} bytes, content-type: ${contentType})`;
        console.error(`[tts-health] FAILED ${debugError}`);
        return NextResponse.json({
          ok: false,
          provider,
          model: GROQ_ORPHEUS_CONFIG.model,
          voice: TEST_VOICE_GROQ,
          status: 200,
          error: "Voice service returned unexpected empty audio.",
          debugError,
          elapsedMs: Date.now() - startedAt,
          keyInfo,
        });
      }

      return NextResponse.json({
        ok: true,
        provider,
        model: GROQ_ORPHEUS_CONFIG.model,
        voice: TEST_VOICE_GROQ,
        status: 200,
        contentType,
        audioBytes: buf.length,
        elapsedMs: Date.now() - startedAt,
        keyInfo,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? `${err.message}${err.cause ? ` (${String(err.cause)})` : ""}`
          : String(err);
      console.error(`[tts-health] ERROR provider=${provider} ${msg}`);
      return NextResponse.json({
        ok: false,
        provider,
        model: GROQ_ORPHEUS_CONFIG.model,
        voice: TEST_VOICE_GROQ,
        status: 0,
        error: "Could not reach voice service.",
        debugError: msg,
        elapsedMs: Date.now() - startedAt,
        keyInfo,
      });
    }
  }

  // Edge TTS health check
  const venvPython = path.join(process.cwd(), ".venv-tts", "bin", "python");
  const pythonBin = fs.existsSync(venvPython) ? venvPython : "python3";
  const scriptPath = path.join(process.cwd(), "scripts", "edge_tts_speak.py");
  const tmpOut = path.join(
    os.tmpdir(),
    `narria-health-${crypto.randomUUID()}.mp3`,
  );

  try {
    console.log(
      `[tts-health] provider=${provider} model=edge-tts voice=${TEST_VOICE_EDGE} textLength=${TEST_SENTENCE.length}`,
    );
    await new Promise<void>((resolve, reject) => {
      const child = spawn(pythonBin, [scriptPath], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr.on("data", (c) => {
        stderr += c.toString();
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve();
        else
          reject(
            new Error(stderr.trim() || `edge-tts exited with code ${code}`),
          );
      });
      child.stdin.write(
        JSON.stringify({
          text: TEST_SENTENCE,
          voice: TEST_VOICE_EDGE,
          rate: "+0%",
          pitch: "+0Hz",
          volume: "+0%",
          output: tmpOut,
        }),
      );
      child.stdin.end();
    });

    const size = fs.existsSync(tmpOut) ? fs.statSync(tmpOut).size : 0;
    return NextResponse.json({
      ok: size > 1000,
      provider,
      model: "edge-tts",
      voice: TEST_VOICE_EDGE,
      status: 200,
      audioBytes: size,
      elapsedMs: Date.now() - startedAt,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[tts-health] FAILED provider=${provider} ${msg}`);
    return NextResponse.json({
      ok: false,
      provider,
      model: "edge-tts",
      voice: TEST_VOICE_EDGE,
      status: 502,
      error: "Voice service test failed.",
      debugError: msg,
      elapsedMs: Date.now() - startedAt,
    });
  } finally {
    if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
  }
}
