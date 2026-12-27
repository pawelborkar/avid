import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import App from './App.svelte';
import { DB_NAME, resetDatabaseConnection } from './lib/storage/db';

async function resetDb(): Promise<void> {
  resetDatabaseConnection();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe('App keyboard navigation', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('handles global shortcuts (/, y, ?, t, f) and ignores them while typing in an input', async () => {
    const user = userEvent.setup();
    render(App);

    // Wait for starter playlist to initialize
    await screen.findByRole('heading', { name: 'Watch Later' });

    // '/' focuses queue filter input
    await user.keyboard('/');
    const searchInput = screen.getByLabelText('Filter queue');
    expect(searchInput).toHaveFocus();

    // Typing shortcut keys inside input should NOT open modals or toggle theater
    await user.type(searchInput, 'yt?f');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Escape clears search
    await user.keyboard('{Escape}');
    expect(searchInput).toHaveValue('');

    // Move focus away from input
    searchInput.blur();

    // 'y' opens YouTube modal
    await user.keyboard('y');
    expect(screen.getByRole('dialog', { name: 'YouTube Search & Import' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // '?' opens Shortcuts modal
    await user.keyboard('?');
    expect(screen.getByRole('dialog', { name: 'Keyboard Shortcuts' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    // Left and right sidebar toggles via keyboard ('b', 'q') and Apple-style sidebar/corner buttons
    const shell = document.querySelector('.app-shell');
    expect(shell).not.toHaveClass('left-collapsed');
    expect(shell).not.toHaveClass('right-collapsed');

    await user.click(screen.getByRole('button', { name: 'Hide playlists sidebar' }));
    expect(shell).toHaveClass('left-collapsed');
    expect(screen.getByRole('button', { name: 'Show playlists sidebar' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Hide queue sidebar' }));
    expect(shell).toHaveClass('right-collapsed');
    expect(screen.getByRole('button', { name: 'Show queue sidebar' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show playlists sidebar' }));
    expect(shell).not.toHaveClass('left-collapsed');
    expect(shell).toHaveClass('right-collapsed');

    await user.click(screen.getByRole('button', { name: 'Show queue sidebar' }));
    expect(shell).not.toHaveClass('right-collapsed');

    await user.keyboard('b');
    expect(shell).toHaveClass('left-collapsed');
    await user.keyboard('q');
    expect(shell).toHaveClass('right-collapsed');

    // Volume shortcuts ('ArrowDown' / 'ArrowUp') adjust volume in 5% steps with toast feedback
    await user.keyboard('{ArrowDown}');
    expect(screen.getByText('Volume: 95%')).toBeInTheDocument();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByText('Volume: 100%')).toBeInTheDocument();
  });
});
