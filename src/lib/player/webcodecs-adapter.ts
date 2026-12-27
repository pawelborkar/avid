import type { VideoFit } from '../types/media';
import type { AdapterCallbacks, LoadSourceOptions, PlaybackAdapter } from './adapter';
import { JassubSubtitleController } from './subtitle-ass';

interface MediabunnySample {
  timestamp: number;
  duration: number;
  displayWidth: number;
  displayHeight: number;
  draw(
    ctx: CanvasRenderingContext2D,
    dx: number,
    dy: number,
    dWidth?: number,
    dHeight?: number
  ): void;
  close(): void;
}

interface MediabunnyAudioChunk {
  buffer: AudioBuffer;
  timestamp: number;
  duration: number;
}

interface MediabunnyVideoTrackLike {
  canDecode(): Promise<boolean>;
  displayWidth: number;
  displayHeight: number;
  getCodec?(): Promise<string | null>;
  getCodecParameterString?(): Promise<string | null>;
  getDecoderConfig?(): Promise<VideoDecoderConfig | null>;
}

interface MediabunnyAudioTrackLike {
  canDecode(): Promise<boolean>;
}

interface MediabunnyInputLike {
  computeDuration(): Promise<number>;
  getPrimaryVideoTrack(): Promise<MediabunnyVideoTrackLike | null>;
  getVideoTracks?(): Promise<MediabunnyVideoTrackLike[]>;
  getPrimaryAudioTrack(): Promise<MediabunnyAudioTrackLike | null>;
  getAudioTracks?(): Promise<MediabunnyAudioTrackLike[]>;
  dispose(): void;
}

interface MediabunnyPacketOptions {
  verifyKeyPackets?: boolean;
}

interface MediabunnyVideoSinkOptions {
  hardwareAcceleration?: HardwareAcceleration;
}

interface MediabunnyVideoSinkLike {
  samples(
    start?: number,
    end?: number,
    options?: MediabunnyPacketOptions
  ): AsyncGenerator<MediabunnySample, void, unknown>;
  getSample(
    timestamp: number,
    options?: MediabunnyPacketOptions
  ): Promise<MediabunnySample | null>;
}

interface MediabunnyModule {
  Input: new (opts: { formats: unknown[]; source: unknown }) => MediabunnyInputLike;
  ALL_FORMATS: unknown[];
  BlobSource: new (blob: Blob) => unknown;
  VideoSampleSink: new (
    track: MediabunnyVideoTrackLike,
    options?: MediabunnyVideoSinkOptions
  ) => MediabunnyVideoSinkLike;
  AudioBufferSink: new (track: MediabunnyAudioTrackLike) => {
    buffers(start?: number): AsyncGenerator<MediabunnyAudioChunk, void, unknown>;
  };
}

export type HevcWasmLoader = (options?: { force?: boolean }) => Promise<void>;

type DecoderTier = 'auto' | 'prefer-software' | 'wasm-hevc';

const DEFAULT_HEVC_WASM_LOADER: HevcWasmLoader = async (options) => {
  const { registerHevcDecoder } = await import('@hevcjs/mediabunny-plugin');
  await registerHevcDecoder({ force: options?.force ?? true });
};

function isHevcCodecString(codec: string | null | undefined): boolean {
  if (!codec) return false;
  const lower = codec.toLowerCase();
  return lower === 'hevc' || lower.startsWith('hev1') || lower.startsWith('hvc1');
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function resumeAudioContextBounded(ctx: AudioContext, timeoutMs = 250): Promise<void> {
  if (ctx.state === 'running' || ctx.state === 'closed') {
    return Promise.resolve();
  }
  return Promise.race([
    ctx.resume().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
  ]);
}

export function supportsWebCodecs(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as Window & { VideoDecoder?: unknown }).VideoDecoder === 'function'
  );
}

/**
 * Returns true for containers where HTML5 `<video>` / Video.js commonly fails
 * (e.g. `.mkv`, `.mov`, `.m4v`, `.ts`, `.m2ts`) so the caller prefers WebCodecs (`mediabunny`).
 */
export function shouldPreferWebCodecs(fileName: string, mimeType?: string): boolean {
  if (!supportsWebCodecs()) return false;
  const lower = fileName.toLowerCase();
  if (
    lower.endsWith('.mkv') ||
    lower.endsWith('.m4v') ||
    lower.endsWith('.mov') ||
    lower.endsWith('.ts') ||
    lower.endsWith('.m2ts')
  ) {
    return true;
  }
  if (mimeType === 'video/x-matroska' || mimeType === 'video/mp2t') {
    return true;
  }
  return false;
}

/**
 * Hardware-accelerated + WASM-fallback web playback adapter powered by
 * `mediabunny` (pure TS demuxer for MKV / MP4 / MOV / WebM / MPEG-TS) +
 * browser WebCodecs (`VideoDecoder`) + automatic `@hevcjs/mediabunny-plugin`
 * WASM HEVC fallback + Web Audio API + optional `jassub` (libass WASM) subtitles.
 *
 * Requires zero COOP/COEP headers so YouTube IFrame embeds keep working.
 */
export class WebCodecsAdapter implements PlaybackAdapter {
  private host: HTMLElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private input: MediabunnyInputLike | null = null;
  private mbModule: MediabunnyModule | null = null;
  private videoTrack: MediabunnyVideoTrackLike | null = null;
  private audioTrack: MediabunnyAudioTrackLike | null = null;
  private currentTrackIsHevc = false;
  private decoderTier: DecoderTier = 'auto';
  private softwareFallbackAttempted = false;
  private wasmFallbackAttempted = false;
  private warningEmittedForTrack = false;

  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private activeAudioSources = new Set<AudioBufferSourceNode>();
  private subtitles = new JassubSubtitleController();

  private activeVideoIter: AsyncGenerator<MediabunnySample, void, unknown> | null = null;
  private activeAudioIter: AsyncGenerator<MediabunnyAudioChunk, void, unknown> | null = null;
  private loopAbort: AbortController | null = null;
  private videoLoopDone: Promise<void> = Promise.resolve();
  private audioLoopDone: Promise<void> = Promise.resolve();

  private runToken = 0;
  private isPlaying = false;
  private currentTime = 0;
  private duration = 0;
  private volume = 1;
  private muted = false;
  private playbackRate = 1;
  private videoFit: VideoFit = 'contain';
  private clockAnchorWallMs = 0;
  private clockAnchorMediaSec = 0;
  private rafId: number | null = null;
  private videoWidth = 0;
  private videoHeight = 0;

  constructor(
    private readonly callbacks: AdapterCallbacks,
    private readonly loader: () => Promise<MediabunnyModule> = async () =>
      (await import('mediabunny')) as unknown as MediabunnyModule,
    private readonly hevcWasmLoader: HevcWasmLoader = DEFAULT_HEVC_WASM_LOADER
  ) {}

  mount(host: HTMLElement): void {
    if (this.host === host && this.canvas) return;
    this.destroy();
    this.host = host;
    this.host.replaceChildren();

    const canvas = document.createElement('canvas');
    canvas.className = 'webcodecs-canvas';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.objectFit = this.videoFit;
    this.host.appendChild(canvas);

    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false }) ?? canvas.getContext('2d');
  }

  private async isHevcTrack(track: MediabunnyVideoTrackLike): Promise<boolean> {
    try {
      const codec = await track.getCodec?.();
      if (isHevcCodecString(codec)) return true;
    } catch {
      // Ignore optional inspection errors
    }
    try {
      const paramStr = await track.getCodecParameterString?.();
      if (isHevcCodecString(paramStr)) return true;
    } catch {
      // Ignore optional inspection errors
    }
    try {
      const cfg = await track.getDecoderConfig?.();
      if (isHevcCodecString(cfg?.codec)) return true;
    } catch {
      // Ignore optional inspection errors
    }
    return false;
  }

  private async probeNativeConfigWithAcceleration(
    track: MediabunnyVideoTrackLike
  ): Promise<DecoderTier | null> {
    if (typeof VideoDecoder === 'undefined' || typeof VideoDecoder.isConfigSupported !== 'function') {
      return null;
    }
    let config: VideoDecoderConfig | null = null;
    try {
      config = (await track.getDecoderConfig?.()) ?? null;
    } catch {
      return null;
    }
    if (!config) return null;

    const candidates: Array<{ tier: DecoderTier; hw: HardwareAcceleration }> = [
      { tier: 'auto', hw: 'prefer-hardware' },
      { tier: 'prefer-software', hw: 'prefer-software' }
    ];

    for (const candidate of candidates) {
      try {
        const res = await VideoDecoder.isConfigSupported({
          ...config,
          hardwareAcceleration: candidate.hw
        });
        if (res.supported === true) {
          return candidate.tier;
        }
      } catch {
        // Keep probing next candidate
      }
    }
    return null;
  }

  private async resolveVideoTrack(
    input: MediabunnyInputLike
  ): Promise<{ track: MediabunnyVideoTrackLike; isHevc: boolean; tier: DecoderTier }> {
    const primary = await input.getPrimaryVideoTrack();
    const candidates: MediabunnyVideoTrackLike[] = [];
    if (primary) candidates.push(primary);

    if (typeof input.getVideoTracks === 'function') {
      try {
        const all = await input.getVideoTracks();
        for (const t of all) {
          if (t && !candidates.includes(t)) {
            candidates.push(t);
          }
        }
      } catch {
        // Fall back to primary track only
      }
    }

    if (candidates.length === 0) {
      throw new Error('No playable video track found in this container.');
    }

    // Pass 1: look for any track natively decodable by WebCodecs
    let firstHevc: MediabunnyVideoTrackLike | null = null;
    for (const track of candidates) {
      const isHevc = await this.isHevcTrack(track);
      if (isHevc && !firstHevc) firstHevc = track;

      if (await track.canDecode()) {
        return { track, isHevc, tier: 'auto' };
      }

      const probedTier = await this.probeNativeConfigWithAcceleration(track);
      if (probedTier) {
        return { track, isHevc, tier: probedTier };
      }
    }

    // Pass 2: if an HEVC track exists and native WebCodecs rejected it, activate WASM HEVC fallback
    if (firstHevc) {
      try {
        await this.hevcWasmLoader({ force: true });
        this.wasmFallbackAttempted = true;
        if (await firstHevc.canDecode()) {
          return { track: firstHevc, isHevc: true, tier: 'wasm-hevc' };
        }
      } catch {
        // Fall through to descriptive error below
      }
      throw new Error(
        'This device cannot decode this HEVC (H.265) video profile natively or with the WASM fallback.'
      );
    }

    throw new Error('This device does not expose a WebCodecs decoder for this video codec.');
  }

  private async resolveAudioTrack(
    input: MediabunnyInputLike
  ): Promise<{ track: MediabunnyAudioTrackLike | null; hasUnsupportedAudio: boolean }> {
    const primary = await input.getPrimaryAudioTrack();
    const candidates: MediabunnyAudioTrackLike[] = [];
    if (primary) candidates.push(primary);

    if (typeof input.getAudioTracks === 'function') {
      try {
        const all = await input.getAudioTracks();
        for (const t of all) {
          if (t && !candidates.includes(t)) {
            candidates.push(t);
          }
        }
      } catch {
        // Ignore optional track listing errors
      }
    }

    if (candidates.length === 0) {
      return { track: null, hasUnsupportedAudio: false };
    }

    for (const track of candidates) {
      try {
        if (await track.canDecode()) {
          return { track, hasUnsupportedAudio: false };
        }
      } catch {
        // Try next track
      }
    }

    return { track: null, hasUnsupportedAudio: true };
  }

  async load(options: LoadSourceOptions): Promise<void> {
    if (!this.host || !this.canvas) {
      throw new Error('WebCodecsAdapter is not mounted');
    }

    this.stop();
    const token = ++this.runToken;

    if (options.videoFit) this.setVideoFit(options.videoFit);
    if (typeof options.volume === 'number') this.setVolume(options.volume);
    if (typeof options.muted === 'boolean') this.setMuted(options.muted);
    if (typeof options.playbackRate === 'number') this.setPlaybackRate(options.playbackRate);

    this.callbacks.onSnapshot({ isBuffering: true, isPlaying: false });

    try {
      const sourceBlob = options.file ?? (await this.fetchBlobAsFile(options.src));
      if (token !== this.runToken) return;

      const mb = this.mbModule ?? (await this.loader());
      if (token !== this.runToken) return;
      this.mbModule = mb;

      const input = new mb.Input({
        formats: mb.ALL_FORMATS,
        source: new mb.BlobSource(sourceBlob)
      });
      this.input = input;

      let duration = 0;
      try {
        const rawDur = await input.computeDuration();
        if (Number.isFinite(rawDur) && rawDur > 0) {
          duration = rawDur;
        }
      } catch {
        duration = 0;
      }
      if (token !== this.runToken) return;

      const resolvedVideo = await this.resolveVideoTrack(input);
      if (token !== this.runToken) return;

      const resolvedAudio = await this.resolveAudioTrack(input);
      if (token !== this.runToken) return;

      this.videoTrack = resolvedVideo.track;
      this.currentTrackIsHevc = resolvedVideo.isHevc;
      this.decoderTier = resolvedVideo.tier;
      this.softwareFallbackAttempted = resolvedVideo.tier === 'prefer-software';
      this.audioTrack = resolvedAudio.track;
      this.duration = duration;
      this.videoWidth = resolvedVideo.track.displayWidth || 1280;
      this.videoHeight = resolvedVideo.track.displayHeight || 720;

      if (this.canvas) {
        this.canvas.width = this.videoWidth;
        this.canvas.height = this.videoHeight;
      }

      if (resolvedAudio.hasUnsupportedAudio && !this.warningEmittedForTrack) {
        this.warningEmittedForTrack = true;
        this.callbacks.onWarning?.(
          'Audio codec is not supported by this browser — playing video without sound.'
        );
      }

      const rawStart = Math.max(0, options.startSeconds ?? 0);
      const startSec =
        this.duration > 0 && rawStart >= this.duration - 0.5
          ? 0
          : Math.min(this.duration || Number.MAX_SAFE_INTEGER, rawStart);

      this.currentTime = startSec;
      this.callbacks.onSnapshot({
        duration: this.duration,
        currentTime: startSec,
        bufferedEnd: this.duration,
        isBuffering: false
      });

      await this.renderSingleFrame(startSec, token);
      if (token !== this.runToken) return;

      if (options.autoplay) {
        await this.play();
      }
    } catch (err) {
      if (token !== this.runToken) return;
      this.cleanupInput();
      this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
      this.callbacks.onError(
        err instanceof Error ? err.message : 'Unable to decode this file with WebCodecs.'
      );
    }
  }

  async loadAssSubtitle(assContent: string): Promise<boolean> {
    if (!this.host) return false;
    return this.subtitles.mount(this.host, assContent);
  }

  private async fetchBlobAsFile(src: string): Promise<Blob> {
    const resp = await fetch(src);
    if (!resp.ok) {
      throw new Error('Failed to read local media source.');
    }
    return resp.blob();
  }

  private createVideoSink(): MediabunnyVideoSinkLike | null {
    if (!this.mbModule || !this.videoTrack) return null;
    const opts: MediabunnyVideoSinkOptions | undefined =
      this.decoderTier === 'prefer-software'
        ? { hardwareAcceleration: 'prefer-software' }
        : this.decoderTier === 'auto'
          ? { hardwareAcceleration: 'no-preference' }
          : undefined;
    return new this.mbModule.VideoSampleSink(this.videoTrack, opts);
  }

  private async tryEscalateDecoder(resumeAt: number, token: number, resumePlaying: boolean): Promise<boolean> {
    if (!this.videoTrack || token !== this.runToken) return false;

    // Tier 1 -> Tier 2: Retry with software WebCodecs decoder (common fix for Windows GPU HEVC failures)
    if (!this.softwareFallbackAttempted && this.decoderTier !== 'wasm-hevc') {
      this.softwareFallbackAttempted = true;
      this.decoderTier = 'prefer-software';
      await this.cancelActiveLoopsAndWait();
      if (token !== this.runToken) return false;
      this.currentTime = resumeAt;
      if (resumePlaying) {
        this.isPlaying = true;
        this.callbacks.onSnapshot({ isPlaying: true, isBuffering: true });
        this.startPlaybackLoops(resumeAt, token);
      } else {
        await this.renderSingleFrame(resumeAt, token);
      }
      return true;
    }

    // Tier 2 -> Tier 3: For HEVC, activate @hevcjs/mediabunny-plugin WASM decoder
    if (this.currentTrackIsHevc && !this.wasmFallbackAttempted) {
      this.wasmFallbackAttempted = true;
      try {
        await this.cancelActiveLoopsAndWait();
        if (token !== this.runToken) return false;
        await this.hevcWasmLoader({ force: true });
        if (token !== this.runToken) return false;
        this.decoderTier = 'wasm-hevc';
        this.currentTime = resumeAt;
        if (resumePlaying) {
          this.isPlaying = true;
          this.callbacks.onSnapshot({ isPlaying: true, isBuffering: true });
          this.startPlaybackLoops(resumeAt, token);
        } else {
          await this.renderSingleFrame(resumeAt, token);
        }
        return true;
      } catch {
        return false;
      }
    }

    return false;
  }

  private async renderSingleFrame(timestamp: number, token: number): Promise<void> {
    if (!this.mbModule || !this.videoTrack || !this.ctx || !this.canvas) return;
    await this.cancelActiveLoopsAndWait();
    if (token !== this.runToken) return;

    const sink = this.createVideoSink();
    if (!sink) return;

    try {
      const sample = await sink.getSample(timestamp, { verifyKeyPackets: true });
      if (!sample) return;
      try {
        if (token !== this.runToken) return;
        this.drawSample(sample);
        void this.subtitles.renderAt(timestamp, this.videoWidth, this.videoHeight);
      } finally {
        sample.close();
      }
    } catch {
      // Escalate decoder if preview frame fails (e.g. hardware HEVC rejected profile at runtime)
      if (token !== this.runToken) return;
      const escalated = await this.tryEscalateDecoder(timestamp, token, false);
      if (!escalated && token === this.runToken) {
        // Non-fatal on initial preview; playback loop will emit final error if needed
      }
    }
  }

  private drawSample(sample: MediabunnySample): void {
    if (!this.ctx || !this.canvas) return;
    if (sample.displayWidth > 0 && sample.displayHeight > 0) {
      if (this.canvas.width !== sample.displayWidth || this.canvas.height !== sample.displayHeight) {
        this.canvas.width = sample.displayWidth;
        this.canvas.height = sample.displayHeight;
        this.videoWidth = sample.displayWidth;
        this.videoHeight = sample.displayHeight;
      }
    }
    sample.draw(this.ctx, 0, 0, this.canvas.width, this.canvas.height);
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      const ctx = new AudioCtx();
      const gain = ctx.createGain();
      gain.gain.value = this.muted ? 0 : this.volume;
      gain.connect(ctx.destination);
      this.audioCtx = ctx;
      this.gainNode = gain;
    }
    return this.audioCtx;
  }

  private stopAudioSources(): void {
    for (const source of this.activeAudioSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeAudioSources.clear();
  }

  private cancelActiveLoops(): void {
    if (this.loopAbort) {
      this.loopAbort.abort();
      this.loopAbort = null;
    }
    const vIter = this.activeVideoIter;
    this.activeVideoIter = null;
    if (vIter) {
      void vIter.return(undefined).catch(() => undefined);
    }
    const aIter = this.activeAudioIter;
    this.activeAudioIter = null;
    if (aIter) {
      void aIter.return(undefined).catch(() => undefined);
    }
    this.stopAudioSources();
    this.cancelRaf();
  }

  private async cancelActiveLoopsAndWait(): Promise<void> {
    const prevVideo = this.videoLoopDone;
    const prevAudio = this.audioLoopDone;
    this.cancelActiveLoops();
    await Promise.race([
      Promise.allSettled([prevVideo, prevAudio]),
      new Promise<void>((resolve) => setTimeout(resolve, 150))
    ]);
  }

  private startClock(fromMediaSec: number): void {
    this.clockAnchorMediaSec = fromMediaSec;
    this.clockAnchorWallMs = performance.now();
  }

  private readClock(): number {
    if (!this.isPlaying) return this.currentTime;
    const elapsedSec = ((performance.now() - this.clockAnchorWallMs) / 1000) * this.playbackRate;
    return this.clockAnchorMediaSec + elapsedSec;
  }

  private startPlaybackLoops(startSec: number, token: number): void {
    if (!this.mbModule || !this.videoTrack) return;

    const prevVideo = this.videoLoopDone;
    const prevAudio = this.audioLoopDone;
    this.cancelActiveLoops();

    const abort = new AbortController();
    this.loopAbort = abort;
    const { signal } = abort;
    this.startClock(startSec);

    const videoSink = this.createVideoSink();
    if (!videoSink) return;

    const audioTrack = this.audioTrack;
    const mbModule = this.mbModule;

    this.videoLoopDone = (async () => {
      // Wait briefly for any previous decoder loop to release GPU hardware decoder slots
      await Promise.race([
        prevVideo.catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 120))
      ]);
      if (token !== this.runToken || !this.isPlaying || signal.aborted) return;

      let firstFrame = true;
      const iter = videoSink.samples(startSec, undefined, { verifyKeyPackets: true });
      this.activeVideoIter = iter;

      try {
        for await (const sample of iter) {
          try {
            if (token !== this.runToken || !this.isPlaying || signal.aborted) return;
            const target = sample.timestamp;

            if (firstFrame) {
              firstFrame = false;
              this.callbacks.onSnapshot({ isBuffering: false });
              // Avoid stalling if the container starts at a non-zero PTS or sparse GOP
              if (target > startSec + 0.25 || target < startSec - 1.5) {
                this.startClock(target);
              }
            }

            while (token === this.runToken && this.isPlaying && !signal.aborted) {
              const now = this.readClock();
              const deltaMs = ((target - now) / this.playbackRate) * 1000;
              if (deltaMs <= 4) break;
              // Re-anchor instead of stalling on large timestamp gaps
              if (deltaMs > 1500) {
                this.startClock(target);
                break;
              }
              await sleepAbortable(Math.min(deltaMs, 40), signal);
            }

            if (token !== this.runToken || !this.isPlaying || signal.aborted) return;
            this.drawSample(sample);
            this.currentTime = target;
            void this.subtitles.renderAt(target, this.videoWidth, this.videoHeight);
          } finally {
            sample.close();
          }
        }

        if (token === this.runToken && this.isPlaying && !signal.aborted) {
          this.isPlaying = false;
          this.cancelActiveLoops();
          this.callbacks.onSnapshot({
            isPlaying: false,
            isBuffering: false,
            currentTime: this.duration || this.currentTime
          });
          this.callbacks.onEnded();
        }
      } catch (err) {
        if (token !== this.runToken || signal.aborted) return;
        // Clear self-promise before escalating so cancelActiveLoopsAndWait doesn't wait on itself
        if (this.activeVideoIter === iter) {
          this.activeVideoIter = null;
        }
        this.videoLoopDone = Promise.resolve();
        const escalated = await this.tryEscalateDecoder(this.currentTime, token, true);
        if (escalated) return;

        this.isPlaying = false;
        this.cancelActiveLoops();
        this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false });
        this.callbacks.onError(err instanceof Error ? err.message : 'WebCodecs playback failed.');
      } finally {
        if (this.activeVideoIter === iter) {
          this.activeVideoIter = null;
        }
        void iter.return(undefined).catch(() => undefined);
      }
    })();

    if (audioTrack) {
      const audioCtx = this.ensureAudioContext();
      const gain = this.gainNode;
      if (audioCtx && gain) {
        this.audioLoopDone = (async () => {
          await Promise.race([
            prevAudio.catch(() => undefined),
            new Promise<void>((resolve) => setTimeout(resolve, 120))
          ]);
          if (token !== this.runToken || !this.isPlaying || signal.aborted) return;

          await resumeAudioContextBounded(audioCtx, 250);
          if (token !== this.runToken || !this.isPlaying || signal.aborted) return;

          const audioSink = new mbModule.AudioBufferSink(audioTrack);
          const iter = audioSink.buffers(startSec);
          this.activeAudioIter = iter;
          const anchorCtxTime = audioCtx.currentTime + 0.05;

          try {
            for await (const chunk of iter) {
              if (token !== this.runToken || !this.isPlaying || signal.aborted) return;
              const offsetSec = (chunk.timestamp - startSec) / this.playbackRate;
              const scheduleAt = anchorCtxTime + offsetSec;
              if (scheduleAt + chunk.duration < audioCtx.currentTime) {
                continue;
              }
              while (
                token === this.runToken &&
                this.isPlaying &&
                !signal.aborted &&
                scheduleAt - audioCtx.currentTime > 1.5
              ) {
                await sleepAbortable(60, signal);
              }
              if (token !== this.runToken || !this.isPlaying || signal.aborted) return;

              const node = audioCtx.createBufferSource();
              node.buffer = chunk.buffer;
              node.playbackRate.value = this.playbackRate;
              node.connect(gain);
              node.onended = () => {
                this.activeAudioSources.delete(node);
                node.disconnect();
              };
              this.activeAudioSources.add(node);
              node.start(Math.max(audioCtx.currentTime, scheduleAt));
            }
          } catch {
            // Audio failure should not crash video playback
          } finally {
            if (this.activeAudioIter === iter) {
              this.activeAudioIter = null;
            }
            void iter.return(undefined).catch(() => undefined);
          }
        })();
      }
    }

    this.cancelRaf();
    const tick = () => {
      if (token !== this.runToken || !this.isPlaying || signal.aborted) return;
      const now = Math.min(this.duration || Number.MAX_SAFE_INTEGER, this.readClock());
      this.callbacks.onSnapshot({ currentTime: now });
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private cancelRaf(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  async play(): Promise<void> {
    if (!this.videoTrack || this.isPlaying) return;
    if (this.duration > 0 && this.currentTime >= this.duration - 0.1) {
      this.currentTime = 0;
    }
    const token = ++this.runToken;
    this.isPlaying = true;
    this.callbacks.onSnapshot({ isPlaying: true, isBuffering: false });
    this.startPlaybackLoops(this.currentTime, token);
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.currentTime = this.readClock();
    this.isPlaying = false;
    this.runToken += 1;
    this.cancelActiveLoops();
    this.callbacks.onSnapshot({ isPlaying: false, isBuffering: false, currentTime: this.currentTime });
  }

  seek(seconds: number): void {
    const max = this.duration > 0 ? this.duration : Number.MAX_SAFE_INTEGER;
    const clamped = Math.max(0, Math.min(max, seconds));
    this.currentTime = clamped;
    this.callbacks.onSnapshot({ currentTime: clamped });

    if (this.isPlaying) {
      const token = ++this.runToken;
      this.startPlaybackLoops(clamped, token);
    } else {
      const token = ++this.runToken;
      void this.renderSingleFrame(clamped, token);
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : this.volume));
    if (this.gainNode) {
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode) {
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
    }
  }

  setPlaybackRate(rate: number): void {
    const clamped = Math.max(0.25, Math.min(4, rate));
    if (this.playbackRate === clamped) return;
    const wasPlaying = this.isPlaying;
    const now = this.readClock();
    this.playbackRate = clamped;
    this.callbacks.onSnapshot({ playbackRate: this.playbackRate });
    if (wasPlaying) {
      this.currentTime = now;
      const token = ++this.runToken;
      this.startPlaybackLoops(now, token);
    }
  }

  setVideoFit(fit: VideoFit): void {
    this.videoFit = fit;
    if (this.canvas) {
      this.canvas.style.objectFit = fit;
    }
  }

  supportsPip(): boolean {
    return false;
  }

  getVideoElement(): HTMLVideoElement | null {
    return null;
  }

  private cleanupInput(): void {
    if (this.input) {
      try {
        this.input.dispose();
      } catch {
        // Ignore dispose errors
      }
      this.input = null;
    }
    this.videoTrack = null;
    this.audioTrack = null;
    this.currentTrackIsHevc = false;
    this.decoderTier = 'auto';
    this.softwareFallbackAttempted = false;
    this.wasmFallbackAttempted = false;
    this.warningEmittedForTrack = false;
  }

  stop(): void {
    this.runToken += 1;
    this.isPlaying = false;
    this.currentTime = 0;
    this.duration = 0;
    this.cancelActiveLoops();
    this.cleanupInput();
    void this.subtitles.destroy();
    if (this.ctx && this.canvas) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  destroy(): void {
    this.stop();
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
      this.gainNode = null;
    }
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.canvas = null;
    }
    this.ctx = null;
    if (this.host) {
      this.host.replaceChildren();
    }
  }
}
