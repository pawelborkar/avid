import { describe, it, expect, beforeEach } from 'vitest';
import {
  DB_NAME,
  cleanupOrphanedMedia,
  dbDeleteMedia,
  dbDeletePlaylist,
  dbGetAllPlaylists,
  dbGetMedia,
  dbLoadSettings,
  dbSaveMedia,
  dbSavePlaylist,
  dbSaveSettings,
  resetDatabaseConnection
} from './db';
import { DEFAULT_SETTINGS, type Playlist } from '../types/media';

async function clearDb(): Promise<void> {
  resetDatabaseConnection();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

describe('IndexedDB storage layer', () => {
  beforeEach(async () => {
    await clearDb();
  });

  it('saves, orders by createdAt, updates, and deletes playlists', async () => {
    const second: Playlist = { id: 'p2', name: 'Second', createdAt: 200, items: [] };
    const first: Playlist = { id: 'p1', name: 'First', createdAt: 100, items: [] };

    await dbSavePlaylist(second);
    await dbSavePlaylist(first);

    const loaded = await dbGetAllPlaylists();
    expect(loaded.map((p) => p.id)).toEqual(['p1', 'p2']);

    await dbSavePlaylist({ ...first, name: 'Renamed First' });
    const updated = await dbGetAllPlaylists();
    expect(updated[0]?.name).toBe('Renamed First');

    await dbDeletePlaylist('p2');
    const afterDelete = await dbGetAllPlaylists();
    expect(afterDelete.map((p) => p.id)).toEqual(['p1']);
  });

  it('saves, loads, deletes media and cleans up orphans', async () => {
    await dbSaveMedia({
      id: 'm1',
      blob: new Blob(['abc'], { type: 'video/mp4' }),
      mimeType: 'video/mp4',
      fileName: 'one.mp4',
      size: 3,
      savedAt: 1
    });
    await dbSaveMedia({
      id: 'm-orphan',
      blob: new Blob(['xyz'], { type: 'video/mp4' }),
      mimeType: 'video/mp4',
      fileName: 'orphan.mp4',
      size: 3,
      savedAt: 2
    });

    expect((await dbGetMedia('m1'))?.fileName).toBe('one.mp4');

    const playlists: Playlist[] = [
      {
        id: 'p1',
        name: 'Keep',
        createdAt: 1,
        items: [
          {
            id: 't1',
            source: 'local',
            mediaId: 'm1',
            title: 'One',
            fileName: 'one.mp4',
            mimeType: 'video/mp4',
            size: 3,
            duration: 10,
            lastPosition: 0,
            addedAt: 1,
            thumbnail: null
          }
        ]
      }
    ];

    const removed = await cleanupOrphanedMedia(playlists);
    expect(removed).toEqual(['m-orphan']);
    expect(await dbGetMedia('m-orphan')).toBeUndefined();
    expect(await dbGetMedia('m1')).toBeDefined();

    await dbDeleteMedia('m1');
    expect(await dbGetMedia('m1')).toBeUndefined();
  });

  it('loads defaults and persists settings updates', async () => {
    const initial = await dbLoadSettings();
    expect(initial).toEqual(DEFAULT_SETTINGS);

    const next = { ...DEFAULT_SETTINGS, blurPx: 32, playbackRate: 1.5 };
    await dbSaveSettings(next);
    expect(await dbLoadSettings()).toEqual(next);
  });

  it('serializes Proxy-like objects cleanly without DataCloneError', async () => {
    const proxyPlaylist = new Proxy<Playlist>(
      { id: 'proxy-pl', name: 'Proxy', createdAt: 50, items: [] },
      {}
    );
    await expect(dbSavePlaylist(proxyPlaylist)).resolves.toBeUndefined();
    const all = await dbGetAllPlaylists();
    expect(all.some((p) => p.id === 'proxy-pl')).toBe(true);
  });
});
