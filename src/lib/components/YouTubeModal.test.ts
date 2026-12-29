import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import YouTubeModal from './YouTubeModal.svelte';
import { clearSavedYouTubeApiKey, getSavedYouTubeApiKey } from '../utils/youtube';

describe('YouTubeModal', () => {
  beforeEach(() => {
    clearSavedYouTubeApiKey();
    vi.stubEnv('VITE_YOUTUBE_API_KEY', '');
    vi.stubEnv('VITE_YOUTUBE_SEARCH_PROXY', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defaults to Paste Link tab and detects video URLs', async () => {
    const onAddVideo = vi.fn();
    const onImportPlaylist = vi.fn();
    const onClose = vi.fn();

    render(YouTubeModal, {
      props: { open: true, onAddVideo, onImportPlaylist, onClose }
    });

    const linkTab = screen.getByRole('tab', { name: /paste link/i });
    expect(linkTab).toHaveAttribute('aria-selected', 'true');

    const input = screen.getByLabelText(/youtube video or playlist url/i);
    await fireEvent.input(input, {
      target: { value: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' }
    });

    expect(screen.getByText(/video link detected/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /play now/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add to queue/i })).toBeInTheDocument();
  });

  it('detects playlist URLs and triggers import', async () => {
    const onAddVideo = vi.fn();
    const onImportPlaylist = vi.fn();
    const onClose = vi.fn();

    render(YouTubeModal, {
      props: { open: true, onAddVideo, onImportPlaylist, onClose }
    });

    const input = screen.getByLabelText(/youtube video or playlist url/i);
    await fireEvent.input(input, {
      target: { value: 'https://www.youtube.com/playlist?list=PL6B3937A5D230E335' }
    });

    expect(screen.getByText(/playlist link detected/i)).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: /import as playlist/i }));
    expect(onImportPlaylist).toHaveBeenCalledWith('PL6B3937A5D230E335', true);
  });

  it('shows validation error for unrecognized input in Paste Link mode', async () => {
    render(YouTubeModal, {
      props: {
        open: true,
        onAddVideo: vi.fn(),
        onImportPlaylist: vi.fn(),
        onClose: vi.fn()
      }
    });

    const input = screen.getByLabelText(/youtube video or playlist url/i);
    await fireEvent.input(input, { target: { value: 'not a youtube link' } });
    await fireEvent.click(screen.getByRole('button', { name: /^import$/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/not a recognized youtube link/i);
  });

  it('shows API key setup and step-by-step guide in Search tab when unconfigured', async () => {
    render(YouTubeModal, {
      props: {
        open: true,
        onAddVideo: vi.fn(),
        onImportPlaylist: vi.fn(),
        onClose: vi.fn()
      }
    });

    await fireEvent.click(screen.getByRole('tab', { name: /search youtube/i }));

    expect(screen.getByText(/enable youtube search/i)).toBeInTheDocument();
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
    expect(screen.getByLabelText(/^search youtube$/i)).toBeInTheDocument();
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

    await fireEvent.click(screen.getByRole('tab', { name: /search youtube/i }));
    const queryInput = screen.getByLabelText(/^search youtube$/i);
    await fireEvent.input(queryInput, { target: { value: 'bunny' } });
    await fireEvent.click(screen.getByRole('button', { name: /^search$/i }));

    await waitFor(() => {
      expect(search).toHaveBeenCalledWith('bunny', 'videos');
      expect(screen.getByText('Big Buck Bunny')).toBeInTheDocument();
    });
  });
});
