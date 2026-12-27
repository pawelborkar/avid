<script lang="ts">
  import {
    ACCENT_PRESETS,
    BACKGROUND_PRESETS,
    MAX_RECENT_WALLPAPERS,
    type GlassSettings
  } from '../types/media';
  import { toSafeCssBackgroundUrl } from '../utils/security';
  import { processWallpaperUpload } from '../utils/wallpaper';
  import Icon from './Icon.svelte';

  interface Props {
    open: boolean;
    settings: GlassSettings;
    onUpdate: (patch: Partial<GlassSettings>) => void;
    onReset: () => void;
    onClose: () => void;
  }

  let { open, settings, onUpdate, onReset, onClose }: Props = $props();
  let uploadError = $state<string | null>(null);
  let processingUpload = $state(false);
  let fileInputEl = $state<HTMLInputElement | null>(null);

  const recentWallpapers = $derived.by((): string[] => {
    const list: string[] = [];
    for (const url of settings.recentCustomBackgrounds ?? []) {
      if (toSafeCssBackgroundUrl(url) && !list.includes(url)) {
        list.push(url);
        if (list.length >= MAX_RECENT_WALLPAPERS) break;
      }
    }
    if (
      settings.customBackgroundUrl &&
      toSafeCssBackgroundUrl(settings.customBackgroundUrl) &&
      !list.includes(settings.customBackgroundUrl)
    ) {
      list.unshift(settings.customBackgroundUrl);
      if (list.length > MAX_RECENT_WALLPAPERS) {
        list.length = MAX_RECENT_WALLPAPERS;
      }
    }
    return list;
  });

  const emptyRecentSlotCount = $derived(Math.max(0, MAX_RECENT_WALLPAPERS - recentWallpapers.length));

  function openFilePicker(): void {
    if (processingUpload) return;
    fileInputEl?.click();
  }

  async function handleWallpaperUpload(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    uploadError = null;
    processingUpload = true;
    try {
      const result = await processWallpaperUpload(file);
      if (!result.ok) {
        uploadError = result.error;
        return;
      }
      const nextRecent = [
        result.dataUrl,
        ...recentWallpapers.filter((url) => url !== result.dataUrl)
      ].slice(0, MAX_RECENT_WALLPAPERS);
      onUpdate({
        customBackgroundUrl: result.dataUrl,
        recentCustomBackgrounds: nextRecent
      });
    } finally {
      processingUpload = false;
    }
  }

  function removeRecentWallpaper(urlToRemove: string): void {
    uploadError = null;
    const nextRecent = recentWallpapers.filter((url) => url !== urlToRemove);
    const patch: Partial<GlassSettings> = { recentCustomBackgrounds: nextRecent };
    if (settings.customBackgroundUrl === urlToRemove) {
      patch.customBackgroundUrl = null;
    }
    onUpdate(patch);
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="modal-backdrop gs-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label="Glass & Appearance Settings"
    tabindex="-1"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div class="glass-panel modal-card gs-card">
      <div class="gs-header">
        <div class="gs-title-group">
          <div class="gs-title-badge" aria-hidden="true">
            <Icon name="sliders" size={15} />
          </div>
          <div class="gs-title-copy">
            <h3>Glass &amp; Appearance</h3>
            <p class="gs-subtitle">Tune backdrop, frosted surface &amp; accent</p>
          </div>
        </div>
        <button type="button" class="gs-close-btn" aria-label="Close" onclick={onClose}>
          <Icon name="x" size={15} />
        </button>
      </div>

      <div class="gs-section">
        <span class="gs-label">Ambient Wallpaper</span>

        <div class="gs-swatch-well">
          <div class="gs-swatch-group" role="group" aria-label="Preset wallpapers">
            {#each BACKGROUND_PRESETS as preset (preset.id)}
              <button
                type="button"
                class={[
                  'gs-swatch',
                  !settings.customBackgroundUrl && settings.backgroundPreset === preset.id && 'selected'
                ]}
                style:background={preset.css}
                aria-label={preset.name}
                aria-pressed={!settings.customBackgroundUrl && settings.backgroundPreset === preset.id}
                data-name={preset.name}
                onclick={() =>
                  onUpdate({ backgroundPreset: preset.id, customBackgroundUrl: null })}
              ></button>
            {/each}
          </div>

          <span class="gs-well-divider" aria-hidden="true"></span>

          <div class="gs-swatch-group" role="group" aria-label="Recent uploaded wallpapers">
            {#each recentWallpapers as wallpaperUrl, idx (wallpaperUrl)}
              <div class="gs-custom-slot">
                <button
                  type="button"
                  class={[
                    'gs-swatch',
                    'gs-swatch-custom',
                    settings.customBackgroundUrl === wallpaperUrl && 'selected'
                  ]}
                  style:background-image={toSafeCssBackgroundUrl(wallpaperUrl) ?? undefined}
                  aria-label={`Saved Wallpaper ${idx + 1}`}
                  aria-pressed={settings.customBackgroundUrl === wallpaperUrl}
                  data-name={`Saved ${idx + 1}`}
                  onclick={() =>
                    onUpdate({ customBackgroundUrl: wallpaperUrl })}
                ></button>
                <button
                  type="button"
                  class="gs-swatch-remove"
                  aria-label={`Remove Saved Wallpaper ${idx + 1}`}
                  title="Remove from history"
                  onclick={() => removeRecentWallpaper(wallpaperUrl)}
                >
                  <Icon name="x" size={9} />
                </button>
              </div>
            {/each}
            {#each Array.from({ length: emptyRecentSlotCount }) as _, emptyIdx (`empty-${emptyIdx}`)}
              <button
                type="button"
                class="gs-swatch gs-swatch-empty"
                aria-label="Upload custom wallpaper slot"
                title="Upload custom image"
                disabled={processingUpload}
                onclick={openFilePicker}
              >
                <Icon name="plus" size={11} />
              </button>
            {/each}
          </div>
        </div>

        <label class={['gs-upload-btn', processingUpload && 'is-busy']}>
          <Icon name="upload" size={14} />
          <span>{processingUpload ? 'Optimizing…' : 'Upload Custom Image'}</span>
          <input
            bind:this={fileInputEl}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-label="Upload Custom Image"
            hidden
            disabled={processingUpload}
            onchange={(e) => void handleWallpaperUpload(e)}
          />
        </label>

        {#if uploadError}
          <div class="gs-error" role="alert">
            <Icon name="alert" size={13} />
            <span>{uploadError}</span>
          </div>
        {/if}
      </div>

      <div class="gs-sliders-well">
        <div class="gs-slider-row">
          <div class="gs-slider-head">
            <label for="blurSlider">Glass Blur</label>
            <span class="gs-value-pill">{settings.blurPx}px</span>
          </div>
          <input
            id="blurSlider"
            type="range"
            class="gs-range"
            min="0"
            max="40"
            step="1"
            value={settings.blurPx}
            style:--slider-progress={`${(settings.blurPx / 40) * 100}%`}
            oninput={(e) => onUpdate({ blurPx: Number(e.currentTarget.value) })}
          />
        </div>

        <div class="gs-slider-divider" aria-hidden="true"></div>

        <div class="gs-slider-row">
          <div class="gs-slider-head">
            <label for="opacitySlider">Surface Opacity</label>
            <span class="gs-value-pill">{Math.round(settings.surfaceOpacity * 100)}%</span>
          </div>
          <input
            id="opacitySlider"
            type="range"
            class="gs-range"
            min="0.18"
            max="0.85"
            step="0.02"
            value={settings.surfaceOpacity}
            style:--slider-progress={`${((settings.surfaceOpacity - 0.18) / (0.85 - 0.18)) * 100}%`}
            oninput={(e) => onUpdate({ surfaceOpacity: Number(e.currentTarget.value) })}
          />
        </div>

        <div class="gs-slider-divider" aria-hidden="true"></div>

        <div class="gs-slider-row">
          <div class="gs-slider-head">
            <label for="dimSlider">Backdrop Dimming</label>
            <span class="gs-value-pill">{Math.round(settings.backdropDim * 100)}%</span>
          </div>
          <input
            id="dimSlider"
            type="range"
            class="gs-range"
            min="0"
            max="0.82"
            step="0.02"
            value={settings.backdropDim}
            style:--slider-progress={`${(settings.backdropDim / 0.82) * 100}%`}
            oninput={(e) => onUpdate({ backdropDim: Number(e.currentTarget.value) })}
          />
        </div>
      </div>

      <div class="gs-accent-bar">
        <span class="gs-label">Accent Tint</span>
        <div class="gs-accent-row" role="group" aria-label="Accent tint presets">
          {#each ACCENT_PRESETS as accent (accent.hex)}
            <button
              type="button"
              class={[
                'gs-accent-dot',
                settings.accentColor.toLowerCase() === accent.hex.toLowerCase() && 'selected'
              ]}
              style:--dot-fill={accent.gradient ?? accent.hex}
              style:--dot-rgb={accent.rgb}
              aria-label={accent.label}
              aria-pressed={settings.accentColor.toLowerCase() === accent.hex.toLowerCase()}
              title={accent.gradient ? `${accent.label} (Gradient)` : accent.label}
              onclick={() => onUpdate({ accentColor: accent.hex })}
            ></button>
          {/each}
        </div>
      </div>

      <div class="gs-footer">
        <button type="button" class="gs-btn gs-btn-ghost" onclick={onReset}>
          Reset Defaults
        </button>
        <button type="button" class="gs-btn gs-btn-primary" onclick={onClose}>
          Done
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .gs-backdrop {
    padding: 12px;
  }

  .gs-card {
    max-width: 472px;
    max-height: calc(100dvh - 24px);
    padding: 18px 20px 16px;
    gap: 12px;
    border-radius: 22px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    background:
      linear-gradient(
        165deg,
        rgba(255, 255, 255, 0.085) 0%,
        rgba(255, 255, 255, 0.02) 34%,
        rgba(255, 255, 255, 0.004) 100%
      ),
      var(--glass-surface-float);
    box-shadow:
      0 28px 68px rgba(0, 0, 0, 0.52),
      0 6px 18px rgba(0, 0, 0, 0.24),
      inset 0 0.5px 0 rgba(255, 255, 255, 0.32),
      inset 0 -0.5px 0 rgba(255, 255, 255, 0.05);
    overflow-y: auto;
  }

  /* Header */
  .gs-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .gs-title-group {
    display: flex;
    align-items: center;
    gap: 11px;
    min-width: 0;
  }

  .gs-title-badge {
    width: 32px;
    height: 32px;
    border-radius: 10px;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    color: var(--accent);
    background: linear-gradient(
      160deg,
      rgba(var(--accent-rgb), 0.22) 0%,
      rgba(var(--accent-rgb), 0.08) 100%
    );
    border: 1px solid rgba(var(--accent-rgb), 0.28);
    box-shadow:
      inset 0 0.5px 0 rgba(255, 255, 255, 0.32),
      0 4px 14px rgba(var(--accent-rgb), 0.14);
  }

  .gs-title-copy {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .gs-title-copy h3 {
    margin: 0;
    font-size: 0.98rem;
    font-weight: 650;
    letter-spacing: -0.02em;
    line-height: 1.2;
    color: var(--text-primary);
  }

  .gs-subtitle {
    margin: 0;
    font-size: 0.72rem;
    color: var(--text-muted);
    line-height: 1.25;
  }

  .gs-close-btn {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    border: 1px solid var(--border-glass-subtle);
    background: rgba(255, 255, 255, 0.06);
    color: var(--text-secondary);
    display: grid;
    place-items: center;
    cursor: pointer;
    flex-shrink: 0;
    box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.16);
    transition:
      background 140ms ease,
      border-color 140ms ease,
      color 140ms ease,
      transform 130ms var(--ease-spring);
  }

  .gs-close-btn:hover {
    background: rgba(255, 255, 255, 0.14);
    border-color: var(--border-strong);
    color: #fff;
  }

  .gs-close-btn:active {
    transform: scale(0.92);
  }

  /* Sections & labels */
  .gs-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .gs-label {
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.015em;
    color: var(--text-secondary);
  }

  /* Full-width Liquid Glass upload button */
  .gs-upload-btn {
    width: 100%;
    height: 36px;
    padding: 0 14px;
    border-radius: 11px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: -0.005em;
    cursor: pointer;
    user-select: none;
    color: var(--accent);
    border: 1px solid rgba(var(--accent-rgb), 0.28);
    background: linear-gradient(
      180deg,
      rgba(var(--accent-rgb), 0.14) 0%,
      rgba(var(--accent-rgb), 0.07) 100%
    );
    box-shadow:
      inset 0 0.5px 0 rgba(255, 255, 255, 0.22),
      0 2px 10px rgba(0, 0, 0, 0.18);
    transition:
      background 140ms ease,
      border-color 140ms ease,
      color 140ms ease,
      box-shadow 140ms ease,
      transform 120ms var(--ease-spring);
  }

  .gs-upload-btn:hover:not(.is-busy) {
    background: linear-gradient(
      180deg,
      rgba(var(--accent-rgb), 0.22) 0%,
      rgba(var(--accent-rgb), 0.12) 100%
    );
    border-color: rgba(var(--accent-rgb), 0.48);
    color: #fff;
    box-shadow:
      inset 0 0.5px 0 rgba(255, 255, 255, 0.3),
      0 4px 14px rgba(var(--accent-rgb), 0.16);
  }

  .gs-upload-btn:active:not(.is-busy) {
    transform: scale(0.985);
  }

  .gs-upload-btn.is-busy {
    opacity: 0.65;
    cursor: wait;
  }

  /* Compact single-row preset + recent wallpapers well */
  .gs-swatch-well {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 13px;
    background: rgba(0, 0, 0, 0.2);
    border: 1px solid rgba(255, 255, 255, 0.08);
    box-shadow:
      inset 0 1px 2px rgba(0, 0, 0, 0.24),
      inset 0 -0.5px 0 rgba(255, 255, 255, 0.05);
  }

  .gs-swatch-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
  }

  .gs-well-divider {
    width: 1px;
    height: 24px;
    background: var(--separator-hairline);
    flex-shrink: 0;
  }

  .gs-custom-slot {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
  }

  .gs-swatch {
    position: relative;
    flex: 1;
    min-width: 34px;
    height: 32px;
    padding: 0;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background-size: cover;
    background-position: center;
    background-repeat: no-repeat;
    cursor: pointer;
    box-shadow:
      0 3px 10px rgba(0, 0, 0, 0.28),
      inset 0 0.5px 0 rgba(255, 255, 255, 0.26);
    transition:
      transform 140ms var(--ease-spring),
      border-color 140ms ease,
      box-shadow 140ms ease;
  }

  .gs-swatch::after {
    content: attr(data-name);
    position: absolute;
    left: 50%;
    bottom: calc(100% + 7px);
    transform: translateX(-50%) translateY(3px);
    padding: 3px 8px;
    border-radius: 7px;
    background: rgba(16, 20, 30, 0.92);
    border: 1px solid rgba(255, 255, 255, 0.18);
    color: #fff;
    font-size: 0.67rem;
    font-weight: 500;
    white-space: nowrap;
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.4);
    pointer-events: none;
    opacity: 0;
    transition: opacity 130ms ease, transform 130ms ease;
    z-index: 30;
  }

  .gs-swatch:hover {
    transform: translateY(-1px) scale(1.04);
    border-color: rgba(255, 255, 255, 0.36);
  }

  .gs-swatch:not(.gs-swatch-empty):hover::after,
  .gs-swatch:not(.gs-swatch-empty):focus-visible::after {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }

  .gs-swatch.selected {
    border-color: var(--accent);
    box-shadow:
      0 0 0 2px rgba(var(--accent-rgb), 0.34),
      0 4px 12px rgba(0, 0, 0, 0.34),
      inset 0 0.5px 0 rgba(255, 255, 255, 0.34);
  }

  .gs-swatch-empty {
    display: grid;
    place-items: center;
    background: rgba(255, 255, 255, 0.03);
    border: 1px dashed rgba(255, 255, 255, 0.16);
    color: rgba(255, 255, 255, 0.32);
    box-shadow: none;
  }

  .gs-swatch-empty:hover:not(:disabled) {
    background: rgba(var(--accent-rgb), 0.1);
    border-color: rgba(var(--accent-rgb), 0.45);
    color: var(--accent);
  }

  .gs-swatch-remove {
    position: absolute;
    top: -5px;
    right: -5px;
    width: 15px;
    height: 15px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.24);
    background: rgba(18, 22, 32, 0.94);
    color: rgba(255, 255, 255, 0.85);
    display: grid;
    place-items: center;
    cursor: pointer;
    opacity: 0;
    transform: scale(0.8);
    transition: opacity 120ms ease, transform 120ms var(--ease-spring), background 120ms ease;
    z-index: 5;
  }

  .gs-custom-slot:hover .gs-swatch-remove,
  .gs-custom-slot:focus-within .gs-swatch-remove {
    opacity: 1;
    transform: scale(1);
  }

  .gs-swatch-remove:hover {
    background: var(--danger);
    border-color: transparent;
    color: #fff;
  }

  .gs-error {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 9px;
    background: rgba(239, 68, 68, 0.12);
    border: 1px solid rgba(255, 105, 97, 0.32);
    color: #ff9c97;
    font-size: 0.72rem;
    line-height: 1.3;
  }

  /* Grouped sliders well */
  .gs-sliders-well {
    display: flex;
    flex-direction: column;
    gap: 9px;
    padding: 12px 14px;
    border-radius: 14px;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid rgba(255, 255, 255, 0.08);
    box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.12);
  }

  .gs-slider-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .gs-slider-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .gs-slider-head label {
    font-size: 0.75rem;
    font-weight: 550;
    color: var(--text-primary);
    letter-spacing: -0.005em;
  }

  .gs-value-pill {
    min-width: 40px;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.28);
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: var(--accent);
    font-size: 0.7rem;
    font-weight: 600;
    text-align: center;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.01em;
  }

  .gs-slider-divider {
    height: 1px;
    background: rgba(255, 255, 255, 0.06);
  }

  /* Custom Liquid Glass range sliders */
  .gs-range {
    --slider-track-size: 6px;
    --slider-thumb-size: 16px;
    --slider-track-color: rgba(255, 255, 255, 0.12);
    --slider-fill-color: var(--accent);
    height: 20px;
  }

  .gs-range::-webkit-slider-runnable-track {
    height: 6px;
    border-radius: 999px;
    background:
      var(--accent-gradient) 0 / var(--slider-progress) 100% no-repeat,
      rgba(255, 255, 255, 0.12);
    box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.34);
  }

  .gs-range::-webkit-slider-thumb {
    width: 16px;
    height: 16px;
    margin-top: -5px;
    border-radius: 50%;
    border: 1.5px solid rgba(255, 255, 255, 0.92);
    background: radial-gradient(circle at 32% 30%, #ffffff 0%, #e7eef7 70%, #cdd7e6 100%);
    box-shadow:
      0 2px 8px rgba(0, 0, 0, 0.48),
      0 0 0 1px rgba(var(--accent-rgb), 0.28);
  }

  .gs-range:hover::-webkit-slider-thumb {
    transform: scale(1.12);
    box-shadow:
      0 2px 10px rgba(0, 0, 0, 0.52),
      0 0 0 4px rgba(var(--accent-rgb), 0.22);
  }

  .gs-range:active::-webkit-slider-thumb {
    transform: scale(0.98);
    box-shadow:
      0 1px 6px rgba(0, 0, 0, 0.5),
      0 0 0 5px rgba(var(--accent-rgb), 0.28);
  }

  .gs-range::-moz-range-track {
    height: 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.12);
    box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.34);
  }

  .gs-range::-moz-range-progress {
    height: 6px;
    border-radius: 999px;
    background: var(--accent-gradient);
  }

  .gs-range::-moz-range-thumb {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 1.5px solid rgba(255, 255, 255, 0.92);
    background: radial-gradient(circle at 32% 30%, #ffffff 0%, #e7eef7 70%, #cdd7e6 100%);
    box-shadow:
      0 2px 8px rgba(0, 0, 0, 0.48),
      0 0 0 1px rgba(var(--accent-rgb), 0.28);
  }

  /* Inline Accent Tint bar */
  .gs-accent-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 14px;
    border-radius: 13px;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid rgba(255, 255, 255, 0.08);
    box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.12);
  }

  .gs-accent-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .gs-accent-dot {
    position: relative;
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 50%;
    border: 1.5px solid rgba(255, 255, 255, 0.22);
    background:
      radial-gradient(
        circle at 32% 28%,
        rgba(255, 255, 255, 0.45) 0%,
        rgba(255, 255, 255, 0) 48%
      ),
      var(--dot-fill);
    cursor: pointer;
    box-shadow:
      0 2px 6px rgba(0, 0, 0, 0.32),
      inset 0 0.5px 0 rgba(255, 255, 255, 0.45);
    transition:
      transform 140ms var(--ease-spring),
      border-color 140ms ease,
      box-shadow 140ms ease;
  }

  .gs-accent-dot:hover {
    transform: scale(1.12);
  }

  .gs-accent-dot.selected {
    border-color: #fff;
    transform: scale(1.14);
    box-shadow:
      0 0 0 3px rgba(var(--dot-rgb), 0.32),
      0 3px 10px rgba(var(--dot-rgb), 0.42),
      inset 0 0.5px 0 rgba(255, 255, 255, 0.6);
  }

  /* Footer buttons */
  .gs-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-top: 12px;
    border-top: 1px solid var(--separator-hairline);
  }

  .gs-btn {
    height: 34px;
    padding: 0 16px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 0.8rem;
    font-weight: 600;
    letter-spacing: -0.005em;
    cursor: pointer;
    transition:
      transform 120ms var(--ease-spring),
      background 140ms ease,
      border-color 140ms ease,
      box-shadow 140ms ease,
      filter 140ms ease;
  }

  .gs-btn:active {
    transform: scale(0.96);
  }

  .gs-btn-ghost {
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.06);
    color: var(--text-secondary);
    box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.14);
  }

  .gs-btn-ghost:hover {
    background: rgba(255, 255, 255, 0.12);
    border-color: rgba(255, 255, 255, 0.22);
    color: var(--text-primary);
  }

  .gs-btn-primary {
    min-width: 84px;
    border: 1px solid rgba(var(--accent-rgb), 0.65);
    background: var(--accent-gradient);
    color: var(--accent-contrast);
    box-shadow:
      0 6px 18px rgba(var(--accent-rgb), 0.26),
      inset 0 0.5px 0 rgba(255, 255, 255, 0.62);
  }

  .gs-btn-primary:hover {
    filter: brightness(1.07);
    box-shadow:
      0 8px 22px rgba(var(--accent-rgb), 0.36),
      inset 0 0.5px 0 rgba(255, 255, 255, 0.72);
  }

  @media (max-width: 460px) {
    .gs-swatch-well {
      flex-direction: column;
      align-items: stretch;
    }

    .gs-well-divider {
      width: 100%;
      height: 1px;
    }
  }
</style>
