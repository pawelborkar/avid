<script lang="ts">
  import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter';
  import { dropTargetForExternal } from '@atlaskit/pragmatic-drag-and-drop/adapter/drop-target-for-external';
  import { combine } from '@atlaskit/pragmatic-drag-and-drop/utils/combine';
  import { containsFiles } from '@atlaskit/pragmatic-drag-and-drop/utils/contains-files';
  import { getFiles } from '@atlaskit/pragmatic-drag-and-drop/utils/get-files';
  import { attachClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/attach-closest-edge';
  import { extractClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/extract-closest-edge';
  import type { DropPosition, MediaItem, RepeatMode } from '../types/media';
  import { createTrackDragData, extractTrackDragData, isTrackDragData } from '../utils/dnd';
  import { formatBytes, formatDuration } from '../utils/format';
  import { extractDroppedVideoFiles, type DiscoveredVideoFile } from '../utils/file-system';
  import Icon from './Icon.svelte';

  interface Props {
    playlistId: string;
    playlistName: string;
    items: MediaItem[];
    totalCount: number;
    playingPlaylistId: string | null;
    playingTrackId: string | null;
    isPlaying: boolean;
    focusedIndex: number;
    searchQuery: string;
    isImporting: boolean;
    repeatMode?: RepeatMode;
    shuffleEnabled?: boolean;
    searchInputEl?: HTMLInputElement | null;
    onSearchChange: (value: string) => void;
    onSelectTrack: (trackId: string) => void;
    onRemoveTrack: (trackId: string) => void;
    onReorderTrack: (fromIndex: number, targetIndex: number, position: DropPosition) => void;
    onDropFiles: (entries: DiscoveredVideoFile[]) => void;
    onAddFiles: () => void;
    onAddFolder: () => void;
    onOpenYouTube: () => void;
    onToggleShuffle?: () => void;
    onCycleRepeat?: () => void;
    onToggleSidebar?: () => void;
  }

  let {
    playlistId,
    playlistName,
    items,
    totalCount,
    playingPlaylistId,
    playingTrackId,
    isPlaying,
    focusedIndex,
    searchQuery,
    isImporting,
    repeatMode = 'all',
    shuffleEnabled = false,
    searchInputEl = $bindable(null),
    onSearchChange,
    onSelectTrack,
    onRemoveTrack,
    onReorderTrack,
    onDropFiles,
    onAddFiles,
    onAddFolder,
    onOpenYouTube,
    onToggleShuffle,
    onCycleRepeat,
    onToggleSidebar
  }: Props = $props();

  let draggingIndex = $state<number | null>(null);
  let dropTargetIndex = $state<number | null>(null);
  let dropPosition = $state<DropPosition>('before');
  let fileDropActive = $state(false);
  let searchFocused = $state(false);

  let isFiltered = $derived(searchQuery.trim().length > 0);
  let isSearchExpanded = $derived(searchFocused || isFiltered);
  let canReorder = $derived(!isFiltered);
  let listEl = $state<HTMLDivElement | null>(null);

  let activeItemIndex = $derived.by(() => {
    if (playingPlaylistId !== playlistId || !playingTrackId) return -1;
    return items.findIndex((item) => item.id === playingTrackId);
  });

  let metaSubtitle = $derived.by(() => {
    if (activeItemIndex >= 0 && !isFiltered) {
      return `${activeItemIndex + 1} / ${totalCount}`;
    }
    return `${totalCount} ${totalCount === 1 ? 'video' : 'videos'}`;
  });

  let headerChannel = $derived.by(() => {
    const active = activeItemIndex >= 0 ? items[activeItemIndex] : undefined;
    if (active?.source === 'youtube' && active.channel) return active.channel;
    const firstYt = items.find((item) => item.source === 'youtube' && item.channel);
    if (firstYt?.source === 'youtube') return firstYt.channel;
    return totalCount > 0 ? 'Local' : '';
  });

  let totalDuration = $derived(
    items.reduce((sum, item) => sum + (Number.isFinite(item.duration) && item.duration > 0 ? item.duration : 0), 0)
  );

  $effect(() => {
    const idx = focusedIndex;
    if (!listEl || idx < 0) return;
    const rows = listEl.querySelectorAll('.track-row');
    const row = rows[idx] as HTMLElement | undefined;
    row?.scrollIntoView?.({ block: 'nearest' });
  });

  function attachTrackDnd(item: MediaItem, index: number) {
    return (node: HTMLElement) =>
      combine(
        draggable({
          element: node,
          getInitialData: () =>
            createTrackDragData({
              trackId: item.id,
              sourcePlaylistId: playlistId,
              sourceIndex: index
            }),
          onDragStart: () => {
            draggingIndex = index;
          },
          onDrop: () => {
            draggingIndex = null;
            dropTargetIndex = null;
          }
        }),
        dropTargetForElements({
          element: node,
          canDrop: ({ source }) =>
            canReorder &&
            isTrackDragData(source.data) &&
            source.data.sourcePlaylistId === playlistId &&
            source.data.trackId !== item.id,
          getData: ({ input, element }) =>
            attachClosestEdge(
              { trackId: item.id, index },
              { input, element, allowedEdges: ['top', 'bottom'] }
            ),
          onDragEnter: ({ self }) => {
            const edge = extractClosestEdge(self.data);
            dropTargetIndex = index;
            dropPosition = edge === 'bottom' ? 'after' : 'before';
          },
          onDrag: ({ self }) => {
            const edge = extractClosestEdge(self.data);
            dropTargetIndex = index;
            dropPosition = edge === 'bottom' ? 'after' : 'before';
          },
          onDragLeave: () => {
            if (dropTargetIndex === index) {
              dropTargetIndex = null;
            }
          },
          onDrop: ({ source, self }) => {
            const payload = extractTrackDragData(source.data);
            const edge = extractClosestEdge(self.data);
            const pos: DropPosition = edge === 'bottom' ? 'after' : 'before';
            draggingIndex = null;
            dropTargetIndex = null;
            if (!payload || payload.sourcePlaylistId !== playlistId || !canReorder) return;
            onReorderTrack(payload.sourceIndex, index, pos);
          }
        })
      );
  }

  function attachExternalFileDrop(node: HTMLElement) {
    return dropTargetForExternal({
      element: node,
      canDrop: ({ source }) => containsFiles({ source }),
      onDragEnter: () => {
        fileDropActive = true;
      },
      onDragLeave: () => {
        fileDropActive = false;
      },
      onDrop: ({ source }) => {
        fileDropActive = false;
        const files = getFiles({ source });
        const dtLike = {
          items: source.items,
          files
        } as unknown as DataTransfer;
        void extractDroppedVideoFiles(dtLike).then((discovered) => {
          if (discovered.length > 0) {
            onDropFiles(discovered);
          }
        });
      }
    });
  }

  function progressRatio(item: MediaItem): number {
    if (item.duration <= 0 || item.lastPosition <= 0) return 0;
    return Math.max(0, Math.min(100, (item.lastPosition / item.duration) * 100));
  }

  function isTrackActive(item: MediaItem): boolean {
    return playingPlaylistId === playlistId && playingTrackId === item.id;
  }
</script>

<aside
  class={['glass-panel', 'queue-panel', 'yt-playlist-panel', fileDropActive && 'file-drop-active']}
  aria-label="Queue"
  {@attach attachExternalFileDrop}
>
  <div class="yt-pl-header">
    <div class="yt-pl-top-row">
      <h2 class="yt-pl-heading">{playlistName}</h2>

      {#if onToggleSidebar}
        <button
          type="button"
          class="icon-btn yt-pl-close-btn"
          aria-label="Hide queue sidebar"
          title="Hide Queue Sidebar (q)"
          onclick={onToggleSidebar}
        >
          <Icon name="x" size={16} />
        </button>
      {/if}
    </div>

    <div class="yt-pl-meta-row">
      <div class="yt-pl-channel">
        {#if headerChannel}
          <span>{headerChannel}</span>
        {/if}
        {#if totalDuration > 0}
          {#if headerChannel}
            <span class="yt-pl-sep" aria-hidden="true">·</span>
          {/if}
          <span class="yt-pl-duration">{formatDuration(totalDuration)}</span>
        {/if}
      </div>

      <span class="yt-pl-counter">{metaSubtitle}</span>
    </div>

    <div class={['yt-pl-search-row', isSearchExpanded && 'is-searching']}>
      <div class="search-box yt-pl-search">
        <Icon name="search" size={13} />
        <input
          bind:this={searchInputEl}
          type="text"
          placeholder="Filter videos (press /)"
          aria-label="Filter queue"
          value={searchQuery}
          onfocus={() => (searchFocused = true)}
          onblur={() => (searchFocused = false)}
          oninput={(e) => onSearchChange(e.currentTarget.value)}
          autocomplete="off"
        />
        {#if searchQuery}
          <button
            type="button"
            class="clear-search"
            aria-label="Clear filter"
            onclick={() => onSearchChange('')}
          >
            <Icon name="x" size={13} />
          </button>
        {/if}
      </div>

      <div class="yt-pl-controls" aria-hidden={isSearchExpanded}>
        {#if onCycleRepeat}
          <button
            type="button"
            class={['icon-btn yt-pl-action-btn', repeatMode !== 'off' && 'active']}
            aria-label={`Loop playlist: ${repeatMode}`}
            title={`Loop: ${repeatMode}`}
            tabindex={isSearchExpanded ? -1 : 0}
            onclick={onCycleRepeat}
          >
            <Icon name={repeatMode === 'one' ? 'repeat-one' : 'repeat'} size={14} />
          </button>
        {/if}
        {#if onToggleShuffle}
          <button
            type="button"
            class={['icon-btn yt-pl-action-btn', shuffleEnabled && 'active']}
            aria-label="Shuffle playlist"
            title="Shuffle playlist"
            tabindex={isSearchExpanded ? -1 : 0}
            onclick={onToggleShuffle}
          >
            <Icon name="shuffle" size={14} />
          </button>
        {/if}
        <button
          type="button"
          class="icon-btn yt-pl-action-btn yt-accent-btn"
          aria-label="Add YouTube video"
          title="Search YouTube or Paste URL (y)"
          tabindex={isSearchExpanded ? -1 : 0}
          onclick={onOpenYouTube}
        >
          <Icon name="youtube" size={14} />
        </button>
        <button
          type="button"
          class="icon-btn yt-pl-action-btn"
          aria-label="Add folder to playlist"
          title="Add Folder of Videos"
          tabindex={isSearchExpanded ? -1 : 0}
          onclick={onAddFolder}
        >
          <Icon name="folder-plus" size={14} />
        </button>
        <button
          type="button"
          class="icon-btn yt-pl-action-btn yt-pl-add-btn"
          aria-label={isImporting ? 'Adding videos' : 'Add videos'}
          title={isImporting ? 'Adding…' : 'Add Videos'}
          tabindex={isSearchExpanded ? -1 : 0}
          onclick={onAddFiles}
          disabled={isImporting}
        >
          <Icon name="plus" size={15} />
        </button>
      </div>
    </div>

    {#if isFiltered}
      <div class="reorder-hint" role="note">Clear filter to drag-and-drop sequence</div>
    {/if}
  </div>

  <div bind:this={listEl} class="track-list yt-pl-list" role="list">
    {#if items.length === 0}
      <div class="empty-queue">
        <Icon name={isFiltered ? 'search' : 'film'} size={24} />
        {#if isFiltered}
          <p>No videos match "{searchQuery}".</p>
          <button type="button" class="btn-mini" onclick={() => onSearchChange('')}>
            Clear Filter
          </button>
        {:else}
          <p>Drop videos or folders here, or add from disk / YouTube.</p>
        {/if}
      </div>
    {:else}
      {#each items as item, idx (item.id)}
        <div
          class={[
            'track-row',
            'yt-pl-row',
            isTrackActive(item) && 'active',
            idx === focusedIndex && 'focused',
            draggingIndex === idx && 'dragging',
            dropTargetIndex === idx && dropPosition === 'before' && 'drop-before',
            dropTargetIndex === idx && dropPosition === 'after' && 'drop-after'
          ]}
          role="listitem"
          {@attach attachTrackDnd(item, idx)}
        >
          <button
            type="button"
            class="track-select-btn"
            onclick={() => onSelectTrack(item.id)}
          >
            <div class="thumb yt-pl-thumb">
              {#if item.thumbnail}
                <img src={item.thumbnail} alt="" loading="lazy" />
              {:else}
                <Icon name="film" size={18} />
              {/if}

              <span class={['yt-pl-drag-overlay', !canReorder && 'reorder-disabled']} aria-hidden="true">
                <Icon name="grip" size={12} />
              </span>

              {#if item.duration > 0}
                <span class="yt-duration-badge" data-testid="thumb-duration-badge">
                  {formatDuration(item.duration)}
                </span>
              {/if}

              {#if isTrackActive(item) && isPlaying}
                <div class="thumb-playing">
                  <span class="thumb-playing-label">Now Playing</span>
                </div>
              {/if}

              {#if progressRatio(item) > 0}
                <div class="thumb-progress">
                  <span style:width="{progressRatio(item)}%"></span>
                </div>
              {/if}
            </div>

            <div class="item-body yt-pl-body">
              <div class="item-title yt-pl-title">{item.title}</div>
              <div class="item-sub yt-pl-sub">
                {#if item.source === 'local'}
                  <span>{item.size > 0 ? formatBytes(item.size) : 'Local file'}</span>
                {/if}
                {#if item.lastPosition > 0 && !isTrackActive(item)}
                  <span class="progress-text">
                    {item.source === 'local' ? '· ' : ''}{formatDuration(item.lastPosition)}
                  </span>
                {/if}
              </div>
            </div>
          </button>

          <button
            type="button"
            class="remove-btn yt-pl-remove-btn"
            aria-label={`Remove ${item.title}`}
            title="Remove from playlist"
            onclick={(e) => {
              e.stopPropagation();
              onRemoveTrack(item.id);
            }}
          >
            <Icon name="trash" size={13} />
          </button>
        </div>
      {/each}
    {/if}
  </div>
</aside>
