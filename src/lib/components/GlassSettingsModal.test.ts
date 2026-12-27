import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import GlassSettingsModal from './GlassSettingsModal.svelte';
import { DEFAULT_SETTINGS } from '../types/media';

const SAMPLE_WALLPAPER_1 = 'data:image/jpeg;base64,AAAA';
const SAMPLE_WALLPAPER_2 = 'data:image/jpeg;base64,BBBB';

describe('GlassSettingsModal', () => {
  it('updates settings via sliders and resets defaults', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    const onReset = vi.fn();
    const onClose = vi.fn();

    render(GlassSettingsModal, {
      props: {
        open: true,
        settings: { ...DEFAULT_SETTINGS, recentCustomBackgrounds: [] },
        onUpdate,
        onReset,
        onClose
      }
    });

    const blurSlider = screen.getByLabelText('Glass Blur');
    await fireEvent.input(blurSlider, { target: { value: '30' } });
    expect(onUpdate).toHaveBeenCalledWith({ blurPx: 30 });

    await user.click(screen.getByRole('button', { name: 'Reset Defaults' }));
    expect(onReset).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('switches and removes remembered custom wallpapers', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();

    render(GlassSettingsModal, {
      props: {
        open: true,
        settings: {
          ...DEFAULT_SETTINGS,
          customBackgroundUrl: SAMPLE_WALLPAPER_1,
          recentCustomBackgrounds: [SAMPLE_WALLPAPER_1, SAMPLE_WALLPAPER_2]
        },
        onUpdate,
        onReset: vi.fn(),
        onClose: vi.fn()
      }
    });

    expect(screen.queryByLabelText('App Title')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear Image' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Saved Wallpaper 2' }));
    expect(onUpdate).toHaveBeenCalledWith({ customBackgroundUrl: SAMPLE_WALLPAPER_2 });

    await user.click(screen.getByRole('button', { name: 'Remove Saved Wallpaper 1' }));
    expect(onUpdate).toHaveBeenCalledWith({
      recentCustomBackgrounds: [SAMPLE_WALLPAPER_2],
      customBackgroundUrl: null
    });
  });

  it('renders 6 accent presets including default blue and gradient options', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();

    render(GlassSettingsModal, {
      props: {
        open: true,
        settings: { ...DEFAULT_SETTINGS, recentCustomBackgrounds: [] },
        onUpdate,
        onReset: vi.fn(),
        onClose: vi.fn()
      }
    });

    expect(DEFAULT_SETTINGS.accentColor).toBe('#0a84ff');
    const accentGroup = screen.getByRole('group', { name: 'Accent tint presets' });
    expect(accentGroup.querySelectorAll('button')).toHaveLength(6);

    await user.click(screen.getByRole('button', { name: 'Rose' }));
    expect(onUpdate).toHaveBeenCalledWith({ accentColor: '#fda4af' });

    await user.click(screen.getByRole('button', { name: 'Aurora' }));
    expect(onUpdate).toHaveBeenCalledWith({ accentColor: '#38bdf8' });
  });
});
