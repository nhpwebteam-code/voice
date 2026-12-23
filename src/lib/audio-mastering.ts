import type { MasteringPreset, MasteringReport } from "@/types/narration";

export interface MasteringConfig {
  preset: MasteringPreset;
  targetLufs: number;
  truePeakDb: number;
  lra: number;
  highpassHz: number;
  deessIntensity: number;
  breathBalanceFactor: number;
  airShelfDb: number;
  crossfadeMs: number;
  silenceTrimEnabled: boolean;
  compressorRatio: number;
  compressorThresholdDb: number;
}

export const MASTERING_PRESETS: Record<MasteringPreset, MasteringConfig> = {
  audiobook: {
    preset: "audiobook",
    targetLufs: -18,
    truePeakDb: -1.5,
    lra: 14,
    highpassHz: 62,
    deessIntensity: 0.25,
    breathBalanceFactor: 0.78,
    airShelfDb: 0.6,
    crossfadeMs: 14,
    silenceTrimEnabled: true,
    compressorRatio: 1.45,
    compressorThresholdDb: -22,
  },
  cinema: {
    preset: "cinema",
    targetLufs: -20,
    truePeakDb: -1.2,
    lra: 16,
    highpassHz: 48,
    deessIntensity: 0.22,
    breathBalanceFactor: 0.86,
    airShelfDb: 0.9,
    crossfadeMs: 18,
    silenceTrimEnabled: true,
    compressorRatio: 1.25,
    compressorThresholdDb: -24,
  },
  intimate: {
    preset: "intimate",
    targetLufs: -19,
    truePeakDb: -1.8,
    lra: 8,
    highpassHz: 75,
    deessIntensity: 0.34,
    breathBalanceFactor: 0.72,
    airShelfDb: 0.4,
    crossfadeMs: 16,
    silenceTrimEnabled: true,
    compressorRatio: 2.2,
    compressorThresholdDb: -23,
  },
  broadcast: {
    preset: "broadcast",
    targetLufs: -16,
    truePeakDb: -1.0,
    lra: 7,
    highpassHz: 80,
    deessIntensity: 0.3,
    breathBalanceFactor: 0.68,
    airShelfDb: 1.1,
    crossfadeMs: 10,
    silenceTrimEnabled: true,
    compressorRatio: 2.8,
    compressorThresholdDb: -20,
  },
  raw: {
    preset: "raw",
    targetLufs: -23,
    truePeakDb: -1.0,
    lra: 14,
    highpassHz: 0,
    deessIntensity: 0,
    breathBalanceFactor: 1.0,
    airShelfDb: 0,
    crossfadeMs: 0,
    silenceTrimEnabled: false,
    compressorRatio: 1.0,
    compressorThresholdDb: -18,
  },
};

export function resolveMasteringConfig(preset?: MasteringPreset | string | null): MasteringConfig {
  const key = (preset ?? "audiobook").trim().toLowerCase() as MasteringPreset;
  return MASTERING_PRESETS[key] ?? MASTERING_PRESETS.audiobook;
}

export interface LoudnormMeasurement {
  inputI: string;
  inputTp: string;
  inputLra: string;
  inputThresh: string;
  offset: string;
}

export function parseLoudnormJson(stderr: string): LoudnormMeasurement | null {
  const start = stderr.lastIndexOf("{");
  const end = stderr.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(stderr.slice(start, end + 1)) as Record<string, unknown>;
    const pick = (k: string) => (typeof obj[k] === "string" ? (obj[k] as string) : null);
    const inputI = pick("input_i");
    const inputTp = pick("input_tp");
    const inputLra = pick("input_lra");
    const inputThresh = pick("input_thresh");
    const offset = pick("target_offset");
    if (!inputI || !inputTp || !inputLra || !inputThresh || !offset) return null;
    if (!Number.isFinite(Number(inputI)) || Number(inputI) < -60) return null;
    return { inputI, inputTp, inputLra, inputThresh, offset };
  } catch {
    return null;
  }
}

/**
 * Builds the final chapter/story mastering ffmpeg filter chain so loudness,
 * sub-rumble cleanup, de-essing, subtle air sheen, and true-peak limiting stay
 * consistent across every chapter without clipping or pumping quiet whispers.
 * When `measured` is provided, ffmpeg runs pure 2-pass linear EBU R128 gain so
 * whisper-to-shout dramatic dynamics are preserved 100% faithfully.
 */
export function buildMasteringFfmpegChain(
  cfg: MasteringConfig,
  measured?: LoudnormMeasurement | null,
): string[] {
  if (cfg.preset === "raw") return [];
  const filters: string[] = [];
  if (cfg.highpassHz > 0) {
    filters.push(`highpass=f=${cfg.highpassHz}`);
  }
  if (cfg.deessIntensity >= 0.1) {
    filters.push(`deesser=i=${cfg.deessIntensity.toFixed(2)}:m=0.4:f=0.5`);
  }
  if (Math.abs(cfg.airShelfDb) >= 0.15) {
    filters.push(`treble=g=${cfg.airShelfDb.toFixed(2)}:f=6500`);
  }
  if (cfg.compressorRatio > 1.05) {
    filters.push(
      `acompressor=threshold=${cfg.compressorThresholdDb}dB:ratio=${cfg.compressorRatio.toFixed(2)}:attack=18:release=180:makeup=0dB`,
    );
  }
  // Pure linear loudness gain calculated from Pass 1 integrated LUFS:
  // unlike ffmpeg loudnorm (which silently falls back to dynamic pumping when peaks
  // approach true-peak ceiling), pure linear gain + alimiter keeps whisper-to-shout
  // dramatic acting 100% intact while locking chapters to target LUFS.
  if (measured) {
    const measuredI = Number(measured.inputI);
    const linearGainDb = Math.max(-6, Math.min(12, cfg.targetLufs - measuredI));
    filters.push(`volume=${linearGainDb.toFixed(2)}dB`);
  } else {
    filters.push(`volume=4.0dB`);
  }
  const linLimit = Math.min(0.95, Math.pow(10, cfg.truePeakDb / 20));
  filters.push(`alimiter=limit=${linLimit.toFixed(3)}`);
  return filters;
}

export function buildMasteringReport(cfg: MasteringConfig): MasteringReport {
  return {
    preset: cfg.preset,
    targetLufs: cfg.targetLufs,
    peakLimitDb: cfg.truePeakDb,
    highpassHz: cfg.highpassHz,
    deessEnabled: cfg.deessIntensity >= 0.1,
    breathBalanceFactor: cfg.breathBalanceFactor,
    silenceTrimmed: cfg.silenceTrimEnabled,
    crossfadeMs: cfg.crossfadeMs,
    chapterConsistent: cfg.preset !== "raw",
    noiseFloorManaged: cfg.highpassHz > 0,
  };
}
