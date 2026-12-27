<script lang="ts">
  import {
    createEnvYouTubeSearchProvider,
    fetchYouTubeOEmbed,
    parseYouTubeInput,
    type YouTubeSearchProvider,
    type YouTubeSearchResult
  } from '../utils/youtube';
  import Icon from './Icon.svelte';

  interface Props {
    open: boolean;
    searchProvider?: YouTubeSearchProvider;
    onAddVideo: (
      meta: {
        videoId: string;
        title?: string;
        channel?: string;
        thumbnail?: string | null;
        duration?: string | number | null;
      },
      playNow: boolean
    ) => void;
    onImportPlaylist: (playlistId: string, asNewPlaylist: boolean, playlistTitle?: string) => void;
    onClose: () => void;
  }

  let {
    open,
    searchProvider = createEnvYouTubeSearchProvider(),
    onAddVideo,
    onImportPlaylist,
    onClose
  }: Props = $props();

  let input = $state('');
  let mode = $state<'videos' | 'playlists'>('videos');
  let searching = $state(false);
  let errorMsg = $state<string | null>(null);
  let results = $state<YouTubeSearchResult[]>([]);

  let parsed = $derived(parseYouTubeInput(input));

  function focusOnMount(node: HTMLInputElement) {
    queueMicrotask(() => node.focus());
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    errorMsg = null;

    if (parsed.videoId && !parsed.playlistId) {
      searching = true;
      try {
        const meta = await fetchYouTubeOEmbed(parsed.videoId);
        onAddVideo(meta, false);
        input = '';
      } finally {
        searching = false;
      }
      return;
    }

    if (parsed.playlistId && !parsed.videoId) {
      onImportPlaylist(parsed.playlistId, true);
      input = '';
      return;
    }

    if (!searchProvider.isConfigured) {
      results = [];
      errorMsg =
        'Live keyword search requires VITE_YOUTUBE_API_KEY or VITE_YOUTUBE_SEARCH_PROXY. Paste any YouTube video, Shorts, youtu.be, or playlist URL directly above to import via oEmbed.';
      return;
    }

    searching = true;
    try {
      results = await searchProvider.search(trimmed, mode);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Search failed.';
      results = [];
    } finally {
      searching = false;
    }
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="modal-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label="YouTube Search & Import"
    tabindex="-1"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div class="glass-panel modal-card yt-modal-card">
      <div class="modal-header">
        <div style="display:flex;align-items:center;gap:9px;">
          <span class="icon-btn yt-accent-btn" style="width:30px;height:30px;pointer-events:none;">
            <Icon name="youtube" size={16} />
          </span>
          <h3>YouTube Search &amp; Import</h3>
        </div>
        <button type="button" class="icon-btn" aria-label="Close" onclick={onClose}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <form class="yt-search-bar" onsubmit={(e) => void handleSubmit(e)}>
        <div class="yt-search-input-wrap">
          <Icon name="search" size={15} />
          <input
            type="text"
            placeholder="Search YouTube or paste any video / Shorts / playlist URL..."
            aria-label="YouTube URL or search query"
            bind:value={input}
            {@attach focusOnMount}
            autocomplete="off"
          />
          {#if input}
            <button
              type="button"
              class="clear-search"
              aria-label="Clear search"
              onclick={() => {
                input = '';
                errorMsg = null;
              }}
            >
              <Icon name="x" size={14} />
            </button>
          {/if}
        </div>
        <button type="submit" class="btn-primary" style="padding:9px 16px;" disabled={searching}>
          {parsed.videoId || parsed.playlistId ? 'Import' : 'Search'}
        </button>
      </form>

      {#if parsed.videoId || parsed.playlistId}
        <div class="yt-url-banner">
          <span>
            Detected
            {#if parsed.videoId && parsed.playlistId}
              video + playlist link
            {:else if parsed.playlistId}
              playlist ({parsed.playlistId.slice(0, 10)}…)
            {:else}
              video ({parsed.videoId})
            {/if}
          </span>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            {#if parsed.videoId}
              <button
                type="button"
                class="btn-mini primary"
                onclick={() => {
                  const id = parsed.videoId;
                  if (id) {
                    onAddVideo({ videoId: id }, true);
                    input = '';
                  }
                }}
              >
                Play Now
              </button>
              <button
                type="button"
                class="btn-mini"
                onclick={() => {
                  const id = parsed.videoId;
                  if (id) {
                    onAddVideo({ videoId: id }, false);
                    input = '';
                  }
                }}
              >
                Add to Queue
              </button>
            {/if}
            {#if parsed.playlistId}
              <button
                type="button"
                class="btn-mini primary"
                onclick={() => {
                  const pid = parsed.playlistId;
                  if (pid) {
                    onImportPlaylist(pid, true);
                    input = '';
                  }
                }}
              >
                Import as Playlist
              </button>
              <button
                type="button"
                class="btn-mini"
                onclick={() => {
                  const pid = parsed.playlistId;
                  if (pid) {
                    onImportPlaylist(pid, false);
                    input = '';
                  }
                }}
              >
                Add to Current
              </button>
            {/if}
          </div>
        </div>
      {/if}

      <div class="yt-toolbar-row">
        <div class="yt-segment" role="tablist">
          <button
            type="button"
            class={['yt-seg-btn', mode === 'videos' && 'active']}
            role="tab"
            aria-selected={mode === 'videos'}
            onclick={() => (mode = 'videos')}
          >
            Videos
          </button>
          <button
            type="button"
            class={['yt-seg-btn', mode === 'playlists' && 'active']}
            role="tab"
            aria-selected={mode === 'playlists'}
            onclick={() => (mode = 'playlists')}
          >
            Playlists
          </button>
        </div>
        <span style="font-size:0.74rem;color:var(--text-muted);">
          Provider: {searchProvider.providerLabel}
        </span>
      </div>

      {#if !searchProvider.isConfigured}
        <div class="yt-notice">
          Paste any YouTube watch URL, <code>youtu.be</code> link, Shorts URL, or playlist URL (<code>?list=…</code>)
          to import metadata directly via oEmbed. To enable keyword search, configure
          <code>VITE_YOUTUBE_API_KEY</code> or <code>VITE_YOUTUBE_SEARCH_PROXY</code>.
        </div>
      {/if}

      {#if errorMsg}
        <div class="yt-notice" role="alert">{errorMsg}</div>
      {/if}

      <div class="yt-results-list">
        {#if searching}
          <div class="yt-empty-state">Resolving YouTube metadata…</div>
        {:else if results.length > 0}
          {#each results as res (res.videoId ?? res.playlistId ?? res.title)}
            <div class="yt-result-card">
              <div class="yt-res-thumb">
                {#if res.thumbnail}
                  <img src={res.thumbnail} alt="" loading="lazy" />
                {:else}
                  <Icon name="youtube" size={20} />
                {/if}
                {#if res.duration}
                  <span class="yt-res-pill">{res.duration}</span>
                {:else if res.countLabel}
                  <span class="yt-res-pill">{res.countLabel}</span>
                {/if}
              </div>
              <div class="yt-res-info">
                <div class="yt-res-title">{res.title}</div>
                <div class="yt-res-meta">{res.channel}</div>
              </div>
              <div class="yt-res-actions">
                {#if res.type === 'playlist' && res.playlistId}
                  <button
                    type="button"
                    class="btn-mini primary"
                    onclick={() =>
                      res.playlistId && onImportPlaylist(res.playlistId, true, res.title)}
                  >
                    Import
                  </button>
                {:else if res.videoId}
                  <button
                    type="button"
                    class="btn-mini primary"
                    onclick={() =>
                      res.videoId &&
                      onAddVideo(
                        {
                          videoId: res.videoId,
                          title: res.title,
                          channel: res.channel,
                          thumbnail: res.thumbnail,
                          duration: res.duration
                        },
                        true
                      )}
                  >
                    Play
                  </button>
                  <button
                    type="button"
                    class="btn-mini"
                    onclick={() =>
                      res.videoId &&
                      onAddVideo(
                        {
                          videoId: res.videoId,
                          title: res.title,
                          channel: res.channel,
                          thumbnail: res.thumbnail,
                          duration: res.duration
                        },
                        false
                      )}
                  >
                    Add
                  </button>
                {/if}
              </div>
            </div>
          {/each}
        {/if}
      </div>
    </div>
  </div>
{/if}
