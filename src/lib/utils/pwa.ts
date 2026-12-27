import { isTauriRuntime } from '../player/mpv-tauri-adapter';

export interface RegisterPwaOptions {
  /** Override production-mode detection (useful for unit tests). */
  isProd?: boolean;
  /** Custom service worker URL (defaults to `/sw.js`). */
  swUrl?: string;
}

/**
 * Registers the PWA service worker when running in a production browser context.
 * Skips registration in development (to avoid interfering with Vite HMR) and
 * inside the Tauri desktop runtime (which serves bundled assets locally).
 */
export async function registerPwaServiceWorker(
  options: RegisterPwaOptions = {}
): Promise<ServiceWorkerRegistration | null> {
  const isProd = options.isProd ?? import.meta.env.PROD;
  const swUrl = options.swUrl ?? '/sw.js';

  if (!isProd) return null;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return null;
  if (isTauriRuntime()) return null;
  if (!('serviceWorker' in navigator) || typeof navigator.serviceWorker?.register !== 'function') {
    return null;
  }

  try {
    return await navigator.serviceWorker.register(swUrl, { scope: '/' });
  } catch (error) {
    console.warn('[PWA] Service worker registration failed:', error);
    return null;
  }
}
