import { DEFAULT_SETTINGS, type GlassSettings, type MediaRecord, type Playlist } from '../types/media';
import {
  sanitizePlaylist,
  sanitizeSettings,
  safeJsonParse,
  stripForbiddenKeys
} from '../utils/security';

export const DB_NAME = 'aether-glass-cinema-v2';
export const DB_VERSION = 1;

export const STORES = {
  PLAYLISTS: 'playlists',
  MEDIA: 'media',
  SETTINGS: 'settings'
} as const;

const SETTINGS_KEY = 'glass-settings';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.PLAYLISTS)) {
        db.createObjectStore(STORES.PLAYLISTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.MEDIA)) {
        db.createObjectStore(STORES.MEDIA, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
        db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open IndexedDB'));
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB open blocked by another tab'));
    };
  });

  return dbPromise;
}

export function resetDatabaseConnection(): void {
  if (dbPromise) {
    const pending = dbPromise;
    dbPromise = null;
    pending
      .then((db) => db.close())
      .catch(() => {
        // ignore close error
      });
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

export interface StorageEstimateInfo {
  usage: number;
  quota: number;
  available: number;
}

export async function estimateStorageQuota(): Promise<StorageEstimateInfo | null> {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.estimate !== 'function') {
    return null;
  }
  try {
    const est = await navigator.storage.estimate();
    const usage = typeof est.usage === 'number' && Number.isFinite(est.usage) ? est.usage : 0;
    const quota = typeof est.quota === 'number' && Number.isFinite(est.quota) ? est.quota : 0;
    if (quota <= 0) return null;
    return {
      usage,
      quota,
      available: Math.max(0, quota - usage)
    };
  } catch {
    return null;
  }
}

async function runOp<T>(
  storeName: (typeof STORES)[keyof typeof STORES],
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(`IndexedDB error in ${storeName}`));
    };

    tx.onabort = () => fail(tx.error ?? new Error(`IndexedDB transaction aborted in ${storeName}`));
    tx.onerror = () => fail(tx.error ?? new Error(`IndexedDB transaction error in ${storeName}`));

    const req = executor(tx.objectStore(storeName));
    req.onsuccess = () => {
      if (settled) return;
      settled = true;
      resolve(req.result);
    };
    req.onerror = () => fail(req.error ?? new Error(`IndexedDB error in ${storeName}`));
  });
}

function toPlainObject<T>(value: T): T {
  const stripped = stripForbiddenKeys(value);
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(stripped);
    } catch {
      // Fallback to sanitized JSON clone if non-cloneable wrapper slips through
    }
  }
  return safeJsonParse(JSON.stringify(stripped)) as T;
}

export async function dbGetAllPlaylists(): Promise<Playlist[]> {
  const rows = await runOp<unknown[]>(STORES.PLAYLISTS, 'readonly', (store) => store.getAll());
  const out: Playlist[] = [];
  for (const row of rows) {
    const clean = sanitizePlaylist(row);
    if (clean) out.push(clean);
  }
  return out.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
}

export async function dbSavePlaylist(playlist: Playlist): Promise<void> {
  const plain = toPlainObject(playlist);
  await runOp(STORES.PLAYLISTS, 'readwrite', (store) => store.put(plain));
}

export async function dbDeletePlaylist(id: string): Promise<void> {
  await runOp(STORES.PLAYLISTS, 'readwrite', (store) => store.delete(id));
}

export async function dbSaveMedia(record: MediaRecord): Promise<void> {
  await runOp(STORES.MEDIA, 'readwrite', (store) => store.put(record));
}

export async function dbGetMedia(id: string): Promise<MediaRecord | undefined> {
  const result = await runOp<MediaRecord | undefined>(STORES.MEDIA, 'readonly', (store) => store.get(id));
  return result;
}

export async function dbDeleteMedia(id: string): Promise<void> {
  await runOp(STORES.MEDIA, 'readwrite', (store) => store.delete(id));
}

export async function dbDeleteMediaBatch(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORES.MEDIA, 'readwrite');
    const store = tx.objectStore(STORES.MEDIA);
    for (const id of ids) {
      store.delete(id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to batch-delete media records'));
    tx.onabort = () => reject(tx.error ?? new Error('Batch media delete transaction aborted'));
  });
}

export async function dbGetAllMediaKeys(): Promise<string[]> {
  const keys = await runOp<IDBValidKey[]>(STORES.MEDIA, 'readonly', (store) => store.getAllKeys());
  return keys.map((key) => String(key));
}

export async function cleanupOrphanedMedia(playlists: readonly Playlist[]): Promise<string[]> {
  const referencedIds = new Set<string>();
  for (const pl of playlists) {
    for (const item of pl.items) {
      if (item.source === 'local') {
        referencedIds.add(item.mediaId);
      }
    }
  }

  const allKeys = await dbGetAllMediaKeys();
  const orphans = allKeys.filter((key) => !referencedIds.has(key));
  await dbDeleteMediaBatch(orphans);
  return orphans;
}

export async function dbLoadSettings(): Promise<GlassSettings> {
  const row = await runOp<{ key: string; value: unknown } | undefined>(
    STORES.SETTINGS,
    'readonly',
    (store) => store.get(SETTINGS_KEY)
  );
  if (!row?.value) {
    return { ...DEFAULT_SETTINGS };
  }
  return sanitizeSettings(row.value);
}

export async function dbSaveSettings(settings: GlassSettings): Promise<void> {
  const plain = toPlainObject(sanitizeSettings(settings));
  await runOp(STORES.SETTINGS, 'readwrite', (store) =>
    store.put({ key: SETTINGS_KEY, value: plain })
  );
}
