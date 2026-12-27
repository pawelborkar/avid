import { describe, it, expect, vi, afterEach } from 'vitest';
import { WebCodecsAdapter, shouldPreferWebCodecs } from './webcodecs-adapter';

function mockCanvas2d() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    clearRect: vi.fn()
  } as unknown as CanvasRenderingContext2D);
}

describe('WebCodecsAdapter', () => {
  afterEach(() => {
    delete (window as Window & { VideoDecoder?: unknown }).VideoDecoder;
  });

  it('prefers WebCodecs for .mkv/.mov/.m4v/.ts/.m2ts only when VideoDecoder is available', () => {
    expect(shouldPreferWebCodecs('movie.mkv', 'video/webm')).toBe(false);
    expect(shouldPreferWebCodecs('stream.ts', 'video/mp2t')).toBe(false);

    (window as Window & { VideoDecoder?: unknown }).VideoDecoder = class {};
    expect(shouldPreferWebCodecs('movie.mkv', 'video/webm')).toBe(true);
    expect(shouldPreferWebCodecs('clip.mov', 'video/mp4')).toBe(true);
    expect(shouldPreferWebCodecs('clip.m4v', 'video/mp4')).toBe(true);
    expect(shouldPreferWebCodecs('stream.ts', 'video/mp2t')).toBe(true);
    expect(shouldPreferWebCodecs('disc.m2ts', '')).toBe(true);
    expect(shouldPreferWebCodecs('clip.mp4', 'video/mp4')).toBe(false);
  });

  it('loads via mediabunny without fetch() when File is provided, verifies key packets, closes samples, and disposes cleanly', async () => {
    const closeSpy = vi.fn();
    const drawSpy = vi.fn();
    const disposeSpy = vi.fn();
    const getSampleSpy = vi.fn(async () => fakeSample);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const fakeSample = {
      timestamp: 0,
      duration: 0.04,
      displayWidth: 640,
      displayHeight: 360,
      draw: drawSpy,
      close: closeSpy
    };

    const fakeModule = {
      Input: class {
        computeDuration = vi.fn(async () => 45);
        getPrimaryVideoTrack = vi.fn(async () => ({
          canDecode: vi.fn(async () => true),
          displayWidth: 640,
          displayHeight: 360
        }));
        getPrimaryAudioTrack = vi.fn(async () => null);
        dispose = disposeSpy;
      },
      ALL_FORMATS: [],
      BlobSource: class {},
      VideoSampleSink: class {
        getSample = getSampleSpy;
        async *samples() {
          yield fakeSample;
        }
      },
      AudioBufferSink: class {
        async *buffers() {
          // empty
        }
      }
    };

    const callbacks = {
      onSnapshot: vi.fn(),
      onEnded: vi.fn(),
      onError: vi.fn()
    };

    const adapter = new WebCodecsAdapter(callbacks, async () => fakeModule);
    const host = document.createElement('div');
    mockCanvas2d();
    adapter.mount(host);
    expect(host.querySelector('canvas')).not.toBeNull();

    await adapter.load({
      src: 'blob:mkv',
      file: new File(['mkv'], 'movie.mkv', { type: 'video/x-matroska' }),
      autoplay: false,
      startSeconds: 0
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSampleSpy).toHaveBeenCalledWith(0, { verifyKeyPackets: true });
    expect(callbacks.onSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ duration: 45, currentTime: 0, isBuffering: false })
    );
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(drawSpy).toHaveBeenCalledWith(expect.anything(), 0, 0, 640, 360);

    adapter.destroy();
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(host.childElementCount).toBe(0);
  });

  it('activates WASM HEVC fallback when native WebCodecs rejects an HEVC track', async () => {
    let wasmRegistered = false;
    const hevcWasmLoader = vi.fn(async () => {
      wasmRegistered = true;
    });
    const fakeSample = {
      timestamp: 0,
      duration: 0.04,
      displayWidth: 1920,
      displayHeight: 1080,
      draw: vi.fn(),
      close: vi.fn()
    };

    const hevcTrack = {
      canDecode: vi.fn(async () => wasmRegistered),
      getCodec: vi.fn(async () => 'hevc'),
      displayWidth: 1920,
      displayHeight: 1080
    };

    const fakeModule = {
      Input: class {
        computeDuration = vi.fn(async () => 120);
        getPrimaryVideoTrack = vi.fn(async () => hevcTrack);
        getPrimaryAudioTrack = vi.fn(async () => ({ canDecode: vi.fn(async () => false) }));
        dispose = vi.fn();
      },
      ALL_FORMATS: [],
      BlobSource: class {},
      VideoSampleSink: class {
        async getSample() {
          return fakeSample;
        }
        async *samples() {
          yield fakeSample;
        }
      },
      AudioBufferSink: class {
        async *buffers() {
          // empty
        }
      }
    };

    const callbacks = {
      onSnapshot: vi.fn(),
      onEnded: vi.fn(),
      onError: vi.fn(),
      onWarning: vi.fn()
    };

    const adapter = new WebCodecsAdapter(callbacks, async () => fakeModule, hevcWasmLoader);
    const host = document.createElement('div');
    mockCanvas2d();
    adapter.mount(host);

    await adapter.load({
      src: 'blob:hevc',
      file: new File(['hevc'], 'movie.mkv', { type: 'video/x-matroska' }),
      autoplay: false
    });

    expect(hevcWasmLoader).toHaveBeenCalledWith({ force: true });
    expect(callbacks.onError).not.toHaveBeenCalled();
    expect(callbacks.onWarning).toHaveBeenCalledWith(expect.stringContaining('Audio codec'));
    expect(fakeSample.close).toHaveBeenCalledTimes(1);
    adapter.destroy();
  });

  it('escalates runtime HEVC decoder errors from auto -> prefer-software -> wasm-hevc', async () => {
    const sinkConfigs: Array<HardwareAcceleration | undefined> = [];
    const hevcWasmLoader = vi.fn(async () => undefined);
    const fakeSample = {
      timestamp: 0,
      duration: 0.04,
      displayWidth: 1280,
      displayHeight: 720,
      draw: vi.fn(),
      close: vi.fn()
    };

    const hevcTrack = {
      canDecode: vi.fn(async () => true),
      getCodec: vi.fn(async () => 'hevc'),
      displayWidth: 1280,
      displayHeight: 720
    };

    let attempt = 0;
    const fakeModule = {
      Input: class {
        computeDuration = vi.fn(async () => {
          throw new Error('Missing Cues');
        });
        getPrimaryVideoTrack = vi.fn(async () => hevcTrack);
        getPrimaryAudioTrack = vi.fn(async () => null);
        dispose = vi.fn();
      },
      ALL_FORMATS: [],
      BlobSource: class {},
      VideoSampleSink: class {
        constructor(_track: unknown, opts?: { hardwareAcceleration?: HardwareAcceleration }) {
          sinkConfigs.push(opts?.hardwareAcceleration);
        }
        async getSample() {
          attempt += 1;
          if (attempt <= 2) {
            throw new Error('Simulated GPU HEVC failure');
          }
          return fakeSample;
        }
        async *samples() {
          yield fakeSample;
        }
      },
      AudioBufferSink: class {
        async *buffers() {
          // empty
        }
      }
    };

    const callbacks = {
      onSnapshot: vi.fn(),
      onEnded: vi.fn(),
      onError: vi.fn()
    };

    const adapter = new WebCodecsAdapter(callbacks, async () => fakeModule, hevcWasmLoader);
    const host = document.createElement('div');
    mockCanvas2d();
    adapter.mount(host);

    await adapter.load({
      src: 'blob:hevc-fail',
      file: new File(['hevc'], 'hdr10.mkv', { type: 'video/x-matroska' }),
      autoplay: false
    });

    expect(sinkConfigs).toEqual(['no-preference', 'prefer-software', undefined]);
    expect(hevcWasmLoader).toHaveBeenCalledWith({ force: true });
    expect(callbacks.onError).not.toHaveBeenCalled();
    expect(fakeSample.draw).toHaveBeenCalledTimes(1);
    expect(callbacks.onSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ duration: 0, isBuffering: false })
    );
    adapter.destroy();
  });

  it('picks a secondary decodable video track when the primary track cannot decode', async () => {
    const coverArtTrack = {
      canDecode: vi.fn(async () => false),
      displayWidth: 500,
      displayHeight: 500
    };
    const mainTrack = {
      canDecode: vi.fn(async () => true),
      displayWidth: 1920,
      displayHeight: 1080
    };
    const fakeSample = {
      timestamp: 0,
      duration: 0.04,
      displayWidth: 1920,
      displayHeight: 1080,
      draw: vi.fn(),
      close: vi.fn()
    };

    const fakeModule = {
      Input: class {
        computeDuration = vi.fn(async () => 30);
        getPrimaryVideoTrack = vi.fn(async () => coverArtTrack);
        getVideoTracks = vi.fn(async () => [coverArtTrack, mainTrack]);
        getPrimaryAudioTrack = vi.fn(async () => null);
        dispose = vi.fn();
      },
      ALL_FORMATS: [],
      BlobSource: class {},
      VideoSampleSink: class {
        async getSample() {
          return fakeSample;
        }
        async *samples() {
          yield fakeSample;
        }
      },
      AudioBufferSink: class {
        async *buffers() {
          // empty
        }
      }
    };

    const callbacks = {
      onSnapshot: vi.fn(),
      onEnded: vi.fn(),
      onError: vi.fn()
    };

    const adapter = new WebCodecsAdapter(callbacks, async () => fakeModule);
    const host = document.createElement('div');
    mockCanvas2d();
    adapter.mount(host);

    await adapter.load({
      src: 'blob:multi',
      file: new File(['mkv'], 'multi.mkv', { type: 'video/x-matroska' }),
      autoplay: false
    });

    expect(coverArtTrack.canDecode).toHaveBeenCalled();
    expect(mainTrack.canDecode).toHaveBeenCalled();
    expect(callbacks.onError).not.toHaveBeenCalled();
    adapter.destroy();
  });
});
