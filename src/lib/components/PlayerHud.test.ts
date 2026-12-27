import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import PlayerHud from './PlayerHud.svelte';

describe('PlayerHud', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function baseProps(overrides: Record<string, unknown> = {}) {
    return {
      isPlaying: false,
      isBuffering: false,
      currentTime: 25,
      duration: 60,
      bufferedEnd: 40,
      volume: 1,
      muted: false,
      playbackRate: 1,
      videoFit: 'contain' as const,
      showRemaining: true,
      theaterMode: false,
      isFullscreen: false,
      supportsPip: true,
      activeEngine: 'local' as const,
      onTogglePlay: vi.fn(),
      onToggleMute: vi.fn(),
      onVolumeChange: vi.fn(),
      onSeek: vi.fn(),
      onToggleRemaining: vi.fn(),
      onPlaybackRateChange: vi.fn(),
      onVideoFitChange: vi.fn(),
      onToggleTheater: vi.fn(),
      onTogglePip: vi.fn(),
      onToggleFullscreen: vi.fn(),
      ...overrides
    };
  }

  it('toggles play/pause from center play button and hides it when playing', async () => {
    const user = userEvent.setup();
    const onTogglePlay = vi.fn();
    const { rerender } = render(PlayerHud, { props: baseProps({ onTogglePlay, isPlaying: false }) });

    const buttons = screen.getAllByRole('button', { name: 'Play' });
    await user.click(buttons[0]!);
    expect(onTogglePlay).toHaveBeenCalledTimes(1);

    await rerender(baseProps({ onTogglePlay, isPlaying: true }));
    const centerBtn = document.querySelector('.hud-center-play');
    expect(centerBtn).toHaveClass('playing');
  });

  it('opens settings popover, updates playback rate and video fit, and shows speed badge', async () => {
    const user = userEvent.setup();
    const onPlaybackRateChange = vi.fn();
    const onVideoFitChange = vi.fn();

    render(PlayerHud, {
      props: baseProps({
        playbackRate: 1.5,
        onPlaybackRateChange,
        onVideoFitChange
      })
    });

    expect(screen.getByTestId('hud-speed-badge')).toHaveTextContent('1.5x');

    await user.click(screen.getByRole('button', { name: 'Playback settings' }));
    await user.click(screen.getByRole('menuitemradio', { name: '2x' }));
    expect(onPlaybackRateChange).toHaveBeenCalledWith(2);

    await user.click(screen.getByRole('menuitemradio', { name: 'Fill' }));
    expect(onVideoFitChange).toHaveBeenCalledWith('cover');
  });

  it('hides Pip button for YouTube streams and toggles remaining/total label', async () => {
    const user = userEvent.setup();
    const onToggleRemaining = vi.fn();

    render(PlayerHud, {
      props: baseProps({
        activeEngine: 'youtube',
        onToggleRemaining
      })
    });

    expect(screen.queryByRole('button', { name: 'Picture in Picture' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Toggle remaining or total time' }));
    expect(onToggleRemaining).toHaveBeenCalledTimes(1);
  });

  it('shows YouTube quality readout and native controls toggle inside settings menu', async () => {
    const user = userEvent.setup();
    const onToggleYtNativeControls = vi.fn();

    render(PlayerHud, {
      props: baseProps({
        activeEngine: 'youtube',
        playbackQuality: '1080p',
        onToggleYtNativeControls
      })
    });

    await user.click(screen.getByRole('button', { name: 'Playback settings' }));
    expect(screen.getByTestId('hud-quality-value')).toHaveTextContent('1080p');

    await user.click(screen.getByRole('menuitem', { name: 'YouTube Controls (Change Quality)' }));
    expect(onToggleYtNativeControls).toHaveBeenCalledTimes(1);
  });

  it('renders YouTube-style top title overlay and offsets for sidebar toggle buttons', async () => {
    const { rerender } = render(
      PlayerHud,
      { props: baseProps({ title: '' }) }
    );
    expect(screen.queryByTestId('hud-title')).not.toBeInTheDocument();

    await rerender(
      baseProps({
        title: 'Panchayat.S04E07.HINDI.1080p.10bit.WEBRip.6CH.x265.HEVC',
        hasLeftToggle: true,
        hasRightToggle: true
      })
    );

    const titleEl = screen.getByTestId('hud-title');
    expect(titleEl).toHaveTextContent('Panchayat.S04E07.HINDI.1080p.10bit.WEBRip.6CH.x265.HEVC');
    expect(titleEl.parentElement).toHaveClass('offset-left', 'offset-right');
  });
});
