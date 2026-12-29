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

  it('drops late video frames when behind the audio master clock and always closes samples', async () => {
    const originalAudioContext = (window as Window & { AudioContext?: unknown }).AudioContext;
    let fakeCtxTime = 1.0;
    const startedCalls: Array<{ when: number; offset?: number }> = [];

    class FakeAudioBufferSourceNode {
      buffer: unknown = null;
      playbackRate = { value: 1 };
      onended: (() => void) | null = null;
      connect = vi.fn();
      disconnect = vi.fn();
      stop = vi.fn();
      start = vi.fn((when = 0, offset?: number) => {
        startedCalls.push({ when, offset });
      });
    }

    class FakeAudioContext {
      state: AudioContextState = 'running';
      get currentTime() {
        return fakeCtxTime;
      }
      resume = vi.fn(async () => {
        this.state = 'running';
      });
      close = vi.fn(async () => {
        this.state = 'closed';
      });
      destination = {};
      createGain = () => ({ gain: { value: 1 }, connect: vi.fn() });
      createBufferSource = () => new FakeAudioBufferSourceNode();
    }

    (window as Window & { AudioContext?: unknown }).AudioContext = FakeAudioContext;

    try {
      const drawnTimestamps: number[] = [];
      const closedTimestamps: number[] = [];
      const makeSample = (ts: number) => ({
        timestamp: ts,
        duration: 0.04,
        displayWidth: 640,
        displayHeight: 360,
        draw: vi.fn(() => {
          drawnTimestamps.push(ts);
        }),
        close: vi.fn(() => {
          closedTimestamps.push(ts);
        })
      });

      const fakeModule = {
        Input: class {
          computeDuration = vi.fn(async () => 10);
          getPrimaryVideoTrack = vi.fn(async () => ({
            canDecode: vi.fn(async () => true),
            displayWidth: 640,
            displayHeight: 360
          }));
          getPrimaryAudioTrack = vi.fn(async () => ({
            canDecode: vi.fn(async () => true)
          }));
          dispose = vi.fn();
        },
        ALL_FORMATS: [],
        BlobSource: class {},
        VideoSampleSink: class {
          async getSample() {
            return makeSample(0);
          }
          async *samples() {
            // Frame 0 draws as first frame, then jump audio clock ahead to 0.30s
            // so frames 0.04, 0.08, 0.12 are late and must be dropped while 0.30 draws.
            yield makeSample(0);
            fakeCtxTime = 1.35; // anchorCtxTime was 1.05 -> audio media time is now 0.30s
            yield makeSample(0.04);
            yield makeSample(0.08);
            yield makeSample(0.12);
            yield makeSample(0.30);
          }
        },
        AudioBufferSink: class {
          async *buffers() {
            yield { buffer: {} as AudioBuffer, timestamp: 0, duration: 1.0 };
          }
        }
      };

      const ended = new Promise<void>((resolve) => {
        const adapter = new WebCodecsAdapter(
          {
            onSnapshot: vi.fn(),
            onEnded: () => resolve(),
            onError: vi.fn()
          },
          async () => fakeModule
        );
        const host = document.createElement('div');
        mockCanvas2d();
        adapter.mount(host);
        void adapter.load({
          src: 'blob:sync',
          file: new File(['mkv'], 'hevc-sync.mkv', { type: 'video/x-matroska' }),
          autoplay: true,
          startSeconds: 0
        }).then(() => {
          // Ensure cleanup runs after ended resolves
          void ended.then(() => adapter.destroy());
        });
      });

      await ended;

      // Preview frame (0) + playback first frame (0) + caught-up frame (0.30) drawn;
      // late frames 0.04, 0.08, 0.12 were dropped!
      expect(drawnTimestamps).not.toContain(0.04);
      expect(drawnTimestamps).not.toContain(0.08);
      expect(drawnTimestamps).not.toContain(0.12);
      expect(drawnTimestamps).toContain(0.30);
      // Every sample was still properly closed to prevent GPU/RAM leaks
      expect(closedTimestamps).toEqual(expect.arrayContaining([0, 0.04, 0.08, 0.12, 0.30]));
      expect(startedCalls.length).toBeGreaterThanOrEqual(1);
    } finally {
      if (originalAudioContext === undefined) {
        delete (window as Window & { AudioContext?: unknown }).AudioContext;
      } else {
        (window as Window & { AudioContext?: unknown }).AudioContext = originalAudioContext;
      }
    }
  });

  it('schedules partially late audio chunks with sample-accurate offset and respects playbackRate', async () => {
    const originalAudioContext = (window as Window & { AudioContext?: unknown }).AudioContext;
    const fakeCtxTime = 2.0;
    const startedCalls: Array<{ when: number; offset?: number; rate: number }> = [];

    class FakeAudioBufferSourceNode {
      buffer: unknown = null;
      playbackRate = { value: 1 };
      onended: (() => void) | null = null;
      connect = vi.fn();
      disconnect = vi.fn();
      stop = vi.fn();
      start = vi.fn((when = 0, offset?: number) => {
        startedCalls.push({ when, offset, rate: this.playbackRate.value });
      });
    }

    class FakeAudioContext {
      state: AudioContextState = 'running';
      currentTime = fakeCtxTime;
      resume = vi.fn(async () => undefined);
      close = vi.fn(async () => undefined);
      destination = {};
      createGain = () => ({ gain: { value: 1 }, connect: vi.fn() });
      createBufferSource = () => new FakeAudioBufferSourceNode();
    }

    (window as Window & { AudioContext?: unknown }).AudioContext = FakeAudioContext;

    try {
      const fakeModule = {
        Input: class {
          computeDuration = vi.fn(async () => 10);
          getPrimaryVideoTrack = vi.fn(async () => ({
            canDecode: vi.fn(async () => true),
            displayWidth: 640,
            displayHeight: 360
          }));
          getPrimaryAudioTrack = vi.fn(async () => ({
            canDecode: vi.fn(async () => true)
          }));
          dispose = vi.fn();
        },
        ALL_FORMATS: [],
        BlobSource: class {},
        VideoSampleSink: class {
          async getSample() {
            return null;
          }
          async *samples() {
            yield {
              timestamp: 5.0,
              duration: 0.04,
              displayWidth: 640,
              displayHeight: 360,
              draw: vi.fn(),
              close: vi.fn()
            };
          }
        },
        AudioBufferSink: class {
          async *buffers() {
            // Chunk starts at 4.0s with duration 0.5s at playbackRate=2.0 -> expires at 4.25s (< 5.0s)
            yield { buffer: {} as AudioBuffer, timestamp: 4.0, duration: 0.5 };
            // Chunk starts at 4.8s with duration 0.5s at playbackRate=2.0 -> ends at 5.05s (> 5.0s)
            // Should be scheduled immediately with offset into the buffer!
            yield { buffer: {} as AudioBuffer, timestamp: 4.8, duration: 0.5 };
          }
        }
      };

      const ended = new Promise<void>((resolve) => {
        const adapter = new WebCodecsAdapter(
          {
            onSnapshot: vi.fn(),
            onEnded: () => resolve(),
            onError: vi.fn()
          },
          async () => fakeModule
        );
        const host = document.createElement('div');
        mockCanvas2d();
        adapter.mount(host);
        void adapter.load({
          src: 'blob:rate',
          file: new File(['mkv'], 'hevc-rate.mkv', { type: 'video/x-matroska' }),
          autoplay: true,
          startSeconds: 5.0,
          playbackRate: 2.0
        }).then(() => {
          void ended.then(() => adapter.destroy());
        });
      });

      await ended;

      // Only the second chunk should be scheduled (the first already expired at 2x speed)
      expect(startedCalls).toHaveLength(1);
      const call = startedCalls[0]!;
      expect(call.rate).toBe(2.0);
      expect(call.when).toBe(fakeCtxTime);
      expect(call.offset).toBeCloseTo(0.1, 2);
    } finally {
      if (originalAudioContext === undefined) {
        delete (window as Window & { AudioContext?: unknown }).AudioContext;
      } else {
        (window as Window & { AudioContext?: unknown }).AudioContext = originalAudioContext;
      }
    }
  });

  it('uses mediabunny UrlSource for external URLs without fetching the full blob', async () => {
    const urlSourceSpy = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const fakeModule = {
      Input: class {
        computeDuration = vi.fn(async () => 60);
        getPrimaryVideoTrack = vi.fn(async () => ({
          canDecode: vi.fn(async () => true),
          displayWidth: 1280,
          displayHeight: 720
        }));
        getPrimaryAudioTrack = vi.fn(async () => null);
        dispose = vi.fn();
      },
      ALL_FORMATS: [],
      BlobSource: class {},
      UrlSource: class {
        constructor(url: string) {
          urlSourceSpy(url);
        }
      },
      VideoSampleSink: class {
        async getSample() {
          return null;
        }
        async *samples() {
          // empty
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
      src: 'http://avid-media.localhost/ext-1',
      fileName: 'movie.mkv',
      mimeType: 'video/x-matroska',
      autoplay: false
    });

    expect(urlSourceSpy).toHaveBeenCalledWith('http://avid-media.localhost/ext-1');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(callbacks.onError).not.toHaveBeenCalled();
    adapter.destroy();
  });

  it('rejects HTTP 206 partial responses when falling back to fetch()', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), { status: 206 })
    );

    const fakeModule = {
      Input: class {
        computeDuration = vi.fn(async () => 0);
        getPrimaryVideoTrack = vi.fn(async () => null);
        getPrimaryAudioTrack = vi.fn(async () => null);
        dispose = vi.fn();
      },
      ALL_FORMATS: [],
      BlobSource: class {},
      VideoSampleSink: class {
        async getSample() {
          return null;
        }
        async *samples() {
          // empty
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
      src: 'http://avid-media.localhost/ext-2',
      fileName: 'large.mkv',
      autoplay: false
    });

    expect(callbacks.onError).toHaveBeenCalledWith(expect.stringContaining('partial response'));
    adapter.destroy();
  });
});
