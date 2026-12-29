import {
  MAX_PLAYLIST_NAME_LENGTH,
  MAX_SEARCH_RESULTS,
  isSafeHttpsUrl,
  isSafeProxyUrl,
  isValidYouTubePlaylistId,
  isValidYouTubeVideoId,
  redactSecrets,
  sanitizeString,
  sanitizeYouTubeSearchResult
} from './security';

export interface ParsedYouTubeInput {
  videoId: string | null;
  playlistId: string | null;
  isUrl: boolean;
}

export interface YouTubeOEmbedMeta {
  valid: boolean;
  videoId: string;
  title: string;
  channel: string;
  thumbnail: string;
}

export interface YouTubeSearchResult {
  type: 'video' | 'playlist';
  videoId: string | null;
  playlistId?: string;
  title: string;
  channel: string;
  duration?: string;
  thumbnail: string | null;
  countLabel?: string;
}

export interface YouTubeSearchProvider {
  readonly isConfigured: boolean;
  readonly providerLabel: string;
  search(query: string, mode: 'videos' | 'playlists'): Promise<YouTubeSearchResult[]>;
}

const VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_REGEX = /^[A-Za-z0-9_-]{10,64}$/;
const YOUTUBE_URL_PREFIX_REGEX = /^(https?:\/\/)?(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i;

const MAX_OEMBED_CACHE = 100;
const oEmbedCache = new Map<string, YouTubeOEmbedMeta>();

export function clearOEmbedCache(): void {
  oEmbedCache.clear();
}

export function getOEmbedCacheSize(): number {
  return oEmbedCache.size;
}

function setOEmbedCache(videoId: string, meta: YouTubeOEmbedMeta): void {
  if (oEmbedCache.has(videoId)) {
    oEmbedCache.delete(videoId);
  } else if (oEmbedCache.size >= MAX_OEMBED_CACHE) {
    const oldestKey = oEmbedCache.keys().next().value;
    if (oldestKey !== undefined) {
      oEmbedCache.delete(oldestKey);
    }
  }
  oEmbedCache.set(videoId, meta);
}

export function parseYouTubeInput(raw: string): ParsedYouTubeInput {
  const str = raw.trim();
  if (!str) return { videoId: null, playlistId: null, isUrl: false };

  let videoId: string | null = null;
  let playlistId: string | null = null;
  let isUrl = false;

  if (YOUTUBE_URL_PREFIX_REGEX.test(str)) {
    isUrl = true;
    try {
      const normalized = str.startsWith('http://') || str.startsWith('https://') ? str : `https://${str}`;
      const url = new URL(normalized);
      const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '').toLowerCase();

      if (host === 'youtu.be') {
        const seg = url.pathname.split('/').filter(Boolean)[0];
        if (seg && VIDEO_ID_REGEX.test(seg)) {
          videoId = seg;
        }
      } else if (host === 'youtube.com') {
        const vParam = url.searchParams.get('v');
        if (vParam && VIDEO_ID_REGEX.test(vParam)) {
          videoId = vParam;
        } else {
          const match = url.pathname.match(/\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
          if (match?.[1]) {
            videoId = match[1];
          }
        }
      }

      const listParam = url.searchParams.get('list');
      if (listParam && PLAYLIST_ID_REGEX.test(listParam)) {
        playlistId = listParam;
      }
    } catch {
      return { videoId: null, playlistId: null, isUrl: true };
    }
  } else if (VIDEO_ID_REGEX.test(str)) {
    videoId = str;
  }

  return { videoId, playlistId, isUrl };
}

export function getYouTubeThumbnailUrl(videoId: string): string {
  const safeId = isValidYouTubeVideoId(videoId) ? videoId : '';
  return `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`;
}

export function getYouTubeWatchUrl(videoId: string): string {
  const safeId = isValidYouTubeVideoId(videoId) ? videoId : '';
  return `https://www.youtube.com/watch?v=${safeId}`;
}

export async function fetchYouTubeOEmbed(
  videoId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<YouTubeOEmbedMeta> {
  if (!isValidYouTubeVideoId(videoId)) {
    return {
      valid: false,
      videoId,
      title: 'Invalid YouTube Video',
      channel: 'YouTube',
      thumbnail: ''
    };
  }

  if (fetchImpl === fetch) {
    const cached = oEmbedCache.get(videoId);
    if (cached) {
      // Refresh LRU position
      setOEmbedCache(videoId, cached);
      return cached;
    }
  }

  const fallback: YouTubeOEmbedMeta = {
    valid: false,
    videoId,
    title: `YouTube Video (${videoId})`,
    channel: 'YouTube',
    thumbnail: getYouTubeThumbnailUrl(videoId)
  };

  try {
    const endpoint = `https://noembed.com/embed?url=${encodeURIComponent(getYouTubeWatchUrl(videoId))}`;
    const resp = await fetchImpl(endpoint, signal ? { signal } : undefined);
    if (!resp.ok) return fallback;
    const data = (await resp.json()) as {
      error?: string;
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    if (data && !data.error && typeof data.title === 'string' && data.title.trim()) {
      const safeThumb = isSafeHttpsUrl(data.thumbnail_url)
        ? data.thumbnail_url.trim()
        : fallback.thumbnail;
      const result: YouTubeOEmbedMeta = {
        valid: true,
        videoId,
        title: sanitizeString(data.title, 260, fallback.title),
        channel: sanitizeString(data.author_name, 140, 'YouTube'),
        thumbnail: safeThumb
      };
      if (fetchImpl === fetch) {
        setOEmbedCache(videoId, result);
      }
      return result;
    }
  } catch {
    // Graceful fallback (never leak internal error details)
  }
  return fallback;
}

export async function fetchYouTubePlaylistTitle(
  playlistId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<string | null> {
  if (!isValidYouTubePlaylistId(playlistId)) {
    return null;
  }

  try {
    const playlistUrl = `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`;
    const endpoint = `https://noembed.com/embed?url=${encodeURIComponent(playlistUrl)}`;
    const resp = await fetchImpl(endpoint, signal ? { signal } : undefined);
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      error?: string;
      title?: string;
    };
    if (data && !data.error && typeof data.title === 'string' && data.title.trim()) {
      const cleaned = sanitizeString(data.title, MAX_PLAYLIST_NAME_LENGTH, '');
      return cleaned || null;
    }
  } catch {
    // Graceful fallback if oEmbed is unreachable or aborted
  }
  return null;
}

export const YOUTUBE_API_KEY_STORAGE_KEY = 'avid_youtube_api_key';

export function getSavedYouTubeApiKey(): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    return (window.localStorage.getItem(YOUTUBE_API_KEY_STORAGE_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveYouTubeApiKey(apiKey: string): void {
  const trimmed = apiKey.trim();
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (trimmed) {
      window.localStorage.setItem(YOUTUBE_API_KEY_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(YOUTUBE_API_KEY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function clearSavedYouTubeApiKey(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(YOUTUBE_API_KEY_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function createEnvYouTubeSearchProvider(
  env: { VITE_YOUTUBE_API_KEY?: string; VITE_YOUTUBE_SEARCH_PROXY?: string } = import.meta.env
): YouTubeSearchProvider {
  return createYouTubeSearchProvider({ env });
}

export function createYouTubeSearchProvider(options?: {
  apiKey?: string;
  env?: { VITE_YOUTUBE_API_KEY?: string; VITE_YOUTUBE_SEARCH_PROXY?: string };
}): YouTubeSearchProvider {
  const env = options?.env ?? import.meta.env;
  const userApiKey = options?.apiKey?.trim() ?? '';
  const envApiKey = env.VITE_YOUTUBE_API_KEY?.trim() ?? '';
  const proxyUrl = env.VITE_YOUTUBE_SEARCH_PROXY?.trim() ?? '';

  if (proxyUrl && isSafeProxyUrl(proxyUrl) && !userApiKey) {
    return {
      isConfigured: true,
      providerLabel: 'Custom Search Proxy',
      async search(query, mode) {
        const type = mode === 'playlists' ? 'playlist' : 'video';
        const sep = proxyUrl.includes('?') ? '&' : '?';
        try {
          const resp = await fetch(`${proxyUrl}${sep}q=${encodeURIComponent(query)}&type=${type}`);
          if (!resp.ok) throw new Error('Search proxy returned an error.');
          const data = (await resp.json()) as { items?: unknown[] };
          const rawItems = Array.isArray(data.items) ? data.items : [];
          return rawItems
            .slice(0, MAX_SEARCH_RESULTS)
            .map((entry) => sanitizeYouTubeSearchResult(entry))
            .filter((entry): entry is YouTubeSearchResult => entry !== null);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Search proxy request failed.';
          throw new Error(redactSecrets(msg));
        }
      }
    };
  }

  const activeApiKey = userApiKey || envApiKey;
  if (activeApiKey) {
    return {
      isConfigured: true,
      providerLabel: userApiKey ? 'Your API Key' : 'YouTube Data API v3',
      async search(query, mode) {
        const type = mode === 'playlists' ? 'playlist' : 'video';
        const url =
          `https://www.googleapis.com/youtube/v3/search?part=snippet&maxResults=12` +
          `&type=${type}&q=${encodeURIComponent(query)}&key=${encodeURIComponent(activeApiKey)}`;
        try {
          const resp = await fetch(url);
          if (!resp.ok) {
            if (resp.status === 400) {
              throw new Error('Invalid API key. Double-check your YouTube Data API v3 key.');
            }
            if (resp.status === 403) {
              throw new Error(
                'API request denied (403). Ensure YouTube Data API v3 is enabled and quota is available.'
              );
            }
            throw new Error(`YouTube Data API request failed (${resp.status}).`);
          }
          const data = (await resp.json()) as {
            items?: Array<{
              id?: { videoId?: string; playlistId?: string };
              snippet?: {
                title?: string;
                channelTitle?: string;
                thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
              };
            }>;
          };
          const rawItems = Array.isArray(data.items) ? data.items : [];
          return rawItems
            .slice(0, MAX_SEARCH_RESULTS)
            .map((item): YouTubeSearchResult | null => {
              const snippet = item.snippet;
              if (!snippet?.title) return null;
              const rawThumb =
                snippet.thumbnails?.medium?.url ?? snippet.thumbnails?.default?.url ?? null;
              const sanitized = sanitizeYouTubeSearchResult({
                type: mode === 'playlists' ? 'playlist' : 'video',
                videoId: mode === 'playlists' ? null : item.id?.videoId,
                playlistId: mode === 'playlists' ? item.id?.playlistId : undefined,
                title: snippet.title,
                channel: snippet.channelTitle ?? 'YouTube',
                thumbnail: rawThumb,
                countLabel: mode === 'playlists' ? 'PLAYLIST' : undefined
              });
              return sanitized;
            })
            .filter((entry): entry is YouTubeSearchResult => entry !== null);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'YouTube Data API request failed.';
          throw new Error(redactSecrets(msg, activeApiKey));
        }
      }
    };
  }

  return {
    isConfigured: false,
    providerLabel: 'Unconfigured',
    async search() {
      return [];
    }
  };
}
