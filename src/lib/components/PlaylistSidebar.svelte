<script lang="ts">
  import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter';
  import type { Playlist } from '../types/media';
  import { extractTrackDragData, isTrackDragData } from '../utils/dnd';
  import { MAX_PLAYLIST_NAME_LENGTH } from '../utils/security';
  import brandLogo from '../../assets/logo.png';
  import Icon from './Icon.svelte';

  interface Props {
    appTitle: string;
    playlists: Playlist[];
    selectedPlaylistId: string;
    playingPlaylistId: string | null;
    isPlaying: boolean;
    onSelectPlaylist: (id: string) => void;
    onCreatePlaylist: (name: string) => void;
    onRenamePlaylist: (id: string, name: string) => void;
    onDeletePlaylist: (id: string) => void;
    onMoveTrackToPlaylist: (sourcePlaylistId: string, trackId: string, targetPlaylistId: string) => void;
    onImportFolderPlaylist: () => void;
    onOpenYouTube: () => void;
    onOpenSettings: () => void;
    onOpenShortcuts: () => void;
    onToggleSidebar?: () => void;
  }

  let {
    appTitle,
    playlists,
    selectedPlaylistId,
    playingPlaylistId,
    isPlaying,
    onSelectPlaylist,
    onCreatePlaylist,
    onRenamePlaylist,
    onDeletePlaylist,
    onMoveTrackToPlaylist,
    onImportFolderPlaylist,
    onOpenYouTube,
    onOpenSettings,
    onOpenShortcuts,
    onToggleSidebar
  }: Props = $props();

  let creating = $state(false);
  let newName = $state('');
  let editingId = $state<string | null>(null);
  let editingName = $state('');
  let confirmDeleteId = $state<string | null>(null);
  let dropHoverId = $state<string | null>(null);

  function focusOnMount(node: HTMLInputElement) {
    queueMicrotask(() => {
      node.focus();
      node.select();
    });
  }

  function submitNew(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed);
    newName = '';
    creating = false;
  }

  function startRename(pl: Playlist): void {
    editingId = pl.id;
    editingName = pl.name;
    confirmDeleteId = null;
  }

  function commitRename(id: string): void {
    const trimmed = editingName.trim();
    if (trimmed) {
      onRenamePlaylist(id, trimmed);
    }
    editingId = null;
  }

  function attachPlaylistDropTarget(targetPlaylistId: string) {
    return (node: HTMLElement) =>
      dropTargetForElements({
        element: node,
        canDrop: ({ source }) =>
          isTrackDragData(source.data) && source.data.sourcePlaylistId !== targetPlaylistId,
        onDragEnter: () => {
          dropHoverId = targetPlaylistId;
        },
        onDragLeave: () => {
          if (dropHoverId === targetPlaylistId) {
            dropHoverId = null;
          }
        },
        onDrop: ({ source }) => {
          dropHoverId = null;
          const payload = extractTrackDragData(source.data);
          if (!payload || payload.sourcePlaylistId === targetPlaylistId) return;
          onMoveTrackToPlaylist(payload.sourcePlaylistId, payload.trackId, targetPlaylistId);
        }
      });
  }
</script>

<aside class="glass-panel sidebar" aria-label="Playlists">
  <div class="sidebar-header">
    <div class="brand">
      <div class="brand-squircle">
        <img class="brand-logo-img" src={brandLogo} alt="" decoding="async" />
      </div>
      <span class="brand-title">{appTitle}</span>
    </div>
    {#if onToggleSidebar}
      <button
        type="button"
        class="icon-btn"
        style="width:30px;height:30px;border-radius:9px;"
        aria-label="Hide playlists sidebar"
        title="Hide Playlists Sidebar (b)"
        onclick={onToggleSidebar}
      >
        <Icon name="panel-left" size={15} />
      </button>
    {/if}
  </div>

  <nav class="sidebar-nav-group" aria-label="Library actions">
    <button
      type="button"
      class="sidebar-nav-item"
      aria-label="Open YouTube modal"
      title="Search YouTube / Import URL (y)"
      onclick={onOpenYouTube}
    >
      <span class="nav-item-icon is-youtube" aria-hidden="true">
        <Icon name="youtube" size={15} />
      </span>
      <span class="nav-item-label">YouTube</span>
      <kbd class="nav-item-kbd">y</kbd>
    </button>

    <button
      type="button"
      class="sidebar-nav-item"
      aria-label="Import folder as new playlist"
      title="Import Folder as New Playlist"
      onclick={onImportFolderPlaylist}
    >
      <span class="nav-item-icon is-accent" aria-hidden="true">
        <Icon name="folder-plus" size={15} />
      </span>
      <span class="nav-item-label">Import Folder</span>
    </button>
  </nav>

  <div class="sidebar-section">
    <div class="section-label">
      <span class="section-label-text">Playlists</span>
      <button
        type="button"
        class="section-add-btn"
        aria-label="New playlist"
        title="New Playlist"
        onclick={() => {
          creating = !creating;
          newName = '';
        }}
      >
        <Icon name="plus" size={14} />
      </button>
    </div>

    {#if creating}
      <form class="inline-form" onsubmit={submitNew}>
        <input
          type="text"
          class="glass-input compact"
          placeholder="Playlist name"
          aria-label="New playlist name"
          maxlength={MAX_PLAYLIST_NAME_LENGTH}
          bind:value={newName}
          {@attach focusOnMount}
          onkeydown={(e) => {
            if (e.key === 'Escape') {
              creating = false;
              newName = '';
            }
          }}
          autocomplete="off"
        />
        <button type="submit" class="btn-mini primary">Add</button>
      </form>
    {/if}

    <div
      class="playlist-list"
      role="list"
      title="Drag tracks onto a playlist to move them"
    >
      {#each playlists as pl (pl.id)}
        <div
          class={[
            'playlist-row',
            pl.id === selectedPlaylistId && 'selected',
            pl.id === playingPlaylistId && 'playing',
            confirmDeleteId === pl.id && 'confirming',
            dropHoverId === pl.id && 'drop-hover'
          ]}
          role="listitem"
          data-testid={`playlist-row-${pl.id}`}
          {@attach attachPlaylistDropTarget(pl.id)}
        >
          {#if editingId === pl.id}
            <input
              type="text"
              class="glass-input compact"
              aria-label="Rename playlist"
              maxlength={MAX_PLAYLIST_NAME_LENGTH}
              bind:value={editingName}
              {@attach focusOnMount}
              onkeydown={(e) => {
                if (e.key === 'Enter') commitRename(pl.id);
                if (e.key === 'Escape') editingId = null;
              }}
              onblur={() => commitRename(pl.id)}
            />
          {:else}
            <button
              type="button"
              class="pl-info"
              title={`${pl.name} · ${pl.items.length} ${pl.items.length === 1 ? 'video' : 'videos'}`}
              onclick={() => onSelectPlaylist(pl.id)}
              ondblclick={() => startRename(pl)}
            >
              <span class="pl-leading" aria-hidden="true">
                {#if pl.id === playingPlaylistId}
                  <span class={['mini-eq', !isPlaying && 'paused']}></span>
                {:else}
                  <Icon name="playlist" size={14} />
                {/if}
              </span>
              <span class="pl-name">{pl.name}</span>
            </button>

            <span class="pl-count" aria-hidden="true">
              {pl.items.length}
            </span>

            <div class="pl-actions">
              {#if confirmDeleteId === pl.id}
                <button
                  type="button"
                  class="confirm-del-btn"
                  onclick={() => {
                    confirmDeleteId = null;
                    onDeletePlaylist(pl.id);
                  }}
                >
                  Delete
                </button>
                <button
                  type="button"
                  class="mini-action"
                  aria-label="Cancel delete"
                  onclick={() => (confirmDeleteId = null)}
                >
                  <Icon name="x" size={12} />
                </button>
              {:else}
                <button
                  type="button"
                  class="mini-action"
                  aria-label={`Rename ${pl.name}`}
                  title="Rename playlist"
                  onclick={() => startRename(pl)}
                >
                  <Icon name="edit" size={12} />
                </button>
                <button
                  type="button"
                  class="mini-action danger"
                  aria-label={`Delete ${pl.name}`}
                  title={playlists.length <= 1 ? 'Cannot delete last playlist' : 'Delete playlist'}
                  disabled={playlists.length <= 1}
                  onclick={() => {
                    if (playlists.length > 1) confirmDeleteId = pl.id;
                  }}
                >
                  <Icon name="trash" size={12} />
                </button>
              {/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  </div>

  <div class="sidebar-footer">
    <button
      type="button"
      class="icon-btn sidebar-footer-btn"
      aria-label="Appearance"
      title="Appearance"
      onclick={onOpenSettings}
    >
      <Icon name="sliders" size={16} />
    </button>

    <button
      type="button"
      class="icon-btn sidebar-footer-btn"
      aria-label="Keyboard Shortcuts"
      title="Keyboard Shortcuts (?)"
      onclick={onOpenShortcuts}
    >
      <Icon name="keyboard" size={16} />
    </button>
  </div>
</aside>
