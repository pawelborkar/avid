import type { VideoFit } from '../types/media';
import type { AdapterCallbacks, LoadSourceOptions, PlaybackAdapter } from './adapter';

export interface MpvStatus {
  available: boolean;
  initialized: boolean;
  dllPath: string | null;
  reason: string | null;
}

interface MpvSnapshotPayload {
  isPlaying?: boolean | null;
  isBuffering?: boolean | null;
  currentTime?: number | null;
  duration?: number | null;
}

interface MpvErrorPayload {
  message?: string;
}

type InvokeFn = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
type UnlistenFn = () => void;
type ListenFn = <T = unknown>(
  event: string,
  handler: (event: { payload: T }) => void
) => Promise<UnlistenFn>;

export interface MpvBridge {
  invoke: InvokeFn;
  listen: ListenFn;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function loadTauriBridge(): Promise<MpvBridge> {
  const [{ invoke }, { listen }] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/event')
  ]);
  return { invoke, listen };
}

/**
 * PlaybackAdapter backed by the dynamic Rust `libmpv` engine in `src-tauri`.
 * Gracefully reports unavailable when running in a browser or when `libmpv-2.dll`
 * is not present, allowing automatic fallback to WebCodecsAdapter / VideoJsAdapter.
 */
export class MpvTauriAdapter implements PlaybackAdapter {
  private host: HTMLElement | null = null;
  private bridge: MpvBridge | null = null;
  private unlisteners: UnlistenFn[] = [];
  private initialized = false;
  private available = false;
  private lastStatus: MpvStatus = {
    available: false,
    initialized: false,
    dllPath: null,
    reason: 'Not in Tauri desktop runtime.'
  };

  constructor(
    private readonly callbacks: AdapterCallbacks,
    private readonly bridgeLoader: () => Promise<MpvBridge> = loadTauriBridge,
    private readonly runtimeCheck: () => boolean = isTauriRuntime
  ) {}

  getStatus(): MpvStatus {
    return this.lastStatus;
  }

  isAvailable(): boolean {
    return this.available;
  }

  async probeAvailability(): Promise<MpvStatus> {
    if (!this.runtimeCheck()) {
      this.available = false;
      this.lastStatus = {
        available: false,
        initialized: false,
        dllPath: null,
        reason: 'Not in Tauri desktop runtime.'
      };
      return this.lastStatus;
    }

    try {
      const bridge = this.bridge ?? (await this.bridgeLoader());
      this.bridge = bridge;
      const status = await bridge.invoke<MpvStatus>('mpv_status');
      this.available = Boolean(status.available);
      this.initialized = Boolean(status.initialized);
      this.lastStatus = status;
      return status;
    } catch (err) {
      this.available = false;
      this.lastStatus = {
        available: false,
        initialized: false,
        dllPath: null,
        reason: err instanceof Error ? err.message : 'Unable to probe libmpv.'
      };
      return this.lastStatus;
    }
  }

  mount(host: HTMLElement): void {
    this.host = host;
  }

  private async ensureReady(): Promise<MpvBridge> {
    if (!this.runtimeCheck()) {
      throw new Error('libmpv is only available in the Tauri desktop app.');
    }
    const bridge = this.bridge ?? (await this.bridgeLoader());
    this.bridge = bridge;

    if (!this.initialized) {
      const status = await bridge.invoke<MpvStatus>('mpv_init');
      this.available = status.available;
      this.initialized = status.initialized;
      this.lastStatus = status;
      await this.attachListeners(bridge);
    }

    return bridge;
  }

  private async attachListeners(bridge: MpvBridge): Promise<void> {
    this.detachListeners();

    const unSnapshot = await bridge.listen<MpvSnapshotPayload>('mpv:snapshot', (ev) => {
      const p = ev.payload;
      if (!p) return;
      const patch: Record<string, boolean | number> = {};
      if (typeof p.isPlaying === 'boolean') patch.isPlaying = p.isPlaying;
      if (typeof p.isBuffering === 'boolean') patch.isBuffering = p.isBuffering;
      if (typeof p.currentTime === 'number' && Number.isFinite(p.currentTime)) {
        patch.currentTime = p.currentTime;
      }
      if (typeof p.duration === 'number' && Number.isFinite(p.duration)) {
        patch.duration = p.duration;
      }
      if (Object.keys(patch).length > 0) {
        this.callbacks.onSnapshot(patch);
      }
    });

    const unEnded = await bridge.listen('mpv:ended', () => {
      this.callbacks.onEnded();
    });

    const unError = await bridge.listen<MpvErrorPayload>('mpv:error', (ev) => {
      this.callbacks.onError(ev.payload?.message || 'Native libmpv playback error.');
    });

    this.unlisteners.push(unSnapshot, unEnded, unError);
  }

  private detachListeners(): void {
    while (this.unlisteners.length > 0) {
      const fn = this.unlisteners.pop();
      try {
        fn?.();
      } catch {
        // Ignore unlisten errors
      }
    }
  }

  async load(options: LoadSourceOptions): Promise<void> {
    const bridge = await this.ensureReady();

    if (typeof options.volume === 'number') {
      await bridge.invoke('mpv_set_volume', { volume: options.volume });
    }
    if (typeof options.muted === 'boolean') {
      await bridge.invoke('mpv_set_muted', { muted: options.muted });
    }
    if (typeof options.playbackRate === 'number') {
      await bridge.invoke('mpv_set_playback_rate', { rate: options.playbackRate });
    }
    if (options.videoFit) {
      await bridge.invoke('mpv_set_video_fit', { fit: options.videoFit });
    }

    await bridge.invoke('mpv_load', {
      path: options.src,
      startSeconds: options.startSeconds ?? 0,
      autoplay: Boolean(options.autoplay)
    });
  }

  async loadSubtitleFile(path: string): Promise<void> {
    if (!this.bridge || !this.initialized) return;
    await this.bridge.invoke('mpv_set_subtitle_file', { path });
  }

  async play(): Promise<void> {
    if (!this.bridge || !this.initialized) return;
    await this.bridge.invoke('mpv_play');
  }

  pause(): void {
    if (!this.bridge || !this.initialized) return;
    void this.bridge.invoke('mpv_pause');
  }

  seek(seconds: number): void {
    const clamped = Math.max(0, seconds);
    this.callbacks.onSnapshot({ currentTime: clamped });
    if (!this.bridge || !this.initialized) return;
    void this.bridge.invoke('mpv_seek', { seconds: clamped });
  }

  setVolume(volume: number): void {
    if (!this.bridge || !this.initialized) return;
    void this.bridge.invoke('mpv_set_volume', { volume: Math.max(0, Math.min(1, volume)) });
  }

  setMuted(muted: boolean): void {
    if (!this.bridge || !this.initialized) return;
    void this.bridge.invoke('mpv_set_muted', { muted });
  }

  setPlaybackRate(rate: number): void {
    if (!this.bridge || !this.initialized) return;
    void this.bridge.invoke('mpv_set_playback_rate', { rate });
    this.callbacks.onSnapshot({ playbackRate: rate });
  }

  setVideoFit(fit: VideoFit): void {
    if (!this.bridge || !this.initialized) return;
    void this.bridge.invoke('mpv_set_video_fit', { fit });
  }

  supportsPip(): boolean {
    return false;
  }

  getVideoElement(): HTMLVideoElement | null {
    return null;
  }

  stop(): void {
    if (!this.bridge || !this.initialized) return;
    void this.bridge.invoke('mpv_stop');
  }

  destroy(): void {
    this.detachListeners();
    const bridge = this.bridge;
    const wasInit = this.initialized;
    this.initialized = false;
    this.host = null;
    if (bridge && wasInit) {
      void bridge.invoke('mpv_destroy');
    }
  }
}
