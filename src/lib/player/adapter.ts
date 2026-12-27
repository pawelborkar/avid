import type { VideoFit } from '../types/media';

export interface PlayerSnapshot {
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  bufferedEnd: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  playbackQuality?: string | null;
}

export interface AdapterCallbacks {
  onSnapshot(patch: Partial<PlayerSnapshot>): void;
  onEnded(): void;
  onError(message: string): void;
  onWarning?(message: string): void;
}

export interface LoadSourceOptions {
  src: string;
  file?: File;
  fileName?: string;
  mimeType?: string;
  startSeconds?: number;
  autoplay?: boolean;
  volume?: number;
  muted?: boolean;
  playbackRate?: number;
  videoFit?: VideoFit;
  nativeControls?: boolean;
}

export interface PlaybackAdapter {
  mount(host: HTMLElement): void;
  load(options: LoadSourceOptions): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setPlaybackRate(rate: number): void;
  setVideoFit(fit: VideoFit): void;
  supportsPip(): boolean;
  getVideoElement(): HTMLVideoElement | null;
  stop(): void;
  destroy(): void;
}
