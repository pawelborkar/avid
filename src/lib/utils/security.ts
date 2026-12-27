import {
  ACCENT_PRESETS,
  BACKGROUND_PRESETS,
  DEFAULT_SETTINGS,
  MAX_RECENT_WALLPAPERS,
  SPEED_OPTIONS,
  type GlassSettings,
  type MediaItem,
  type Playlist,
  type TrackDragPayload
} from '../types/media';
import type { YouTubeSearchResult } from './youtube';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_REGEX = /^[A-Za-z0-9_-]{10,64}$/;
const SAFE_RASTER_DATA_URL_REGEX = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

export const MAX_APP_TITLE_LENGTH = 80;
export const MAX_PLAYLIST_NAME_LENGTH = 100;
export const MAX_CUSTOM_WALLPAPER_DATA_URL_CHARS = 2_200_000; // ~1.6 MB binary
export const MAX_THUMBNAIL_DATA_URL_CHARS = 180_000;
export const MAX_SEARCH_RESULTS = 25;

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

export function stripForbiddenKeys<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeys(item)) as unknown as T;
  }
  if (isPlainRecord(value)) {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      clean[key] = stripForbiddenKeys(val);
    }
    return clean as T;
  }
  return value;
}

/**
 * Safe JSON.parse that rejects prototype-pollution keys at every nesting level
 * and never throws on malformed input.
 */
export function safeJsonParse(raw: string): unknown {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 5_000_000) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw, (key, value: unknown) => {
      if (FORBIDDEN_KEYS.has(key)) {
        return undefined;
      }
      return value;
    });
    return stripForbiddenKeys(parsed);
  } catch {
    return null;
  }
}

export function isValidYouTubeVideoId(id: unknown): id is string {
  return typeof id === 'string' && VIDEO_ID_REGEX.test(id);
}

export function isValidYouTubePlaylistId(id: unknown): id is string {
  return typeof id === 'string' && PLAYLIST_ID_REGEX.test(id);
}

export function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeProxyUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const url = new URL(trimmed);
    if (url.protocol === 'https:') return true;
    if (
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isSafeRasterImageDataUrl(raw: unknown, maxChars = MAX_CUSTOM_WALLPAPER_DATA_URL_CHARS): raw is string {
  if (typeof raw !== 'string') return false;
  if (raw.length === 0 || raw.length > maxChars) return false;
  return SAFE_RASTER_DATA_URL_REGEX.test(raw);
}

export function isSafeThumbnailUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  return isSafeRasterImageDataUrl(raw, MAX_THUMBNAIL_DATA_URL_CHARS) || isSafeHttpsUrl(raw);
}

/**
 * Produces a safe CSS `url("...")` value ONLY for validated raster data URLs
 * or strict HTTPS URLs free of CSS quote/escape breakout characters.
 */
export function toSafeCssBackgroundUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (isSafeRasterImageDataUrl(raw)) {
    return `url("${raw}")`;
  }
  return null;
}

export function isValidAccentHex(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return ACCENT_PRESETS.some((preset) => preset.hex.toLowerCase() === value.toLowerCase());
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function sanitizeString(value: unknown, maxLength: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  // Strip C0 control characters except tab/space
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLength);
}

export function sanitizeSettings(raw: unknown): GlassSettings {
  if (!isPlainRecord(raw)) {
    return { ...DEFAULT_SETTINGS, recentCustomBackgrounds: [] };
  }

  const presetValid = BACKGROUND_PRESETS.some((p) => p.id === raw.backgroundPreset);
  const playbackRateRaw = typeof raw.playbackRate === 'number' ? raw.playbackRate : DEFAULT_SETTINGS.playbackRate;
  const rateValid = SPEED_OPTIONS.includes(playbackRateRaw as (typeof SPEED_OPTIONS)[number]);

  const customBackgroundUrl = isSafeRasterImageDataUrl(raw.customBackgroundUrl)
    ? raw.customBackgroundUrl
    : null;

  const recentCustomBackgrounds: string[] = [];
  if (Array.isArray(raw.recentCustomBackgrounds)) {
    for (const candidate of raw.recentCustomBackgrounds) {
      if (
        isSafeRasterImageDataUrl(candidate) &&
        !recentCustomBackgrounds.includes(candidate)
      ) {
        recentCustomBackgrounds.push(candidate);
        if (recentCustomBackgrounds.length >= MAX_RECENT_WALLPAPERS) break;
      }
    }
  }

  // Ensure an existing active custom wallpaper is preserved in recent history
  if (customBackgroundUrl && !recentCustomBackgrounds.includes(customBackgroundUrl)) {
    recentCustomBackgrounds.unshift(customBackgroundUrl);
    if (recentCustomBackgrounds.length > MAX_RECENT_WALLPAPERS) {
      recentCustomBackgrounds.length = MAX_RECENT_WALLPAPERS;
    }
  }

  return {
    appTitle: sanitizeString(raw.appTitle, MAX_APP_TITLE_LENGTH, DEFAULT_SETTINGS.appTitle),
    backgroundPreset: presetValid ? (raw.backgroundPreset as string) : DEFAULT_SETTINGS.backgroundPreset,
    customBackgroundUrl,
    recentCustomBackgrounds,
    blurPx: Math.round(clampNumber(raw.blurPx, 0, 40, DEFAULT_SETTINGS.blurPx)),
    surfaceOpacity: Number(clampNumber(raw.surfaceOpacity, 0.18, 0.85, DEFAULT_SETTINGS.surfaceOpacity).toFixed(2)),
    backdropDim: Number(clampNumber(raw.backdropDim, 0, 0.82, DEFAULT_SETTINGS.backdropDim).toFixed(2)),
    accentColor: isValidAccentHex(raw.accentColor)
      ? (raw.accentColor as string)
      : DEFAULT_SETTINGS.accentColor,
    playbackRate: rateValid ? playbackRateRaw : DEFAULT_SETTINGS.playbackRate,
    videoFit: raw.videoFit === 'cover' ? 'cover' : 'contain',
    volume: Number(clampNumber(raw.volume, 0, 1, DEFAULT_SETTINGS.volume).toFixed(2)),
    muted: typeof raw.muted === 'boolean' ? raw.muted : DEFAULT_SETTINGS.muted
  };
}

export function parseTrackDragPayload(raw: string): TrackDragPayload | null {
  const parsed = safeJsonParse(raw);
  if (!isPlainRecord(parsed)) return null;
  if (parsed.kind !== 'track') return null;

  const trackId = parsed.trackId;
  const sourcePlaylistId = parsed.sourcePlaylistId;
  if (
    typeof trackId !== 'string' ||
    typeof sourcePlaylistId !== 'string' ||
    trackId.length === 0 ||
    trackId.length > 128 ||
    sourcePlaylistId.length === 0 ||
    sourcePlaylistId.length > 128
  ) {
    return null;
  }

  return {
    kind: 'track',
    trackId,
    sourcePlaylistId
  };
}

function sanitizeMediaItem(raw: unknown): MediaItem | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > 128) return null;

  const title = sanitizeString(raw.title, 260, 'Untitled Video');
  const duration = clampNumber(raw.duration, 0, 86_400 * 7, 0);
  const lastPosition = clampNumber(raw.lastPosition, 0, 86_400 * 7, 0);
  const addedAt = clampNumber(raw.addedAt, 0, Number.MAX_SAFE_INTEGER, Date.now());
  const thumbnail = isSafeThumbnailUrl(raw.thumbnail) ? raw.thumbnail : null;

  if (raw.source === 'youtube') {
    if (!isValidYouTubeVideoId(raw.youtubeId)) return null;
    const channel = sanitizeString(raw.channel, 140, 'YouTube');
    const url = `https://www.youtube.com/watch?v=${raw.youtubeId}`;
    return {
      id: raw.id,
      source: 'youtube',
      youtubeId: raw.youtubeId,
      title,
      channel,
      url,
      duration,
      lastPosition,
      addedAt,
      thumbnail: thumbnail ?? `https://i.ytimg.com/vi/${raw.youtubeId}/hqdefault.jpg`
    };
  }

  if (raw.source === 'local') {
    if (typeof raw.mediaId !== 'string' || raw.mediaId.length === 0 || raw.mediaId.length > 128) {
      return null;
    }
    const fileName = sanitizeString(raw.fileName, 260, 'video.mp4');
    const mimeType =
      typeof raw.mimeType === 'string' && raw.mimeType.startsWith('video/')
        ? raw.mimeType.slice(0, 64)
        : 'video/mp4';
    const size = clampNumber(raw.size, 0, Number.MAX_SAFE_INTEGER, 0);
    const relativePath =
      typeof raw.relativePath === 'string' ? raw.relativePath.slice(0, 512) : undefined;
    return {
      id: raw.id,
      source: 'local',
      mediaId: raw.mediaId,
      title,
      fileName,
      mimeType,
      size,
      duration,
      lastPosition,
      addedAt,
      thumbnail,
      relativePath
    };
  }

  return null;
}

export function sanitizePlaylist(raw: unknown): Playlist | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > 128) return null;

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: MediaItem[] = [];
  for (const entry of rawItems) {
    const clean = sanitizeMediaItem(entry);
    if (clean) items.push(clean);
  }

  return {
    id: raw.id,
    name: sanitizeString(raw.name, MAX_PLAYLIST_NAME_LENGTH, 'Playlist'),
    createdAt: clampNumber(raw.createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    items
  };
}

export function sanitizeYouTubeSearchResult(raw: unknown): YouTubeSearchResult | null {
  if (!isPlainRecord(raw)) return null;
  const title = sanitizeString(raw.title, 260, '');
  if (!title) return null;
  const channel = sanitizeString(raw.channel, 140, 'YouTube');
  const thumbnail = isSafeHttpsUrl(raw.thumbnail) ? raw.thumbnail : null;
  const duration = typeof raw.duration === 'string' ? sanitizeString(raw.duration, 24) : undefined;
  const countLabel =
    typeof raw.countLabel === 'string' ? sanitizeString(raw.countLabel, 24) : undefined;

  if (raw.type === 'playlist') {
    if (!isValidYouTubePlaylistId(raw.playlistId)) return null;
    return {
      type: 'playlist',
      videoId: null,
      playlistId: raw.playlistId,
      title,
      channel,
      thumbnail,
      countLabel: countLabel || 'PLAYLIST'
    };
  }

  if (isValidYouTubeVideoId(raw.videoId)) {
    return {
      type: 'video',
      videoId: raw.videoId,
      title,
      channel,
      duration,
      thumbnail: thumbnail ?? `https://i.ytimg.com/vi/${raw.videoId}/hqdefault.jpg`
    };
  }

  return null;
}

/**
 * Strips query strings containing API keys or secret tokens before displaying errors.
 */
export function redactSecrets(message: string, knownSecret?: string): string {
  let sanitized = message.replace(/([?&](?:key|api_key|token|access_token)=)[^&\s]+/gi, '$1[REDACTED]');
  if (knownSecret && knownSecret.length >= 6) {
    sanitized = sanitized.split(knownSecret).join('[REDACTED]');
  }
  return sanitized;
}
