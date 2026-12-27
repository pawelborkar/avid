import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import ShortcutsModal from './ShortcutsModal.svelte';

describe('ShortcutsModal', () => {
  it('replaces the Got it button with a red Close button in the header', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(ShortcutsModal, { props: { open: true, onClose } });

    expect(screen.queryByRole('button', { name: 'Got it' })).not.toBeInTheDocument();

    const closeBtn = screen.getByRole('button', { name: 'Close' });
    expect(closeBtn).toHaveClass('btn-close-danger');
    expect(closeBtn).toHaveTextContent('Close');

    await user.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
