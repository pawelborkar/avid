import { describe, it, expect, vi } from 'vitest';
import { draggable } from '@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter';
import { fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { createTrackDragData } from '../utils/dnd';
import PlaylistSidebar from './PlaylistSidebar.svelte';
import type { Playlist } from '../types/media';

const samplePlaylists: Playlist[] = [
  { id: 'p1', name: 'Watch Later', createdAt: 1, items: [] },
  { id: 'p2', name: 'Favorites', createdAt: 2, items: [] }
];

describe('PlaylistSidebar', () => {
  function baseProps(overrides: Record<string, unknown> = {}) {
    return {
      appTitle: 'Aether Player',
      playlists: samplePlaylists,
      selectedPlaylistId: 'p1',
      playingPlaylistId: null,
      isPlaying: false,
      onSelectPlaylist: vi.fn(),
      onCreatePlaylist: vi.fn(),
      onRenamePlaylist: vi.fn(),
      onDeletePlaylist: vi.fn(),
      onMoveTrackToPlaylist: vi.fn(),
      onImportFolderPlaylist: vi.fn(),
      onOpenYouTube: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenShortcuts: vi.fn(),
      ...overrides
    };
  }

  it('creates a new playlist and renames inline', async () => {
    const user = userEvent.setup();
    const onCreatePlaylist = vi.fn();
    const onRenamePlaylist = vi.fn();

    render(PlaylistSidebar, { props: baseProps({ onCreatePlaylist, onRenamePlaylist }) });

    await user.click(screen.getByRole('button', { name: 'New playlist' }));
    await user.type(screen.getByLabelText('New playlist name'), 'Sci-Fi');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(onCreatePlaylist).toHaveBeenCalledWith('Sci-Fi');

    await user.click(screen.getByRole('button', { name: 'Rename Favorites' }));
    const renameInput = screen.getByLabelText('Rename playlist');
    await user.clear(renameInput);
    await user.type(renameInput, 'Top Picks{Enter}');
    expect(onRenamePlaylist).toHaveBeenCalledWith('p2', 'Top Picks');
  });

  it('disables delete button on the last remaining playlist', () => {
    render(PlaylistSidebar, {
      props: baseProps({ playlists: [samplePlaylists[0]!] })
    });
    expect(screen.getByRole('button', { name: 'Delete Watch Later' })).toBeDisabled();
  });

  it('invokes onMoveTrackToPlaylist when a pragmatic-drag-and-drop track is dropped on another playlist', async () => {
    // Minimal DragEvent polyfill for jsdom (pragmatic-drag-and-drop checks DataTransfer on events)
    const makeDragEvent = (type: string) => {
      const store = new Map<string, string>();
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(ev, 'dataTransfer', {
        value: {
          types: [],
          dropEffect: 'move',
          effectAllowed: 'all',
          setData: (k: string, v: string) => {
            store.set(k, v);
          },
          getData: (k: string) => store.get(k) ?? '',
          clearData: () => store.clear(),
          setDragImage: () => undefined,
          items: [],
          files: []
        }
      });
      return ev;
    };

    const onMoveTrackToPlaylist = vi.fn();
    render(PlaylistSidebar, { props: baseProps({ onMoveTrackToPlaylist }) });

    const sourceEl = document.createElement('div');
    document.body.appendChild(sourceEl);
    const cleanupDrag = draggable({
      element: sourceEl,
      getInitialData: () =>
        createTrackDragData({ trackId: 't1', sourcePlaylistId: 'p1', sourceIndex: 0 })
    });

    try {
      const targetRow = screen.getByTestId('playlist-row-p2');
      await fireEvent(sourceEl, makeDragEvent('dragstart'));
      await fireEvent(targetRow, makeDragEvent('dragenter'));
      await fireEvent(targetRow, makeDragEvent('dragover'));
      await fireEvent(targetRow, makeDragEvent('drop'));
      expect(onMoveTrackToPlaylist).toHaveBeenCalledWith('p1', 't1', 'p2');
    } finally {
      cleanupDrag();
      sourceEl.remove();
    }
  });
});
