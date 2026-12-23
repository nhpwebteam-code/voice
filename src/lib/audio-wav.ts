export const VOICE_CLONE_PROMPT_TEXT =
  'The evening settled quietly across the garden as a cool breeze moved through the trees. Then, suddenly, the lantern flickered brightly! "Did you hear that?" she whispered with wonder, before laughing softly at the little cat peeking from behind the gate.';

export const MIN_RECORD_SECONDS = 20;
export const MAX_RECORD_SECONDS = 40;
export const TARGET_SAMPLE_RATE = 24000;

export interface VoiceQualityResult {
  ok: boolean;
  reason?: "too_short" | "too_quiet" | "too_noisy" | "decode_error";
  message?: string;
  durationSec: number;
  rms: number;
  noiseFloor: number;
  snrRatio: number;
  wavBlob?: Blob;
}

function encodePcm16MonoWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function computeFrameRmsStats(samples: Float32Array, sampleRate: number) {
  const frameSize = Math.max(256, Math.round(sampleRate * 0.05)); // 50ms frames
  const frameRms: number[] = [];
  let sumSq = 0;

  for (let i = 0; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
  }
  const overallRms = samples.length > 0 ? Math.sqrt(sumSq / samples.length) : 0;

  for (let start = 0; start + frameSize <= samples.length; start += frameSize) {
    let fSq = 0;
    for (let i = start; i < start + frameSize; i++) {
      fSq += samples[i] * samples[i];
    }
    frameRms.push(Math.sqrt(fSq / frameSize));
  }

  if (frameRms.length === 0) {
    return { overallRms, noiseFloor: 0, speechLevel: overallRms, snrRatio: 0 };
  }

  frameRms.sort((a, b) => a - b);
  const p10 = frameRms[Math.floor(frameRms.length * 0.1)] ?? 0;
  const p85 = frameRms[Math.floor(frameRms.length * 0.85)] ?? overallRms;
  const snrRatio = p10 > 0.0005 ? p85 / p10 : p85 > 0.015 ? 20 : 1;

  return {
    overallRms,
    noiseFloor: p10,
    speechLevel: p85,
    snrRatio,
  };
}

/**
 * Decodes a browser MediaRecorder blob, resamples to 24 kHz mono, validates duration,
 * loudness, and background noise, and returns a 16-bit PCM WAV Blob.
 */
export async function analyzeAndEncodeWav24kMono(
  recordedBlob: Blob,
  measuredDurationSec?: number,
): Promise<VoiceQualityResult> {
  const arrayBuffer = await recordedBlob.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;

  const decodeCtx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
  } catch {
    return {
      ok: false,
      reason: "decode_error",
      message: "Please try again — we couldn't process that recording.",
      durationSec: measuredDurationSec ?? 0,
      rms: 0,
      noiseFloor: 0,
      snrRatio: 0,
    };
  } finally {
    await decodeCtx.close().catch(() => {});
  }

  const durationSec = decoded.duration;
  if (durationSec < MIN_RECORD_SECONDS - 0.5) {
    return {
      ok: false,
      reason: "too_short",
      message: `Please try again — read for at least ${MIN_RECORD_SECONDS} seconds (recorded ${Math.round(durationSec)}s).`,
      durationSec,
      rms: 0,
      noiseFloor: 0,
      snrRatio: 0,
    };
  }

  const targetFrames = Math.max(
    1,
    Math.ceil(Math.min(durationSec, MAX_RECORD_SECONDS) * TARGET_SAMPLE_RATE),
  );
  const offline = new OfflineAudioContext(1, targetFrames, TARGET_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0);

  const resampled = await offline.startRendering();
  const mono = resampled.getChannelData(0);
  const { overallRms, noiseFloor, speechLevel, snrRatio } =
    computeFrameRmsStats(mono, TARGET_SAMPLE_RATE);

  if (overallRms < 0.012 && speechLevel < 0.03) {
    return {
      ok: false,
      reason: "too_quiet",
      message:
        "Please try again — the recording was too quiet. Move closer to your mic and speak naturally.",
      durationSec,
      rms: overallRms,
      noiseFloor,
      snrRatio,
    };
  }

  if (noiseFloor > 0.09 || (noiseFloor > 0.025 && snrRatio < 2.2)) {
    return {
      ok: false,
      reason: "too_noisy",
      message:
        "Please try again — there was too much background noise. Try a quieter room.",
      durationSec,
      rms: overallRms,
      noiseFloor,
      snrRatio,
    };
  }

  // Gently peak-normalize only if quiet so cloned timbre stays clear without clipping.
  let peak = 0;
  for (let i = 0; i < mono.length; i++) {
    const abs = Math.abs(mono[i]);
    if (abs > peak) peak = abs;
  }
  const normalized = new Float32Array(mono.length);
  const gain = peak > 0.01 && peak < 0.75 ? Math.min(2.5, 0.85 / peak) : 1;
  for (let i = 0; i < mono.length; i++) {
    normalized[i] = Math.max(-1, Math.min(1, mono[i] * gain));
  }

  const wavBlob = encodePcm16MonoWav(normalized, TARGET_SAMPLE_RATE);
  return {
    ok: true,
    durationSec,
    rms: overallRms,
    noiseFloor,
    snrRatio,
    wavBlob,
  };
}
