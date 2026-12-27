import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { formatYouTubeQuality, YouTubeAdapter, type YTNamespace } from './youtube-adapter';

describe('YouTubeAdapter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads video ID, maps state codes, applies playback rate, polls, and cleans up', async () => {
    let eventsRef: {
      onReady?: () => void;
      onStateChange?: (e: { data: number }) => void;
      onError?: (e: { data: number }) => void;
    } = {};

    const instance = {
      loadVideoById: vi.fn(),
      cuePlaylist: vi.fn(),
      getPlaylist: vi.fn(() => []),
      playVideo: vi.fn(),
      pauseVideo: vi.fn(),
      stopVideo: vi.fn(),
      seekTo: vi.fn(),
      setVolume: vi.fn(),
      mute: vi.fn(),
      unMute: vi.fn(),
      setPlaybackRate: vi.fn(),
      getCurrentTime: vi.fn(() => 24),
      getDuration: vi.fn(() => 120),
      getVideoLoadedFraction: vi.fn(() => 0.5),
      destroy: vi.fn()
    };

    class MockYTPlayer {
      constructor(
        _el: HTMLElement | string,
        config: {
          events?: {
            onReady?: () => void;
            onStateChange?: (e: { data: number }) => void;
            onError?: (e: { data: number }) => void;
          };
        }
      ) {
        eventsRef = config.events ?? {};
        return instance;
      }
    }

    const fakeYT: YTNamespace = {
      Player: MockYTPlayer as unknown as YTNamespace['Player'],
      PlayerState: {
        UNSTARTED: -1,
        ENDED: 0,
        PLAYING: 1,
        PAUSED: 2,
        BUFFERING: 3,
        CUED: 5
      }
    };

    const callbacks = {
      onSnapshot: vi.fn(),
      onEnded: vi.fn(),
      onError: vi.fn()
    };

    const adapter = new YouTubeAdapter(callbacks, async () => fakeYT);
    const host = document.createElement('div');
    adapter.mount(host);

    await adapter.load({ src: 'aqz-KE-bpKQ', playbackRate: 1.25, autoplay: true });
    eventsRef.onReady?.();

    expect(instance.setPlaybackRate).toHaveBeenCalledWith(1.25);
    expect(instance.playVideo).toHaveBeenCalled();

    eventsRef.onStateChange?.({ data: fakeYT.PlayerState.PLAYING });
    expect(callbacks.onSnapshot).toHaveBeenCalledWith({ isPlaying: true, isBuffering: false });

    vi.advanceTimersByTime(250);
    expect(callbacks.onSnapshot).toHaveBeenCalledWith({
      currentTime: 24,
      duration: 120,
      bufferedEnd: 60
    });

    eventsRef.onStateChange?.({ data: fakeYT.PlayerState.PAUSED });
    expect(callbacks.onSnapshot).toHaveBeenCalledWith({ isPlaying: false, isBuffering: false });

    eventsRef.onStateChange?.({ data: fakeYT.PlayerState.ENDED });
    expect(callbacks.onEnded).toHaveBeenCalledTimes(1);

    adapter.destroy();
    expect(instance.destroy).toHaveBeenCalledTimes(1);
    expect(host.childElementCount).toBe(0);
  });

  it('aborts stale load() if destroy() runs while YouTube API is still loading', async () => {
    let resolveApi!: (yt: YTNamespace) => void;
    const playerCtor = vi.fn();

    const fakeYT: YTNamespace = {
      Player: playerCtor as unknown as YTNamespace['Player'],
      PlayerState: {
        UNSTARTED: -1,
        ENDED: 0,
        PLAYING: 1,
        PAUSED: 2,
        BUFFERING: 3,
        CUED: 5
      }
    };

    const adapter = new YouTubeAdapter(
      { onSnapshot: vi.fn(), onEnded: vi.fn(), onError: vi.fn() },
      () => new Promise<YTNamespace>((resolve) => { resolveApi = resolve; })
    );
    const host = document.createElement('div');
    adapter.mount(host);

    const loadPromise = adapter.load({ src: 'aqz-KE-bpKQ', autoplay: true });
    adapter.destroy();
    resolveApi(fakeYT);
    await loadPromise;

    expect(playerCtor).not.toHaveBeenCalled();
    expect(host.childElementCount).toBe(0);
  });

  it('formats YouTube quality levels and recreates player when toggling native controls', async () => {
    expect(formatYouTubeQuality('hd1080')).toBe('1080p');
    expect(formatYouTubeQuality('hd720')).toBe('720p');
    expect(formatYouTubeQuality('highres')).toBe('4K+');
    expect(formatYouTubeQuality('auto')).toBeNull();
    expect(formatYouTubeQuality('unknown')).toBeNull();

    const configs: Array<{ playerVars?: Record<string, string | number>; events?: { onReady?: () => void; onStateChange?: (e: { data: number }) => void } }> = [];
    const instance = {
      loadVideoById: vi.fn(),
      cuePlaylist: vi.fn(),
      getPlaylist: vi.fn(() => []),
      playVideo: vi.fn(),
      pauseVideo: vi.fn(),
      stopVideo: vi.fn(),
      seekTo: vi.fn(),
      setVolume: vi.fn(),
      mute: vi.fn(),
      unMute: vi.fn(),
      setPlaybackRate: vi.fn(),
      getCurrentTime: vi.fn(() => 10),
      getDuration: vi.fn(() => 100),
      getVideoLoadedFraction: vi.fn(() => 0.25),
      getPlaybackQuality: vi.fn(() => 'hd1080'),
      destroy: vi.fn()
    };

    class MockYTPlayer {
      constructor(_el: HTMLElement | string, config: (typeof configs)[number]) {
        configs.push(config);
        return instance;
      }
    }

    const fakeYT: YTNamespace = {
      Player: MockYTPlayer as unknown as YTNamespace['Player'],
      PlayerState: {
        UNSTARTED: -1,
        ENDED: 0,
        PLAYING: 1,
        PAUSED: 2,
        BUFFERING: 3,
        CUED: 5
      }
    };

    const onSnapshot = vi.fn();
    const adapter = new YouTubeAdapter(
      { onSnapshot, onEnded: vi.fn(), onError: vi.fn() },
      async () => fakeYT
    );
    const host = document.createElement('div');
    adapter.mount(host);

    await adapter.load({ src: 'aqz-KE-bpKQ', nativeControls: false, autoplay: true });
    expect(configs[0]?.playerVars?.controls).toBe(0);
    configs[0]?.events?.onReady?.();
    configs[0]?.events?.onStateChange?.({ data: fakeYT.PlayerState.PLAYING });
    expect(onSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ playbackQuality: '1080p' })
    );

    await adapter.load({ src: 'aqz-KE-bpKQ', startSeconds: 10, nativeControls: true, autoplay: true });
    expect(instance.destroy).toHaveBeenCalledTimes(1);
    expect(configs[1]?.playerVars?.controls).toBe(1);
    expect(configs[1]?.playerVars?.disablekb).toBe(0);

    adapter.destroy();
  });
});
