import { describe, it, expect } from 'vitest';
import { cleanFileTitle, formatBytes, formatDuration, naturalSort, parseDuration } from './format';

describe('formatDuration', () => {
  it('formats m:ss and h:mm:ss', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(-5)).toBe('0:00');
    expect(formatDuration(Number.NaN)).toBe('0:00');
    expect(formatDuration(35)).toBe('0:35');
    expect(formatDuration(125)).toBe('2:05');
    expect(formatDuration(3661)).toBe('1:01:01');
  });
});

describe('parseDuration', () => {
  it('parses numbers, colon strings, and ISO 8601 durations', () => {
    expect(parseDuration(125.9)).toBe(125);
    expect(parseDuration(0)).toBe(0);
    expect(parseDuration(-10)).toBe(0);
    expect(parseDuration('4:13')).toBe(253);
    expect(parseDuration('1:02:05')).toBe(3725);
    expect(parseDuration('PT1H2M30S')).toBe(3750);
    expect(parseDuration('PT4M13S')).toBe(253);
    expect(parseDuration('')).toBe(0);
    expect(parseDuration('invalid')).toBe(0);
  });
});

describe('formatBytes', () => {
  it('formats human readable sizes', () => {
    expect(formatBytes(0)).toBe('');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(15 * 1024 * 1024)).toBe('15 MB');
  });
});

describe('cleanFileTitle', () => {
  it('strips extension and normalizes separators', () => {
    expect(cleanFileTitle('my_movie-part_01.mp4')).toBe('my movie part 01');
    expect(cleanFileTitle('.hidden')).toBe('.hidden');
  });
});

describe('naturalSort', () => {
  it('sorts numeric filenames naturally', () => {
    const files = ['ep10.mp4', 'ep2.mp4', 'ep1.mp4', 'ep20.mp4'];
    expect(naturalSort(files, (f) => f)).toEqual(['ep1.mp4', 'ep2.mp4', 'ep10.mp4', 'ep20.mp4']);
  });
});
