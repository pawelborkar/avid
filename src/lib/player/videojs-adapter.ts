import videojs from 'video.js';
import type Player from 'video.js/dist/types/player';
import type { VideoFit } from '../types/media';
import type { AdapterCallbacks, LoadSourceOptions, PlaybackAdapter } from './adapter';

export type VideoJsFactory = (
  element: Element,
  options?: Record<string, unknown>
) => Player;

type EventEntry = readonly [event: string, handler: () => void];

const UNSNIFFABLE_CONTAINER_MIMES = new Set([
  'video/x-matroska',
  'video/mp2t',
  'video/x-msvideo',
  'video/x-ms-wmv',
  'video/x-flv'
]);

const UNSNIFFABLE_CONTAINER_EXT_RE = /\.(mkv|ts|m2ts|avi|wmv|flv)$/i;

const BLACK_SCREEN_CHECK_DELAY_MS = 650;

export class VideoJsAdapter implements PlaybackAdapter {
  private host: HTMLElement | null = null;
  private player: Player | null = null;
  private currentFit: VideoFit = 'contain';
  private volume = 1;
  private muted = false;
  private pendingStartSeconds = 0;
  private pendingAutoplay = false;
  private loadedSrc = '';
  private boundEvents: EventEntry[] = [];
  private blackScreenTimer: ReturnType<typeof setTimeout> | null = null;
  private loadGeneration = 0;

  constructor(
    private readonly callbacks: AdapterCallbacks,
    private readonly factory: VideoJsFactory = (el, opts) => videojs(el, opts)
  ) {}

  mount(host: HTMLElement): void {
    if (this.host === host && this.player && !this.player.isDisposed()) return;
    this.destroy();
    this.host = host;
    this.host.replaceChildren();

    const videoEl = document.createElement('video-js');
    videoEl.className = 'video-js vjs-glass-headless';
    videoEl.setAttribute('playsinline', '');
    videoEl.setAttribute('preload', 'auto');
    videoEl.setAttribute('controlslist', 'nodownload nofullscreen noremoteplayback');
    videoEl.setAttribute('disablepictureinpicture', '');
    this.host.appendChild(videoEl);

    const player = this.factory(videoEl, {
      controls: false,
      nativeControlsForTouch: false,
      autoplay: false,
      preload: 'auto',
      fluid: false,
      fill: true,
      bigPlayButton: false,
      loadingSpinner: false,
      errorDisplay: false
    });

    this.player = player;
    this.hideNativeControls();
    this.applyFitClass();
    this.applyAudioState();
    this.bindEvents(player);
  }

  private applyAudioState(): void {
    if (!this.player || this.player.isDisposed()) return;
    this.player.volume(this.volume);
    this.player.muted(this.muted);
  }

  private hideNativeControls(): void {
    const mediaEl = this.getVideoElement();
    if (!mediaEl) return;
    mediaEl.controls = false;
    mediaEl.removeAttribute('controls');
    mediaEl.setAttribute('playsinline', '');
    mediaEl.setAttribute('controlslist', 'nodownload nofullscreen noremoteplayback');
  }

  private releaseInnerVideoBuffer(): void {
    const mediaEl = this.getVideoElement();
    if (!mediaEl) return;
    try {
      mediaEl.pause();
    } catch {
      // Ignore pause errors in non-media environments
    }
    mediaEl.removeAttribute('src');
    if (typeof mediaEl.load === 'function') {
      try {
        mediaEl.load();
      } catch {
        // Ignore load reset errors in non-media environments
      }
    }
  }

  private clearBlackScreenTimer(): void {
    if (this.blackScreenTimer !== null) {
      clearTimeout(this.blackScreenTimer);
      this.blackScreenTimer = null;
    }
  }

  private checkForMissingVideoTrack(): void {
    const mediaEl = this.getVideoElement();
    if (!mediaEl || !this.loadedSrc) return;
    if (mediaEl.videoWidth > 0 && mediaEl.videoHeight > 0) {
      this.clearBlackScreenTimer();
      return;
    }
    if (mediaEl.readyState < 2 || this.blackScreenTimer !== null) return;

    const gen = this.loadGeneration;
    this.blackScreenTimer = setTimeout(() => {
      this.blackScreenTimer = null;
      if (gen !== this.loadGeneration || !this.loadedSrc) return;
      const el = this.getVideoElement();
      if (!el || el.readyState < 2) return;
      if (el.videoWidth === 0 && el.videoHeight === 0) {
        this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
        this.callbacks.onError(
          'Browser decoded audio without video frames (likely an unsupported video codec such as HEVC).'
        );
      }
    }, BLACK_SCREEN_CHECK_DELAY_MS);
  }

  private bindEvents(player: Player): void {
    this.detachEvents(player);

    const register = (event: string, handler: () => void) => {
      this.boundEvents.push([event, handler]);
      player.on(event, handler);
    };

    register('loadstart', () => {
      this.clearBlackScreenTimer();
      this.hideNativeControls();
      this.applyAudioState();
    });

    register('play', () => {
      this.pendingAutoplay = false;
      this.hideNativeControls();
      this.applyAudioState();
      this.callbacks.onSnapshot({ isPlaying: true, isBuffering: false });
    });

    register('playing', () => {
      this.checkForMissingVideoTrack();
    });

    register('pause', () => {
      this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
    });

    register('waiting', () => {
      this.callbacks.onSnapshot({ isBuffering: true });
    });

    register('canplay', () => {
      this.callbacks.onSnapshot({ isBuffering: false });
      this.checkForMissingVideoTrack();
    });

    register('loadeddata', () => {
      this.checkForMissingVideoTrack();
    });

    register('resize', () => {
      const el = this.getVideoElement();
      if (el && el.videoWidth > 0 && el.videoHeight > 0) {
        this.clearBlackScreenTimer();
      }
    });

    register('loadedmetadata', () => {
      this.applyAudioState();
      const dur = player.duration();
      const duration = typeof dur === 'number' && Number.isFinite(dur) ? dur : 0;
      this.callbacks.onSnapshot({ duration });

      if (this.pendingStartSeconds > 0 && (duration === 0 || this.pendingStartSeconds < duration - 2)) {
        try {
          player.currentTime(this.pendingStartSeconds);
        } catch {
          // Ignore seek errors before ready
        }
      }
      this.pendingStartSeconds = 0;

      if (this.pendingAutoplay) {
        this.pendingAutoplay = false;
        void this.play();
      }
    });

    register('timeupdate', () => {
      const cur = player.currentTime();
      const dur = player.duration();
      const buffered = player.buffered();
      let bufferedEnd = 0;
      if (buffered && buffered.length > 0) {
        bufferedEnd = buffered.end(buffered.length - 1);
      }
      this.callbacks.onSnapshot({
        currentTime: typeof cur === 'number' && Number.isFinite(cur) ? cur : 0,
        duration: typeof dur === 'number' && Number.isFinite(dur) ? dur : 0,
        bufferedEnd: Number.isFinite(bufferedEnd) ? bufferedEnd : 0
      });
    });

    register('ended', () => {
      this.clearBlackScreenTimer();
      this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
      this.callbacks.onEnded();
    });

    register('error', () => {
      this.clearBlackScreenTimer();
      const err = player.error();
      const message = err?.message || 'Unable to decode this video format in the browser.';
      this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
      this.callbacks.onError(message);
    });
  }

  private detachEvents(player: Player | null): void {
    if (player && !player.isDisposed() && typeof player.off === 'function') {
      for (const [event, handler] of this.boundEvents) {
        player.off(event, handler);
      }
    }
    this.boundEvents = [];
  }

  async load(options: LoadSourceOptions): Promise<void> {
    if (!this.player || this.player.isDisposed()) {
      throw new Error('VideoJsAdapter is not mounted');
    }

    if (options.videoFit) {
      this.setVideoFit(options.videoFit);
    }
    if (typeof options.volume === 'number') {
      this.setVolume(options.volume);
    }
    if (typeof options.muted === 'boolean') {
      this.setMuted(options.muted);
    }
    if (typeof options.playbackRate === 'number') {
      this.setPlaybackRate(options.playbackRate);
    }

    this.clearBlackScreenTimer();
    this.loadGeneration += 1;
    this.pendingStartSeconds = Math.max(0, options.startSeconds ?? 0);
    this.pendingAutoplay = Boolean(options.autoplay);
    this.loadedSrc = options.src;
    this.hideNativeControls();

    const lowerMime = (options.mimeType || '').toLowerCase();
    const shouldOmitType =
      UNSNIFFABLE_CONTAINER_MIMES.has(lowerMime) ||
      Boolean(options.fileName && UNSNIFFABLE_CONTAINER_EXT_RE.test(options.fileName));
    if (shouldOmitType) {
      this.player.src({ src: options.src });
    } else {
      this.player.src({
        src: options.src,
        type: options.mimeType || 'video/mp4'
      });
    }
    this.applyAudioState();

    if (options.autoplay) {
      await this.play();
    }
  }

  async play(): Promise<void> {
    if (!this.player || this.player.isDisposed()) return;
    try {
      await this.player.play();
    } catch {
      // Autoplay may be blocked by browser policy
    }
  }

  pause(): void {
    if (!this.player || this.player.isDisposed()) return;
    this.player.pause();
  }

  seek(seconds: number): void {
    if (!this.player || this.player.isDisposed()) return;
    const clamped = Math.max(0, seconds);
    try {
      this.player.currentTime(clamped);
      this.callbacks.onSnapshot({ currentTime: clamped });
    } catch {
      // Ignore invalid seek
    }
  }

  setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : this.volume));
    this.volume = clamped;
    if (!this.player || this.player.isDisposed()) return;
    this.player.volume(clamped);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.player || this.player.isDisposed()) return;
    this.player.muted(muted);
  }

  setPlaybackRate(rate: number): void {
    if (!this.player || this.player.isDisposed()) return;
    this.player.playbackRate(rate);
    this.callbacks.onSnapshot({ playbackRate: rate });
  }

  setVideoFit(fit: VideoFit): void {
    this.currentFit = fit;
    this.applyFitClass();
  }

  private applyFitClass(): void {
    if (!this.player || this.player.isDisposed()) return;
    const el = this.player.el();
    if (!el) return;
    el.classList.toggle('fit-cover', this.currentFit === 'cover');
  }

  supportsPip(): boolean {
    if (typeof document === 'undefined') return false;
    return Boolean(
      (document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled &&
        this.getVideoElement()
    );
  }

  getVideoElement(): HTMLVideoElement | null {
    if (!this.host) return null;
    return this.host.querySelector('video');
  }

  stop(): void {
    this.clearBlackScreenTimer();
    this.loadGeneration += 1;
    this.loadedSrc = '';
    this.pendingStartSeconds = 0;
    this.pendingAutoplay = false;
    if (!this.player || this.player.isDisposed()) return;
    try {
      this.player.pause();
      this.releaseInnerVideoBuffer();
      this.player.reset();
    } catch {
      // Ignore reset errors
    }
  }

  destroy(): void {
    this.clearBlackScreenTimer();
    this.loadGeneration += 1;
    this.loadedSrc = '';
    this.pendingStartSeconds = 0;
    this.pendingAutoplay = false;
    this.detachEvents(this.player);
    this.releaseInnerVideoBuffer();
    if (this.player && !this.player.isDisposed()) {
      this.player.dispose();
    }
    this.player = null;
    if (this.host) {
      this.host.replaceChildren();
    }
  }

  getCurrentSrc(): string {
    return this.loadedSrc;
  }
}
