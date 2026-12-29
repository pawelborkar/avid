<script lang="ts">
  import type { PlaybackAdapter } from '../player/adapter';
  import { MpvTauriAdapter, isTauriRuntime } from '../player/mpv-tauri-adapter';
  import { VideoJsAdapter } from '../player/videojs-adapter';
  import {
    WebCodecsAdapter,
    shouldPreferWebCodecs,
    supportsWebCodecs
  } from '../player/webcodecs-adapter';
  import { YouTubeAdapter } from '../player/youtube-adapter';
  import type { CinemaStore } from '../state/cinema.svelte';
  import type { VideoFit } from '../types/media';
  import { isValidYouTubeVideoId } from '../utils/security';
  import Icon from './Icon.svelte';
  import PlayerHud from './PlayerHud.svelte';

  interface Props {
    store: CinemaStore;
    onAddFiles: () => void;
    onAddFolder: () => void;
    onOpenYouTube: () => void;
    isPseudoFullscreen?: boolean;
    onToggleFullscreen: () => void;
    stageEl?: HTMLDivElement | null;
  }

  let {
    store,
    onAddFiles,
    onAddFolder,
    onOpenYouTube,
    isPseudoFullscreen = false,
    onToggleFullscreen,
    stageEl = $bindable(null)
  }: Props = $props();

  let localHost = $state<HTMLDivElement | null>(null);
  let webcodecsHost = $state<HTMLDivElement | null>(null);
  let ytHost = $state<HTMLDivElement | null>(null);

  let idle = $state(false);
  let settingsOpen = $state(false);
  let isScrubbing = $state(false);
  let isHoveringHud = $state(false);
  let isNativeFullscreen = $state(false);
  let ytNativeControls = $state(false);
  let activeLocalBackend = $state<'videojs' | 'webcodecs' | 'mpv'>('videojs');
  let webcodecsFallbackAttempted = false;
  let videojsFallbackAttempted = false;
  let lastWebCodecsError: string | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let lastLoadedKey = '';

  const localAdapter = new VideoJsAdapter({
    onSnapshot: (patch) => store.applySnapshot(patch),
    onEnded: () => void store.handleTrackEnded(),
    onWarning: (msg) => store.pushToast(msg),
    onError: (msg) => {
      // Ignore stale errors from a backend that is no longer active
      if (store.activeEngine !== 'local' || activeLocalBackend !== 'videojs' || !store.currentObjectUrl) {
        return;
      }
      // Automatically fall back to WebCodecs (mediabunny + WASM HEVC) once if HTML5 <video> fails
      // or decodes audio without video frames.
      if (!webcodecsFallbackAttempted && supportsWebCodecs()) {
        webcodecsFallbackAttempted = true;
        store.playbackError = null;
        activeLocalBackend = 'webcodecs';
        localAdapter.stop();
        void webcodecsAdapter.load({
          src: store.currentObjectUrl,
          file: store.currentFile ?? undefined,
          fileName: store.currentFileName,
          mimeType: store.currentMimeType,
          startSeconds: store.currentTime || store.loadedStartSeconds,
          autoplay: true,
          volume: store.volume,
          muted: store.muted,
          playbackRate: store.playbackRate,
          videoFit: store.videoFit
        });
        return;
      }
      store.playbackError = lastWebCodecsError ?? msg;
    }
  });

  const webcodecsAdapter = new WebCodecsAdapter({
    onSnapshot: (patch) => store.applySnapshot(patch),
    onEnded: () => void store.handleTrackEnded(),
    onWarning: (msg) => store.pushToast(msg),
    onError: (msg) => {
      // Ignore stale errors from a backend that is no longer active
      if (store.activeEngine !== 'local' || activeLocalBackend !== 'webcodecs' || !store.currentObjectUrl) {
        return;
      }
      lastWebCodecsError = msg;
      // Bidirectional fallback: if WebCodecs/mediabunny cannot parse or decode this container,
      // give the browser's native HTML5 <video> / Video.js engine a chance once.
      if (!videojsFallbackAttempted) {
        videojsFallbackAttempted = true;
        store.playbackError = null;
        activeLocalBackend = 'videojs';
        webcodecsAdapter.stop();
        void localAdapter.load({
          src: store.currentObjectUrl,
          file: store.currentFile ?? undefined,
          fileName: store.currentFileName,
          mimeType: store.currentMimeType,
          startSeconds: store.currentTime || store.loadedStartSeconds,
          autoplay: true,
          volume: store.volume,
          muted: store.muted,
          playbackRate: store.playbackRate,
          videoFit: store.videoFit
        });
        return;
      }
      store.playbackError = msg;
    }
  });

  const mpvAdapter = new MpvTauriAdapter({
    onSnapshot: (patch) => store.applySnapshot(patch),
    onEnded: () => void store.handleTrackEnded(),
    onError: (msg) => {
      store.playbackError = msg;
    }
  });

  const ytAdapter = new YouTubeAdapter({
    onSnapshot: (patch) => store.applySnapshot(patch),
    onEnded: () => void store.handleTrackEnded(),
    onError: (msg) => {
      store.playbackError = msg;
      store.playbackErrorYoutubeId = store.currentYoutubeId;
    }
  });

  function getActiveAdapter(): PlaybackAdapter {
    if (store.activeEngine === 'youtube') return ytAdapter;
    if (activeLocalBackend === 'webcodecs') return webcodecsAdapter;
    if (activeLocalBackend === 'mpv') return mpvAdapter;
    return localAdapter;
  }

  let supportsPip = $derived.by(() => {
    if (store.activeEngine !== 'local' || activeLocalBackend !== 'videojs') return false;
    return localAdapter.supportsPip();
  });

  let isFullscreen = $derived(isNativeFullscreen || isPseudoFullscreen);

  function scheduleHide(): void {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    idle = false;
    if (!store.isPlaying || isHoveringHud || isScrubbing || settingsOpen) {
      return;
    }
    hideTimer = setTimeout(() => {
      if (store.isPlaying && !isHoveringHud && !isScrubbing && !settingsOpen) {
        idle = true;
      }
    }, 2500);
  }

  $effect(() => {
    if (localHost) localAdapter.mount(localHost);
    if (webcodecsHost) webcodecsAdapter.mount(webcodecsHost);
    if (ytHost) ytAdapter.mount(ytHost);
    if (isTauriRuntime()) {
      void mpvAdapter.probeAvailability();
    }
    return () => {
      if (hideTimer !== null) clearTimeout(hideTimer);
      localAdapter.destroy();
      webcodecsAdapter.destroy();
      mpvAdapter.destroy();
      ytAdapter.destroy();
    };
  });

  $effect(() => {
    const onFsChange = () => {
      isNativeFullscreen = Boolean(document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  });

  $effect(() => {
    const engine = store.activeEngine;
    const src = engine === 'local' ? store.currentObjectUrl : store.currentYoutubeId;
    const key = engine && src ? `${engine}:${src}` : '';

    if (!key) {
      if (lastLoadedKey) {
        lastLoadedKey = '';
        webcodecsFallbackAttempted = false;
        videojsFallbackAttempted = false;
        lastWebCodecsError = null;
        localAdapter.stop();
        webcodecsAdapter.stop();
        mpvAdapter.stop();
        ytAdapter.stop();
      }
      return;
    }

    if (key === lastLoadedKey) return;
    lastLoadedKey = key;
    webcodecsFallbackAttempted = false;
    videojsFallbackAttempted = false;
    lastWebCodecsError = null;

    if (engine === 'local' && store.currentObjectUrl) {
      ytAdapter.stop();
      mpvAdapter.stop();

      const useWebCodecs = shouldPreferWebCodecs(store.currentFileName, store.currentMimeType);
      if (useWebCodecs) {
        activeLocalBackend = 'webcodecs';
        webcodecsFallbackAttempted = true;
        localAdapter.stop();
        void webcodecsAdapter.load({
          src: store.currentObjectUrl,
          file: store.currentFile ?? undefined,
          fileName: store.currentFileName,
          mimeType: store.currentMimeType,
          startSeconds: store.loadedStartSeconds,
          autoplay: true,
          volume: store.volume,
          muted: store.muted,
          playbackRate: store.playbackRate,
          videoFit: store.videoFit
        });
      } else {
        activeLocalBackend = 'videojs';
        videojsFallbackAttempted = true;
        webcodecsAdapter.stop();
        void localAdapter.load({
          src: store.currentObjectUrl,
          file: store.currentFile ?? undefined,
          fileName: store.currentFileName,
          mimeType: store.currentMimeType,
          startSeconds: store.loadedStartSeconds,
          autoplay: true,
          volume: store.volume,
          muted: store.muted,
          playbackRate: store.playbackRate,
          videoFit: store.videoFit
        });
      }
    } else if (engine === 'youtube' && store.currentYoutubeId) {
      localAdapter.stop();
      webcodecsAdapter.stop();
      mpvAdapter.stop();
      void ytAdapter.load({
        src: store.currentYoutubeId,
        startSeconds: store.loadedStartSeconds,
        autoplay: true,
        volume: store.volume,
        muted: store.muted,
        playbackRate: store.playbackRate,
        videoFit: store.videoFit,
        nativeControls: ytNativeControls
      });
    }
  });

  $effect(() => {
    localAdapter.setPlaybackRate(store.playbackRate);
    webcodecsAdapter.setPlaybackRate(store.playbackRate);
    mpvAdapter.setPlaybackRate(store.playbackRate);
    ytAdapter.setPlaybackRate(store.playbackRate);
  });

  $effect(() => {
    localAdapter.setVideoFit(store.videoFit);
    webcodecsAdapter.setVideoFit(store.videoFit);
    mpvAdapter.setVideoFit(store.videoFit);
    ytAdapter.setVideoFit(store.videoFit);
  });

  $effect(() => {
    localAdapter.setVolume(store.volume);
    webcodecsAdapter.setVolume(store.volume);
    mpvAdapter.setVolume(store.volume);
    ytAdapter.setVolume(store.volume);
  });

  $effect(() => {
    localAdapter.setMuted(store.muted);
    webcodecsAdapter.setMuted(store.muted);
    mpvAdapter.setMuted(store.muted);
    ytAdapter.setMuted(store.muted);
  });

  $effect(() => {
    if (!store.isPlaying || isHoveringHud || isScrubbing || settingsOpen) {
      if (hideTimer !== null) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      idle = false;
    } else {
      scheduleHide();
    }
  });

  export function togglePlay(): void {
    const adapter = getActiveAdapter();
    if (!store.hasActiveMedia) return;
    if (store.isPlaying) {
      adapter.pause();
    } else {
      void adapter.play();
    }
    scheduleHide();
  }

  export function seekBy(deltaSeconds: number): void {
    if (!store.hasActiveMedia) return;
    const max = store.duration > 0 ? store.duration : Number.MAX_SAFE_INTEGER;
    const target = Math.max(0, Math.min(max, store.currentTime + deltaSeconds));
    seekTo(target);
  }

  function seekTo(seconds: number): void {
    getActiveAdapter().seek(seconds);
    scheduleHide();
  }

  function handleTogglePip(): void {
    const videoEl = localAdapter.getVideoElement();
    if (!videoEl || typeof document === 'undefined') return;
    const doc = document as Document & {
      pictureInPictureElement?: Element | null;
      exitPictureInPicture?: () => Promise<void>;
    };
    if (doc.pictureInPictureElement) {
      void doc.exitPictureInPicture?.();
    } else {
      const pipVideo = videoEl as HTMLVideoElement & { requestPictureInPicture?: () => Promise<void> };
      void pipVideo.requestPictureInPicture?.();
    }
  }

  function handleFitChange(fit: VideoFit): void {
    void store.updateSettings({ videoFit: fit });
  }

  function handleRateChange(rate: number): void {
    void store.updateSettings({ playbackRate: rate });
  }

  function handleToggleYtNativeControls(): void {
    if (store.activeEngine !== 'youtube' || !store.currentYoutubeId) return;
    ytNativeControls = !ytNativeControls;
    settingsOpen = false;
    void ytAdapter.load({
      src: store.currentYoutubeId,
      startSeconds: store.currentTime || store.loadedStartSeconds,
      autoplay: store.isPlaying,
      volume: store.volume,
      muted: store.muted,
      playbackRate: store.playbackRate,
      videoFit: store.videoFit,
      nativeControls: ytNativeControls
    });
  }

  let showOverlay = $derived(
    Boolean(store.playbackError || store.needsPermissionTrackId || !store.hasActiveMedia)
  );
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={stageEl}
  class={[
    'glass-panel',
    'stage-frame',
    isPseudoFullscreen && 'pseudo-fullscreen',
    idle && store.hasActiveMedia && !showOverlay && 'hud-idle'
  ]}
  onpointermove={scheduleHide}
  onpointerleave={() => {
    if (store.isPlaying && !settingsOpen && !isScrubbing) {
      idle = true;
    }
  }}
>
  <div
    bind:this={localHost}
    class={[
      'player-host',
      (store.activeEngine !== 'local' || activeLocalBackend !== 'videojs') && 'is-hidden'
    ]}
  ></div>

  <div
    bind:this={webcodecsHost}
    class={[
      'webcodecs-player-host',
      (store.activeEngine !== 'local' || activeLocalBackend !== 'webcodecs') && 'is-hidden'
    ]}
  ></div>

  <div
    bind:this={ytHost}
    class={[
      'yt-player-host',
      store.activeEngine !== 'youtube' && 'is-hidden',
      ytNativeControls && 'interactive'
    ]}
  ></div>

  {#if !store.leftSidebarOpen || store.theaterMode}
    <button
      type="button"
      class="stage-sidebar-toggle left"
      aria-label="Show playlists sidebar"
      title="Show Playlists Sidebar (b)"
      onclick={() => store.toggleLeftSidebar()}
    >
      <Icon name="panel-left" size={16} />
    </button>
  {/if}

  {#if !store.rightSidebarOpen || store.theaterMode}
    <button
      type="button"
      class="stage-sidebar-toggle right"
      aria-label="Show queue sidebar"
      title="Show Queue Sidebar (q)"
      onclick={() => store.toggleRightSidebar()}
    >
      <Icon name="panel-right" size={16} />
    </button>
  {/if}

  {#if store.hasActiveMedia && !showOverlay && store.activeEngine === 'youtube' && ytNativeControls}
    <button
      type="button"
      class={[
        'yt-native-controls-badge',
        (!store.rightSidebarOpen || store.theaterMode) && 'offset-right'
      ]}
      data-testid="yt-exit-native-controls"
      title="Return to Avid HUD"
      onclick={handleToggleYtNativeControls}
    >
      {#if store.playbackQuality}
        <span class="yt-quality-pill">{store.playbackQuality}</span>
      {/if}
      <span>Avid Controls</span>
    </button>
  {:else if store.hasActiveMedia && !showOverlay}
    <PlayerHud
      title={store.currentTrack?.title ?? ''}
      hasLeftToggle={!store.leftSidebarOpen || store.theaterMode}
      hasRightToggle={!store.rightSidebarOpen || store.theaterMode}
      isPlaying={store.isPlaying}
      isBuffering={store.isBuffering}
      currentTime={store.currentTime}
      duration={store.duration}
      bufferedEnd={store.bufferedEnd}
      volume={store.volume}
      muted={store.muted}
      playbackRate={store.playbackRate}
      playbackQuality={store.playbackQuality}
      {ytNativeControls}
      videoFit={store.videoFit}
      showRemaining={store.showRemaining}
      theaterMode={store.theaterMode}
      {isFullscreen}
      {supportsPip}
      activeEngine={store.activeEngine}
      bind:idle
      bind:settingsOpen
      bind:isScrubbing
      bind:isHoveringHud
      onTogglePlay={togglePlay}
      onToggleMute={() => {
        store.toggleMute();
      }}
      onVolumeChange={(v) => {
        store.setVolume(v);
      }}
      onSeek={seekTo}
      onToggleRemaining={() => {
        store.showRemaining = !store.showRemaining;
      }}
      onPlaybackRateChange={handleRateChange}
      onVideoFitChange={handleFitChange}
      onToggleYtNativeControls={handleToggleYtNativeControls}
      onToggleTheater={() => {
        store.toggleTheaterMode();
      }}
      onTogglePip={handleTogglePip}
      {onToggleFullscreen}
      onActivity={scheduleHide}
    />
  {/if}

  {#if showOverlay}
    <div class="stage-overlay">
      {#if store.needsPermissionTrackId}
        <div class="overlay-icon">
          <Icon name="lock" size={28} />
        </div>
        <h2>Unlock local video access</h2>
        <p>
          Your browser needs one-click permission to read this file from disk after reloading the page.
        </p>
        <div class="overlay-actions">
          <button
            type="button"
            class="btn-primary"
            onclick={() => void store.grantPendingPermission()}
          >
            Grant Access &amp; Play
          </button>
        </div>
      {:else if store.playbackError}
        <div class="overlay-icon error">
          <Icon name="alert" size={28} />
        </div>
        <h2>Playback error</h2>
        <p>{store.playbackError}</p>
        <div class="overlay-actions">
          {#if isValidYouTubeVideoId(store.playbackErrorYoutubeId)}
            <a
              class="btn-secondary"
              href={`https://www.youtube.com/watch?v=${store.playbackErrorYoutubeId}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="external" size={14} />
              <span>Open on YouTube</span>
            </a>
          {/if}
          <button type="button" class="btn-primary" onclick={() => void store.playNext(false)}>
            Skip to Next
          </button>
        </div>
      {:else}
        <div class="overlay-icon">
          <Icon name="film" size={28} />
        </div>
        <h2>Drop local videos or import YouTube</h2>
        <div class="overlay-actions">
          <button type="button" class="btn-primary" onclick={onAddFiles}>
            <Icon name="plus" size={15} />
            <span>Add Videos</span>
          </button>
          <button type="button" class="btn-secondary" onclick={onAddFolder}>
            <Icon name="folder-plus" size={15} />
            <span>Add Folder</span>
          </button>
          <button type="button" class="btn-secondary" onclick={onOpenYouTube}>
            <Icon name="youtube" size={15} />
            <span>YouTube</span>
          </button>
        </div>
      {/if}
    </div>
  {/if}
</div>
