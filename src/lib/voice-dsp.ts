import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { SentencePerformance } from "@/lib/voice-profiles";

const execFileAsync = promisify(execFile);

const LOCAL_TTS_PYTHON = path.join(process.cwd(), ".venv-local-tts", "bin", "python");
const PITCH_SCRIPT = path.join(process.cwd(), "scripts", "voice_pitch_contour.py");

export function hasPitchContourRuntime(): boolean {
  return fs.existsSync(LOCAL_TTS_PYTHON) && fs.existsSync(PITCH_SCRIPT);
}

/**
 * Applies smooth time-varying sentence-level pitch & intonation contour
 * (question rising tail, surprise peak, sadness falling cadence, suspense low glide,
 * fear micro-instability) with spectral-tilt formant compensation.
 * Falls back cleanly to the input WAV if the local Python helper is unavailable.
 */
export async function applyDynamicPitchContour(
  inputWavPath: string,
  outputWavPath: string,
  perf: SentencePerformance,
): Promise<boolean> {
  if (perf.rawBypass) return false;
  const needsScript =
    Math.abs(perf.pitchTargetSt) >= 0.08 ||
    perf.pitchSpanSt >= 0.15 ||
    Math.abs(perf.formantShiftPct) >= 0.3 ||
    perf.vocalTension > 0.35 ||
    perf.trimSilence;
  if (!needsScript || !hasPitchContourRuntime()) return false;

  try {
    const args = [
      PITCH_SCRIPT,
      "--input",
      inputWavPath,
      "--output",
      outputWavPath,
      "--pitch",
      perf.pitchTargetSt.toFixed(2),
      "--contour",
      perf.pitchContour,
      "--span",
      perf.pitchSpanSt.toFixed(2),
      "--formant-shift",
      perf.formantShiftPct.toFixed(2),
      "--tension",
      perf.vocalTension.toFixed(2),
    ];
    if (perf.trimSilence) args.push("--trim-silence");

    await execFileAsync(LOCAL_TTS_PYTHON, args, { timeout: 20_000 });
    return fs.existsSync(outputWavPath) && fs.statSync(outputWavPath).size > 44;
  } catch (err) {
    console.warn("[voice-dsp] Pitch contour script failed, falling back to ffmpeg:", err);
    return false;
  }
}

/**
 * Builds the studio-grade ffmpeg audio processing chain for a single sentence:
 * - Formant-compensated pitch shift (ONLY when Python contour script wasn't already applied)
 * - De-essing (tames harsh s/sh sibilance)
 * - Warmth, bass, presence, treble & resonance EQ
 * - High-pass / low-pass shaping (intimate/dark/whisper tone)
 * - Subtle fear vibrato
 * - Gentle dynamic compression
 * - Subtle room early reflections (reverb)
 * - Volume scaling & transparent peak limiter (zero clipping)
 * - Subtle stereo positioning (Narrator centered; cast spread softly left/right)
 * - Click-free edge fade
 */
export function buildStudioFfmpegFilters(
  perf: SentencePerformance,
  opts: {
    sampleRate: number;
    pitchAlreadyApplied: boolean;
    useStereo: boolean;
  },
): { filters: string[]; panFilter: string | null; breathNoiseAmp: number } {
  if (perf.rawBypass) {
    return {
      filters: ["afade=t=in:st=0:d=0.01"],
      panFilter: opts.useStereo ? "pan=stereo|c0=0.707*c0|c1=0.707*c0" : null,
      breathNoiseAmp: 0,
    };
  }

  const filters: string[] = [];

  // 1) Fallback ffmpeg pitch shift if Python dynamic contour wasn't used.
  if (!opts.pitchAlreadyApplied && Math.abs(perf.pitchTargetSt) >= 0.08) {
    const factor = Math.pow(2, perf.pitchTargetSt / 12);
    const invTempo = Math.min(2.0, Math.max(0.5, 1 / factor));
    const shiftedRate = Math.round(opts.sampleRate * factor);
    filters.push(
      `asetrate=${shiftedRate}`,
      `aresample=${opts.sampleRate}`,
      `atempo=${invTempo.toFixed(4)}`,
    );
  }

  // 2) Subtle whisper high-pass & warmth/darkness low-pass shaping.
  const isWhisper = perf.emotion === "whisper";
  if (isWhisper) {
    const hp = Math.round(280 + 140 * perf.breathiness);
    filters.push(`highpass=f=${hp}`, "lowpass=f=5400");
  } else if (perf.emotion === "sad") {
    filters.push("lowpass=f=4800");
  } else if (perf.emotion === "suspense") {
    filters.push("lowpass=f=5000");
  } else if (perf.emotion === "tender") {
    filters.push("lowpass=f=6000");
  } else {
    filters.push("highpass=f=70");
  }

  // 3) Subtle vocal-tract resonance & warmth EQ (plus independent resonance control).
  const combinedBass = Math.max(-6, Math.min(6, perf.bassDb + perf.warmthDb * 0.5));
  if (Math.abs(combinedBass) >= 0.25) {
    filters.push(`bass=g=${combinedBass.toFixed(2)}:f=${Math.round(perf.resonanceHz)}`);
  }
  if (Math.abs(perf.resonanceGainDb) >= 0.25) {
    filters.push(
      `equalizer=f=${Math.round(perf.resonanceHz * 1.15)}:width_type=o:width=1.2:g=${perf.resonanceGainDb.toFixed(2)}`,
    );
  }
  if (Math.abs(perf.presenceDb) >= 0.25) {
    filters.push(
      `equalizer=f=2400:width_type=o:width=1.4:g=${perf.presenceDb.toFixed(2)}`,
    );
  }
  const combinedTreble = Math.max(-6, Math.min(6, perf.trebleDb + perf.warmthDb * -0.15));
  if (Math.abs(combinedTreble) >= 0.25) {
    filters.push(`treble=g=${combinedTreble.toFixed(2)}:f=4200`);
  }

  // 4) Gentle de-esser to tame harsh sibilance on bright/whispered voices.
  if (perf.deessIntensity >= 0.15) {
    const i = Math.min(0.65, perf.deessIntensity).toFixed(2);
    filters.push(`deesser=i=${i}:m=0.45:f=0.5`);
  }

  // 5) Subtle pitch vibrato for genuine intense fear (never robotic).
  if (perf.vibratoHz > 0 && perf.vibratoDepth > 0.03) {
    filters.push(`vibrato=f=${perf.vibratoHz.toFixed(1)}:d=${Math.min(0.28, perf.vibratoDepth).toFixed(3)}`);
  }

  // 6) Smooth broadcast compression for consistent audiobook loudness.
  // Keep whisper makeup at 0 dB so hushed dialogue stays genuinely intimate relative to shouts.
  if (perf.compressionRatio >= 1.25) {
    const makeupDb = perf.emotion === "whisper" ? 0 : 4.5;
    filters.push(
      `acompressor=threshold=-22dB:ratio=${perf.compressionRatio.toFixed(2)}:attack=12:release=140:makeup=${makeupDb}dB`,
    );
  }

  // 7) Subtle early-reflection room reverb (scene-aware size so dialogue stays crystal clear).
  if (perf.reverbMix >= 0.04) {
    const wet = Math.min(0.24, perf.reverbMix * 0.65);
    const delayA =
      perf.scenePreset === "cinematic_large"
        ? 58
        : perf.scenePreset === "horror_dark" || perf.emotion === "suspense" || perf.emotion === "fear"
          ? 44
          : perf.scenePreset === "intimate" || perf.scenePreset === "bedroom_quiet"
            ? 20
            : 28;
    const delayB = delayA + (perf.scenePreset === "cinematic_large" ? 48 : 31);
    filters.push(
      `aecho=0.88:0.86:${delayA}|${delayB}:${wet.toFixed(2)}|${(wet * 0.55).toFixed(2)}`,
    );
  }

  // 8) Target emotion volume + transparent peak limiter.
  if (Math.abs(perf.volumeDb) >= 0.15) {
    filters.push(`volume=${perf.volumeDb.toFixed(2)}dB`);
  }
  filters.push("alimiter=limit=0.94");

  // 9) Subtle stereo placement (equal-power pan law so center loudness stays even).
  // Returned separately so it can run AFTER mono breath-noise mixing.
  let panFilter: string | null = null;
  if (opts.useStereo) {
    const angle = ((perf.stereoPan + 1) * Math.PI) / 4; // -1..1 -> 0..pi/2
    const left = Math.cos(angle).toFixed(3);
    const right = Math.sin(angle).toFixed(3);
    panFilter = `pan=stereo|c0=${left}*c0|c1=${right}*c0`;
  }

  // 10) Click-free micro fade-in.
  filters.push("afade=t=in:st=0:d=0.012");

  // Compute subtle breathy pink-noise layer for whisper / intimate airy delivery.
  const breathNoiseAmp =
    perf.breathiness >= 0.22
      ? Number(Math.min(0.018, (perf.breathiness - 0.12) * 0.032).toFixed(4))
      : 0;

  return { filters, panFilter, breathNoiseAmp };
}
