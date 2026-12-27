import { describe, it, expect } from 'vitest';
import { computeReorderIndex, reorderItems } from './reorder';

describe('computeReorderIndex', () => {
  it('moves item downward before and after targets', () => {
    expect(computeReorderIndex(0, 2, 'before', 4)).toBe(1);
    expect(computeReorderIndex(0, 2, 'after', 4)).toBe(2);
  });

  it('moves item upward before and after targets', () => {
    expect(computeReorderIndex(3, 1, 'before', 4)).toBe(1);
    expect(computeReorderIndex(3, 1, 'after', 4)).toBe(2);
  });

  it('returns null for no-op moves', () => {
    expect(computeReorderIndex(1, 1, 'before', 4)).toBeNull();
    expect(computeReorderIndex(1, 2, 'before', 4)).toBeNull();
    expect(computeReorderIndex(2, 1, 'after', 4)).toBeNull();
  });

  it('guards against out-of-bounds indices', () => {
    expect(computeReorderIndex(-1, 2, 'before', 4)).toBeNull();
    expect(computeReorderIndex(0, 10, 'after', 4)).toBeNull();
    expect(computeReorderIndex(0, 0, 'before', 1)).toBeNull();
  });
});

describe('reorderItems', () => {
  it('reorders an array accurately without mutating input', () => {
    const items = ['a', 'b', 'c', 'd'];
    expect(reorderItems(items, 0, 3, 'after')).toEqual(['b', 'c', 'd', 'a']);
    expect(reorderItems(items, 3, 0, 'before')).toEqual(['d', 'a', 'b', 'c']);
    expect(items).toEqual(['a', 'b', 'c', 'd']);
  });
});
