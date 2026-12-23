"use client";

import {
  AMBIENCE_DUCK_FACTOR,
  AMBIENCE_FADE_SEC,
  DEFAULT_AMBIENCE_VOLUME,
} from "@/lib/ambience-config";

interface ActiveNode {
  trackId: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * Web Audio API background ambience engine:
 * - Seamless looping under narration
 * - ~2s smooth fade in/out when scenes change
 * - ~50% ducking while a line is actively spoken
 * - Starts only after a user gesture (respects browser & mobile autoplay rules)
 * - Fails silently if a file is missing or cannot decode
 */
export class AmbiencePlayer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private active: ActiveNode | null = null;
  private currentTrackId: string | null = null;
  private baseVolume = DEFAULT_AMBIENCE_VOLUME;
  private isSpeaking = false;
  private isPaused = true;
  private loadGeneration = 0;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;
      this.masterGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private getTargetGain(): number {
    if (this.isPaused) return 0;
    return this.baseVolume * (this.isSpeaking ? AMBIENCE_DUCK_FACTOR : 1);
  }

  private rampMasterGain(target: number, durationSec: number): void {
    const ctx = this.ctx;
    const gain = this.masterGain;
    if (!ctx || !gain) return;
    const now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(Math.max(0, target), now + durationSec);
  }

  private async loadBuffer(filePath: string): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(filePath);
    if (cached) return cached;
    const ctx = this.ensureContext();
    if (!ctx) return null;
    try {
      const resp = await fetch(filePath);
      if (!resp.ok) return null;
      const arr = await resp.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      this.bufferCache.set(filePath, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  async playTrack(trackId: string | null, filePath: string | null): Promise<void> {
    if (!trackId || !filePath) {
      this.fadeOutAndStop(AMBIENCE_FADE_SEC);
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    // Must be called from a user-triggered playback action to satisfy mobile autoplay.
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }

    this.isPaused = false;

    if (this.currentTrackId === trackId && this.active) {
      this.rampMasterGain(this.getTargetGain(), 0.4);
      return;
    }

    const gen = ++this.loadGeneration;
    const buffer = await this.loadBuffer(filePath);
    if (gen !== this.loadGeneration || this.isPaused) return;
    if (!buffer) {
      this.fadeOutAndStop(0.5);
      return;
    }

    const now = ctx.currentTime;

    // Fade out the previous track over ~2s.
    const prev = this.active;
    if (prev) {
      prev.gain.gain.cancelScheduledValues(now);
      prev.gain.gain.setValueAtTime(prev.gain.gain.value, now);
      prev.gain.gain.linearRampToValueAtTime(0, now + AMBIENCE_FADE_SEC);
      window.setTimeout(() => {
        try {
          prev.source.stop();
          prev.source.disconnect();
          prev.gain.disconnect();
        } catch {
          // Already stopped.
        }
      }, AMBIENCE_FADE_SEC * 1000 + 80);
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + AMBIENCE_FADE_SEC);

    source.connect(gain);
    gain.connect(this.masterGain);
    source.start(now);

    this.active = { trackId, source, gain };
    this.currentTrackId = trackId;
    this.rampMasterGain(this.getTargetGain(), AMBIENCE_FADE_SEC);
  }

  setVolume(volume: number): void {
    this.baseVolume = Math.max(0, Math.min(1, volume));
    if (!this.isPaused) {
      this.rampMasterGain(this.getTargetGain(), 0.2);
    }
  }

  setSpeaking(speaking: boolean): void {
    if (this.isSpeaking === speaking) return;
    this.isSpeaking = speaking;
    if (!this.isPaused) {
      // Gentle duck down (~250ms) when speech starts; calm lift (~500ms) on pause.
      this.rampMasterGain(this.getTargetGain(), speaking ? 0.25 : 0.5);
    }
  }

  pause(): void {
    this.isPaused = true;
    this.rampMasterGain(0, 0.35);
    if (this.ctx && this.ctx.state === "running") {
      window.setTimeout(() => {
        if (this.isPaused && this.ctx?.state === "running") {
          void this.ctx.suspend().catch(() => {});
        }
      }, 380);
    }
  }

  async resume(): Promise<void> {
    this.isPaused = false;
    if (!this.ctx) return;
    if (this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => {});
    }
    if (this.active) {
      this.rampMasterGain(this.getTargetGain(), 0.6);
    }
  }

  fadeOutAndStop(fadeSec: number = AMBIENCE_FADE_SEC): void {
    this.loadGeneration += 1;
    this.isPaused = true;
    this.currentTrackId = null;
    const prev = this.active;
    this.active = null;
    this.rampMasterGain(0, fadeSec);
    if (prev) {
      window.setTimeout(() => {
        try {
          prev.source.stop();
          prev.source.disconnect();
          prev.gain.disconnect();
        } catch {
          // Ignore already stopped.
        }
      }, fadeSec * 1000 + 100);
    }
  }

  dispose(): void {
    this.fadeOutAndStop(0.1);
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
