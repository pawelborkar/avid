import { describe, it, expect } from 'vitest';
import { createTrackDragData, extractTrackDragData, isTrackDragData } from './dnd';

describe('dnd track payload helpers', () => {
  it('round-trips valid symbol-scoped track drag data', () => {
    const data = createTrackDragData({ trackId: 't1', sourcePlaylistId: 'p1', sourceIndex: 2 });
    expect(isTrackDragData(data)).toBe(true);
    expect(extractTrackDragData(data)).toEqual({
      trackId: 't1',
      sourcePlaylistId: 'p1',
      sourceIndex: 2
    });
  });

  it('rejects plain objects without the private symbol (spoof protection)', () => {
    const forged = { trackId: 't1', sourcePlaylistId: 'p1', sourceIndex: 0 };
    expect(isTrackDragData(forged)).toBe(false);
    expect(extractTrackDragData(forged)).toBeNull();
    expect(extractTrackDragData(null)).toBeNull();
  });

  it('rejects malformed payloads even with the symbol', () => {
    const bad = createTrackDragData({ trackId: '', sourcePlaylistId: 'p1', sourceIndex: -1 });
    expect(extractTrackDragData(bad)).toBeNull();
  });
});
