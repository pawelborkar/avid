import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import QueuePanel from './QueuePanel.svelte';
import type { MediaItem } from '../types/media';

const items: MediaItem[] = [
  {
    id: 't1',
    source: 'local',
    mediaId: 'm1',
    title: 'Sunset Drive',
    fileName: 'sunset.mp4',
    mimeType: 'video/mp4',
    size: 1024 * 1024,
    duration: 120,
    lastPosition: 30,
    addedAt: 1,
    thumbnail: null
  },
  {
    id: 't2',
    source: 'youtube',
    youtubeId: 'aqz-KE-bpKQ',
    title: 'Big Buck Bunny',
    channel: 'Blender',
    url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    duration: 0,
    lastPosition: 0,
    addedAt: 2,
    thumbnail: null
  }
];

describe('QueuePanel', () => {
  it('shows reorder-disabled hint when search filter is active', () => {
    render(QueuePanel, {
      props: {
        playlistId: 'p1',
        playlistName: 'Watch Later',
        items: [items[0]!],
        totalCount: 2,
        playingPlaylistId: null,
        playingTrackId: null,
        isPlaying: false,
        focusedIndex: 0,
        searchQuery: 'sunset',
        isImporting: false,
        onSearchChange: vi.fn(),
        onSelectTrack: vi.fn(),
        onRemoveTrack: vi.fn(),
        onReorderTrack: vi.fn(),
        onDropFiles: vi.fn(),
        onAddFiles: vi.fn(),
        onAddFolder: vi.fn(),
        onOpenYouTube: vi.fn()
      }
    });

    expect(screen.getByText('Clear filter to drag-and-drop sequence')).toBeInTheDocument();
  });

  it('removes track without triggering playback', async () => {
    const user = userEvent.setup();
    const onSelectTrack = vi.fn();
    const onRemoveTrack = vi.fn();

    render(QueuePanel, {
      props: {
        playlistId: 'p1',
        playlistName: 'Watch Later',
        items,
        totalCount: 2,
        playingPlaylistId: null,
        playingTrackId: null,
        isPlaying: false,
        focusedIndex: 0,
        searchQuery: '',
        isImporting: false,
        onSearchChange: vi.fn(),
        onSelectTrack,
        onRemoveTrack,
        onReorderTrack: vi.fn(),
        onDropFiles: vi.fn(),
        onAddFiles: vi.fn(),
        onAddFolder: vi.fn(),
        onOpenYouTube: vi.fn()
      }
    });

    await user.click(screen.getByRole('button', { name: 'Remove Big Buck Bunny' }));
    expect(onRemoveTrack).toHaveBeenCalledWith('t2');
    expect(onSelectTrack).not.toHaveBeenCalled();
  });

  it('shows total video duration badge on thumbnail bottom-right', () => {
    const { container } = render(QueuePanel, {
      props: {
        playlistId: 'p1',
        playlistName: 'Watch Later',
        items,
        totalCount: 2,
        playingPlaylistId: 'p1',
        playingTrackId: 't1',
        isPlaying: true,
        focusedIndex: 0,
        searchQuery: '',
        isImporting: false,
        onSearchChange: vi.fn(),
        onSelectTrack: vi.fn(),
        onRemoveTrack: vi.fn(),
        onReorderTrack: vi.fn(),
        onDropFiles: vi.fn(),
        onAddFiles: vi.fn(),
        onAddFolder: vi.fn(),
        onOpenYouTube: vi.fn()
      }
    });

    const badges = container.querySelectorAll('.thumb.yt-pl-thumb .yt-duration-badge');
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent('2:00');
  });
});
