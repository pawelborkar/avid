import {
  DEFAULT_SETTINGS,
  SPEED_OPTIONS,
  type ActiveEngine,
  type DropPosition,
  type GlassSettings,
  type LocalVideoItem,
  type MediaItem,
  type MediaRecord,
  type Playlist,
  type RepeatMode,
  type VideoFit,
  type YouTubeVideoItem
} from '../types/media';
import {
  cleanupOrphanedMedia,
  dbDeleteMediaBatch,
  dbDeletePlaylist,
  dbGetAllPlaylists,
  dbGetMedia,
  dbLoadSettings,
  dbSaveMedia,
  dbSavePlaylist,
  dbSaveSettings,
  estimateStorageQuota,
  isQuotaExceededError
} from '../storage/db';
import { extractVideoMetadata } from '../storage/thumbnail';
import { mapWithConcurrency } from '../utils/concurrency';
import { cleanFileTitle, createId, parseDuration } from '../utils/format';
import { inferVideoMimeType } from '../utils/mime';
import { ObjectUrlManager } from '../utils/object-url';
import { reorderItems } from '../utils/reorder';
import {
  MAX_PLAYLIST_NAME_LENGTH,
  isValidYouTubeVideoId,
  sanitizeSettings,
  sanitizeString
} from '../utils/security';
import { buildShuffleOrder } from '../utils/shuffle';
import { fetchYouTubeOEmbed, getYouTubeWatchUrl } from '../utils/youtube';
import type { DiscoveredVideoFile } from '../utils/file-system';
import type { PlayerSnapshot } from '../player/adapter';

interface PermissionHandle extends FileSystemFileHandle {
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

export interface ToastItem {
  id: string;
  message: string;
}

export interface ResolvedLocalSource {
  file?: File;
  externalUrl?: string;
  needsPermission?: boolean;
  missing?: boolean;
}

export interface ExternalMediaEntry {
  token: string;
  path: string;
  fileName: string;
  mimeType: string;
  size: number;
  url: string;
}

export interface CinemaStoreDeps {
  createObjectUrl?: (file: File) => string;
  revokeObjectUrl?: (url: string) => void;
  extractMetadata?: (
    file: File,
    options?: { signal?: AbortSignal }
  ) => Promise<{ duration: number; thumbnail: string | null }>;
  fetchOEmbed?: typeof fetchYouTubeOEmbed;
}

const MAX_TOASTS = 5;
const IMPORT_METADATA_CONCURRENCY = 2;

export class CinemaStore {
  playlists = $state<Playlist[]>([]);
  selectedPlaylistId = $state<string>('');
  playingPlaylistId = $state<string | null>(null);
  playingTrackId = $state<string | null>(null);

  activeEngine = $state<ActiveEngine>(null);
  currentObjectUrl = $state<string | null>(null);
  currentMimeType = $state<string>('video/mp4');
  currentFileName = $state<string>('');
  currentYoutubeId = $state<string | null>(null);
  loadedStartSeconds = $state<number>(0);

  isPlaying = $state<boolean>(false);
  isBuffering = $state<boolean>(false);
  currentTime = $state<number>(0);
  duration = $state<number>(0);
  bufferedEnd = $state<number>(0);
  volume = $state<number>(1);
  muted = $state<boolean>(false);
  playbackRate = $state<number>(1);
  playbackQuality = $state<string | null>(null);
  videoFit = $state<VideoFit>('contain');
  showRemaining = $state<boolean>(true);
  theaterMode = $state<boolean>(false);
  leftSidebarOpen = $state<boolean>(true);
  rightSidebarOpen = $state<boolean>(true);

  needsPermissionTrackId = $state<string | null>(null);
  playbackError = $state<string | null>(null);
  playbackErrorYoutubeId = $state<string | null>(null);

  repeatMode = $state<RepeatMode>('all');
  shuffleEnabled = $state<boolean>(false);
  shuffleOrder = $state<string[]>([]);

  searchQuery = $state<string>('');
  focusedIndex = $state<number>(0);
  isImporting = $state<boolean>(false);
  initialized = $state<boolean>(false);

  settings = $state<GlassSettings>({ ...DEFAULT_SETTINGS });
  toasts = $state<ToastItem[]>([]);

  activeModal = $state<'settings' | 'youtube' | 'shortcuts' | null>(null);

  private playRequestToken = 0;
  private lastSavedPositionSec = 0;
  private activeFile: File | null = null;
  private readonly sessionFiles = new Map<string, File>();
  private readonly sessionExternalUrls = new Map<string, string>();
  private readonly sessionOnlyMediaIds = new Set<string>();
  private readonly urlManager: ObjectUrlManager;
  private readonly toastTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private importAbortController: AbortController | null = null;
  private readonly deps: {
    extractMetadata: (
      file: File,
      options?: { signal?: AbortSignal }
    ) => Promise<{ duration: number; thumbnail: string | null }>;
    fetchOEmbed: typeof fetchYouTubeOEmbed;
  };

  selectedPlaylist = $derived.by((): Playlist | null => {
    return this.playlists.find((p) => p.id === this.selectedPlaylistId) ?? this.playlists[0] ?? null;
  });

  playingPlaylist = $derived.by((): Playlist | null => {
    if (!this.playingPlaylistId) return null;
    return this.playlists.find((p) => p.id === this.playingPlaylistId) ?? null;
  });

  currentTrack = $derived.by((): MediaItem | null => {
    const pl = this.playingPlaylist;
    if (!pl || !this.playingTrackId) return null;
    return pl.items.find((item) => item.id === this.playingTrackId) ?? null;
  });

  filteredItems = $derived.by((): MediaItem[] => {
    const pl = this.selectedPlaylist;
    if (!pl) return [];
    const q = this.searchQuery.trim().toLowerCase();
    if (!q) return pl.items;
    return pl.items.filter((item) => {
      if (item.title.toLowerCase().includes(q)) return true;
      if (item.source === 'local' && item.fileName.toLowerCase().includes(q)) return true;
      if (item.source === 'youtube' && item.channel.toLowerCase().includes(q)) return true;
      return false;
    });
  });

  hasActiveMedia = $derived.by((): boolean => {
    return Boolean(
      this.currentObjectUrl || (this.activeEngine === 'youtube' && this.currentYoutubeId)
    );
  });

  constructor(deps: CinemaStoreDeps = {}) {
    const createFn = deps.createObjectUrl ?? ((file: File) => URL.createObjectURL(file));
    const revokeFn = deps.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url));
    this.urlManager = new ObjectUrlManager({
      createObjectURL: (blob) => createFn(blob as File),
      revokeObjectURL: revokeFn
    });
    this.deps = {
      extractMetadata:
        deps.extractMetadata ?? ((file, options) => extractVideoMetadata(file, options)),
      fetchOEmbed: deps.fetchOEmbed ?? fetchYouTubeOEmbed
    };
  }

  private trackUrl(file: File): string {
    return this.urlManager.create(file, 'playback');
  }

  private revokeUrl(url: string | null): void {
    this.urlManager.revoke(url);
  }

  private revokeCurrentUrl(): void {
    if (this.currentObjectUrl) {
      this.urlManager.revoke(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }
  }

  get activeObjectUrlCount(): number {
    return this.urlManager.activeCount;
  }

  /**
   * Non-reactive handle to the currently playing local File (if any) so
   * demuxing adapters (e.g. WebCodecs/mediabunny) can stream slices directly
   * from disk without calling fetch('blob:...') or copying multi-GB files into RAM.
   */
  get currentFile(): File | null {
    return this.activeFile;
  }

  pushToast(message: string): void {
    const id = createId();
    const safeMsg = sanitizeString(message, 220, '');
    if (!safeMsg) return;

    const next = [...this.toasts, { id, message: safeMsg }];
    while (next.length > MAX_TOASTS) {
      const dropped = next.shift();
      if (dropped) {
        const timer = this.toastTimers.get(dropped.id);
        if (timer !== undefined) {
          clearTimeout(timer);
          this.toastTimers.delete(dropped.id);
        }
      }
    }
    this.toasts = next;

    const timer = setTimeout(() => {
      this.toastTimers.delete(id);
      this.toasts = this.toasts.filter((t) => t.id !== id);
    }, 2600);
    this.toastTimers.set(id, timer);
  }

  async init(): Promise<void> {
    try {
      const savedSettings = await dbLoadSettings();
      this.settings = sanitizeSettings(savedSettings);
      this.playbackRate = this.settings.playbackRate;
      this.videoFit = this.settings.videoFit;
      this.volume = this.settings.volume;
      this.muted = this.settings.muted;
    } catch {
      this.settings = { ...DEFAULT_SETTINGS };
    }

    let loadedPlaylists: Playlist[] = [];
    try {
      loadedPlaylists = await dbGetAllPlaylists();
    } catch {
      loadedPlaylists = [];
    }

    if (loadedPlaylists.length === 0) {
      const starter: Playlist = {
        id: createId(),
        name: 'Watch Later',
        createdAt: Date.now(),
        items: []
      };
      this.playlists = [starter];
      this.selectedPlaylistId = starter.id;
      try {
        await dbSavePlaylist($state.snapshot(starter));
      } catch {
        // Ignore IDB failure in restricted contexts
      }
    } else {
      this.playlists = loadedPlaylists;
      this.selectedPlaylistId = loadedPlaylists[0]!.id;
    }

    this.focusedIndex = 0;
    this.initialized = true;
  }

  private async persistPlaylist(playlistId: string): Promise<void> {
    const pl = this.playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    const snap = $state.snapshot(pl);
    if (this.sessionOnlyMediaIds.size > 0) {
      snap.items = snap.items.filter(
        (item) => !(item.source === 'local' && this.sessionOnlyMediaIds.has(item.mediaId))
      );
    }
    try {
      await dbSavePlaylist(snap);
    } catch (err) {
      if (isQuotaExceededError(err)) {
        this.pushToast('Browser storage quota is full. Remove unused items to free space.');
      }
    }
  }

  async updateSettings(patch: Partial<GlassSettings>): Promise<void> {
    const next = sanitizeSettings({ ...this.settings, ...patch });
    this.settings = next;
    if (patch.playbackRate !== undefined) {
      this.playbackRate = next.playbackRate;
    }
    if (patch.videoFit !== undefined) {
      this.videoFit = next.videoFit;
    }
    if (patch.volume !== undefined) {
      this.volume = next.volume;
    }
    if (patch.muted !== undefined) {
      this.muted = next.muted;
    }
    try {
      await dbSaveSettings($state.snapshot(next));
    } catch (err) {
      if (isQuotaExceededError(err)) {
        this.pushToast('Could not save settings: storage quota exceeded.');
      }
    }
  }

  async resetSettings(): Promise<void> {
    await this.updateSettings({
      ...DEFAULT_SETTINGS,
      volume: this.volume,
      muted: this.muted
    });
  }

  setVolume(volume: number): void {
    const safe = Number.isFinite(volume) ? volume : this.volume;
    const clamped = Math.round(Math.max(0, Math.min(1, safe)) * 100) / 100;
    const nextMuted = clamped > 0 && this.muted ? false : this.muted;
    this.volume = clamped;
    this.muted = nextMuted;
    void this.updateSettings({ volume: clamped, muted: nextMuted });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    void this.updateSettings({ muted });
  }

  toggleMute(): boolean {
    const next = !this.muted;
    this.setMuted(next);
    return next;
  }

  applySnapshot(patch: Partial<PlayerSnapshot>): void {
    if (patch.isPlaying !== undefined) this.isPlaying = patch.isPlaying;
    if (patch.isBuffering !== undefined) this.isBuffering = patch.isBuffering;
    if (patch.currentTime !== undefined) {
      this.currentTime = patch.currentTime;
      if (
        this.playingPlaylistId &&
        this.playingTrackId &&
        Math.abs(patch.currentTime - this.lastSavedPositionSec) >= 2.5
      ) {
        this.lastSavedPositionSec = patch.currentTime;
        void this.saveTrackPosition(this.playingPlaylistId, this.playingTrackId, patch.currentTime);
      }
    }
    if (patch.duration !== undefined) {
      this.duration = patch.duration;
      if (
        patch.duration > 0 &&
        Number.isFinite(patch.duration) &&
        this.playingPlaylistId &&
        this.playingTrackId
      ) {
        const pl = this.playlists.find((p) => p.id === this.playingPlaylistId);
        const item = pl?.items.find((i) => i.id === this.playingTrackId);
        if (pl && item && !(item.duration > 0)) {
          item.duration = Math.floor(patch.duration);
          if (!(item.source === 'local' && this.sessionOnlyMediaIds.has(item.mediaId))) {
            void this.persistPlaylist(pl.id);
          }
        }
      }
    }
    if (patch.bufferedEnd !== undefined) this.bufferedEnd = patch.bufferedEnd;
    if (patch.playbackRate !== undefined) this.playbackRate = patch.playbackRate;
    if (patch.playbackQuality !== undefined) this.playbackQuality = patch.playbackQuality;
  }

  async saveTrackPosition(playlistId: string, trackId: string, seconds: number): Promise<void> {
    const pl = this.playlists.find((p) => p.id === playlistId);
    const idx = pl ? pl.items.findIndex((i) => i.id === trackId) : -1;
    const item = pl && idx !== -1 ? pl.items[idx] : undefined;
    if (!pl || !item) return;
    item.lastPosition = Math.max(0, Math.floor(seconds));
    if (item.source === 'local' && this.sessionOnlyMediaIds.has(item.mediaId)) {
      return;
    }
    await this.persistPlaylist(pl.id);
  }

  async handleTrackEnded(): Promise<void> {
    this.isPlaying = false;
    this.isBuffering = false;
    if (this.playingPlaylistId && this.playingTrackId) {
      this.lastSavedPositionSec = 0;
      await this.saveTrackPosition(this.playingPlaylistId, this.playingTrackId, 0);
    }
    await this.playNext(true);
  }

  selectPlaylist(playlistId: string): void {
    if (!this.playlists.some((p) => p.id === playlistId)) return;
    this.selectedPlaylistId = playlistId;
    this.searchQuery = '';
    this.focusedIndex = 0;
  }

  async createPlaylist(name: string): Promise<Playlist | null> {
    const trimmed = sanitizeString(name, MAX_PLAYLIST_NAME_LENGTH, '');
    if (!trimmed) return null;
    const pl: Playlist = {
      id: createId(),
      name: trimmed,
      createdAt: Date.now(),
      items: []
    };
    this.playlists.push(pl);
    this.selectedPlaylistId = pl.id;
    this.focusedIndex = 0;
    await dbSavePlaylist($state.snapshot(pl));
    return pl;
  }

  async renamePlaylist(playlistId: string, newName: string): Promise<void> {
    const trimmed = sanitizeString(newName, MAX_PLAYLIST_NAME_LENGTH, '');
    if (!trimmed) return;
    const pl = this.playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    pl.name = trimmed;
    await this.persistPlaylist(pl.id);
  }

  async deletePlaylist(playlistId: string): Promise<boolean> {
    if (this.playlists.length <= 1) {
      this.pushToast('At least one playlist is required.');
      return false;
    }
    const idx = this.playlists.findIndex((p) => p.id === playlistId);
    if (idx === -1) return false;

    const wasPlaying = this.playingPlaylistId === playlistId;
    const [removedPl] = this.playlists.splice(idx, 1);
    if (removedPl) {
      for (const item of removedPl.items) {
        if (item.source === 'local') {
          this.sessionFiles.delete(item.mediaId);
          this.sessionOnlyMediaIds.delete(item.mediaId);
        }
      }
    }

    if (this.selectedPlaylistId === playlistId) {
      this.selectedPlaylistId = this.playlists[0]?.id ?? '';
      this.focusedIndex = 0;
    }
    if (wasPlaying) {
      this.stopPlayback();
    }

    try {
      await dbDeletePlaylist(playlistId);
      await cleanupOrphanedMedia($state.snapshot(this.playlists));
    } catch {
      // ignore
    }
    return true;
  }

  private async resolveLocalMedia(mediaId: string, allowPrompt: boolean): Promise<ResolvedLocalSource> {
    const externalUrl = this.sessionExternalUrls.get(mediaId);
    if (externalUrl) {
      return { externalUrl };
    }

    const sessionFile = this.sessionFiles.get(mediaId);
    if (sessionFile) {
      return { file: sessionFile };
    }

    const record = await dbGetMedia(mediaId);
    if (!record) return { missing: true };

    if (record.fileHandle) {
      const handle = record.fileHandle as PermissionHandle;
      try {
        let perm: PermissionState = 'granted';
        if (typeof handle.queryPermission === 'function') {
          perm = await handle.queryPermission({ mode: 'read' });
        }
        if (perm !== 'granted') {
          if (!allowPrompt || typeof handle.requestPermission !== 'function') {
            return { needsPermission: true };
          }
          perm = await handle.requestPermission({ mode: 'read' });
        }
        if (perm !== 'granted') return { needsPermission: true };
        const file = await handle.getFile();
        return { file };
      } catch {
        return { needsPermission: true };
      }
    }

    if (record.blob) {
      const file =
        record.blob instanceof File
          ? record.blob
          : new File([record.blob], record.fileName || `${mediaId}.mp4`, {
              type: record.mimeType || record.blob.type || 'video/mp4'
            });
      return { file };
    }

    return { missing: true };
  }

  async playTrack(playlistId: string, trackId: string, allowPrompt = false): Promise<boolean> {
    const pl = this.playlists.find((p) => p.id === playlistId);
    const track = pl?.items.find((i) => i.id === trackId);
    if (!pl || !track) return false;

    const token = ++this.playRequestToken;

    this.playbackError = null;
    this.playbackErrorYoutubeId = null;
    this.needsPermissionTrackId = null;
    this.playingPlaylistId = pl.id;
    this.playingTrackId = track.id;
    this.lastSavedPositionSec = track.lastPosition ?? 0;

    if (this.shuffleEnabled) {
      this.rebuildShuffleOrder(pl.id, track.id);
    }

    if (track.source === 'youtube') {
      if (!isValidYouTubeVideoId(track.youtubeId)) {
        this.revokeCurrentUrl();
        this.activeEngine = null;
        this.currentYoutubeId = null;
        this.playbackError = 'Invalid YouTube video ID.';
        return false;
      }
      this.revokeCurrentUrl();
      this.activeFile = null;
      this.activeEngine = 'youtube';
      this.currentYoutubeId = track.youtubeId;
      this.loadedStartSeconds = track.lastPosition ?? 0;
      this.currentTime = track.lastPosition ?? 0;
      this.duration = track.duration ?? 0;
      this.bufferedEnd = 0;
      this.playbackQuality = null;
      this.isBuffering = true;
      return true;
    }

    const resolved = await this.resolveLocalMedia(track.mediaId, allowPrompt);
    if (token !== this.playRequestToken) {
      return false;
    }

    if (resolved.needsPermission) {
      this.revokeCurrentUrl();
      this.activeFile = null;
      this.activeEngine = null;
      this.currentYoutubeId = null;
      this.isPlaying = false;
      this.isBuffering = false;
      this.needsPermissionTrackId = track.id;
      return false;
    }

    if (resolved.missing || (!resolved.file && !resolved.externalUrl)) {
      this.revokeCurrentUrl();
      this.activeFile = null;
      this.activeEngine = null;
      this.currentYoutubeId = null;
      this.isPlaying = false;
      this.isBuffering = false;
      this.playbackError = 'Local file reference is missing from browser storage.';
      return false;
    }

    if (resolved.externalUrl) {
      this.revokeCurrentUrl();
      this.activeFile = null;
      this.activeEngine = 'local';
      this.currentYoutubeId = null;
      this.currentObjectUrl = resolved.externalUrl;
      this.currentFileName = track.fileName;
      this.currentMimeType = inferVideoMimeType(track.fileName, track.mimeType);
      this.loadedStartSeconds = track.lastPosition ?? 0;
      this.currentTime = track.lastPosition ?? 0;
      this.duration = track.duration ?? 0;
      this.bufferedEnd = 0;
      this.playbackQuality = null;
      this.isBuffering = true;
      return true;
    }

    const file = resolved.file!;
    const nextUrl = this.trackUrl(file);
    if (token !== this.playRequestToken) {
      this.revokeUrl(nextUrl);
      return false;
    }

    this.revokeCurrentUrl();
    this.activeFile = file;
    this.activeEngine = 'local';
    this.currentYoutubeId = null;
    this.currentObjectUrl = nextUrl;
    this.currentFileName = track.fileName;
    this.currentMimeType = inferVideoMimeType(track.fileName, file.type || track.mimeType);
    this.loadedStartSeconds = track.lastPosition ?? 0;
    this.currentTime = track.lastPosition ?? 0;
    this.duration = track.duration ?? 0;
    this.bufferedEnd = 0;
    this.playbackQuality = null;
    this.isBuffering = true;
    return true;
  }

  async grantPendingPermission(): Promise<boolean> {
    if (!this.playingPlaylistId || !this.needsPermissionTrackId) return false;
    return this.playTrack(this.playingPlaylistId, this.needsPermissionTrackId, true);
  }

  async openExternalMediaEntries(entries: ExternalMediaEntry[]): Promise<number> {
    if (!entries.length) return 0;

    let targetPlaylist = this.selectedPlaylist;
    if (!targetPlaylist) {
      targetPlaylist = await this.createPlaylist('Library');
    }
    if (!targetPlaylist) return 0;

    let firstTrackId: string | null = null;
    let added = 0;
    for (const entry of entries) {
      if (!entry.url || !entry.fileName) continue;
      const mediaId = `ext-${entry.token || createId()}`;
      this.sessionExternalUrls.set(mediaId, entry.url);
      this.sessionOnlyMediaIds.add(mediaId);

      const item: LocalVideoItem = {
        id: createId(),
        source: 'local',
        mediaId,
        title: cleanFileTitle(entry.fileName),
        fileName: entry.fileName,
        mimeType: inferVideoMimeType(entry.fileName, entry.mimeType),
        size: entry.size ?? 0,
        duration: 0,
        lastPosition: 0,
        addedAt: Date.now(),
        thumbnail: null,
        relativePath: entry.path || entry.fileName
      };

      targetPlaylist.items.push(item);
      if (!firstTrackId) firstTrackId = item.id;
      added += 1;
    }

    if (added > 0 && firstTrackId) {
      this.selectedPlaylistId = targetPlaylist.id;
      if (this.shuffleEnabled && this.playingPlaylistId === targetPlaylist.id) {
        this.rebuildShuffleOrder(targetPlaylist.id, this.playingTrackId);
      }
      await this.playTrack(targetPlaylist.id, firstTrackId);
    }

    return added;
  }

  stopPlayback(): void {
    this.playRequestToken += 1;
    this.revokeCurrentUrl();
    this.activeFile = null;
    this.playingPlaylistId = null;
    this.playingTrackId = null;
    this.activeEngine = null;
    this.currentFileName = '';
    this.currentYoutubeId = null;
    this.isPlaying = false;
    this.isBuffering = false;
    this.currentTime = 0;
    this.duration = 0;
    this.bufferedEnd = 0;
    this.playbackQuality = null;
    this.needsPermissionTrackId = null;
    this.playbackError = null;
    this.playbackErrorYoutubeId = null;
  }

  private rebuildShuffleOrder(playlistId: string, pinnedTrackId?: string | null): void {
    const pl = this.playlists.find((p) => p.id === playlistId);
    if (!pl) {
      this.shuffleOrder = [];
      return;
    }
    this.shuffleOrder = buildShuffleOrder(pl.items, pinnedTrackId ?? this.playingTrackId);
  }

  toggleShuffle(): void {
    this.shuffleEnabled = !this.shuffleEnabled;
    const pl = this.playingPlaylist ?? this.selectedPlaylist;
    if (this.shuffleEnabled && pl) {
      this.rebuildShuffleOrder(pl.id, this.playingTrackId);
    } else {
      this.shuffleOrder = [];
    }
  }

  cycleRepeatMode(): void {
    if (this.repeatMode === 'all') {
      this.repeatMode = 'one';
    } else if (this.repeatMode === 'one') {
      this.repeatMode = 'off';
    } else {
      this.repeatMode = 'all';
    }
  }

  toggleLeftSidebar(): void {
    if (this.theaterMode) {
      this.theaterMode = false;
      this.leftSidebarOpen = true;
      this.rightSidebarOpen = false;
      return;
    }
    this.leftSidebarOpen = !this.leftSidebarOpen;
  }

  toggleRightSidebar(): void {
    if (this.theaterMode) {
      this.theaterMode = false;
      this.rightSidebarOpen = true;
      this.leftSidebarOpen = false;
      return;
    }
    this.rightSidebarOpen = !this.rightSidebarOpen;
  }

  toggleTheaterMode(): void {
    this.theaterMode = !this.theaterMode;
  }

  private getOrderedTrackIds(pl: Playlist): string[] {
    if (this.shuffleEnabled && this.shuffleOrder.length > 0) {
      const valid = new Set(pl.items.map((i) => i.id));
      const filtered = this.shuffleOrder.filter((id) => valid.has(id));
      if (filtered.length === pl.items.length) return filtered;
    }
    return pl.items.map((i) => i.id);
  }

  async playNext(isAutoAdvance = false): Promise<boolean> {
    const pl = this.playingPlaylist ?? this.selectedPlaylist;
    if (!pl || pl.items.length === 0) return false;

    if (isAutoAdvance && this.repeatMode === 'one' && this.playingTrackId) {
      return this.playTrack(pl.id, this.playingTrackId, true);
    }

    const order = this.getOrderedTrackIds(pl);
    if (order.length === 0) return false;

    const currentIdx = this.playingTrackId ? order.indexOf(this.playingTrackId) : -1;
    let nextIdx = currentIdx + 1;

    if (nextIdx >= order.length) {
      if (isAutoAdvance && this.repeatMode === 'off') {
        this.isPlaying = false;
        return false;
      }
      nextIdx = 0;
    }

    const nextId = order[nextIdx];
    if (!nextId) return false;
    return this.playTrack(pl.id, nextId, true);
  }

  async playPrev(): Promise<boolean> {
    const pl = this.playingPlaylist ?? this.selectedPlaylist;
    if (!pl || pl.items.length === 0) return false;

    const order = this.getOrderedTrackIds(pl);
    if (order.length === 0) return false;

    const currentIdx = this.playingTrackId ? order.indexOf(this.playingTrackId) : 0;
    const prevIdx = (currentIdx - 1 + order.length) % order.length;
    const prevId = order[prevIdx];
    if (!prevId) return false;
    return this.playTrack(pl.id, prevId, true);
  }

  stepPlaybackRate(direction: -1 | 1): number {
    const idx = SPEED_OPTIONS.indexOf(this.playbackRate as (typeof SPEED_OPTIONS)[number]);
    const currentIdx = idx === -1 ? SPEED_OPTIONS.indexOf(1) : idx;
    const nextIdx = Math.max(0, Math.min(SPEED_OPTIONS.length - 1, currentIdx + direction));
    const nextRate = SPEED_OPTIONS[nextIdx] ?? 1;
    void this.updateSettings({ playbackRate: nextRate });
    return nextRate;
  }

  cancelImport(): void {
    this.importAbortController?.abort();
    this.importAbortController = null;
  }

  async importLocalFiles(
    entries: readonly DiscoveredVideoFile[],
    targetPlaylistId?: string,
    asNewPlaylistName?: string
  ): Promise<MediaItem[]> {
    if (entries.length === 0) return [];

    this.cancelImport();
    const controller = new AbortController();
    this.importAbortController = controller;
    const { signal } = controller;

    this.isImporting = true;
    const writtenMediaIds: string[] = [];

    try {
      // Pre-check quota when falling back to Blob storage (no FileSystemFileHandle).
      // Instead of blocking multi-GB imports, fall back to zero-copy in-memory session
      // playback when files exceed browser storage quota.
      const blobFallbackBytes = entries.reduce(
        (sum, entry) => sum + (entry.fileHandle ? 0 : entry.file.size),
        0
      );
      let skipBlobPersistence = false;
      if (blobFallbackBytes > 0) {
        const est = await estimateStorageQuota();
        const HEADROOM_BYTES = 50 * 1024 * 1024;
        if (est && blobFallbackBytes > Math.max(0, est.available - HEADROOM_BYTES)) {
          skipBlobPersistence = true;
        }
      }

      let targetPl: Playlist | null = null;
      if (asNewPlaylistName) {
        targetPl = await this.createPlaylist(asNewPlaylistName);
      } else {
        targetPl =
          this.playlists.find((p) => p.id === (targetPlaylistId ?? this.selectedPlaylistId)) ??
          this.selectedPlaylist;
      }
      if (!targetPl || signal.aborted) return [];

      // Persist media records sequentially so rollback is exact, and avoid retaining Files in $state.
      // Any file without a FileSystemFileHandle that exceeds browser quota is kept in sessionFiles
      // for immediate playback instead of failing the whole import.
      const persistedEntries: Array<{
        mediaId: string;
        fileName: string;
        mimeType: string;
        size: number;
        relativePath: string;
        file: File;
      }> = [];
      let sessionOnlyCount = 0;

      for (const entry of entries) {
        if (signal.aborted) break;
        const mediaId = createId();
        const mimeType = inferVideoMimeType(entry.file.name, entry.file.type);
        const shouldPersistBlob = !entry.fileHandle && !skipBlobPersistence;

        if (entry.fileHandle || shouldPersistBlob) {
          const record: MediaRecord = {
            id: mediaId,
            fileHandle: entry.fileHandle,
            blob: entry.fileHandle ? undefined : entry.file,
            mimeType,
            fileName: entry.file.name,
            size: entry.file.size,
            savedAt: Date.now()
          };
          try {
            await dbSaveMedia(record);
            writtenMediaIds.push(mediaId);
          } catch (err) {
            if (isQuotaExceededError(err)) {
              // Roll back any partial IndexedDB blobs so nothing is orphaned,
              // then keep all files playable for this session from memory.
              if (writtenMediaIds.length > 0) {
                const toRollback = [...writtenMediaIds];
                writtenMediaIds.length = 0;
                await dbDeleteMediaBatch(toRollback).catch(() => undefined);
                for (const prev of persistedEntries) {
                  if (toRollback.includes(prev.mediaId)) {
                    this.sessionFiles.set(prev.mediaId, prev.file);
                    this.sessionOnlyMediaIds.add(prev.mediaId);
                    sessionOnlyCount += 1;
                  }
                }
              }
              skipBlobPersistence = true;
              this.sessionFiles.set(mediaId, entry.file);
              this.sessionOnlyMediaIds.add(mediaId);
              sessionOnlyCount += 1;
            } else {
              throw err;
            }
          }
        } else {
          this.sessionFiles.set(mediaId, entry.file);
          this.sessionOnlyMediaIds.add(mediaId);
          sessionOnlyCount += 1;
        }

        persistedEntries.push({
          mediaId,
          fileName: entry.file.name,
          mimeType,
          size: entry.file.size,
          relativePath: entry.relativePath,
          file: entry.file
        });
      }

      if (signal.aborted) {
        await dbDeleteMediaBatch(writtenMediaIds).catch(() => undefined);
        for (const item of persistedEntries) {
          this.sessionFiles.delete(item.mediaId);
          this.sessionOnlyMediaIds.delete(item.mediaId);
        }
        return [];
      }

      // Extract metadata/thumbnails with strictly bounded concurrency (max 2)
      const added = await mapWithConcurrency(
        persistedEntries,
        IMPORT_METADATA_CONCURRENCY,
        async (metaEntry, _idx, abortSignal): Promise<LocalVideoItem> => {
          let duration = 0;
          let thumbnail: string | null = null;
          try {
            const meta = await this.deps.extractMetadata(metaEntry.file, { signal: abortSignal });
            duration = meta.duration;
            thumbnail = meta.thumbnail;
          } catch {
            // Non-fatal metadata failure
          }

          return {
            id: createId(),
            source: 'local',
            mediaId: metaEntry.mediaId,
            title: cleanFileTitle(metaEntry.fileName),
            fileName: metaEntry.fileName,
            mimeType: metaEntry.mimeType,
            size: metaEntry.size,
            duration,
            lastPosition: 0,
            addedAt: Date.now(),
            thumbnail,
            relativePath: metaEntry.relativePath
          };
        },
        signal
      );

      // Explicitly drop File references before committing reactive state
      const addedSessionMediaIds = persistedEntries
        .filter((item) => this.sessionOnlyMediaIds.has(item.mediaId))
        .map((item) => item.mediaId);
      persistedEntries.length = 0;

      if (signal.aborted) {
        await dbDeleteMediaBatch(writtenMediaIds).catch(() => undefined);
        for (const id of addedSessionMediaIds) {
          this.sessionFiles.delete(id);
          this.sessionOnlyMediaIds.delete(id);
        }
        return [];
      }

      const validAdded = added.filter((item): item is LocalVideoItem => Boolean(item));
      for (const item of validAdded) {
        targetPl.items.push(item);
      }

      await this.persistPlaylist(targetPl.id);
      if (this.shuffleEnabled && this.playingPlaylistId === targetPl.id) {
        this.rebuildShuffleOrder(targetPl.id, this.playingTrackId);
      }

      if (sessionOnlyCount > 0) {
        this.pushToast(
          `Loaded ${validAdded.length} video${validAdded.length === 1 ? '' : 's'} for this session (files exceed browser storage quota).`
        );
      } else {
        this.pushToast(
          `Added ${validAdded.length} video${validAdded.length === 1 ? '' : 's'} to "${targetPl.name}"`
        );
      }
      if (!this.playingTrackId && validAdded[0]) {
        await this.playTrack(targetPl.id, validAdded[0].id, true);
      }
      return validAdded;
    } catch (err) {
      // Transactional rollback: never leave orphaned media blobs behind on failure
      if (writtenMediaIds.length > 0) {
        await dbDeleteMediaBatch(writtenMediaIds).catch(() => undefined);
      }
      if (isQuotaExceededError(err)) {
        this.pushToast('Storage quota exceeded while importing. No partial tracks were added.');
      } else {
        this.pushToast('Import failed. Please try again with fewer or smaller files.');
      }
      return [];
    } finally {
      if (this.importAbortController === controller) {
        this.importAbortController = null;
      }
      this.isImporting = false;
    }
  }

  async addYouTubeVideo(
    meta: {
      videoId: string;
      title?: string;
      channel?: string;
      thumbnail?: string | null;
      duration?: string | number | null;
    },
    targetPlaylistId?: string,
    playNow = false
  ): Promise<YouTubeVideoItem | null> {
    const pl =
      this.playlists.find((p) => p.id === (targetPlaylistId ?? this.selectedPlaylistId)) ??
      this.selectedPlaylist;
    if (!pl || !isValidYouTubeVideoId(meta.videoId)) return null;

    let title = meta.title?.trim() ?? '';
    let channel = meta.channel?.trim() ?? 'YouTube';
    let thumbnail = meta.thumbnail ?? null;

    if (!title) {
      const fetched = await this.deps.fetchOEmbed(meta.videoId);
      title = fetched.title;
      channel = fetched.channel;
      thumbnail = fetched.thumbnail;
    }

    const item: YouTubeVideoItem = {
      id: createId(),
      source: 'youtube',
      youtubeId: meta.videoId,
      title: sanitizeString(title, 260, `YouTube Video (${meta.videoId})`),
      channel: sanitizeString(channel, 140, 'YouTube'),
      url: getYouTubeWatchUrl(meta.videoId),
      duration: parseDuration(meta.duration),
      lastPosition: 0,
      addedAt: Date.now(),
      thumbnail: thumbnail ?? `https://i.ytimg.com/vi/${meta.videoId}/hqdefault.jpg`
    };

    pl.items.push(item);
    await this.persistPlaylist(pl.id);
    if (this.shuffleEnabled && this.playingPlaylistId === pl.id) {
      this.rebuildShuffleOrder(pl.id, this.playingTrackId);
    }

    if (playNow || !this.playingTrackId) {
      await this.playTrack(pl.id, item.id, true);
    }
    this.pushToast(`Added "${item.title}" to "${pl.name}"`);
    return item;
  }

  async removeTrack(playlistId: string, trackId: string): Promise<void> {
    const pl = this.playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    const idx = pl.items.findIndex((i) => i.id === trackId);
    if (idx === -1) return;

    const wasPlaying = this.playingPlaylistId === playlistId && this.playingTrackId === trackId;
    const [removed] = pl.items.splice(idx, 1);
    if (removed && removed.source === 'local') {
      this.sessionFiles.delete(removed.mediaId);
      this.sessionOnlyMediaIds.delete(removed.mediaId);
    }

    await this.persistPlaylist(pl.id);
    try {
      await cleanupOrphanedMedia($state.snapshot(this.playlists));
    } catch {
      // ignore
    }

    if (wasPlaying) {
      this.stopPlayback();
    }
    if (this.focusedIndex >= pl.items.length) {
      this.focusedIndex = Math.max(0, pl.items.length - 1);
    }
  }

  async reorderTrack(
    playlistId: string,
    fromIndex: number,
    targetIndex: number,
    position: DropPosition
  ): Promise<void> {
    const pl = this.playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    const reordered = reorderItems(pl.items, fromIndex, targetIndex, position);
    pl.items = reordered;
    await this.persistPlaylist(pl.id);
  }

  async moveTrackToPlaylist(
    sourcePlaylistId: string,
    trackId: string,
    targetPlaylistId: string
  ): Promise<boolean> {
    if (sourcePlaylistId === targetPlaylistId) return false;
    const source = this.playlists.find((p) => p.id === sourcePlaylistId);
    const target = this.playlists.find((p) => p.id === targetPlaylistId);
    if (!source || !target) return false;

    const idx = source.items.findIndex((item) => item.id === trackId);
    if (idx === -1) return false;

    const [moved] = source.items.splice(idx, 1);
    if (!moved) return false;
    target.items.push(moved);

    if (this.playingPlaylistId === sourcePlaylistId && this.playingTrackId === trackId) {
      this.playingPlaylistId = targetPlaylistId;
    }

    await this.persistPlaylist(source.id);
    await this.persistPlaylist(target.id);
    this.pushToast(`Moved "${moved.title}" to "${target.name}"`);
    return true;
  }

  destroy(): void {
    this.playRequestToken += 1;
    this.cancelImport();
    for (const timer of this.toastTimers.values()) {
      clearTimeout(timer);
    }
    this.toastTimers.clear();
    this.urlManager.revokeAll();
    this.sessionFiles.clear();
    this.sessionOnlyMediaIds.clear();
    this.activeFile = null;
    this.currentObjectUrl = null;
    this.currentFileName = '';
    this.activeEngine = null;
    this.isPlaying = false;
    this.isBuffering = false;
  }
}
