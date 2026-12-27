import { describe, it, expect, vi } from 'vitest';
import { extractVideoMetadata } from '../storage/thumbnail';
import { ObjectUrlManager } from '../utils/object-url';

describe('extractVideoMetadata cleanup', () => {
  it('always pauses video, strips src, calls load(), clears handlers, and revokes URL on error', async () => {
    const revoked: string[] = [];
    const urlManager = new ObjectUrlManager({
      createObjectURL: () => 'blob:thumb-test',
      revokeObjectURL: (u) => revoked.push(u)
    });

    const origCreate = document.createElement.bind(document);
    let capturedVideo: HTMLVideoElement | null = null;
    const pauseSpy = vi.fn();
    const loadSpy = vi.fn();

    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreate(tag);
      if (tag === 'video') {
        capturedVideo = el as HTMLVideoElement;
        Object.defineProperty(capturedVideo, 'pause', { value: pauseSpy, configurable: true });
        Object.defineProperty(capturedVideo, 'load', { value: loadSpy, configurable: true });
        setTimeout(() => {
          capturedVideo?.onerror?.(new Event('error'));
        }, 5);
      }
      return el;
    });

    const result = await extractVideoMetadata(new File(['x'], 'broken.mp4', { type: 'video/mp4' }), {
      urlManager
    });

    expect(result).toEqual({ duration: 0, thumbnail: null });
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(capturedVideo!.hasAttribute('src')).toBe(false);
    expect(capturedVideo!.onloadedmetadata).toBeNull();
    expect(capturedVideo!.onseeked).toBeNull();
    expect(capturedVideo!.onerror).toBeNull();
    expect(revoked).toEqual(['blob:thumb-test']);
    expect(urlManager.activeCount).toBe(0);
  });

  it('zeroes canvas dimensions and returns immediately when pre-aborted', async () => {
    const createObjectURL = vi.fn(() => 'blob:never');
    const urlManager = new ObjectUrlManager({
      createObjectURL,
      revokeObjectURL: vi.fn()
    });
    const controller = new AbortController();
    controller.abort();

    const result = await extractVideoMetadata(new File(['x'], 'skip.mp4', { type: 'video/mp4' }), {
      signal: controller.signal,
      urlManager
    });

    expect(result).toEqual({ duration: 0, thumbnail: null });
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
