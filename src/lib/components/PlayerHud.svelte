<script lang="ts">
  import { SPEED_OPTIONS, type ActiveEngine, type VideoFit } from '../types/media';
  import { formatDuration } from '../utils/format';
  import Icon from './Icon.svelte';

  interface Props {
    title?: string;
    hasLeftToggle?: boolean;
    hasRightToggle?: boolean;
    isPlaying: boolean;
    isBuffering: boolean;
    currentTime: number;
    duration: number;
    bufferedEnd: number;
    volume: number;
    muted: boolean;
    playbackRate: number;
    playbackQuality?: string | null;
    ytNativeControls?: boolean;
    videoFit: VideoFit;
    showRemaining: boolean;
    theaterMode: boolean;
    isFullscreen: boolean;
    supportsPip: boolean;
    activeEngine: ActiveEngine;
    idle?: boolean;
    settingsOpen?: boolean;
    isScrubbing?: boolean;
    isHoveringHud?: boolean;
    onTogglePlay: () => void;
    onToggleMute: () => void;
    onVolumeChange: (volume: number) => void;
    onSeek: (seconds: number) => void;
    onToggleRemaining: () => void;
    onPlaybackRateChange: (rate: number) => void;
    onVideoFitChange: (fit: VideoFit) => void;
    onToggleYtNativeControls?: () => void;
    onToggleTheater: () => void;
    onTogglePip: () => void;
    onToggleFullscreen: () => void;
    onActivity?: () => void;
  }

  let {
    title = '',
    hasLeftToggle = false,
    hasRightToggle = false,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    bufferedEnd,
    volume,
    muted,
    playbackRate,
    playbackQuality = null,
    ytNativeControls = false,
    videoFit,
    showRemaining,
    theaterMode,
    isFullscreen,
    supportsPip,
    activeEngine,
    idle = $bindable(false),
    settingsOpen = $bindable(false),
    isScrubbing = $bindable(false),
    isHoveringHud = $bindable(false),
    onTogglePlay,
    onToggleMute,
    onVolumeChange,
    onSeek,
    onToggleRemaining,
    onPlaybackRateChange,
    onVideoFitChange,
    onToggleYtNativeControls,
    onToggleTheater,
    onTogglePip,
    onToggleFullscreen,
    onActivity
  }: Props = $props();

  let progressEl = $state<HTMLDivElement | null>(null);
  let hoverPct = $state<number>(0);
  let hoverSeconds = $state<number>(0);

  let playedPct = $derived(duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0);
  let bufferedPct = $derived(duration > 0 ? Math.max(0, Math.min(100, (bufferedEnd / duration) * 100)) : 0);
  let remainingLabel = $derived.by(() => {
    if (duration <= 0) {
      return activeEngine === 'youtube' ? 'LIVE' : '0:00';
    }
    return showRemaining
      ? `-${formatDuration(Math.max(0, duration - currentTime))}`
      : formatDuration(duration);
  });

  function ratioFromClientX(clientX: number): number {
    if (!progressEl) return 0;
    const rect = progressEl.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }

  function handlePointerDown(event: PointerEvent): void {
    if (!progressEl) return;
    isScrubbing = true;
    idle = false;
    onActivity?.();
    progressEl.setPointerCapture?.(event.pointerId);
    const ratio = ratioFromClientX(event.clientX);
    hoverPct = ratio * 100;
    hoverSeconds = duration * ratio;
    if (duration > 0) {
      onSeek(hoverSeconds);
    }
  }

  function handlePointerMove(event: PointerEvent): void {
    const ratio = ratioFromClientX(event.clientX);
    hoverPct = ratio * 100;
    hoverSeconds = duration * ratio;
    if (isScrubbing && duration > 0) {
      onSeek(hoverSeconds);
    }
  }

  function handlePointerUp(event: PointerEvent): void {
    if (!isScrubbing) return;
    isScrubbing = false;
    progressEl?.releasePointerCapture?.(event.pointerId);
  }

  function handleScrubKeydown(event: KeyboardEvent): void {
    if (duration <= 0) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      onSeek(Math.min(duration, currentTime + 5));
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onSeek(Math.max(0, currentTime - 5));
    }
  }

  function toggleSettingsMenu(event: MouseEvent): void {
    event.stopPropagation();
    settingsOpen = !settingsOpen;
    idle = false;
    onActivity?.();
  }
</script>

<div class="player-hud" data-testid="player-hud" data-idle={idle ? 'true' : 'false'}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="hud-click-layer"
    onclick={() => {
      if (settingsOpen) {
        settingsOpen = false;
      } else {
        onTogglePlay();
      }
      onActivity?.();
    }}
    ondblclick={onToggleFullscreen}
  ></div>

  {#if title}
    <div
      class={['hud-top-bar', hasLeftToggle && 'offset-left', hasRightToggle && 'offset-right']}
    >
      <div class="hud-video-title" data-testid="hud-title" {title}>
        {title}
      </div>
    </div>
  {/if}

  <button
    type="button"
    class={['hud-center-play', isPlaying && 'playing']}
    aria-label={isPlaying ? 'Pause' : 'Play'}
    onclick={(e) => {
      e.stopPropagation();
      onTogglePlay();
      onActivity?.();
    }}
  >
    <Icon name={isPlaying ? 'pause' : 'play'} size={26} />
  </button>

  {#if isBuffering}
    <div class="hud-spinner" aria-label="Buffering"></div>
  {/if}

  {#if settingsOpen}
    <div
      class="hud-settings-menu"
      role="menu"
      aria-label="Playback Settings"
      tabindex="-1"
      onpointerenter={() => {
        isHoveringHud = true;
        idle = false;
      }}
      onpointerleave={() => {
        isHoveringHud = false;
      }}
    >
      <div class="hud-menu-title">Playback Speed</div>
      <div class="hud-speed-grid">
        {#each SPEED_OPTIONS as rate (rate)}
          <button
            type="button"
            class={['hud-speed-opt', playbackRate === rate && 'active']}
            role="menuitemradio"
            aria-checked={playbackRate === rate}
            onclick={() => onPlaybackRateChange(rate)}
          >
            {rate}x
          </button>
        {/each}
      </div>

      <div class="hud-menu-title">Video Fit</div>
      <div class="hud-fit-row">
        <button
          type="button"
          class={['hud-speed-opt', videoFit === 'contain' && 'active']}
          role="menuitemradio"
          aria-checked={videoFit === 'contain'}
          onclick={() => onVideoFitChange('contain')}
        >
          Contain
        </button>
        <button
          type="button"
          class={['hud-speed-opt', videoFit === 'cover' && 'active']}
          role="menuitemradio"
          aria-checked={videoFit === 'cover'}
          onclick={() => onVideoFitChange('cover')}
        >
          Fill
        </button>
      </div>

      {#if activeEngine === 'youtube'}
        <div class="hud-quality-section">
          <div class="hud-quality-header">
            <span class="hud-menu-title">Quality</span>
            <span class="hud-quality-value" data-testid="hud-quality-value">
              {playbackQuality ?? 'Auto'}
            </span>
          </div>
          {#if onToggleYtNativeControls}
            <button
              type="button"
              class={['hud-speed-opt', 'hud-native-btn', ytNativeControls && 'active']}
              role="menuitem"
              onclick={onToggleYtNativeControls}
            >
              {ytNativeControls ? 'Hide YouTube Controls' : 'YouTube Controls (Change Quality)'}
            </button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  <div
    class="hud-bottom-wrap"
    role="toolbar"
    aria-label="Player controls"
    tabindex="-1"
    onpointerenter={() => {
      isHoveringHud = true;
      idle = false;
    }}
    onpointerleave={() => {
      isHoveringHud = false;
    }}
  >
    <div class="hud-pill">
      <button
        type="button"
        class="hud-btn"
        aria-label={isPlaying ? 'Pause' : 'Play'}
        title="Play / Pause (Space)"
        onclick={onTogglePlay}
      >
        <Icon name={isPlaying ? 'pause' : 'play'} size={16} />
      </button>

      <div class="hud-vol-group">
        <button
          type="button"
          class="hud-btn"
          aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
          title="Mute / Unmute (m)"
          onclick={onToggleMute}
        >
          <Icon name={muted || volume === 0 ? 'volume-muted' : 'volume'} size={17} />
        </button>
        <div class="hud-vol-slider-wrap">
          <input
            type="range"
            class="hud-vol-slider"
            min="0"
            max="1"
            step="0.02"
            value={muted ? 0 : volume}
            style:--slider-progress={`${Math.round((muted ? 0 : volume) * 100)}%`}
            aria-label="Volume"
            aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
            oninput={(e) => {
              const target = e.currentTarget;
              onVolumeChange(Number(target.value));
            }}
          />
        </div>
      </div>

      <span class="hud-time" data-testid="hud-current-time">{formatDuration(currentTime)}</span>

      <div
        bind:this={progressEl}
        class={['hud-progress-wrap', isScrubbing && 'scrubbing']}
        role="slider"
        tabindex="0"
        aria-label="Seek timeline"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, Math.floor(duration))}
        aria-valuenow={Math.floor(currentTime)}
        onpointerdown={handlePointerDown}
        onpointermove={handlePointerMove}
        onpointerup={handlePointerUp}
        onpointercancel={handlePointerUp}
        onkeydown={handleScrubKeydown}
      >
        <div class="hud-progress-track">
          <div class="hud-buffered-bar" style:width="{bufferedPct}%"></div>
          <div class="hud-played-bar" style:width="{playedPct}%"></div>
          <div class="hud-thumb-dot" style:left="{playedPct}%"></div>
        </div>
        <div class="hud-hover-time" style:left="{hoverPct}%">{formatDuration(hoverSeconds)}</div>
      </div>

      <button
        type="button"
        class="hud-time hud-time-btn"
        aria-label="Toggle remaining or total time"
        title="Click to toggle remaining / total time"
        onclick={onToggleRemaining}
      >
        {remainingLabel}
      </button>

      <button
        type="button"
        class={['hud-btn', settingsOpen && 'active']}
        aria-label="Playback settings"
        aria-haspopup="menu"
        aria-expanded={settingsOpen}
        title="Speed & Video Settings"
        onclick={toggleSettingsMenu}
      >
        <Icon name="settings" size={17} />
        {#if playbackRate !== 1}
          <span class="hud-speed-badge" data-testid="hud-speed-badge">{playbackRate}x</span>
        {/if}
      </button>

      <button
        type="button"
        class={['hud-btn', theaterMode && 'active']}
        aria-label={theaterMode ? 'Exit theater mode' : 'Enter theater mode'}
        title="Theater Mode (t)"
        onclick={onToggleTheater}
      >
        <Icon name="theater" size={17} />
      </button>

      {#if supportsPip && activeEngine === 'local'}
        <button
          type="button"
          class="hud-btn"
          aria-label="Picture in Picture"
          title="Picture-in-Picture"
          onclick={onTogglePip}
        >
          <Icon name="pip" size={17} />
        </button>
      {/if}

      <button
        type="button"
        class="hud-btn"
        aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        title="Fullscreen (f)"
        onclick={onToggleFullscreen}
      >
        <Icon name={isFullscreen ? 'exit-fullscreen' : 'fullscreen'} size={16} />
      </button>
    </div>
  </div>
</div>
