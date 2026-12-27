import { describe, it, expect, vi } from 'vitest';
import { fetchYouTubeOEmbed, fetchYouTubePlaylistTitle, parseYouTubeInput } from './youtube';

describe('parseYouTubeInput', () => {
  it('parses standard watch URLs', () => {
    expect(parseYouTubeInput('https://www.youtube.com/watch?v=aqz-KE-bpKQ')).toEqual({
      videoId: 'aqz-KE-bpKQ',
      playlistId: null,
      isUrl: true
    });
  });

  it('parses youtu.be short URLs', () => {
    expect(parseYouTubeInput('https://youtu.be/LXb3EKWsInQ?t=30')).toEqual({
      videoId: 'LXb3EKWsInQ',
      playlistId: null,
      isUrl: true
    });
  });

  it('parses Shorts URLs', () => {
    expect(parseYouTubeInput('https://youtube.com/shorts/jfKfPfyJRdk')).toEqual({
      videoId: 'jfKfPfyJRdk',
      playlistId: null,
      isUrl: true
    });
  });

  it('parses embed URLs', () => {
    expect(parseYouTubeInput('https://www.youtube.com/embed/YE7VzlLtp-4')).toEqual({
      videoId: 'YE7VzlLtp-4',
      playlistId: null,
      isUrl: true
    });
  });

  it('parses playlist-only URLs', () => {
    expect(
      parseYouTubeInput('https://www.youtube.com/playlist?list=PL6B3937A5D230E335')
    ).toEqual({
      videoId: null,
      playlistId: 'PL6B3937A5D230E335',
      isUrl: true
    });
  });

  it('parses watch + list combos', () => {
    expect(
      parseYouTubeInput('https://www.youtube.com/watch?v=aqz-KE-bpKQ&list=PL6B3937A5D230E335')
    ).toEqual({
      videoId: 'aqz-KE-bpKQ',
      playlistId: 'PL6B3937A5D230E335',
      isUrl: true
    });
  });

  it('parses raw 11-char video IDs', () => {
    expect(parseYouTubeInput('R6MlUcmOul8')).toEqual({
      videoId: 'R6MlUcmOul8',
      playlistId: null,
      isUrl: false
    });
  });

  it('rejects non-YouTube URLs and empty input', () => {
    expect(parseYouTubeInput('')).toEqual({ videoId: null, playlistId: null, isUrl: false });
    expect(parseYouTubeInput('https://vimeo.com/123456789')).toEqual({
      videoId: null,
      playlistId: null,
      isUrl: false
    });
    expect(parseYouTubeInput('not a url')).toEqual({
      videoId: null,
      playlistId: null,
      isUrl: false
    });
  });
});

describe('fetchYouTubeOEmbed', () => {
  it('returns parsed metadata on success', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      json: async () => ({
        title: 'Big Buck Bunny',
        author_name: 'Blender',
        thumbnail_url: 'https://example.com/thumb.jpg'
      })
    } as Response);

    const meta = await fetchYouTubeOEmbed('aqz-KE-bpKQ', mockFetch);
    expect(meta).toEqual({
      valid: true,
      videoId: 'aqz-KE-bpKQ',
      title: 'Big Buck Bunny',
      channel: 'Blender',
      thumbnail: 'https://example.com/thumb.jpg'
    });
  });

  it('returns fallback metadata on network failure', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'));
    const meta = await fetchYouTubeOEmbed('aqz-KE-bpKQ', mockFetch);
    expect(meta.valid).toBe(false);
    expect(meta.videoId).toBe('aqz-KE-bpKQ');
    expect(meta.title).toContain('aqz-KE-bpKQ');
  });
});

describe('fetchYouTubePlaylistTitle', () => {
  it('fetches and returns the playlist title via oEmbed', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      json: async () => ({ title: 'Lo-Fi Study Beats' })
    } as Response);

    const title = await fetchYouTubePlaylistTitle('PL4CFIoQ123456', mockFetch);
    expect(title).toBe('Lo-Fi Study Beats');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('returns null on invalid ID or failed request', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'));
    expect(await fetchYouTubePlaylistTitle('bad', mockFetch)).toBeNull();
    expect(await fetchYouTubePlaylistTitle('PL4CFIoQ123456', mockFetch)).toBeNull();
  });
});
