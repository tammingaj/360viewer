import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveSound, SoundManager, type SoundManagerOptions } from '../src/SoundManager';

let playImpl: () => Promise<void>;
let playSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  playImpl = () => Promise.resolve();
  // jsdom doesn't implement media playback.
  playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', { value: false, configurable: true });
    return playImpl();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', { value: true, configurable: true });
  });
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function manager(options: Partial<SoundManagerOptions> = {}): SoundManager {
  return new SoundManager(document, {
    enabled: true,
    volume: 1,
    fadeDuration: 300,
    crossOrigin: 'anonymous',
    onBlocked: () => {},
    onError: () => {},
    ...options,
  });
}

const sound = (src: string, volume = 1) => ({ src, volume, loop: true });

describe('resolveSound', () => {
  it('fills in defaults and accepts a string', () => {
    expect(resolveSound('a.mp3')).toEqual({ src: 'a.mp3', volume: 1, loop: true });
    expect(resolveSound({ src: 'a.mp3', volume: 0.4, loop: false })).toEqual({ src: 'a.mp3', volume: 0.4, loop: false });
    expect(resolveSound({ src: 'a.mp3', volume: 3 })?.volume).toBe(1);
    expect(resolveSound(undefined)).toBeNull();
  });
});

describe('SoundManager', () => {
  it('plays the scene sound and fades it in to scene volume × master volume', () => {
    const m = manager({ volume: 0.5 });
    m.play(sound('/a.mp3', 0.6));
    const audio = m.currentAudio!;
    expect(audio.src).toContain('/a.mp3');
    expect(audio.loop).toBe(true);
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(audio.volume).toBe(0);
    vi.advanceTimersByTime(400);
    expect(audio.volume).toBeCloseTo(0.3);
    m.setVolume(1);
    expect(audio.volume).toBeCloseTo(0.6);
  });

  it('fades out and stops the previous sound when the next scene has none', () => {
    const m = manager();
    m.play(sound('/a.mp3'));
    const audio = m.currentAudio!;
    vi.advanceTimersByTime(400);
    m.play(null);
    expect(m.currentAudio).toBeNull();
    expect(audio.paused).toBe(false);
    vi.advanceTimersByTime(400);
    expect(audio.paused).toBe(true);
    expect(audio.volume).toBe(0);
  });

  it('keeps playing when the next scene uses the same sound', () => {
    const m = manager();
    m.play(sound('/a.mp3', 1));
    const audio = m.currentAudio!;
    vi.advanceTimersByTime(400);
    m.play(sound('/a.mp3', 0.2));
    expect(m.currentAudio).toBe(audio);
    expect(playSpy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(400);
    expect(audio.volume).toBeCloseTo(0.2);
  });

  it('cross-fades to a different sound', () => {
    const m = manager();
    m.play(sound('/a.mp3'));
    const a = m.currentAudio!;
    m.play(sound('/b.mp3'));
    const b = m.currentAudio!;
    expect(b).not.toBe(a);
    vi.advanceTimersByTime(400);
    expect(a.paused).toBe(true);
    expect(b.paused).toBe(false);
  });

  it('never plays while disabled, and resumes the scene sound when enabled', () => {
    const m = manager({ enabled: false });
    m.play(sound('/a.mp3'));
    expect(m.currentAudio).toBeNull();
    expect(playSpy).not.toHaveBeenCalled();

    m.setEnabled(true);
    const audio = m.currentAudio!;
    expect(audio.src).toContain('/a.mp3');
    expect(playSpy).toHaveBeenCalledTimes(1);

    m.setEnabled(false);
    expect(m.currentAudio).toBeNull();
    vi.advanceTimersByTime(400);
    expect(audio.paused).toBe(true);
  });

  it('reports blocked autoplay and retries on the next user gesture', async () => {
    const onBlocked = vi.fn();
    playImpl = () => Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
    const m = manager({ onBlocked });
    m.play(sound('/a.mp3'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onBlocked).toHaveBeenCalledTimes(1);

    playImpl = () => Promise.resolve();
    document.dispatchEvent(new Event('pointerdown'));
    expect(playSpy).toHaveBeenCalledTimes(2);
    // Listeners are removed after the unlock.
    document.dispatchEvent(new Event('pointerdown'));
    expect(playSpy).toHaveBeenCalledTimes(2);
    m.destroy();
  });

  it('pauses everything on destroy', () => {
    const m = manager();
    m.play(sound('/a.mp3'));
    const audio = m.currentAudio!;
    m.destroy();
    expect(audio.paused).toBe(true);
    m.play(sound('/b.mp3'));
    expect(m.currentAudio).toBeNull();
  });
});
