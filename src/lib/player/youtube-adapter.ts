import type { VideoFit } from '../types/media';
import { isValidYouTubePlaylistId, isValidYouTubeVideoId } from '../utils/security';
import type { AdapterCallbacks, LoadSourceOptions, PlaybackAdapter } from './adapter';

export interface YTPlayerInstance {
  loadVideoById(options: { videoId: string; startSeconds?: number }): void;
  cuePlaylist(options: { list: string; listType: 'playlist' }): void;
  getPlaylist(): string[] | null;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setVolume(volume: number): void;
  mute(): void;
  unMute(): void;
  setPlaybackRate(rate: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  getVideoLoadedFraction(): number;
  getPlaybackQuality?(): string;
  getAvailableQualityLevels?(): string[];
  destroy(): void;
}

export interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    config: {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

interface YTWindow extends Window {
  YT?: YTNamespace;
  onYouTubeIframeAPIReady?: () => void;
}

export const MAX_PLAYLIST_IMPORT_IDS = 50;

let apiPromise: Promise<YTNamespace> | null = null;

export function ensureYouTubeAPI(): Promise<YTNamespace> {
  const w = window as YTWindow;
  if (w.YT?.Player) {
    return Promise.resolve(w.YT);
  }
  if (apiPromise) return apiPromise;

  apiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const prevCallback = w.onYouTubeIframeAPIReady;
    let settled = false;

    const restoreCallback = () => {
      if (w.onYouTubeIframeAPIReady === readyHandler) {
        w.onYouTubeIframeAPIReady = prevCallback;
      }
    };

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      restoreCallback();
      apiPromise = null;
      reject(new Error('YouTube IFrame API load timed out.'));
    }, 10_000);

    const readyHandler = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      restoreCallback();
      if (typeof prevCallback === 'function') prevCallback();
      if (w.YT?.Player) {
        resolve(w.YT);
      } else {
        apiPromise = null;
        reject(new Error('YouTube IFrame API failed to initialize.'));
      }
    };

    w.onYouTubeIframeAPIReady = readyHandler;

    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.referrerPolicy = 'strict-origin-when-cross-origin';
      script.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        restoreCallback();
        apiPromise = null;
        reject(new Error('Failed to load YouTube IFrame API script.'));
      };
      document.head.appendChild(script);
    }
  });

  return apiPromise;
}

export const YT_QUALITY_LABELS: Record<string, string> = {
  highres: '4K+',
  hd2160: '2160p',
  hd1440: '1440p',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p'
};

export function formatYouTubeQuality(quality: string | null | undefined): string | null {
  if (!quality) return null;
  const key = quality.trim().toLowerCase();
  if (!key || key === 'auto' || key === 'unknown') return null;
  return YT_QUALITY_LABELS[key] ?? quality;
}

const YT_ERROR_MESSAGES: Record<number, string> = {
  2: 'Invalid YouTube video ID.',
  5: 'HTML5 player error while decoding this YouTube video.',
  100: 'This YouTube video was removed or marked private.',
  101: 'The owner disabled embedded playback for this video.',
  150: 'The owner disabled embedded playback for this video.'
};

export class YouTubeAdapter implements PlaybackAdapter {
  private host: HTMLElement | null = null;
  private player: YTPlayerInstance | null = null;
  private yt: YTNamespace | null = null;
  private ready = false;
  private loadToken = 0;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pendingLoad: {
    videoId: string;
    startSeconds: number;
    autoplay: boolean;
  } | null = null;
  private volume = 1;
  private muted = false;
  private playbackRate = 1;
  private nativeControls = false;
  private lastQuality: string | null = null;

  constructor(
    private readonly callbacks: AdapterCallbacks,
    private readonly loadApi: () => Promise<YTNamespace> = ensureYouTubeAPI
  ) {}

  mount(host: HTMLElement): void {
    this.host = host;
  }

  async load(options: LoadSourceOptions): Promise<void> {
    if (!this.host) {
      throw new Error('YouTubeAdapter is not mounted');
    }

    const videoId = options.src;
    if (!isValidYouTubeVideoId(videoId)) {
      this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
      this.callbacks.onError('Invalid YouTube video ID.');
      return;
    }

    if (options.videoFit) this.setVideoFit(options.videoFit);
    if (typeof options.volume === 'number') this.volume = options.volume;
    if (typeof options.muted === 'boolean') this.muted = options.muted;
    if (typeof options.playbackRate === 'number') this.playbackRate = options.playbackRate;

    const startSeconds = Math.floor(Math.max(0, options.startSeconds ?? 0));
    const autoplay = Boolean(options.autoplay);
    const nextNativeControls = Boolean(options.nativeControls);
    const controlsChanged = this.player !== null && this.nativeControls !== nextNativeControls;
    this.nativeControls = nextNativeControls;
    const token = ++this.loadToken;

    let YT: YTNamespace;
    try {
      YT = this.yt ?? (await this.loadApi());
    } catch (err) {
      if (token !== this.loadToken) return;
      this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
      this.callbacks.onError(err instanceof Error ? err.message : 'Unable to load YouTube player.');
      return;
    }

    // Abort if stop(), destroy(), or a newer load() ran while awaiting loadApi()
    if (token !== this.loadToken || !this.host) {
      return;
    }
    this.yt = YT;

    // YouTube does not allow toggling playerVars.controls on an existing player instance.
    if (controlsChanged && this.player) {
      this.stopPolling();
      this.pendingLoad = null;
      this.ready = false;
      this.lastQuality = null;
      const oldPlayer = this.player;
      this.player = null;
      try {
        oldPlayer.destroy();
      } catch {
        // ignore
      }
      this.host.replaceChildren();
    }

    if (!this.player) {
      this.ready = false;
      this.lastQuality = null;
      this.pendingLoad = { videoId, startSeconds, autoplay };
      this.host.replaceChildren();
      const mountNode = document.createElement('div');
      this.host.appendChild(mountNode);

      const playerVars: Record<string, string | number> = {
        controls: this.nativeControls ? 1 : 0,
        modestbranding: 1,
        rel: 0,
        iv_load_policy: 3,
        playsinline: 1,
        enablejsapi: 1,
        disablekb: this.nativeControls ? 0 : 1,
        fs: 0,
        autoplay: autoplay ? 1 : 0,
        start: startSeconds
      };

      if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
        playerVars.origin = window.location.origin;
      }

      const createdPlayer = new YT.Player(mountNode, {
        width: '100%',
        height: '100%',
        videoId,
        playerVars,
        events: {
          onReady: () => {
            if (this.player !== createdPlayer) return;
            this.ready = true;
            this.applyAudioState();
            this.setPlaybackRate(this.playbackRate);
            const pending = this.pendingLoad;
            this.pendingLoad = null;
            if (pending && pending.videoId !== videoId) {
              this.player.loadVideoById({
                videoId: pending.videoId,
                startSeconds: pending.startSeconds
              });
            } else if (pending?.autoplay) {
              this.player.playVideo();
            }
            if (pending) {
              this.startPolling();
            }
          },
          onStateChange: (ev) => {
            if (this.player !== createdPlayer) return;
            const state = ev.data;
            const states = YT.PlayerState;
            if (state === states.PLAYING) {
              if (!this.nativeControls) {
                this.applyAudioState();
              }
              const quality = this.readPlaybackQuality();
              this.lastQuality = quality;
              this.callbacks.onSnapshot({
                isPlaying: true,
                isBuffering: false,
                ...(quality !== null ? { playbackQuality: quality } : {})
              });
              try {
                this.player.setPlaybackRate(this.playbackRate);
              } catch {
                // ignore
              }
              this.startPolling();
            } else if (state === states.PAUSED) {
              this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
              this.stopPolling();
            } else if (state === states.BUFFERING) {
              this.callbacks.onSnapshot({ isBuffering: true });
            } else if (state === states.ENDED) {
              this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
              this.stopPolling();
              this.callbacks.onEnded();
            }
          },
          onError: (ev) => {
            if (this.player !== createdPlayer) return;
            this.stopPolling();
            this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
            this.callbacks.onError(YT_ERROR_MESSAGES[ev.data] ?? 'Unable to play this YouTube video.');
          }
        }
      });

      this.player = createdPlayer;
    } else if (this.ready) {
      this.player.loadVideoById({ videoId, startSeconds });
      this.applyAudioState();
      this.setPlaybackRate(this.playbackRate);
      if (autoplay) {
        this.player.playVideo();
      }
      this.startPolling();
    } else {
      this.pendingLoad = { videoId, startSeconds, autoplay };
    }
  }

  private applyAudioState(): void {
    if (!this.player || !this.ready) return;
    if (this.muted) {
      this.player.mute();
    } else {
      this.player.unMute();
      this.player.setVolume(Math.round(Math.max(0, Math.min(1, this.volume)) * 100));
    }
  }

  private readPlaybackQuality(): string | null {
    if (!this.player || !this.ready || typeof this.player.getPlaybackQuality !== 'function') {
      return null;
    }
    try {
      const raw = this.player.getPlaybackQuality();
      return formatYouTubeQuality(raw);
    } catch {
      return null;
    }
  }

  private startPolling(): void {
    if (this.pollTimer !== null) return;
    this.pollTimer = setInterval(() => {
      if (!this.player || !this.ready) return;
      try {
        const currentTime = this.player.getCurrentTime();
        const duration = this.player.getDuration();
        const fraction = this.player.getVideoLoadedFraction();
        const safeDur = Number.isFinite(duration) && duration > 0 ? duration : 0;
        const safeCur = Number.isFinite(currentTime) && currentTime > 0 ? currentTime : 0;
        const bufferedEnd =
          safeDur > 0 && Number.isFinite(fraction) ? safeDur * Math.max(0, Math.min(1, fraction)) : 0;
        const quality = this.readPlaybackQuality();
        const snapshot: Partial<import('./adapter').PlayerSnapshot> = {
          currentTime: safeCur,
          duration: safeDur,
          bufferedEnd
        };
        if (quality !== this.lastQuality) {
          this.lastQuality = quality;
          snapshot.playbackQuality = quality;
        }
        this.callbacks.onSnapshot(snapshot);
      } catch {
        // ignore polling error
      }
    }, 220);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async play(): Promise<void> {
    if (this.player && this.ready) {
      this.player.playVideo();
    }
  }

  pause(): void {
    if (this.player && this.ready) {
      this.player.pauseVideo();
    }
    this.stopPolling();
  }

  seek(seconds: number): void {
    const clamped = Math.max(0, seconds);
    if (this.player && this.ready) {
      this.player.seekTo(clamped, true);
    }
    this.callbacks.onSnapshot({ currentTime: clamped });
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : this.volume));
    this.applyAudioState();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyAudioState();
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = rate;
    if (this.player && this.ready) {
      try {
        this.player.setPlaybackRate(rate);
      } catch {
        // Some streams don't support all rates
      }
    }
    this.callbacks.onSnapshot({ playbackRate: rate });
  }

  setVideoFit(fit: VideoFit): void {
    if (!this.host) return;
    this.host.classList.toggle('fit-cover', fit === 'cover');
  }

  supportsPip(): boolean {
    return false;
  }

  getVideoElement(): HTMLVideoElement | null {
    return null;
  }

  stop(): void {
    this.loadToken += 1;
    this.stopPolling();
    this.pendingLoad = null;
    this.lastQuality = null;
    this.callbacks.onSnapshot({ playbackQuality: null });
    if (this.player && this.ready) {
      try {
        this.player.stopVideo();
      } catch {
        // ignore
      }
    }
  }

  destroy(): void {
    this.loadToken += 1;
    this.stopPolling();
    this.pendingLoad = null;
    this.lastQuality = null;
    this.ready = false;
    const oldPlayer = this.player;
    this.player = null;
    if (oldPlayer) {
      try {
        oldPlayer.destroy();
      } catch {
        // ignore
      }
    }
    if (this.host) {
      this.host.replaceChildren();
    }
  }
}

export async function resolveYouTubePlaylistIds(
  playlistId: string,
  loaderHost: HTMLElement,
  loadApi: () => Promise<YTNamespace> = ensureYouTubeAPI,
  signal?: AbortSignal
): Promise<string[]> {
  if (!isValidYouTubePlaylistId(playlistId) || signal?.aborted) {
    return [];
  }

  let YT: YTNamespace;
  try {
    YT = await loadApi();
  } catch {
    return [];
  }

  if (signal?.aborted) return [];

  return new Promise<string[]>((resolve) => {
    loaderHost.replaceChildren();
    const mountNode = document.createElement('div');
    loaderHost.appendChild(mountNode);
    let settled = false;
    let loader: YTPlayerInstance | null = null;

    const onAbort = () => finish([]);

    const finish = (ids: string[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      try {
        loader?.destroy();
      } catch {
        // ignore
      }
      loader = null;
      loaderHost.replaceChildren();
      const validated = ids
        .filter((id) => isValidYouTubeVideoId(id))
        .slice(0, MAX_PLAYLIST_IMPORT_IDS);
      resolve(validated);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    const timeout = setTimeout(() => finish([]), 9000);
    const playerVars: Record<string, string | number> = { controls: 0, autoplay: 0 };
    if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
      playerVars.origin = window.location.origin;
    }

    try {
      loader = new YT.Player(mountNode, {
        width: '240',
        height: '135',
        playerVars,
        events: {
          onReady: () => {
            try {
              loader?.cuePlaylist({ list: playlistId, listType: 'playlist' });
            } catch {
              finish([]);
            }
          },
          onStateChange: (ev) => {
            if (ev.data === YT.PlayerState.CUED || ev.data === YT.PlayerState.UNSTARTED) {
              try {
                const ids = loader?.getPlaylist();
                if (Array.isArray(ids) && ids.length > 0) {
                  finish(ids);
                }
              } catch {
                // wait for next event or timeout
              }
            }
          },
          onError: () => finish([])
        }
      });
    } catch {
      finish([]);
    }
  });
}
