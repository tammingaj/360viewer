import { clamp } from './math';
import type { SceneSound } from './types';

/** A scene sound with all defaults filled in. */
export interface ResolvedSound {
  src: string;
  volume: number;
  loop: boolean;
}

export interface SoundManagerOptions {
  enabled: boolean;
  volume: number;
  fadeDuration: number;
  crossOrigin: '' | 'anonymous' | 'use-credentials' | null;
  /** Playback was blocked by the browser's autoplay policy. */
  onBlocked: () => void;
  /** An audio file failed to load or decode. */
  onError: (error: unknown, src: string) => void;
}

interface Track {
  src: string;
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode | null;
  gain: GainNode | null;
  /** Current level (0 – 1, relative to the master volume) for the no-Web-Audio fallback. */
  level: number;
  /** The scene's relative volume. */
  target: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** Events that count as a user gesture for the autoplay policy. */
const UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'] as const;

/** @internal exported for tests */
export function resolveSound(sound: string | SceneSound | undefined): ResolvedSound | null {
  if (!sound) return null;
  const s = typeof sound === 'string' ? { src: sound } : sound;
  if (!s.src) return null;
  return { src: s.src, volume: clamp(s.volume ?? 1, 0, 1), loop: s.loop ?? true };
}

type AudioContextCtor = typeof AudioContext;

/**
 * Plays one ambient sound at a time and cross-fades between them.
 *
 * Volume goes through Web Audio gain nodes when available, because iOS Safari
 * ignores `HTMLMediaElement.volume`. Without Web Audio, `audio.volume` is used.
 */
export class SoundManager {
  private doc: Document;
  private opts: SoundManagerOptions;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private current: Track | null = null;
  private retiring = new Set<Track>();
  private wanted: ResolvedSound | null = null;
  private unlockArmed = false;
  private destroyed = false;

  constructor(doc: Document, options: SoundManagerOptions) {
    this.doc = doc;
    this.opts = { ...options, volume: clamp(options.volume, 0, 1) };
    doc.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  /** Switch to a scene's sound (or to silence with `null`). */
  play(sound: ResolvedSound | null): void {
    if (this.destroyed) return;
    this.wanted = sound;
    this.sync();
  }

  setEnabled(enabled: boolean): void {
    if (this.opts.enabled === enabled) return;
    this.opts.enabled = enabled;
    this.sync();
  }

  isEnabled(): boolean {
    return this.opts.enabled;
  }

  setVolume(volume: number): void {
    this.opts.volume = clamp(volume, 0, 1);
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.opts.volume, this.ctx.currentTime, 0.02);
    } else {
      for (const t of this.tracks()) this.applyLevel(t, t.level);
    }
  }

  getVolume(): number {
    return this.opts.volume;
  }

  setFadeDuration(ms: number): void {
    this.opts.fadeDuration = Math.max(0, ms);
  }

  /** The audio element of the sound that is playing (for tests and debugging). */
  get currentAudio(): HTMLAudioElement | null {
    return this.current?.audio ?? null;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.doc.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.disarmUnlock();
    for (const t of this.tracks()) this.release(t);
    this.current = null;
    this.retiring.clear();
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.master = null;
  }

  // ---------------------------------------------------------------- internals

  private tracks(): Track[] {
    return [...(this.current ? [this.current] : []), ...this.retiring];
  }

  /** Bring playback in line with `wanted` and `enabled`. */
  private sync(): void {
    const want = this.opts.enabled ? this.wanted : null;
    const cur = this.current;
    if (cur && want && cur.src === want.src) {
      // Same soundscape in the next scene: keep playing, only adjust the level.
      cur.target = want.volume;
      cur.audio.loop = want.loop;
      if (cur.audio.paused && !this.doc.hidden) this.tryPlay(cur);
      this.ramp(cur, want.volume, this.opts.fadeDuration);
      return;
    }
    if (cur) this.retire(cur);
    this.current = null;
    if (!want) return;

    const track = this.createTrack(want);
    this.current = track;
    if (!this.doc.hidden) this.tryPlay(track);
    this.ramp(track, want.volume, this.opts.fadeDuration);
  }

  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const view = this.doc.defaultView as
      | { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
      | null;
    const Ctor = view?.AudioContext ?? view?.webkitAudioContext;
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.opts.volume;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      return ctx;
    } catch {
      this.ctx = null;
      this.master = null;
    }
    return this.ctx;
  }

  private createTrack(sound: ResolvedSound): Track {
    const audio = this.doc.createElement('audio');
    if (this.opts.crossOrigin !== null) audio.crossOrigin = this.opts.crossOrigin;
    audio.preload = 'auto';
    audio.loop = sound.loop;
    const track: Track = {
      src: sound.src,
      audio,
      source: null,
      gain: null,
      level: 0,
      target: sound.volume,
      timer: undefined,
    };
    audio.addEventListener('error', () => {
      if (this.current === track) this.opts.onError(audio.error, sound.src);
    });

    const ctx = this.context();
    if (ctx && this.master) {
      try {
        track.source = ctx.createMediaElementSource(audio);
        track.gain = ctx.createGain();
        track.gain.gain.value = 0;
        track.source.connect(track.gain).connect(this.master);
      } catch {
        track.source = null;
        track.gain = null;
      }
    }
    this.applyLevel(track, 0);
    audio.src = sound.src;
    return track;
  }

  private tryPlay(track: Track): void {
    const ctx = this.ctx;
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    let result: Promise<void> | undefined;
    try {
      result = track.audio.play();
    } catch (err) {
      this.onPlayError(track, err);
      return;
    }
    Promise.resolve(result).then(
      async () => {
        if (!ctx || track !== this.current) return;
        if (ctx.state !== 'running') {
          await Promise.race([ctx.resume().catch(() => {}), delay(200)]);
        }
        if ((ctx.state as string) !== 'running' && track === this.current) this.setBlocked();
      },
      (err) => this.onPlayError(track, err),
    );
  }

  private onPlayError(track: Track, err: unknown): void {
    if (track !== this.current || this.destroyed) return;
    // NotAllowedError: autoplay policy. AbortError: interrupted by pause(); load
    // errors arrive through the element's 'error' event.
    if ((err as { name?: string } | null)?.name === 'NotAllowedError') this.setBlocked();
  }

  private setBlocked(): void {
    if (this.unlockArmed || this.destroyed) return;
    this.unlockArmed = true;
    for (const type of UNLOCK_EVENTS) this.doc.addEventListener(type, this.unlock, true);
    this.opts.onBlocked();
  }

  private disarmUnlock(): void {
    if (!this.unlockArmed) return;
    this.unlockArmed = false;
    for (const type of UNLOCK_EVENTS) this.doc.removeEventListener(type, this.unlock, true);
  }

  /** Runs inside a user gesture: resume the context and retry playback. */
  private unlock = (): void => {
    this.disarmUnlock();
    this.ctx?.resume().catch(() => {});
    const cur = this.current;
    if (cur && !this.doc.hidden) this.tryPlay(cur);
  };

  private onVisibilityChange = (): void => {
    const cur = this.current;
    if (!cur) return;
    if (this.doc.hidden) cur.audio.pause();
    else this.tryPlay(cur);
  };

  /** Fade out, then stop and release a track. */
  private retire(track: Track): void {
    this.retiring.add(track);
    this.ramp(track, 0, this.opts.fadeDuration, () => {
      this.retiring.delete(track);
      this.release(track);
    });
  }

  private release(track: Track): void {
    clearTimeout(track.timer);
    track.audio.pause();
    track.audio.removeAttribute('src');
    try {
      track.audio.load();
    } catch {
      /* jsdom */
    }
    track.source?.disconnect();
    track.gain?.disconnect();
  }

  private applyLevel(track: Track, level: number): void {
    track.level = level;
    if (track.gain) track.gain.gain.value = level;
    else track.audio.volume = clamp(level * this.opts.volume, 0, 1);
  }

  /** Move a track's level to `to` over `ms`, then call `done`. */
  private ramp(track: Track, to: number, ms: number, done?: () => void): void {
    clearTimeout(track.timer);
    track.timer = undefined;
    const ctx = this.ctx;
    if (track.gain && ctx) {
      const g = track.gain.gain;
      const t = ctx.currentTime;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      if (ms > 0) g.linearRampToValueAtTime(to, t + ms / 1000);
      else g.setValueAtTime(to, t);
      track.level = to;
      if (done) track.timer = setTimeout(done, ms);
      return;
    }
    if (ms <= 0) {
      this.applyLevel(track, to);
      done?.();
      return;
    }
    const from = track.level;
    const start = Date.now();
    const step = (): void => {
      const k = Math.min(1, (Date.now() - start) / ms);
      this.applyLevel(track, from + (to - from) * k);
      if (k < 1) track.timer = setTimeout(step, 30);
      else {
        track.timer = undefined;
        done?.();
      }
    };
    track.timer = setTimeout(step, 30);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
