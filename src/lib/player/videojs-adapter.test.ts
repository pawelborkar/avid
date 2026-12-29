import { describe, it, expect, vi } from 'vitest';
import type Player from 'video.js/dist/types/player';
import { VideoJsAdapter } from './videojs-adapter';

function createMockVideoJsPlayer() {
  const listeners = new Map<string, Array<() => void>>();
  let disposed = false;
  const wrapper = document.createElement('div');

  const player = {
    on: vi.fn((event: string, cb: () => void) => {
      const list = listeners.get(event) ?? [];
      list.push(cb);
      listeners.set(event, list);
    }),
    off: vi.fn((event: string, cb: () => void) => {
      const list = listeners.get(event);
      if (!list) return;
      listeners.set(event, list.filter((item) => item !== cb));
    }),
    src: vi.fn(),
    play: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
    reset: vi.fn(),
    dispose: vi.fn(() => {
      disposed = true;
    }),
    isDisposed: vi.fn(() => disposed),
    duration: vi.fn(() => 90),
    currentTime: vi.fn(() => 15),
    buffered: vi.fn(() => ({ length: 1, end: () => 45 })),
    volume: vi.fn(() => 0.8),
    muted: vi.fn(() => false),
    playbackRate: vi.fn(),
    el: vi.fn(() => wrapper),
    error: vi.fn(() => ({ message: 'Decode failed' }))
  };

  return {
    player: player as unknown as Player,
    mocks: player,
    wrapper,
    emit(event: string) {
      for (const cb of listeners.get(event) ?? []) {
        cb();
      }
    }
  };
}

describe('VideoJsAdapter', () => {
  it('mounts <video-js>, loads { src, type }, forwards events, and disposes cleanly', async () => {
    const callbacks = {
      onSnapshot: vi.fn(),
      onEnded: vi.fn(),
      onError: vi.fn()
    };
    const mock = createMockVideoJsPlayer();
    const factory = vi.fn(() => mock.player);

    const adapter = new VideoJsAdapter(callbacks, factory);
    const host = document.createElement('div');
    adapter.mount(host);

    expect(host.querySelector('video-js')).not.toBeNull();
    expect(factory).toHaveBeenCalledWith(
      expect.any(Element),
      expect.objectContaining({ controls: false, nativeControlsForTouch: false })
    );

    const innerVideo = document.createElement('video');
    innerVideo.setAttribute('controls', '');
    host.appendChild(innerVideo);
    mock.emit('loadstart');
    expect(innerVideo.controls).toBe(false);
    expect(innerVideo.hasAttribute('controls')).toBe(false);

    await adapter.load({
      src: 'blob:video-1',
      mimeType: 'video/mp4',
      playbackRate: 1.5,
      videoFit: 'cover',
      autoplay: true
    });

    expect(mock.mocks.playbackRate).toHaveBeenCalledWith(1.5);
    expect(mock.wrapper.classList.contains('fit-cover')).toBe(true);
    expect(mock.mocks.src).toHaveBeenCalledWith({ src: 'blob:video-1', type: 'video/mp4' });
    expect(mock.mocks.play).toHaveBeenCalled();

    mock.emit('play');
    expect(callbacks.onSnapshot).toHaveBeenCalledWith({ isPlaying: true, isBuffering: false });

    mock.emit('timeupdate');
    expect(callbacks.onSnapshot).toHaveBeenCalledWith({
      currentTime: 15,
      duration: 90,
      bufferedEnd: 45
    });

    mock.emit('pause');
    expect(callbacks.onSnapshot).toHaveBeenCalledWith({ isPlaying: false, isBuffering: false });

    mock.emit('ended');
    expect(callbacks.onEnded).toHaveBeenCalledTimes(1);

    mock.emit('error');
    expect(callbacks.onError).toHaveBeenCalledWith('Decode failed');

    adapter.destroy();
    expect(mock.mocks.off).toHaveBeenCalled();
    expect(mock.mocks.dispose).toHaveBeenCalledTimes(1);
    expect(host.childElementCount).toBe(0);
  });

  it('omits unsniffable container MIME hints and detects audio-only black-screen HEVC playback', async () => {
    vi.useFakeTimers();
    try {
      const callbacks = {
        onSnapshot: vi.fn(),
        onEnded: vi.fn(),
        onError: vi.fn()
      };
      const mock = createMockVideoJsPlayer();
      const adapter = new VideoJsAdapter(callbacks, () => mock.player);
      const host = document.createElement('div');
      adapter.mount(host);

      const innerVideo = document.createElement('video');
      Object.defineProperty(innerVideo, 'readyState', { value: 3, configurable: true });
      Object.defineProperty(innerVideo, 'videoWidth', { value: 0, configurable: true });
      Object.defineProperty(innerVideo, 'videoHeight', { value: 0, configurable: true });
      host.appendChild(innerVideo);

      await adapter.load({
        src: 'blob:mkv-1',
        mimeType: 'video/x-matroska',
        autoplay: false
      });

      expect(mock.mocks.src).toHaveBeenCalledWith({ src: 'blob:mkv-1' });

      mock.mocks.src.mockClear();
      await adapter.load({
        src: 'blob:mkv-2',
        fileName: 'movie.mkv',
        mimeType: 'video/webm',
        autoplay: false
      });
      expect(mock.mocks.src).toHaveBeenCalledWith({ src: 'blob:mkv-2' });

      mock.emit('loadeddata');
      vi.advanceTimersByTime(700);
      expect(callbacks.onError).toHaveBeenCalledWith(expect.stringContaining('without video frames'));

      callbacks.onError.mockClear();
      await adapter.load({ src: 'blob:mp4-hevc', mimeType: 'video/mp4', autoplay: false });
      mock.emit('canplay');
      adapter.stop();
      vi.advanceTimersByTime(700);
      expect(callbacks.onError).not.toHaveBeenCalled();

      adapter.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves global volume and mute across load, stop, and metadata events without echoing resets', async () => {
    const callbacks = {
      onSnapshot: vi.fn(),
      onEnded: vi.fn(),
      onError: vi.fn()
    };
    const mock = createMockVideoJsPlayer();
    const adapter = new VideoJsAdapter(callbacks, () => mock.player);
    const host = document.createElement('div');
    adapter.mount(host);

    adapter.setVolume(0.3);
    adapter.setMuted(true);
    mock.mocks.volume.mockClear();
    mock.mocks.muted.mockClear();
    callbacks.onSnapshot.mockClear();

    await adapter.load({
      src: 'blob:video-2',
      mimeType: 'video/mp4',
      autoplay: false
    });
    expect(mock.mocks.volume).toHaveBeenCalledWith(0.3);
    expect(mock.mocks.muted).toHaveBeenCalledWith(true);

    mock.mocks.volume.mockClear();
    mock.mocks.muted.mockClear();
    mock.emit('loadedmetadata');
    expect(mock.mocks.volume).toHaveBeenCalledWith(0.3);
    expect(mock.mocks.muted).toHaveBeenCalledWith(true);

    // Emitting volumechange (e.g. from player.reset() during stop) must not echo volume back
    callbacks.onSnapshot.mockClear();
    adapter.stop();
    mock.emit('volumechange');
    expect(callbacks.onSnapshot).not.toHaveBeenCalledWith(
      expect.objectContaining({ volume: expect.anything() })
    );
    expect(callbacks.onSnapshot).not.toHaveBeenCalledWith(
      expect.objectContaining({ muted: expect.anything() })
    );

    adapter.destroy();
  });
});
