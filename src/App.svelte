<script lang="ts">
  import { ACCENT_PRESETS, BACKGROUND_PRESETS } from './lib/types/media';
  import { CinemaStore, type ExternalMediaEntry } from './lib/state/cinema.svelte';
  import { isTauriRuntime } from './lib/player/mpv-tauri-adapter';
  import {
    extractDroppedVideoFiles,
    normalizeFallbackFileList,
    pickFolderWithFSA,
    pickVideoFilesWithFSA,
    supportsFileSystemAccess
  } from './lib/utils/file-system';
  import { resolveYouTubePlaylistIds } from './lib/player/youtube-adapter';
  import { sharedObjectUrls } from './lib/utils/object-url';
  import { isValidYouTubePlaylistId, toSafeCssBackgroundUrl } from './lib/utils/security';
  import { fetchYouTubeOEmbed, fetchYouTubePlaylistTitle } from './lib/utils/youtube';
  import VideoStage from './lib/components/VideoStage.svelte';
  import PlaylistSidebar from './lib/components/PlaylistSidebar.svelte';
  import QueuePanel from './lib/components/QueuePanel.svelte';
  import GlassSettingsModal from './lib/components/GlassSettingsModal.svelte';
  import YouTubeModal from './lib/components/YouTubeModal.svelte';
  import ShortcutsModal from './lib/components/ShortcutsModal.svelte';

  const store = new CinemaStore();

  let stageRef = $state<VideoStage | null>(null);
  let stageEl = $state<HTMLDivElement | null>(null);
  let searchInputEl = $state<HTMLInputElement | null>(null);
  let fallbackFileInput = $state<HTMLInputElement | null>(null);
  let fallbackFolderInput = $state<HTMLInputElement | null>(null);
  let ytLoaderHost = $state<HTMLDivElement | null>(null);
  let ytImportAbort: AbortController | null = null;

  let isPseudoFullscreen = $state(false);
  let pendingFolderAsNewPlaylist = $state(false);
  let globalDragDepth = $state(0);

  let wallpaperCss = $derived.by(() => {
    const safeCustom = toSafeCssBackgroundUrl(store.settings.customBackgroundUrl);
    if (safeCustom) {
      return safeCustom;
    }
    const preset =
      BACKGROUND_PRESETS.find((p) => p.id === store.settings.backgroundPreset) ??
      BACKGROUND_PRESETS[0]!;
    return preset.css;
  });

  let accentPreset = $derived.by(() => {
    return (
      ACCENT_PRESETS.find(
        (a) => a.hex.toLowerCase() === store.settings.accentColor.toLowerCase()
      ) ?? ACCENT_PRESETS[0]!
    );
  });

  $effect(() => {
    let disposed = false;
    let unlistenOpenFiles: (() => void) | null = null;

    const initApp = async () => {
      await store.init();
      if (disposed || !isTauriRuntime()) return;

      try {
        const [{ invoke }, { listen }] = await Promise.all([
          import('@tauri-apps/api/core'),
          import('@tauri-apps/api/event')
        ]);
        if (disposed) return;

        const pending = await invoke<ExternalMediaEntry[]>('take_pending_open_files');
        if (!disposed && Array.isArray(pending) && pending.length > 0) {
          await store.openExternalMediaEntries(pending);
        }

        const unlisten = await listen<ExternalMediaEntry[]>('open-files', (ev) => {
          if (disposed || !Array.isArray(ev.payload) || ev.payload.length === 0) return;
          void store.openExternalMediaEntries(ev.payload);
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenOpenFiles = unlisten;
        }
      } catch {
        // Ignore bridge errors when running outside a full desktop shell
      }
    };

    void initApp();

    const handlePageHide = () => {
      ytImportAbort?.abort();
      ytImportAbort = null;
      store.destroy();
      sharedObjectUrls.revokeAll();
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      disposed = true;
      unlistenOpenFiles?.();
      unlistenOpenFiles = null;
      window.removeEventListener('pagehide', handlePageHide);
      handlePageHide();
    };
  });

  $effect(() => {
    const root = document.documentElement;
    root.style.setProperty('--glass-blur-user', `${store.settings.blurPx}px`);
    root.style.setProperty('--glass-opacity-user', String(store.settings.surfaceOpacity));
    root.style.setProperty('--backdrop-dim', String(store.settings.backdropDim));
    root.style.setProperty('--accent', store.settings.accentColor);
    root.style.setProperty('--accent-rgb', accentPreset.rgb);
    root.style.setProperty(
      '--accent-gradient',
      accentPreset.gradient ??
        `linear-gradient(180deg, rgba(${accentPreset.rgb}, 0.98) 0%, rgba(${accentPreset.rgb}, 0.84) 100%)`
    );
    root.style.setProperty('--accent-contrast', accentPreset.contrast ?? '#ffffff');
    document.title = `${store.settings.appTitle || 'Avid'} — Local-First Glass Cinema`;
  });

  async function handleAddFiles(): Promise<void> {
    if (supportsFileSystemAccess()) {
      try {
        const picked = await pickVideoFilesWithFSA();
        if (picked && picked.length > 0) {
          await store.importLocalFiles(picked);
        }
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    fallbackFileInput?.click();
  }

  async function handleAddFolder(asNewPlaylist = false): Promise<void> {
    pendingFolderAsNewPlaylist = asNewPlaylist;
    if (supportsFileSystemAccess()) {
      try {
        const result = await pickFolderWithFSA();
        if (result && result.entries.length > 0) {
          await store.importLocalFiles(
            result.entries,
            undefined,
            asNewPlaylist ? result.folderName : undefined
          );
        }
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    fallbackFolderInput?.click();
  }

  async function handleFallbackFilesSelected(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const normalized = normalizeFallbackFileList(input.files);
    input.value = '';
    if (normalized.entries.length > 0) {
      await store.importLocalFiles(normalized.entries);
    }
  }

  async function handleFallbackFolderSelected(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const normalized = normalizeFallbackFileList(input.files);
    input.value = '';
    if (normalized.entries.length > 0) {
      await store.importLocalFiles(
        normalized.entries,
        undefined,
        pendingFolderAsNewPlaylist ? normalized.folderName : undefined
      );
    }
  }

  async function handleImportYouTubePlaylist(
    playlistId: string,
    asNewPlaylist: boolean,
    playlistTitle?: string
  ): Promise<void> {
    if (!ytLoaderHost || !isValidYouTubePlaylistId(playlistId)) return;
    ytImportAbort?.abort();
    const controller = new AbortController();
    ytImportAbort = controller;

    store.pushToast('Loading YouTube playlist tracks…');
    store.isImporting = true;
    try {
      const knownTitle = playlistTitle?.trim() || null;
      const [videoIds, resolvedTitle] = await Promise.all([
        resolveYouTubePlaylistIds(playlistId, ytLoaderHost, undefined, controller.signal),
        asNewPlaylist && !knownTitle
          ? fetchYouTubePlaylistTitle(playlistId, fetch, controller.signal)
          : Promise.resolve(knownTitle)
      ]);
      if (controller.signal.aborted) return;
      if (videoIds.length === 0) {
        store.pushToast('Could not read playlist (private or restricted).');
        return;
      }
      let targetPlId = store.selectedPlaylistId;
      if (asNewPlaylist) {
        const finalTitle = resolvedTitle?.trim() || `YouTube Playlist (${playlistId.slice(0, 8)})`;
        const created = await store.createPlaylist(finalTitle);
        if (created) targetPlId = created.id;
      }
      const slice = videoIds.slice(0, 50);
      for (const vid of slice) {
        if (controller.signal.aborted) break;
        const meta = await fetchYouTubeOEmbed(vid, fetch, controller.signal);
        if (controller.signal.aborted) break;
        await store.addYouTubeVideo(meta, targetPlId, false);
      }
    } finally {
      if (ytImportAbort === controller) {
        ytImportAbort = null;
      }
      store.isImporting = false;
    }
  }

  async function toggleFullscreen(): Promise<void> {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        isPseudoFullscreen = false;
      }
      return;
    }
    if (isPseudoFullscreen) {
      isPseudoFullscreen = false;
      return;
    }
    if (stageEl && typeof stageEl.requestFullscreen === 'function') {
      try {
        await stageEl.requestFullscreen();
        return;
      } catch {
        // Fallback to CSS viewport fullscreen when blocked
      }
    }
    isPseudoFullscreen = true;
  }

  function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    return target.isContentEditable;
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (store.activeModal) {
        store.activeModal = null;
        return;
      }
      if (isPseudoFullscreen) {
        isPseudoFullscreen = false;
        return;
      }
      if (store.searchQuery) {
        store.searchQuery = '';
        return;
      }
      return;
    }

    if (isEditableTarget(event.target)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    const key = event.key;
    if (key === ' ') {
      event.preventDefault();
      stageRef?.togglePlay();
    } else if (key === 'j') {
      const len = store.filteredItems.length;
      if (len > 0) store.focusedIndex = Math.min(len - 1, store.focusedIndex + 1);
    } else if (key === 'k') {
      store.focusedIndex = Math.max(0, store.focusedIndex - 1);
    } else if (key === 'Enter') {
      const target = store.filteredItems[store.focusedIndex];
      const pl = store.selectedPlaylist;
      if (target && pl) {
        event.preventDefault();
        void store.playTrack(pl.id, target.id, true);
      }
    } else if (key === 'n') {
      void store.playNext(false);
    } else if (key === 'p') {
      void store.playPrev();
    } else if (key === 'ArrowRight') {
      event.preventDefault();
      stageRef?.seekBy(5);
    } else if (key === 'ArrowLeft') {
      event.preventDefault();
      stageRef?.seekBy(-5);
    } else if (key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.round(Math.min(1, store.volume + 0.05) * 100) / 100;
      store.setVolume(next);
      store.pushToast(`Volume: ${Math.round(next * 100)}%`);
    } else if (key === 'ArrowDown') {
      event.preventDefault();
      const next = Math.round(Math.max(0, store.volume - 0.05) * 100) / 100;
      store.setVolume(next);
      store.pushToast(`Volume: ${Math.round(next * 100)}%`);
    } else if (key === '[') {
      const next = store.stepPlaybackRate(-1);
      store.pushToast(`Speed: ${next}x`);
    } else if (key === ']') {
      const next = store.stepPlaybackRate(1);
      store.pushToast(`Speed: ${next}x`);
    } else if (key === 'm') {
      store.toggleMute();
    } else if (key === 'f') {
      void toggleFullscreen();
    } else if (key === 't') {
      store.toggleTheaterMode();
    } else if (key === 'b') {
      store.toggleLeftSidebar();
    } else if (key === 'q') {
      store.toggleRightSidebar();
    } else if (key === '/') {
      event.preventDefault();
      searchInputEl?.focus();
    } else if (key === 'y') {
      store.activeModal = 'youtube';
    } else if (key === '?') {
      store.activeModal = store.activeModal === 'shortcuts' ? null : 'shortcuts';
    }
  }

  function handleWindowDragEnter(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return;
    globalDragDepth += 1;
  }

  function handleWindowDragLeave(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return;
    globalDragDepth = Math.max(0, globalDragDepth - 1);
  }

  function handleWindowDragOver(event: DragEvent): void {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
    }
  }

  async function handleWindowDrop(event: DragEvent): Promise<void> {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    globalDragDepth = 0;
    const discovered = await extractDroppedVideoFiles(event.dataTransfer);
    if (discovered.length > 0) {
      await store.importLocalFiles(discovered);
    }
  }
</script>

<svelte:window
  onkeydown={handleWindowKeydown}
  ondragenter={handleWindowDragEnter}
  ondragleave={handleWindowDragLeave}
  ondragover={handleWindowDragOver}
  ondrop={(e) => void handleWindowDrop(e)}
/>

<div
  class={[
    'app-shell',
    store.theaterMode && 'theater-mode',
    !store.leftSidebarOpen && 'left-collapsed',
    !store.rightSidebarOpen && 'right-collapsed'
  ]}
>
  <div class="wallpaper-layer" style:background-image={wallpaperCss}></div>
  <div class="dim-layer"></div>
  <div class="grain-layer"></div>

  <main class="studio-grid">
    <PlaylistSidebar
      appTitle={store.settings.appTitle}
      playlists={store.playlists}
      selectedPlaylistId={store.selectedPlaylistId}
      playingPlaylistId={store.playingPlaylistId}
      isPlaying={store.isPlaying}
      onSelectPlaylist={(id) => store.selectPlaylist(id)}
      onCreatePlaylist={(name) => void store.createPlaylist(name)}
      onRenamePlaylist={(id, name) => void store.renamePlaylist(id, name)}
      onDeletePlaylist={(id) => void store.deletePlaylist(id)}
      onMoveTrackToPlaylist={(srcPl, trackId, targetPl) =>
        void store.moveTrackToPlaylist(srcPl, trackId, targetPl)}
      onImportFolderPlaylist={() => void handleAddFolder(true)}
      onOpenYouTube={() => (store.activeModal = 'youtube')}
      onOpenSettings={() => (store.activeModal = 'settings')}
      onOpenShortcuts={() => (store.activeModal = 'shortcuts')}
      onToggleSidebar={() => store.toggleLeftSidebar()}
    />

    <section class="stage-column">
      <VideoStage
        bind:this={stageRef}
        bind:stageEl
        {store}
        {isPseudoFullscreen}
        onAddFiles={() => void handleAddFiles()}
        onAddFolder={() => void handleAddFolder(false)}
        onOpenYouTube={() => (store.activeModal = 'youtube')}
        onToggleFullscreen={() => void toggleFullscreen()}
      />
    </section>

    {#if store.selectedPlaylist}
      <QueuePanel
        playlistId={store.selectedPlaylist.id}
        playlistName={store.selectedPlaylist.name}
        items={store.filteredItems}
        totalCount={store.selectedPlaylist.items.length}
        playingPlaylistId={store.playingPlaylistId}
        playingTrackId={store.playingTrackId}
        isPlaying={store.isPlaying}
        focusedIndex={store.focusedIndex}
        searchQuery={store.searchQuery}
        isImporting={store.isImporting}
        repeatMode={store.repeatMode}
        shuffleEnabled={store.shuffleEnabled}
        bind:searchInputEl
        onSearchChange={(v) => {
          store.searchQuery = v;
          store.focusedIndex = 0;
        }}
        onSelectTrack={(trackId) => {
          if (store.selectedPlaylist) {
            void store.playTrack(store.selectedPlaylist.id, trackId, true);
          }
        }}
        onRemoveTrack={(trackId) => {
          if (store.selectedPlaylist) {
            void store.removeTrack(store.selectedPlaylist.id, trackId);
          }
        }}
        onReorderTrack={(from, target, pos) => {
          if (store.selectedPlaylist) {
            void store.reorderTrack(store.selectedPlaylist.id, from, target, pos);
          }
        }}
        onDropFiles={(entries) => void store.importLocalFiles(entries)}
        onAddFiles={() => void handleAddFiles()}
        onAddFolder={() => void handleAddFolder(false)}
        onOpenYouTube={() => (store.activeModal = 'youtube')}
        onToggleShuffle={() => store.toggleShuffle()}
        onCycleRepeat={() => store.cycleRepeatMode()}
        onToggleSidebar={() => store.toggleRightSidebar()}
      />
    {/if}
  </main>

  {#if globalDragDepth > 0}
    <div class="global-drop-scrim">
      <div class="glass-panel drop-callout">
        Drop videos or folders to add to <strong>{store.selectedPlaylist?.name ?? 'Queue'}</strong>
      </div>
    </div>
  {/if}

  <GlassSettingsModal
    open={store.activeModal === 'settings'}
    settings={store.settings}
    onUpdate={(patch) => void store.updateSettings(patch)}
    onReset={() => void store.resetSettings()}
    onClose={() => (store.activeModal = null)}
  />

  <YouTubeModal
    open={store.activeModal === 'youtube'}
    onAddVideo={(meta, playNow) => void store.addYouTubeVideo(meta, undefined, playNow)}
    onImportPlaylist={(pid, asNew, title) => void handleImportYouTubePlaylist(pid, asNew, title)}
    onClose={() => (store.activeModal = null)}
  />

  <ShortcutsModal
    open={store.activeModal === 'shortcuts'}
    onClose={() => (store.activeModal = null)}
  />

  <div bind:this={ytLoaderHost} class="yt-loader-host" aria-hidden="true"></div>

  <input
    bind:this={fallbackFileInput}
    type="file"
    multiple
    accept="video/*,.mp4,.m4v,.webm,.mov,.ogg,.ogv,.mkv,.avi,.wmv,.flv,.ts,.m2ts,.mpg,.mpeg"
    hidden
    onchange={(e) => void handleFallbackFilesSelected(e)}
  />
  <input
    bind:this={fallbackFolderInput}
    type="file"
    multiple
    webkitdirectory
    hidden
    onchange={(e) => void handleFallbackFolderSelected(e)}
  />

  <div
    class={[
      'toast-container',
      {
        'has-toasts': store.toasts.length > 0,
        'is-stacked': store.toasts.length > 1
      }
    ]}
    aria-live="polite"
  >
    {#each store.toasts as toast, i (toast.id)}
      <div class="toast" style="--depth: {store.toasts.length - 1 - i}">{toast.message}</div>
    {/each}
  </div>
</div>
