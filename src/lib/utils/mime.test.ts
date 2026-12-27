import { describe, it, expect } from 'vitest';
import { inferVideoMimeType, isSupportedVideoFile } from './mime';

describe('isSupportedVideoFile', () => {
  it('accepts video MIME types and known extensions', () => {
    expect(isSupportedVideoFile({ name: 'clip.bin', type: 'video/mp4' })).toBe(true);
    expect(isSupportedVideoFile({ name: 'clip.mov', type: '' })).toBe(true);
    expect(isSupportedVideoFile({ name: 'clip.mkv', type: '' })).toBe(true);
    expect(isSupportedVideoFile({ name: 'clip.webm', type: '' })).toBe(true);
    expect(isSupportedVideoFile({ name: 'doc.pdf', type: 'application/pdf' })).toBe(false);
    expect(isSupportedVideoFile(null)).toBe(false);
  });
});

describe('inferVideoMimeType', () => {
  it('normalizes quicktime and infers from extension', () => {
    expect(inferVideoMimeType('clip.mov', 'video/quicktime')).toBe('video/mp4');
    expect(inferVideoMimeType('clip.mp4', '')).toBe('video/mp4');
    expect(inferVideoMimeType('clip.webm', '')).toBe('video/webm');
    expect(inferVideoMimeType('clip.mkv', '')).toBe('video/webm');
    expect(inferVideoMimeType('clip.ogv', '')).toBe('video/ogg');
    expect(inferVideoMimeType('clip.custom', 'video/x-custom')).toBe('video/x-custom');
  });
});
