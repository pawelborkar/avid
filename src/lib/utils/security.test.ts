import { describe, it, expect } from 'vitest';
import {
  isSafeHttpsUrl,
  isSafeProxyUrl,
  parseTrackDragPayload,
  redactSecrets,
  safeJsonParse,
  sanitizePlaylist,
  sanitizeSettings,
  sanitizeYouTubeSearchResult,
  toSafeCssBackgroundUrl
} from './security';
import { DEFAULT_SETTINGS } from '../types/media';

describe('security utilities', () => {
  it('strips prototype-pollution keys in safeJsonParse', () => {
    const poisoned = '{"kind":"track","trackId":"t1","sourcePlaylistId":"p1","__proto__":{"polluted":true},"constructor":{"prototype":{"evil":1}}}';
    const parsed = safeJsonParse(poisoned) as Record<string, unknown>;
    expect(parsed).toEqual({ kind: 'track', trackId: 't1', sourcePlaylistId: 'p1' });
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(parsed, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(parsed, 'constructor')).toBe(false);
  });

  it('validates drag payloads strictly', () => {
    expect(
      parseTrackDragPayload(
        JSON.stringify({ kind: 'track', trackId: 't-1', sourcePlaylistId: 'p-1' })
      )
    ).toEqual({ kind: 'track', trackId: 't-1', sourcePlaylistId: 'p-1' });

    expect(parseTrackDragPayload('{bad json')).toBeNull();
    expect(parseTrackDragPayload(JSON.stringify({ kind: 'track', trackId: 123, sourcePlaylistId: 'p' }))).toBeNull();
    expect(parseTrackDragPayload(JSON.stringify({ kind: 'other', trackId: 'a', sourcePlaylistId: 'b' }))).toBeNull();
    expect(
      parseTrackDragPayload(
        JSON.stringify({ kind: 'track', trackId: 'a'.repeat(200), sourcePlaylistId: 'b' })
      )
    ).toBeNull();
  });

  it('blocks SVG, quote breakout, and non-raster custom wallpaper CSS URLs', () => {
    const validJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    expect(toSafeCssBackgroundUrl(validJpeg)).toBe(`url("${validJpeg}")`);

    // SVG with script payload
    expect(toSafeCssBackgroundUrl('data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Pjwvc2NyaXB0Pjwvc3ZnPg==')).toBeNull();
    // CSS quote breakout / exfiltration attempt
    expect(toSafeCssBackgroundUrl('data:image/jpeg;base64,aaa");background:url("https://evil.example/x')).toBeNull();
    expect(toSafeCssBackgroundUrl('https://evil.example/tracker.png')).toBeNull();
    expect(toSafeCssBackgroundUrl('javascript:alert(1)')).toBeNull();
  });

  it('sanitizes persisted settings and rejects unknown/out-of-range values', () => {
    const cleaned = sanitizeSettings({
      appTitle: 'X'.repeat(300),
      backgroundPreset: 'non-existent',
      customBackgroundUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
      blurPx: 999,
      surfaceOpacity: -5,
      backdropDim: 4,
      accentColor: 'red;position:fixed',
      playbackRate: 42,
      videoFit: 'stretch',
      volume: 2.5,
      muted: 'yes'
    });

    expect(cleaned.appTitle.length).toBe(80);
    expect(cleaned.backgroundPreset).toBe(DEFAULT_SETTINGS.backgroundPreset);
    expect(cleaned.customBackgroundUrl).toBeNull();
    expect(cleaned.recentCustomBackgrounds).toEqual([]);
    expect(cleaned.blurPx).toBe(40);
    expect(cleaned.surfaceOpacity).toBe(0.18);
    expect(cleaned.backdropDim).toBe(0.82);
    expect(cleaned.accentColor).toBe(DEFAULT_SETTINGS.accentColor);
    expect(cleaned.playbackRate).toBe(1);
    expect(cleaned.videoFit).toBe('contain');
    expect(cleaned.volume).toBe(1);
    expect(cleaned.muted).toBe(false);
  });

  it('deduplicates, validates, and caps recentCustomBackgrounds at 4', () => {
    const img = (c: string) => `data:image/jpeg;base64,${c}`;
    const cleaned = sanitizeSettings({
      customBackgroundUrl: img('EEEE'),
      recentCustomBackgrounds: [
        img('AAAA'),
        'data:image/svg+xml;base64,PHN2Zz4=',
        img('BBBB'),
        img('AAAA'),
        img('CCCC'),
        img('DDDD'),
        img('FFFF')
      ]
    });

    expect(cleaned.recentCustomBackgrounds).toEqual([
      img('EEEE'),
      img('AAAA'),
      img('BBBB'),
      img('CCCC')
    ]);
  });

  it('sanitizes playlists and rejects unsafe YouTube URLs/thumbnails', () => {
    const pl = sanitizePlaylist({
      id: 'pl-1',
      name: 'My List',
      createdAt: 100,
      items: [
        {
          id: 'yt-1',
          source: 'youtube',
          youtubeId: 'aqz-KE-bpKQ',
          title: 'Big Buck Bunny',
          channel: 'Blender',
          thumbnail: 'javascript:alert(1)',
          duration: 120,
          lastPosition: 5,
          addedAt: 100
        },
        {
          id: 'yt-bad',
          source: 'youtube',
          youtubeId: 'bad"><script>',
          title: 'Evil'
        }
      ]
    });

    expect(pl?.items).toHaveLength(1);
    expect(pl?.items[0]?.thumbnail).toBe('https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg');
  });

  it('validates URLs, proxy origins, search results, and redacts API keys from errors', () => {
    expect(isSafeHttpsUrl('https://i.ytimg.com/vi/abc/hqdefault.jpg')).toBe(true);
    expect(isSafeHttpsUrl('http://insecure.example/a.jpg')).toBe(false);
    expect(isSafeHttpsUrl('javascript:alert(1)')).toBe(false);

    expect(isSafeProxyUrl('https://proxy.example.com/search')).toBe(true);
    expect(isSafeProxyUrl('http://localhost:8787/search')).toBe(true);
    expect(isSafeProxyUrl('http://evil.example.com/search')).toBe(false);

    expect(
      sanitizeYouTubeSearchResult({
        type: 'video',
        videoId: 'aqz-KE-bpKQ',
        title: 'Demo',
        channel: 'Ch',
        thumbnail: 'javascript:alert(1)'
      })?.thumbnail
    ).toBe('https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg');

    const secret = 'AIzaFakeSecretKey123456789012345678';
    const leaked = `GET https://www.googleapis.com/youtube/v3/search?q=hi&key=${secret} failed`;
    expect(redactSecrets(leaked, secret)).not.toContain(secret);
    expect(redactSecrets(leaked, secret)).toContain('[REDACTED]');
  });
});
