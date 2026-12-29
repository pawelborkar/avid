import { describe, it, expect, beforeEach, vi } from 'vitest';
import { CinemaStore } from './cinema.svelte';
import * as db from '../storage/db';
import { DB_NAME, dbSavePlaylist, resetDatabaseConnection } from '../storage/db';
import type { MediaRecord, Playlist } from '../types/media';

async function resetDb(): Promise<void> {
  resetDatabaseConnection();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe('CinemaStore', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('creates starter playlist when DB is empty and restores existing playlists', async () => {
    const store = new CinemaStore();
    await store.init();
    expect(store.playlists).toHaveLength(1);
    expect(store.playlists[0]?.name).toBe('Watch Later');
    expect(store.selectedPlaylistId).toBe(store.playlists[0]?.id);
    store.destroy();

    const restored = new CinemaStore();
    await restored.init();
    expect(restored.playlists).toHaveLength(1);
    expect(restored.playlists[0]?.name).toBe('Watch Later');
    restored.destroy();
  });

  it('handles import, reorder, remove, and cross-playlist move preserving active playback', async () => {
    let urlCounter = 0;
    const store = new CinemaStore({
      createObjectUrl: () => `blob:test-${++urlCounter}`,
      revokeObjectUrl: vi.fn(),
      extractMetadata: async () => ({ duration: 120, thumbnail: 'data:image/jpeg;base64,abc' })
    });
    await store.init();

    const plA = store.playlists[0]!;
    const plB = await store.createPlaylist('Favorites');
    expect(plB).not.toBeNull();
    store.selectPlaylist(plA.id);

    const file1 = new File(['1'], 'clip1.mp4', { type: 'video/mp4' });
    const file2 = new File(['2'], 'clip2.mp4', { type: 'video/mp4' });
    const added = await store.importLocalFiles(
      [
        { file: file1, relativePath: 'clip1.mp4' },
        { file: file2, relativePath: 'clip2.mp4' }
      ],
      plA.id
    );

    expect(added).toHaveLength(2);
    expect(store.playingPlaylistId).toBe(plA.id);
    expect(store.playingTrackId).toBe(added[0]!.id);

    await store.reorderTrack(plA.id, 0, 1, 'after');
    expect(store.playlists[0]?.items.map((i) => i.id)).toEqual([added[1]!.id, added[0]!.id]);

    const moved = await store.moveTrackToPlaylist(plA.id, added[0]!.id, plB!.id);
    expect(moved).toBe(true);
    expect(store.playingPlaylistId).toBe(plB!.id);
    expect(store.playingTrackId).toBe(added[0]!.id);

    await store.removeTrack(plB!.id, added[0]!.id);
    expect(store.playingTrackId).toBeNull();
    store.destroy();
  });

  it('handles repeat modes (off, all, one) and shuffle transitions', async () => {
    const store = new CinemaStore({
      createObjectUrl: () => 'blob:u',
      revokeObjectUrl: vi.fn(),
      extractMetadata: async () => ({ duration: 10, thumbnail: null })
    });
    await store.init();
    const pl = store.playlists[0]!;
    await store.addYouTubeVideo({ videoId: 'aaaaaaaaaaa', title: 'Track 1', channel: 'Ch' }, pl.id, true);
    await store.addYouTubeVideo({ videoId: 'bbbbbbbbbbb', title: 'Track 2', channel: 'Ch' }, pl.id, false);

    const t1 = pl.items[0]!.id;
    const t2 = pl.items[1]!.id;

    // Repeat 'all' wraps around
    store.repeatMode = 'all';
    await store.playNext(true);
    expect(store.playingTrackId).toBe(t2);
    await store.playNext(true);
    expect(store.playingTrackId).toBe(t1);

    // Repeat 'one' repeats same track on auto-advance, advances on manual
    store.repeatMode = 'one';
    await store.playNext(true);
    expect(store.playingTrackId).toBe(t1);
    await store.playNext(false);
    expect(store.playingTrackId).toBe(t2);

    // Repeat 'off' stops at end on auto-advance
    store.repeatMode = 'off';
    const advanced = await store.playNext(true);
    expect(advanced).toBe(false);

    // Shuffle keeps current track at index 0
    store.toggleShuffle();
    expect(store.shuffleEnabled).toBe(true);
    expect(store.shuffleOrder[0]).toBe(store.playingTrackId);
    store.destroy();
  });

  it('prevents race conditions on rapid consecutive playTrack calls and revokes unused URLs', async () => {
    const revoked: string[] = [];
    let counter = 0;
    const store = new CinemaStore({
      createObjectUrl: () => `blob:race-${++counter}`,
      revokeObjectUrl: (url) => revoked.push(url)
    });

    const slowHandle = {
      kind: 'file' as const,
      name: 'slow.mp4',
      queryPermission: vi.fn().mockResolvedValue('granted'),
      requestPermission: vi.fn().mockResolvedValue('granted'),
      getFile: vi.fn(
        () =>
          new Promise<File>((resolve) => {
            setTimeout(() => resolve(new File(['slow'], 'slow.mp4', { type: 'video/mp4' })), 40);
          })
      )
    } as unknown as FileSystemFileHandle;

    const fastHandle = {
      kind: 'file' as const,
      name: 'fast.mp4',
      queryPermission: vi.fn().mockResolvedValue('granted'),
      requestPermission: vi.fn().mockResolvedValue('granted'),
      getFile: vi.fn().mockResolvedValue(new File(['fast'], 'fast.mp4', { type: 'video/mp4' }))
    } as unknown as FileSystemFileHandle;

    const records = new Map<string, MediaRecord>([
      [
        'm-slow',
        {
          id: 'm-slow',
          fileHandle: slowHandle,
          mimeType: 'video/mp4',
          fileName: 'slow.mp4',
          size: 4,
          savedAt: 1
        }
      ],
      [
        'm-fast',
        {
          id: 'm-fast',
          fileHandle: fastHandle,
          mimeType: 'video/mp4',
          fileName: 'fast.mp4',
          size: 4,
          savedAt: 2
        }
      ]
    ]);
    vi.spyOn(db, 'dbGetMedia').mockImplementation(async (id) => records.get(id));

    const pl: Playlist = {
      id: 'p-race',
      name: 'Race',
      createdAt: 1,
      items: [
        {
          id: 't-slow',
          source: 'local',
          mediaId: 'm-slow',
          title: 'Slow',
          fileName: 'slow.mp4',
          mimeType: 'video/mp4',
          size: 4,
          duration: 10,
          lastPosition: 0,
          addedAt: 1,
          thumbnail: null
        },
        {
          id: 't-fast',
          source: 'local',
          mediaId: 'm-fast',
          title: 'Fast',
          fileName: 'fast.mp4',
          mimeType: 'video/mp4',
          size: 4,
          duration: 10,
          lastPosition: 0,
          addedAt: 2,
          thumbnail: null
        }
      ]
    };
    await dbSavePlaylist(pl);
    await store.init();

    const pSlow = store.playTrack('p-race', 't-slow', false);
    const pFast = store.playTrack('p-race', 't-fast', false);
    const [slowResult, fastResult] = await Promise.all([pSlow, pFast]);

    expect(fastResult).toBe(true);
    expect(slowResult).toBe(false);
    expect(store.playingTrackId).toBe('t-fast');
    expect(store.currentObjectUrl).toBe('blob:race-1');
    store.destroy();
    expect(revoked).toContain('blob:race-1');
  });

  it('sets needsPermissionTrackId and recovers on grantPendingPermission', async () => {
    let permission: PermissionState = 'prompt';
    const handle = {
      kind: 'file' as const,
      name: 'locked.mp4',
      queryPermission: vi.fn(async () => permission),
      requestPermission: vi.fn(async () => {
        permission = 'granted';
        return permission;
      }),
      getFile: vi.fn(async () => new File(['data'], 'locked.mp4', { type: 'video/mp4' }))
    } as unknown as FileSystemFileHandle;

    vi.spyOn(db, 'dbGetMedia').mockResolvedValue({
      id: 'm-locked',
      fileHandle: handle,
      mimeType: 'video/mp4',
      fileName: 'locked.mp4',
      size: 4,
      savedAt: 1
    });

    await dbSavePlaylist({
      id: 'p-perm',
      name: 'Perm',
      createdAt: 1,
      items: [
        {
          id: 't-locked',
          source: 'local',
          mediaId: 'm-locked',
          title: 'Locked',
          fileName: 'locked.mp4',
          mimeType: 'video/mp4',
          size: 4,
          duration: 10,
          lastPosition: 0,
          addedAt: 1,
          thumbnail: null
        }
      ]
    });

    const store = new CinemaStore({
      createObjectUrl: () => 'blob:unlocked',
      revokeObjectUrl: vi.fn()
    });
    await store.init();

    const firstTry = await store.playTrack('p-perm', 't-locked', false);
    expect(firstTry).toBe(false);
    expect(store.needsPermissionTrackId).toBe('t-locked');

    const granted = await store.grantPendingPermission();
    expect(granted).toBe(true);
    expect(store.needsPermissionTrackId).toBeNull();
    expect(store.currentObjectUrl).toBe('blob:unlocked');
    expect(store.currentFile).toBeInstanceOf(File);
    store.stopPlayback();
    expect(store.currentFile).toBeNull();
    store.destroy();
  });

  it('caps toast queue, bounds import metadata concurrency to 2, and rolls back on quota failure', async () => {
    let activeMeta = 0;
    let peakMeta = 0;

    const store = new CinemaStore({
      createObjectUrl: () => 'blob:test-quota',
      revokeObjectUrl: vi.fn(),
      extractMetadata: async () => {
        activeMeta += 1;
        peakMeta = Math.max(peakMeta, activeMeta);
        await new Promise((r) => setTimeout(r, 15));
        activeMeta -= 1;
        return { duration: 10, thumbnail: null };
      }
    });
    await store.init();

    // Toast queue cap
    for (let i = 0; i < 12; i += 1) {
      store.pushToast(`Toast ${i}`);
    }
    expect(store.toasts.length).toBeLessThanOrEqual(5);

    // Bounded concurrency <= 2 on batch import
    const pl = store.playlists[0]!;
    await store.importLocalFiles(
      [1, 2, 3, 4, 5].map((n) => ({
        file: new File(['x'], `v${n}.mp4`, { type: 'video/mp4' }),
        relativePath: `v${n}.mp4`
      })),
      pl.id
    );
    expect(peakMeta).toBeLessThanOrEqual(2);
    expect(pl.items).toHaveLength(5);

    // Quota fallback: rolls back orphaned IndexedDB blobs AND keeps all files playable for the session
    const deleteBatchSpy = vi.spyOn(db, 'dbDeleteMediaBatch').mockResolvedValue(undefined);
    let saveCalls = 0;
    vi.spyOn(db, 'dbSaveMedia').mockImplementation(async () => {
      saveCalls += 1;
      if (saveCalls === 2) {
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
    });

    const sessionFallback = await store.importLocalFiles(
      [
        { file: new File(['a'], 'a.mp4', { type: 'video/mp4' }), relativePath: 'a.mp4' },
        { file: new File(['b'], 'b.mp4', { type: 'video/mp4' }), relativePath: 'b.mp4' }
      ],
      pl.id
    );
    expect(sessionFallback).toHaveLength(2);
    expect(deleteBatchSpy).toHaveBeenCalledTimes(1);
    expect(deleteBatchSpy.mock.calls[0]?.[0]).toHaveLength(1);
    expect(pl.items).toHaveLength(7);

    const playedSession = await store.playTrack(pl.id, sessionFallback[0]!.id, true);
    expect(playedSession).toBe(true);
    expect(store.currentFile?.name).toBe('a.mp4');

    store.destroy();
    expect(store.currentObjectUrl).toBeNull();
    expect(store.activeObjectUrlCount).toBe(0);
  });

  it('persists global volume and mute across tracks, endings, resets, and reloads', async () => {
    const store = new CinemaStore({
      createObjectUrl: () => 'blob:u',
      revokeObjectUrl: vi.fn(),
      extractMetadata: async () => ({ duration: 10, thumbnail: null })
    });
    await store.init();
    const pl = store.playlists[0]!;
    await store.addYouTubeVideo({ videoId: 'aaaaaaaaaaa', title: 'Track 1', channel: 'Ch' }, pl.id, true);
    await store.addYouTubeVideo({ videoId: 'bbbbbbbbbbb', title: 'Track 2', channel: 'Ch' }, pl.id, false);

    store.setVolume(0.37);
    expect(store.volume).toBe(0.37);
    expect(store.muted).toBe(false);

    // Clamps out-of-range volume and auto-unmutes when raised above 0
    store.setMuted(true);
    expect(store.muted).toBe(true);
    store.setVolume(0.45);
    expect(store.volume).toBe(0.45);
    expect(store.muted).toBe(false);

    // Adapter snapshots must not overwrite or reset global volume/mute
    store.applySnapshot({ volume: 1, muted: true });
    expect(store.volume).toBe(0.45);
    expect(store.muted).toBe(false);

    // Track ending does not reset volume or mute
    store.setMuted(true);
    await store.handleTrackEnded();
    expect(store.volume).toBe(0.45);
    expect(store.muted).toBe(true);

    // Glass appearance reset preserves volume and mute
    await store.resetSettings();
    expect(store.volume).toBe(0.45);
    expect(store.muted).toBe(true);

    // Wait for pending async settings writes to settle, then verify persistence on reload
    await store.updateSettings({});
    store.destroy();

    const restored = new CinemaStore();
    await restored.init();
    expect(restored.volume).toBe(0.45);
    expect(restored.muted).toBe(true);
    restored.destroy();
  });
});
