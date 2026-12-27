<script lang="ts">
  interface Props {
    open: boolean;
    onClose: () => void;
  }

  let { open, onClose }: Props = $props();

  const shortcuts: Array<{ label: string; keys: string[] }> = [
    { label: 'Play / Pause', keys: ['Space'] },
    { label: 'Seek Back / Forward 5s', keys: ['←', '→'] },
    { label: 'Volume Up / Down 5%', keys: ['↑', '↓'] },
    { label: 'Playback Speed Slower / Faster', keys: ['[', ']'] },
    { label: 'Navigate Queue (Vim)', keys: ['j', 'k'] },
    { label: 'Play Focused Track', keys: ['Enter'] },
    { label: 'Next / Previous Track', keys: ['n', 'p'] },
    { label: 'Fullscreen / Theater / Mute', keys: ['f', 't', 'm'] },
    { label: 'Toggle Playlists / Queue Sidebar', keys: ['b', 'q'] },
    { label: 'Filter Playlist', keys: ['/'] },
    { label: 'Search YouTube / Paste URL', keys: ['y'] },
    { label: 'Close Modal / Clear Search / Exit FS', keys: ['Esc'] },
    { label: 'Toggle Shortcuts Help', keys: ['?'] }
  ];
</script>

{#if open}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="modal-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label="Keyboard Shortcuts"
    tabindex="-1"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div class="glass-panel modal-card">
      <div class="modal-header">
        <h3>Keyboard Shortcuts</h3>
        <button type="button" class="btn-close-danger" aria-label="Close" onclick={onClose}>
          Close
        </button>
      </div>
      <div class="shortcut-list">
        {#each shortcuts as row (row.label)}
          <div class="shortcut-row">
            <span>{row.label}</span>
            <span class="kbd-group">
              {#each row.keys as k (k)}
                <kbd>{k}</kbd>
              {/each}
            </span>
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}
