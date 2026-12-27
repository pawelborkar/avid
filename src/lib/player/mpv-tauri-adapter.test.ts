import { describe, it, expect, vi } from 'vitest';
import { MpvTauriAdapter, type MpvBridge } from './mpv-tauri-adapter';

describe('MpvTauriAdapter', () => {
  it('reports unavailable gracefully outside Tauri runtime', async () => {
    const adapter = new MpvTauriAdapter(
      { onSnapshot: vi.fn(), onEnded: vi.fn(), onError: vi.fn() },
      vi.fn(),
      () => false
    );
    const status = await adapter.probeAvailability();
    expect(status.available).toBe(false);
    expect(adapter.isAvailable()).toBe(false);
  });

  it('probes, initializes, forwards events, commands, and unlistens cleanly on destroy', async () => {
    const listeners = new Map<string, (ev: { payload: unknown }) => void>();
    const unlistenFns = new Map<string, ReturnType<typeof vi.fn>>();

    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'mpv_status' || cmd === 'mpv_init') {
        return {
          available: true,
          initialized: cmd === 'mpv_init',
          dllPath: 'S:/lib/libmpv-2.dll',
          reason: null
        };
      }
      return undefined;
    });

    const listen = vi.fn(async (event: string, handler: (ev: { payload: unknown }) => void) => {
      listeners.set(event, handler);
      const un = vi.fn();
      unlistenFns.set(event, un);
      return un;
    });

    const bridge: MpvBridge = {
      invoke: invoke as MpvBridge['invoke'],
      listen: listen as MpvBridge['listen']
    };

    const callbacks = {
      onSnapshot: vi.fn(),
      onEnded: vi.fn(),
      onError: vi.fn()
    };

    const adapter = new MpvTauriAdapter(callbacks, async () => bridge, () => true);
    const host = document.createElement('div');
    adapter.mount(host);

    const status = await adapter.probeAvailability();
    expect(status.available).toBe(true);

    await adapter.load({
      src: 'S:/movies/demo.mkv',
      startSeconds: 12,
      autoplay: true,
      volume: 0.7,
      muted: false,
      playbackRate: 1.5,
      videoFit: 'cover'
    });

    expect(invoke).toHaveBeenCalledWith('mpv_init');
    expect(invoke).toHaveBeenCalledWith('mpv_load', {
      path: 'S:/movies/demo.mkv',
      startSeconds: 12,
      autoplay: true
    });

    listeners.get('mpv:snapshot')?.({ payload: { isPlaying: true, currentTime: 14, duration: 120 } });
    expect(callbacks.onSnapshot).toHaveBeenCalledWith({ isPlaying: true, currentTime: 14, duration: 120 });

    listeners.get('mpv:ended')?.({ payload: null });
    expect(callbacks.onEnded).toHaveBeenCalledTimes(1);

    listeners.get('mpv:error')?.({ payload: { message: 'Decode failed' } });
    expect(callbacks.onError).toHaveBeenCalledWith('Decode failed');

    adapter.destroy();
    for (const un of unlistenFns.values()) {
      expect(un).toHaveBeenCalledTimes(1);
    }
    expect(invoke).toHaveBeenCalledWith('mpv_destroy');
  });
});
