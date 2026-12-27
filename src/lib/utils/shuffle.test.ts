import { describe, it, expect } from 'vitest';
import { buildShuffleOrder, fisherYatesShuffle } from './shuffle';

describe('fisherYatesShuffle', () => {
  it('preserves all unique elements without mutating input', () => {
    const input = ['a', 'b', 'c', 'd', 'e'];
    const result = fisherYatesShuffle(input, () => 0.3);
    expect(result).toHaveLength(input.length);
    expect(new Set(result)).toEqual(new Set(input));
    expect(input).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('buildShuffleOrder', () => {
  it('keeps the pinned track at index 0 and preserves all unique IDs', () => {
    const items = [{ id: 't1' }, { id: 't2' }, { id: 't3' }, { id: 't4' }];
    const order = buildShuffleOrder(items, 't3', () => 0.5);
    expect(order[0]).toBe('t3');
    expect(order).toHaveLength(4);
    expect(new Set(order)).toEqual(new Set(['t1', 't2', 't3', 't4']));
  });
});
