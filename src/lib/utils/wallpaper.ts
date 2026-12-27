import { ObjectUrlManager, sharedObjectUrls } from './object-url';
import { MAX_CUSTOM_WALLPAPER_DATA_URL_CHARS, isSafeRasterImageDataUrl } from './security';

const ALLOWED_RASTER_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_INPUT_FILE_BYTES = 15 * 1024 * 1024; // 15 MB input ceiling
const MAX_OUTPUT_DIMENSION = 1920;

export interface WallpaperProcessResult {
  ok: true;
  dataUrl: string;
}

export interface WallpaperProcessError {
  ok: false;
  error: string;
}

export type WallpaperOutcome = WallpaperProcessResult | WallpaperProcessError;

/**
 * Validates and re-encodes an uploaded wallpaper image into a bounded raster
 * JPEG data URL. Rejects SVG/non-raster MIME types to prevent embedded script
 * or foreignObject attacks and prevents multi-megabyte base64 memory bloat.
 */
export async function processWallpaperUpload(
  file: File,
  urlManager: ObjectUrlManager = sharedObjectUrls
): Promise<WallpaperOutcome> {
  const mime = file.type.toLowerCase();
  const isSvgByName = /\.svgz?$/i.test(file.name);
  if (isSvgByName || mime === 'image/svg+xml' || !ALLOWED_RASTER_TYPES.has(mime)) {
    return {
      ok: false,
      error: 'Only raster images (JPEG, PNG, WebP) are supported for custom wallpapers.'
    };
  }

  if (file.size <= 0 || file.size > MAX_INPUT_FILE_BYTES) {
    return {
      ok: false,
      error: 'Wallpaper image must be under 15 MB.'
    };
  }

  const objectUrl = urlManager.create(file, 'wallpaper-decode');
  const canvas = document.createElement('canvas');

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = 'async';
      el.onload = () => {
        el.onload = null;
        el.onerror = null;
        resolve(el);
      };
      el.onerror = () => {
        el.onload = null;
        el.onerror = null;
        reject(new Error('Unable to decode image.'));
      };
      el.src = objectUrl;
    });

    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    if (natW <= 0 || natH <= 0) {
      return { ok: false, error: 'Image dimensions are invalid.' };
    }

    const scale = Math.min(1, MAX_OUTPUT_DIMENSION / Math.max(natW, natH));
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { ok: false, error: 'Canvas rendering is unavailable.' };
    }

    ctx.drawImage(img, 0, 0, width, height);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    if (dataUrl.length > MAX_CUSTOM_WALLPAPER_DATA_URL_CHARS) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    }

    if (!isSafeRasterImageDataUrl(dataUrl)) {
      return {
        ok: false,
        error: 'Compressed wallpaper exceeded the safe storage limit.'
      };
    }

    return { ok: true, dataUrl };
  } catch {
    return {
      ok: false,
      error: 'Could not decode this image file.'
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    urlManager.revoke(objectUrl);
  }
}
