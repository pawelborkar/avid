import { naturalSort } from './format';
import { isSupportedVideoFile } from './mime';

export const MAX_TRAVERSAL_DEPTH = 16;
export const MAX_IMPORT_FILES = 500;

export interface DiscoveredVideoFile {
  file: File;
  fileHandle?: FileSystemFileHandle;
  relativePath: string;
}

export interface FolderImportResult {
  folderName: string;
  entries: DiscoveredVideoFile[];
}

interface PickerWindow extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
}

interface WebKitEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: WebKitEntryLike[]) => void, error?: (err: unknown) => void) => void;
  };
}

interface IterableDirectoryHandle extends FileSystemDirectoryHandle {
  values(): AsyncIterableIterator<FileSystemFileHandle | FileSystemDirectoryHandle>;
}

export function supportsFileSystemAccess(): boolean {
  const w = window as PickerWindow;
  return typeof w.showOpenFilePicker === 'function' && typeof w.showDirectoryPicker === 'function';
}

export async function pickVideoFilesWithFSA(): Promise<DiscoveredVideoFile[] | null> {
  const w = window as PickerWindow;
  if (typeof w.showOpenFilePicker !== 'function') return null;

  const handles = await w.showOpenFilePicker({
    multiple: true,
    types: [
      {
        description: 'Video files',
        accept: {
          'video/*': [
            '.mp4',
            '.m4v',
            '.webm',
            '.mov',
            '.ogg',
            '.ogv',
            '.mkv',
            '.avi',
            '.wmv',
            '.flv',
            '.ts',
            '.m2ts',
            '.mpg',
            '.mpeg'
          ]
        }
      }
    ]
  });

  const out: DiscoveredVideoFile[] = [];
  for (const handle of handles) {
    try {
      const file = await handle.getFile();
      if (isSupportedVideoFile(file)) {
        out.push({ file, fileHandle: handle, relativePath: file.name });
      }
    } catch {
      // Skip unreadable individual file so the rest of the selection still loads
    }
  }
  return naturalSort(out, (entry) => entry.relativePath);
}

async function traverseDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  prefix: string,
  out: DiscoveredVideoFile[],
  depth = 0
): Promise<void> {
  if (depth > MAX_TRAVERSAL_DEPTH || out.length >= MAX_IMPORT_FILES) return;
  const iterable = dirHandle as IterableDirectoryHandle;
  for await (const entry of iterable.values()) {
    if (out.length >= MAX_IMPORT_FILES) break;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === 'file') {
      const file = await entry.getFile();
      if (isSupportedVideoFile(file)) {
        out.push({ file, fileHandle: entry, relativePath: rel });
      }
    } else if (entry.kind === 'directory') {
      await traverseDirectoryHandle(entry, rel, out, depth + 1);
    }
  }
}

export async function pickFolderWithFSA(): Promise<FolderImportResult | null> {
  const w = window as PickerWindow;
  if (typeof w.showDirectoryPicker !== 'function') return null;

  const dirHandle = await w.showDirectoryPicker({ mode: 'read' });
  const entries: DiscoveredVideoFile[] = [];
  await traverseDirectoryHandle(dirHandle, '', entries);
  return {
    folderName: dirHandle.name,
    entries: naturalSort(entries, (entry) => entry.relativePath)
  };
}

export function normalizeFallbackFileList(files: FileList | readonly File[]): FolderImportResult {
  const list = Array.from(files);
  let folderName = '';
  const entries: DiscoveredVideoFile[] = [];

  for (const file of list) {
    if (entries.length >= MAX_IMPORT_FILES) break;
    if (!isSupportedVideoFile(file)) continue;
    const webkitPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
    const rel = webkitPath || file.name;
    if (!folderName && webkitPath.includes('/')) {
      folderName = webkitPath.split('/')[0] ?? '';
    }
    entries.push({ file, relativePath: rel });
  }

  return {
    folderName: folderName || 'Imported Folder',
    entries: naturalSort(entries, (entry) => entry.relativePath)
  };
}

function readAllDirectoryEntries(entry: WebKitEntryLike): Promise<WebKitEntryLike[]> {
  return new Promise((resolve) => {
    const reader = entry.createReader?.();
    if (!reader) {
      resolve([]);
      return;
    }
    const collected: WebKitEntryLike[] = [];
    const readNext = () => {
      reader.readEntries(
        (batch) => {
          if (!batch.length) {
            resolve(collected);
            return;
          }
          collected.push(...batch);
          readNext();
        },
        () => resolve(collected)
      );
    };
    readNext();
  });
}

async function traverseWebKitEntry(
  entry: WebKitEntryLike,
  prefix: string,
  out: DiscoveredVideoFile[],
  depth = 0
): Promise<void> {
  if (depth > MAX_TRAVERSAL_DEPTH || out.length >= MAX_IMPORT_FILES) return;
  if (entry.isFile && entry.file) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file?.(
        (f) => resolve(f),
        () => resolve(null)
      );
    });
    if (file && isSupportedVideoFile(file)) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      out.push({ file, relativePath: rel });
    }
    return;
  }

  if (entry.isDirectory) {
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const children = await readAllDirectoryEntries(entry);
    for (const child of children) {
      if (out.length >= MAX_IMPORT_FILES) break;
      await traverseWebKitEntry(child, nextPrefix, out, depth + 1);
    }
  }
}

export async function extractDroppedVideoFiles(dataTransfer: DataTransfer): Promise<DiscoveredVideoFile[]> {
  const out: DiscoveredVideoFile[] = [];
  const items = Array.from(dataTransfer.items ?? []);
  // Snapshot FileList synchronously before any `await`, because browsers clear
  // DataTransfer/items once the drop handler yields to the event loop.
  const snapshotFiles = Array.from(dataTransfer.files ?? []);

  const handlePromises: Array<Promise<FileSystemHandle | null>> = [];
  const webkitEntries: WebKitEntryLike[] = [];

  for (const item of items) {
    if (item.kind !== 'file') continue;
    const itemWithEntry = item as DataTransferItem & {
      getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
      webkitGetAsEntry?: () => WebKitEntryLike | null;
    };

    if (typeof itemWithEntry.getAsFileSystemHandle === 'function') {
      try {
        handlePromises.push(Promise.resolve(itemWithEntry.getAsFileSystemHandle()));
        continue;
      } catch {
        // Fall through to webkitGetAsEntry
      }
    }

    if (typeof itemWithEntry.webkitGetAsEntry === 'function') {
      const entry = itemWithEntry.webkitGetAsEntry();
      if (entry) {
        webkitEntries.push(entry);
      }
    }
  }

  let usedEntries = false;

  if (handlePromises.length > 0) {
    const handles = await Promise.allSettled(handlePromises);
    for (const res of handles) {
      if (res.status !== 'fulfilled' || !res.value) continue;
      const handle = res.value;
      usedEntries = true;
      try {
        if (handle.kind === 'file') {
          const fileHandle = handle as FileSystemFileHandle;
          const file = await fileHandle.getFile();
          if (isSupportedVideoFile(file)) {
            out.push({ file, fileHandle, relativePath: file.name });
          }
        } else if (handle.kind === 'directory') {
          const dirHandle = handle as FileSystemDirectoryHandle;
          await traverseDirectoryHandle(dirHandle, dirHandle.name, out);
        }
      } catch {
        // Ignore individual unreadable entry
      }
    }
  }

  if (!usedEntries && webkitEntries.length > 0) {
    usedEntries = true;
    for (const entry of webkitEntries) {
      await traverseWebKitEntry(entry, '', out);
    }
  }

  if ((!usedEntries || out.length === 0) && snapshotFiles.length > 0) {
    for (const file of snapshotFiles) {
      if (isSupportedVideoFile(file)) {
        out.push({ file, relativePath: file.name });
      }
    }
  }

  return naturalSort(out, (entry) => entry.relativePath);
}
