import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerPwaServiceWorker } from './pwa';

const ORIGINAL_SERVICE_WORKER = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
const ORIGINAL_TAURI = (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;

function mockServiceWorker(register: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { register }
  });
}

afterEach(() => {
  if (ORIGINAL_SERVICE_WORKER) {
    Object.defineProperty(navigator, 'serviceWorker', ORIGINAL_SERVICE_WORKER);
  } else {
    delete (navigator as unknown as Record<string, unknown>).serviceWorker;
  }

  if (ORIGINAL_TAURI === undefined) {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  } else {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = ORIGINAL_TAURI;
  }
});

describe('registerPwaServiceWorker', () => {
  it('skips registration outside production mode', async () => {
    const register = vi.fn();
    mockServiceWorker(register);

    const result = await registerPwaServiceWorker({ isProd: false });

    expect(result).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it('skips registration inside Tauri runtime', async () => {
    const register = vi.fn();
    mockServiceWorker(register);
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};

    const result = await registerPwaServiceWorker({ isProd: true });

    expect(result).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it('skips registration when serviceWorker API is unavailable', async () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: undefined
    });

    const result = await registerPwaServiceWorker({ isProd: true });

    expect(result).toBeNull();
  });

  it('registers /sw.js with root scope in production browser mode', async () => {
    const fakeRegistration = { scope: '/' } as ServiceWorkerRegistration;
    const register = vi.fn().mockResolvedValue(fakeRegistration);
    mockServiceWorker(register);

    const result = await registerPwaServiceWorker({ isProd: true });

    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(result).toBe(fakeRegistration);
  });

  it('returns null and warns instead of throwing when registration fails', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const register = vi.fn().mockRejectedValue(new Error('SecurityError'));
    mockServiceWorker(register);

    const result = await registerPwaServiceWorker({ isProd: true });

    expect(result).toBeNull();
    expect(warnSpy).toHaveBeenCalledOnce();
  });
});
