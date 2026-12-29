import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import YouTubeModal from './YouTubeModal.svelte';
import {
  clearSavedYouTubeApiKey,
  getSavedYouTubeApiKey,
  saveYouTubeApiKey
} from '../utils/youtube';

describe('YouTubeModal', () => {
  beforeEach(() => {
    clearSavedYouTubeApiKey();
    vi.stubEnv('VITE_YOUTUBE_API_KEY', '');
    vi.stubEnv('VITE_YOUTUBE_SEARCH_PROXY', '');
  });

  afterEach(() => {
    clearSavedYouTubeApiKey();
    vi.unstubAllEnvs();
  });

  it('renders a unified input with no tabs and no supported links card', async () => {
    render(YouTubeModal, {
      props: {
        open: true,
        onAddVideo: vi.fn(),
        onImportPlaylist: vi.fn(),
        onClose: vi.fn()
      }
    });

    expect(screen.queryByRole('tab', { name: /paste link/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /search youtube/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/supported links/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /enable youtube search/i })).toBeInTheDocument();

    const input = screen.getByLabelText(/youtube url or search query/i);
    await fireEvent.input(input, {
      target: { value: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' }
    });

    expect(screen.getByText(/video link detected/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /play now/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add to queue/i })).toBeInTheDocument();
  });

  it('detects playlist URLs and triggers import', async () => {
    const onImportPlaylist = vi.fn();

    render(YouTubeModal, {
      props: {
        open: true,
        onAddVideo: vi.fn(),
        onImportPlaylist,
        onClose: vi.fn()
      }
    });

    const input = screen.getByLabelText(/youtube url or search query/i);
    await fireEvent.input(input, {
      target: { value: 'https://www.youtube.com/playlist?list=PL6B3937A5D230E335' }
    });

    expect(screen.getByText(/playlist link detected/i)).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: /import as playlist/i }));
    expect(onImportPlaylist).toHaveBeenCalledWith('PL6B3937A5D230E335', true);
  });

  it('opens API Key modal from bottom button, validates, saves to cookie, and enables search', async () => {
    render(YouTubeModal, {
      props: {
        open: true,
        onAddVideo: vi.fn(),
        onImportPlaylist: vi.fn(),
        onClose: vi.fn()
      }
    });

    await fireEvent.click(screen.getByRole('button', { name: /enable youtube search/i }));

    expect(screen.getByRole('dialog', { name: /youtube api key/i })).toBeInTheDocument();
    expect(screen.getByText(/how to create a free api key/i)).toBeInTheDocument();
    expect(screen.getAllByText(/youtube data api v3/i).length).toBeGreaterThan(0);

    const keyInput = screen.getByLabelText(/youtube data api v3 key/i);
    await fireEvent.input(keyInput, { target: { value: 'short' } });
    await fireEvent.click(screen.getByRole('button', { name: /save key/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/too short/i);

    await fireEvent.input(keyInput, { target: { value: 'AIzaSyValidExampleKey123456' } });
    await fireEvent.click(screen.getByRole('button', { name: /save key/i }));

    await waitFor(() => {
      expect(getSavedYouTubeApiKey()).toBe('AIzaSyValidExampleKey123456');
    });
    expect(screen.queryByRole('dialog', { name: /youtube api key/i })).not.toBeInTheDocument();
    expect(screen.getByText(/search ready/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^api key$/i })).toBeInTheDocument();
  });

  it('retrieves API key from cookie when search is triggered and can remove it', async () => {
    saveYouTubeApiKey('AIzaSyCookieSearchKey12345');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            id: { videoId: 'aqz-KE-bpKQ' },
            snippet: {
              title: 'Big Buck Bunny',
              channelTitle: 'Blender',
              thumbnails: {
                medium: { url: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mqdefault.jpg' }
              }
            }
          }
        ]
      })
    } as Response);

    render(YouTubeModal, {
      props: {
        open: true,
        onAddVideo: vi.fn(),
        onImportPlaylist: vi.fn(),
        onClose: vi.fn()
      }
    });

    const input = screen.getByLabelText(/youtube url or search query/i);
    await fireEvent.input(input, { target: { value: 'bunny' } });
    await fireEvent.click(screen.getByRole('button', { name: /^search$/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('key=AIzaSyCookieSearchKey12345')
      );
      expect(screen.getByText('Big Buck Bunny')).toBeInTheDocument();
    });

    await fireEvent.click(screen.getByRole('button', { name: /^api key$/i }));
    await fireEvent.click(screen.getByRole('button', { name: /remove key/i }));

    expect(getSavedYouTubeApiKey()).toBe('');
    expect(screen.getByRole('button', { name: /enable youtube search/i })).toBeInTheDocument();

    fetchSpy.mockRestore();
  });

  it('allows searching when a configured searchProvider is passed', async () => {
    const search = vi.fn().mockResolvedValue([
      {
        type: 'video',
        videoId: 'aqz-KE-bpKQ',
        title: 'Big Buck Bunny',
        channel: 'Blender',
        thumbnail: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg'
      }
    ]);

    render(YouTubeModal, {
      props: {
        open: true,
        searchProvider: {
          isConfigured: true,
          providerLabel: 'Test Provider',
          search
        },
        onAddVideo: vi.fn(),
        onImportPlaylist: vi.fn(),
        onClose: vi.fn()
      }
    });

    const queryInput = screen.getByLabelText(/youtube url or search query/i);
    await fireEvent.input(queryInput, { target: { value: 'bunny' } });
    await fireEvent.click(screen.getByRole('button', { name: /^search$/i }));

    await waitFor(() => {
      expect(search).toHaveBeenCalledWith('bunny', 'videos');
      expect(screen.getByText('Big Buck Bunny')).toBeInTheDocument();
    });
  });
});
