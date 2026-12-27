import { ObjectUrlManager, sharedObjectUrls } from '../utils/object-url';
import { MAX_THUMBNAIL_DATA_URL_CHARS, isSafeRasterImageDataUrl } from '../utils/security';

export interface ExtractedVideoMetadata {
  duration: number;
  thumbnail: string | null;
}

export interface ExtractMetadataOptions {
  metadataTimeoutMs?: number;
  seekTimeoutMs?: number;
  thumbnailWidth?: number;
  thumbnailMaxHeight?: number;
  signal?: AbortSignal;
  urlManager?: ObjectUrlManager;
}

export async function extractVideoMetadata(
  file: File,
  options: ExtractMetadataOptions = {}
): Promise<ExtractedVideoMetadata> {
  if (options.signal?.aborted) {
    return { duration: 0, thumbnail: null };
  }

  const metadataTimeoutMs = options.metadataTimeoutMs ?? 4500;
  const seekTimeoutMs = options.seekTimeoutMs ?? 3000;
  const thumbnailWidth = Math.min(320, Math.max(64, options.thumbnailWidth ?? 240));
  const thumbnailMaxHeight = Math.min(320, Math.max(64, options.thumbnailMaxHeight ?? 240));
  const urlManager = options.urlManager ?? sharedObjectUrls;

  const url = urlManager.create(file, 'thumbnail-extract');
  const video = document.createElement('video');
  video.controls = false;
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  video.src = url;

  let canvas: HTMLCanvasElement | null = null;
  let activeTimer: ReturnType<typeof setTimeout> | null = null;
  let onAbortCleanup: (() => void) | null = null;

  const clearPendingTimer = () => {
    if (activeTimer !== null) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
  };

  try {
    const duration = await new Promise<number>((resolve) => {
      let settled = false;
      const done = (val: number) => {
        if (settled) return;
        settled = true;
        clearPendingTimer();
        if (onAbortCleanup && options.signal) {
          options.signal.removeEventListener('abort', onAbortCleanup);
          onAbortCleanup = null;
        }
        resolve(val);
      };

      onAbortCleanup = () => done(0);
      options.signal?.addEventListener('abort', onAbortCleanup, { once: true });

      activeTimer = setTimeout(() => done(0), metadataTimeoutMs);
      video.onloadedmetadata = () => {
        done(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0);
      };
      video.onerror = () => done(0);
    });

    let thumbnail: string | null = null;
    if (duration > 0 && !options.signal?.aborted) {
      const seekToSec = Math.min(Math.max(duration * 0.14, 0.35), Math.max(duration - 0.35, 0));
      thumbnail = await new Promise<string | null>((resolve) => {
        let settled = false;
        const done = (val: string | null) => {
          if (settled) return;
          settled = true;
          clearPendingTimer();
          if (onAbortCleanup && options.signal) {
            options.signal.removeEventListener('abort', onAbortCleanup);
            onAbortCleanup = null;
          }
          resolve(val);
        };

        onAbortCleanup = () => done(null);
        options.signal?.addEventListener('abort', onAbortCleanup, { once: true });

        activeTimer = setTimeout(() => done(null), seekTimeoutMs);
        video.onseeked = () => {
          try {
            const natW = video.videoWidth > 0 ? video.videoWidth : 16;
            const natH = video.videoHeight > 0 ? video.videoHeight : 9;
            const scale = Math.min(thumbnailWidth / natW, thumbnailMaxHeight / natH, 1);
            const width = Math.max(1, Math.round(natW * scale));
            const height = Math.max(1, Math.round(natH * scale));

            canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, width, height);
              const encoded = canvas.toDataURL('image/jpeg', 0.72);
              done(
                isSafeRasterImageDataUrl(encoded, MAX_THUMBNAIL_DATA_URL_CHARS) ? encoded : null
              );
              return;
            }
          } catch {
            // Canvas extraction unavailable
          }
          done(null);
        };
        video.onerror = () => done(null);
        try {
          video.currentTime = seekToSec;
        } catch {
          done(null);
        }
      });
    }

    return { duration, thumbnail };
  } finally {
    clearPendingTimer();
    if (onAbortCleanup && options.signal) {
      options.signal.removeEventListener('abort', onAbortCleanup);
    }
    video.onloadedmetadata = null;
    video.onseeked = null;
    video.onerror = null;
    try {
      video.pause();
    } catch {
      // Ignore pause errors in non-media environments
    }
    video.removeAttribute('src');
    if (typeof video.load === 'function') {
      try {
        video.load();
      } catch {
        // Ignore load reset errors in non-media environments
      }
    }
    if (canvas) {
      (canvas as HTMLCanvasElement).width = 0;
      (canvas as HTMLCanvasElement).height = 0;
      canvas = null;
    }
    urlManager.revoke(url);
  }
}
