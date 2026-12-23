import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { BreathEvent, BreathEventType, SpeakerGender } from "@/types/narration";

const SAMPLE_RATE = 24000;
const BREATH_CACHE_DIR = path.join(process.cwd(), ".cache", "tts", "breaths");

interface BiquadState {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function makeBandpass(freqHz: number, q: number, sr: number): BiquadCoeffs {
  const safeFreq = Math.max(40, Math.min(sr * 0.45, freqHz));
  const w0 = (2 * Math.PI * safeFreq) / sr;
  const alpha = Math.sin(w0) / (2 * Math.max(0.2, q));
  const cosw0 = Math.cos(w0);
  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * cosw0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function makeHighpass(freqHz: number, q: number, sr: number): BiquadCoeffs {
  const safeFreq = Math.max(40, Math.min(sr * 0.45, freqHz));
  const w0 = (2 * Math.PI * safeFreq) / sr;
  const alpha = Math.sin(w0) / (2 * Math.max(0.2, q));
  const cosw0 = Math.cos(w0);
  const a0 = 1 + alpha;
  return {
    b0: ((1 + cosw0) / 2) / a0,
    b1: -(1 + cosw0) / a0,
    b2: ((1 + cosw0) / 2) / a0,
    a1: (-2 * cosw0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function processBiquad(x: number, c: BiquadCoeffs, s: BiquadState): number {
  const y = c.b0 * x + c.b1 * s.x1 + c.b2 * s.x2 - c.a1 * s.y1 - c.a2 * s.y2;
  s.x2 = s.x1;
  s.x1 = x;
  s.y2 = s.y1;
  s.y1 = y;
  return y;
}

/** Deterministic PRNG (Mulberry32) so cached breaths are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(input: string): number {
  const h = crypto.createHash("sha1").update(input).digest();
  return h.readUInt32LE(0);
}

interface VocalTractProfile {
  formantScale: number;
  baseHumHz: number;
  airBrightness: number;
  chestWarmth: number;
}

/**
 * Computes consistent character-specific breath vocal-tract resonance from
 * speaker gender + voice ID so characters keep the same identity even when
 * whispering, crying, gasping, or sighing.
 */
function getVocalTractProfile(
  gender: SpeakerGender,
  voiceId: string,
): VocalTractProfile {
  const v = voiceId.trim().toLowerCase();
  const isFemale =
    gender === "female" || v.startsWith("af_") || v.startsWith("bf_");

  // Slight voice-specific offset so distinct characters have distinct breath timbres.
  let formantScale = isFemale ? 1.24 : 0.94;
  let baseHumHz = isFemale ? 185 : 98;
  let airBrightness = isFemale ? 1.15 : 0.88;
  let chestWarmth = isFemale ? 0.72 : 1.15;

  if (v.includes("onyx") || v.includes("fenrir")) {
    formantScale = 0.84;
    baseHumHz = 82;
    airBrightness = 0.76;
    chestWarmth = 1.32;
  } else if (v.includes("george") || v.includes("lewis")) {
    formantScale = 0.92;
    baseHumHz = 96;
  } else if (v.includes("puck") || v.includes("adam")) {
    formantScale = 1.03;
    baseHumHz = 118;
    airBrightness = 0.98;
  } else if (v.includes("nicole")) {
    formantScale = 1.3;
    baseHumHz = 198;
    airBrightness = 1.28;
    chestWarmth = 0.65;
  } else if (v.includes("emma") || v.includes("lily")) {
    formantScale = 1.18;
    baseHumHz = 172;
    chestWarmth = 0.85;
  }

  return { formantScale, baseHumHz, airBrightness, chestWarmth };
}

interface BreathAcousticSpec {
  attackFrac: number;
  peakFrac: number;
  f1Hz: number;
  f2Hz: number;
  f3Hz: number;
  f1Gain: number;
  f2Gain: number;
  f3Gain: number;
  highpassHz: number;
  relativeGain: number; // Relative peak level (0..0.48) tuned naturally under speech
  direction: "inhale" | "exhale" | "sigh" | "hold";
  tremoloHz?: number;
  tremoloDepth?: number;
  voicedHumAmp?: number;
  hitchAtFrac?: number;
}

const BREATH_SPECS: Record<BreathEventType, BreathAcousticSpec> = {
  sharp_gasp: {
    attackFrac: 0.08,
    peakFrac: 0.24,
    f1Hz: 660,
    f2Hz: 1850,
    f3Hz: 3150,
    f1Gain: 0.55,
    f2Gain: 0.95,
    f3Gain: 0.78,
    highpassHz: 320,
    relativeGain: 0.34,
    direction: "inhale",
  },
  soft_gasp: {
    attackFrac: 0.16,
    peakFrac: 0.36,
    f1Hz: 580,
    f2Hz: 1620,
    f3Hz: 2850,
    f1Gain: 0.48,
    f2Gain: 0.75,
    f3Gain: 0.58,
    highpassHz: 300,
    relativeGain: 0.2,
    direction: "inhale",
  },
  fearful_gasp: {
    attackFrac: 0.09,
    peakFrac: 0.28,
    f1Hz: 700,
    f2Hz: 1920,
    f3Hz: 3250,
    f1Gain: 0.52,
    f2Gain: 1.0,
    f3Gain: 0.85,
    highpassHz: 380,
    relativeGain: 0.32,
    direction: "inhale",
    tremoloHz: 14,
    tremoloDepth: 0.16,
  },
  silent_gasp: {
    attackFrac: 0.14,
    peakFrac: 0.34,
    f1Hz: 620,
    f2Hz: 1750,
    f3Hz: 3350,
    f1Gain: 0.3,
    f2Gain: 0.6,
    f3Gain: 0.75,
    highpassHz: 500,
    relativeGain: 0.14,
    direction: "inhale",
  },
  strained_inhale: {
    attackFrac: 0.18,
    peakFrac: 0.46,
    f1Hz: 540,
    f2Hz: 1480,
    f3Hz: 2550,
    f1Gain: 0.72,
    f2Gain: 0.82,
    f3Gain: 0.46,
    highpassHz: 260,
    relativeGain: 0.26,
    direction: "inhale",
    hitchAtFrac: 0.56,
    voicedHumAmp: 0.025,
  },
  shaky_breath: {
    attackFrac: 0.16,
    peakFrac: 0.38,
    f1Hz: 520,
    f2Hz: 1420,
    f3Hz: 2600,
    f1Gain: 0.62,
    f2Gain: 0.76,
    f3Gain: 0.5,
    highpassHz: 260,
    relativeGain: 0.24,
    direction: "inhale",
    tremoloHz: 5.8,
    tremoloDepth: 0.34,
    voicedHumAmp: 0.022,
  },
  soft_exhale: {
    attackFrac: 0.14,
    peakFrac: 0.26,
    f1Hz: 460,
    f2Hz: 1240,
    f3Hz: 2250,
    f1Gain: 0.75,
    f2Gain: 0.65,
    f3Gain: 0.38,
    highpassHz: 200,
    relativeGain: 0.22,
    direction: "exhale",
  },
  sigh: {
    attackFrac: 0.12,
    peakFrac: 0.24,
    f1Hz: 440,
    f2Hz: 1180,
    f3Hz: 2100,
    f1Gain: 0.88,
    f2Gain: 0.72,
    f3Gain: 0.34,
    highpassHz: 180,
    relativeGain: 0.28,
    direction: "sigh",
    voicedHumAmp: 0.055,
  },
  suspense_breath: {
    attackFrac: 0.24,
    peakFrac: 0.44,
    f1Hz: 470,
    f2Hz: 1320,
    f3Hz: 2350,
    f1Gain: 0.68,
    f2Gain: 0.68,
    f3Gain: 0.42,
    highpassHz: 240,
    relativeGain: 0.19,
    direction: "hold",
  },
  restrained_gasp: {
    attackFrac: 0.12,
    peakFrac: 0.28,
    f1Hz: 600,
    f2Hz: 1680,
    f3Hz: 2950,
    f1Gain: 0.44,
    f2Gain: 0.72,
    f3Gain: 0.6,
    highpassHz: 360,
    relativeGain: 0.21,
    direction: "inhale",
    hitchAtFrac: 0.45,
  },
  suppressed_sob: {
    attackFrac: 0.14,
    peakFrac: 0.42,
    f1Hz: 510,
    f2Hz: 1380,
    f3Hz: 2480,
    f1Gain: 0.82,
    f2Gain: 0.78,
    f3Gain: 0.44,
    highpassHz: 240,
    relativeGain: 0.28,
    direction: "inhale",
    tremoloHz: 6.4,
    tremoloDepth: 0.42,
    hitchAtFrac: 0.58,
    voicedHumAmp: 0.048,
  },
  nervous_breath: {
    attackFrac: 0.16,
    peakFrac: 0.34,
    f1Hz: 590,
    f2Hz: 1640,
    f3Hz: 2800,
    f1Gain: 0.56,
    f2Gain: 0.8,
    f3Gain: 0.54,
    highpassHz: 290,
    relativeGain: 0.22,
    direction: "inhale",
    tremoloHz: 8.2,
    tremoloDepth: 0.24,
  },
  exhausted_breath: {
    attackFrac: 0.1,
    peakFrac: 0.28,
    f1Hz: 480,
    f2Hz: 1360,
    f3Hz: 2300,
    f1Gain: 0.92,
    f2Gain: 0.82,
    f3Gain: 0.52,
    highpassHz: 190,
    relativeGain: 0.3,
    direction: "exhale",
    hitchAtFrac: 0.52,
    voicedHumAmp: 0.028,
  },
  inhale: {
    attackFrac: 0.26,
    peakFrac: 0.52,
    f1Hz: 540,
    f2Hz: 1520,
    f3Hz: 2680,
    f1Gain: 0.54,
    f2Gain: 0.68,
    f3Gain: 0.48,
    highpassHz: 260,
    relativeGain: 0.18,
    direction: "inhale",
  },
  exhale: {
    attackFrac: 0.18,
    peakFrac: 0.3,
    f1Hz: 450,
    f2Hz: 1200,
    f3Hz: 2150,
    f1Gain: 0.72,
    f2Gain: 0.6,
    f3Gain: 0.36,
    highpassHz: 200,
    relativeGain: 0.2,
    direction: "exhale",
  },
};

function smoothstep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

function encodeMonoWav16(samples: Float32Array, sr: number): Buffer {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

/**
 * Generates a realistic, click-free mono 24 kHz PCM WAV breath sound using
 * pink airflow turbulence shaped by parallel gender/character vocal-tract
 * formant filters, physiological envelopes, micro-tremor, and optional subtle
 * warm glottal hum (for sighs / emotional distress).
 */
export function synthesizeBreathWavBuffer(
  event: BreathEvent,
  gender: SpeakerGender,
  voiceId: string,
  options?: { variant?: number; levelScale?: number },
): Buffer {
  const spec = BREATH_SPECS[event.type] ?? BREATH_SPECS.soft_exhale;
  const tract = getVocalTractProfile(gender, voiceId);
  const intensity = Math.max(0.25, Math.min(1, event.intensity));
  const variant = Math.max(0, Math.min(2, Math.round(options?.variant ?? 0)));
  const levelScale = Math.max(0.3, Math.min(1.25, options?.levelScale ?? 1.0));
  const durationMs = Math.max(140, Math.min(1200, Math.round(event.duration_ms)));
  const totalSamples = Math.max(1, Math.round((durationMs / 1000) * SAMPLE_RATE));
  const rand = mulberry32(
    hashSeed(`${event.type}:${gender}:${voiceId}:${Math.round(intensity * 20)}:${durationMs}:v${variant}`),
  );
  // Subtle per-variant formant offset so repeated breaths sound organic rather than identical stock loops.
  const variantFormantJitter = 1 + (variant - 1) * 0.03;

  const out = new Float32Array(totalSamples);

  // Pink noise filter state (Paul Kellet's refined 3-pole approximation).
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;

  const hp = makeHighpass(spec.highpassHz * Math.min(1.15, tract.formantScale * variantFormantJitter), 0.72, SAMPLE_RATE);
  const f1 = makeBandpass(spec.f1Hz * tract.formantScale * variantFormantJitter, 2.2, SAMPLE_RATE);
  const f2 = makeBandpass(spec.f2Hz * tract.formantScale * variantFormantJitter, 2.8, SAMPLE_RATE);
  const f3 = makeBandpass(spec.f3Hz * tract.formantScale * variantFormantJitter, 3.2, SAMPLE_RATE);

  const hpState: BiquadState = { x1: 0, x2: 0, y1: 0, y2: 0 };
  const s1: BiquadState = { x1: 0, x2: 0, y1: 0, y2: 0 };
  const s2: BiquadState = { x1: 0, x2: 0, y1: 0, y2: 0 };
  const s3: BiquadState = { x1: 0, x2: 0, y1: 0, y2: 0 };

  let phase = 0;
  let maxAbs = 0;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / Math.max(1, totalSamples - 1);
    const sec = i / SAMPLE_RATE;

    // White + pink airflow turbulence mix (feels like real breath, never flat hiss).
    const white = rand() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;

    const airMix =
      spec.direction === "inhale"
        ? pink * 0.72 + white * 0.12 * tract.airBrightness
        : pink * 0.86 + white * 0.05 * tract.airBrightness;

    // Parallel vocal-tract formants.
    const band1 = processBiquad(airMix, f1, s1) * spec.f1Gain * tract.chestWarmth;
    const band2 = processBiquad(airMix, f2, s2) * spec.f2Gain;
    const band3 = processBiquad(airMix, f3, s3) * spec.f3Gain * tract.airBrightness;
    let shaped = processBiquad(band1 + band2 + band3, hp, hpState);

    // Physiological amplitude contour.
    let env = 0;
    if (t < spec.attackFrac) {
      env = smoothstep(t / Math.max(0.01, spec.attackFrac));
    } else if (t < spec.peakFrac) {
      env = 0.92 + 0.08 * smoothstep((t - spec.attackFrac) / Math.max(0.01, spec.peakFrac - spec.attackFrac));
    } else {
      const releaseT = (t - spec.peakFrac) / Math.max(0.01, 1 - spec.peakFrac);
      env = Math.pow(Math.max(0, 1 - releaseT), spec.direction === "exhale" || spec.direction === "sigh" ? 1.55 : 2.1);
    }

    // Suspense breath: slow quiet inhale -> brief tense hold -> tiny release.
    if (spec.direction === "hold" && t > 0.42 && t < 0.7) {
      env *= 0.45 + 0.55 * Math.cos(((t - 0.42) / 0.28) * Math.PI * 0.5);
    }

    // Emotional hitch midway for strained crying inhales.
    if (spec.hitchAtFrac !== undefined) {
      const dist = Math.abs(t - spec.hitchAtFrac);
      if (dist < 0.1) {
        env *= 0.42 + 0.58 * (dist / 0.1);
      }
    }

    // Natural tremolo / flutter for fear & shaky crying breaths.
    if (spec.tremoloHz && spec.tremoloDepth) {
      const flutter = 1 - spec.tremoloDepth * (0.5 + 0.5 * Math.sin(2 * Math.PI * spec.tremoloHz * sec));
      const slowDrift = 0.9 + 0.1 * Math.sin(2 * Math.PI * 2.1 * sec);
      env *= flutter * slowDrift;
    }

    // Subtle descending glottal hum on sighs & emotional distress (gives unmistakably human warmth).
    if (spec.voicedHumAmp && t > 0.08 && t < 0.88) {
      const pitchGlide = 1.08 - 0.28 * t;
      phase += (2 * Math.PI * tract.baseHumHz * pitchGlide) / SAMPLE_RATE;
      const hum = (Math.sin(phase) * 0.78 + Math.sin(phase * 2) * 0.22) * spec.voicedHumAmp;
      shaped += hum * (0.65 + 0.35 * (1 - t));
    }

    let sample = shaped * env;

    // Click-free raised-cosine (Hann) micro-fade on edges (12ms in, 26ms out).
    const fadeInSamples = Math.min(Math.round(0.012 * SAMPLE_RATE), Math.floor(totalSamples * 0.2));
    const fadeOutSamples = Math.min(Math.round(0.026 * SAMPLE_RATE), Math.floor(totalSamples * 0.3));
    if (i < fadeInSamples) {
      sample *= 0.5 * (1 - Math.cos((Math.PI * i) / Math.max(1, fadeInSamples)));
    } else if (i >= totalSamples - fadeOutSamples) {
      const rem = totalSamples - 1 - i;
      sample *= 0.5 * (1 - Math.cos((Math.PI * rem) / Math.max(1, fadeOutSamples)));
    }

    out[i] = sample;
    const abs = Math.abs(sample);
    if (abs > maxAbs) maxAbs = abs;
  }

  // Normalize to natural level relative to speech, scaled cleanly by intensity and mastering breath balance.
  const targetPeak = spec.relativeGain * (0.55 + 0.55 * intensity) * levelScale;
  const gain = maxAbs > 1e-5 ? targetPeak / maxAbs : 0;
  for (let i = 0; i < totalSamples; i++) {
    out[i] *= gain;
  }

  return encodeMonoWav16(out, SAMPLE_RATE);
}

/**
 * Ensures a cached breath WAV exists on disk and returns its path and duration.
 */
export function ensureCachedBreathWav(
  event: BreathEvent,
  gender: SpeakerGender,
  voiceId: string,
  options?: { variant?: number; levelScale?: number },
): { wavPath: string; durationMs: number; cached: boolean } {
  fs.mkdirSync(BREATH_CACHE_DIR, { recursive: true });
  const intBucket = Math.round(Math.max(0.25, Math.min(1, event.intensity)) * 20);
  const durBucket = Math.max(140, Math.min(1200, Math.round(event.duration_ms / 10) * 10));
  const variant = Math.max(0, Math.min(2, Math.round(options?.variant ?? 0)));
  const levelBucket = Math.round(Math.max(0.3, Math.min(1.25, options?.levelScale ?? 1.0)) * 20);
  const tract = getVocalTractProfile(gender, voiceId);
  const key = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        v: 2,
        type: event.type,
        fScale: tract.formantScale,
        hum: tract.baseHumHz,
        intBucket,
        durBucket,
        variant,
        levelBucket,
      }),
    )
    .digest("hex")
    .slice(0, 20);

  const wavPath = path.join(BREATH_CACHE_DIR, `${event.type}_${key}.wav`);
  if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 44) {
    return { wavPath, durationMs: durBucket, cached: true };
  }

  const normalizedEvent: BreathEvent = {
    ...event,
    duration_ms: durBucket,
    intensity: intBucket / 20,
  };
  const buf = synthesizeBreathWavBuffer(normalizedEvent, gender, voiceId, {
    variant,
    levelScale: levelBucket / 20,
  });
  const tmpPath = `${wavPath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, wavPath);

  return { wavPath, durationMs: durBucket, cached: false };
}
