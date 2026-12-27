import { describe, it, expect, vi } from 'vitest';
import { ObjectUrlManager } from './object-url';

describe('ObjectUrlManager', () => {
  it('enforces 1:1 create/revoke parity and ignores duplicate revokes', () => {
    let seq = 0;
    const createObjectURL = vi.fn(() => `blob:item-${++seq}`);
    const revokeObjectURL = vi.fn();
    const mgr = new ObjectUrlManager({ createObjectURL, revokeObjectURL });

    const blob = new Blob(['a'], { type: 'video/mp4' });
    const url = mgr.create(blob, 'playback');
    expect(mgr.activeCount).toBe(1);
    expect(mgr.has(url)).toBe(true);

    expect(mgr.revoke(url)).toBe(true);
    expect(mgr.revoke(url)).toBe(false);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:item-1');
    expect(mgr.activeCount).toBe(0);
  });

  it('replaces previous URL atomically and revokes by owner or all', () => {
    let seq = 0;
    const revoked: string[] = [];
    const mgr = new ObjectUrlManager({
      createObjectURL: () => `blob:u-${++seq}`,
      revokeObjectURL: (u) => revoked.push(u)
    });

    const b = new Blob(['x']);
    const first = mgr.create(b, 'playback');
    const second = mgr.replace(first, b, 'playback');
    expect(revoked).toEqual([first]);
    expect(mgr.has(second)).toBe(true);

    const thumb1 = mgr.create(b, 'thumb');
    const thumb2 = mgr.create(b, 'thumb');
    expect(mgr.revokeByOwner('thumb')).toBe(2);
    expect(revoked).toContain(thumb1);
    expect(revoked).toContain(thumb2);
    expect(mgr.activeCount).toBe(1);

    expect(mgr.revokeAll()).toBe(1);
    expect(revoked).toContain(second);
    expect(mgr.activeCount).toBe(0);
  });
});
