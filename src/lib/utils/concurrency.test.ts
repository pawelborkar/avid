import { describe, it, expect } from 'vitest';
import { mapWithConcurrency } from './concurrency';

describe('mapWithConcurrency', () => {
  it('never exceeds the configured concurrency cap and preserves item order', async () => {
    let active = 0;
    let peak = 0;

    const results = await mapWithConcurrency([10, 20, 30, 40, 50], 2, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return item * 2;
    });

    expect(peak).toBeLessThanOrEqual(2);
    expect(results).toEqual([20, 40, 60, 80, 100]);
  });

  it('stops dispatching new work when AbortSignal fires', async () => {
    const controller = new AbortController();
    let started = 0;

    await mapWithConcurrency(
      [1, 2, 3, 4, 5],
      1,
      async (item) => {
        started += 1;
        if (item === 2) controller.abort();
        return item;
      },
      controller.signal
    );

    expect(started).toBe(2);
  });
});
