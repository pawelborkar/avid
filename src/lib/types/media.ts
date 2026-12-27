export type RepeatMode = 'off' | 'all' | 'one';
export type VideoFit = 'contain' | 'cover';
export type ActiveEngine = 'local' | 'youtube' | null;
export type DropPosition = 'before' | 'after';

export interface BaseMediaItem {
  id: string;
  title: string;
  duration: number;
  lastPosition: number;
  addedAt: number;
  thumbnail: string | null;
}

export interface LocalVideoItem extends BaseMediaItem {
  source: 'local';
  mediaId: string;
  fileName: string;
  mimeType: string;
  size: number;
  relativePath?: string;
}

export interface YouTubeVideoItem extends BaseMediaItem {
  source: 'youtube';
  youtubeId: string;
  channel: string;
  url: string;
}

export type MediaItem = LocalVideoItem | YouTubeVideoItem;

export interface Playlist {
  id: string;
  name: string;
  createdAt: number;
  items: MediaItem[];
}

export interface GlassSettings {
  appTitle: string;
  backgroundPreset: string;
  customBackgroundUrl: string | null;
  recentCustomBackgrounds: string[];
  blurPx: number;
  surfaceOpacity: number;
  backdropDim: number;
  accentColor: string;
  playbackRate: number;
  videoFit: VideoFit;
  volume: number;
  muted: boolean;
}

export interface MediaRecord {
  id: string;
  fileHandle?: FileSystemFileHandle;
  blob?: Blob;
  mimeType: string;
  fileName: string;
  size: number;
  savedAt: number;
}

export interface TrackDragPayload {
  kind: 'track';
  trackId: string;
  sourcePlaylistId: string;
}

export interface BackgroundPreset {
  id: string;
  name: string;
  css: string;
}

export interface AccentPreset {
  hex: string;
  rgb: string;
  label: string;
  gradient?: string;
  contrast?: string;
}

export const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const MAX_RECENT_WALLPAPERS = 4;

export const BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  {
    id: 'obsidian-aurora',
    name: 'Obsidian Aurora',
    css: 'radial-gradient(circle at 18% 20%, #1e3a5f 0%, transparent 45%), radial-gradient(circle at 82% 18%, #3b1d5a 0%, transparent 42%), radial-gradient(circle at 50% 90%, #0f3d3e 0%, #06080d 72%)'
  },
  {
    id: 'midnight-indigo',
    name: 'Midnight Indigo',
    css: 'radial-gradient(circle at 25% 15%, #27296d 0%, transparent 50%), radial-gradient(circle at 80% 75%, #12385c 0%, #05070c 72%)'
  },
  {
    id: 'ember-dusk',
    name: 'Ember Dusk',
    css: 'radial-gradient(circle at 15% 80%, #5c2018 0%, transparent 48%), radial-gradient(circle at 85% 20%, #24194a 0%, #08080c 75%)'
  },
  {
    id: 'graphite-studio',
    name: 'Graphite Studio',
    css: 'radial-gradient(circle at 50% 0%, #272c38 0%, #090b10 74%)'
  }
];

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { hex: '#0a84ff', rgb: '10, 132, 255', label: 'System Blue', contrast: '#ffffff' },
  { hex: '#bf5af2', rgb: '191, 90, 242', label: 'Violet', contrast: '#ffffff' },
  { hex: '#5eead4', rgb: '94, 234, 212', label: 'Teal', contrast: '#051512' },
  { hex: '#fda4af', rgb: '253, 164, 175', label: 'Rose', contrast: '#1a080d' },
  {
    hex: '#38bdf8',
    rgb: '56, 189, 248',
    label: 'Aurora',
    gradient: 'linear-gradient(135deg, #0a84ff 0%, #5eead4 100%)',
    contrast: '#04131c'
  },
  {
    hex: '#fb7185',
    rgb: '251, 113, 133',
    label: 'Sunset',
    gradient: 'linear-gradient(135deg, #c084fc 0%, #fb7185 52%, #fbbf24 100%)',
    contrast: '#1c0912'
  }
];

export const DEFAULT_SETTINGS: GlassSettings = {
  appTitle: 'Aether Player',
  backgroundPreset: 'obsidian-aurora',
  customBackgroundUrl: null,
  recentCustomBackgrounds: [],
  blurPx: 24,
  surfaceOpacity: 0.46,
  backdropDim: 0.36,
  accentColor: '#0a84ff',
  playbackRate: 1,
  videoFit: 'contain',
  volume: 1,
  muted: false
};
