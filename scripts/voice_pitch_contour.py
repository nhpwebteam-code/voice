"""Smooth dynamic sentence-level pitch & intonation processor for Narria.

Applies:
  1. Time-varying pitch contour (rising questions, falling sadness, sudden surprise peak,
     controlled low suspense, subtle unstable fear tremolo).
  2. Lightweight formant-tilt preservation using first-order spectral compensation so
     shifted male/female characters retain their natural identity without chipmunk/giant distortion.
  3. Zero-click raised-cosine edge protection.

Uses only numpy + scipy + soundfile (already installed in .venv-local-tts).
"""

from __future__ import annotations

import argparse
import numpy as np
import soundfile as sf
from scipy import signal


def build_pitch_curve(length: int, base_st: float, contour: str, span_st: float) -> np.ndarray:
    t = np.linspace(0.0, 1.0, max(1, length), dtype=np.float32)
    curve = np.full(length, base_st, dtype=np.float32)

    if span_st <= 0.05 or contour == "neutral":
        return curve

    if contour == "rising":
        # Natural conversational lift across the closing phrase of a question.
        tail = np.clip((t - 0.48) / 0.42, 0.0, 1.0)
        curve += span_st * (tail ** 1.25)
    elif contour == "falling":
        # Gentle downward sadness/seriousness cadence.
        curve += 0.25 * span_st * (1.0 - t) - 0.75 * span_st * (t ** 1.3)
    elif contour == "gentle-fall":
        curve += 0.15 * span_st * (1.0 - t) - 0.5 * span_st * (t ** 1.5)
    elif contour == "flat-low":
        # Controlled dark suspense glide with subtle settling tail.
        curve -= 0.28 * span_st * (t ** 1.1)
    elif contour == "arch":
        # Expressive middle peak for happy/excited/angry emphasis.
        curve += span_st * 0.75 * np.sin(np.pi * t)
    elif contour == "sudden-rise":
        # Crisp startled rise on first half + held heightened pitch.
        rise = np.clip((t - 0.05) / 0.3, 0.0, 1.0)
        curve += span_st * (0.85 * np.sin(rise * np.pi * 0.5)) * (1.0 - 0.2 * t)
    elif contour == "unstable":
        # Fearful micro-instability (controlled, never cartoonish wobble).
        wobble = (
            0.55 * np.sin(2.0 * np.pi * 3.8 * t)
            + 0.3 * np.sin(2.0 * np.pi * 6.4 * t + 0.7)
            + 0.15 * np.sin(2.0 * np.pi * 1.9 * t)
        )
        curve += 0.45 * span_st * wobble
    elif contour == "sarcastic":
        # Dry wry mock-rise-fall wave peaking late on stressed word.
        curve += 0.55 * span_st * np.sin(2.0 * np.pi * t - 0.5) - 0.35 * span_st * (t ** 2)
    elif contour == "breakdown":
        # Fragile hesitant downward drift with delicate crack tremor near end.
        crack = 0.22 * span_st * np.sin(2.0 * np.pi * 5.2 * t) * (t ** 1.2)
        curve += 0.2 * span_st * (1.0 - t) - 0.85 * span_st * (t ** 1.15) + crack

    # Smooth edges to keep attack/release rock solid.
    return np.clip(curve, -7.0, 7.0)


def phase_preserve_pitch_shift(audio: np.ndarray, sr: int, st_curve: np.ndarray) -> np.ndarray:
    """Smooth time-varying phase-vocoder pitch shifter preserving exact duration.

    Avoids modulo-wrap clicks inside frames by shifting instantaneous frequency
    bins in STFT space with continuous phase accumulation, then lightly
    smoothing and normalizing back to the original energy envelope.
    """
    n = len(audio)
    if n < 512:
        return audio

    n_fft = 1024  # ~42 ms at 24 kHz
    hop = n_fft // 4  # 75% overlap
    window = np.hanning(n_fft).astype(np.float32)

    # Pad cleanly at both ends for artifact-free edges.
    pad = n_fft // 2
    padded = np.pad(audio.astype(np.float32), (pad, pad + hop), mode="reflect")
    num_frames = 1 + (len(padded) - n_fft) // hop
    freqs = np.arange(n_fft // 2 + 1, dtype=np.float32)
    omega = (2.0 * np.pi * hop / n_fft) * freqs

    out_len = (num_frames - 1) * hop + n_fft
    out = np.zeros(out_len, dtype=np.float32)
    norm = np.zeros(out_len, dtype=np.float32)

    prev_phase = np.zeros(n_fft // 2 + 1, dtype=np.float32)
    synth_phase = np.zeros(n_fft // 2 + 1, dtype=np.float32)

    for fi in range(num_frames):
        pos = fi * hop
        frame = padded[pos : pos + n_fft] * window
        spec = np.fft.rfft(frame)
        mag = np.abs(spec).astype(np.float32)
        phase = np.angle(spec).astype(np.float32)

        # Estimate instantaneous frequency deviation per bin.
        delta = phase - prev_phase - omega
        delta -= 2.0 * np.pi * np.round(delta / (2.0 * np.pi))
        inst_freq = omega + delta
        prev_phase = phase

        # Sample target pitch ratio at the center of this frame in original audio coordinates.
        orig_center = int(np.clip(pos + n_fft // 2 - pad, 0, n - 1))
        semitones = float(st_curve[orig_center])
        ratio = float(2.0 ** (semitones / 12.0))

        # Resample magnitude & instantaneous frequency along frequency axis (linear interp).
        if abs(ratio - 1.0) > 0.004:
            src_bins = freqs / ratio
            valid = src_bins <= (n_fft // 2)
            shifted_mag = np.zeros_like(mag)
            shifted_inst = np.zeros_like(inst_freq)
            shifted_mag[valid] = np.interp(src_bins[valid], freqs, mag)
            shifted_inst[valid] = np.interp(src_bins[valid], freqs, inst_freq) * ratio
        else:
            shifted_mag = mag
            shifted_inst = inst_freq

        if fi == 0:
            synth_phase = phase.copy()
        else:
            synth_phase += shifted_inst

        synth_spec = shifted_mag * np.exp(1j * synth_phase)
        synth_frame = np.fft.irfft(synth_spec, n=n_fft).astype(np.float32) * window
        out[pos : pos + n_fft] += synth_frame
        norm[pos : pos + n_fft] += window * window

    valid_n = norm > 1e-4
    result_full = np.zeros(out_len, dtype=np.float32)
    result_full[valid_n] = out[valid_n] / norm[valid_n]
    result = result_full[pad : pad + n]

    # Match original RMS gently so pitch shifting doesn't alter perceived loudness.
    orig_rms = float(np.sqrt(np.mean(audio * audio) + 1e-9))
    new_rms = float(np.sqrt(np.mean(result * result) + 1e-9))
    if new_rms > 1e-5 and orig_rms > 1e-5:
        gain = float(np.clip(orig_rms / new_rms, 0.75, 1.35))
        result *= gain

    return result


def apply_spectral_tilt_compensation(audio: np.ndarray, sr: int, mean_st: float) -> np.ndarray:
    """Subtle first-order tilt EQ to preserve vocal-tract warmth when shifting pitch."""
    if abs(mean_st) < 0.25:
        return audio
    # Shifting pitch UP thins low-mids -> gently restore warmth; DOWN muddies highs -> gently clarify.
    alpha = float(np.clip(-mean_st * 0.025, -0.14, 0.14))
    if alpha > 0:
        # Gentle warmth shelf boost (low-pass blend).
        b, a = signal.butter(1, 550.0 / (sr * 0.5), btype="low")
        low = signal.lfilter(b, a, audio).astype(np.float32)
        return np.clip(audio + low * alpha * 1.4, -0.99, 0.99)
    # Gentle clarity lift when shifted downward.
    b, a = signal.butter(1, 2200.0 / (sr * 0.5), btype="high")
    high = signal.lfilter(b, a, audio).astype(np.float32)
    return np.clip(audio + high * (-alpha) * 1.1, -0.99, 0.99)


def apply_formant_warp(audio: np.ndarray, sr: int, formant_pct: float) -> np.ndarray:
    """Gentle spectral-envelope formant warp shifting vocal-tract resonance
    independently of fundamental frequency (pitch stays locked).
    """
    if abs(formant_pct) < 0.3 or len(audio) < 512:
        return audio

    scale = float(np.clip(1.0 + formant_pct / 100.0, 0.86, 1.15))
    n = len(audio)
    n_fft = 1024
    hop = n_fft // 4
    window = np.hanning(n_fft).astype(np.float32)
    pad = n_fft // 2
    padded = np.pad(audio.astype(np.float32), (pad, pad + hop), mode="reflect")
    num_frames = 1 + (len(padded) - n_fft) // hop
    freqs = np.arange(n_fft // 2 + 1, dtype=np.float32)
    src_bins = np.clip(freqs / scale, 0.0, float(n_fft // 2))

    # Smooth kernel approximates spectral envelope (preserves pitch harmonics!).
    env_kernel = np.hanning(25).astype(np.float32)
    env_kernel /= np.sum(env_kernel)

    out_len = (num_frames - 1) * hop + n_fft
    out = np.zeros(out_len, dtype=np.float32)
    norm = np.zeros(out_len, dtype=np.float32)

    for fi in range(num_frames):
        pos = fi * hop
        frame = padded[pos : pos + n_fft] * window
        spec = np.fft.rfft(frame)
        mag = np.abs(spec).astype(np.float32)
        phase = np.angle(spec).astype(np.float32)

        env = np.convolve(mag, env_kernel, mode="same") + 1e-6
        warped_env = np.interp(src_bins, freqs, env).astype(np.float32)
        # Keep mild blend ratio (0.8) so it stays human and organic.
        ratio = np.clip((warped_env / env) ** 0.8, 0.45, 2.2)
        new_spec = (mag * ratio) * np.exp(1j * phase)
        synth = np.fft.irfft(new_spec, n=n_fft).astype(np.float32) * window
        out[pos : pos + n_fft] += synth
        norm[pos : pos + n_fft] += window * window

    valid = norm > 1e-4
    full = np.zeros(out_len, dtype=np.float32)
    full[valid] = out[valid] / norm[valid]
    return full[pad : pad + n]


def apply_vocal_tension(audio: np.ndarray, sr: int, tension: float) -> np.ndarray:
    """Adds subtle upper-mid odd-harmonic vocal tension/effort (for shouting,
    anger, or strained fear) without harsh clipping or fuzz."""
    if tension <= 0.35 or len(audio) < 128:
        return audio
    amt = float(np.clip((tension - 0.35) / 0.65, 0.0, 1.0)) * 0.42
    b, a = signal.butter(2, [900.0 / (sr * 0.5), 3600.0 / (sr * 0.5)], btype="band")
    mid = signal.lfilter(b, a, audio).astype(np.float32)
    drive = 1.0 + amt * 2.8
    sat = np.tanh(mid * drive) / max(1.0, drive * 0.72)
    blended = audio + (sat - mid) * (amt * 0.75)
    return np.clip(blended, -0.98, 0.98)


def trim_dead_air(audio: np.ndarray, sr: int, head_ms: float = 25.0, tail_ms: float = 60.0) -> np.ndarray:
    """Trims excess leading/trailing silence while protecting soft breath attacks."""
    if len(audio) < int(0.15 * sr):
        return audio
    rms_all = float(np.sqrt(np.mean(audio * audio) + 1e-9))
    thresh = max(0.004, rms_all * 0.06)
    abs_x = np.abs(audio)
    above = np.where(abs_x >= thresh)[0]
    if len(above) == 0:
        return audio
    start = max(0, int(above[0]) - int(head_ms * sr / 1000.0))
    end = min(len(audio), int(above[-1]) + int(tail_ms * sr / 1000.0))
    if end - start < int(0.1 * sr):
        return audio
    return audio[start:end]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--pitch", type=float, default=0.0)
    parser.add_argument("--contour", type=str, default="neutral")
    parser.add_argument("--span", type=float, default=0.0)
    parser.add_argument("--formant-shift", type=float, default=0.0)
    parser.add_argument("--tension", type=float, default=0.0)
    parser.add_argument("--trim-silence", action="store_true")
    args = parser.parse_args()

    audio, sr = sf.read(args.input, dtype="float32")
    if audio.ndim > 1:
        audio = np.mean(audio, axis=1)

    if args.trim_silence:
        audio = trim_dead_air(audio, sr)

    needs_pitch = abs(args.pitch) >= 0.08 or args.span >= 0.12
    needs_formant = abs(args.formant_shift) >= 0.3
    needs_tension = args.tension > 0.35

    if len(audio) < 128 or (not needs_pitch and not needs_formant and not needs_tension):
        sf.write(args.output, np.clip(audio, -0.98, 0.98), sr, subtype="PCM_16")
        return

    processed = audio
    if needs_pitch:
        curve = build_pitch_curve(len(processed), args.pitch, args.contour, args.span)
        processed = phase_preserve_pitch_shift(processed, sr, curve)
        processed = apply_spectral_tilt_compensation(processed, sr, float(np.mean(curve)))

    if needs_formant:
        processed = apply_formant_warp(processed, sr, args.formant_shift)

    if needs_tension:
        processed = apply_vocal_tension(processed, sr, args.tension)

    # Soft click-free edge fades (8ms in, 12ms out).
    fade_in = min(int(0.008 * sr), len(processed) // 6)
    fade_out = min(int(0.012 * sr), len(processed) // 6)
    if fade_in > 0:
        processed[:fade_in] *= np.linspace(0.0, 1.0, fade_in, dtype=np.float32)
    if fade_out > 0:
        processed[-fade_out:] *= np.linspace(1.0, 0.0, fade_out, dtype=np.float32)

    sf.write(args.output, np.clip(processed, -0.98, 0.98), sr, subtype="PCM_16")


if __name__ == "__main__":
    main()
