import type JASSUB from 'jassub';

/**
 * Lazy-loaded wrapper around JASSUB (libass WASM running inside a Web Worker)
 * for styled ASS/SSA subtitle rendering over a `<canvas>` or `<video>` stage.
 * Zero COEP headers required; cleans up its worker and WASM memory on destroy().
 */
export class JassubSubtitleController {
  private instance: JASSUB | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private destroyed = false;

  async mount(container: HTMLElement, assContent: string): Promise<boolean> {
    await this.destroy();
    this.destroyed = false;

    if (typeof Worker === 'undefined' || typeof document === 'undefined') {
      return false;
    }

    try {
      const [{ default: JassubCtor }, wasmRes, modernWasmRes, workerRes, modernWorkerRes] =
        await Promise.all([
          import('jassub'),
          import('jassub/dist/wasm/jassub-worker.wasm?url'),
          import('jassub/dist/wasm/jassub-worker-modern.wasm?url'),
          import('jassub/dist/wasm/jassub-worker.js?url'),
          import('jassub/dist/wasm/jassub-worker-modern.js?url')
        ]);

      if (this.destroyed) return false;

      const canvas = document.createElement('canvas');
      canvas.className = 'webcodecs-sub-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      container.appendChild(canvas);
      this.canvas = canvas;

      const instance = new JassubCtor({
        canvas,
        subContent: assContent,
        wasmUrl: wasmRes.default,
        modernWasmUrl: modernWasmRes.default,
        wasmWorkerUrl: workerRes.default,
        modernWasmWorkerUrl: modernWorkerRes.default,
        queryFonts: false,
        defaultFont: 'sans-serif',
        libassMemoryLimit: 64
      });

      this.instance = instance;
      await instance.ready;
      return !this.destroyed;
    } catch {
      await this.destroy();
      return false;
    }
  }

  async setTrack(assContent: string): Promise<void> {
    if (!this.instance || this.destroyed) return;
    await this.instance.renderer.setTrack(assContent);
  }

  async renderAt(mediaTime: number, width: number, height: number): Promise<void> {
    if (!this.instance || this.destroyed) return;
    if (width <= 0 || height <= 0) return;
    try {
      await this.instance.manualRender({
        expectedDisplayTime: performance.now(),
        mediaTime,
        width,
        height
      });
    } catch {
      // Ignore transient render errors during seek/destroy
    }
  }

  async resize(width: number, height: number): Promise<void> {
    if (!this.instance || this.destroyed) return;
    try {
      await this.instance.resize(true, width, height);
    } catch {
      // Ignore resize errors
    }
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    const old = this.instance;
    this.instance = null;
    if (old) {
      try {
        await old.destroy();
      } catch {
        // Ignore teardown errors
      }
    }
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.canvas.remove();
      this.canvas = null;
    }
  }
}
